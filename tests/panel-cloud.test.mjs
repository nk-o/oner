// The Oner app against a fake Oner Cloud: signed out it stays on this computer, signed in it reads
// and writes team projects in the cloud, and an expired session shows no team data.
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { after, before, test } from 'node:test';
import { fetchWith, letIn } from './let-in.mjs';

const PORT = 5390 + (process.pid % 50);
const projectSeed = { id: 'p-0123456789', name: 'Shop', purpose: 'Storefront', uses: [], rules: {}, repos: { 'example.test/team/shop': { role: 'site' } } };
const recordSeed = { uuid: 'aaaaaaaa-0000-4000-8000-000000000001', id: 'SHOP-1', project: projectSeed.id, kind: 'task', title: 'Fix the cart total',
  description: 'Totals round down.', status: 'To do', bucket: 'work', assignee: null, agentActivity: false, archivedAt: null,
  comments: [{ id: 'c-1', author: 'Robin Member', body: 'Seen on mobile too.', createdAt: '2026-12-01T10:00:00.000Z' }] };
let home, cloud, panel, cloudUrl, token, workspace, cookie;
const fetch = fetchWith(() => cookie);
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
  workspace = join(home, '.oner', 'workspace');
  mkdirSync(join(workspace, 'projects', 'work'), { recursive: true });
  writeFileSync(join(workspace, 'projects', 'work', 'local.json'), JSON.stringify({ version: 1, edits: [], archive: {}, items: [
    { uuid: 'bbbbbbbb-0000-4000-8000-000000000002', project: 'personal', id: 'ON-1', title: 'Plan the garden', kind: 'task', description: '',
      bucket: 'work', status: 'To do', creator: 'Me', assignee: null, executor: null, plan: null, comments: [], createdAt: '2026-12-01T10:00:00.000Z', updatedAt: '2026-12-01T10:00:00.000Z' },
  ] }));
  const env = { ...process.env, HOME: home, ONER_CONFIG: '', ONER_WORKSPACE: workspace, ONER_CLOUD_URL: cloudUrl, PATH: `${bin}:${process.env.PATH}` };
  panel = spawn(process.execPath, [resolve('bin/ui.mjs'), '--port', String(PORT)], { env, stdio: ['ignore', 'pipe', 'inherit'] });
  cookie = await letIn(await new Promise(done => panel.stdout.once('data', done)));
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
  const calls = (await state()).calls.length;
  const data = await read(`?item=${recordSeed.uuid}&scope=${scope}`);
  // An open page refreshes every 15 seconds, so one refresh costs one request to the cloud.
  assert.deepEqual((await state()).calls.slice(calls), ['GET /api/projects']);
  assert.equal(data.cloud, 'signed_in');
  assert.equal(data.cloudUrl, cloudUrl);
  assert.deepEqual(data.projects.map(p => p.id), ['personal', team]);
  assert.deepEqual(data.workspaces[scope].people, ['Alex Member', 'Robin Member']);
  const record = data.items.find(item => item.uuid === recordSeed.uuid);
  assert.equal(record.project, team);
  assert.equal(record.description, 'Totals round down.');
  assert.deepEqual(record.comments.map(c => c.body), ['Seen on mobile too.']);

  // A record opened from the list is read alone, from an Oner Cloud that can do that or not.
  for (const old of [true, false]) {
    await fetch(`${cloudUrl}/__old?on=${old ? 1 : ''}`);
    const { item } = await read(`?record=${recordSeed.uuid}&scope=${scope}`);
    assert.deepEqual([item.uuid, item.scope, item.description, item.comments.map(c => c.body)], [recordSeed.uuid, scope, 'Totals round down.', ['Seen on mobile too.']]);
  }
  assert.equal((await fetch(url(`/api/projects?record=${randomUUID()}&scope=${scope}`))).status, 404);
  // An address such as /task/SHOP-1 names no scope and no uuid.
  assert.equal((await read(`?record=${recordSeed.id}`)).item.uuid, recordSeed.uuid);
  assert.equal((await fetch(url(`/api/projects?record=${recordSeed.id}&scope=${'0'.repeat(64)}`))).status, 404);
  // Asked again with nothing changed, neither the cloud nor the panel sends the snapshot a second time.
  const first = await fetch(url('/api/projects'));
  const held = { 'If-None-Match': first.headers.get('etag') };
  assert.equal(first.headers.get('cache-control'), 'no-store', 'team data stays out of the browser cache on disk');
  const unchanged = (await state()).unchanged ?? 0;
  assert.equal((await fetch(url('/api/projects'), { headers: held })).status, 304);
  assert.equal((await state()).unchanged, unchanged + 1);

  const version = data.workspaces[scope].version;
  const otherAccount = await post('/api/projects', { action: 'comment', uuid: recordSeed.uuid, id: randomUUID(), text: 'From an old tab.', project: team, team: 'v' });
  assert.equal(otherAccount.status, 409);
  assert.equal((await state()).records[recordSeed.uuid].comments.length, 1);
  const created = randomUUID();
  const create = { action: 'create', uuid: created, project: team, kind: 'bug', title: 'Coupon field overflows', description: '', team: version };
  assert.equal((await post('/api/projects', create)).status, 200);
  assert.equal((await fetch(url('/api/projects'), { headers: held })).status, 200);
  assert.equal((await post('/api/projects', create)).status, 200);
  assert.equal(Object.values((await state()).records).filter(r => r.title === 'Coupon field overflows').length, 1);

  const comment = await post('/api/projects', { action: 'comment', uuid: recordSeed.uuid, id: randomUUID(), text: 'Fixed in staging.', project: team, team: version });
  assert.equal(comment.status, 200);
  assert.equal((await state()).records[recordSeed.uuid].comments.at(-1).author, 'Alex Member');

  const answered = await post('/api/projects', { action: 'comment', uuid: recordSeed.uuid, id: randomUUID(), text: 'Ship it', answerTo: 'c-1', choice: 'Ship it', project: team, team: version });
  assert.equal(answered.status, 200);
  const { answerTo, choice } = (await state()).records[recordSeed.uuid].comments.at(-1);
  assert.deepEqual([answerTo, choice], ['c-1', 'Ship it']);

  // Next and notes hold what each side keeps: team entries in the cloud, local ones on this computer.
  const mine = { uuid: 'bbbbbbbb-0000-4000-8000-000000000002' };
  const note = randomUUID();
  await post('/api/projects', { action: 'next', ...mine });
  await post('/api/projects', { action: 'next', uuid: created, team: version });
  await post('/api/projects', { action: 'next', uuid: recordSeed.uuid, after: null, team: version });
  await post('/api/projects', { action: 'note', id: randomUUID(), add: true, text: 'Local' });
  await post('/api/projects', { action: 'note', id: note, add: true, text: 'Team', team: version });
  await post('/api/projects', { action: 'note', id: note, done: true, team: version });
  const desk = await read();
  assert.deepEqual(desk.next, [{ uuid: recordSeed.uuid, scope }, { uuid: created, scope }, mine]);
  assert.deepEqual(desk.notes.map(n => [n.text, n.done, n.scope]), [['Team', true, scope], ['Local', false, undefined]]);
  await post('/api/projects', { action: 'next', uuid: created, remove: true, team: version });
  await post('/api/projects', { action: 'note', id: note, remove: true, team: version });
  assert.deepEqual([(await state()).next, (await state()).notes], [[recordSeed.uuid], []]);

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

test('a project limited to chosen members, and a personal project moved to the cloud for only me', async () => {
  const scope = createHash('sha256').update(cloudUrl).digest('hex');
  const version = (await read()).workspaces[scope].version;
  const made = await post('/api/projects', { action: 'project', operation: randomUUID(), name: 'Diary', members: [], team: version });
  assert.equal(made.status, 200, JSON.stringify(made.body));
  const diary = made.body.id.split(':').at(-1);
  assert.deepEqual((await state()).projects[diary].members, ['m-1']);
  assert.equal((await post('/api/projects', { action: 'access', project: made.body.id, members: ['m-2'], team: version })).status, 200);
  const data = await read();
  assert.deepEqual(data.projects.find(p => p.id === made.body.id).members, ['m-1', 'm-2']);
  assert.deepEqual([data.workspaces[scope].memberId, data.workspaces[scope].members.map(m => m.id)], ['m-1', ['m-1', 'm-2']]);

  // A local project with a picture in its text, a comment, a status and work assigned to me, and a
  // personal copy of a team record whose uuid the cloud already has.
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
  const picture = `${createHash('sha256').update(png).digest('hex')}.png`;
  const work = join(workspace, 'projects', 'work');
  mkdirSync(join(work, 'media'), { recursive: true });
  writeFileSync(join(work, 'media', picture), png);
  const local = JSON.parse(readFileSync(join(work, 'local.json'), 'utf8'));
  const row = (uuid, title, extra) => ({ uuid, project: 'l-aaaaaaaaaaaa', id: `ON-${title.length}`, title, kind: 'task', description: '', bucket: 'work', status: 'To do',
    creator: 'Me', assignee: null, executor: null, plan: null, comments: [], createdAt: '2026-11-01T10:00:00.000Z', updatedAt: '2026-11-01T10:00:00.000Z', ...extra });
  const seedling = 'cccccccc-0000-4000-8000-000000000003';
  local.projects = [{ id: 'l-aaaaaaaaaaaa', name: 'Garden', description: 'Vegetables', createdAt: '2026-11-01T10:00:00.000Z' }];
  local.items.push(
    row(seedling, 'Order seeds', { description: `Like this ![seed](/project-media/personal/${picture})`, status: 'In progress', assignee: 'Me', executor: 'Amp', priority: { value: 2, name: 'High' },
      attachments: ['Before.png', 'After.png'].map(title => ({ title, localFile: picture })),
      comments: [{ id: 'dddddddd-0000-4000-8000-000000000004', author: 'Me', body: 'Tomatoes first', createdAt: '2026-11-02T10:00:00.000Z' },
        { id: 'dddddddd-0000-4000-8000-000000000006', author: 'Me', client: 'Amp', agentActivity: true, body: 'Next: order from the second shop', createdAt: '2026-11-02T11:00:00.000Z' },
        { id: 'dddddddd-0000-4000-8000-000000000007', author: 'Me', client: 'Amp', body: 'Red or yellow?', question: { choices: [{ label: 'Red' }] }, createdAt: '2026-11-02T12:00:00.000Z' },
        { id: 'dddddddd-0000-4000-8000-000000000008', author: 'Me', body: 'Red', answerTo: 'dddddddd-0000-4000-8000-000000000007', createdAt: '2026-11-02T13:00:00.000Z' }] }),
    row(recordSeed.uuid, 'Copied team record', { createdAt: '2026-11-03T10:00:00.000Z' }),
    // Local text admits what the cloud refuses; the record still moves.
    row('eeeeeeee-0000-4000-8000-000000000005', 'Imported odd one', { status: 'Triage', plan: 'p'.repeat(300), createdAt: '2026-11-04T10:00:00.000Z' }));
  writeFileSync(join(work, 'local.json'), JSON.stringify(local));
  assert.ok((await read()).projects.some(p => p.id === 'l-aaaaaaaaaaaa'));

  for (const uuid of [recordSeed.uuid, seedling]) assert.equal((await post('/api/projects', { action: 'next', uuid })).status, 200);
  const move = await post('/api/projects', { action: 'move', operation: randomUUID(), project: 'l-aaaaaaaaaaaa', team: version });
  assert.equal(move.status, 200, JSON.stringify(move.body));
  const cloudData = await state();
  const garden = Object.values(cloudData.projects).find(p => p.name === 'Garden');
  assert.deepEqual([move.body.id, garden.members, garden.purpose], [`team:${scope}:${garden.id}`, ['m-1'], 'Vegetables']);
  const moved = Object.values(cloudData.records).filter(r => r.project === garden.id);
  assert.deepEqual(moved.map(r => r.title), ['Order seeds', 'Copied team record', 'Imported odd one']);
  assert.deepEqual([moved[2].status, moved[2].plan.length], ['To do', 200]);
  const seeds = cloudData.records[seedling];
  assert.equal(seeds.description, `Like this ![seed](/project-media/team/${scope}/${picture})`);
  assert.ok(cloudData.files[picture]);
  assert.deepEqual(seeds.attachments.map(a => a.name), ['Before.png', 'After.png']);
  assert.deepEqual([seeds.status, seeds.assignee, seeds.executor], ['In progress', 'Alex Member', 'Amp']);
  // An agent's note moves as a note, so the next agent still finds the handoff.
  assert.deepEqual(seeds.comments.map(c => [c.body, c.agentActivity]), [['Tomatoes first', false], ['Next: order from the second shop', true], ['Red or yellow?', false], ['Red', false]]);
  // A question keeps its choices and its answer, and Next keeps its order.
  assert.deepEqual([seeds.comments[2].question, seeds.comments[3].answerTo], [{ choices: [{ label: 'Red' }] }, seeds.comments[2].id]);
  assert.deepEqual(cloudData.next.slice(-2), [moved[1].uuid, seedling]);
  assert.deepEqual([seeds.priority, moved[2].priority ?? null], [{ value: 2, name: 'High' }, null]);
  // The team record keeps its own project and text; the copy became a record of its own.
  assert.equal(cloudData.records[recordSeed.uuid].project, projectSeed.id);
  assert.notEqual(moved[1].uuid, recordSeed.uuid);

  const after = await read();
  assert.ok(!after.projects.some(p => p.id === 'l-aaaaaaaaaaaa'));
  assert.ok(after.projects.some(p => p.id === move.body.id));
  assert.ok(!after.items.some(item => !item.scope && item.title === 'Order seeds'));
  assert.equal(after.projectAliases['l-aaaaaaaaaaaa'], move.body.id);
  // The local copy stays on disk as a backup.
  assert.equal(JSON.parse(readFileSync(join(work, 'local.json'), 'utf8')).items.length, 4);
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
