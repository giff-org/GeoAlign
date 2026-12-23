import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

if (process.platform !== 'darwin') throw new Error('Building the Safari host requires macOS and Xcode.');
const { version } = JSON.parse(readFileSync('manifest.json'));
const source = path.resolve('releases/geoalign-' + version + '-safari');
const output = path.resolve('releases/GeoAlign-' + version + '-macOS');
const identity = process.env.GEOALIGN_SIGN_IDENTITY || '-';
const team = process.env.GEOALIGN_TEAM || '';
const work = mkdtempSync(path.join(tmpdir(), 'geoalign-build-'));
const run = (tool, ...args) => execFileSync(tool, args, { stdio: 'inherit' });

try {
  // Generate the macOS-only host from local resources, never modifying the Chrome package.
  run(
    'xcrun',
    'safari-web-extension-packager',
    source,
    '--macos-only',
    '--swift',
    '--copy-resources',
    '--app-name',
    'GeoAlign',
    '--bundle-identifier',
    'org.giff.GeoAlign',
    '--project-location',
    work,
    '--no-open',
    '--no-prompt',
  );
  const project = path.join(work, 'GeoAlign');
  copyFileSync('safari/Script.js', path.join(project, 'GeoAlign/Resources/Script.js'));

  // Local development signing only. No developer portal access or provisioning changes.
  const build = path.join(work, 'Build');
  run(
    'xcodebuild',
    '-quiet',
    '-project',
    path.join(project, 'GeoAlign.xcodeproj'),
    '-scheme',
    'GeoAlign',
    '-configuration',
    'Release',
    '-destination',
    'generic/platform=macOS',
    '-derivedDataPath',
    build,
    'CONFIGURATION_BUILD_DIR=' + output,
    'CODE_SIGN_STYLE=Manual',
    'CODE_SIGN_IDENTITY=' + identity,
    'DEVELOPMENT_TEAM=' + team,
    'MACOSX_DEPLOYMENT_TARGET=15.4',
    'MARKETING_VERSION=' + version,
    'build',
  );
  // Xcode registers the signed app in its final location so Safari can discover it.
  const app = path.join(output, 'GeoAlign.app');
  run('codesign', '--verify', '--deep', '--strict', app);
  run('ditto', '-c', '-k', '--keepParent', app, output + '.zip');
  console.log(app, output + '.zip');
} finally {
  rmSync(work, { recursive: true, force: true });
}
