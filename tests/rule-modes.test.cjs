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

function dnrLocaleFor(url) {
  const matched = headerRules
    .filter((rule) => {
      const flags = rule.condition.isUrlFilterCaseSensitive === false ? 'i' : '';
      return new RegExp(rule.condition.regexFilter, flags).test(url);
    })
    .sort((a, b) => b.priority - a.priority)[0];
  return matched?.action.requestHeaders?.[0]?.value;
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

  console.log('rule modes, wildcards, IP/CIDR, regex & default LAN blacklist ok');
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
