(function () {
  const { Browser, Util, PlanarLaplace } = globalThis.LocationGuard;

  Browser.log('starting');

  const VALID_MODES = ['fixed', 'low', 'medium', 'high', 'real'];

  Util.events.addListener('browser.install', function () {
    Browser.gui.showPage('options.html');
  });

  Browser.init('main');

  Browser.rpc.register('apiCalledInFrame', async function (url, tabId) {
    return await Browser.rpc.call(tabId, 'apiCalledInFrame', [url]);
  });

  let storageMutationQueue = Promise.resolve();
  let dnrSyncedWithRegexCheck = null;
  let installedRulesSnapshot = null;
  let installedRulesCanonical = null;

  function canonicalizeDnrValue(value, key) {
    if (Array.isArray(value)) {
      if (key === 'resourceTypes') return [...value].sort();
      return value.map((item) => canonicalizeDnrValue(item, ''));
    }
    if (value && typeof value === 'object') {
      const sorted = {};
      for (const prop of Object.keys(value).sort()) {
        if (value[prop] !== undefined) {
          sorted[prop] = canonicalizeDnrValue(value[prop], prop);
        }
      }
      return sorted;
    }
    return value;
  }

  function canonicalizeDnrRules(rules) {
    const ordered = Array.isArray(rules) ? [...rules].sort((a, b) => (a?.id || 0) - (b?.id || 0)) : [];
    return JSON.stringify(canonicalizeDnrValue(ordered, 'rules'));
  }

  function languageInputsFingerprint(st) {
    const merged = Util.getMergedDomainRules(st);
    const domains = Object.keys(merged).sort(Util.compareRuleKeys);
    const rulesDigest = domains.map((k) => [k, merged[k].mode, Util.resolveRuleRegional(st, merged[k])]);
    return JSON.stringify({
      paused: !!st.paused,
      ruleMode: Util.VALID_RULE_MODES.includes(st.ruleMode) ? st.ruleMode : 'global',
      globalRegional: Util.resolveEffectivePolicy(st, '').regional,
      blacklist: Array.isArray(st.blacklistPatterns) ? st.blacklistPatterns : Util.DEFAULT_BLACKLIST_PATTERNS,
      whitelist: Array.isArray(st.whitelistPatterns) ? st.whitelistPatterns : [],
      rules: rulesDigest,
    });
  }

  function mutateStorage(mutator) {
    const mutation = storageMutationQueue.then(async function () {
      const st = await Browser.storage.get();
      const headers = Browser.languageRules;
      const beforeFp = languageInputsFingerprint(st);
      const result = await mutator(st);
      if (result?.error) return result;
      const afterFp = languageInputsFingerprint(st);
      const hasRegexCheck = typeof chrome.declarativeNetRequest?.isRegexSupported === 'function';
      const needsCompile = dnrSyncedWithRegexCheck !== hasRegexCheck || beforeFp !== afterFp;

      let previousRules = null;
      let previousCanonical = null;
      let after = null;
      let afterCanonical = null;
      let changed = false;
      if (needsCompile) {
        previousRules = installedRulesSnapshot ?? (await chrome.declarativeNetRequest.getDynamicRules());
        previousCanonical = installedRulesCanonical ?? canonicalizeDnrRules(previousRules);
        const compiled = await headers.compileFor(st);
        if (compiled.unsupportedPatterns.length) st.dnrUnsupportedPatterns = compiled.unsupportedPatterns;
        else delete st.dnrUnsupportedPatterns;
        if (compiled.partialPatterns.length) st.dnrPartialPatterns = compiled.partialPatterns;
        else delete st.dnrPartialPatterns;
        after = compiled.rules;
        afterCanonical = canonicalizeDnrRules(after);
        changed = previousCanonical !== afterCanonical;
        if (changed) {
          try {
            await headers.replace(after, previousRules);
          } catch {
            return { error: 'languageRulesFailed' };
          }
        }
      }
      try {
        await Browser.storage.set(st);
        if (needsCompile) {
          installedRulesSnapshot = after;
          installedRulesCanonical = afterCanonical;
          dnrSyncedWithRegexCheck = hasRegexCheck;
        }
      } catch (error) {
        if (changed && previousRules) await headers.replace(previousRules, after);
        throw error;
      }
      return result;
    });
    storageMutationQueue = mutation.catch(function () {});
    return mutation;
  }

  Browser.rpc.register('saveOptions', function (values) {
    return mutateStorage(function (st) {
      if (st.updateAccuracy != values.updateAccuracy) {
        for (const level in st.cachedPos) {
          if (!st.levels[level] || !st.cachedPos[level].position.coords || !st.cachedPos[level].position.coords.accuracy) continue;
          const epsilon = st.epsilon / st.levels[level].radius;
          const delta = Math.round(new PlanarLaplace().alphaDeltaAccuracy(epsilon, 0.9));
          st.cachedPos[level].position.coords.accuracy += (values.updateAccuracy ? 1 : -1) * delta;
        }
      }

      st.defaultLevel = values.defaultLevel;
      if (values.language === 'auto' || values.language === 'en' || values.language === 'zh_CN') st.language = values.language;
      st.paused = values.paused;
      st.hideIcon = values.hideIcon;
      st.updateAccuracy = values.updateAccuracy;
    });
  });

  Browser.rpc.register('setFixedPosNoAPI', function (value) {
    return mutateStorage(function (st) {
      st.fixedPosNoAPI = value;
    });
  });

  Browser.rpc.register('saveLevel', function (level, radius, cacheTime) {
    return mutateStorage(function (st) {
      if (cacheTime === 0 || st.levels[level].radius != radius) delete st.cachedPos[level];
      st.levels[level] = { radius: radius, cacheTime: cacheTime };
    });
  });

  Browser.rpc.register('saveFixedPos', function (position) {
    return mutateStorage(function (st) {
      const normalized = profilePosition(position);
      if (!normalized) return { error: 'selectedInvalid' };
      st.fixedPos = normalized;
      const matched = Util.findMatchingBookmark(st.savedFixedPositions, null, normalized);
      st.activeBookmarkId = matched ? matched.id : null;
      return { position: st.fixedPos, activeBookmarkId: st.activeBookmarkId };
    });
  });

  function normalizeFixedPosition(position) {
    if (!position || position.latitude == null || position.longitude == null ||
        String(position.latitude).trim() === '' || String(position.longitude).trim() === '') return null;

    const latitude = Number(position.latitude);
    const longitude = Number(position.longitude);
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
    if (latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) return null;

    return { latitude, longitude };
  }

  // Validate user input and imported settings with the browser's own ICU data.
  function regionalValue(key, value) {
    if (typeof value !== 'string' || !value || value.length > 100) return;
    try {
      if (key === 'timeZone') {
        if (/^[+-]/.test(value)) return;
        return new Intl.DateTimeFormat('en', { timeZone: value }).resolvedOptions().timeZone;
      }
      const locale = new Intl.Locale(value);
      if (locale.baseName !== locale.toString() || !Intl.DateTimeFormat.supportedLocalesOf([locale.baseName]).length) return;
      return locale.baseName;
    } catch {
      return;
    }
  }

  function profilePosition(value) {
    const pos = normalizeFixedPosition(value);
    if (!pos) return null;
    if (value.regional !== undefined) {
      if (!value.regional || typeof value.regional !== 'object' || Array.isArray(value.regional)) return null;
      pos.regional = {};
      for (const key of ['timeZone', 'locale']) {
        if (!Object.hasOwn(value.regional, key)) continue;
        const field = value.regional[key];
        const normalized = field === null ? null : regionalValue(key, field);
        if (normalized === undefined) return null;
        pos.regional[key] = normalized;
      }
    }
    const meta = value.ipProfile;
    if (!meta) return pos;
    if (!['ipwho', 'geojs', 'ipinfo'].includes(meta.provider) ||
        typeof meta.fetchedAt !== 'string' || !Number.isFinite(Date.parse(meta.fetchedAt)) ||
        typeof meta.region !== 'string') return null;
    pos.ipProfile = { provider: meta.provider, region: meta.region.slice(0, 160), fetchedAt: new Date(meta.fetchedAt).toISOString() };
    // Preserve the provider's spelling separately when ICU canonicalizes an IANA alias.
    const rawZone = meta.providerTimeZone || meta.timeZone;
    const timeZone = regionalValue('timeZone', rawZone);
    if (timeZone) {
      pos.ipProfile.timeZone = timeZone;
      if (rawZone !== timeZone) pos.ipProfile.providerTimeZone = rawZone;
    }
    // An exit country is a language suggestion, not the user's UI language.
    if (typeof meta.countryCode === 'string' && /^[A-Z]{2}$/.test(meta.countryCode)) {
      const region = meta.countryCode;
      const language = new Intl.Locale('und-' + region).maximize().language;
      const known = new Intl.DisplayNames('en', { type: 'region', fallback: 'none' }).of(region);
      if (known && region !== 'ZZ') {
        pos.ipProfile.countryCode = region;
        pos.ipProfile.locale = regionalValue('locale', language + '-' + region);
      }
    }
    return pos;
  }

  function newFixedPositionBookmarkId(bookmarks) {
    var id;
    do {
      id = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
    } while (
      bookmarks.some(function (bookmark) {
        return bookmark.id == id;
      })
    );
    return id;
  }

  // Update bound snapshots in the same mutation, without activating an unrelated profile.
  function updateCardPosition(st, bookmark, position) {
    delete bookmark.regional;
    delete bookmark.ipProfile;
    Object.assign(bookmark, position);
    if (st.activeBookmarkId === bookmark.id) st.fixedPos = position;
    for (const rule of Object.values(st.domainRules)) {
      if (rule.bookmarkId === bookmark.id) {
        rule.fixedPos = position;
        rule.label = bookmark.name;
      }
    }
  }

  Browser.rpc.register('setRegional', function (id, regional) {
    return mutateStorage(function (st) {
      const card = id && st.savedFixedPositions.find((item) => item.id === id);
      if (id && !card) return { error: 'savedNoLongerExists' };
      if (!id && st.activeBookmarkId) return { error: 'profileChanged' };
      const position = profilePosition({ ...(card || st.fixedPos), regional });
      if (!position) return { error: 'invalidRegional' };
      if (card) updateCardPosition(st, card, position);
      else st.fixedPos = position;
      return { ok: true };
    });
  });

  Browser.rpc.register('upsertFixedPositionBookmark', function (id, name, position) {
    return mutateStorage(function (st) {
      const normalizedName = String(name || '')
        .trim()
        .slice(0, 80);
      const normalizedPosition = profilePosition(position);
      st.savedFixedPositions = Array.isArray(st.savedFixedPositions) ? st.savedFixedPositions : [];

      if (!normalizedName) return { error: 'enterName' };
      if (!normalizedPosition) return { error: 'selectedInvalid' };

      const duplicate = st.savedFixedPositions.find(function (bookmark) {
        return bookmark.id != id && String(bookmark.name || '').toLowerCase() == normalizedName.toLowerCase();
      });
      if (duplicate) return { error: 'duplicateName' };

      var bookmark;
      if (id) {
        bookmark = st.savedFixedPositions.find(function (item) {
          return item.id == id;
        });
        if (!bookmark) return { error: 'savedNoLongerExists' };
        bookmark.name = normalizedName;
        updateCardPosition(st, bookmark, normalizedPosition);
      } else {
        bookmark = {
          id: newFixedPositionBookmarkId(st.savedFixedPositions),
          name: normalizedName,
          ...normalizedPosition,
        };
        st.savedFixedPositions.push(bookmark);
        st.fixedPos = normalizedPosition;
        st.activeBookmarkId = bookmark.id;
      }
      return { bookmark, bookmarks: st.savedFixedPositions, activeBookmarkId: st.activeBookmarkId };
    });
  });

  Browser.rpc.register('activateFixedPositionBookmark', function (id) {
    return mutateStorage(function (st) {
      st.savedFixedPositions = Array.isArray(st.savedFixedPositions) ? st.savedFixedPositions : [];
      const bookmark = st.savedFixedPositions.find(function (item) {
        return item.id == id;
      });
      if (!bookmark) return { error: 'savedNoLongerExists' };

      const position = profilePosition(bookmark);
      if (!position) return { error: 'selectedInvalid' };

      st.fixedPos = position;
      st.activeBookmarkId = bookmark.id;
      return { bookmark, position: st.fixedPos, activeBookmarkId: st.activeBookmarkId };
    });
  });

  Browser.rpc.register('deleteFixedPositionBookmark', function (id) {
    return mutateStorage(function (st) {
      st.savedFixedPositions = Array.isArray(st.savedFixedPositions) ? st.savedFixedPositions : [];
      const index = st.savedFixedPositions.findIndex(function (bookmark) {
        return bookmark.id == id;
      });
      if (index < 0) return { error: 'savedNoLongerExists' };

      st.savedFixedPositions.splice(index, 1);
      if (st.activeBookmarkId == id) st.activeBookmarkId = null;
      if (st.domainRules && typeof st.domainRules === 'object') {
        Object.keys(st.domainRules).forEach(function (domain) {
          const rule = st.domainRules[domain];
          if (rule && rule.bookmarkId == id) {
            rule.bookmarkId = null;
          }
        });
      }
      return { bookmarks: st.savedFixedPositions, activeBookmarkId: st.activeBookmarkId };
    });
  });

  Browser.rpc.register('setGlobalProfile', function (payload) {
    return mutateStorage(function (st) {
      if (!payload || VALID_MODES.indexOf(payload.mode) < 0) return { error: 'selectedInvalid' };
      st.savedFixedPositions = Array.isArray(st.savedFixedPositions) ? st.savedFixedPositions : [];

      if (payload.mode === 'fixed') {
        if (payload.bookmarkId) {
          const bookmark = st.savedFixedPositions.find(function (item) {
            return item.id == payload.bookmarkId;
          });
          if (!bookmark) return { error: 'savedNoLongerExists' };
          const pos = profilePosition(bookmark);
          if (!pos) return { error: 'selectedInvalid' };
          st.fixedPos = pos;
          st.activeBookmarkId = bookmark.id;
        } else if (payload.fixedPos) {
          const pos = profilePosition(payload.fixedPos);
          if (!pos) return { error: 'selectedInvalid' };
          st.fixedPos = pos;
          const matched = Util.findMatchingBookmark(st.savedFixedPositions, null, pos);
          st.activeBookmarkId = matched ? matched.id : null;
        }
      }

      st.defaultLevel = payload.mode;
      if (payload.unpause !== false) st.paused = false;
      return {
        ok: true,
        defaultLevel: st.defaultLevel,
        fixedPos: st.fixedPos,
        activeBookmarkId: st.activeBookmarkId,
        paused: st.paused,
      };
    });
  });

  Browser.rpc.register('setPaused', function (value) {
    return mutateStorage(function (st) {
      st.paused = !!value;
      return st.paused;
    });
  });

  Browser.rpc.register('setRuleMode', function (mode) {
    return mutateStorage(function (st) {
      if (!Util.VALID_RULE_MODES.includes(mode)) return { error: 'selectedInvalid' };
      st.ruleMode = mode;
      return { ok: true, ruleMode: st.ruleMode };
    });
  });

  function listKeyFor(listType) {
    if (listType === 'blacklist') return 'blacklistPatterns';
    if (listType === 'whitelist') return 'whitelistPatterns';
    return null;
  }

  function formatStoragePatternList(st, listType) {
    const key = listKeyFor(listType);
    if (!key) return [];
    const raw = Array.isArray(st[key])
      ? st[key]
      : listType === 'blacklist'
        ? Util.DEFAULT_BLACKLIST_PATTERNS.slice()
        : [];
    const formatted = Util.formatPatternList(raw);
    st[key] = formatted;
    return formatted;
  }

  function formatDomainRules(st) {
    const merged = Util.getMergedDomainRules(st);
    const domainRules = {};
    const domainLevel = {};
    for (const [rawKey, rule] of Object.entries(merged)) {
      const key = Util.normalizePattern(rawKey);
      if (!key || !rule || VALID_MODES.indexOf(rule.mode) < 0) continue;
      domainRules[key] = Object.assign({}, rule, { mode: rule.mode });
      domainLevel[key] = rule.mode;
    }
    st.domainRules = domainRules;
    st.domainLevel = domainLevel;
    return domainRules;
  }

  Browser.rpc.register('addFilterPattern', function (listType, rawPattern) {
    return mutateStorage(function (st) {
      const key = listKeyFor(listType);
      if (!key) return { error: 'selectedInvalid' };
      const pattern = Util.normalizePattern(rawPattern);
      if (!pattern) return { error: 'invalidPattern' };
      const list = formatStoragePatternList(st, listType);
      if (list.includes(pattern)) return { error: 'duplicatePattern' };
      st[key] = Util.formatPatternList(list.concat(pattern));
      return { ok: true, added: true, pattern, patterns: st[key] };
    });
  });

  Browser.rpc.register('removeFilterPattern', function (listType, rawPattern) {
    return mutateStorage(function (st) {
      const key = listKeyFor(listType);
      if (!key) return { error: 'selectedInvalid' };
      const list = formatStoragePatternList(st, listType);
      const normalized = Util.normalizePattern(rawPattern);
      const exists = list.some(function (item) {
        return item === rawPattern || (normalized && item === normalized);
      });
      if (!exists) return { ok: true, removed: false, patterns: list };
      st[key] = Util.formatPatternList(
        list.filter(function (item) {
          return item !== rawPattern && (!normalized || item !== normalized);
        }),
      );
      return { ok: true, removed: true, patterns: st[key] };
    });
  });

  Browser.rpc.register('clearFilterPatterns', function (listType) {
    return mutateStorage(function (st) {
      const key = listKeyFor(listType);
      if (!key) return { error: 'selectedInvalid' };
      st[key] = [];
      return { ok: true, patterns: [] };
    });
  });

  Browser.rpc.register('resetDefaultBlacklist', function () {
    return mutateStorage(function (st) {
      const existing = formatStoragePatternList(st, 'blacklist');
      st.blacklistPatterns = Util.formatPatternList(existing.concat(Util.DEFAULT_BLACKLIST_PATTERNS));
      return { ok: true, patterns: st.blacklistPatterns };
    });
  });

  Browser.rpc.register('setDomainRule', function (rawDomain, rule) {
    return mutateStorage(function (st) {
      const domain = Util.normalizePattern(rawDomain);
      if (!domain) return { error: 'invalidDomain' };

      formatDomainRules(st);
      st.savedFixedPositions = Array.isArray(st.savedFixedPositions) ? st.savedFixedPositions : [];

      if (!rule || rule.mode === 'inherit') {
        const existed = Object.hasOwn(st.domainRules, domain) || Object.hasOwn(st.domainLevel, domain);
        delete st.domainRules[domain];
        delete st.domainLevel[domain];
        formatDomainRules(st);
        return { ok: true, removed: existed, domain: domain, rule: null, domainRules: Util.getMergedDomainRules(st) };
      }

      if (VALID_MODES.indexOf(rule.mode) < 0) return { error: 'selectedInvalid' };

      let storedRule;
      if (rule.mode === 'fixed') {
        if (rule.bookmarkId) {
          const bookmark = st.savedFixedPositions.find(function (item) {
            return item.id == rule.bookmarkId;
          });
          if (!bookmark) return { error: 'savedNoLongerExists' };
          const pos = profilePosition(bookmark);
          if (!pos) return { error: 'selectedInvalid' };
          storedRule = {
            mode: 'fixed',
            bookmarkId: bookmark.id,
            fixedPos: pos,
            label: bookmark.name,
            updatedAt: Date.now(),
          };
        } else if (rule.fixedPos) {
          const pos = profilePosition(rule.fixedPos);
          if (!pos) return { error: 'selectedInvalid' };
          const matched = Util.findMatchingBookmark(st.savedFixedPositions, null, pos);
          storedRule = {
            mode: 'fixed',
            bookmarkId: matched ? matched.id : null,
            fixedPos: pos,
            label: String(rule.label || (matched ? matched.name : '') || '').trim().slice(0, 80),
            updatedAt: Date.now(),
          };
        } else {
          const fallbackPos = profilePosition(st.fixedPos) || { latitude: 35.6895, longitude: 139.6917 };
          const matched = Util.findMatchingBookmark(st.savedFixedPositions, st.activeBookmarkId, fallbackPos);
          storedRule = {
            mode: 'fixed',
            bookmarkId: matched ? matched.id : null,
            fixedPos: fallbackPos,
            label: matched ? matched.name : '',
            updatedAt: Date.now(),
          };
        }
      } else {
        storedRule = {
          mode: rule.mode,
          updatedAt: Date.now(),
        };
      }

      st.domainRules[domain] = storedRule;
      st.domainLevel[domain] = storedRule.mode;
      formatDomainRules(st);
      return { ok: true, domain: domain, rule: storedRule, domainRules: Util.getMergedDomainRules(st) };
    });
  });

  Browser.rpc.register('removeDomainRule', function (rawDomain) {
    return mutateStorage(function (st) {
      const domain = Util.normalizePattern(rawDomain);
      formatDomainRules(st);
      const existed = !!(domain && (Object.hasOwn(st.domainRules, domain) || Object.hasOwn(st.domainLevel, domain)));
      if (!existed) {
        return { ok: true, removed: false, domainRules: Util.getMergedDomainRules(st) };
      }
      delete st.domainRules[domain];
      delete st.domainLevel[domain];
      formatDomainRules(st);
      return { ok: true, removed: true, domainRules: Util.getMergedDomainRules(st) };
    });
  });

  Browser.rpc.register('clearDomainRules', function () {
    return mutateStorage(function (st) {
      st.domainRules = {};
      st.domainLevel = {};
      return { ok: true, domainRules: {} };
    });
  });

  Browser.rpc.register('exportConfig', async function () {
    const st = await Browser.storage.get();
    return {
      schema: 'location-guard-v3-config',
      version: 1,
      exportedAt: new Date().toISOString(),
      config: {
        language: st.language || 'auto',
        defaultLevel: VALID_MODES.indexOf(st.defaultLevel) > -1 ? st.defaultLevel : 'medium',
        ruleMode: Util.VALID_RULE_MODES.includes(st.ruleMode) ? st.ruleMode : 'global',
        blacklistPatterns: Array.isArray(st.blacklistPatterns) ? st.blacklistPatterns : Util.DEFAULT_BLACKLIST_PATTERNS.slice(),
        whitelistPatterns: Array.isArray(st.whitelistPatterns) ? st.whitelistPatterns : [],
        activeBookmarkId: st.activeBookmarkId || null,
        fixedPos: profilePosition(st.fixedPos) || { latitude: 35.6895, longitude: 139.6917 },
        fixedPosNoAPI: !!st.fixedPosNoAPI,
        updateAccuracy: !!st.updateAccuracy,
        levels: st.levels,
        savedFixedPositions: Array.isArray(st.savedFixedPositions) ? st.savedFixedPositions : [],
        domainRules: Util.getMergedDomainRules(st),
      },
    };
  });

  Browser.rpc.register('importConfig', function (payload) {
    return mutateStorage(function (st) {
      // Validate into temporary collections so a bad backup cannot partly replace live rules.
      const invalid = { error: 'invalidConfigFile' };
      const data = payload?.config;
      if (payload?.schema !== 'location-guard-v3-config' || payload.version !== 1 ||
          !VALID_MODES.includes(data?.defaultLevel) || !profilePosition(data.fixedPos) ||
          !['auto', 'en', 'zh_CN'].includes(data.language) ||
          typeof data.fixedPosNoAPI !== 'boolean' || typeof data.updateAccuracy !== 'boolean' ||
          !Array.isArray(data.savedFixedPositions) || !data.domainRules ||
          typeof data.domainRules !== 'object' || Array.isArray(data.domainRules)) return invalid;

      const ruleMode = data.ruleMode === undefined ? 'global' : data.ruleMode;
      if (!Util.VALID_RULE_MODES.includes(ruleMode)) return invalid;

      function parsePatternList(rawList, fallback) {
        if (rawList === undefined) return fallback;
        if (!Array.isArray(rawList)) return null;
        const out = [];
        for (const item of rawList) {
          if (typeof item !== 'string') return null;
          const normalized = Util.normalizePattern(item);
          if (!normalized) return null;
          if (!out.includes(normalized)) out.push(normalized);
        }
        return out;
      }

      const blacklistPatterns = parsePatternList(data.blacklistPatterns, Util.DEFAULT_BLACKLIST_PATTERNS.slice());
      const whitelistPatterns = parsePatternList(data.whitelistPatterns, []);
      if (!blacklistPatterns || !whitelistPatterns) return invalid;

      const levels = {};
      for (const level of ['low', 'medium', 'high']) {
        const { radius, cacheTime } = data.levels?.[level] || {};
        if (!Number.isFinite(radius) || radius < 40 || radius > 10000 ||
            !Number.isFinite(cacheTime) || cacheTime < 0 || cacheTime > 1440) return invalid;
        levels[level] = { radius, cacheTime };
      }

      const cards = new Map();
      const names = new Set();
      for (const card of data.savedFixedPositions) {
        const pos = profilePosition(card);
        if (!pos || typeof card.id !== 'string' || !card.id.trim() ||
            typeof card.name !== 'string' || !card.name.trim() || card.name.length > 80 ||
            cards.has(card.id) || names.has(card.name.trim().toLowerCase())) return invalid;
        cards.set(card.id, { id: card.id, name: card.name.trim(), ...pos });
        names.add(card.name.trim().toLowerCase());
      }
      if (data.activeBookmarkId != null && !cards.has(data.activeBookmarkId)) return invalid;

      // Rebuild snapshots and the legacy mode index from the same validated rules.
      const domainRules = {};
      const domainLevel = {};
      for (const [raw, rule] of Object.entries(data.domainRules)) {
        const host = Util.normalizePattern(raw);
        if (!host || Object.hasOwn(domainRules, host) || !VALID_MODES.includes(rule?.mode)) return invalid;
        const next = { mode: rule.mode };
        if (rule.mode === 'fixed') {
          if (rule.bookmarkId != null) {
            const card = cards.get(rule.bookmarkId);
            if (!card) return invalid;
            next.bookmarkId = card.id;
            next.fixedPos = profilePosition(card);
          } else if (rule.fixedPos != null) {
            next.fixedPos = profilePosition(rule.fixedPos);
            if (!next.fixedPos) return invalid;
          }
        }
        domainRules[host] = next;
        domainLevel[host] = next.mode;
      }

      Object.assign(st, {
        language: data.language, defaultLevel: data.defaultLevel,
        ruleMode, blacklistPatterns, whitelistPatterns,
        fixedPosNoAPI: data.fixedPosNoAPI, updateAccuracy: data.updateAccuracy,
        activeBookmarkId: data.activeBookmarkId ?? null,
        fixedPos: profilePosition(cards.get(data.activeBookmarkId) || data.fixedPos),
        savedFixedPositions: [...cards.values()], levels, domainRules, domainLevel, cachedPos: {},
      });
      return { ok: true, counts: { bookmarks: cards.size, rules: Object.keys(domainRules).length } };
    });
  });

  function ipPosition(result) {
    return profilePosition({
      latitude: result.latitude, longitude: result.longitude,
      ipProfile: {
        provider: result.provider, fetchedAt: result.fetchedAt,
        timeZone: result.timezone, countryCode: result.countryCode,
        region: [...new Set([result.city, result.region, result.country].filter(Boolean))].join(', '),
      },
    });
  }

  Browser.rpc.register('lookupIp', async function (provider, locale) {
    const selected = provider || 'ipwho';
    const result = await globalThis.LocationGuardIPLookup.lookup(selected, locale || 'en');
    await mutateStorage(function (st) { st.lastIpLookup = result; });
    return { ...result, ...ipPosition(result) };
  });

  Browser.rpc.register('refreshIpProfile', async function (id, locale) {
    // Keep network I/O outside the write queue. Re-read before applying a result.
    const st = await Browser.storage.get();
    const source = st.savedFixedPositions.find((card) => card.id === id)?.ipProfile;
    if (!source) return { error: 'savedNoLongerExists' };
    const result = await globalThis.LocationGuardIPLookup.lookup(source.provider, locale);
    const position = ipPosition(result);
    if (!position) return { error: 'queryFailed' };
    return mutateStorage(function (current) {
      const card = current.savedFixedPositions.find((item) => item.id === id);
      if (card?.ipProfile?.provider !== source.provider || card.ipProfile.fetchedAt !== source.fetchedAt)
        return { error: 'profileChanged' };
      if (card.regional) position.regional = card.regional;
      updateCardPosition(current, card, position);
      return { ok: true };
    });
  });

  Browser.rpc.register('clearLevelCache', function (level) {
    return mutateStorage(function (st) {
      if (!['low', 'medium', 'high'].includes(level)) return { error: 'selectedInvalid' };
      delete st.cachedPos[level];
    });
  });

  Browser.rpc.register('clearCache', function () {
    return mutateStorage(function (st) {
      st.cachedPos = {};
    });
  });

  Browser.rpc.register('setHideIcon', function (value) {
    return mutateStorage(function (st) {
      st.hideIcon = value;
    });
  });

  Browser.rpc.register('togglePaused', function () {
    return mutateStorage(function (st) {
      st.paused = !st.paused;
      return st.paused;
    });
  });

  Browser.rpc.register('setDomainLevel', function (domain, level) {
    return mutateStorage(function (st) {
      st.domainLevel = st.domainLevel || {};
      st.domainRules = st.domainRules || {};
      const normalized = Util.normalizePattern(domain) || domain;
      if (level == st.defaultLevel) {
        delete st.domainLevel[domain];
        delete st.domainLevel[normalized];
        delete st.domainRules[domain];
        delete st.domainRules[normalized];
      } else {
        st.domainLevel[normalized] = level;
        st.domainRules[normalized] = { mode: level, updatedAt: Date.now() };
      }
    });
  });

  Browser.rpc.register('cachePosition', function (level, candidate, sourceUpdateAccuracy, sourceRadius) {
    return mutateStorage(function (st) {
      const config = st.levels[level];
      if (!config) return candidate.position;

      const cached = st.cachedPos[level];
      if (cached && (Date.now() - cached.epoch) / 60000 < config.cacheTime) return cached.position;

      if (config.radius != sourceRadius || config.cacheTime <= 0) return candidate.position;

      if (st.updateAccuracy != sourceUpdateAccuracy && candidate.position.coords.accuracy) {
        const epsilon = st.epsilon / config.radius;
        const delta = Math.round(new PlanarLaplace().alphaDeltaAccuracy(epsilon, 0.9));
        candidate.position.coords.accuracy += (st.updateAccuracy ? 1 : -1) * delta;
      }

      st.cachedPos[level] = candidate;
      return candidate.position;
    });
  });

  // Session storage is isolated from content scripts, persistent settings and JSON backups.
  let logQueue = Promise.resolve();
  function writeLog(entry) {
    const pending = logQueue.then(async function () {
      const rows = entry ? (await chrome.storage.session.get('requestLog')).requestLog || [] : [];
      if (entry) rows.unshift(entry);
      await chrome.storage.session.set({ requestLog: rows.slice(0, 50) });
    });
    logQueue = pending.catch(() => {});
    return pending;
  }

  Browser.rpc.register('recordRequest', function (request) {
    const domain = Util.normalizeDomain(request.domain);
    if (!domain || !VALID_MODES.includes(request.mode)) return;
    const entry = {
      domain, time: Date.now(), mode: request.mode, success: !!request.success,
      scope: request.scope === 'site' ? 'site' : 'global', paused: !!request.paused,
    };
    if (entry.success && entry.mode !== 'real' && !entry.paused) entry.coords = normalizeFixedPosition(request.coords);
    return writeLog(entry);
  });

  Browser.rpc.register('clearRequestLog', () => writeLog());

  // Reconcile persisted browser rules after an update or an interrupted write.
  function restoreLanguageRules() {
    storageMutationQueue = storageMutationQueue.then(async () => {
      const settings = await Browser.storage.get();
      const hasRegexCheck = typeof chrome.declarativeNetRequest?.isRegexSupported === 'function';
      const current = installedRulesSnapshot ?? (await chrome.declarativeNetRequest.getDynamicRules());
      const currentCanonical = installedRulesCanonical ?? canonicalizeDnrRules(current);
      const compiled = await Browser.languageRules.compileFor(settings);
      const nextCanonical = canonicalizeDnrRules(compiled.rules);
      if (currentCanonical !== nextCanonical) {
        await Browser.languageRules.replace(compiled.rules, current);
      }
      installedRulesSnapshot = compiled.rules;
      installedRulesCanonical = nextCanonical;
      dnrSyncedWithRegexCheck = hasRegexCheck;
      const prevUnsupported = JSON.stringify(settings.dnrUnsupportedPatterns || []);
      const prevPartial = JSON.stringify(settings.dnrPartialPatterns || []);
      if (
        prevUnsupported !== JSON.stringify(compiled.unsupportedPatterns) ||
        prevPartial !== JSON.stringify(compiled.partialPatterns)
      ) {
        if (compiled.unsupportedPatterns.length) settings.dnrUnsupportedPatterns = compiled.unsupportedPatterns;
        else delete settings.dnrUnsupportedPatterns;
        if (compiled.partialPatterns.length) settings.dnrPartialPatterns = compiled.partialPatterns;
        else delete settings.dnrPartialPatterns;
        await Browser.storage.set(settings);
      }
    }).catch(() => console.warn('GeoAlign: unable to restore language rules'));
  }
  chrome.runtime.onInstalled.addListener(restoreLanguageRules);
  chrome.runtime.onStartup?.addListener(restoreLanguageRules);

  Browser.rpc.register('restoreDefaults', function () {
    const reset = storageMutationQueue.then(async function () {
      await Browser.languageRules.replace([], installedRulesSnapshot);
      installedRulesSnapshot = [];
      installedRulesCanonical = canonicalizeDnrRules([]);
      dnrSyncedWithRegexCheck = typeof chrome.declarativeNetRequest?.isRegexSupported === 'function';
      await Browser.storage.clear();
      if (chrome.storage.session) await writeLog();
      return await Browser.storage.get();
    });
    storageMutationQueue = reset.catch(function () {});
    return reset;
  });

  if (Browser.testing) {
    Browser.rpc.register('nestedTestMain', async function (tabId) {
      Browser.log('in nestedTestMain, call from ', tabId, 'calling back nestedTestTab');

      const res = await Browser.rpc.call(tabId, 'nestedTestTab', []);
      Browser.log('got from nestedTestTab', res, "adding '_foo' and sending back");
      return res + '_foo';
    });
  }
})();
