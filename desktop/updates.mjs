// Updates from the GitHub releases this repository publishes. The app replaces its own bundle or AppImage, because
// Squirrel.Mac (electron-updater) refuses unsigned apps and releases are unsigned until the Developer ID secrets exist.
// The SHA-256 digest GitHub keeps for each release asset proves the download is the file the release published, and on
// macOS a signed app also requires the update to be signed by the same developer.
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createWriteStream, renameSync, rmSync } from 'node:fs';
import { chmod, rm } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';

export const feed = 'https://api.github.com/repos/nk-o/oner/releases/latest';

const parts = version => version.replace(/^v/, '').split('.').map(Number);
export function newer(version, than) {
  const [a, b] = [parts(version), parts(than)];
  if (a.length !== 3 || a.some(Number.isNaN)) return false;
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i];
  return false;
}

// electron-builder's names: Oner-0.5.0-arm64-mac.zip and Oner-0.5.0-mac.zip, Oner-0.5.0.AppImage and Oner-0.5.0-arm64.AppImage.
export function assetName(version, platform, arch) {
  const suffix = arch === 'x64' ? '' : '-' + arch;
  if (platform === 'darwin') return `Oner-${version}${suffix}-mac.zip`;
  if (platform === 'linux') return `Oner-${version}${suffix}.AppImage`;
}

/** The latest release when it is newer than `current`, with the asset for this computer when there is one. */
export async function findUpdate({ current, platform, arch, fetch = globalThis.fetch, url = feed }) {
  const response = await fetch(url, { headers: { Accept: 'application/vnd.github+json' } });
  if (!response.ok) throw new Error(`GitHub answered ${response.status}`);
  const release = await response.json();
  const version = String(release.tag_name ?? '').replace(/^v/, '');
  if (release.draft || release.prerelease || !newer(version, current)) return null;
  const asset = release.assets?.find(asset => asset.name === assetName(version, platform, arch));
  const sha256 = /^sha256:([0-9a-f]{64})$/.exec(asset?.digest ?? '')?.[1];
  return { version, notes: release.body ?? '', page: release.html_url,
    asset: asset && sha256 ? { name: asset.name, url: asset.browser_download_url, size: asset.size, sha256 } : null };
}

/** Saves the asset to `file` and removes it again unless its SHA-256 matches the release. */
export async function download({ asset, file, fetch = globalThis.fetch, progress = () => {} }) {
  const response = await fetch(asset.url);
  if (!response.ok || !response.body) throw new Error(`The download failed with ${response.status}`);
  const hash = createHash('sha256');
  let received = 0;
  const count = new Transform({ transform(chunk, _, done) {
    hash.update(chunk);
    received += chunk.length;
    progress(asset.size ? received / asset.size : 0);
    done(null, chunk);
  } });
  try {
    await pipeline(Readable.fromWeb(response.body), count, createWriteStream(file));
    if (hash.digest('hex') !== asset.sha256) throw new Error('The download does not match the release, so Oner did not install it.');
  } catch (error) {
    await rm(file, { force: true });
    throw error;
  }
  return file;
}

const run = promisify(execFile);
const staging = target => join(dirname(target), `.${basename(target)}.update`);

/** Readies a downloaded update next to `target`, so installing it later is a rename. Returns what to install. */
export async function prepare(platform, file, target) {
  if (platform === 'linux') {
    await chmod(file, 0o755);
    return file;
  }
  const dir = staging(target);
  await rm(dir, { recursive: true, force: true });
  // ditto keeps the bundle's symlinks, permissions and code signature, which a plain unzip can break.
  await run('ditto', ['-x', '-k', file, dir]);
  await rm(file, { force: true });
  const next = join(dir, 'Oner.app');
  try {
    await checkSigner(target, next);
  } catch (error) {
    await rm(dir, { recursive: true, force: true });
    throw error;
  }
  return next;
}

// codesign writes its details to stderr and the requirement to stdout.
const codesign = args => run('codesign', args).then(({ stdout, stderr }) => stdout + stderr);

/** Refuses an update that the developer who signed the running app did not sign, the check Squirrel.Mac makes.
 * An unsigned or ad-hoc signed app has no developer to match, so its updates rest on the release digest alone. */
export async function checkSigner(current, next) {
  const details = await codesign(['-d', '--verbose=2', current]).catch(() => '');
  if (!/^Authority=/m.test(details)) return;
  const requirement = /^designated => (.+)$/m.exec(await codesign(['-d', '-r-', current]))?.[1];
  if (!requirement) throw new Error('Oner could not read its own signature.');
  try {
    await codesign(['--verify', '--deep', '--strict', '-R', '=' + requirement, next]);
  } catch {
    throw new Error('The download is not signed by the developer of Oner, so Oner did not install it.');
  }
}

/** Puts the prepared update in place of the running app. The running process keeps its files until it exits.
 * Synchronous, because quitting cannot wait for a promise. */
export function install(platform, prepared, target) {
  if (platform === 'linux') return renameSync(prepared, target);
  const dir = staging(target);
  renameSync(target, join(dir, 'previous.app'));
  try {
    renameSync(prepared, target);
  } catch (error) {
    renameSync(join(dir, 'previous.app'), target);
    throw error;
  }
  // The new version is in place; a leftover old bundle only costs disk space.
  try { rmSync(dir, { recursive: true, force: true }); } catch {}
}
