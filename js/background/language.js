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

  function rulesFor(st) {
    if (st.paused) return [];
    const rules = [];
    const ruleMode = Util.VALID_RULE_MODES.includes(st.ruleMode) ? st.ruleMode : 'global';

    function pushRule(rank, resourceTypes, action, filter, extraConditions = {}) {
      const condition = { resourceTypes, regexFilter: filter.regexFilter, ...extraConditions };
      if (filter.isUrlFilterCaseSensitive === false) condition.isUrlFilterCaseSensitive = false;
      rules.push({
        id: rules.length + 1,
        priority: rank,
        condition,
        action,
      });
    }

    function add(filter, priority, { locale, timeZone }, suppressInherited) {
      // A more specific policy must also suppress inherited fields that it leaves native.
      for (const types of groups) {
        if (suppressInherited) pushRule(priority - 1, types, { type: 'allow' }, filter);
        if (locale) {
          pushRule(
            priority,
            types,
            {
              type: 'modifyHeaders',
              requestHeaders: [{ header: 'Accept-Language', operation: 'set', value: locale }],
            },
            filter,
          );
        }
      }
      // Safari does not expose these local response additions in navigation timing.
      // Its isolated script pushes the saved policy through the existing event bridge.
      if (webkit) return;
      if (locale || timeZone) {
        pushRule(
          priority,
          documents,
          {
            type: 'modifyHeaders',
            responseHeaders: [{ header: 'Server-Timing', operation: 'append', value: 'geoalign_worker' }],
          },
          filter,
          { excludedResponseHeaders: [{ header: 'Content-Security-Policy' }] },
        );
        // Only document responses get the local bootstrap value. Appending preserves
        // the origin's timing entries. No IP address, coordinates or rule list is included.
        pushRule(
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
        );
      }
    }

    const global = Util.resolveEffectivePolicy(st, '').regional;
    const merged = Util.getMergedDomainRules(st);
    const domains = Object.keys(merged).sort();
    const values = domains.map((domain) => Util.resolveRuleRegional(st, merged[domain]));
    const hasRegional = ({ locale, timeZone }) => !!(locale || (!webkit && timeZone));
    const anyRegional = hasRegional(global) || values.some(hasRegional);
    if (!anyRegional) return [];

    if (ruleMode === 'whitelist') {
      const whitelist = Array.isArray(st.whitelistPatterns) ? st.whitelistPatterns : [];
      if (!whitelist.length) return [];
      whitelist.forEach((pattern) => {
        const filter = Util.patternToDnrFilter(pattern);
        if (!filter) return;
        const target = Util.parseTarget(pattern);
        const regional = target ? Util.resolveEffectivePolicy(st, pattern).regional : global;
        if (hasRegional(regional)) add(filter, 10, regional, false);
      });
      domains.forEach((domain, index) => {
        const filter = Util.patternToDnrFilter(domain);
        if (!filter) return;
        const target = Util.parseTarget(domain);
        const covered = target ? !!Util.findMatchingPattern(whitelist, target) : whitelist.includes(domain);
        if (!covered) return;
        add(filter, Util.patternSpecificity(domain), values[index], true);
      });
      return rules;
    }

    add({ regexFilter: '^https?://' }, 2, global, false);
    domains.forEach((domain, index) => {
      const filter = Util.patternToDnrFilter(domain);
      if (!filter) return;
      add(filter, Util.patternSpecificity(domain), values[index], true);
    });

    if (ruleMode === 'blacklist') {
      const blacklist = Array.isArray(st.blacklistPatterns) ? st.blacklistPatterns : Util.DEFAULT_BLACKLIST_PATTERNS;
      blacklist.forEach((pattern) => {
        const filter = Util.patternToDnrFilter(pattern);
        if (!filter) return;
        for (const types of groups) {
          pushRule(5000, types, { type: 'allow' }, filter);
        }
      });
    }
    return rules;
  }

  // Chrome replaces this extension's dynamic rules in one atomic operation.
  async function replace(rules) {
    const current = await dnr.getDynamicRules();
    if (current.length || rules.length) {
      await dnr.updateDynamicRules({ removeRuleIds: current.map((rule) => rule.id), addRules: rules });
    }
  }

  Browser.languageRules = { rulesFor, replace };
})();
