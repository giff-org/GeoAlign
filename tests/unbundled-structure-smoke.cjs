const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const manifest = JSON.parse(fs.readFileSync('manifest.json', 'utf8'));
const contentFiles = fs
  .readdirSync('js/content')
  .filter((name) => name.endsWith('.js'))
  .sort();

assert.equal(manifest.content_scripts.length, 2, 'the manifest must keep its two content-script entries');
assert.deepEqual(contentFiles, ['content.js', 'main-world.js']);

for (const file of ['js/content/content.js', 'js/content/main-world.js']) {
  const source = fs.readFileSync(file, 'utf8').trimStart();
  assert.match(source, /^\(function \(\) \{/, `${file} must keep its private IIFE scope`);
}

const firstPartyFiles = [
  'js/common.js',
  'js/background.js',
  'js/background/main.js',
  'js/content/content.js',
  'js/content/main-world.js',
  'js/self-test.js',
];

for (const file of firstPartyFiles) {
  const source = fs.readFileSync(file, 'utf8');
  assert.doesNotMatch(source, /function r\(e,n,t\)|\[function\(require,module,exports\)|module\.exports/);
}

for (const htmlFile of ['demo.html', 'faq.html', 'options.html', 'popup.html']) {
  const html = fs.readFileSync(htmlFile, 'utf8');
  assert.doesNotMatch(html, /common-gui\.js/);

  for (const match of html.matchAll(/<script[^>]*src="([^"]+)"/g)) {
    assert.equal(fs.existsSync(path.normalize(match[1])), true, `${htmlFile} references missing ${match[1]}`);
  }
}

const { unzipSync } = require('fflate');
const archive = unzipSync(fs.readFileSync('releases/geoalign-' + manifest.version + '.zip'));
for (const file of [
  'manifest.json',
  ...firstPartyFiles,
  'js/i18n.js',
  'js/ip-lookup.js',
  'popup.html',
  'options.html',
  'ui/style.css',
  'ui/popup.js',
  'ui/options.js',
]) {
  assert.deepEqual(Buffer.from(archive[file]), fs.readFileSync(file), file);
}
assert.ok(Object.keys(archive).some((file) => file.startsWith('ui/chunks/')));
assert.ok(!Object.keys(archive).some((file) => /jquery|introjs|sglide|js\/gui|node_modules/.test(file)));
for (const [page, anchor] of [
  ['demo', 'self-test'],
  ['faq', 'guide'],
]) {
  assert.ok(fs.readFileSync(page + '.html', 'utf8').includes('options.html#' + anchor));
}
console.log('native scripts and packaged UI smoke ok');
