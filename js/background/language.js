(function () {
  const { Browser, Util } = globalThis.LocationGuard;
  const dnr = chrome.declarativeNetRequest;
  const webkit = /^(safari-web-extension|webkit-extension):/.test(chrome.runtime.getURL(''));
  const documents = ['main_frame', 'sub_frame'];
  const resources = [
    ...documents,
    'xmlhttprequest',
    'script',
    'stylesheet',
    'image',
    'font',
    'object',
    'media',
    'ping',
    'other',
  ];

  // WebKit loses matches for an all-types condition. Keep document and Fetch
  // requests together and compile the remaining subresources separately.
  const groups = webkit ? [resources.slice(0, 3), resources.slice(3)] : [resources];

  const PRIORITY_GLOBAL = 2;
  const PRIORITY_WHITELIST_BASE = 10;
  const PRIORITY_SITE_BASE = 100;
  const PRIORITY_BLACKLIST = 100000;
  const PRIORITY_SECURITY_EXEMPT = 200000;

  // Cache browser RE2 isRegexSupported checks across mutations.
  const regexSupportCache = new Map();

  async function checkRegexSupported(regexFilter, isCaseSensitive) {
    if (typeof dnr?.isRegexSupported !== 'function') return true;
    const key = (isCaseSensitive ? '1:' : '0:') + regexFilter;
    if (regexSupportCache.has(key)) return regexSupportCache.get(key);
    try {
      const res = await dnr.isRegexSupported({
        regex: regexFilter,
        isCaseSensitive: Boolean(isCaseSensitive),
        requireCapturing: false,
      });
      const ok = Boolean(res?.isSupported);
      if (regexSupportCache.size > 1024) regexSupportCache.clear();
      regexSupportCache.set(key, ok);
      return ok;
    } catch {
      return false;
    }
  }

  function buildPlan(st) {
    const unsupported = new Set();
    const partial = new Set();
    const entries = [];
    const ruleMode = Util.VALID_RULE_MODES.includes(st.ruleMode) ? st.ruleMode : 'global';
    const merged = Util.getMergedDomainRules(st);
    const domains = Object.keys(merged).sort(Util.compareRuleKeys);
    const blacklist = Array.isArray(st.blacklistPatterns) ? st.blacklistPatterns : Util.DEFAULT_BLACKLIST_PATTERNS;
    const whitelist = Array.isArray(st.whitelistPatterns) ? st.whitelistPatterns : [];

    // Record whole-pattern DNR incompatibility (syntax/memory unsupported everywhere).
    for (const pattern of [...blacklist, ...whitelist, ...domains]) {
      const f = Util.patternToDnrFilter(pattern);
      if (!f) {
        unsupported.add(pattern);
        continue;
      }
      const cacheKey = (f.isUrlFilterCaseSensitive ? '1:' : '0:') + f.regexFilter;
      if (regexSupportCache.get(cacheKey) === false) unsupported.add(pattern);
    }

    // Separately record partial whitelist x site intersection limits on the site rule only (never falsely marking a working whitelist rule as having no HTTP header!).
    if (ruleMode === 'whitelist') {
      for (const domain of domains) {
        if (unsupported.has(domain)) continue;
        for (const wPattern of whitelist) {
          if (unsupported.has(wPattern)) continue;
          const inter = Util.intersectPatternsForDnr(wPattern, domain);
          if (inter.status === 'unsupported') {
            partial.add(domain);
          }
        }
      }
    }

    if (st.paused) return { entries, unsupported, partial };

    function pushEntry(rank, resourceTypes, action, filter, extraConditions = {}, sourceInfo = null) {
      const cacheKey = (filter.isUrlFilterCaseSensitive ? '1:' : '0:') + filter.regexFilter;
      if (regexSupportCache.get(cacheKey) === false) {
        if (sourceInfo?.isIntersection) partial.add(sourceInfo.pattern);
        else if (sourceInfo?.pattern) unsupported.add(sourceInfo.pattern);
        return;
      }
      const condition = { resourceTypes, regexFilter: filter.regexFilter, ...extraConditions };
      if (typeof filter.isUrlFilterCaseSensitive === 'boolean') {
        condition.isUrlFilterCaseSensitive = filter.isUrlFilterCaseSensitive;
      }
      entries.push({
        rule: {
          id: entries.length + 1,
          priority: rank,
          condition,
          action,
        },
        sourceInfo,
      });
    }

    function add(filter, priority, { locale, timeZone }, suppressInherited, sourceInfo = null) {
      // A more specific policy must also suppress inherited fields that it leaves native.
      for (const types of groups) {
        if (suppressInherited) pushEntry(priority - 1, types, { type: 'allow' }, filter, {}, sourceInfo);
        if (locale) {
          pushEntry(
            priority,
            types,
            {
              type: 'modifyHeaders',
              requestHeaders: [{ header: 'Accept-Language', operation: 'set', value: locale }],
            },
            filter,
            {},
            sourceInfo,
          );
        }
      }
      // Safari does not expose these local response additions in navigation timing.
      // Its isolated script pushes the saved policy through the existing event bridge.
      if (webkit) return;
      if (locale || timeZone) {
        pushEntry(
          priority,
          documents,
          {
            type: 'modifyHeaders',
            responseHeaders: [{ header: 'Server-Timing', operation: 'append', value: 'geoalign_worker' }],
          },
          filter,
          { excludedResponseHeaders: [{ header: 'Content-Security-Policy' }] },
          sourceInfo,
        );
        // Only document responses get the local bootstrap value. Appending preserves
        // the origin's timing entries. No IP address, coordinates or rule list is included.
        pushEntry(
          priority,
          documents,
          {
            type: 'modifyHeaders',
            responseHeaders: [
              {
                header: 'Server-Timing',
                operation: 'append',
                value: 'geoalign_region;desc="' + (timeZone || '') + '|' + (locale || '') + '"',
              },
            ],
          },
          filter,
          {},
          sourceInfo,
        );
      }
    }

    const global = Util.resolveEffectivePolicy(st, '').regional;
    const values = domains.map((domain) => Util.resolveRuleRegional(st, merged[domain]));
    const hasRegional = ({ locale, timeZone }) => !!(locale || (!webkit && timeZone));
    const anyRegional = hasRegional(global) || values.some(hasRegional);
    if (!anyRegional) return { entries, unsupported, partial };

    function isPureSecurityChallengePattern(pattern) {
      const parsed = Util.parsePattern(pattern);
      if (!parsed) return false;
      if (parsed.kind === 'host') return Util.isSecurityChallengeHost(parsed.hostname);
      if (parsed.kind === 'wildcard' && parsed.subdomainOf) return Util.isSecurityChallengeHost(parsed.subdomainOf);
      return false;
    }

    function addSecurityChallengeExemptions() {
      if (!entries.length) return;
      (Util.SECURITY_CHALLENGE_DOMAINS || []).forEach((domain) => {
        const escaped = domain.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const filter = {
          regexFilter: '^https?://([^./:]+\\.)*' + escaped + '\\.?(:[0-9]+)?/',
          isUrlFilterCaseSensitive: false,
        };
        for (const types of groups) {
          pushEntry(PRIORITY_SECURITY_EXEMPT, types, { type: 'allow' }, filter);
        }
      });
    }

    if (ruleMode === 'whitelist') {
      if (!whitelist.length) return { entries, unsupported, partial };

      // 1. Whitelist baseline: every whitelisted pattern starts with the global regional policy.
      let anyLowerRegional = false;
      if (hasRegional(global)) {
        whitelist.forEach((pattern) => {
          if (isPureSecurityChallengePattern(pattern)) return;
          const filter = Util.patternToDnrFilter(pattern);
          if (!filter) return;
          add(filter, PRIORITY_WHITELIST_BASE, global, false, { pattern, isIntersection: false });
          anyLowerRegional = true;
        });
      }

      // 2. Site overrides: emit strictly over proven intersections, suppressing any broader regional rule below.
      domains.forEach((domain, index) => {
        if (isPureSecurityChallengePattern(domain)) return;
        const siteRegional = values[index];
        const siteHasRegional = hasRegional(siteRegional);
        if (!anyLowerRegional && !siteHasRegional) return;
        const priority = PRIORITY_SITE_BASE + index * 2;
        const seenFilters = new Set();
        let emittedAny = false;
        whitelist.forEach((wPattern) => {
          if (isPureSecurityChallengePattern(wPattern)) return;
          const inter = Util.intersectPatternsForDnr(wPattern, domain);
          if (inter.status !== 'ok' || !inter.filter) return;
          const dedupKey = inter.filter.regexFilter + '|' + String(inter.filter.isUrlFilterCaseSensitive);
          if (seenFilters.has(dedupKey)) return;
          seenFilters.add(dedupKey);
          add(inter.filter, priority, siteRegional, anyLowerRegional, { pattern: domain, isIntersection: true });
          emittedAny = true;
        });
        if (emittedAny && siteHasRegional) anyLowerRegional = true;
      });

      addSecurityChallengeExemptions();
      return { entries, unsupported, partial };
    }

    add({ regexFilter: '^https?://', isUrlFilterCaseSensitive: false }, PRIORITY_GLOBAL, global, false);
    domains.forEach((domain, index) => {
      if (isPureSecurityChallengePattern(domain)) return;
      const filter = Util.patternToDnrFilter(domain);
      if (!filter) return;
      add(filter, PRIORITY_SITE_BASE + index * 2, values[index], true, { pattern: domain, isIntersection: false });
    });

    if (ruleMode === 'blacklist') {
      blacklist.forEach((pattern) => {
        const filter = Util.patternToDnrFilter(pattern);
        if (!filter) return;
        for (const types of groups) {
          pushEntry(PRIORITY_BLACKLIST, types, { type: 'allow' }, filter, {}, { pattern, isIntersection: false });
        }
      });
    }
    addSecurityChallengeExemptions();
    return { entries, unsupported, partial };
  }

  function rulesFor(st) {
    return buildPlan(st).entries.map((entry, idx) => ({ ...entry.rule, id: idx + 1 }));
  }

  // Validate every configured and generated regex against the browser's RE2 engine before updateDynamicRules.
  async function compileFor(st) {
    const initial = buildPlan(st);
    if (typeof dnr?.isRegexSupported === 'function') {
      const merged = Util.getMergedDomainRules(st);
      const blacklist = Array.isArray(st.blacklistPatterns) ? st.blacklistPatterns : Util.DEFAULT_BLACKLIST_PATTERNS;
      const whitelist = Array.isArray(st.whitelistPatterns) ? st.whitelistPatterns : [];
      for (const pattern of [...blacklist, ...whitelist, ...Object.keys(merged)]) {
        const f = Util.patternToDnrFilter(pattern);
        if (f && !(await checkRegexSupported(f.regexFilter, f.isUrlFilterCaseSensitive))) {
          initial.unsupported.add(pattern);
          initial.partial.delete(pattern);
        }
      }

      const validEntries = [];
      for (const entry of initial.entries) {
        const ok = await checkRegexSupported(
          entry.rule.condition.regexFilter,
          entry.rule.condition.isUrlFilterCaseSensitive,
        );
        if (ok) {
          validEntries.push(entry);
        } else if (entry.sourceInfo?.isIntersection) {
          if (!initial.unsupported.has(entry.sourceInfo.pattern)) {
            initial.partial.add(entry.sourceInfo.pattern);
          }
        } else if (entry.sourceInfo?.pattern) {
          initial.unsupported.add(entry.sourceInfo.pattern);
          initial.partial.delete(entry.sourceInfo.pattern);
        }
      }
      return {
        rules: validEntries.map((entry, idx) => ({ ...entry.rule, id: idx + 1 })),
        unsupportedPatterns: [...initial.unsupported].sort(),
        partialPatterns: [...initial.partial].filter((p) => !initial.unsupported.has(p)).sort(),
      };
    }

    return {
      rules: initial.entries.map((entry, idx) => ({ ...entry.rule, id: idx + 1 })),
      unsupportedPatterns: [...initial.unsupported].sort(),
      partialPatterns: [...initial.partial].filter((p) => !initial.unsupported.has(p)).sort(),
    };
  }

  // Chrome replaces this extension's dynamic rules in one atomic operation.
  async function replace(rules, currentRules) {
    const current = Array.isArray(currentRules) ? currentRules : await dnr.getDynamicRules();
    if (current.length || rules.length) {
      await dnr.updateDynamicRules({ removeRuleIds: current.map((rule) => rule.id), addRules: rules });
    }
  }

  Browser.languageRules = { rulesFor, compileFor, replace };
})();
