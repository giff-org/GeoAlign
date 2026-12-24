import assert from 'node:assert/strict';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { readFileSync, mkdtempSync } from 'node:fs';
import { chromium } from 'playwright';

const shots = mkdtempSync(path.join(tmpdir(), 'geoalign-'));
console.log('Screenshots', shots);
const dir = path.resolve('releases/geoalign-' + JSON.parse(readFileSync('manifest.json')).version);
const context = await chromium.launchPersistentContext('', {
  channel: 'chromium',
  headless: true,
  args: ['--disable-extensions-except=' + dir, '--load-extension=' + dir],
  locale: 'en-US',
});
try {
  const errors = [];
  context.on('page', (page) =>
    page.on('pageerror', (e) => {
      console.error(e);
      errors.push(e.message);
    }),
  );
  const worker = context.serviceWorkers()[0] || (await context.waitForEvent('serviceworker', { timeout: 10000 }));

  const url = worker.url().split('/js/')[0] + '/';
  async function checkBrand(page) {
    await page.waitForFunction(() => document.querySelector('h1 img')?.naturalWidth === 128);
  }
  const options = await context.newPage();
  context.setDefaultTimeout(10000);
  const external = [];
  context.on('request', (request) => {
    if (/^https?:/.test(request.url())) external.push(request.url());
  });
  // Fail the first explicit lookup locally and catch any automatic background fetch.
  await worker.evaluate(() => {
    const original = fetch;
    globalThis.requests = [];
    globalThis.fetch = (url, options) => {
      const href = url instanceof Request ? url.url : String(url);
      if (!/^https?:/.test(href)) return original(url, options);
      globalThis.requests.push(href);
      return Promise.resolve(new Response(null, { status: 503 }));
    };
  });
  const requestCounts = async () => ({
    background: await worker.evaluate(() => globalThis.requests.length),
    http: external.length,
  });
  const beforeOptions = await requestCounts();
  await options.goto(url + 'options.html');
  const lookup = options.getByRole('button', { name: 'Query current IP location' });
  await lookup.waitFor();
  assert.equal(await worker.evaluate(() => chrome.runtime.getManifest().name), 'GeoAlign');
  assert.equal(await options.title(), 'GeoAlign Workspace');
  await checkBrand(options);

  assert.deepEqual(await requestCounts(), beforeOptions, 'Opening Options must stay offline');
  await options
    .getByRole('button', { name: /Fuzzy Protection/ })
    .first()
    .click();
  await options.getByText('90% error radius').waitFor();
  await options.getByText(/independent of Fixed Location/).waitFor();
  await options.screenshot({ path: shots + '/lg-noise.png' });
  await options
    .getByRole('button', { name: /Fixed Location/ })
    .first()
    .click();
  await lookup.waitFor();
  assert.deepEqual(await requestCounts(), beforeOptions, 'Opening Options and Fixed must stay offline');
  await context.setOffline(true);
  await options.getByText('Enter coordinates manually').click();
  const manual = options.locator('form:has(input[name=latitude])');
  const position = () => worker.evaluate(async () => (await chrome.storage.local.get('global')).global.fixedPos);
  const initial = await position();
  for (const [lat, lng] of [['', '1'], ['1', ''], ['91', '0'], ['-91', '0'], ['0', '181'], ['0', '-181']]) {
    await manual.getByLabel('Latitude').fill(lat);
    await manual.getByLabel('Longitude').fill(lng);
    await manual.getByRole('button').click();
    assert.equal(await manual.evaluate((form) => form.checkValidity()), false);
    assert.deepEqual(await position(), initial);
  }
  for (const [lat, lng] of [[-90, 180], [90, -180]]) {
    await manual.getByLabel('Latitude').fill(String(lat));
    await manual.getByLabel('Longitude').fill(String(lng));
    await manual.getByRole('button').click();
    await options.getByText(lat.toFixed(5) + ', ' + lng.toFixed(5), { exact: true }).first().waitFor();
  }
  await manual.getByLabel('Latitude').fill('31.2');
  await manual.getByLabel('Longitude').fill('121.4');
  await manual.getByRole('button').click();
  await options.getByText('31.20000, 121.40000', { exact: true }).first().waitFor();
  // A repeated manual submission must preserve the unbound point's regional overrides.
  for (const [field, value] of [['Time zone', 'Asia/Shanghai'], ['Website language', 'zh-CN']]) {
    const combo = options.getByRole('combobox', { name: field, exact: true });
    await combo.scrollIntoViewIfNeeded();
    await combo.click();
    await options.getByRole('option', { name: 'Custom', exact: true }).click();
    await options.getByLabel(field + ' · Custom').fill(value);
  }
  await options.getByRole('button', { name: 'Save regional settings' }).click();
  const saved = options.getByText('Saved. Reload open pages.');
  await saved.waitFor();
  const original = await position();
  assert.deepEqual(original.regional, { timeZone: 'Asia/Shanghai', locale: 'zh-CN' });
  await manual.getByRole('button').click();
  const { config: repeated } = await options.evaluate(() => chrome.runtime.sendMessage({ method: 'exportConfig', args: [] }));
  assert.equal(repeated.activeBookmarkId, null);
  assert.deepEqual(repeated.fixedPos, original);
  assert.deepEqual(await position(), original);

  // A change from another workspace must invalidate the old inputs and saved notice.
  await options.evaluate(() => chrome.runtime.sendMessage({ method: 'setRegional', args: [null, { locale: 'en-GB' }] }));
  await saved.waitFor({ state: 'hidden' });
  assert.equal(await options.getByLabel('Website language · Custom').inputValue(), 'en-GB');
  assert.equal(await options.getByLabel('Time zone · Custom').count(), 0);
  await manual.getByLabel('Latitude').fill('32');
  await manual.getByRole('button').click();
  await options.getByText('32.00000, 121.40000', { exact: true }).first().waitFor();
  assert.equal(await options.getByLabel('Website language · Custom').count(), 0);
  assert.deepEqual((await position()).regional || {}, {});
  await manual.getByLabel('Latitude').fill('31.2');
  await manual.getByRole('button').click();
  await options.getByText('31.20000, 121.40000', { exact: true }).first().waitFor();
  await context.setOffline(false);
  assert.deepEqual(await worker.evaluate(() => globalThis.requests), []);
  // Deleting the card being renamed must immediately release the other controls.
  const cardName = options.getByPlaceholder(/Card name/);
  await cardName.fill('Temporary');
  await options.getByText('Save as Card', { exact: true }).click();
  await options.getByRole('button', { name: 'Rename', exact: true }).click();
  assert.equal(await manual.getByRole('button').isDisabled(), true);
  assert.equal(await lookup.isDisabled(), true);
  options.once('dialog', (dialog) => dialog.accept());
  await options.getByRole('button', { name: 'Delete', exact: true }).click();
  await options.getByRole('button', { name: /Temporary/ }).waitFor({ state: 'hidden' });
  assert.equal(await manual.getByRole('button').isEnabled(), true);
  assert.equal(await lookup.isEnabled(), true);
  assert.equal(await cardName.inputValue(), '');
  const beforeLookup = await position();
  await lookup.click();
  await options.getByText('Lookup failed').waitFor();
  assert.deepEqual(await worker.evaluate(() => globalThis.requests), ['https://ipwho.is/']);
  assert.deepEqual(await position(), beforeLookup);
  await options.getByPlaceholder(/Card name/).fill('Office');
  await options.getByText('Save as Card', { exact: true }).click();
  await options.getByRole('button', { name: /Office/ }).waitFor();
  await options.evaluate(() => scrollTo(0, 0));
  await options.screenshot({ path: shots + '/lg-fixed.png', fullPage: true });
  await options.getByText('Live Geolocation Self-Test').click();
  await options.getByText('Test Current Output').click();
  await options
    .getByRole('dialog')
    .getByText(/31\.20000, 121\.40000 · ±\d+ m/)
    .waitFor();
  await options.keyboard.press('Escape');
  assert.deepEqual(external, []);
  assert.deepEqual(await worker.evaluate(() => globalThis.requests), ['https://ipwho.is/']);
  const page = await context.newPage();
  await context.route('https://example.test/**', (r) =>
    r.fulfill({ contentType: 'text/html', body: '<title>Test</title>' }),
  );
  await page.goto('https://example.test/');
  const tabId = await worker.evaluate(async () => (await chrome.tabs.query({ url: 'https://example.test/*' }))[0].id);
  const popup = await context.newPage();
  const beforePopup = await requestCounts();
  await popup.goto(url + 'popup.html?tabId=' + tabId);
  await popup.getByText('example.test', { exact: true }).first().waitFor();
  await checkBrand(popup);
  assert.equal(await popup.getByText('Query current IP location').isVisible(), false);
  await popup.screenshot({ path: shots + '/lg-popup.png', clip: { x: 0, y: 0, width: 380, height: 620 } });
  assert.deepEqual(await requestCounts(), beforePopup, 'Opening Popup must stay offline');
  await popup.getByRole('button', { name: /Office/ }).click();
  await popup.getByText('Reload Page').waitFor();
  await options
    .getByRole('button', { name: /Real Location/ })
    .first()
    .click();
  const geo = () =>
    page.evaluate(
      () =>
        new Promise((resolve, reject) =>
          navigator.geolocation.getCurrentPosition((p) => resolve([p.coords.latitude, p.coords.longitude]), reject),
        ),
    );
  assert.deepEqual(await geo(), [31.2, 121.4]);
  await popup.getByText('Whitelist (Allow Real Location)').click();
  await popup.getByText('Whitelisted').waitFor();
  await context.grantPermissions(['geolocation'], { origin: 'https://example.test' });
  await context.setGeolocation({ latitude: 40, longitude: 12 });
  assert.deepEqual(await geo(), [40, 12]);
  await popup.getByText('Remove site override').click();
  await popup.getByText('Following Global').waitFor();
  await popup.getByText('Global Default', { exact: true }).first().click();
  await popup.getByRole('button', { name: /Medium/ }).click();
  await popup.getByText(/Fuzzy Protection · Medium/).waitFor();
  await popup.getByText('Reload Page').click();
  // A fixture avoids disclosing the test machine's IP to external providers.
  await worker.evaluate(() => {
    const original = fetch;
    globalThis.ipRequests = 0;
    globalThis.fetch = (url, options) => {
      if (!String(url).startsWith('https://ipwho.is/')) return original(url, options);
      globalThis.ipRequests++;
      if (globalThis.ipRequests === 2) return Promise.resolve(new Response(null, { status: 503 }));
      if (globalThis.ipRequests === 3)
        return Promise.resolve(
          Response.json({
            ip: '203.0.113.9',
            city: 'New City',
            country_code: 'FR',
            timezone: { id: 'Europe/Paris' },
            latitude: 36,
            longitude: 120,
          }),
        );
      return Promise.resolve(
        Response.json({
          ip: '203.0.113.7',
          city: 'Test City',
          country_code: 'JP',
          timezone: { id: 'Asia/Tokyo' },
          latitude: 34,
          longitude: 118,
        }),
      );
    };
  });
  await popup
    .locator('summary')
    .filter({ hasText: /Quick locate/ })
    .click();
  await popup.locator('details button').last().click();
  await popup.getByText('Provider time zone · Asia/Tokyo').waitFor();
  await popup.getByText('Asia/Tokyo · ja-JP').waitFor();
  assert.equal(await page.evaluate(() => navigator.language), 'en-US', 'preview must not apply');
  await popup.getByText('Apply to fixed location').click();
  await page.waitForFunction(
    () => navigator.language === 'ja-JP' && Intl.DateTimeFormat().resolvedOptions().timeZone === 'Asia/Tokyo',
  );
  await popup.getByText('34.00000, 118.00000', { exact: true }).first().waitFor();
  assert.deepEqual(await geo(), [34, 118]);

  // Save the lookup as a profile, then switch back and forth without contacting the provider again.
  await options.getByPlaceholder(/Card name/).fill('Test City');
  await options.getByText('Save as Card', { exact: true }).click();
  await popup.getByRole('button', { name: /Test City/ }).waitFor();
  for (const [name, expected] of [
    ['Office', [31.2, 121.4]],
    ['Test City', [34, 118]],
  ]) {
    const card = popup.getByRole('button', { name: new RegExp(name) });
    await card.click();
    await popup.getByRole('button', { name: new RegExp(name), pressed: true }).waitFor();
    assert.deepEqual(await geo(), expected);
    assert.deepEqual(await geo(), expected);
  }
  assert.equal(await worker.evaluate(() => globalThis.ipRequests), 1);
  await options.getByRole('combobox', { name: 'Website language', exact: true }).click();
  await options.getByRole('option', { name: 'Custom', exact: true }).click();
  await options.getByRole('combobox', { name: 'Website language · Custom' }).fill('en-GB');
  await options.getByRole('button', { name: 'Save regional settings' }).click();
  await page.waitForFunction(() => navigator.language === 'en-GB');
  assert.equal(await options.evaluate(() => navigator.language), 'en-US');
  // A failed refresh keeps the selected profile intact. A confirmed retry updates it in place.
  const dialogs = [];
  options.on('dialog', (dialog) => {
    dialogs.push(dialog.type());
    return dialog.accept();
  });
  const refresh = options.getByRole('button', { name: 'Refresh IP profile Test City' });
  await refresh.click();
  await options.waitForFunction(() => !document.querySelector('[aria-label="Refresh IP profile Test City"]').disabled);
  assert.deepEqual(dialogs, ['confirm', 'alert']);
  assert.deepEqual(await geo(), [34, 118]);
  await refresh.click();
  await options.getByText(/ipwho.is · New City/).waitFor();
  assert.deepEqual(await geo(), [36, 120]);
  await page.waitForFunction(
    () => navigator.language === 'en-GB' && Intl.DateTimeFormat().resolvedOptions().timeZone === 'Europe/Paris',
  );
  assert.equal(await worker.evaluate(() => globalThis.ipRequests), 3);
  await options.evaluate(() => scrollTo(0, 0));
  await options.screenshot({ path: shots + '/profile.png', fullPage: true });
  await options.setViewportSize({ width: 375, height: 800 });
  await options.screenshot({ path: shots + '/regional-small.png', fullPage: true });
  assert.equal(await options.evaluate(() => document.documentElement.scrollWidth), 375);
  await options.setViewportSize({ width: 1280, height: 720 });

  // Read the actual page and the isolated global test frame without a second IP request.
  await popup.getByText('Current Site', { exact: true }).click();
  await popup.locator('summary').filter({ hasText: 'Check time zones' }).click();
  await popup.locator('dd').first().filter({ hasText: 'Europe/Paris' }).waitFor();
  await options.getByText('Live Geolocation Self-Test').click();
  await options.getByRole('dialog').locator('dd').first().filter({ hasText: 'Europe/Paris' }).waitFor();
  assert.equal(await options.getByRole('dialog').locator('dd').count(), 3);
  await options.screenshot({ path: shots + '/zone-test.png', animations: 'disabled' });
  await options.keyboard.press('Escape');
  await popup.getByText('Global Default', { exact: true }).first().click();
  assert.equal(await worker.evaluate(() => globalThis.ipRequests), 3);
  // Session log records the delivered policy, and does not expose native coordinates.
  await options.getByRole('tab', { name: 'Requests & Cache' }).click();
  await options.getByText('Real coordinates withheld from log').waitFor();
  const log = await worker.evaluate(async () => (await chrome.storage.session.get('requestLog')).requestLog);
  assert.ok(log.every((row) => row.domain === 'example.test'));
  assert.equal(log.find((row) => row.mode === 'real').coords, undefined);
  assert.ok(log.some((row) => row.scope === 'site' && row.coords?.latitude === 31.2));
  await options.getByText('Clear log', { exact: true }).click();
  await options.getByText(/Requests will appear/).waitFor();
  await geo();
  await options.getByText('36.00000, 120.00000', { exact: true }).waitFor();

  // Switching noise levels populates independent caches. Clearing one preserves the other.
  for (const level of ['Low', 'Medium']) {
    await popup.getByRole('button', { name: new RegExp(level) }).click();
    await popup.getByText(new RegExp('Fuzzy Protection · ' + level)).waitFor();
    const first = await geo();
    assert.deepEqual(await geo(), first);
  }
  const cache = () => worker.evaluate(async () => (await chrome.storage.local.get('global')).global.cachedPos);
  const before = await cache();
  await options
    .getByText(/remaining .min:sec/)
    .nth(1)
    .waitFor();
  await options.screenshot({ path: shots + '/activity.png', fullPage: true });
  await options.getByRole('button', { name: 'Clear Low' }).click();
  await options.waitForFunction(async () => !(await chrome.storage.local.get('global')).global.cachedPos.low);
  assert.deepEqual((await cache()).medium, before.medium);
  // Move the creation time near expiry and let the UI clock tick without any new request.
  await worker.evaluate(async () => {
    const { global } = await chrome.storage.local.get('global');
    global.cachedPos.medium.epoch = Date.now() - global.levels.medium.cacheTime * 60000 + 1500;
    await chrome.storage.local.set({ global });
  });
  await options.getByText('Expired', { exact: true }).waitFor();
  await options.getByText('Clear all levels').click();
  await options.waitForFunction(
    async () => !Object.keys((await chrome.storage.local.get('global')).global.cachedPos).length,
  );
  assert.equal(await worker.evaluate(() => globalThis.ipRequests), 3);
  await options.getByRole('tab', { name: /Website Rules/ }).click();
  await options.getByRole('textbox').first().fill('*.example.org');
  await options.getByRole('combobox').click();
  await options.getByRole('option', { name: /Office/ }).click();
  await options.getByText('Add Rule').click();
  await options.getByRole('row').filter({ hasText: '*.example.org' }).waitFor();
  await options.screenshot({ path: shots + '/lg-rules.png' });
  await options.goto(url + 'faq.html');
  await options.getByText('Export Config JSON').waitFor();
  const download = options.waitForEvent('download');
  await options.getByText('Export Config JSON').click();
  const backup = await download;
  assert.equal(backup.suggestedFilename(), 'geoalign.json');
  const file = await backup.path();
  assert.equal(JSON.parse(readFileSync(file)).config.domainRules['*.example.org'].mode, 'fixed');
  const config = JSON.parse(readFileSync(file)).config;
  assert.equal(config.savedFixedPositions.at(-1).ipProfile.region, 'New City');
  assert.equal(config.savedFixedPositions.at(-1).ipProfile.timeZone, 'Europe/Paris');
  assert.equal(config.savedFixedPositions.at(-1).regional.locale, 'en-GB');
  assert.ok(!JSON.stringify(config).includes('203.0.113.'));
  assert.ok(!config.requestLog && !config.cachedPos);
  await options.getByText('Restore default options').click();
  await options.waitForFunction(
    async () => !(await chrome.storage.local.get('global')).global?.savedFixedPositions.length,
  );
  await options.locator('input[type=file]').setInputFiles(file);
  await options.waitForFunction(
    async () => (await chrome.storage.local.get('global')).global?.savedFixedPositions.length === 2,
  );
  await options.getByRole('combobox').click();
  await options.getByRole('option').last().click();
  await options.getByText('简体中文').first().waitFor();
  await options.getByRole('button', { name: 'GeoAlign 基于什么技术？' }).click();
  await options.getByText(/Milad Fani/).waitFor();
  assert.equal(await options.title(), 'GeoAlign 控制台');
  await options.setViewportSize({ width: 375, height: 800 });
  await options.getByRole('listbox').waitFor({ state: 'hidden' });
  await options.screenshot({ path: shots + '/lg-small.png', fullPage: true });
  assert.equal(await options.evaluate(() => document.documentElement.scrollWidth), 375);
  await options.getByRole('tab', { name: '请求与缓存' }).click();
  await options.getByText('模糊位置缓存').waitFor();
  await options.screenshot({ path: shots + '/activity-small.png', fullPage: true });
  assert.equal(await options.evaluate(() => document.documentElement.scrollWidth), 375);
  await options.getByRole('tab', { name: '定位主控台' }).click();
  await options
    .getByRole('button', { name: /固定位置/ })
    .first()
    .click();
  await options.getByRole('heading', { name: '时区与语言' }).waitFor();
  await options
    .getByRole('button', { name: /Test City/ })
    .first()
    .click();
  await options.getByRole('combobox', { name: '网页语言 · 手动指定' }).waitFor();
  assert.equal(await options.getByRole('combobox', { name: '网页语言 · 手动指定' }).inputValue(), 'en-GB');
  await options.screenshot({ path: shots + '/regional-zh.png', fullPage: true });
  assert.equal(await options.evaluate(() => document.documentElement.scrollWidth), 375);
  await options.goto(url + 'demo.html');
  await options.getByRole('dialog').waitFor();
  const internal = await context.newPage();
  await internal.goto('chrome://newtab/');
  const internalId = await worker.evaluate(
    async () => (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0].id,
  );
  await popup.goto(url + 'popup.html?tabId=' + internalId);
  await popup
    .getByText(/浏览器内部/)
    .first()
    .waitFor();
  await popup.goto(url + 'popup.html');
  await popup
    .getByText(/全局默认/)
    .first()
    .waitFor();
  assert.deepEqual(external.filter((url) => /openstreetmap|photon|mapbox/i.test(url)), []);
  assert.deepEqual(errors, []);
  console.log('Chromium extension smoke ok');
} finally {
  await context.close();
}
