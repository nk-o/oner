import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { download, findUpdate, install, newer, prepare, signed } from '../desktop/updates.mjs';

const app = Buffer.from('the new AppImage');
const digest = (data, algorithm = 'sha256') => createHash(algorithm).update(data).digest('hex');
const dir = mkdtempSync(join(tmpdir(), 'oner-update-'));
process.on('exit', () => rmSync(dir, { recursive: true, force: true }));

// Keys and signatures made the way the release workflow makes them.
function key(name) {
  execFileSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-C', name, '-f', join(dir, name)]);
  return { file: join(dir, name), public: readFileSync(join(dir, name + '.pub'), 'utf8') };
}
function sign(signer, data, namespace) {
  const file = join(dir, 'signed-' + Math.random());
  writeFileSync(file, data);
  execFileSync('ssh-keygen', ['-q', '-Y', 'sign', '-f', signer.file, '-n', namespace, file]);
  return readFileSync(file + '.sig', 'utf8');
}
const ours = key('ours');
const theirs = key('theirs');

test('an update is signed by our key for exactly this file', () => {
  const sum = digest(app, 'sha512');
  const name = 'oner-update:Oner-0.10.0.AppImage';
  const good = sign(ours, app, name);
  assert.equal(signed(good, sum, name, ours.public), true);
  assert.equal(signed(good, digest('another file', 'sha512'), name, ours.public), false);
  assert.equal(signed(sign(theirs, app, name), sum, name, ours.public), false);
  assert.equal(signed(good, sum, 'oner-update:Oner-0.11.0.AppImage', ours.public), false);
  assert.equal(signed('', sum, name, ours.public), false);
  assert.equal(signed(good.replace(/[A-Za-z](?=[^\n]*\n-----END)/, c => c === 'A' ? 'B' : 'A'), sum, name, ours.public), false);
});

async function releases(t, release) {
  const files = new Map();
  const server = createServer((req, res) => {
    if (req.url === '/latest') return res.end(JSON.stringify(release(`http://127.0.0.1:${server.address().port}`)));
    res.end(files.get(req.url) ?? app);
  });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  t.after(() => server.close());
  return { url: `http://127.0.0.1:${server.address().port}/latest`, files };
}

const asset = (origin, name, digestValue = 'sha256:' + digest(app)) => ({ name, digest: digestValue, size: app.length, browser_download_url: `${origin}/${name}` });
const signature = (origin, name) => ({ name: name + '.v2.sig', digest: null, size: 300, browser_download_url: `${origin}/${name}.v2.sig` });

test('an update is a newer release with the file built for this computer and its signature', async t => {
  assert.equal(newer('0.10.0', '0.9.9'), true);
  assert.equal(newer('v0.4.1', '0.4.0'), true);
  assert.equal(newer('0.4.0', '0.4.0'), false);
  assert.equal(newer('0.3.9', '0.4.0'), false);
  const { url } = await releases(t, origin => ({ tag_name: 'v0.10.0', html_url: 'https://github.com/nk-o/oner/releases/tag/v0.10.0', assets: [
    asset(origin, 'Oner-0.10.0-arm64-mac.zip'), signature(origin, 'Oner-0.10.0-arm64-mac.zip'), asset(origin, 'Oner-0.10.0-mac.zip'),
    asset(origin, 'Oner-0.10.0.AppImage'), signature(origin, 'Oner-0.10.0.AppImage'),
    asset(origin, 'Oner-0.10.0-arm64.AppImage', null), signature(origin, 'Oner-0.10.0-arm64.AppImage'),
  ] }));
  const find = (platform, arch, current = '0.9.0') => findUpdate({ current, platform, arch, url, key: ours.public });
  assert.equal((await find('darwin', 'arm64')).asset.name, 'Oner-0.10.0-arm64-mac.zip');
  const linux = await find('linux', 'x64');
  assert.deepEqual({ ...linux, asset: linux.asset.name }, { version: '0.10.0', notes: '', page: 'https://github.com/nk-o/oner/releases/tag/v0.10.0', asset: 'Oner-0.10.0.AppImage' });
  // Without a signature or a digest nothing proves the file, so the update is only offered as a download.
  assert.equal((await find('darwin', 'x64')).asset, null);
  assert.equal((await find('linux', 'arm64')).asset, null);
  assert.equal(await find('linux', 'x64', '0.10.0'), null);
  // A build without a usable key cannot check a signature, so it only offers the download.
  assert.equal((await findUpdate({ current: '0.9.0', platform: 'linux', arch: 'x64', url, key: '__ONER_UPDATE_PUBLIC_KEY__' })).asset, null);
});

test('only a download that matches the release and our signature replaces the running AppImage', async t => {
  const name = 'Oner-9.0.0.AppImage';
  const { url, files } = await releases(t, origin => ({ tag_name: 'v9.0.0', assets: [asset(origin, name), signature(origin, name)] }));
  const { asset: good } = await findUpdate({ current: '0.4.0', platform: 'linux', arch: 'x64', url, key: ours.public });
  const running = join(dir, 'Oner.AppImage');
  writeFileSync(running, 'the old AppImage');
  const file = running + '.download';
  // Another key, an old build of ours offered as this version, and the signature older releases carry.
  for (const signature of [sign(theirs, app, 'oner-update:' + name), sign(ours, app, 'oner-update:Oner-0.3.0.AppImage'), sign(ours, app, 'oner-update')]) {
    files.set('/' + name + '.v2.sig', signature);
    await assert.rejects(download({ asset: good, file }), /not signed as this version of Oner/);
    assert.equal(existsSync(file), false);
  }
  files.set('/' + name + '.v2.sig', sign(ours, app, 'oner-update:' + name));
  await assert.rejects(download({ asset: { ...good, sha256: digest('something else') }, file }), /does not match the release/);
  assert.equal(existsSync(file), false);
  const shares = [];
  await download({ asset: good, file, progress: share => shares.push(share) });
  assert.equal(shares.at(-1), 1);
  install('linux', await prepare('linux', file, running), running);
  assert.deepEqual(readFileSync(running), app);
  assert.equal(statSync(running).mode & 0o777, 0o755);
  assert.equal(existsSync(file), false);
});
