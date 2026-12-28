import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const dir = path.resolve('releases/geoalign-' + JSON.parse(readFileSync('manifest.json')).version);
const server = createServer((req, res) => {
  res.setHeader('Content-Type', 'text/html');
  res.end('<body>' + req.headers['accept-language'] + '</body>');
});

const context = await chromium.launchPersistentContext('', {
  channel: 'chromium',
  headless: true,
  locale: 'en-US',
  timezoneId: 'UTC',
  args: ['--load-extension=' + dir, '--disable-extensions-except=' + dir],
});

try {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const loopbackUrl = 'http://127.0.0.1:' + port + '/';
  const worker = context.serviceWorkers()[0] || (await context.waitForEvent('serviceworker', { timeout: 10000 }));
  const base = worker.url().split('/js/')[0] + '/';
  context.setDefaultTimeout(6000);

  const errors = [];
  context.on('page', (p) => p.on('pageerror', (e) => errors.push(e.message)));

  const options = await context.newPage();
  await options.goto(base + 'options.html');
  const send = (method, ...args) =>
    options.evaluate(([method, args]) => chrome.runtime.sendMessage({ method, args }), [method, args]);

  // Verify first-run QuickStart onboarding guide works & dismisses persistently
  await options.getByText('New here? Set up in 3 steps').waitFor();
  await options.getByRole('button', { name: 'Test output now' }).click();
  await options.getByRole('dialog').waitFor();
  await options.keyboard.press('Escape');
  await options.getByRole('button', { name: 'Dismiss guide' }).click();
  await options.getByText('New here? Set up in 3 steps').waitFor({ state: 'hidden' });
  await options.reload();
  await options.getByRole('button', { name: 'Quick guide' }).waitFor();
  await options.getByRole('button', { name: 'Quick guide' }).click();
  await options.getByText('New here? Set up in 3 steps').waitFor();

  // Configure Fixed Tokyo profile with regional settings
  const tokyo = {
    latitude: 35.6895,
    longitude: 139.6917,
    regional: { timeZone: 'Asia/Tokyo', locale: 'ja-JP' },
  };
  const { bookmark } = await send('upsertFixedPositionBookmark', null, 'Tokyo', tokyo);
  assert.equal((await send('setGlobalProfile', { mode: 'fixed', bookmarkId: bookmark.id })).ok, true);

  const page = await context.newPage();
  await context.grantPermissions(['geolocation'], { origin: 'http://127.0.0.1:' + port });
  await context.setGeolocation({ latitude: 40.0, longitude: 12.0 });
  await page.goto(loopbackUrl);

  const readGeo = () =>
    page.evaluate(
      () =>
        new Promise((resolve, reject) =>
          navigator.geolocation.getCurrentPosition((p) => resolve([p.coords.latitude, p.coords.longitude]), reject),
        ),
    );

  // 1. Global mode: 127.0.0.1 gets Tokyo coords, ja-JP header, and Asia/Tokyo timezone
  assert.equal(await page.locator('body').innerText(), 'ja-JP');
  assert.equal(await page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone), 'Asia/Tokyo');
  assert.deepEqual(await readGeo(), [35.6895, 139.6917]);

  // Verify WebIDL compliance on Geolocation & replaced Date/Intl methods in real Chromium
  const webIdlCheck = await page.evaluate(() => ({
    geoOwnProps: Object.getOwnPropertyNames(navigator.geolocation),
    geoHasProto: 'prototype' in Geolocation.prototype.getCurrentPosition,
    geoCtor: Geolocation.prototype.getCurrentPosition.constructor.name,
    geoLen: Geolocation.prototype.getCurrentPosition.length,
    dtfHasProto: 'prototype' in Intl.DateTimeFormat.prototype.resolvedOptions,
    dateHasProto: 'prototype' in Date.prototype.getTimezoneOffset,
  }));
  assert.deepEqual(webIdlCheck, {
    geoOwnProps: [],
    geoHasProto: false,
    geoCtor: 'Function',
    geoLen: 1,
    dtfHasProto: false,
    dateHasProto: false,
  });

  // Verify security challenge iframe (local mock route) & sandboxed null-origin iframe stay 100% native
  await context.route('https://challenges.cloudflare.com/**', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: `<script>
        window.probe = {
          header: ${JSON.stringify(route.request().headers()['accept-language'] || '')},
          tz: new Intl.DateTimeFormat().resolvedOptions().timeZone,
          lang: navigator.language,
          serverTiming: performance.getEntriesByType('navigation')[0]?.serverTiming?.map(e => e.name) || []
        };
      </script><body>challenge-mock</body>`,
    }),
  );
  const challengePage = await context.newPage();
  await challengePage.goto('https://challenges.cloudflare.com/turnstile-probe');
  const challengeProbe = await challengePage.evaluate(() => window.probe);
  assert.notEqual(challengeProbe.header, 'ja-JP', 'challenge domain must not receive spoofed Accept-Language');
  assert.equal(challengeProbe.tz, 'UTC', 'challenge domain must keep native UTC timezone');
  assert.equal(challengeProbe.lang, 'en-US', 'challenge domain must keep native en-US language');
  assert.deepEqual(challengeProbe.serverTiming, [], 'challenge domain must receive no Server-Timing markers');
  await challengePage.close();

  const sandboxTz = await page.evaluate(
    () =>
      new Promise((resolve) => {
        window.addEventListener(
          'message',
          (ev) => {
            if (ev.data?.sandboxProbe) resolve(ev.data.sandboxProbe);
          },
          { once: true },
        );
        const f = document.createElement('iframe');
        f.setAttribute('sandbox', 'allow-scripts');
        f.srcdoc = `<script>
          parent.postMessage({
            sandboxProbe: {
              origin: window.origin,
              tz: new Intl.DateTimeFormat().resolvedOptions().timeZone,
              lang: navigator.language
            }
          }, '*');
        </script>`;
        document.body.append(f);
      }),
  );
  assert.equal(sandboxTz.origin, 'null');
  assert.notEqual(sandboxTz.tz, 'Asia/Tokyo', 'null-origin sandboxed iframe must not inherit spoofed timezone');
  assert.notEqual(sandboxTz.lang, 'ja-JP', 'null-origin sandboxed iframe must not inherit spoofed language');

  // 2. Switch to Blacklist Mode via Options UI (validates Chrome RE2 compiles all default LAN/127/IPv6 CIDR DNR rules!)
  await options.getByRole('tab', { name: /Website Rules/ }).click();
  await options.getByRole('button', { name: /Blacklist Mode/ }).click();
  await options.getByRole('heading', { name: /Blacklist \(Bypassed Sites\)/ }).waitFor();
  await options.getByText('127.0.0.0/8', { exact: true }).waitFor();
  await options.getByText('192.168.0.0/16', { exact: true }).waitFor();

  // Live match test in UI: typing 192.168.1.50 highlights 192.168.0.0/16 with "Matches"
  await options.getByPlaceholder(/Search patterns or test/).fill('192.168.1.50');
  await options.getByText('Matches', { exact: true }).first().waitFor();
  await options.getByPlaceholder(/Search patterns or test/).fill('');

  // Verify 127.0.0.1 is now bypassed in real Chromium (native geolocation, native UTC timezone, native Accept-Language)
  await page.reload();
  assert.notEqual(await page.locator('body').innerText(), 'ja-JP');
  assert.equal(await page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone), 'UTC');
  assert.deepEqual(await readGeo(), [40, 12]);

  // Verify popup shows "Bypassed (Blacklist)" and matched rule "127.0.0.0/8" with direct 1-click Remove
  const tabId = await worker.evaluate(
    async (origin) => (await chrome.tabs.query({ url: origin + '*' }))[0].id,
    loopbackUrl,
  );
  const popup = await context.newPage();
  await popup.goto(base + 'popup.html?tabId=' + tabId);
  await popup.getByText('Bypassed (Blacklist)').waitFor();
  await popup.getByText(/Matched blacklist rule: 127\.0\.0\.0\/8/).waitFor();

  // Remove matched CIDR rule directly from popup, then quick-add /24 subnet in 1 click
  await popup.getByRole('button', { name: 'Remove 127.0.0.0/8' }).click();
  await popup.getByRole('button', { name: 'Add 127.0.0.0/24' }).waitFor();
  await popup.getByRole('button', { name: 'Add 127.0.0.0/24' }).click();
  await popup.getByText(/Matched blacklist rule: 127\.0\.0\.0\/24/).waitFor();

  // Regression ③ & ⑤ & ⑥ & Round-2 Finding 2:
  // Verify real Chromium's chrome.declarativeNetRequest.isRegexSupported accepts ALL 516 IPv6 /0..128 prefixes
  // across 4 base addresses (< 2KB RE2 memory!), and that /a{1001}/ is flagged Location-only without failing save!
  const ipv6Sweep = await worker.evaluate(async () => {
    const { Util } = globalThis.LocationGuard;
    const bases = ['2001:db8::', '::', 'fc00::', '2001:db8:85a3:8d3:1319:8a2e:370:7348'];
    const rejected = [];
    let checked = 0;
    for (const base of bases) {
      for (let p = 0; p <= 128; p++) {
        const cidr = Util.normalizePattern(`${base}/${p}`);
        const filter = Util.patternToDnrFilter(cidr);
        checked++;
        if (!filter) {
          rejected.push({ cidr, reason: 'nullFilter' });
          continue;
        }
        const res = await chrome.declarativeNetRequest.isRegexSupported({
          regex: filter.regexFilter,
          isCaseSensitive: Boolean(filter.isUrlFilterCaseSensitive),
          requireCapturing: false,
        });
        if (!res.isSupported) {
          rejected.push({ cidr, reason: res.reason, regex: filter.regexFilter });
        }
      }
    }
    return { checked, rejected };
  });
  assert.equal(ipv6Sweep.checked, 516);
  assert.deepEqual(ipv6Sweep.rejected, [], 'All 516 IPv6 /0..128 prefixes must pass Chromium isRegexSupported');

  // Real Chromium DNR verification of Minimal Safe-Subset + Graceful Location-Only Degradation:
  await send('setRuleMode', 'whitelist');
  await send('clearFilterPatterns', 'whitelist');
  await send('clearDomainRules');
  assert.equal((await send('addFilterPattern', 'whitelist', 'example.org?')).ok, true);
  assert.equal((await send('addFilterPattern', 'whitelist', '*1')).ok, true);
  assert.equal((await send('addFilterPattern', 'whitelist', '/^example\\.org:8443$/')).ok, true);
  // Exotic / non-DNS-subset regexes are accepted for JS Location protection and flagged in dnrUnsupportedPatterns (0 DNR rules!)
  assert.equal((await send('addFilterPattern', 'whitelist', '/^(?:.a)::1/')).ok, true);
  assert.equal((await send('addFilterPattern', 'whitelist', '/^example\\.org.$/')).ok, true);
  assert.equal((await send('addFilterPattern', 'whitelist', '/^foo[.-0]bar$/')).ok, true);
  assert.equal(
    (await send('setDomainRule', '/^https://example[.]org/?.*/', { mode: 'fixed', bookmarkId: bookmark.id })).ok,
    true,
  );
  const dnrOutcomes = await worker.evaluate(async () => {
    const checkUrl = async (url) =>
      (await chrome.declarativeNetRequest.testMatchOutcome({ url, type: 'main_frame', method: 'get' })).matchedRules;
    const st = (await chrome.storage.local.get('global')).global;
    return {
      unsupported: st.dnrUnsupportedPatterns || [],
      partial: st.dnrPartialPatterns || [],
      fqdnBare: await checkUrl('https://example.org./'),
      fqdnPlusChar: await checkUrl('https://example.org1./'),
      fqdnWithPort: await checkUrl('https://example.org.:8443/'),
      normalWithPort: await checkUrl('https://example.org:8443/'),
      ipv6Loopback: await checkUrl('https://[::1]/'),
      ipv6Other: await checkUrl('https://[::2]/'),
      lookalikeHost: await checkUrl('https://example.org.test/'),
      crossSlashRange: await checkUrl('https://foo/bar/'),
    };
  });
  assert.deepEqual(dnrOutcomes.unsupported, ['/^(?:.a)::1/', '/^example\\.org.$/', '/^foo[.-0]bar$/']);
  assert.deepEqual(dnrOutcomes.partial, ['/^https://example[.]org/?.*/']);
  assert.deepEqual(dnrOutcomes.crossSlashRange, [], '/^foo[.-0]bar$/ must NOT match https://foo/bar/ in DNR');
  assert.deepEqual(dnrOutcomes.fqdnBare, [], 'example.org? must NOT swallow trailing dot on https://example.org./');
  assert.ok(dnrOutcomes.fqdnPlusChar.length > 0, 'https://example.org1./ must match example.org?');
  assert.ok(dnrOutcomes.fqdnWithPort.length > 0, '/^example\\.org:8443$/ must match https://example.org.:8443/');
  assert.ok(dnrOutcomes.normalWithPort.length > 0, '/^example\\.org:8443$/ must match https://example.org:8443/');
  assert.ok(dnrOutcomes.ipv6Loopback.length > 0, '*1 must match https://[::1]/ in Chromium DNR');
  assert.deepEqual(dnrOutcomes.ipv6Other, [], 'https://[::2]/ must match zero DNR rules');
  assert.deepEqual(dnrOutcomes.lookalikeHost, [], 'https://example.org.test/ must match zero DNR rules');

  await send('clearDomainRules');
  await send('clearFilterPatterns', 'whitelist');
  await send('setRuleMode', 'blacklist');

  await popup.getByRole('button', { name: 'Remove 127.0.0.0/24' }).click();
  assert.equal((await send('addFilterPattern', 'blacklist', '2001:db8::/33')).ok, true);
  assert.equal((await send('addFilterPattern', 'blacklist', '2001:db8::/64')).ok, true);
  assert.equal((await send('addFilterPattern', 'blacklist', '2001:db8::/32')).ok, true);
  assert.equal((await send('addFilterPattern', 'blacklist', '/^foo.*bar$/')).ok, true);
  assert.equal((await send('addFilterPattern', 'blacklist', '/a{1001}/')).ok, true);
  await send('removeFilterPattern', 'blacklist', '/a{1001}/');
  const pathBlacklistRule = `/^http:\\/\\/127\\.0\\.0\\.1:${port}\\/private/`;
  assert.equal((await send('addFilterPattern', 'blacklist', pathBlacklistRule)).ok, true);

  await page.goto(loopbackUrl + 'private/secret');
  assert.notEqual(await page.locator('body').innerText(), 'ja-JP');
  assert.equal(await page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone), 'UTC');
  assert.deepEqual(await readGeo(), [40, 12]);

  await popup.reload();
  await popup.getByText('Bypassed (Blacklist)').waitFor();
  await popup.getByText(pathBlacklistRule).first().waitFor();

  // Navigating the same host to /public must show Protection Active in both content and Popup!
  await page.goto(loopbackUrl + 'public/home');
  assert.equal(await page.locator('body').innerText(), 'ja-JP');
  assert.equal(await page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone), 'Asia/Tokyo');
  assert.deepEqual(await readGeo(), [35.6895, 139.6917]);

  await popup.reload();
  await popup.getByText('Protection Active').waitFor();
  await send('removeFilterPattern', 'blacklist', pathBlacklistRule);
  await page.goto(loopbackUrl);

  // 3. Switch to Whitelist Mode via Popup UI
  await popup.getByRole('button', { name: 'Whitelist', exact: true }).click();
  await popup.getByText('Not in Whitelist').waitFor();
  await page.reload();
  assert.notEqual(await page.locator('body').innerText(), 'ja-JP');
  assert.deepEqual(await readGeo(), [40, 12]);

  // Add a custom regex pattern directly via Popup's collapsible custom pattern input
  await popup.locator('summary').filter({ hasText: /Add custom pattern/ }).click();
  await popup.getByLabel(/Add custom pattern/).fill('/^127\\.0\\.0\\.\\d+$/');
  await popup.locator('form button').click();
  await popup.getByText(/Matched whitelist rule: \/\^127\\\.0\\\.0\\\.\\d\+\$\//).waitFor();

  await page.reload();
  assert.equal(await page.locator('body').innerText(), 'ja-JP');
  assert.equal(await page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone), 'Asia/Tokyo');
  assert.deepEqual(await readGeo(), [35.6895, 139.6917]);

  // Direct hash navigation to options.html#rules opens Rules tab immediately
  const rulesPage = await context.newPage();
  await rulesPage.goto(base + 'options.html#rules');
  await rulesPage.getByRole('heading', { name: /Whitelist \(Included Sites\)/ }).waitFor();
  await rulesPage.getByText('/^127\\.0\\.0\\.\\d+$/', { exact: true }).waitFor();
  await rulesPage.close();

  // Mobile responsive check on Rules page (375px)
  await options.setViewportSize({ width: 375, height: 800 });
  assert.equal(await options.evaluate(() => document.documentElement.scrollWidth), 375);

  assert.deepEqual(errors, []);
  console.log('Chromium rule modes (Global / Blacklist / Whitelist + RE2 CIDR/regex) E2E ok');
} finally {
  await context.close();
  server.close();
}
