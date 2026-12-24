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
