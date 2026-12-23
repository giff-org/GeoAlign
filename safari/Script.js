// The Xcode host calls show() after reading the extension's state from Safari.
function show(enabled) {
  const zh = navigator.language.startsWith('zh');
  const title = document.querySelector('.state-unknown');
  title.textContent = zh
    ? '请打开 Safari 浏览器设置，在「扩展」中启用 GeoAlign，并允许访问要使用的网站。'
    : 'Enable GeoAlign in Safari Settings → Extensions and allow access to the websites you want to use.';
  document.querySelector('.state-off').textContent = title.textContent;
  document.querySelector('.state-on').textContent = zh
    ? 'GeoAlign 已启用。请在 Safari 工具栏中选择地点，并检查网站访问权限。'
    : 'GeoAlign is enabled. Pick a location in the Safari toolbar and check website access.';
  document.querySelector('.open-preferences').textContent = zh ? '打开 Safari 扩展设置' : 'Open Safari Extensions Settings';
  document.body.classList.toggle('state-on', enabled === true);
  document.body.classList.toggle('state-off', enabled === false);
}

show();
document.querySelector('.open-preferences').addEventListener('click', () => {
  webkit.messageHandlers.controller.postMessage('open-preferences');
});
