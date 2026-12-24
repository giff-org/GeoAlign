const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const messageListeners = [];
let session = {};
let stored = {
  global: {
    paused: false,
    language: 'zh_CN',
    hideIcon: false,
    cachedPos: {},
    fixedPos: { latitude: 35.6895, longitude: 139.6917 },
    fixedPosNoAPI: true,
    updateAccuracy: true,
    epsilon: 2,
    levels: {
      low: { radius: 200, cacheTime: 10 },
      medium: { radius: 500, cacheTime: 30 },
      high: { radius: 2000, cacheTime: 60 },
    },
    defaultLevel: 'fixed',
    domainLevel: {},
  },
};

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
      callback([{ id: 42, url: 'https://my-app.dev/dashboard?tab=1' }]);
    },
    get(tabId, callback) {
      callback({ id: tabId, url: 'https://my-app.dev/dashboard?tab=1' });
    },
    reload(tabId, props, callback) {
      if (callback) callback();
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
    const res = messageListeners[0]({ method, args }, { tab: { id: 42 } }, resolve);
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
          messageListeners[0](msg, { tab: { id: 42 } }, cb);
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

(async () => {
  // 1. Create two location cards: Tokyo & Shanghai
  const tokyoRes = await send('upsertFixedPositionBookmark', [
    null,
    '东京新宿',
    { latitude: 35.6895, longitude: 139.6917 },
  ]);
  const shanghaiRes = await send('upsertFixedPositionBookmark', [
    null,
    '上海静安',
    { latitude: 31.2244, longitude: 121.4459 },
  ]);
  assert.ok(tokyoRes.bookmark.id && shanghaiRes.bookmark.id);

  // Set global default to Tokyo Fixed
  const globalSet = await send('setGlobalProfile', [{ mode: 'fixed', bookmarkId: tokyoRes.bookmark.id }]);
  assert.equal(globalSet.ok, true);
  assert.equal(globalSet.activeBookmarkId, tokyoRes.bookmark.id);

  // 2. Bind personal site to Whitelist (Real Location) & map.baidu.com to Shanghai card
  const wlRes = await send('setDomainRule', ['https://My-App.dev/settings', { mode: 'real' }]);
  assert.equal(wlRes.ok, true);
  assert.equal(wlRes.domain, 'my-app.dev');

  const baiduRes = await send('setDomainRule', [
    'map.baidu.com',
    { mode: 'fixed', bookmarkId: shanghaiRes.bookmark.id },
  ]);
  assert.equal(baiduRes.ok, true);
  assert.equal(baiduRes.rule.bookmarkId, shanghaiRes.bookmark.id);

  // 3. Verify content-script interception per website!
  // Unlisted site -> Global Tokyo (without calling native GPS when fixedPosNoAPI is true)
  const unlistedGeo = await simulateContentGeolocation('https://unknown-news.example/article');
  assert.equal(unlistedGeo.nativeGeoCalled, false);
  assert.deepEqual(
    { lat: unlistedGeo.result.position.coords.latitude, lng: unlistedGeo.result.position.coords.longitude },
    { lat: 35.6895, lng: 139.6917 },
  );

  // Whitelisted personal site -> Real coordinates (native GPS called and passed through unmodified!)
  const personalGeo = await simulateContentGeolocation('https://my-app.dev/home');
  assert.equal(personalGeo.nativeGeoCalled, true);
  assert.deepEqual(
    { lat: personalGeo.result.position.coords.latitude, lng: personalGeo.result.position.coords.longitude },
    { lat: 39.9042, lng: 116.4074 },
  );

  // Site bound to Shanghai card -> Shanghai coordinates (even though Global is Tokyo!)
  const baiduGeo = await simulateContentGeolocation('https://map.baidu.com/search');
  assert.equal(baiduGeo.nativeGeoCalled, false);
  assert.deepEqual(
    { lat: baiduGeo.result.position.coords.latitude, lng: baiduGeo.result.position.coords.longitude },
    { lat: 31.2244, lng: 121.4459 },
  );

  // 4. Updating Shanghai card coordinates updates bound site automatically
  await send('upsertFixedPositionBookmark', [
    shanghaiRes.bookmark.id,
    '上海陆家嘴',
    { latitude: 31.2397, longitude: 121.4998 },
  ]);
  assert.equal(stored.global.activeBookmarkId, tokyoRes.bookmark.id);
  assert.equal(stored.global.fixedPos.latitude, 35.6895);
  const baiduUpdatedGeo = await simulateContentGeolocation('https://map.baidu.com/search');
  assert.deepEqual(
    { lat: baiduUpdatedGeo.result.position.coords.latitude, lng: baiduUpdatedGeo.result.position.coords.longitude },
    { lat: 31.2397, lng: 121.4998 },
  );

  // Deleting Shanghai card preserves last fixedPos snapshot on map.baidu.com so site rule doesn't break
  await send('deleteFixedPositionBookmark', [shanghaiRes.bookmark.id]);
  const baiduAfterDeleteGeo = await simulateContentGeolocation('https://map.baidu.com/search');
  assert.deepEqual(
    {
      lat: baiduAfterDeleteGeo.result.position.coords.latitude,
      lng: baiduAfterDeleteGeo.result.position.coords.longitude,
    },
    { lat: 31.2397, lng: 121.4998 },
  );

  // 5. Export & Import round-trip
  const exported = await send('exportConfig');
  assert.equal(exported.schema, 'location-guard-v3-config');
  assert.equal(exported.config.savedFixedPositions.length, 1);
  assert.ok(exported.config.domainRules['my-app.dev']);
  assert.ok(exported.config.domainRules['map.baidu.com']);

  const malformed = clone(exported);
  malformed.config.savedFixedPositions[0].latitude = 100;
  const before = clone(stored.global);
  assert.equal((await send('importConfig', [malformed])).error, 'invalidConfigFile');
  assert.deepEqual(stored.global, before);
  await send('clearDomainRules');
  assert.deepEqual(stored.global.domainRules, {});

  const imported = await send('importConfig', [exported]);
  assert.equal(imported.ok, true);
  assert.equal(imported.counts.bookmarks, 1);
  assert.equal(imported.counts.rules, 2);

  // 6. Active tab context helper resolves domain even without content-script getState
  const tabCtx = await bgContext.LocationGuard.Browser.gui.getActiveTabContext(null);
  assert.equal(tabCtx.isWebPage, true);
  assert.equal(tabCtx.domain, 'my-app.dev');

  // Exact rules win, then the nearest wildcard. Never match the apex or a lookalike.
  const policy = (host) => bgContext.LocationGuard.Util.resolveEffectivePolicy(stored.global, host);
  await send('setDomainRule', ['*.example.com', { mode: 'real' }]);
  assert.equal(policy('app.example.com').effectiveMode, 'real');
  assert.equal(policy('example.com').effectiveMode, 'fixed');
  assert.equal(policy('badexample.com').effectiveMode, 'fixed');
  await send('setDomainRule', ['*.a.example.com', { mode: 'low' }]);
  assert.equal(policy('x.a.example.com').effectiveMode, 'low');
  await send('setDomainRule', ['x.a.example.com', { mode: 'high' }]);
  assert.equal(policy('x.a.example.com').effectiveMode, 'high');
  await send('setPaused', [true]);
  assert.equal(policy('x.a.example.com').effectiveMode, 'real');
  assert.equal((await send('setDomainRule', ['*example.com', { mode: 'real' }])).ok, true);
  assert.equal(policy('myexample.com').configuredMode, 'real');
  await send('removeDomainRule', ['*example.com']);
  assert.equal((await send('setDomainRule', ['bad host.com', { mode: 'real' }])).error, 'invalidDomain');
  assert.equal((await send('setDomainRule', ['/[unclosed/', { mode: 'real' }])).error, 'invalidDomain');
  assert.equal((await send('setDomainRule', ['999.1.1.1/24', { mode: 'real' }])).error, 'invalidDomain');
  assert.equal((await send('setDomainRule', ['*', { mode: 'real' }])).error, 'invalidDomain');
  assert.equal((await send('importConfig', [{ domainRules: [] }])).error, 'invalidConfigFile');
  assert.equal(policy('x.a.example.com').configuredMode, 'high');

  // Each cache entry is independent, including when a level is disabled.
  stored.global.cachedPos = { low: { epoch: 100 }, medium: { epoch: 200 } };
  await send('clearLevelCache', ['low']);
  assert.deepEqual(stored.global.cachedPos, { medium: { epoch: 200 } });
  await send('saveLevel', ['medium', 500, 0]);
  assert.deepEqual(stored.global.cachedPos, {});

  // Only an explicitly applied IP result carries refreshable metadata.
  const point = {
    latitude: 34,
    longitude: 118,
    ipProfile: {
      provider: 'ipwho',
      region: 'Tokyo',
      countryCode: 'JP',
      timeZone: 'Asia/Tokyo',
      fetchedAt: '2026-12-20T00:00:00.000Z',
      ip: '203.0.113.1',
    },
  };
  await send('setGlobalProfile', [{ mode: 'fixed' }]);
  await send('saveFixedPos', [point]);
  const ipCard = (await send('upsertFixedPositionBookmark', [null, 'Exit', stored.global.fixedPos])).bookmark;
  assert.equal(ipCard.ipProfile.region, 'Tokyo');
  assert.equal(ipCard.ipProfile.ip, undefined);
  await send('saveFixedPos', [{ latitude: 34, longitude: 118 }]);
  assert.equal(stored.global.activeBookmarkId, null);
  assert.deepEqual(clone(policy('other.test').regional), {});
  await send('setDomainRule', [
    'same.test',
    {
      mode: 'fixed',
      fixedPos: { ...point, ipProfile: { ...point.ipProfile, countryCode: 'HK', timeZone: 'Asia/Hong_Kong' } },
    },
  ]);
  assert.deepEqual(clone(policy('same.test').regional), { timeZone: 'Asia/Hong_Kong', locale: 'zh-HK' });
  await send('removeDomainRule', ['same.test']);
  await send('setDomainRule', ['bound.test', { mode: 'fixed', bookmarkId: ipCard.id }]);
  await send('setGlobalProfile', [{ mode: 'fixed', bookmarkId: tokyoRes.bookmark.id }]);
  assert.deepEqual(clone(policy('bound.test').regional), { timeZone: 'Asia/Tokyo', locale: 'ja-JP' });
  assert.deepEqual(clone(policy('my-app.dev').regional), {});
  assert.deepEqual(clone(policy('other.test').regional), {});
  // Use the provider time zone only when supplied. Never infer a zone from a city label.
  await send('setDomainRule', [
    'missing.test',
    {
      mode: 'fixed',
      fixedPos: {
        ...point,
        ipProfile: { ...point.ipProfile, timeZone: undefined, region: 'New York', countryCode: 'US' },
      },
    },
  ]);
  assert.deepEqual(clone(policy('missing.test').regional), { locale: 'en-US' });
  assert.equal(policy('missing.test').exitTimeZone, undefined);
  await send('setDomainRule', [
    'different.test',
    {
      mode: 'fixed',
      fixedPos: {
        ...point,
        regional: { timeZone: 'America/Los_Angeles' },
        ipProfile: { ...point.ipProfile, timeZone: 'America/Chicago', region: 'New York', countryCode: 'US' },
      },
    },
  ]);
  assert.equal(policy('different.test').regional.timeZone, 'America/Los_Angeles');
  assert.equal(policy('different.test').exitTimeZone, 'America/Chicago');
  const replace = chrome.declarativeNetRequest.updateDynamicRules;
  chrome.declarativeNetRequest.updateDynamicRules = async () => {
    throw Error('limit');
  };
  assert.equal((await send('setRegional', [ipCard.id, { locale: 'fr-FR' }])).error, 'languageRulesFailed');
  assert.equal(policy('bound.test').regional.locale, 'ja-JP');
  chrome.declarativeNetRequest.updateDynamicRules = replace;

  // A nested wildcard and an exact whitelist must mask the global language independently.
  await send('setGlobalProfile', [{ mode: 'fixed', bookmarkId: ipCard.id }]);
  await send('setDomainRule', [
    '*.regional.test',
    { mode: 'fixed', fixedPos: { latitude: 1, longitude: 1, regional: { locale: 'es-ES' } } },
  ]);
  await send('setDomainRule', [
    '*.fr.regional.test',
    { mode: 'fixed', fixedPos: { latitude: 1, longitude: 1, regional: { locale: 'fr-FR' } } },
  ]);
  await send('setDomainRule', ['native.fr.regional.test', { mode: 'real' }]);
  for (const host of [
    'regional.test',
    'other.regional.test',
    'a.fr.regional.test',
    'native.fr.regional.test',
    'notregional.test',
  ]) {
    const match = headerRules
      .filter((rule) => new RegExp(rule.condition.regexFilter).test('https://' + host + '/'))
      .sort((a, b) => b.priority - a.priority)[0];
    assert.equal(match.action.requestHeaders?.[0].value, policy(host).regional.locale, host);
  }
  await send('setGlobalProfile', [{ mode: 'fixed', bookmarkId: tokyoRes.bookmark.id }]);
  const invalidRegion = await send('setRegional', [ipCard.id, { timeZone: 'Nowhere/Fake' }]);
  assert.equal(invalidRegion.error, 'invalidRegional');
  assert.equal((await send('setRegional', [ipCard.id, { locale: 'en_GB' }])).error, 'invalidRegional');
  assert.equal((await send('setRegional', [ipCard.id, { locale: 'en-GB' }])).ok, true);
  bgContext.LocationGuardIPLookup.lookup = async () => ({
    provider: 'ipwho',
    city: 'Paris',
    timezone: 'Europe/Paris',
    countryCode: 'FR',
    latitude: 48,
    longitude: 2,
    fetchedAt: new Date().toISOString(),
  });
  await send('refreshIpProfile', [ipCard.id, 'en']);
  assert.equal(policy('bound.test').fixedPos.latitude, 48);
  assert.equal(stored.global.fixedPos.latitude, 35.6895);
  assert.deepEqual(clone(policy('bound.test').regional), { timeZone: 'Europe/Paris', locale: 'en-GB' });
  await send('setPaused', [true]);
  assert.deepEqual(clone(policy('bound.test').regional), {});
  await send('setPaused', [false]);
  const backup = await send('exportConfig');
  assert.equal(backup.config.requestLog, undefined);
  assert.equal((await send('importConfig', [backup])).ok, true);
  assert.equal(stored.global.savedFixedPositions.at(-1).ipProfile.region, 'Paris');
  // Deleting a card while its provider is responding must not recreate it.
  let complete;
  const started = new Promise((resolve) => {
    bgContext.LocationGuardIPLookup.lookup = () =>
      new Promise((done) => {
        complete = done;
        resolve();
      });
  });
  const refreshing = send('refreshIpProfile', [ipCard.id, 'en']);
  await started;
  await send('deleteFixedPositionBookmark', [ipCard.id]);
  complete({ provider: 'ipwho', city: 'Rome', latitude: 41, longitude: 12, fetchedAt: new Date().toISOString() });
  assert.equal((await refreshing).error, 'profileChanged');
  assert.equal(policy('bound.test').fixedPos.latitude, 48);

  assert.deepEqual(clone(policy('bound.test').regional), { timeZone: 'Europe/Paris', locale: 'en-GB' });
  // Concurrent log appends stay bounded. Raw URLs and native coordinates never enter the session.
  await send('clearRequestLog');
  await Promise.all(
    Array.from({ length: 55 }, (_, i) =>
      send('recordRequest', [
        {
          domain: 'https://host' + i + '.test/path?token=secret',
          mode: 'real',
          success: true,
          coords: { latitude: 45, longitude: 11 },
        },
      ]),
    ),
  );
  assert.equal(session.requestLog.length, 50);
  assert.equal(session.requestLog[0].domain, 'host54.test');
  assert.equal(session.requestLog[0].coords, undefined);
  assert.ok(!JSON.stringify(session).includes('secret'));
  await send('clearRequestLog');
  assert.deepEqual(session.requestLog, []);
  chrome.extension = { inIncognitoContext: true };
  await simulateContentGeolocation('https://private.test/');
  assert.deepEqual(session.requestLog, []);

  console.log('domain rules & per-site card binding smoke ok');
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
