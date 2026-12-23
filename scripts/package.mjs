import { cpSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { zipSync } from 'fflate';

const manifest = JSON.parse(readFileSync('manifest.json'));
const safari = process.argv.includes('--safari');
const target = 'releases/geoalign-' + manifest.version + (safari ? '-safari' : '');
// Rebuild from an allowlist so the previous release cannot leave stale scripts.
rmSync(target, { recursive: true, force: true });
mkdirSync(target, { recursive: true });
for (const path of [
  'manifest.json',
  'LICENSE',
  '_locales',
  'images',
  'js',
  'ui',
  'options.html',
  'popup.html',
  'demo.html',
  'faq.html',
]) {
  cpSync(path, target + '/' + path, { recursive: true, filter: (file) => !file.endsWith('.DS_Store') });
}
if (safari) {
  // Safari 18.4+ supports the two execution worlds and related frames. Keep
  // both declarations even when the Xcode packager warns about these keys.
  delete manifest.options_ui.open_in_tab;
  writeFileSync(target + '/manifest.json', JSON.stringify(manifest, null, 2) + '\n');
}
const files = {};
for (const entry of readdirSync(target, { recursive: true, withFileTypes: true })) {
  if (entry.isFile()) {
    const path = entry.parentPath + '/' + entry.name;
    files[path.slice(target.length + 1).replaceAll('\\', '/')] = readFileSync(path);
  }
}
writeFileSync(target + '.zip', zipSync(files));
console.log(target + '.zip');
