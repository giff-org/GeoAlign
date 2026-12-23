const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const manifest = JSON.parse(fs.readFileSync('manifest.json', 'utf8'));
const contentFiles = fs
  .readdirSync('js/content')
  .filter((name) => name.endsWith('.js'))
  .sort();

assert.equal(manifest.content_scripts.length, 2, 'the manifest must keep its two content-script entries');
assert.deepEqual(contentFiles, ['content.js', 'main-world.js', 'regional.js']);

for (const file of ['js/content/content.js', 'js/content/main-world.js']) {
  const source = fs.readFileSync(file, 'utf8').trimStart();
  assert.match(source, /^\(function \(\) \{/, `${file} must keep its private IIFE scope`);
}

const firstPartyFiles = [
  'js/common.js',
  'js/background.js',
  'js/background/main.js',
  'js/background/language.js',
  'js/content/regional.js',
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
for (const [file, bytes] of Object.entries(archive)) {
  assert.doesNotMatch(file + "\n" + Buffer.from(bytes).toString(), /leaflet|openstreetmap|photon|mapbox/i, file);
}
// The store and installation icon must match, including in the final ZIP.
const storeIcon = fs.readFileSync('store/assets/geoalign-icon-128.png');
assert.ok(storeIcon.equals(archive[manifest.icons['128']]), 'store and package icons differ');
for (const size of [16, 19, 32, 38, 128]) {
  const active = manifest.action.default_icon[size];
  const disabled = 'images/pin_disabled_' + size + '.png';
  for (const name of [active, disabled]) {
    const png = Buffer.from(archive[name]);
    assert.equal(png.readUInt32BE(16), size, name);
    assert.equal(png.readUInt32BE(20), size, name);
  }
  assert.ok(!Buffer.from(archive[active]).equals(archive[disabled]), 'toolbar states must differ');
}
for (const file of [
  'manifest.json',
  ...firstPartyFiles,
  'js/i18n.js',
  'js/ip-lookup.js',
  'js/regional-test.html',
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
