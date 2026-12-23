import { strict as assert } from 'node:assert';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const dir = path.resolve('releases/geoalign-' + JSON.parse(readFileSync('manifest.json')).version);
const sample = `const cached = new Intl.DateTimeFormat();
const read = () => [cached.resolvedOptions().timeZone, new Intl.DateTimeFormat().resolvedOptions().timeZone,
  new Date('2026-12-23T12:00:00Z').getTimezoneOffset(), navigator.language];`;
const server = createServer((req, res) => {
  if (req.url.startsWith('/worker.js')) {
    res.setHeader('Content-Type', 'text/javascript');
    return res.end(sample + (req.url.includes('echo') ? 'onmessage=()=>postMessage(read())' : 'postMessage(read())'));
  }
  if (req.url === '/restricted') res.setHeader('Content-Security-Policy', "worker-src 'self'");
  res.setHeader('Content-Type', 'text/html');
  res.setHeader('Server-Timing', 'origin;dur=4');
  res.end('<script>' + sample + 'window.first=read();</script><body>probe</body>');
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const host = '127.0.0.1:' + server.address().port;
const url = 'http://' + host + '/';
const context = await chromium.launchPersistentContext('', {
  channel: 'chromium',
  headless: true,
  timezoneId: 'America/Los_Angeles',
  locale: 'en-US',
  args: ['--disable-extensions-except=' + dir, '--load-extension=' + dir],
});
try {
  context.setDefaultTimeout(6000);
  const sw = context.serviceWorkers()[0] || (await context.waitForEvent('serviceworker'));
  const popup = await context.newPage();
  await popup.goto(sw.url().split('/js/')[0] + '/popup.html');
  const send = (method, ...args) =>
    popup.evaluate(([method, args]) => chrome.runtime.sendMessage({ method, args }), [method, args]);
  const target = ['America/Chicago', 'America/Chicago', 360, 'fr-CA'];
  const native = ['America/Los_Angeles', 'America/Los_Angeles', 480, 'en-US'];
  const fixedPos = { latitude: 41.88, longitude: -87.63, regional: { timeZone: target[0], locale: target[3] } };
  assert.equal((await send('setGlobalProfile', { mode: 'fixed', fixedPos })).ok, true);
  const page = await context.newPage();
  const observed = {};
  await page.goto(url);
  observed.initial = await page.evaluate(() => window.first);
  await page.waitForFunction(() => navigator.language === 'fr-CA');
  observed.cached = await page.evaluate(() => read());
  const frame = async (src, html) => {
    return page.evaluate(
      ([src, html]) =>
        new Promise((resolve) => {
          const f = document.createElement('iframe');
          if (html) f.srcdoc = html;
          else f.src = src;
          f.onload = () => resolve(f.contentWindow.first);
          document.body.append(f);
        }),
      [src, html],
    );
  };
  observed.iframe = await frame('/frame');
  observed.srcdoc = await frame(null, '<script>' + sample + 'window.first=read()</script>');
  const worker = (type, echo = false) =>
    page.evaluate(
      ([type, echo]) =>
        new Promise((resolve, reject) => {
          const w = new Worker(echo ? '/worker.js?echo' : '/worker.js', { type });
          if (echo) w.postMessage('go');
          w.onmessage = (e) => {
            w.terminate();
            resolve(e.data);
          };
          w.onerror = (e) => reject(new Error(e.message));
          setTimeout(() => reject(new Error('worker timeout')), 3000);
        }),
      [type, echo],
    );
  observed.classic = await worker('classic');
  observed.module = await worker('module');
  observed.moduleMessage = await worker('module', true);
  observed.blob = await page.evaluate(
    (source) =>
      new Promise((resolve, reject) => {
        const url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
        const w = new Worker(url);
        URL.revokeObjectURL(url);
        w.onmessage = (e) => {
          w.terminate();
          resolve(e.data);
        };
        w.onerror = (e) => reject(new Error(e.message));
      }),
    sample + 'postMessage(read())',
  );
  console.log(observed);
  for (const [name, values] of Object.entries(observed)) assert.deepEqual(values, target, name);
  assert.ok(
    await page.evaluate(() =>
      performance.getEntriesByType('navigation')[0].serverTiming.some((t) => t.name === 'origin'),
    ),
  );
  for (let i = 0; i < 10; i++) {
    await page.goto(url + '?n=' + i);
    assert.deepEqual(await page.evaluate(() => window.first), target);
  }
  await page.evaluate(() => {
    window.bound = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', hourCycle: 'h23' }).format;
    window.explicit = new Intl.DateTimeFormat('fr-FR', { timeZone: 'UTC' });
  });
  const other = 'localhost:' + server.address().port;
  await send('setDomainRule', other, {
    mode: 'fixed',
    fixedPos: { ...fixedPos, regional: { timeZone: 'Asia/Tokyo', locale: 'ja-JP' } },
  });
  const childUrl = 'http://' + other + '/cross';
  await page.evaluate((src) => {
    const f = document.createElement('iframe');
    f.src = src;
    document.body.append(f);
  }, childUrl);
  const child =
    page.frame({ url: childUrl }) || (await page.waitForEvent('framenavigated', (f) => f.url() === childUrl));
  await child.waitForLoadState();
  assert.deepEqual(await child.evaluate(() => window.first), ['Asia/Tokyo', 'Asia/Tokyo', -540, 'ja-JP']);
  assert.deepEqual(await page.evaluate(() => read()), target);
  await send('setDomainRule', host, { mode: 'real' });
  await page.waitForFunction(() => navigator.language === 'en-US');
  assert.deepEqual(await page.evaluate(() => read()), native, 'cached formatter after switching to native');
  assert.equal(await page.evaluate(() => window.bound(Date.parse('2026-12-23T12:00:00Z'))), '04');
  assert.equal(await page.evaluate(() => window.explicit.resolvedOptions().timeZone), 'UTC');
  await page.reload();
  assert.deepEqual(await page.evaluate(() => window.first), native);
  await send('setDomainRule', host, { mode: 'fixed', fixedPos: { ...fixedPos, regional: { timeZone: 'Asia/Tokyo' } } });
  await page.reload();
  assert.deepEqual(await page.evaluate(() => window.first), ['Asia/Tokyo', 'Asia/Tokyo', -540, 'en-US']);
  await page.goto(url + 'restricted');
  assert.equal(await page.evaluate(() => window.first[0]), 'Asia/Tokyo');
  assert.equal((await worker('classic'))[0], native[0], 'CSP must retain the native URL worker');
  await send('setPaused', true);
  await page.reload();
  assert.deepEqual(await page.evaluate(() => window.first), native);
  console.log('Document start and worker checks passed');
} finally {
  await context.close();
  server.close();
}
