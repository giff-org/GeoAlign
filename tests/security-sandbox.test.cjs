const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// 1. Verify manifest.json exclude_matches covers security challenge domains in both worlds
const manifest = JSON.parse(fs.readFileSync('manifest.json', 'utf8'));
assert.equal(manifest.content_scripts.length, 2);
for (const entry of manifest.content_scripts) {
  assert.ok(Array.isArray(entry.exclude_matches), 'exclude_matches must exist');
  for (const host of [
    'challenges.cloudflare.com',
    'hcaptcha.com',
    'recaptcha.net',
    'arkoselabs.com',
    'funcaptcha.com',
  ]) {
    assert.ok(entry.exclude_matches.includes(`*://${host}/*`), `missing ${host}`);
    assert.ok(entry.exclude_matches.includes(`*://*.${host}/*`), `missing *.${host}`);
  }
}

// 2. Verify background DNR & policy exemptions across global, blacklist, and whitelist modes
const messageListeners = [];
let stored = {};
let headerRules = [];
const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));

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
    onMessage: { addListener: (fn) => messageListeners.push(fn) },
    sendMessage(msg, cb) {
      if (cb) cb();
    },
  },
  storage: {
    session: { async get() { return {}; }, async set() {} },
    local: {
      get(key, cb) {
        setTimeout(() => cb({ [key]: clone(stored[key]) }), 0);
      },
      set(items, cb) {
        setTimeout(() => {
          Object.assign(stored, clone(items));
          if (cb) cb();
        }, 0);
      },
      clear(cb) {
        setTimeout(() => {
          stored = {};
          if (cb) cb();
        }, 0);
      },
    },
  },
  tabs: {
    query(opt, cb) { cb([]); },
    sendMessage(id, msg, cb) { if (cb) cb(null); },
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

const bgCtx = vm.createContext({
  URL,
  chrome,
  console,
  navigator: { userAgent: '' },
  setTimeout,
  clearTimeout,
  Date,
});
bgCtx.importScripts = (...paths) => {
  for (const p of paths) vm.runInContext(fs.readFileSync(path.join('js', p), 'utf8'), bgCtx, { filename: p });
};
vm.runInContext(fs.readFileSync('js/background.js', 'utf8'), bgCtx, { filename: 'background.js' });

function send(method, args = []) {
  return new Promise((resolve) => {
    const res = messageListeners[0]({ method, args }, { tab: { id: 1 } }, resolve);
    if (res === false) resolve();
  });
}

function topDnrRuleFor(url) {
  return headerRules
    .filter((rule) => {
      // Chrome MV3 declarativeNetRequest defaults isUrlFilterCaseSensitive to false when omitted.
      const flags = rule.condition.isUrlFilterCaseSensitive === true ? '' : 'i';
      return new RegExp(rule.condition.regexFilter, flags).test(url);
    })
    .sort((a, b) => b.priority - a.priority)[0];
}

// 3. Verify regional.js zero-footprint lazy mode, WebIDL compliance, full restore, and challenge bailout
function createRegionalRealm(hostname, serverTiming = []) {
  const listeners = new Map();
  const workerCalls = [];
  let blobSeq = 0;
  const liveBlobs = new Map();
  class CustomEvent {
    constructor(type, init) {
      this.type = type;
      this.detail = init?.detail;
    }
  }
  function Worker(scriptUrl, options) {
    workerCalls.push({ scriptUrl, blob: liveBlobs.get(scriptUrl) || null, options });
  }
  const URLMock = Object.assign(function URLWrapper(...args) { return new URL(...args); }, {
    createObjectURL(blob) {
      if (arguments.length === 0) throw new TypeError('1 argument required');
      const u = 'blob:https://' + hostname + '/' + ++blobSeq;
      liveBlobs.set(u, blob);
      return u;
    },
    revokeObjectURL(u) {
      if (arguments.length === 0) throw new TypeError('1 argument required');
      liveBlobs.delete(String(u));
    },
  });
  const navProto = {};
  Object.defineProperty(navProto, 'language', {
    get: { ['get language']() { return 'en-US'; } }['get language'],
    configurable: true,
    enumerable: true,
  });
  Object.defineProperty(navProto, 'languages', {
    get: { ['get languages']() { return ['en-US']; } }['get languages'],
    configurable: true,
    enumerable: true,
  });
  const nav = Object.create(navProto);

  const ctx = vm.createContext({
    Date,
    Intl,
    Number,
    BigInt,
    Blob,
    Object,
    Reflect,
    Proxy,
    WeakMap,
    Map,
    CustomEvent,
    URL: URLMock,
    navigator: nav,
    location: { hostname, origin: 'https://' + hostname, protocol: 'https:' },
    document: {
      baseURI: 'https://' + hostname + '/',
      querySelector: () => null,
    },
    performance: {
      getEntriesByType: () => [{ serverTiming }],
    },
  });
  // Isolate Date and Intl inside a fresh VM context using vm's built-in intrinsics
  const isolated = vm.createContext({
    Blob,
    CustomEvent,
    URL: URLMock,
    navigator: nav,
    location: { hostname, origin: 'https://' + hostname, protocol: 'https:' },
    document: { baseURI: 'https://' + hostname + '/', querySelector: () => null },
    performance: { getEntriesByType: () => [{ serverTiming }] },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    dispatchEvent(ev) {
      for (const fn of listeners.get(ev.type) || []) fn(ev);
    },
    Worker,
  });
  isolated.window = isolated;
  isolated.parent = isolated;
  isolated.globalThis = isolated;
  void ctx;
  return { isolated, Worker, workerCalls, liveBlobs, URLMock, navProto, CustomEvent };
}

(async () => {
  const { Util } = bgCtx.LocationGuard;
  const tokyo = {
    latitude: 35.6895,
    longitude: 139.6917,
    regional: { timeZone: 'Asia/Tokyo', locale: 'ja-JP' },
  };
  const { bookmark } = await send('upsertFixedPositionBookmark', [null, 'Tokyo', tokyo]);
  await send('setGlobalProfile', [{ mode: 'fixed', bookmarkId: bookmark.id }]);

  const challengeUrls = [
    'https://challenges.cloudflare.com/cdn-cgi/challenge-platform/h/g/turnstile',
    'https://challenges.cloudflare.com./cdn-cgi/challenge-platform/h/g/turnstile',
    'https://sub.challenges.cloudflare.com/turnstile/v0/api.js',
    'https://a.b.c.challenges.cloudflare.com.:8443/turnstile/v0/api.js',
    'https://newassets.hcaptcha.com/captcha/v1/frame',
    'https://deep.sub.hcaptcha.com./captcha/v1/frame',
    'https://www.recaptcha.net/recaptcha/api2/anchor',
    'https://client-api.arkoselabs.com/v2/frame',
    'https://api.funcaptcha.com/fc/gc/',
  ];

  // Even if user adds wildcard rules or switches across global / blacklist / whitelist:
  await send('setDomainRule', ['*.cloudflare.com', { mode: 'fixed', bookmarkId: bookmark.id }]);
  await send('addFilterPattern', ['whitelist', '*.cloudflare.com']);
  await send('addFilterPattern', ['whitelist', 'example.com']);

  for (const mode of ['global', 'blacklist', 'whitelist']) {
    await send('setRuleMode', [mode]);
    for (const url of challengeUrls) {
      const p = Util.resolveEffectivePolicy(stored.global, url);
      assert.equal(p.bypassedByMode, 'security', `${mode}: ${url}`);
      assert.equal(p.effectiveMode, 'real', `${mode}: ${url}`);
      assert.equal(p.isProtected, false, `${mode}: ${url}`);
      assert.deepEqual(clone(p.regional), {}, `${mode}: ${url}`);

      const topRule = topDnrRuleFor(url);
      assert.equal(topRule?.action.type, 'allow', `DNR must allow ${url} in ${mode}`);
      assert.equal(topRule?.priority, 200000);
    }
  }
  // Regularcloudflare non-challenge domain (e.g. www.cloudflare.com) still obeys normal rules!
  await send('setRuleMode', ['global']);
  assert.equal(Util.resolveEffectivePolicy(stored.global, 'https://www.cloudflare.com/').effectiveMode, 'fixed');

  // Test regional.js on challenges.cloudflare.com: bails out even if Server-Timing marker is present
  {
    const { isolated, Worker, URLMock } = createRegionalRealm('challenges.cloudflare.com', [
      { name: 'geoalign_region', description: 'Asia/Tokyo|ja-JP' },
      { name: 'geoalign_worker', description: '' },
    ]);
    const [OrigDate, OrigDTF] = vm.runInContext('[Date, Intl.DateTimeFormat]', isolated);
    vm.runInContext(fs.readFileSync('js/content/regional.js', 'utf8'), isolated);
    const [CurDate, CurDTF] = vm.runInContext('[Date, Intl.DateTimeFormat]', isolated);
    assert.equal(CurDate, OrigDate, 'Date untouched in challenge frame');
    assert.equal(CurDTF, OrigDTF, 'DateTimeFormat untouched in challenge frame');
    assert.equal(isolated.Worker, Worker, 'Worker untouched in challenge frame');
    assert.equal(isolated.URL.createObjectURL, URLMock.createObjectURL);
  }

  // Test regional.js on normal site with NO active regional override: 100% zero-footprint!
  {
    const { isolated, Worker, URLMock, CustomEvent } = createRegionalRealm('app.example.com', [
      { name: 'geoalign_worker', description: '' },
    ]);
    const [OrigDate, OrigDTF] = vm.runInContext('[Date, Intl.DateTimeFormat]', isolated);
    const origResolved = OrigDTF.prototype.resolvedOptions;
    const origFormatGetter = vm.runInContext('Object.getOwnPropertyDescriptor(Intl.DateTimeFormat.prototype, "format").get', isolated);
    const origCreateURL = URLMock.createObjectURL;

    vm.runInContext(fs.readFileSync('js/content/regional.js', 'utf8'), isolated);

    // Before regional activation -> 100% native built-in references!
    assert.equal(vm.runInContext('Date', isolated), OrigDate);
    assert.equal(vm.runInContext('Intl.DateTimeFormat', isolated), OrigDTF);
    assert.equal(OrigDTF.prototype.resolvedOptions, origResolved);
    assert.equal(
      vm.runInContext('Object.getOwnPropertyDescriptor(Intl.DateTimeFormat.prototype, "format").get', isolated),
      origFormatGetter,
    );
    assert.equal(isolated.Worker, Worker);
    assert.equal(isolated.URL.createObjectURL, origCreateURL);

    // Activate regional spoofing dynamically -> WebIDL-compliant non-constructible methods
    isolated.dispatchEvent(
      new CustomEvent('geoalign-regional', { detail: JSON.stringify({ timeZone: 'Asia/Tokyo', locale: 'ja-JP' }) }),
    );
    assert.equal(vm.runInContext('new Intl.DateTimeFormat().resolvedOptions().timeZone', isolated), 'Asia/Tokyo');
    assert.equal(isolated.navigator.language, 'ja-JP');
    assert.equal(vm.runInContext('typeof Intl.DateTimeFormat.supportedLocalesOf', isolated), 'function');
    assert.equal(vm.runInContext('typeof Intl.Collator.supportedLocalesOf', isolated), 'function');

    // Check WebIDL compliance: no .prototype on replaced methods/getters!
    const patchedFns = vm.runInContext(
      `[
        Date.prototype.getTimezoneOffset,
        Date.prototype.getHours,
        Date.prototype.setHours,
        Date.prototype.toLocaleString,
        Date.parse,
        Intl.DateTimeFormat.prototype.resolvedOptions,
        Intl.DateTimeFormat.prototype.formatToParts,
        Object.getOwnPropertyDescriptor(Intl.DateTimeFormat.prototype, 'format').get,
        Object.getOwnPropertyDescriptor(Object.getPrototypeOf(navigator), 'language').get,
        URL.createObjectURL,
        URL.revokeObjectURL,
      ]`,
      isolated,
    );
    for (const fn of patchedFns) {
      assert.equal('prototype' in fn, false, `${fn.name} must not have .prototype`);
    }

    // Deactivate regional spoofing ('{}') -> 100% restored back to original native references!
    isolated.dispatchEvent(new CustomEvent('geoalign-regional', { detail: '{}' }));
    assert.equal(vm.runInContext('Date', isolated), OrigDate);
    assert.equal(vm.runInContext('Intl.DateTimeFormat', isolated), OrigDTF);
    assert.equal(OrigDTF.prototype.resolvedOptions, origResolved);
    assert.equal(
      vm.runInContext('Object.getOwnPropertyDescriptor(Intl.DateTimeFormat.prototype, "format").get', isolated),
      origFormatGetter,
    );
    assert.equal(isolated.Worker, Worker);
    assert.equal(isolated.URL.createObjectURL, origCreateURL);
  }

  // 4. Test main-world.js WebIDL compliance & sandboxed iframe (window.origin === 'null') safety
  {
    const msgListeners = [];
    const geoProto = {
      getCurrentPosition() {},
      watchPosition() {},
      clearWatch() {},
    };
    const geolocation = Object.create(geoProto);
    const sandboxWin = {
      origin: 'null',
      location: { hostname: '' },
      addEventListener(type, fn) {
        if (type === 'message') msgListeners.push(fn);
      },
      postMessage(data, targetOrigin) {
        // Real browsers throw SyntaxError if targetOrigin === 'null'!
        if (targetOrigin === 'null') {
          throw new SyntaxError("Failed to execute 'postMessage' on 'Window': Invalid target origin 'null'");
        }
        queueMicrotask(() => {
          msgListeners.forEach((fn) => fn({ data, source: sandboxWin, origin: 'null' }));
          const env = data['__PostRPC_page-content'];
          if (env && env.method === 'getNoisyPosition') {
            const reply = {
              ['__PostRPC_page-content']: {
                callId: env.callId,
                value: [{ success: true, position: { coords: { latitude: 35.6895, longitude: 139.6917 } } }],
              },
            };
            queueMicrotask(() => msgListeners.forEach((fn) => fn({ data: reply, source: sandboxWin, origin: 'null' })));
          }
        });
      },
      setTimeout,
      clearTimeout,
    };

    vm.runInNewContext(fs.readFileSync('js/content/main-world.js', 'utf8'), {
      window: sandboxWin,
      location: sandboxWin.location,
      navigator: { geolocation },
      Object,
    });

    // Instance itself must have ZERO own properties (strict WebIDL prototype placement)
    assert.deepEqual(Object.getOwnPropertyNames(geolocation), []);
    for (const name of ['getCurrentPosition', 'watchPosition', 'clearWatch']) {
      const fn = geoProto[name];
      assert.equal(fn.name, name);
      assert.equal(fn.length, 1);
      assert.equal('prototype' in fn, false, `${name} must not have .prototype`);
      assert.equal(fn.constructor.name, 'Function', `${name} must not be AsyncFunction`);
    }
    assert.equal(geolocation.getCurrentPosition(() => {}), undefined, 'getCurrentPosition must return undefined');

    const pos = await new Promise((resolve) => geolocation.getCurrentPosition(resolve));
    assert.equal(pos.coords.latitude, 35.6895);

    // Challenge frame bailout in main-world.js
    const challengeProto = { getCurrentPosition: () => 'native' };
    const challengeGeo = Object.create(challengeProto);
    const origGet = challengeProto.getCurrentPosition;
    vm.runInNewContext(fs.readFileSync('js/content/main-world.js', 'utf8'), {
      window: { origin: 'https://challenges.cloudflare.com', addEventListener() {}, setTimeout, clearTimeout },
      location: { hostname: 'challenges.cloudflare.com' },
      navigator: { geolocation: challengeGeo },
      Object,
    });
    assert.equal(challengeProto.getCurrentPosition, origGet, 'challenge frame Geolocation.prototype must stay untouched');
  }

  // 5. Regression ①: Synchronous Server-Timing marker must NOT leak underlying OS timezone via geoalign-read-zone
  {
    const { isolated, CustomEvent } = createRegionalRealm('app.example.com', [
      { name: 'geoalign_region', description: 'America/New_York|en-US' },
      { name: 'geoalign_worker', description: '' },
    ]);
    vm.runInContext(fs.readFileSync('js/content/regional.js', 'utf8'), isolated);

    let zonePayload = null;
    isolated.addEventListener('geoalign-zone-result', (ev) => {
      zonePayload = JSON.parse(ev.detail);
    });
    isolated.dispatchEvent(new CustomEvent('geoalign-read-zone'));
    assert.equal(zonePayload.zone, 'America/New_York');
    assert.equal(zonePayload.initial, 'America/New_York', 'initial must equal synchronous Server-Timing zone');
    assert.equal(zonePayload.delayed, undefined);

    // Live switch to Asia/Tokyo reports startup spoofed zone America/New_York as initial (still never OS timezone!)
    isolated.dispatchEvent(
      new CustomEvent('geoalign-regional', { detail: JSON.stringify({ timeZone: 'Asia/Tokyo', locale: 'ja-JP' }) }),
    );
    isolated.dispatchEvent(new CustomEvent('geoalign-read-zone'));
    assert.equal(zonePayload.zone, 'Asia/Tokyo');
    assert.equal(zonePayload.initial, 'America/New_York');
  }

  // 6. Regression ⑧: Safari / delayed async policy notice (without leaking OS zone to MAIN world) + mutable options snapshot
  {
    const { isolated, CustomEvent } = createRegionalRealm('safari.example.com', []);
    const nativeTz = vm.runInContext('new Intl.DateTimeFormat().resolvedOptions().timeZone', isolated);
    vm.runInContext(fs.readFileSync('js/content/regional.js', 'utf8'), isolated);

    // Formatter created before async policy (e.g. Safari document_start before storage callback) retains native zone
    vm.runInContext('window.prePolicyFmt = new Intl.DateTimeFormat();', isolated);
    assert.equal(vm.runInContext('window.prePolicyFmt.resolvedOptions().timeZone', isolated), nativeTz);

    // Async policy arrives
    const targetTz = nativeTz === 'Asia/Tokyo' ? 'Europe/Paris' : 'Asia/Tokyo';
    isolated.dispatchEvent(
      new CustomEvent('geoalign-regional', { detail: JSON.stringify({ timeZone: targetTz, locale: 'fr-FR' }) }),
    );
    assert.equal(vm.runInContext('new Intl.DateTimeFormat().resolvedOptions().timeZone', isolated), targetTz);

    // MAIN world event must NOT leak nativeTz string, only mark delayed: true
    let mainWorldZoneResult = null;
    isolated.addEventListener('geoalign-zone-result', (ev) => {
      mainWorldZoneResult = JSON.parse(ev.detail);
    });
    isolated.dispatchEvent(new CustomEvent('geoalign-read-zone'));
    assert.equal(mainWorldZoneResult.zone, targetTz);
    assert.equal(mainWorldZoneResult.initial, targetTz, 'MAIN world must not expose native OS timeZone');
    assert.equal(mainWorldZoneResult.delayed, true);

    // Mutable options & locale array snapshot: mutating after construction must never throw RangeError or run getters twice
    const mutatedCheck = vm.runInContext(
      `(() => {
        let getterReads = 0;
        const locs = ['en-GB'];
        const opts = {
          hourCycle: 'h23',
          get hour() {
            getterReads++;
            return '2-digit';
          },
        };
        const fmt = new Intl.DateTimeFormat(locs, opts);
        const bound = fmt.format;
        locs[0] = 'INVALID LOCALE TAG!!!';
        Object.defineProperty(opts, 'hour', { value: 'BOGUS_VALUE', enumerable: true });
        opts.timeZone = 'Bogus/Nowhere';
        const firstOut = bound(0);
        const firstTz = fmt.resolvedOptions().timeZone;
        return { getterReads, firstOut, firstTz };
      })()`,
      isolated,
    );
    assert.equal(mutatedCheck.getterReads, 1, 'options getter must only be read once at construction');
    assert.equal(mutatedCheck.firstTz, targetTz);

    // Even after switching regional profile again (forcing lazy rebuild in current()), mutated opts/locs do not break fmt!
    const nextTz = targetTz === 'Asia/Tokyo' ? 'America/Chicago' : 'Asia/Tokyo';
    isolated.dispatchEvent(
      new CustomEvent('geoalign-regional', { detail: JSON.stringify({ timeZone: nextTz, locale: 'ja-JP' }) }),
    );
    assert.equal(
      vm.runInContext(
        `(() => {
          const fmt2Opts = { minute: '2-digit' };
          const f = new Intl.DateTimeFormat(['en-US'], fmt2Opts);
          fmt2Opts.minute = 'INVALID';
          return f.resolvedOptions().timeZone;
        })()`,
        isolated,
      ),
      nextTz,
    );
  }

  // 7. Regression ⑨: Switching between non-empty regional profiles preserves unrevoked Blob URL mapping for Workers
  {
    const { isolated, workerCalls, CustomEvent } = createRegionalRealm('worker.example.com', [
      { name: 'geoalign_region', description: 'Asia/Tokyo|ja-JP' },
      { name: 'geoalign_worker', description: '' },
    ]);
    vm.runInContext(fs.readFileSync('js/content/regional.js', 'utf8'), isolated);

    const blobUrl = vm.runInContext(
      `URL.createObjectURL(new Blob(['postMessage(Intl.DateTimeFormat().resolvedOptions().timeZone);'], { type: 'text/javascript' }))`,
      isolated,
    );

    // Switch directly to another non-empty regional profile BEFORE constructing the Worker
    isolated.dispatchEvent(
      new CustomEvent('geoalign-regional', { detail: JSON.stringify({ timeZone: 'Europe/Paris', locale: 'fr-FR' }) }),
    );

    vm.runInContext(`new Worker(${JSON.stringify(blobUrl)})`, isolated);
    assert.equal(workerCalls.length, 1);
    assert.notEqual(workerCalls[0].scriptUrl, blobUrl, 'Worker must use bootstrapped wrapper blob, not raw blobUrl');
    const wrapperText = await workerCalls[0].blob.text();
    assert.ok(wrapperText.includes('"Europe/Paris"'), 'Worker wrapper must bootstrap the updated Europe/Paris profile');

    // Once revoked, blob mapping is removed
    vm.runInContext(`URL.revokeObjectURL(${JSON.stringify(blobUrl)})`, isolated);
    vm.runInContext(`new Worker(${JSON.stringify(blobUrl)})`, isolated);
    assert.equal(workerCalls.length, 2);
    assert.equal(workerCalls[1].scriptUrl, blobUrl, 'Revoked blob URL must not remain in blobs cache');
  }

  // 8. Regression ⑩: WebIDL receiver brand checks & callback validation throw synchronously with zero RPC / timers
  {
    let postMessageCount = 0;
    let timerCount = 0;
    const geoProto = {
      getCurrentPosition() {},
      watchPosition() {},
      clearWatch() {},
    };
    const geolocation = Object.create(geoProto);
    const strictWin = {
      origin: 'https://strict.example.com',
      location: { hostname: 'strict.example.com' },
      addEventListener() {},
      postMessage() {
        postMessageCount++;
      },
      setTimeout() {
        timerCount++;
        return 1;
      },
      clearTimeout() {},
    };
    vm.runInNewContext(fs.readFileSync('js/content/main-world.js', 'utf8'), {
      window: strictWin,
      location: strictWin.location,
      navigator: { geolocation },
      Object,
      Number,
      Boolean,
      Math,
      TypeError,
    });

    // Invalid receivers
    assert.throws(() => geoProto.getCurrentPosition.call({}, () => {}), TypeError);
    assert.throws(() => geoProto.watchPosition.call({}, () => {}), TypeError);
    assert.throws(() => geoProto.clearWatch.call({}, 1), TypeError);
    assert.throws(() => geoProto.getCurrentPosition.call(Object.create(geoProto), () => {}), TypeError);

    // Invalid or missing callbacks / options
    assert.throws(() => geolocation.getCurrentPosition(), TypeError);
    assert.throws(() => geolocation.getCurrentPosition(null), TypeError);
    assert.throws(() => geolocation.getCurrentPosition(() => {}, 'not-a-fn'), TypeError);
    assert.throws(() => geolocation.getCurrentPosition(() => {}, null, 'bad-options'), TypeError);
    assert.throws(() => geolocation.watchPosition(), TypeError);
    assert.throws(() => geolocation.watchPosition(undefined), TypeError);
    assert.throws(() => geolocation.watchPosition(() => {}, 123), TypeError);

    assert.equal(postMessageCount, 0, 'invalid Geolocation calls must send zero PostRPC messages');
    assert.equal(timerCount, 0, 'invalid watchPosition calls must schedule zero polling timers');

    // Round-2 Regression 7 & 8:
    // - clearWatch() with 0 args must synchronously throw TypeError
    // - clearWatch(fractionalId) must convert to WebIDL long (ToInt32) and stop active watch
    // - PositionOptions getters must be read ONCE and [Clamp] unsigned long must map Infinity -> 0xFFFFFFFF (not 0!)
    assert.throws(() => geolocation.clearWatch(), TypeError);
    assert.equal(geolocation.clearWatch(undefined), undefined);

    const sentEnvelopes = [];
    const scheduledTimers = new Map();
    let nextTimerId = 10;
    const geoProto2 = { getCurrentPosition() {}, watchPosition() {}, clearWatch() {} };
    const geolocation2 = Object.create(geoProto2);
    const msgHandlers2 = [];
    const win2 = {
      origin: 'https://opts.example.com',
      location: { hostname: 'opts.example.com' },
      addEventListener(type, fn) {
        if (type === 'message') msgHandlers2.push(fn);
      },
      postMessage(data) {
        sentEnvelopes.push(data);
        const env = data['__PostRPC_page-content'];
        if (env && env.method === 'getNoisyPosition') {
          const reply = {
            ['__PostRPC_page-content']: {
              callId: env.callId,
              value: [{ success: true, position: { coords: { latitude: 1, longitude: 2 } } }],
            },
          };
          queueMicrotask(() => msgHandlers2.forEach((fn) => fn({ data: reply })));
        }
      },
      setTimeout(fn) {
        const id = nextTimerId++;
        scheduledTimers.set(id, fn);
        return id;
      },
      clearTimeout(id) {
        scheduledTimers.delete(id);
      },
    };
    vm.runInNewContext(fs.readFileSync('js/content/main-world.js', 'utf8'), {
      window: win2,
      location: win2.location,
      navigator: { geolocation: geolocation2 },
      Object,
      Number,
      Boolean,
      Math,
      TypeError,
    });

    let accReads = 0;
    let timeoutReads = 0;
    let maxAgeReads = 0;
    const singleShotOpts = {
      get enableHighAccuracy() {
        if (++accReads > 1) throw new Error('enableHighAccuracy read twice');
        return 1;
      },
      get timeout() {
        if (++timeoutReads > 1) throw new Error('timeout read twice');
        return Infinity;
      },
      get maximumAge() {
        if (++maxAgeReads > 1) throw new Error('maximumAge read twice');
        return -50;
      },
    };
    await new Promise((resolve) => geolocation2.getCurrentPosition(resolve, null, singleShotOpts));
    assert.equal(accReads, 1);
    assert.equal(timeoutReads, 1);
    assert.equal(maxAgeReads, 1);
    const forwardedOpts = clone(sentEnvelopes[0]['__PostRPC_page-content'].args[0]);
    assert.deepEqual(forwardedOpts, {
      enableHighAccuracy: true,
      timeout: 0xffffffff,
      maximumAge: 0,
    });

    // Round-3 Regression 7: BigInt values must synchronously throw TypeError via WebIDL ToNumber (zero PostRPC!)
    const rpcCountBeforeBigInt = sentEnvelopes.length;
    assert.throws(() => geolocation2.clearWatch(1n), { name: 'TypeError' });
    assert.throws(() => geolocation2.getCurrentPosition(() => {}, null, { timeout: 1n }), { name: 'TypeError' });
    assert.throws(() => geolocation2.getCurrentPosition(() => {}, null, { maximumAge: 1n }), { name: 'TypeError' });
    assert.throws(() => geolocation2.watchPosition(() => {}, null, { timeout: 1n }), { name: 'TypeError' });
    assert.equal(sentEnvelopes.length, rpcCountBeforeBigInt, 'BigInt WebIDL TypeError must send zero PostRPC calls');

    // Fractional watchId stops watch polling via WebIDL long conversion
    let watchCallbacks = 0;
    const watchId = geolocation2.watchPosition(() => {
      watchCallbacks++;
    });
    await new Promise((resolve) => setTimeout(resolve, 10));
    assert.equal(watchCallbacks, 1);
    assert.equal(scheduledTimers.size, 1);
    geolocation2.clearWatch(watchId + 0.9);
    assert.equal(scheduledTimers.size, 0, 'fractional watchId must convert to long and clear active timer');

    // Navigator.prototype.language / languages brand check in regional.js
    const { isolated, navProto, CustomEvent } = createRegionalRealm('brand.example.com', []);
    vm.runInContext(fs.readFileSync('js/content/regional.js', 'utf8'), isolated);
    isolated.dispatchEvent(
      new CustomEvent('geoalign-regional', { detail: JSON.stringify({ locale: 'ja-JP', timeZone: 'Asia/Tokyo' }) }),
    );
    assert.equal(isolated.navigator.language, 'ja-JP');
    const langGetter = Object.getOwnPropertyDescriptor(navProto, 'language').get;
    const langsGetter = Object.getOwnPropertyDescriptor(navProto, 'languages').get;
    const IsolatedTypeError = vm.runInContext('TypeError', isolated);
    assert.throws(() => langGetter.call({}), IsolatedTypeError);
    assert.throws(() => langGetter.call(navProto), IsolatedTypeError);
    assert.throws(() => langsGetter.call({}), IsolatedTypeError);
    assert.throws(
      () => vm.runInContext('Date.prototype.getYear.call({ getFullYear: () => 2026 })', isolated),
      IsolatedTypeError,
    );
  }

  console.log('security challenge exemptions, zero-footprint regional lazy init, WebIDL & sandbox null-origin ok');
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
