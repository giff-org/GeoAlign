import { execFile, execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const { version } = JSON.parse(readFileSync('manifest.json'));
const app = path.resolve('releases/GeoAlign-' + version + '-macOS/GeoAlign.app');
const bundle = path.join(app, 'Contents/PlugIns/GeoAlign Extension.appex');
execFileSync('codesign', ['--verify', '--deep', '--strict', app]);

// Use WebKit's real extension loader and a loopback origin, without touching Safari profiles.
const work = mkdtempSync(path.join(tmpdir(), 'geoalign-webkit-'));
const server = createServer((req, res) => {
  res.setHeader('Content-Type', 'text/html');
  res.end('<body>' + req.headers['accept-language'] + '</body>');
});
try {
  const probe = path.join(work, 'probe');
  execFileSync('xcrun', ['swiftc', '-parse-as-library', 'tests/Safari.swift', '-o', probe], { stdio: 'inherit' });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { stdout } = await promisify(execFile)(probe, [bundle, String(server.address().port)], { timeout: 45000 });
  console.log(stdout.trim());
} finally {
  server.close();
  rmSync(work, { recursive: true, force: true });
}
