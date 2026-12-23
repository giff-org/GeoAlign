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
  const host = '127.0.0.1:' + server.address().port;
  const url = 'http://' + host + '/';
  const worker = context.serviceWorkers()[0] || (await context.waitForEvent('serviceworker'));
  const options = await context.newPage();
  await options.goto(worker.url().split('/js/')[0] + '/options.html');
  const send = (method, ...args) =>
    options.evaluate(([method, args]) => chrome.runtime.sendMessage({ method, args }), [method, args]);
  const page = await context.newPage();
  context.setDefaultTimeout(5000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(url);
  const original = await page.locator('body').innerText();
  async function check(language, zone, header) {
    await page.reload();
    assert.equal(await page.locator('body').innerText(), header);
    await page.waitForFunction(
      ([locale, tz]) => navigator.language === locale && Intl.DateTimeFormat().resolvedOptions().timeZone === tz,
      [language, zone],
    );
    assert.equal(await page.evaluate(() => navigator.languages[0]), language);
    if (await page.evaluate(() => !!globalThis.Temporal)) {
      assert.equal(await page.evaluate(() => Temporal.Now.timeZoneId()), zone);
      assert.equal(await page.evaluate(() => Temporal.Now.zonedDateTimeISO().timeZoneId), zone);
      assert.equal(await page.evaluate(() => Temporal.Now.zonedDateTimeISO('UTC').timeZoneId), 'UTC');
    }
    assert.equal(await page.evaluate(() => Intl.NumberFormat().resolvedOptions().locale), language);
    assert.equal(await page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().locale), language);
    assert.equal(await page.evaluate(() => fetch('/check').then((r) => r.text())), '<body>' + header + '</body>');
  }
  const point = {
    latitude: 40,
    longitude: -74,
    ipProfile: {
      provider: 'ipwho',
      region: 'New York',
      countryCode: 'US',
      timeZone: 'America/New_York',
      fetchedAt: new Date().toISOString(),
    },
  };
  const { bookmark } = await send('upsertFixedPositionBookmark', null, 'NY', point);
  assert.equal((await send('setGlobalProfile', { mode: 'fixed', bookmarkId: bookmark.id })).ok, true);
  await check('en-US', 'America/New_York', 'en-US');
  const values = await page.evaluate(() => {
    const winter = new Date('2026-01-01T02:00:00Z');
    const summer = new Date('2026-07-01T02:00:00Z');
    const local = new Date(2026, 0, 1, 9, 30);
    const result = [
      winter.getTimezoneOffset(),
      summer.getTimezoneOffset(),
      winter.getFullYear(),
      winter.getDate(),
      winter.getHours(),
      local.toISOString(),
      new Date('2026-01-01T09:30').toISOString(),
      new Date('2026-01-01').toISOString(),
      new Date(2026, 2, 8, 2, 30).getHours(),
      new Date(2026, 10, 1, 1, 30).toISOString(),
      winter.toLocaleDateString('en-GB'),
      winter.toLocaleDateString('en-GB', { timeZone: 'UTC' }),
      String(winter).includes('GMT-0500'),
      Intl.DateTimeFormat('fr-FR', { timeZone: 'Asia/Tokyo' }).resolvedOptions().timeZone,
    ];
    local.setHours(12);
    return [...result, local.toISOString()];
  });
  assert.deepEqual(values, [
    300,
    240,
    2025,
    31,
    21,
    '2026-01-01T14:30:00.000Z',
    '2026-01-01T14:30:00.000Z',
    '2026-01-01T00:00:00.000Z',
    3,
    '2026-11-01T05:30:00.000Z',
    '31/12/2025',
    '01/01/2026',
    true,
    'Asia/Tokyo',
    '2026-01-01T17:30:00.000Z',
  ]);
  assert.equal((await send('setRegional', bookmark.id, { locale: 'ja-JP', timeZone: 'Asia/Tokyo' })).ok, true);
  await page.waitForFunction(() => navigator.language === 'ja-JP');
  await check('ja-JP', 'Asia/Tokyo', 'ja-JP');
  assert.equal(await page.evaluate(() => new Date(0).getTimezoneOffset()), -540);
  await send('setDomainRule', host, { mode: 'real' });
  await check('en-US', 'UTC', original);
  await send('setDomainRule', host, {
    mode: 'fixed',
    fixedPos: { latitude: 1, longitude: 2, regional: { locale: 'fr-FR', timeZone: 'Asia/Kathmandu' } },
  });
  await check('fr-FR', 'Asia/Katmandu', 'fr-FR');
  assert.equal(await page.evaluate(() => new Date('2026-01-01').getTimezoneOffset()), -345);
  await send('setPaused', true);
  await page.waitForFunction(() => navigator.language === 'en-US');
  await check('en-US', 'UTC', original);
  await send('setPaused', false);
  await send('removeDomainRule', host);
  await check('ja-JP', 'Asia/Tokyo', 'ja-JP');
  await send('setRegional', bookmark.id, { timeZone: null, locale: null });
  await check('en-US', 'UTC', original);
  await send('setRegional', bookmark.id, {});
  await check('en-US', 'America/New_York', 'en-US');
  // Older cards have no region data. Do not guess a locale or use the last lookup.
  const legacy = await send('exportConfig');
  for (const position of [legacy.config.fixedPos, ...legacy.config.savedFixedPositions]) {
    delete position.regional;
    delete position.ipProfile.timeZone;
    delete position.ipProfile.locale;
    delete position.ipProfile.countryCode;
  }
  // A v1 rule may reference a card or retain an independent coordinate snapshot.
  legacy.config.domainRules = {
    'legacy.example': { mode: 'fixed', bookmarkId: bookmark.id, fixedPos: legacy.config.fixedPos },
    'snapshot.example': { mode: 'fixed', fixedPos: { latitude: 1, longitude: 2 } },
  };
  assert.equal((await send('importConfig', legacy)).ok, true);
  const restored = await send('exportConfig');
  assert.equal(restored.schema, 'location-guard-v3-config');
  assert.equal(restored.version, 1);
  assert.deepEqual(restored.config, legacy.config);
  await check('en-US', 'UTC', original);
  await send('setRegional', bookmark.id, { timeZone: 'Asia/Shanghai', locale: 'zh-CN' });
  await check('zh-CN', 'Asia/Shanghai', 'zh-CN');
  await send('restoreDefaults');
  await check('en-US', 'UTC', original);
  assert.deepEqual(errors, []);
  console.log('Regional settings, Date, Intl and HTTP header checks passed');
} finally {
  await context.close();
  server.close();
}
