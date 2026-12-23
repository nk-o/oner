// Updates from the GitHub releases this repository publishes. The app replaces its own bundle or AppImage, because
// Squirrel.Mac (electron-updater) refuses apps without an Apple Developer ID, which the releases do not have.
// Each update must be signed with the project's own key: the release workflow signs it with `ssh-keygen -Y sign`
// and UPDATE_SIGNING_KEY, and the app checks the signature against `publicKey`. The signature's namespace holds the
// file's name, and so its version and computer: GitHub alone says which version a release is, and without the name
// someone who controls the releases could offer an old signed build, with its known holes, as a new one.
// The SHA-256 digest GitHub keeps for each asset is checked too, and an app signed with a Developer ID also requires
// the same developer's signature.
import { execFile } from 'node:child_process';
import { createHash, createPublicKey, verify } from 'node:crypto';
import { createWriteStream, renameSync, rmSync } from 'node:fs';
import { chmod, rm } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';

const feed = 'https://api.github.com/repos/nk-o/oner/releases/latest';
// The public half of UPDATE_SIGNING_KEY. Replacing it makes every installed copy refuse updates signed with the old key.
const publicKey = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIHG3KVWAAg99Bn0RxsIqevUHY9QyJ4IxndJX04TIVFlq oner-updates';

// SSH wire strings: a 4-byte length, then the bytes.
function sshString(data) {
  const bytes = Buffer.from(data);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(bytes.length);
  return Buffer.concat([length, bytes]);
}
function reader(blob) {
  let at = 0;
  const take = n => {
    if (at + n > blob.length) throw new Error('truncated');
    return blob.subarray(at, (at += n));
  };
  return { take, string: () => take(take(4).readUInt32BE(0)), done: () => at === blob.length };
}
const keyBlob = line => {
  const [type, base64] = String(line).trim().split(/\s+/);
  if (type !== 'ssh-ed25519' || !base64) throw new Error('Not an ssh-ed25519 public key.');
  return Buffer.from(base64, 'base64');
};

/** Whether `signature`, the armored SSHSIG that `ssh-keygen -Y sign -n <namespace>` writes, signs a file whose
 * SHA-512 is `sha512` with the key in the `ssh-ed25519 ...` line `key`. */
export function signed(signature, sha512, namespace, key = publicKey) {
  try {
    const body = /-----BEGIN SSH SIGNATURE-----([\s\S]+?)-----END SSH SIGNATURE-----/.exec(signature)?.[1];
    const blob = reader(Buffer.from(body ?? '', 'base64'));
    if (blob.take(6).toString() !== 'SSHSIG' || blob.take(4).readUInt32BE(0) !== 1) return false;
    const signer = blob.string();
    const [space, reserved, algorithm, sig] = [blob.string(), blob.string(), blob.string().toString(), blob.string()];
    const expected = keyBlob(key);
    if (!blob.done() || !signer.equals(expected) || space.toString() !== namespace || algorithm !== 'sha512') return false;
    const parts = reader(sig);
    if (parts.string().toString() !== 'ssh-ed25519') return false;
    const raw = parts.string();
    const pub = reader(expected);
    pub.string();
    const x = pub.string().toString('base64url');
    const message = Buffer.concat([Buffer.from('SSHSIG'), ...[namespace, reserved, 'sha512', Buffer.from(sha512, 'hex')].map(sshString)]);
    return verify(null, message, createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x }, format: 'jwk' }), raw);
  } catch {
    return false;
  }
}

const parts = version => version.replace(/^v/, '').split('.').map(Number);
export function newer(version, than) {
  const [a, b] = [parts(version), parts(than)];
  if (a.length !== 3 || a.some(Number.isNaN)) return false;
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i];
  return false;
}

// electron-builder's names: Oner-0.5.0-arm64-mac.zip and Oner-0.5.0-mac.zip, Oner-0.5.0.AppImage and Oner-0.5.0-arm64.AppImage.
function assetName(version, platform, arch) {
  const suffix = arch === 'x64' ? '' : '-' + arch;
  if (platform === 'darwin') return `Oner-${version}${suffix}-mac.zip`;
  if (platform === 'linux') return `Oner-${version}${suffix}.AppImage`;
}

/** The latest release when it is newer than `current`, with the asset for this computer when there is one. */
export async function findUpdate({ current, platform, arch, fetch = globalThis.fetch, url = feed, key = publicKey }) {
  const response = await fetch(url, { headers: { Accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(20_000) });
  if (!response.ok) throw new Error(`GitHub answered ${response.status}`);
  const release = await response.json();
  const version = String(release.tag_name ?? '').replace(/^v/, '');
  if (release.draft || release.prerelease || !newer(version, current)) return null;
  const name = assetName(version, platform, arch);
  const asset = release.assets?.find(asset => asset.name === name);
  const signature = release.assets?.find(asset => asset.name === name + '.v2.sig');
  const sha256 = /^sha256:([0-9a-f]{64})$/.exec(asset?.digest ?? '')?.[1];
  // Without a digest and a signature nothing proves the file, so the update is only offered as a download.
  return { version, notes: release.body ?? '', page: release.html_url,
    asset: asset && sha256 && signature && /^ssh-ed25519 \S+/.test(key) ? { name, url: asset.browser_download_url, size: asset.size, sha256, signature: signature.browser_download_url, key } : null };
}

/** Saves the asset to `file` and removes it again unless it matches the release's digest and the project's signature. */
export async function download({ asset, file, fetch = globalThis.fetch, progress = () => {} }) {
  const sig = await fetch(asset.signature);
  if (!sig.ok) throw new Error(`The signature download failed with ${sig.status}`);
  const signature = await sig.text();
  const response = await fetch(asset.url);
  if (!response.ok || !response.body) throw new Error(`The download failed with ${response.status}`);
  const hash = createHash('sha256');
  const full = createHash('sha512');
  let received = 0;
  const count = new Transform({ transform(chunk, _, done) {
    hash.update(chunk);
    full.update(chunk);
    received += chunk.length;
    progress(asset.size ? received / asset.size : 0);
    done(null, chunk);
  } });
  try {
    await pipeline(Readable.fromWeb(response.body), count, createWriteStream(file));
    if (hash.digest('hex') !== asset.sha256) throw new Error('The download does not match the release, so Oner did not install it.');
    if (!signed(signature, full.digest('hex'), 'oner-update:' + asset.name, asset.key)) throw new Error('The download is not signed as this version of Oner, so Oner did not install it.');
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
async function checkSigner(current, next) {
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
