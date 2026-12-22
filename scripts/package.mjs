import { cpSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { zipSync } from 'fflate';

const { version } = JSON.parse(readFileSync('manifest.json'));
const target = 'releases/geoalign-' + version;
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
const files = {};
for (const entry of readdirSync(target, { recursive: true, withFileTypes: true })) {
  if (entry.isFile()) {
    const path = entry.parentPath + '/' + entry.name;
    files[path.slice(target.length + 1).replaceAll('\\', '/')] = readFileSync(path);
  }
}
writeFileSync(target + '.zip', zipSync(files));
console.log(target + '.zip');
