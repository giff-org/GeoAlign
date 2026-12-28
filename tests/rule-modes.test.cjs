const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const messageListeners = [];
let session = {};
let stored = {};

function clone(value) {
  if (value === undefined) return undefined;
  return JSON.parse(JSON.stringify(value));
}

let headerRules = [];
const chrome = {
  declarativeNetRequest: {
    getDynamicRules: async () => headerRules,
    updateDynamicRules: async ({ addRules }) => {
      headerRules = clone(addRules);
    },
  },
  runtime: {
    getManifest: () => ({ action: {}, update_url: 'https://updates.invalid' }),
    getURL: (p) => 'chrome-extension://test/' + p,
    onInstalled: { addListener: () => {} },
    onMessage: { addListener: (listener) => messageListeners.push(listener) },
    sendMessage(message, callback) {
      if (callback) callback();
    },
  },
  storage: {
    session: {
      async get() {
        return clone(session);
      },
      async set(items) {
        Object.assign(session, clone(items));
      },
    },
    local: {
      get(key, callback) {
        setTimeout(() => callback({ [key]: clone(stored[key]) }), 0);
      },
      set(items, callback) {
        setTimeout(() => {
          stored = Object.assign(stored, clone(items));
          if (callback) callback();
        }, 0);
      },
      clear(callback) {
        setTimeout(() => {
          stored = {};
          if (callback) callback();
        }, 0);
      },
    },
  },
  tabs: {
    query(options, callback) {
      callback([]);
    },
    sendMessage(tabId, message, callback) {
      if (callback) callback(null);
    },
    create() {},
    remove() {},
  },
  action: {
    setTitle: async () => {},
    setBadgeText: async () => {},
    setBadgeBackgroundColor: async () => {},
    setPopup: async () => {},
    setIcon: async () => {},
  },
};

const bgContext = vm.createContext({
  URL,
  chrome,
  console,
  navigator: { userAgent: '' },
  setTimeout,
  clearTimeout,
  Date,
});

bgContext.importScripts = (...paths) => {
  for (const scriptPath of paths) {
    vm.runInContext(fs.readFileSync(path.join('js', scriptPath), 'utf8'), bgContext, { filename: scriptPath });
  }
};

vm.runInContext(fs.readFileSync('js/background.js', 'utf8'), bgContext, { filename: 'background.js' });

function send(method, args = []) {
  return new Promise((resolve) => {
    const res = messageListeners[0]({ method, args }, { tab: { id: 9 } }, resolve);
    if (res === undefined) throw Error('Missing RPC: ' + method);
    if (res === false) resolve();
  });
}

async function simulateContentGeolocation(
  pageUrl,
  realCoords = { latitude: 39.9042, longitude: 116.4074, accuracy: 15 },
) {
  const windowListeners = [];
  const win = {
    location: { href: pageUrl },
    origin: new URL(pageUrl).origin,
    top: null,
    addEventListener(type, fn) {
      if (type === 'message') windowListeners.push(fn);
    },
    postMessage(data) {
      queueMicrotask(() => {
        windowListeners.forEach((fn) => fn({ data, source: win, origin: win.origin }));
      });
    },
  };
  win.top = win;

  let nativeGeoCalled = false;
  const nav = {
    userAgent: '',
    geolocation: {
      getCurrentPosition(success) {
        nativeGeoCalled = true;
        success({ coords: clone(realCoords), timestamp: 1000 });
      },
      watchPosition() {},
      clearWatch() {},
    },
  };

  const tabChrome = Object.assign({}, chrome, {
    runtime: Object.assign({}, chrome.runtime, {
      onMessage: { addListener: () => {} },
      sendMessage(...args) {
        const cb = typeof args[args.length - 1] === 'function' ? args[args.length - 1] : () => {};
        const msg = args.length >= 2 && typeof args[1] === 'object' ? args[1] : args[0];
        if (msg && msg.method && messageListeners[0]) {
          messageListeners[0](msg, { tab: { id: 9 } }, cb);
        } else {
          cb();
        }
      },
    }),
  });

  const contentCtx = vm.createContext({
    URL,
    chrome: tabChrome,
    window: win,
    document: { getElementById: () => null },
    navigator: nav,
    console,
    setTimeout,
    clearTimeout,
    Date,
    Math,
  });

  vm.runInContext(fs.readFileSync('js/common.js', 'utf8'), contentCtx, { filename: 'common.js' });
  vm.runInContext(fs.readFileSync('js/content/content.js', 'utf8'), contentCtx, { filename: 'content.js' });

  const rpc = new contentCtx.LocationGuard.PostRPC('page-content', win, win, win.origin);
  const res = await rpc.call('getNoisyPosition', [{}]);
  return { result: res, nativeGeoCalled };
}

function matchingDnrRules(url, resourceType = 'main_frame') {
  return headerRules
    .filter((rule) => {
      if (rule.condition.resourceTypes && !rule.condition.resourceTypes.includes(resourceType)) return false;
      // Chrome MV3 declarativeNetRequest defaults isUrlFilterCaseSensitive to false when omitted.
      const flags = rule.condition.isUrlFilterCaseSensitive === true ? '' : 'i';
      return new RegExp(rule.condition.regexFilter, flags).test(url);
    })
    .sort((a, b) => b.priority - a.priority);
}

function maxAllowPriority(matched) {
  const allow = matched.find((r) => r.action.type === 'allow');
  return allow ? allow.priority : -1;
}

function dnrLocaleFor(url) {
  const matched = matchingDnrRules(url, 'main_frame');
  const cutoff = maxAllowPriority(matched);
  const reqRule = matched.find(
    (r) => r.priority > cutoff && r.action.type === 'modifyHeaders' && r.action.requestHeaders?.length,
  );
  return reqRule?.action.requestHeaders[0]?.value;
}

function dnrRegionMarkerFor(url) {
  const matched = matchingDnrRules(url, 'main_frame');
  const cutoff = maxAllowPriority(matched);
  const markers = matched
    .filter(
      (r) =>
        r.priority > cutoff &&
        r.action.type === 'modifyHeaders' &&
        r.action.responseHeaders?.some((h) => h.header === 'Server-Timing' && h.value.startsWith('geoalign_region;')),
    )
    .map((r) => r.action.responseHeaders[0].value);
  return markers.at(-1);
}

(async () => {
  const { Util, Browser } = bgContext.LocationGuard;
  const initial = await Browser.storage.get();
  assert.equal(initial.ruleMode, 'global');
  assert.ok(initial.blacklistPatterns.includes('127.0.0.0/8'));
  assert.ok(initial.blacklistPatterns.includes('192.168.0.0/16'));
  assert.ok(initial.blacklistPatterns.includes('10.0.0.0/8'));
  assert.ok(initial.blacklistPatterns.includes('172.16.0.0/12'));
  assert.ok(initial.blacklistPatterns.includes('localhost'));
  assert.ok(initial.blacklistPatterns.includes('::1'));
  assert.deepEqual(clone(initial.whitelistPatterns), []);

  // Configure global fixed Tokyo location with regional timeZone & locale
  const tokyo = {
    latitude: 35.6895,
    longitude: 139.6917,
    regional: { timeZone: 'Asia/Tokyo', locale: 'ja-JP' },
  };
  const card = (await send('upsertFixedPositionBookmark', [null, 'Tokyo', tokyo])).bookmark;
  await send('setGlobalProfile', [{ mode: 'fixed', bookmarkId: card.id }]);

  const policy = (url) => Util.resolveEffectivePolicy(stored.global, url);

  // 1. Global mode: applies to everything, including 127.0.0.1 and LAN IPs
  assert.equal(policy('http://127.0.0.1:8080/').effectiveMode, 'fixed');
  assert.equal(policy('http://192.168.1.10/').effectiveMode, 'fixed');
  assert.equal(policy('https://example.com/').effectiveMode, 'fixed');
  assert.equal(dnrLocaleFor('http://192.168.1.10/'), 'ja-JP');

  // 2. Blacklist mode: default LAN / loopback / IPv6 local rules bypass protection
  assert.equal((await send('setRuleMode', ['blacklist'])).ok, true);
  assert.equal(stored.global.ruleMode, 'blacklist');

  const bypassedUrls = [
    'http://localhost/',
    'http://localhost:3000/app',
    'http://dev.localhost:5173/',
    'http://printer.local/',
    'http://127.0.0.1/',
    'http://127.0.0.1:8080/',
    'http://127.255.255.254/',
    'http://10.0.0.1/',
    'http://10.255.255.1:9000/',
    'http://172.16.0.1/',
    'http://172.31.255.254/',
    'http://192.168.0.1/',
    'http://192.168.1.100:8080/',
    'http://169.254.169.254/',
    'http://[::1]/',
    'http://[::1]:8080/',
    'http://[fc00::1]/',
    'http://[fd12:3456::1]:3000/',
    'http://[fe80::1]/',
  ];
  for (const url of bypassedUrls) {
    const p = policy(url);
    assert.equal(p.bypassedByMode, 'blacklist', url);
    assert.equal(p.effectiveMode, 'real', url);
    assert.equal(p.isProtected, false, url);
    assert.deepEqual(clone(p.regional), {}, url);
    assert.equal(dnrLocaleFor(url), undefined, 'DNR must bypass ' + url);
  }

  // Non-local IPs & domains remain protected in blacklist mode
  const protectedUrls = [
    'https://example.com/',
    'http://8.8.8.8/',
    'http://172.15.255.254/',
    'http://172.32.0.1/',
    'http://192.169.0.1/',
    'http://[2001:4860:4860::8888]/',
  ];
  for (const url of protectedUrls) {
    const p = policy(url);
    assert.equal(p.bypassedByMode, null, url);
    assert.equal(p.effectiveMode, 'fixed', url);
    assert.equal(p.isProtected, true, url);
    assert.equal(p.regional.locale, 'ja-JP', url);
    assert.equal(dnrLocaleFor(url), 'ja-JP', 'DNR must protect ' + url);
  }

  // Verify actual content script geolocation interception in blacklist mode
  const lanGeo = await simulateContentGeolocation('http://192.168.1.50:3000/dashboard');
  assert.equal(lanGeo.nativeGeoCalled, true);
  assert.equal(lanGeo.result.position.coords.latitude, 39.9042);

  const publicGeo = await simulateContentGeolocation('https://public-site.example/');
  assert.equal(publicGeo.nativeGeoCalled, false);
  assert.equal(publicGeo.result.position.coords.latitude, 35.6895);

  // Add custom wildcard, CIDR, and regex patterns to blacklist
  assert.equal((await send('addFilterPattern', ['blacklist', '*.corp.example'])).ok, true);
  assert.equal((await send('addFilterPattern', ['blacklist', '203.0.113.0/24'])).ok, true);
  assert.equal((await send('addFilterPattern', ['blacklist', '/^internal-\\d+\\.dev$/i'])).ok, true);
  assert.equal((await send('addFilterPattern', ['blacklist', '*bypass*'])).ok, true);
  assert.equal((await send('addFilterPattern', ['blacklist', '203.0.113.0/24'])).error, 'duplicatePattern');

  assert.equal(policy('https://git.corp.example/').bypassedByMode, 'blacklist');
  assert.equal(policy('https://corp.example/').bypassedByMode, null);
  assert.equal(policy('http://203.0.113.42:8443/').bypassedByMode, 'blacklist');
  assert.equal(policy('http://203.0.114.1/').bypassedByMode, null);
  assert.equal(policy('https://internal-42.dev/').bypassedByMode, 'blacklist');
  assert.equal(policy('https://INTERNAL-7.dev/').bypassedByMode, 'blacklist');
  assert.equal(policy('https://my-bypass-host.org/').bypassedByMode, 'blacklist');
  assert.equal(dnrLocaleFor('https://git.corp.example/'), undefined);
  assert.equal(dnrLocaleFor('http://203.0.113.42:8443/'), undefined);
  assert.equal(dnrLocaleFor('https://internal-42.dev/'), undefined);

  // Removing & clearing & restoring default blacklist preserves custom items
  await send('removeFilterPattern', ['blacklist', '127.0.0.0/8']);
  assert.equal(policy('http://127.0.0.1/').bypassedByMode, null);
  await send('resetDefaultBlacklist');
  assert.equal(policy('http://127.0.0.1/').bypassedByMode, 'blacklist');
  assert.ok(stored.global.blacklistPatterns.includes('*.corp.example'));

  // 3. Whitelist mode: ONLY listed domains/IPs/wildcards/regexes run plugin rules
  assert.equal((await send('setRuleMode', ['whitelist'])).ok, true);
  assert.equal(policy('https://example.com/').bypassedByMode, 'whitelist');
  assert.equal(policy('https://example.com/').effectiveMode, 'real');
  assert.deepEqual(headerRules, []);

  // Even a per-site rule must NOT execute if the site is not in the whitelist
  const ny = { latitude: 40.7128, longitude: -74.006, regional: { timeZone: 'America/New_York', locale: 'en-US' } };
  const nyCard = (await send('upsertFixedPositionBookmark', [null, 'NY', ny])).bookmark;
  await send('setGlobalProfile', [{ mode: 'fixed', bookmarkId: card.id }]);
  await send('setDomainRule', ['maps.target.com', { mode: 'fixed', bookmarkId: nyCard.id }]);
  assert.equal(policy('https://maps.target.com/').bypassedByMode, 'whitelist');
  assert.equal(policy('https://maps.target.com/').effectiveMode, 'real');
  assert.equal(dnrLocaleFor('https://maps.target.com/'), undefined);

  const nonWlGeo = await simulateContentGeolocation('https://maps.target.com/');
  assert.equal(nonWlGeo.nativeGeoCalled, true);
  assert.equal(nonWlGeo.result.position.coords.latitude, 39.9042);

  // Now add patterns to whitelist: wildcard, IP, CIDR, regex
  assert.equal((await send('addFilterPattern', ['whitelist', '*.target.com'])).ok, true);
  assert.equal((await send('addFilterPattern', ['whitelist', '198.51.100.0/24'])).ok, true);
  assert.equal((await send('addFilterPattern', ['whitelist', '1.1.1.1'])).ok, true);
  assert.equal((await send('addFilterPattern', ['whitelist', '/^app-\\d+\\.demo\\.test$/'])).ok, true);

  // Whitelisted site with per-site rule gets its per-site rule (NY); other whitelisted sites get global (Tokyo)
  assert.equal(policy('https://maps.target.com/').bypassedByMode, null);
  assert.equal(policy('https://maps.target.com/').bookmark.id, nyCard.id);
  assert.equal(policy('https://maps.target.com/').regional.locale, 'en-US');
  assert.equal(dnrLocaleFor('https://maps.target.com/'), 'en-US');

  assert.equal(policy('https://news.target.com/').bypassedByMode, null);
  assert.equal(policy('https://news.target.com/').bookmark.id, card.id);
  assert.equal(dnrLocaleFor('https://news.target.com/'), 'ja-JP');

  assert.equal(policy('http://198.51.100.25:8080/').effectiveMode, 'fixed');
  assert.equal(dnrLocaleFor('http://198.51.100.25:8080/'), 'ja-JP');
  assert.equal(policy('http://1.1.1.1/').effectiveMode, 'fixed');
  assert.equal(policy('https://app-9.demo.test/').effectiveMode, 'fixed');
  assert.equal(dnrLocaleFor('https://app-9.demo.test/'), 'ja-JP');

  // Unlisted site stays real
  assert.equal(policy('https://other.com/').bypassedByMode, 'whitelist');
  assert.equal(dnrLocaleFor('https://other.com/'), undefined);

  const wlGeo = await simulateContentGeolocation('https://maps.target.com/');
  assert.equal(wlGeo.nativeGeoCalled, false);
  assert.equal(wlGeo.result.position.coords.latitude, 40.7128);

  // 4. Per-site rules also support CIDR, general wildcard, IPv4, IPv6, and regex with specificity ordering
  await send('setRuleMode', ['global']);
  await send('setDomainRule', ['192.168.0.0/16', { mode: 'low' }]);
  await send('setDomainRule', ['192.168.1.0/24', { mode: 'high' }]);
  await send('setDomainRule', ['192.168.1.5', { mode: 'real' }]);
  await send('setDomainRule', ['192.168.1.5:9000', { mode: 'medium' }]);
  await send('setDomainRule', ['/^svc-[a-z]+\\.internal$/', { mode: 'low' }]);
  await send('setDomainRule', ['127.*', { mode: 'real' }]);

  assert.equal(policy('http://192.168.2.10/').effectiveMode, 'low');
  assert.equal(policy('http://192.168.1.10/').effectiveMode, 'high');
  assert.equal(policy('http://192.168.1.5/').effectiveMode, 'real');
  assert.equal(policy('http://192.168.1.5:8080/').effectiveMode, 'real');
  assert.equal(policy('http://192.168.1.5:9000/').effectiveMode, 'medium');
  assert.equal(policy('http://svc-auth.internal/').effectiveMode, 'low');
  assert.equal(policy('http://127.0.0.1:3000/').effectiveMode, 'real');

  // 5. Pattern classification & validation
  assert.equal(Util.classifyPattern('example.com'), 'domain');
  assert.equal(Util.classifyPattern('127.0.0.1'), 'ip');
  assert.equal(Util.classifyPattern('::1'), 'ip');
  assert.equal(Util.classifyPattern('[::1]:8080'), 'ip');
  assert.equal(Util.classifyPattern('192.168.0.0/16'), 'cidr');
  assert.equal(Util.classifyPattern('fc00::/7'), 'cidr');
  assert.equal(Util.classifyPattern('*.example.com'), 'wildcard');
  assert.equal(Util.classifyPattern('127.*'), 'wildcard');
  assert.equal(Util.classifyPattern('/^10\\./i'), 'regex');

  for (const invalid of ['', '   ', '*', '*.*', 'a b.com', '/[unclosed/', '//', '/abc/g', '192.168.1.0/33', '999.1.1.1/24', '::1/129', 'ftp://example.com', '__proto__']) {
    assert.equal(Util.normalizePattern(invalid), '', 'must reject: ' + invalid);
    assert.equal((await send('addFilterPattern', ['blacklist', invalid])).error, 'invalidPattern', invalid);
  }

  // 5b. Canonical CIDR formatting, list formatting, suggestions, and idempotent add/remove
  assert.equal(Util.normalizePattern('192.168.1.50/24'), '192.168.1.0/24');
  assert.equal(Util.normalizePattern('127.0.0.1/8'), '127.0.0.0/8');
  assert.equal(Util.normalizePattern('fc00::1234/7'), 'fc00::/7');
  assert.deepEqual(
    clone(Util.formatPatternList(['  Example.COM  ', 'example.com', '192.168.1.99/24', '192.168.1.0/24', 'bad host', '[::1]', '::1'])),
    ['example.com', '192.168.1.0/24', '::1'],
  );
  assert.deepEqual(clone(Util.suggestPatternsForHost('maps.google.com')), ['maps.google.com', '*.google.com']);
  assert.deepEqual(clone(Util.suggestPatternsForHost('example.com')), ['example.com', '*.example.com']);
  assert.deepEqual(clone(Util.suggestPatternsForHost('192.168.1.50:8080')), [
    '192.168.1.50:8080',
    '192.168.1.50',
    '192.168.1.0/24',
  ]);
  assert.deepEqual(clone(Util.suggestPatternsForHost('[::1]:3000')), ['[::1]:3000', '::1']);

  // Duplicate add across equivalent spellings is rejected; concurrent/repeated remove is idempotent
  const [addFirst, addSecond] = await Promise.all([
    send('addFilterPattern', ['whitelist', '198.51.100.77/24']),
    send('addFilterPattern', ['whitelist', '198.51.100.0/24']),
  ]);
  assert.equal(addFirst.error, 'duplicatePattern');
  assert.equal(addSecond.error, 'duplicatePattern');

  const [remFirst, remSecond] = await Promise.all([
    send('removeFilterPattern', ['whitelist', '1.1.1.1']),
    send('removeFilterPattern', ['whitelist', '1.1.1.1']),
  ]);
  assert.equal(remFirst.ok, true);
  assert.equal(remFirst.removed, true);
  assert.equal(remSecond.ok, true);
  assert.equal(remSecond.removed, false);
  assert.equal(stored.global.whitelistPatterns.filter((p) => p === '1.1.1.1').length, 0);

  // Dirty storage gets auto-formatted on next mutation
  stored.global.whitelistPatterns.push('  DUP.Test ', 'dup.test', 'invalid pattern');
  await send('addFilterPattern', ['whitelist', 'clean.test']);
  assert.equal(stored.global.whitelistPatterns.includes('dup.test'), true);
  assert.equal(stored.global.whitelistPatterns.filter((p) => p === 'dup.test').length, 1);
  assert.equal(stored.global.whitelistPatterns.includes('invalid pattern'), false);
  await send('removeFilterPattern', ['whitelist', 'dup.test']);
  await send('removeFilterPattern', ['whitelist', 'clean.test']);

  // 6. Exhaustive check of IPv4 CIDR -> RE2 regex equivalence for boundary octets
  const cidrCases = [
    ['10.0.0.0/8', ['10.0.0.0', '10.255.255.255', '9.255.255.255', '11.0.0.0']],
    ['172.16.0.0/12', ['172.16.0.0', '172.20.1.5', '172.31.255.255', '172.15.255.255', '172.32.0.0']],
    ['192.168.0.0/16', ['192.168.0.0', '192.168.255.255', '192.167.255.255', '192.169.0.0']],
    ['192.168.1.128/25', ['192.168.1.128', '192.168.1.255', '192.168.1.127', '192.168.2.128']],
    ['100.64.0.0/10', ['100.64.0.0', '100.127.255.255', '100.63.255.255', '100.128.0.0']],
    ['192.168.1.64/26', ['192.168.1.64', '192.168.1.127', '192.168.1.63', '192.168.1.128']],
  ];
  for (const [cidr, samples] of cidrCases) {
    const filter = Util.patternToDnrFilter(cidr);
    assert.ok(filter && filter.regexFilter, cidr);
    const re = new RegExp(filter.regexFilter);
    for (const ip of samples) {
      assert.equal(re.test('http://' + ip + '/'), Util.matchPattern(cidr, ip), `${cidr} vs ${ip}`);
    }
  }

  // 7. Export / Import round-trip + backward compatibility with older backups
  await send('setRuleMode', ['blacklist']);
  const exported = await send('exportConfig');
  assert.equal(exported.config.ruleMode, 'blacklist');
  assert.ok(exported.config.blacklistPatterns.includes('127.0.0.0/8'));
  assert.ok(exported.config.whitelistPatterns.includes('*.target.com'));
  assert.ok(exported.config.domainRules['192.168.0.0/16']);

  await send('restoreDefaults');
  assert.equal(stored.global.ruleMode, 'global');
  assert.equal((await send('importConfig', [exported])).ok, true);
  assert.equal(stored.global.ruleMode, 'blacklist');
  assert.ok(stored.global.whitelistPatterns.includes('/^app-\\d+\\.demo\\.test$/'));

  // Older v1 backup without ruleMode / blacklistPatterns / whitelistPatterns
  const legacyBackup = clone(exported);
  delete legacyBackup.config.ruleMode;
  delete legacyBackup.config.blacklistPatterns;
  delete legacyBackup.config.whitelistPatterns;
  assert.equal((await send('importConfig', [legacyBackup])).ok, true);
  assert.equal(stored.global.ruleMode, 'global');
  assert.ok(stored.global.blacklistPatterns.includes('127.0.0.0/8'));
  assert.deepEqual(clone(stored.global.whitelistPatterns), []);

  // Invalid ruleMode / invalid pattern in backup must fail atomically
  const badBackup = clone(exported);
  badBackup.config.ruleMode = 'unknown';
  assert.equal((await send('importConfig', [badBackup])).error, 'invalidConfigFile');
  const badListBackup = clone(exported);
  badListBackup.config.blacklistPatterns = ['/[bad/'];
  assert.equal((await send('importConfig', [badListBackup])).error, 'invalidConfigFile');

  // 8. Regression: Idempotent bare host:port vs full URL normalization (http://example.org:443/ & https://example.org:80/)
  await send('restoreDefaults');
  const tokyoCard = (await send('upsertFixedPositionBookmark', [null, 'Tokyo2', tokyo])).bookmark;
  await send('setGlobalProfile', [{ mode: 'fixed', bookmarkId: tokyoCard.id }]);
  await send('setRuleMode', ['blacklist']);

  assert.equal(Util.normalizeDomain('http://example.org:443/path'), 'example.org:443');
  assert.equal(Util.normalizeDomain('example.org:443'), 'example.org:443');
  assert.equal(Util.normalizePattern('http://example.org:443/'), 'example.org:443');
  assert.equal(Util.normalizePattern('example.org:443'), 'example.org:443');
  assert.equal(Util.normalizePattern('https://example.org:80/'), 'example.org:80');
  assert.equal(Util.normalizePattern('example.org:80'), 'example.org:80');
  assert.equal(Util.normalizePattern('https://example.org:443/'), 'example.org');
  assert.equal(Util.normalizePattern('http://example.org:80/'), 'example.org');

  const add443 = await send('addFilterPattern', ['blacklist', 'http://example.org:443/']);
  assert.equal(add443.ok, true);
  assert.equal(add443.pattern, 'example.org:443');
  assert.ok(add443.patterns.includes('example.org:443'));
  assert.ok(!add443.patterns.includes('example.org'));

  await send('setDomainRule', ['http://site-port.example:443/app', { mode: 'low' }]);
  const reloadedSt = await Browser.storage.get();
  assert.ok(reloadedSt.blacklistPatterns.includes('example.org:443'));
  assert.ok(Object.hasOwn(reloadedSt.domainRules, 'site-port.example:443'));

  const portBackup = await send('exportConfig');
  assert.ok(portBackup.config.blacklistPatterns.includes('example.org:443'));
  assert.ok(Object.hasOwn(portBackup.config.domainRules, 'site-port.example:443'));
  assert.equal((await send('importConfig', [portBackup])).ok, true);
  const afterPortImport = await Browser.storage.get();
  assert.ok(afterPortImport.blacklistPatterns.includes('example.org:443'));
  assert.ok(Object.hasOwn(afterPortImport.domainRules, 'site-port.example:443'));

  // Port 443 over HTTP is bypassed, while :8888 and default HTTP :80 remain protected!
  assert.equal(policy('http://example.org:443/').bypassedByMode, 'blacklist');
  assert.equal(dnrLocaleFor('http://example.org:443/'), undefined);
  assert.equal(policy('http://example.org:8888/').bypassedByMode, null);
  assert.equal(policy('http://example.org:8888/').isProtected, true);
  assert.equal(dnrLocaleFor('http://example.org:8888/'), 'ja-JP');
  assert.equal(policy('http://example.org/').bypassedByMode, null);
  assert.equal(dnrLocaleFor('http://example.org/'), 'ja-JP');

  // 9. Regression: parseTarget rejects non-concrete patterns & Whitelist DNR compiles exact intersections
  assert.equal(Util.parseTarget('10.0.0.0/8'), null);
  assert.equal(Util.parseTarget('2001:db8::/64'), null);
  assert.equal(Util.parseTarget('*.example.org'), null);
  assert.equal(Util.parseTarget('/^foo$/'), null);

  const berlin = { latitude: 52.52, longitude: 13.405, regional: { timeZone: 'Europe/Berlin', locale: 'de-DE' } };
  const paris = { latitude: 48.8566, longitude: 2.3522, regional: { timeZone: 'Europe/Paris', locale: 'fr-FR' } };
  const berlinCard = (await send('upsertFixedPositionBookmark', [null, 'Berlin', berlin])).bookmark;
  const parisCard = (await send('upsertFixedPositionBookmark', [null, 'Paris', paris])).bookmark;
  await send('setGlobalProfile', [{ mode: 'fixed', bookmarkId: tokyoCard.id }]);

  await send('clearDomainRules');
  await send('clearFilterPatterns', ['whitelist']);
  await send('setRuleMode', ['whitelist']);
  await send('addFilterPattern', ['whitelist', '10.0.0.0/8']);
  await send('addFilterPattern', ['whitelist', '*.example.org']);
  await send('setDomainRule', ['10.0.0.0', { mode: 'fixed', bookmarkId: berlinCard.id }]);
  await send('setDomainRule', ['10.2.0.0/16', { mode: 'fixed', bookmarkId: parisCard.id }]);
  await send('setDomainRule', ['*.sub.example.org', { mode: 'fixed', bookmarkId: parisCard.id }]);
  await send('setDomainRule', ['real.sub.example.org', { mode: 'real' }]);
  await send('setDomainRule', ['*.api.example.org', { mode: 'fixed', bookmarkId: berlinCard.id }]);
  await send('setDomainRule', ['api-*', { mode: 'fixed', bookmarkId: berlinCard.id }]);
  await send('setDomainRule', ['192.168.1.1', { mode: 'fixed', bookmarkId: berlinCard.id }]);

  // 10.0.0.0 gets de-DE, while 10.1.1.1 keeps global ja-JP (never inherits 10.0.0.0's de-DE!)
  assert.equal(dnrLocaleFor('http://10.0.0.0/'), 'de-DE');
  assert.equal(dnrRegionMarkerFor('http://10.0.0.0/'), 'geoalign_region;desc="Europe/Berlin|de-DE"');
  assert.equal(dnrLocaleFor('http://10.1.1.1/'), 'ja-JP');
  assert.equal(dnrRegionMarkerFor('http://10.1.1.1/'), 'geoalign_region;desc="Asia/Tokyo|ja-JP"');
  assert.equal(dnrLocaleFor('http://10.2.3.4/'), 'fr-FR');
  assert.equal(dnrRegionMarkerFor('http://10.2.3.4/'), 'geoalign_region;desc="Europe/Paris|fr-FR"');
  assert.equal(dnrLocaleFor('http://192.168.1.1/'), undefined);
  assert.equal(dnrRegionMarkerFor('http://192.168.1.1/'), undefined);

  // *.example.org in whitelist honors nested *.sub.example.org, *.api.example.org, and real.sub.example.org without leaking outside *.example.org;
  // general cross-domain wildcard 'api-*' still applies in JS and degrades cleanly to dnrPartialPatterns without leaking to other.org
  assert.equal(dnrLocaleFor('https://www.example.org/'), 'ja-JP');
  assert.equal(dnrRegionMarkerFor('https://www.example.org/'), 'geoalign_region;desc="Asia/Tokyo|ja-JP"');
  assert.equal(dnrLocaleFor('https://app.sub.example.org/'), 'fr-FR');
  assert.equal(dnrRegionMarkerFor('https://app.sub.example.org/'), 'geoalign_region;desc="Europe/Paris|fr-FR"');
  assert.equal(dnrLocaleFor('https://real.sub.example.org/'), undefined);
  assert.equal(dnrRegionMarkerFor('https://real.sub.example.org/'), undefined);
  assert.equal(dnrLocaleFor('https://v2.api.example.org/'), 'de-DE');
  assert.equal(dnrLocaleFor('https://v2.api.other.org/'), undefined);
  assert.equal(policy('https://api-v2.example.org/').regional.locale, 'de-DE');
  assert.ok(stored.global.dnrPartialPatterns.includes('api-*'));
  assert.equal(dnrLocaleFor('https://api-v2.other.org/'), undefined);
  assert.equal(dnrLocaleFor('https://app.sub.other.org/'), undefined);

  // 10. Regression: Full IPv6 CIDR (/32 closing bracket, /64 with zero groups, /120, /128) & DNR compatibility indicator
  const ipv6CidrCases = [
    [
      '2001:db8::/32',
      ['[2001:db8::1]', '[2001:db8::]', '[2001:db8:1:2:3:4:5:6]', '[2001:db80::1]', '[2001:db9::1]'],
    ],
    [
      '2001:db8::/64',
      [
        '[2001:db8::1]',
        '[2001:db8::]',
        '[2001:db8:0:0:1::]',
        '[2001:db8::dead:beef:cafe:babe]',
        '[2001:db8::1:2:3:4:5]',
        '[2001:db8:0:1::]',
        '[2001:db9::1]',
      ],
    ],
    ['2001:db8:0:1::/64', ['[2001:db8:0:1::]', '[2001:db8:0:1::1]', '[2001:db8::1]']],
    ['::/64', ['[::]', '[::1]', '[0:0:0:0:1::]', '[::1:2:3:4:5]', '[2001:db8::1]']],
    ['::ffff:192.168.1.0/120', ['[::ffff:192.168.1.1]', '[::ffff:192.168.1.255]', '[::ffff:192.168.2.1]']],
  ];
  for (const [rawCidr, hosts] of ipv6CidrCases) {
    const cidr = Util.normalizePattern(rawCidr);
    assert.equal(Util.isDnrCompatiblePattern(cidr), true, cidr);
    const filter = Util.patternToDnrFilter(cidr);
    assert.ok(filter && filter.regexFilter, cidr);
    const re = new RegExp(filter.regexFilter, filter.isUrlFilterCaseSensitive ? '' : 'i');
    for (const h of hosts) {
      const fullUrl = new URL('http://' + h + ':8080/test').href;
      assert.equal(re.test(fullUrl), Util.matchPattern(cidr, fullUrl), `${cidr} vs ${fullUrl} (${filter.regexFilter})`);
    }
  }
  assert.equal(Util.isDnrCompatiblePattern('/^(?=foo)foo\\.org$/'), false);

  // 11. Minimal Safe-Subset Host/URL Regex Contract & Graceful Degradation
  // (a) Safe anchored DNS host regexes (^<dnsHost>(:<port>)?$) compile 1:1 with JS, never cross '/', and respect FQDN trailing dots
  await send('setRuleMode', ['blacklist']);
  await send('clearFilterPatterns', ['blacklist']);
  await send('addFilterPattern', ['blacklist', '/^foo[a-z0-9.-]*bar$/']);
  await send('addFilterPattern', ['blacklist', '/^https:\\/\\/example\\.org\\/Private/']);
  assert.equal(stored.global.dnrUnsupportedPatterns, undefined);

  assert.equal(policy('https://foo.org/bar/').bypassedByMode, null);
  assert.equal(dnrLocaleFor('https://foo.org/bar/'), 'ja-JP');
  assert.equal(policy('https://foo.mid.bar/page').bypassedByMode, 'blacklist');
  assert.equal(dnrLocaleFor('https://foo.mid.bar/page'), undefined);
  assert.equal(policy('https://foo.mid.bar./page').bypassedByMode, 'blacklist');
  assert.equal(dnrLocaleFor('https://foo.mid.bar./page'), undefined);

  // Explicit case-sensitive URL regex keeps isUrlFilterCaseSensitive: true
  assert.equal(policy('https://example.org/Private/doc').bypassedByMode, 'blacklist');
  assert.equal(dnrLocaleFor('https://example.org/Private/doc'), undefined);
  assert.equal(policy('https://example.org/private/doc').bypassedByMode, null);
  assert.equal(dnrLocaleFor('https://example.org/private/doc'), 'ja-JP');

  // (b) Safe host regex with explicit :port places optional trailing dot '\.?' strictly BETWEEN host and ':port'
  await send('clearDomainRules');
  await send('clearFilterPatterns', ['whitelist']);
  await send('setRuleMode', ['whitelist']);
  await send('addFilterPattern', ['whitelist', '/^(?:dev|example)\\.org:(?:8080|8443)$/']);
  assert.equal(stored.global.dnrUnsupportedPatterns, undefined);
  assert.equal(policy('https://example.org.:8443/').bypassedByMode, null);
  assert.equal(dnrLocaleFor('https://example.org.:8443/'), 'ja-JP');
  assert.equal(policy('https://dev.org:8080/').bypassedByMode, null);
  assert.equal(dnrLocaleFor('https://dev.org:8080/'), 'ja-JP');
  assert.equal(policy('https://example.org./').bypassedByMode, 'whitelist');
  assert.equal(dnrLocaleFor('https://example.org./'), undefined);
  assert.equal(policy('https://example.org.:8444/').bypassedByMode, 'whitelist');
  assert.equal(dnrLocaleFor('https://example.org.:8444/'), undefined);
  assert.equal(policy('https://example.org.:18443/').bypassedByMode, 'whitelist');
  assert.equal(dnrLocaleFor('https://example.org.:18443/'), undefined);

  // Concrete port-less host x safe host:port regex resolves exact port intersection in O(1)
  await send('clearFilterPatterns', ['whitelist']);
  await send('addFilterPattern', ['whitelist', 'example.org']);
  await send('setDomainRule', ['/^example\\.org:8443$/', { mode: 'fixed', bookmarkId: parisCard.id }]);
  assert.equal(Util.intersectPatternsForDnr('example.org', '/^example\\.org:8443$/').status, 'ok');
  assert.equal(policy('https://example.org.:8443/').regional.locale, 'fr-FR');
  assert.equal(dnrLocaleFor('https://example.org.:8443/'), 'fr-FR');
  assert.equal(dnrLocaleFor('https://example.org/'), 'ja-JP');

  // (c) Multi-branch URL regex in whitelist mode never leaks headers to unwhitelisted branches or optional-delimiter lookalikes
  await send('clearDomainRules');
  await send('clearFilterPatterns', ['whitelist']);
  await send('addFilterPattern', ['whitelist', 'example.org']);
  await send('setDomainRule', [
    '/^https:\\/\\/example\\.org\\/private|^https:\\/\\/other\\.org\\/public/',
    { mode: 'fixed', bookmarkId: berlinCard.id },
  ]);
  assert.equal(dnrLocaleFor('https://example.org/private/page'), 'de-DE');
  assert.equal(dnrLocaleFor('https://example.org/home'), 'ja-JP');
  assert.equal(dnrLocaleFor('https://other.org/public/page'), undefined, 'must NEVER leak header to other.org!');
  assert.equal(dnrRegionMarkerFor('https://other.org/public/page'), undefined);

  await send('setDomainRule', ['/https:\\/\\/example\\.org\\/unanchored/', { mode: 'fixed', bookmarkId: parisCard.id }]);
  assert.equal(
    Util.intersectPatternsForDnr('example.org', '/https:\\/\\/example\\.org\\/unanchored/').status,
    'unsupported',
  );
  assert.ok(stored.global.dnrPartialPatterns.includes('/https:\\/\\/example\\.org\\/unanchored/'));

  await send('clearDomainRules');
  await send('setDomainRule', ['/^https://example[.]org/?.*/', { mode: 'fixed', bookmarkId: parisCard.id }]);
  assert.equal(Util.intersectPatternsForDnr('example.org', '/^https://example[.]org/?.*/').status, 'unsupported');
  assert.equal(dnrLocaleFor('https://example.org.test/'), undefined, 'must NOT leak header to example.org.test!');

  await send('clearDomainRules');
  await send('setDomainRule', ['/^https://example[.]org/{1,2}private/', { mode: 'fixed', bookmarkId: parisCard.id }]);
  assert.equal(Util.intersectPatternsForDnr('example.org', '/^https://example[.]org/{1,2}private/').status, 'ok');
  assert.equal(dnrLocaleFor('https://example.org/private'), 'fr-FR');

  // (d) Global 'real' + whitelist '*.example.org' + fixed site '*.example.org' + real site 'real.example.org'
  await send('clearDomainRules');
  await send('clearFilterPatterns', ['whitelist']);
  await send('setGlobalProfile', [{ mode: 'real' }]);
  await send('addFilterPattern', ['whitelist', '*.example.org']);
  await send('setDomainRule', ['*.example.org', { mode: 'fixed', bookmarkId: tokyoCard.id }]);
  await send('setDomainRule', ['real.example.org', { mode: 'real' }]);
  assert.equal(dnrLocaleFor('https://app.example.org/'), 'ja-JP');
  assert.equal(dnrRegionMarkerFor('https://app.example.org/'), 'geoalign_region;desc="Asia/Tokyo|ja-JP"');
  assert.equal(dnrLocaleFor('https://real.example.org/'), undefined);
  assert.equal(dnrRegionMarkerFor('https://real.example.org/'), undefined);

  // (e) Shared deterministic rule comparator between JS resolveEffectivePolicy and DNR rulesFor
  await send('setGlobalProfile', [{ mode: 'fixed', bookmarkId: tokyoCard.id }]);
  await send('setRuleMode', ['global']);
  await send('clearDomainRules');
  await send('setDomainRule', ['/^[a-z]+Z\\.org$/i', { mode: 'fixed', bookmarkId: berlinCard.id }]);
  await send('setDomainRule', ['/^a[a-z]+\\.org$/', { mode: 'real' }]);
  assert.equal(policy('https://az.org/').effectiveMode, 'fixed');
  assert.equal(policy('https://az.org/').regional.locale, 'de-DE');
  assert.equal(dnrLocaleFor('https://az.org/'), 'de-DE');

  // (f) Exotic / unanchored / Unicode / bracket / cross-port regexes still work in JS Util.matchPattern,
  //     and cleanly degrade to dnrUnsupportedPatterns (Location-only) with ZERO DNR header leakage!
  await send('clearDomainRules');
  await send('clearFilterPatterns', ['whitelist']);
  await send('setRuleMode', ['whitelist']);
  const exoticLocationOnlyRegexes = [
    '/^foo.*bar$/',
    '/^foo[.-0]bar$/',
    '/^foo[9-A]bar$/',
    '/^foo[Z-_]bar$/',
    '/^foo[_-a]bar$/',
    '/^example\\.org:[--0]+$/',
    '/^example\\.org:[0-9-]+$/',
    '/^foo\\x2fbar$/',
    '/^foo\\p{P}bar$/u',
    '/^foo[^-a]bar$/',
    '/^example\\.org.$/',
    '/^example\\.org\\.$/',
    '/^(?:.a)::1/',
    '/^.+::1/',
    '/\\]1?$/',
    '/[a-z]+.+:8443$/',
    '/:8.*/',
    '/:[0-9]*/',
    '/^api/',
    '/a{1001}/',
    '/^https:\\/\\/example\\.org\\/page#frag$/',
  ];
  for (const rx of exoticLocationOnlyRegexes) {
    assert.equal(Util.isDnrCompatiblePattern(rx), false, `${rx} must degrade cleanly to Location-only`);
  }
  // Verify JS matching still works natively while DNR emits zero rules and records dnrUnsupportedPatterns
  await send('addFilterPattern', ['whitelist', '/^(?:.a)::1/']);
  await send('addFilterPattern', ['whitelist', '/^example\\.org.$/']);
  await send('addFilterPattern', ['whitelist', '/^foo[.-0]bar$/']);
  assert.equal(policy('https://[::1]/').bypassedByMode, 'whitelist');
  assert.equal(policy('https://[a::1]/').bypassedByMode, null);
  assert.equal(policy('https://example.org./').bypassedByMode, 'whitelist');
  assert.equal(policy('https://example.org1./').bypassedByMode, null);
  assert.equal(policy('https://foo/bar/').bypassedByMode, 'whitelist');
  assert.equal(policy('https://foo.bar/').bypassedByMode, null);
  assert.deepEqual(clone(stored.global.dnrUnsupportedPatterns), [
    '/^(?:.a)::1/',
    '/^example\\.org.$/',
    '/^foo[.-0]bar$/',
  ]);
  assert.equal(dnrLocaleFor('https://[::1]/'), undefined);
  assert.equal(dnrLocaleFor('https://example.org./'), undefined);
  assert.equal(dnrLocaleFor('https://foo/bar/'), undefined);

  // Async isRegexSupported precheck marks browser-rejected RE2 patterns in dnrUnsupportedPatterns without failing save
  await send('clearFilterPatterns', ['whitelist']);
  await send('setRuleMode', ['global']);
  let isRegexSupportedCalls = 0;
  chrome.declarativeNetRequest.isRegexSupported = async ({ regex }) => {
    isRegexSupportedCalls++;
    if (regex.includes('reject-me-in-re2')) return { isSupported: false, reason: 'memoryLimitExceeded' };
    return { isSupported: true };
  };
  assert.equal((await send('setDomainRule', ['/^reject-me-in-re2\\.test$/', { mode: 'real' }])).ok, true);
  assert.ok(isRegexSupportedCalls > 0);
  assert.ok(stored.global.dnrUnsupportedPatterns.includes('/^reject-me-in-re2\\.test$/'));
  assert.ok(!headerRules.some((r) => r.condition.regexFilter.includes('reject-me-in-re2')));
  delete chrome.declarativeNetRequest.isRegexSupported;

  // Non-trivial intersections (wildcard x safe-regex, overlapping general wildcards, dual-wildcard ports, IPv4 CIDR x numeric subdomain wildcard)
  // flag ONLY site rule in dnrPartialPatterns in O(1) without port enumeration
  assert.equal(Util.intersectPatternsForDnr('*.example.org:*', '*.sub.example.org:*').status, 'unsupported');
  assert.equal(Util.intersectPatternsForDnr('*.example.org:*', '*.other.org:*').status, 'disjoint');
  assert.equal(Util.intersectPatternsForDnr('*.example.org:8443', '*.sub.example.org:8*').status, 'ok');
  assert.equal(Util.intersectPatternsForDnr('127.0.0.0/8', '*.0.0.1').status, 'unsupported');
  assert.equal(Util.intersectPatternsForDnr('127.0.0.0/8', '*.example.org').status, 'disjoint');
  assert.equal(Util.intersectPatternsForDnr('127.0.0.0/8', '[*1]').status, 'disjoint');
  await send('clearDomainRules');
  await send('clearFilterPatterns', ['whitelist']);
  await send('setRuleMode', ['whitelist']);
  await send('addFilterPattern', ['whitelist', 'api.example*']);
  await send('addFilterPattern', ['whitelist', '127.0.0.0/8']);
  await send('setDomainRule', ['*.example.org', { mode: 'real' }]);
  await send('setDomainRule', ['*.0.0.1', { mode: 'real' }]);
  await send('setDomainRule', ['/^api\\.example\\.org$/', { mode: 'fixed', bookmarkId: parisCard.id }]);
  assert.equal(stored.global.dnrUnsupportedPatterns, undefined);
  assert.deepEqual(clone(stored.global.dnrPartialPatterns), ['*.0.0.1', '*.example.org', '/^api\\.example\\.org$/']);

  // 12. IPv6 CIDR (/0..128) + Wildcard FQDN trailing-dot & IPv6 (*1 / [*1]) parity
  const ipv6Bases = [
    '2001:db8::',
    '::',
    'fc00::',
    '2001:db8:85a3:8d3:1319:8a2e:370:7348',
    '0:0:1:0:0:1:0:0',
  ];
  for (const baseAddr of ipv6Bases) {
    for (let p = 0; p <= 128; p++) {
      const cidr = Util.normalizePattern(`${baseAddr}/${p}`);
      assert.ok(cidr, `${baseAddr}/${p}`);
      const filter = Util.patternToDnrFilter(cidr);
      assert.ok(filter && filter.regexFilter, `missing filter for ${cidr}`);
      const re = new RegExp(filter.regexFilter, 'i');
      const parsed = Util.parsePattern(cidr);
      const bcast = p === 0 ? (1n << 128n) - 1n : parsed.ip | ((1n << BigInt(128 - p)) - 1n);
      const samples = [parsed.ip, bcast];
      if (p > 0) samples.push(parsed.ip ^ (1n << BigInt(128 - p)));
      if (p < 128) samples.push(parsed.ip | 1n);
      for (const val of samples) {
        const groups = [];
        for (let i = 0; i < 8; i++) groups.push(Number((val >> BigInt((7 - i) * 16)) & 0xffffn).toString(16));
        const url = new URL(`http://[${groups.join(':')}]:8080/check`).href;
        assert.equal(re.test(url), Util.matchPattern(cidr, url), `${cidr} mismatch on ${url}: ${filter.regexFilter}`);
      }
    }
  }

  await send('clearDomainRules');
  await send('clearFilterPatterns', ['whitelist']);
  await send('addFilterPattern', ['whitelist', 'example.org?']);
  await send('addFilterPattern', ['whitelist', 'sub.*']);
  await send('addFilterPattern', ['whitelist', '*1']);
  assert.equal(policy('https://example.org./').bypassedByMode, 'whitelist');
  assert.equal(dnrLocaleFor('https://example.org./'), undefined, 'example.org? must NOT swallow trailing dot');
  assert.equal(policy('https://example.org1./').bypassedByMode, null);
  assert.equal(dnrLocaleFor('https://example.org1./'), 'ja-JP');
  assert.equal(policy('https://sub./').bypassedByMode, 'whitelist');
  assert.equal(dnrLocaleFor('https://sub./'), undefined);
  assert.equal(policy('https://sub.test./').bypassedByMode, null);
  assert.equal(dnrLocaleFor('https://sub.test./'), 'ja-JP');
  assert.equal(policy('https://[::1]/').bypassedByMode, null);
  assert.equal(dnrLocaleFor('https://[::1]/'), 'ja-JP');
  assert.equal(policy('https://[::2]/').bypassedByMode, 'whitelist');
  assert.equal(dnrLocaleFor('https://[::2]/'), undefined);

  await send('clearFilterPatterns', ['whitelist']);
  await send('addFilterPattern', ['whitelist', '[*1]']);
  assert.equal(policy('https://[::1]/').bypassedByMode, null);
  assert.equal(dnrLocaleFor('https://[::1]/'), 'ja-JP');
  assert.equal(policy('https://host1/').bypassedByMode, 'whitelist');
  assert.equal(dnrLocaleFor('https://host1/'), undefined);

  // 13. Consecutive importConfig regional fingerprint & canonical DNR rule sync state
  await send('clearDomainRules');
  await send('clearFilterPatterns', ['whitelist']);
  await send('clearFilterPatterns', ['blacklist']);
  await send('setRuleMode', ['blacklist']);
  await send('addFilterPattern', ['blacklist', '/a{1001}/']);
  const baseBackup = await send('exportConfig');
  const firstImport = clone(baseBackup);
  firstImport.config.domainRules = { 'example.org': { mode: 'fixed' } };
  assert.equal((await send('importConfig', [firstImport])).ok, true);
  assert.equal(policy('https://example.org/').regional.locale, 'ja-JP');
  assert.equal(dnrLocaleFor('https://example.org/'), 'ja-JP');
  assert.ok(dnrRegionMarkerFor('https://example.org/')?.includes('Asia/Tokyo|ja-JP'));

  const secondImport = clone(baseBackup);
  secondImport.config.domainRules = {
    'example.org': { mode: 'fixed', fixedPos: { latitude: 12.34, longitude: 56.78 } },
  };
  assert.equal((await send('importConfig', [secondImport])).ok, true);
  assert.deepEqual(clone(policy('https://example.org/').regional), {});
  assert.equal(dnrLocaleFor('https://example.org/'), undefined);
  assert.equal(dnrRegionMarkerFor('https://example.org/'), undefined);

  await send('clearDomainRules');
  await send('removeFilterPattern', ['blacklist', '/a{1001}/']);
  let regexCheckCount = 0;
  let getRulesCount = 0;
  let updateRulesCount = 0;
  const origGetDynamic = chrome.declarativeNetRequest.getDynamicRules;
  const origUpdateDynamic = chrome.declarativeNetRequest.updateDynamicRules;
  chrome.declarativeNetRequest.isRegexSupported = async () => {
    regexCheckCount++;
    return { isSupported: true };
  };
  chrome.declarativeNetRequest.getDynamicRules = async () => {
    getRulesCount++;
    return headerRules.map((r) => ({
      action: r.action,
      condition: {
        ...(r.condition.excludedResponseHeaders ? { excludedResponseHeaders: r.condition.excludedResponseHeaders } : {}),
        isUrlFilterCaseSensitive: r.condition.isUrlFilterCaseSensitive,
        regexFilter: r.condition.regexFilter,
        resourceTypes: [...r.condition.resourceTypes].reverse(),
      },
      id: r.id,
      priority: r.priority,
    }));
  };
  chrome.declarativeNetRequest.updateDynamicRules = async (arg) => {
    updateRulesCount++;
    return origUpdateDynamic(arg);
  };

  await send('setDomainRule', ['sync.example.org', { mode: 'low' }]);
  assert.equal(stored.global.dnrUnsupportedPatterns, undefined);
  assert.equal(stored.global.dnrPartialPatterns, undefined);
  regexCheckCount = 0;
  getRulesCount = 0;
  updateRulesCount = 0;

  await send('setHideIcon', [true]);
  await send('clearCache');
  assert.equal(regexCheckCount, 0);
  assert.equal(getRulesCount, 0);
  assert.equal(updateRulesCount, 0);

  await send('setDomainRule', ['sync.example.org', { mode: 'real' }]);
  assert.equal(getRulesCount, 0);
  assert.equal(updateRulesCount, 0);

  delete chrome.declarativeNetRequest.isRegexSupported;
  chrome.declarativeNetRequest.getDynamicRules = origGetDynamic;
  chrome.declarativeNetRequest.updateDynamicRules = origUpdateDynamic;

  console.log('rule modes, wildcards, IP/CIDR, regex & default LAN blacklist ok');
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
