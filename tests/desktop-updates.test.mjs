import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { download, findUpdate, install, newer, prepare } from '../desktop/updates.mjs';

const app = Buffer.from('the new AppImage');
const sha256 = data => createHash('sha256').update(data).digest('hex');

async function releases(t, release) {
  const server = createServer((req, res) => {
    if (req.url === '/latest') return res.end(JSON.stringify(release(`http://127.0.0.1:${server.address().port}`)));
    res.end(app);
  });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  t.after(() => server.close());
  return `http://127.0.0.1:${server.address().port}/latest`;
}

const asset = (origin, name, digest = 'sha256:' + sha256(app)) => ({ name, digest, size: app.length, browser_download_url: `${origin}/${name}` });

test('an update is a newer release with the file built for this computer', async t => {
  assert.equal(newer('0.10.0', '0.9.9'), true);
  assert.equal(newer('v0.4.1', '0.4.0'), true);
  assert.equal(newer('0.4.0', '0.4.0'), false);
  assert.equal(newer('0.3.9', '0.4.0'), false);
  const url = await releases(t, origin => ({ tag_name: 'v0.10.0', html_url: 'https://github.com/nk-o/oner/releases/tag/v0.10.0', assets: [
    asset(origin, 'Oner-0.10.0-arm64-mac.zip'), asset(origin, 'Oner-0.10.0-mac.zip'), asset(origin, 'Oner-0.10.0.AppImage'),
    asset(origin, 'Oner-0.10.0-arm64.AppImage', null),
  ] }));
  const find = (platform, arch, current = '0.9.0') => findUpdate({ current, platform, arch, url });
  assert.equal((await find('darwin', 'arm64')).asset.name, 'Oner-0.10.0-arm64-mac.zip');
  assert.equal((await find('darwin', 'x64')).asset.name, 'Oner-0.10.0-mac.zip');
  const linux = await find('linux', 'x64');
  assert.deepEqual({ ...linux, asset: linux.asset.name }, { version: '0.10.0', notes: '', page: 'https://github.com/nk-o/oner/releases/tag/v0.10.0', asset: 'Oner-0.10.0.AppImage' });
  // Without a digest from GitHub nothing proves the file, so the update is only offered as a download.
  assert.equal((await find('linux', 'arm64')).asset, null);
  assert.equal(await find('linux', 'x64', '0.10.0'), null);
});

test('a download that does not match the release is removed, and a matching AppImage replaces the running one', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'oner-update-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const url = await releases(t, origin => ({ tag_name: 'v9.0.0', assets: [asset(origin, 'Oner-9.0.0.AppImage')] }));
  const { asset: good } = await findUpdate({ current: '0.4.0', platform: 'linux', arch: 'x64', url });
  const running = join(dir, 'Oner.AppImage');
  writeFileSync(running, 'the old AppImage');
  const file = running + '.download';
  await assert.rejects(download({ asset: { ...good, sha256: sha256('something else') }, file }), /does not match the release/);
  assert.equal(existsSync(file), false);
  const shares = [];
  await download({ asset: good, file, progress: share => shares.push(share) });
  assert.equal(shares.at(-1), 1);
  install('linux', await prepare('linux', file, running), running);
  assert.deepEqual(readFileSync(running), app);
  assert.equal(statSync(running).mode & 0o777, 0o755);
  assert.equal(existsSync(file), false);
});
