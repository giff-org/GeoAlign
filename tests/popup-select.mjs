import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { on } from 'node:events';
import { chromium } from 'playwright';

const { version } = JSON.parse(readFileSync('manifest.json'));
const dir = path.resolve('releases/geoalign-' + version);
const context = await chromium.launchPersistentContext('', {
  channel: 'chromium',
  headless: true,
  viewport: null,
  // Headless Chromium hides scrollbars by default, masking the popup resize.
  ignoreDefaultArgs: ['--hide-scrollbars'],
  args: ['--load-extension=' + dir, '--disable-extensions-except=' + dir],
});

try {
  const worker = context.serviceWorkers()[0] || (await context.waitForEvent('serviceworker', { timeout: 8000 }));
  const tab = await context.newPage();
  await tab.route('https://example.test/', (r) => r.fulfill({ contentType: 'text/html', body: '<title>Test</title>' }));
  await tab.goto('https://example.test/');
  await tab.bringToFront();
  const cdp = await context.newCDPSession(tab);
  const base = worker.url().split('/js/')[0];
  await worker.evaluate(async () => {
    const { global } = await chrome.storage.local.get('global');
    const card = {
      id: 'la',
      name: '洛杉矶',
      latitude: 34.05223,
      longitude: -118.24368,
      regional: { timeZone: 'America/Los_Angeles', locale: 'en-US' },
    };
    await chrome.storage.local.set({
      global: {
        ...global,
        language: 'zh_CN',
        defaultLevel: 'fixed',
        fixedPos: card,
        activeBookmarkId: card.id,
        savedFixedPositions: [card],
      },
    });
  });
  await tab.bringToFront();
  await worker.evaluate(async () => {
    const [tab] = await chrome.tabs.query({ url: 'https://example.test/*' });
    await chrome.action.setPopup({ popup: 'popup.html?tabId=' + tab.id });
    await chrome.action.openPopup();
  });

  // The toolbar popup has its own auto-sizing viewport, unlike a popup.html tab.
  const { targetInfos } = await cdp.send('Target.getTargets');
  const target = targetInfos.find((t) => t.url.startsWith(base + '/popup.html'));
  assert.ok(target, 'toolbar popup did not open');
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId: target.targetId, flatten: false });
  let id = 0;
  async function send(method, params) {
    const message = JSON.stringify({ id: ++id, method, params });
    const replies = on(cdp, 'Target.receivedMessageFromTarget', { signal: AbortSignal.timeout(5000) });
    await cdp.send('Target.sendMessageToTarget', { sessionId, message });
    for await (const [event] of replies) {
      if (event.sessionId !== sessionId) continue;
      const response = JSON.parse(event.message);
      if (response.id !== id) continue;
      assert.ifError(response.error);
      return response.result;
    }
  }
  async function evaluate(expression) {
    const { result, exceptionDetails } = await send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    assert.ok(!exceptionDetails, exceptionDetails?.exception?.description);
    return result.value;
  }
  const settle = () =>
    evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true))))');
  await evaluate(`new Promise(resolve=>{
    function expand(){
      const summary=document.querySelector('main > details summary');
      if(!summary)return requestAnimationFrame(expand);
      summary.click();
      resolve(true);
    }
    expand();
  })`);
  await settle();
  await evaluate('document.querySelector("[role=combobox]").scrollIntoView({block:"end"})');
  await settle();
  const geometry = () =>
    evaluate(
      '[innerWidth,innerHeight,scrollY,document.querySelector("[role=combobox]").getBoundingClientRect().width]',
    );
  const start = await geometry();
  assert.ok(start[2] > 0, 'expected a vertically scrolled popup');
  async function click(selector) {
    const pos = await evaluate(
      `(()=>{const r=document.querySelector('${selector}').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`,
    );
    for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased'])
      await send('Input.dispatchMouseEvent', { ...pos, button: 'left', clickCount: 1, type });
    await settle();
    await evaluate('Promise.all(document.getAnimations().map(a=>a.finished.catch(()=>{}))).then(()=>true)');
  }
  for (const [index, label] of [
    [2, 'GeoJS'],
    [3, 'IPinfo'],
    [1, 'ipwho.is'],
  ]) {
    await click('[role=combobox]');
    assert.equal(await evaluate('document.querySelectorAll("[role=option]").length'), 3, 'menu closed on open');
    assert.deepEqual(await geometry(), start);
    await click('[role=option]:nth-of-type(' + index + ')');
    assert.equal(await evaluate('document.querySelector("[role=combobox]").innerText.trim()'), label);
    assert.deepEqual(await geometry(), start);
  }
  await click('[role=combobox]');
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await settle();
  assert.equal(await evaluate('document.querySelector("[role=combobox]").ariaExpanded'), 'false');
  assert.equal(
    await worker.evaluate(async () => !!(await chrome.storage.local.get('global')).global.lastIpLookup),
    false,
  );
  console.log('Toolbar popup provider selection passed', start);
} finally {
  await context.close();
}
