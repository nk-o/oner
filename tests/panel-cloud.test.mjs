// The Oner app against a fake Oner Cloud: signed out it stays on this computer, signed in it reads
// and writes team projects in the cloud, and an expired session shows no team data.
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { after, before, test } from 'node:test';

const PORT = 5390 + (process.pid % 50);
const projectSeed = { id: 'p-0123456789', name: 'Shop', purpose: 'Storefront', uses: [], rules: {}, repos: { 'example.test/team/shop': { role: 'site' } } };
const recordSeed = { uuid: 'aaaaaaaa-0000-4000-8000-000000000001', id: 'SHOP-1', project: projectSeed.id, kind: 'task', title: 'Fix the cart total',
  description: 'Totals round down.', status: 'To do', bucket: 'work', assignee: null, agentActivity: false, archivedAt: null,
  comments: [{ id: 'c-1', author: 'Robin Member', body: 'Seen on mobile too.', createdAt: '2026-12-01T10:00:00.000Z' }] };
let home, cloud, panel, cloudUrl, token;
const url = path => `http://127.0.0.1:${PORT}${path}`;
const state = async () => (await fetch(`${cloudUrl}/__state`)).json();
const read = async (query = '') => (await fetch(url('/api/projects' + query))).json();
async function post(path, body) {
  const res = await fetch(url(path), { method: 'POST', headers: { 'X-Token': token, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return { status: res.status, body: await res.json() };
}

before(async () => {
  home = realpathSync(mkdtempSync(join(tmpdir(), 'panel-cloud-')));
  cloud = spawn(process.execPath, ['tests/fake-cloud.mjs', JSON.stringify({ projects: { [projectSeed.id]: projectSeed }, records: { [recordSeed.uuid]: recordSeed } })], { stdio: ['ignore', 'pipe', 'inherit'] });
  cloudUrl = `http://127.0.0.1:${JSON.parse(await new Promise(done => cloud.stdout.once('data', done))).port}`;
  const bin = join(home, 'bin');
  mkdirSync(bin);
  // The browser: approve the sign-in page and follow its redirect back to the app.
  for (const name of ['open', 'xdg-open']) {
    writeFileSync(join(bin, name), `#!/bin/sh\nexec "${process.execPath}" -e 'fetch(process.argv[1]).then(r => r.json()).then(r => fetch(r.redirect))' "$1"\n`);
    chmodSync(join(bin, name), 0o755);
  }
  const workspace = join(home, '.oner', 'workspace');
  mkdirSync(join(workspace, 'projects', 'work'), { recursive: true });
  writeFileSync(join(workspace, 'projects', 'work', 'local.json'), JSON.stringify({ version: 1, edits: [], archive: {}, items: [
    { uuid: 'bbbbbbbb-0000-4000-8000-000000000002', project: 'personal', id: 'ON-1', title: 'Plan the garden', kind: 'task', description: '',
      bucket: 'work', status: 'To do', creator: 'Me', assignee: null, executor: null, plan: null, comments: [], createdAt: '2026-12-01T10:00:00.000Z', updatedAt: '2026-12-01T10:00:00.000Z' },
  ] }));
  const env = { ...process.env, HOME: home, ONER_CONFIG: '', ONER_WORKSPACE: workspace, ONER_CLOUD_URL: cloudUrl, PATH: `${bin}:${process.env.PATH}` };
  panel = spawn(process.execPath, [resolve('bin/ui.mjs'), '--port', String(PORT)], { env, stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise(done => panel.stdout.once('data', done));
  token = /<meta name="token" content="([0-9a-f]+)"/.exec(await (await fetch(url('/'))).text())[1];
});

after(() => {
  panel?.kill();
  cloud?.kill();
  rmSync(home, { recursive: true, force: true });
});

test('signed out, the app shows only personal data and never calls the cloud', async () => {
  const data = await read();
  assert.equal(data.cloud, 'signed_out');
  assert.deepEqual(data.items.map(item => item.title), ['Plan the garden']);
  assert.deepEqual(data.projects.map(p => p.id), ['personal']);
  assert.deepEqual(data.workspaces, {});
  const write = await post('/api/projects', { action: 'create', uuid: randomUUID(), project: `team:${'0'.repeat(64)}:p-0123456789`, kind: 'task', title: 'X', team: 'v' });
  assert.equal(write.status, 401);
  assert.deepEqual((await state()).calls, []);
});

test('sign-in from Settings, then team projects, records and comments come from the cloud', async () => {
  const started = await post('/api/cloud', { action: 'login' });
  assert.equal(started.status, 200, JSON.stringify(started.body));
  let status;
  for (let i = 0; i < 100 && status?.status !== 'signed_in'; i++) {
    await new Promise(done => setTimeout(done, 50));
    status = await (await fetch(url('/api/cloud'))).json();
  }
  assert.equal(status.status, 'signed_in');
  assert.equal(status.member.name, 'Alex Member');

  const scope = createHash('sha256').update(cloudUrl).digest('hex');
  const team = `team:${scope}:${projectSeed.id}`;
  const data = await read(`?item=${recordSeed.uuid}&scope=${scope}`);
  assert.equal(data.cloud, 'signed_in');
  assert.deepEqual(data.projects.map(p => p.id), ['personal', team]);
  assert.deepEqual(data.workspaces[scope].people, ['Alex Member', 'Robin Member']);
  const record = data.items.find(item => item.uuid === recordSeed.uuid);
  assert.equal(record.project, team);
  assert.equal(record.description, 'Totals round down.');
  assert.deepEqual(record.comments.map(c => c.body), ['Seen on mobile too.']);

  const version = data.workspaces[scope].version;
  const otherAccount = await post('/api/projects', { action: 'comment', uuid: recordSeed.uuid, id: randomUUID(), text: 'From an old tab.', project: team, team: 'v' });
  assert.equal(otherAccount.status, 409);
  assert.equal((await state()).records[recordSeed.uuid].comments.length, 1);
  const created = randomUUID();
  const create = { action: 'create', uuid: created, project: team, kind: 'bug', title: 'Coupon field overflows', description: '', team: version };
  assert.equal((await post('/api/projects', create)).status, 200);
  assert.equal((await post('/api/projects', create)).status, 200);
  assert.equal(Object.values((await state()).records).filter(r => r.title === 'Coupon field overflows').length, 1);

  const comment = await post('/api/projects', { action: 'comment', uuid: recordSeed.uuid, id: randomUUID(), text: 'Fixed in staging.', project: team, team: version });
  assert.equal(comment.status, 200);
  assert.equal((await state()).records[recordSeed.uuid].comments.at(-1).author, 'Alex Member');

  const stale = await post('/api/projects', { action: 'edit', uuid: recordSeed.uuid, project: team, team: version, before: { status: 'Backlog' }, changes: { status: 'Done' } });
  assert.equal(stale.status, 409);
  assert.deepEqual(stale.body.conflicts, { status: 'To do' });
  assert.equal((await state()).records[recordSeed.uuid].status, 'To do');
  const edit = await post('/api/projects', { action: 'edit', uuid: recordSeed.uuid, project: team, team: version, before: { status: 'To do' }, changes: { status: 'In progress' } });
  assert.deepEqual([edit.status, (await state()).records[recordSeed.uuid].status], [200, 'In progress']);

  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
  const upload = await fetch(url(`/api/project-media?uuid=${recordSeed.uuid}&project=${team}&scope=${scope}&team=${version}`), {
    method: 'POST', headers: { 'X-Token': token, 'X-Profile': JSON.parse(await (await fetch(url('/api/panel'))).text()).panelId, 'Content-Type': 'image/png' }, body: png,
  });
  const { href } = await upload.json();
  assert.equal(href, `/project-media/team/${scope}/${createHash('sha256').update(png).digest('hex')}.png`);
  assert.deepEqual(Buffer.from(await (await fetch(url(href))).arrayBuffer()), png);
});

test('an expired session shows no team data and asks to sign in again', async () => {
  await fetch(`${cloudUrl}/__revoke`);
  const data = await read();
  assert.equal(data.cloud, 'expired');
  assert.deepEqual(data.items.map(item => item.title), ['Plan the garden']);
  assert.match(data.warning, /session expired/);
  const calls = (await state()).calls.length;
  await read();
  assert.equal((await state()).calls.length, calls);
  assert.equal((await post('/api/cloud', { action: 'logout' })).body.status, 'signed_out');
});
