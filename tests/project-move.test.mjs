// Moving the Personal project to a fake Oner Cloud, once, again and after it stopped halfway.
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { after, before, test } from 'node:test';
import { fetchWith, letIn } from './let-in.mjs';

const PORT = 5000 + (process.pid % 50);
let home, cloud, panel, cloudUrl, token, cookie, scope, version;
const fetch = fetchWith(() => cookie);
const url = path => `http://127.0.0.1:${PORT}${path}`;
const state = async () => (await fetch(`${cloudUrl}/__state`)).json();
const read = async () => (await fetch(url('/api/projects'))).json();
async function post(path, body) {
  const res = await fetch(url(path), { method: 'POST', headers: { 'X-Token': token, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return { status: res.status, body: await res.json() };
}

before(async () => {
  home = realpathSync(mkdtempSync(join(tmpdir(), 'project-move-')));
  cloud = spawn(process.execPath, ['tests/fake-cloud.mjs'], { stdio: ['ignore', 'pipe', 'inherit'] });
  cloudUrl = `http://127.0.0.1:${JSON.parse(await new Promise(done => cloud.stdout.once('data', done))).port}`;
  const bin = join(home, 'bin');
  mkdirSync(bin);
  // The browser: approve the sign-in page and follow its redirect back to the app.
  for (const name of ['open', 'xdg-open']) {
    writeFileSync(join(bin, name), `#!/bin/sh\nexec "${process.execPath}" -e 'fetch(process.argv[1]).then(r => r.json()).then(r => fetch(r.redirect))' "$1"\n`);
    chmodSync(join(bin, name), 0o755);
  }
  const env = { ...process.env, HOME: home, ONER_CONFIG: '', ONER_WORKSPACE: join(home, '.oner', 'workspace'), ONER_CLOUD_URL: cloudUrl, PATH: `${bin}:${process.env.PATH}` };
  panel = spawn(process.execPath, [resolve('bin/ui.mjs'), '--port', String(PORT)], { env, stdio: ['ignore', 'pipe', 'inherit'] });
  cookie = await letIn(await new Promise(done => panel.stdout.once('data', done)));
  token = /<meta name="token" content="([0-9a-f]+)"/.exec(await (await fetch(url('/'))).text())[1];
  await post('/api/cloud', { action: 'login' });
  for (let i = 0; i < 100 && (await read()).cloud !== 'signed_in'; i++) await new Promise(done => setTimeout(done, 50));
  scope = createHash('sha256').update(cloudUrl).digest('hex');
  version = (await read()).workspaces[scope].version;
});

after(() => {
  panel?.kill();
  cloud?.kill();
  rmSync(home, { recursive: true, force: true });
});

const add = async (title, project = 'personal', uuid = randomUUID()) => {
  assert.equal((await post('/api/projects', { action: 'create', uuid, project, kind: 'task', title, description: '', ...(project !== 'personal' && { team: version }) })).status, 200);
  return uuid;
};
const send = () => post('/api/projects', { action: 'move', operation: randomUUID(), project: 'personal', team: version });
const move = async () => {
  const { status, body } = await send();
  assert.equal(status, 200, JSON.stringify(body));
  return body.id;
};
const inCloud = async id => Object.values((await state()).records).filter(r => r.project === id.split(':').at(-1)).map(r => r.title);
const share = async (project, members) => assert.equal((await post('/api/projects', { action: 'access', project, members, team: version })).status, 200);
const at = (title, act) => fetch(`${cloudUrl}/__at?${new URLSearchParams({ title, act })}`);

test('a personal project moves only into a project no one else sees, and a repeated move goes on with it', async () => {
  const first = await move();
  await add('Second round');
  assert.equal(await move(), first, 'what came since joins the project that is still only mine');

  await share(first, null);
  const before = await inCloud(first);
  // A record that a stopped move left in the project shared since is moved too.
  const twice = await add('Left there', first);
  await add('Left there and renamed', 'personal', twice);
  await add('Only mine');
  // Two tabs move it at once: the first to finish leaves nothing to the other, and both used one project.
  const next = (await Promise.all([send(), send()])).find(answer => answer.status === 200).body.id;
  assert.equal(Object.values((await state()).projects).filter(p => p.members?.length === 1).length, 1);
  // The id to resume with is kept under a key naming this cloud and member, so another account's move leaves it alone.
  const { moveIds } = JSON.parse(readFileSync(join(home, '.oner', 'workspace', 'projects', 'work', 'local.json'), 'utf8'));
  assert.deepEqual(Object.keys(moveIds), [`${scope}:m-1:personal`]);
  assert.notEqual(next, first);
  assert.deepEqual((await state()).projects[next.split(':').at(-1)].members, ['m-1']);
  assert.deepEqual(await inCloud(next), ['Left there and renamed', 'Only mine']);
  assert.deepEqual(await inCloud(first), [...before, 'Left there']);
  await add('Another');
  assert.equal(await move(), next);
  assert.deepEqual(await inCloud(next), ['Left there and renamed', 'Only mine', 'Another']);
});

test('a project shared while it moves takes nothing more, and the next move sends all of it to a new one', async () => {
  const current = await move();
  await add('Before sharing');
  await add('While sharing');
  await at('While sharing', 'share');
  const stopped = await send();
  assert.equal(stopped.status, 409);
  assert.match(stopped.body.error, /other people see .* now/);
  const left = await inCloud(current);
  assert.ok(left.includes('Before sharing') && !left.includes('While sharing'));
  const next = await move();
  assert.notEqual(next, current);
  assert.deepEqual((await inCloud(next)).sort(), ['Before sharing', 'While sharing']);
  assert.deepEqual(await inCloud(current), left);
});

test('a move leaves a record of another member as it is and sends its own beside it', async () => {
  const project = await move();
  const uuid = await add('By Robin', project);
  await fetch(`${cloudUrl}/__record`, { method: 'POST', body: JSON.stringify({ uuid, createdBy: 'Robin Member' }) });
  await add('Mine', 'personal', uuid);
  assert.equal(await move(), project);
  assert.equal((await state()).records[uuid].title, 'By Robin');
  assert.deepEqual((await inCloud(project)).slice(-2), ['By Robin', 'Mine']);
});

test('a record renamed back between stopped moves arrives with its last name', async () => {
  const uuid = await add('One');
  await add('Stop here');
  await at('Stop here', 'stop');
  for (const [before, title] of [['One', 'Two'], ['Two', 'Three'], ['Three', 'Two']]) {
    assert.equal((await send()).status, 500);
    assert.equal((await state()).records[uuid].title, before);
    assert.equal((await post('/api/projects', { action: 'edit', uuid, project: 'personal', before: { title: before }, changes: { title } })).status, 200);
  }
  await at('', '');
  await move();
  assert.equal((await state()).records[uuid].title, 'Two');
});

test('a record that went to another project between two moves stays its member\'s own in the cloud', async () => {
  const { body: { id: home } } = await post('/api/projects', { action: 'project', operation: randomUUID(), name: 'Home', description: '' });
  const uuid = await add('Goes home'), stays = await add('Stays');
  await add('Not yet');
  await at('Not yet', 'stop');
  assert.equal((await send()).status, 500);
  assert.equal((await post('/api/projects', { action: 'edit', uuid, project: 'personal', before: { project: 'personal' }, changes: { project: home } })).status, 200);
  await at('', '');
  // Its new project may move to the cloud first.
  assert.equal((await post('/api/projects', { action: 'move', operation: randomUUID(), project: home, team: version })).status, 200);
  await move();
  const { records } = await state();
  assert.equal(records[uuid].visibleTo, 'me');
  assert.equal(records[stays].visibleTo, null);
  // Shown there by its member since, it stays shown.
  await fetch(`${cloudUrl}/__record`, { method: 'POST', body: JSON.stringify({ uuid, visibleTo: null }) });
  await add('Later');
  await move();
  assert.equal((await state()).records[uuid].visibleTo, null);
});

test('a move ends when another account signs in, and sends that account nothing', async () => {
  const file = join(home, '.oner', 'cloud', 'session.json'), session = readFileSync(file, 'utf8');
  await add('Mine alone');
  await add('Mine too');
  await at('Mine alone', 'hold');
  const { projects, calls } = await state();
  const sent = send();
  while (!(await state()).held) await new Promise(done => setTimeout(done, 10));
  writeFileSync(file, JSON.stringify({ ...JSON.parse(session), member: { id: 'm-2', name: 'Robin Member', email: 'robin@example.test' } }));
  await fetch(`${cloudUrl}/__at`);
  const { status, body } = await sent, now = await state();
  writeFileSync(file, session);
  assert.equal(status, 403);
  assert.match(body.error, /Another Oner Cloud account/);
  assert.deepEqual(Object.keys(now.projects), Object.keys(projects));
  assert.equal(now.calls.slice(calls.length).at(-1), 'POST /api/records');
  assert.deepEqual((await inCloud(await move())).slice(-2), ['Mine alone', 'Mine too']);
});

test('comments a stopped move sent under the ids of an earlier version are not sent again', async () => {
  const project = await move(), uuid = await add('Robin wrote it', project);
  await fetch(`${cloudUrl}/__record`, { method: 'POST', body: JSON.stringify({ uuid, createdBy: 'Robin Member' }) });
  await add('Mine', 'personal', uuid);
  const comment = randomUUID();
  assert.equal((await post('/api/projects', { action: 'comment', uuid, project: 'personal', id: comment, text: 'Once' })).status, 200);
  const { moveIds } = JSON.parse(readFileSync(join(home, '.oner', 'workspace', 'projects', 'work', 'local.json'), 'utf8'));
  const derived = (...parts) => {
    const h = createHash('sha256').update(JSON.stringify(['move', scope, 'm-1', 'personal', moveIds[`${scope}:m-1:personal`], ...parts])).digest('hex');
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
  };
  const record = derived('record', uuid), id = derived('comment', uuid, comment);
  await fetch(`${cloudUrl}/__record`, { method: 'POST', body: JSON.stringify({ uuid: record, project: project.split(':').at(-1), title: 'Mine', description: '', kind: 'task', status: 'To do', bucket: 'work', createdBy: 'Alex Member', comments: [{ id, body: 'Once', createdAt: new Date().toISOString() }] }) });
  await move();
  assert.deepEqual((await state()).records[record].comments.map(c => c.id), [id]);
});

test('a person who takes another name during a move still has each record once', async () => {
  await add('Held');
  await at('Held', 'hold');
  const sent = send(), rename = name => post('/api/projects', { action: 'me', operation: randomUUID(), name, team: version });
  while ((await state()).at?.title !== 'Held' || !(await state()).held) await new Promise(done => setTimeout(done, 10));
  assert.equal((await rename('Alex Renamed')).status, 200);
  await fetch(`${cloudUrl}/__at`);
  const { status, body } = await sent;
  assert.equal(status, 200, body.error);
  assert.equal((await inCloud(body.id)).filter(title => title === 'Held').length, 1);
  await rename('Alex Member');
});

test('a section and its documents stay in the cloud when Personal moves again', async () => {
  const document = async (title, groupTitle) => {
    const uuid = randomUUID();
    assert.equal((await post('/api/projects', { action: 'create', uuid, project: 'personal', kind: 'document', title, description: '', groupTitle })).status, 200);
    return uuid;
  };
  const uuid = await document('Yearly plan', 'Plans'), id = await move();
  assert.equal((await post('/api/projects', { action: 'edit', uuid, project: id, team: version, before: { groupTitle: 'Plans' }, changes: { groupTitle: 'Strategy' } })).status, 200);
  const later = await document('Recipe', 'Cooking');
  assert.equal(await move(), id);
  const { records } = await state();
  assert.equal(records[uuid].groupTitle, 'Strategy');
  assert.equal(records[later].groupTitle, 'Cooking');
  const { sections } = (await read()).projects.find(p => p.id === id);
  assert.ok(sections.includes('Strategy') && sections.includes('Cooking'), sections.join());
});
