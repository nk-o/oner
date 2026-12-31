// The Oner app against a fake Oner Cloud: signed out it stays on this computer, signed in it reads
// and writes team projects in the cloud, and an expired session shows no team data.
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { after, before, test } from 'node:test';
import { fetchWith, launch, letIn } from './let-in.mjs';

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
async function post(path, body, headers) {
  const res = await fetch(url(path), { method: 'POST', headers: { 'X-Token': token, 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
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
  assert.deepEqual(await read('?comments=1'), { comments: [] });
  const write = await post('/api/projects', { action: 'create', uuid: randomUUID(), project: `team:${'0'.repeat(64)}:p-0123456789`, kind: 'task', title: 'X', team: 'v' });
  assert.equal(write.status, 401);
  const { panelId } = await (await fetch(url('/api/panel'))).json();
  assert.equal((await post('/api/chats', { action: 'list' }, { 'X-Profile': panelId })).status, 401);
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
  assert.equal((await state()).requestedScope, 'chats');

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
  const { panelId } = await (await fetch(url('/api/panel'))).json();
  const chat = (team, profile) => post('/api/chats', { action: 'list', team }, { 'X-Profile': profile });
  const beforeChat = (await state()).calls.length;
  assert.equal((await chat(version, 'other-profile')).status, 409);
  assert.equal((await chat('other-account', panelId)).status, 409);
  assert.deepEqual((await chat(version, panelId)).body.rooms, [{ id: 'general', name: 'General' }]);
  assert.deepEqual((await state()).calls.slice(beforeChat), ['POST /api/chats']);
  // What a person does with their agents goes the same way, and only their account page helps once Amp is not connected.
  const talk = (team, profile, record = recordSeed.uuid) => post('/api/runs', { action: 'talk', team, record }, { 'X-Profile': profile });
  assert.equal((await talk(version, 'other-profile')).status, 409);
  assert.equal((await talk('other-account', panelId)).status, 409);
  assert.equal((await talk(version, panelId)).body.state, 'idle');
  const { status: refused, body: { reason, error } } = await talk(version, panelId, randomUUID());
  assert.deepEqual([refused, reason, error], [409, 'not_connected', 'Connect Amp in your account first']);
  const otherAccount = await post('/api/projects', { action: 'comment', uuid: recordSeed.uuid, id: randomUUID(), text: 'From an old tab.', project: team, team: 'v' });
  assert.equal(otherAccount.status, 409);
  assert.equal((await state()).records[recordSeed.uuid].comments.length, 1);
  const created = randomUUID();
  const create = { action: 'create', uuid: created, project: team, kind: 'bug', title: 'Coupon field overflows', description: '', team: version };
  assert.equal((await post('/api/projects', create)).status, 200);
  assert.equal((await fetch(url('/api/projects'), { headers: held })).status, 200);
  assert.equal((await post('/api/projects', create)).status, 200);
  assert.equal(Object.values((await state()).records).filter(r => r.title === 'Coupon field overflows').length, 1);
  assert.equal((await post('/api/projects', { ...create, uuid: randomUUID(), title: 'Ask about the fee', visibleTo: 'me' })).status, 200);
  assert.deepEqual(Object.values((await state()).records).filter(r => r.visibleTo).map(r => r.title), ['Ask about the fee']);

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

  // The sections of its documents are the team's: a page that missed one hears of it instead of dropping it.
  const paper = randomUUID(), inTeam = body => post('/api/projects', { project: team, team: version, ...body });
  await inTeam({ action: 'create', uuid: paper, kind: 'document', title: 'Checkout', description: '', groupTitle: 'Specs' });
  assert.equal((await inTeam({ action: 'edit', uuid: paper, before: { groupTitle: 'Specs' }, changes: { groupTitle: 'Plans' } })).status, 200);
  assert.equal((await inTeam({ action: 'sections', sections: ['Rules'] })).status, 409);
  assert.equal((await inTeam({ action: 'sections', sections: ['Rules', 'Ideas'], renamed: { Plans: 'Ideas' } })).status, 200);
  const shop = await read();
  assert.deepEqual([shop.projects.find(p => p.id === team).sections, shop.items.find(i => i.uuid === paper).groupTitle], [['Rules', 'Ideas'], 'Ideas']);
  assert.equal((await inTeam({ action: 'documents', places: { [paper]: 2 } })).status, 200);
  assert.equal((await read()).items.find(i => i.uuid === paper).place, 2);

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

  // A group of team projects and their order live in the cloud; the order here holds both kinds together.
  const shop = `team:${scope}:${projectSeed.id}`, inCloud = body => post('/api/projects', { operation: randomUUID(), team: version, ...body });
  const { body: { id: group } } = await inCloud({ action: 'group', name: 'Sites', projects: [shop] });
  await inCloud({ action: 'regroup', project: made.body.id, group });
  // Both are this member's own until the owner makes them everyone's, and only then the group has rules.
  const [first, then] = [{ [group]: 1, [shop]: 'more' }, { [group]: 1, [shop]: 2 }];
  await inCloud({ action: 'order', order: first });
  const asSeen = async () => { const { order, teamOrder, groups, projects } = await read(); return [order, teamOrder, groups.map(g => g.personal), projects.filter(p => p.group === group).map(p => p.teamGroup)]; };
  assert.deepEqual(await asSeen(), [first, {}, [true], [null, null]]);
  assert.equal((await inCloud({ action: 'group', id: group, rules: { a11y: { text: 'Test with a keyboard' } } })).status, 400);
  const share = () => inCloud({ action: 'order', share: true, order: then, groups: { [shop]: group, [made.body.id]: group } });
  await fetch(cloudUrl + '/__owner?id=m-2');
  assert.equal((await share()).status, 403);
  await fetch(cloudUrl + '/__owner?id=m-1');
  assert.equal((await share()).status, 200);
  assert.deepEqual(await asSeen(), [then, then, [undefined], [group, group]]);
  // What the member changes is theirs again, and going back forgets it.
  await inCloud({ action: 'regroup', project: shop, group: null });
  assert.deepEqual((await read()).projects.find(p => p.id === shop).group, undefined);
  await inCloud({ action: 'order', reset: true });
  assert.deepEqual(await asSeen(), [then, then, [undefined], [group, group]]);
  await inCloud({ action: 'group', id: group, description: 'What people open', rules: { a11y: { text: 'Test with a keyboard' } } });
  const dot = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  const { panelId } = await (await fetch(url('/api/panel'))).json();
  const logo = await fetch(url('/api/projects'), { method: 'POST', headers: { 'X-Token': token, 'X-Profile': panelId, 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'logo', team: version, group, uuid: randomUUID(), image: dot, previous: null }) });
  assert.equal(logo.status, 200, await logo.text());
  await inCloud({ action: 'order', order: first });
  assert.equal((await inCloud({ action: 'order', order: { personal: 1 } })).status, 400);
  assert.equal((await post('/api/projects', { action: 'order', order: { personal: 0.5 } })).status, 200);
  const sorted = await read();
  assert.deepEqual(sorted.order, { [group]: 1, [shop]: 'more', personal: 0.5 });
  assert.deepEqual(sorted.projects.filter(p => p.group === group).map(p => p.name), ['Diary', 'Shop']);
  const [sites] = sorted.groups;
  assert.deepEqual([sites.id, sites.scope, sites.description, sites.rules], [group, scope, 'What people open', { a11y: { text: 'Test with a keyboard' } }]);
  assert.match(sites.logo.src, /^\/cloud-files\//);
  assert.deepEqual((await state()).order, { [projectSeed.id]: 'more' });
  await inCloud({ action: 'group', id: group, remove: true });
  assert.deepEqual([(await read()).groups, (await read()).projects.some(p => p.group)], [[], false]);

  // What a team project says goes to the cloud one entry at a time, with the ids the cloud knows, and comes back with those of this app.
  const entries = body => inCloud({ action: 'project', id: shop, ...body });
  assert.equal((await entries({ uses: { [made.body.id]: 'Notes on the launch' }, rules: { ship: { text: 'Ask before a release', mandatory: true } }, repos: { 'example.test/team/theme': { role: 'theme', amp: 'team/theme' } } })).status, 200);
  assert.equal((await entries({ description: 'What people buy' })).status, 200);
  assert.deepEqual((({ uses, usesFor, purpose }) => [uses, usesFor, purpose])((await state()).projects[projectSeed.id]), [[diary], { [diary]: 'Notes on the launch' }, 'What people buy']);
  const seen = async () => { const { name, description, related, usesFor, links } = (await read()).projects.find(p => p.id === shop); return [name, description, related, usesFor, links.map(link => link.title)]; };
  assert.deepEqual(await seen(), ['Shop', 'What people buy', [made.body.id], { [made.body.id]: 'Notes on the launch' }, ['example.test/team/shop', 'example.test/team/theme']]);
  const { rules: said, repos } = await (await fetch(url('/api/workspace?project=' + projectSeed.id))).json();
  assert.deepEqual(repos, [{ repo: 'example.test/team/shop', role: 'site' }, { repo: 'example.test/team/theme', role: 'theme', amp: 'team/theme' }]);
  assert.deepEqual(said, [{ key: 'ship', text: 'Ask before a release', mandatory: true }]);
  assert.equal((await entries({ uses: { personal: '' } })).status, 400);
  await entries({ uses: { [made.body.id]: null }, rules: { ship: null }, repos: { 'example.test/team/theme': null }, description: 'Storefront' });
  assert.deepEqual(await seen(), ['Shop', 'Storefront', undefined, undefined, ['example.test/team/shop']]);

  // A local project with a picture in its text, a comment, a status and work assigned to me, and a
  // personal copy of a team record whose uuid the cloud already has.
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
  const picture = `${createHash('sha256').update(png).digest('hex')}.png`;
  const work = join(workspace, 'projects', 'work');
  mkdirSync(join(work, 'media'), { recursive: true });
  writeFileSync(join(work, 'media', picture), png);
  const local = JSON.parse(readFileSync(join(work, 'local.json'), 'utf8'));
  const row = (uuid, title, extra) => ({ uuid, project: 'l-aaaaaaaaaaaa', id: `ON-${title.length}`, title, kind: 'task', description: '', bucket: 'work', status: 'To do',
    creator: 'Alex Member', assignee: null, executor: null, plan: null, comments: [], createdAt: '2026-11-01T10:00:00.000Z', updatedAt: '2026-11-01T10:00:00.000Z', ...extra });
  const seedling = 'cccccccc-0000-4000-8000-000000000003';
  local.projects = [{ id: 'l-aaaaaaaaaaaa', name: 'Garden', description: 'Vegetables', rules: { water: { text: 'Water in the evening' } }, repos: { 'example.test/team/garden': { role: 'plans' } }, createdAt: '2026-11-01T10:00:00.000Z' }];
  local.items.push(
    row(seedling, 'Order seeds', { description: `Like this ![seed](/project-media/personal/${picture})`, status: 'In progress', assignee: 'Alex Member', executor: 'Amp', priority: { value: 2, name: 'High' },
      attachments: ['Before.png', 'After.png'].map(title => ({ title, localFile: picture })),
      comments: [{ id: 'dddddddd-0000-4000-8000-000000000004', author: 'Me', body: 'Tomatoes first', createdAt: '2026-11-02T10:00:00.000Z' },
        { id: 'dddddddd-0000-4000-8000-000000000006', author: 'Me', client: 'Amp', executor: 'Amp · Claude Opus 5.6', agentActivity: true, body: 'Next: order from the second shop', createdAt: '2026-11-02T11:00:00.000Z' },
        { id: 'dddddddd-0000-4000-8000-000000000007', author: 'Me', client: 'Amp', body: 'Red or yellow?', question: { choices: [{ label: 'Red' }] }, createdAt: '2026-11-02T12:00:00.000Z' },
        { id: 'dddddddd-0000-4000-8000-000000000008', author: 'Me', body: 'Red', answerTo: 'dddddddd-0000-4000-8000-000000000007', createdAt: '2026-11-02T13:00:00.000Z' }] }),
    row(recordSeed.uuid, 'Copied team record', { createdAt: '2026-11-03T10:00:00.000Z' }),
    // Local text admits what the cloud refuses; the record still moves.
    row('eeeeeeee-0000-4000-8000-000000000005', 'Imported odd one', { status: 'Triage', plan: 'p'.repeat(300), createdAt: '2026-11-04T10:00:00.000Z' }));
  Object.assign(local.items.at(-1), { kind: 'document', bucket: 'library', groupTitle: 'Orders' });
  local.sections = { 'l-aaaaaaaaaaaa': ['Rules', 'Orders'] };
  local.edits.push({ uuid: local.items.at(-1).uuid, comments: [], place: 3, updatedAt: local.items.at(-1).updatedAt });
  writeFileSync(join(work, 'local.json'), JSON.stringify(local));
  assert.ok((await read()).projects.some(p => p.id === 'l-aaaaaaaaaaaa'));

  for (const uuid of [recordSeed.uuid, seedling]) assert.equal((await post('/api/projects', { action: 'next', uuid })).status, 200);
  const place = rank => post('/api/projects', { action: 'order', order: { 'l-aaaaaaaaaaaa': rank } });
  assert.equal((await place(7)).status, 200);
  // Another tab sorts the project while it moves.
  const [move] = await Promise.all([post('/api/projects', { action: 'move', operation: randomUUID(), project: 'l-aaaaaaaaaaaa', team: version }), place(2.5)]);
  assert.equal(move.status, 200, JSON.stringify(move.body));
  const cloudData = await state();
  const garden = Object.values(cloudData.projects).find(p => p.name === 'Garden');
  assert.deepEqual([move.body.id, garden.members, garden.purpose], [`team:${scope}:${garden.id}`, ['m-1'], 'Vegetables']);
  assert.deepEqual([garden.rules, garden.repos], [{ water: { text: 'Water in the evening' } }, { 'example.test/team/garden': { role: 'plans' } }]);
  const moved = Object.values(cloudData.records).filter(r => r.project === garden.id);
  assert.deepEqual(moved.map(r => r.title), ['Order seeds', 'Copied team record', 'Imported odd one']);
  assert.deepEqual([moved[2].status, moved[2].plan.length], ['To do', 200]);
  assert.deepEqual([garden.sections, moved[2].groupTitle, moved[2].place], [['Rules', 'Orders'], 'Orders', 3]);
  const seeds = cloudData.records[seedling];
  assert.equal(seeds.description, `Like this ![seed](/project-media/team/${scope}/${picture})`);
  assert.ok(cloudData.files[picture]);
  assert.deepEqual(seeds.attachments.map(a => a.name), ['Before.png', 'After.png']);
  assert.deepEqual([seeds.status, seeds.assignee, seeds.executor], ['In progress', 'Alex Member', 'Amp']);
  // An agent's note moves as a note, so the next agent still finds the handoff.
  assert.deepEqual(seeds.comments.map(c => [c.body, c.agentActivity]), [['Tomatoes first', false], ['Next: order from the second shop', true], ['Red or yellow?', false], ['Red', false]]);
  // Each keeps the agent and model that wrote it, and what a person wrote names none.
  assert.deepEqual(seeds.comments.map(c => [c.client, c.executor]), [[null, null], ['Amp', 'Amp · Claude Opus 5.6'], ['Amp', null], [null, null]]);
  // The project stands where the person last put it in the list.
  assert.equal(cloudData.order[garden.id], 2.5);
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

test('one list holds local and team projects in the order the person drags them to, and groups keep the rest', {
  skip: !process.env.PLAYWRIGHT_CORE && 'Set PLAYWRIGHT_CORE to run Chromium',
}, async t => {
  const [scope, { version }] = Object.entries((await read()).workspaces)[0], team = { team: version };
  const write = async body => { const { status, body: answer } = await post('/api/projects', { operation: randomUUID(), uuid: randomUUID(), ...body }); assert.equal(status, 200, JSON.stringify(answer)); return answer; };
  const before = await read(), id = {};
  for (const [name, where] of [['Quiet'], ['Blog', team], ['Themes', team], ['Icons', team], ['Fonts', team]]) {
    ({ id: id[name] } = await write({ action: 'project', name, ...where, ...(where && { members: null }) }));
    if (where) await write({ action: 'create', project: id[name], kind: 'task', title: 'Work on ' + name, ...where });
  }
  // Whatever the other tests left stays under More. These start unsorted, and Personal has a task in Next.
  for (const where of [undefined, team]) {
    const others = before.projects.filter(p => !p.scope === !where);
    await write({ action: 'order', order: Object.fromEntries(others.map(p => [p.id, p.id === 'personal' ? null : 'more'])), ...where });
  }
  const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE);
  const browser = await launch(chromium, cookie);
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
  page.setDefaultTimeout(5000);
  await page.addInitScript(() => { if (!localStorage.getItem('oner:side')) localStorage.setItem('oner:side', '260'); });
  const nav = page.getByRole('navigation', { name: 'Projects' }), row = name => nav.locator(`:is([data-project],[data-group])[aria-label^="${name}"]`), more = nav.getByRole('button', { name: /^\d+ more/ });
  // The projects outside groups, then the groups. What an open one holds is read apart.
  const list = async () => (await nav.locator('[data-project],[data-group]').evaluateAll(all => all.filter(e => !e.closest('[role=group]')).map(e => e.getAttribute('aria-label').split(',')[0]))).join(' ');
  const until = async (check, what) => { let last; for (let i = 0; i < 100; i++) { try { await check(); return; } catch (error) { last = error; } await new Promise(done => setTimeout(done, 30)); } throw new Error(what, { cause: last }); };
  const lists = (names, what = names) => until(async () => assert.equal(await list(), names), what);
  // Drops at a part of the target's height, after resting there.
  const drag = async (from, to, part, rest = 0) => {
    const [a, b] = [await from.boundingBox(), await to.boundingBox()], [x, y] = [b.x + 20, b.y + b.height * part];
    await page.mouse.move(a.x + 20, a.y + 20);
    await page.mouse.down();
    await page.mouse.move(x, y, { steps: 5 });
    for (let at = 0; at <= rest; at += 50) { await page.waitForTimeout(50); await page.mouse.move(x + at / 50 % 2, y); }
    await page.mouse.up();
  };
  const menu = async (name, ...path) => { await row(name).click({ button: 'right' }); for (const label of path) await page.getByRole(page.viewportSize().width <= 760 ? 'button' : 'menuitem', { name: label, exact: true }).click(); };
  const open = async () => { await page.goto(url('/')); await row('Personal').waitFor(); };
  const toast = page.locator('.o-toast:visible'), places = async (...ids) => { const { order } = await read(); return ids.map(id => order[id]); };
  const settings = page.getByRole('dialog', { name: 'Group settings' });
  const word = settings.getByRole('textbox', { name: 'Group name' });
  const saved = settings.getByRole('button', { name: 'Save changes', disabled: true });
  // A lock marks what only this person sees, not what they share with some of the team.
  for (const [name, members] of [['Blog', []], ['Icons', ['m-2']]]) await write({ action: 'access', project: id[name], members, ...team });
  await open();
  await until(async () => assert.deepEqual(await nav.locator('[data-project]:has(.o-lock)').evaluateAll(all => all.map(e => e.getAttribute('aria-label'))), ['Blog']), 'the lock');
  for (const name of ['Blog', 'Icons']) await write({ action: 'access', project: id[name], members: null, ...team });
  await open();
  // Until the first move the list sorts itself: what is next, then the last changed.
  await lists('Personal Fonts Icons Themes Blog');
  // Hiding one is a first move as well: the rest stays as it stands. Undo lets the list sort itself again.
  await menu('Blog', 'Keep under More');
  await lists('Personal Fonts Icons Themes');
  await until(async () => assert.deepEqual(await places('personal', id.Fonts, id.Icons, id.Themes, id.Blog), [1, 2, 3, 4, 'more']), 'the rest keeps its places');
  await toast.getByRole('button', { name: 'Undo' }).click();
  await lists('Personal Fonts Icons Themes Blog');
  await until(async () => assert.deepEqual((await places('personal', id.Fonts, id.Icons, id.Themes, id.Blog)).filter(Boolean), []), 'nothing is placed');

  // Each store keeps its own places, and what lay under More is kept there.
  await drag(row('Blog'), row('Fonts'), .1);
  await lists('Personal Blog Fonts Icons Themes');
  // Blog is the one they moved. The others of the team only stand still, until the team has an order.
  const bare = name => id[name].split(':').at(-1);
  await until(async () => { const { order, standing } = await state();
    assert.deepEqual([order[bare('Themes')], ['Blog', 'Fonts', 'Icons', 'Themes'].map(name => !!standing[bare(name)])], [4, [false, true, true, true]]); }, 'the cloud keeps its places');
  await until(async () => assert.deepEqual(await places('personal', id.Quiet), [1, 'more']), 'this computer keeps its places');
  assert.equal(Object.keys((await state()).order).some(key => key === 'personal' || key.startsWith('l-')), false);

  // A project dropped on another in passing lands beside it; one that rests there makes a group with it.
  await drag(row('Blog'), row('Icons'), .45);
  await lists('Personal Fonts Blog Icons Themes');
  await drag(row('Themes'), row('Fonts'), .5, 500);
  await lists('Personal Blog Icons New group');
  assert.equal(await page.evaluate(() => getSelection().toString()), 'New group');
  await page.keyboard.type('Looks');
  // A click beside the settings keeps them open while they hold words that are not saved.
  await page.mouse.click(900, 700);
  assert.equal(await word.inputValue(), 'Looks');
  await word.press('Enter');
  await lists('Personal Blog Icons Looks');
  await saved.waitFor();
  await page.keyboard.press('Escape');
  const focused = name => until(async () => assert.equal(await row(name).evaluate(e => e === document.activeElement), true), 'the focus is on ' + name);
  await focused('Looks');
  await until(async () => assert.deepEqual((await read()).groups.map(g => [g.name, g.scope]), [['Looks', scope]]), 'the group is saved');
  // Every place in the rail is the same square, those of an open group between two gaps. A folded group has none.
  const side = async width => { await page.evaluate(width => localStorage.setItem('oner:side', width), width); await page.reload(); await row('Blog').waitFor(); };
  await side('64');
  const measure = () => nav.locator('.o-proj').evaluateAll(all => all.slice(1).map(e => { const { x, y, width, height } = e.getBoundingClientRect(); return [x, y, width, height]; })), squares = await measure();
  const gap = squares[3][1] - squares[2][1] - 42;
  assert.ok(gap > 4 && gap < 24, 'a gap before the group: ' + gap);
  assert.deepEqual(squares, squares.map((_, i) => [squares[0][0], squares[0][1] + 42 * i + (i > 2 ? gap : 0) + (i > 4 ? gap : 0), 40, 40]));
  const fold = async open => page.evaluate(open => { for (const key of Object.keys(localStorage)) if (key.startsWith('oner:group:')) localStorage.setItem(key, open); }, open);
  await fold('');
  await side('64');
  assert.deepEqual(await measure(), [0, 1, 2, 3, 4].map(i => [squares[0][0], squares[0][1] + 42 * i, 40, 40]));
  await fold('open');
  await side('260');

  // A local project stays out of a team's group, a team one goes in, and Undo takes it back.
  await drag(row('Personal'), row('Looks'), .6, 500);
  await lists('Personal Blog Icons Looks');
  await drag(row('Icons'), row('Looks'), .5);
  await lists('Personal Blog Looks');
  await toast.getByText('Moved to Looks').waitFor();
  await toast.getByRole('button', { name: 'Undo' }).click();
  await lists('Personal Blog Icons Looks');
  await menu('Icons', 'Move to group', 'Looks');
  await lists('Personal Blog Looks');
  await focused('Icons');
  // An open group holds its projects under its name, sorted there.
  const inside = nav.getByRole('group', { name: 'Looks' }), names = () => inside.locator('[data-project]').evaluateAll(all => all.map(e => e.getAttribute('aria-label')).join(' '));
  assert.equal(await names(), 'Fonts Themes Icons');
  await drag(inside.locator('[data-project]').last(), inside.locator('[data-project]').first(), .1);
  await until(async () => assert.equal(await names(), 'Icons Fonts Themes'), 'sorted in the group');
  await drag(inside.locator('[data-project]').last(), row('Personal'), .9);
  await lists('Personal Themes Blog Looks');

  // Out of sight is still heard of: More has the mark of what waits in a project under it.
  await drag(row('Themes'), more, .5);
  await lists('Personal Blog Looks');
  await until(async () => assert.equal((await read()).order[id.Themes], 'more'), 'kept under More');
  const work = (await read()).items.find(i => i.title === 'Work on Themes');
  await write({ action: 'edit', uuid: work.uuid, project: id.Themes, before: { status: 'To do' }, changes: { status: 'Needs decision' }, ...team });
  await row('Blog').focus();
  await page.keyboard.press('Alt+ArrowUp');
  await lists('Blog Personal Looks');
  assert.equal(await row('Blog').evaluate(e => e === document.activeElement), true);
  await until(async () => assert.equal((await read()).order[id.Blog] < (await read()).order.personal, true), 'the keyboard sorts too');
  await open();
  await lists('Blog Personal Looks', 'the same after a reload');
  assert.equal(await more.getByRole('img').getAttribute('aria-label'), '1 waiting on you');

  // The list and the group are the person's own until they, the owner, set them for the team. Then nothing in it is theirs alone.
  await menu('Looks', 'Group settings');
  await settings.getByText('Only you see it until you set your order for the team').waitFor();
  assert.equal(await settings.getByRole('button', { name: 'Add a rule' }).count(), 0);
  await page.keyboard.press('Escape');
  const tools = async (...path) => { await page.getByRole('button', { name: 'Settings and tools' }).click(); for (const label of path) await page.getByRole('menuitem', { name: label, exact: true }).click(); };
  await tools('Set my order for the team');
  const ask = page.getByRole('dialog', { name: 'Set my order for the team' });
  // Refused, it says why and stays where the person can try again.
  const set = ask.getByRole('button', { name: 'Set for the team' });
  await page.route('**/api/projects', route => route.request().postDataJSON()?.share ? route.fulfill({ status: 409, json: { error: 'Try again later' } }) : route.fallback());
  await set.click();
  await ask.getByText('Try again later').waitFor();
  assert.equal(await set.evaluate(e => e === document.activeElement), true);
  await page.unrouteAll();
  await set.click();
  await toast.getByText('Everyone starts from this order now').waitFor();
  await ask.waitFor({ state: 'detached' });
  await lists('Blog Personal Looks');
  const all = (await read()).projects.filter(p => p.scope), kept = await state();
  assert.deepEqual([Object.keys(kept.order), Object.keys(kept.places), all.filter(p => p.group !== (p.teamGroup ?? undefined)).length], [[], [], 0]);
  assert.deepEqual([id.Blog, id.Themes].map(at => typeof kept.teamOrder[at.split(':').at(-1)]), ['number', 'string']);
  await tools();
  await page.getByRole('menuitem', { name: 'Refresh team projects' }).waitFor();
  assert.equal(await page.getByRole('menuitem', { name: /order/ }).count(), 0);
  await page.keyboard.press('Escape');
  // What a group says holds for its projects, and their details show it.
  await menu('Looks', 'Group settings');
  await settings.getByRole('button', { name: 'Add a rule' }).click();
  await settings.getByRole('textbox', { name: 'Rule' }).fill('Test on a phone');
  await page.mouse.click(900, 700);
  await settings.getByRole('checkbox', { name: 'Required' }).check();
  await settings.getByRole('button', { name: 'Save', exact: true }).click();
  await settings.getByText('Test on a phone').waitFor();
  await until(async () => assert.deepEqual((await read()).groups.map(g => Object.values(g.rules)), [[{ text: 'Test on a phone', mandatory: true }]]), 'the rule is saved');
  // Required alone is a change too, and a click beside the settings keeps it.
  await settings.getByRole('button', { name: /Test on a phone/ }).click();
  await settings.getByRole('checkbox', { name: 'Required' }).uncheck();
  await page.mouse.click(900, 700);
  assert.equal(await settings.getByRole('checkbox', { name: 'Required' }).isChecked(), false);
  await settings.getByRole('button', { name: 'Cancel' }).click();
  // A teammate's change to the rule is not the person's: the form nobody typed in closes.
  await settings.getByRole('button', { name: /Test on a phone/ }).click();
  const [{ id: looks, rules }] = (await read()).groups, [[key, rule]] = Object.entries(rules);
  await write({ action: 'group', id: looks, rules: { [key]: { ...rule, mandatory: false } }, ...team });
  await Promise.all([page.waitForResponse(answer => answer.request().method() === 'GET' && answer.url().endsWith('/api/projects') && answer.ok()), page.evaluate(() => dispatchEvent(new Event('focus')))]);
  await page.mouse.click(900, 700);
  await settings.waitFor({ state: 'detached' });
  await menu('Looks', 'Group settings');
  // A teammate changes one thing while the person has the form open for another, and both stay.
  const rename = async name => { await word.fill(name); await settings.getByRole('button', { name: 'Save changes' }).click(); await saved.waitFor(); await row(name).waitFor(); };
  const groupPurpose = settings.getByRole('textbox', { name: 'What these projects are for' });
  assert.equal(await groupPurpose.inputValue(), '');
  await write({ action: 'group', id: looks, description: 'Type and icons', ...team });
  await t.test('the open group form shows the teammate’s change to an untouched field', async () => {
    const [update] = await Promise.all([page.waitForResponse(answer => answer.request().method() === 'GET' && answer.url().endsWith('/api/projects') && answer.ok()), page.evaluate(() => dispatchEvent(new Event('focus')))]);
    assert.equal((await update.json()).groups.find(g => g.id === looks).description, 'Type and icons');
    await until(async () => assert.equal(await groupPurpose.inputValue(), 'Type and icons'), 'the purpose in the form');
  });
  await rename('Looks 2');
  await until(async () => assert.deepEqual((await read()).groups.map(g => [g.name, g.description]), [['Looks 2', 'Type and icons']]), 'both changes stay');
  await rename('Looks');
  await page.keyboard.press('Escape');
  await inside.getByRole('link', { name: 'Fonts' }).click();
  await page.getByRole('complementary', { name: 'Details' }).getByRole('button', { name: 'Rules for agents' }).click();
  const guidance = page.getByRole('dialog', { name: 'Rules for agents' });
  await guidance.getByRole('heading', { name: 'From Looks' }).waitFor();
  await guidance.getByText('Type and icons').waitFor();
  await guidance.getByText('Test on a phone').waitFor();
  // Undo shows on the page also when the person has been away from it since.
  await guidance.getByRole('button', { name: 'Add a rule' }).click();
  await guidance.getByRole('textbox', { name: 'Rule' }).fill('Check the licence');
  await guidance.getByRole('button', { name: 'Save', exact: true }).click();
  await guidance.getByRole('button', { name: 'Check the licence' }).click();
  await guidance.getByRole('button', { name: 'Remove' }).click();
  await toast.getByText('Rule removed').waitFor();
  await page.keyboard.press('Escape');
  await row('Blog').click();
  await Promise.all([page.waitForResponse(answer => answer.url().includes('/api/workspace?project=')), page.goBack()]);
  await toast.getByRole('button', { name: 'Undo' }).click();
  await page.getByRole('complementary', { name: 'Details' }).getByRole('button', { name: /^Rules for agents ?2$/ }).click();
  await guidance.getByText('Check the licence').waitFor();
  await page.keyboard.press('Escape');

  // A refused move goes back whole and says why; a deleted group leaves its projects in its place.
  const { order: stood } = await read();
  await page.route('**/api/projects', route => route.request().postDataJSON()?.action === 'regroup' ? route.fulfill({ status: 409, json: { error: 'Try again later' } }) : route.fallback());
  await drag(row('Blog'), row('Looks'), .5);
  await toast.getByText('Try again later').waitFor();
  await lists('Blog Personal Looks');
  assert.deepEqual((await read()).order, stood);
  await page.unrouteAll();
  // When only the place is refused, the project has moved, and the message says so.
  await page.route('**/api/projects', route => route.request().postDataJSON()?.action === 'order' ? route.fulfill({ status: 409, json: { error: 'Try again later' } }) : route.fallback());
  await menu('Blog', 'Move to group', 'Looks');
  await toast.getByText('Only a part of this was saved. Try again later').waitFor();
  await lists('Personal Looks');
  await page.unrouteAll();
  await write({ action: 'regroup', project: id.Blog, group: null, ...team });
  await page.evaluate(() => dispatchEvent(new Event('focus')));
  await lists('Blog Personal Looks');
  // A project only this person keeps in the group. A refused deletion says why, though its form went away with the group.
  await menu('Blog', 'Move to group', 'Looks');
  await lists('Personal Looks');
  await until(async () => assert.equal((await state()).places[id.Blog.split(':').at(-1)] !== undefined, true), 'kept there');
  const { teamOrder: stands, order: { personal } } = await read();
  let refuse;
  await page.route('**/api/projects', async route => { if (!route.request().postDataJSON()?.remove) return route.fallback(); await new Promise(done => { refuse = done; }); return route.fulfill({ status: 409, json: { error: 'The group is in use' } }); });
  // Whoever writes on meanwhile keeps the keyboard; whoever waits finds it where it was.
  const fresh = page.getByRole('textbox', { name: 'New record' });
  for (const words of ['Half a thought', '']) {
    refuse = undefined;
    await menu('Looks', 'Group settings');
    await settings.getByRole('button', { name: 'Delete group' }).click();
    await settings.getByRole('button', { name: 'Delete', exact: true }).click();
    await until(async () => assert.ok(refuse), 'the deletion is on its way');
    if (words) { await fresh.click(); await page.keyboard.type('Half'); }
    refuse();
    await toast.getByText('The group is in use').waitFor();
    await lists('Personal Looks');
    if (words) { await page.keyboard.type(' a thought'); assert.equal(await fresh.inputValue(), words); await fresh.fill(''); }
  }
  await page.unrouteAll();
  await until(async () => assert.equal(await page.evaluate(() => document.activeElement.textContent), 'Delete group'), 'the keyboard is back at the button');
  await page.keyboard.press('Enter');
  await settings.getByRole('button', { name: 'Delete', exact: true }).click();
  await lists('Personal Icons Fonts Blog');
  await focused('Icons');
  await until(async () => { const { order, groups } = await read(), at = ['personal', id.Icons, id.Fonts, id.Blog].map(one => order[one]);
    assert.deepEqual([groups, at, at[0]], [[], at.toSorted((a, b) => a - b), personal]); }, 'the group is deleted, and the others keep their places');
  // It was the team's, so its projects take its place for everyone. Where the person kept another one stays their own.
  const { teamOrder: everyone } = await read();
  assert.deepEqual([stands[looks] - .001 < everyone[id.Icons], everyone[id.Icons] < everyone[id.Fonts], everyone[id.Fonts] < stands[looks], everyone[id.Blog]], [true, true, true, stands[id.Blog]]);
  await open();
  await lists('Personal Icons Fonts Blog');

  // A group made from the menu asks for its name at once, and Undo takes it back.
  await menu('Blog', 'Move to group', 'New group');
  await page.locator('.menu').first().waitFor({ state: 'detached' });
  await page.keyboard.type('Alone');
  await page.keyboard.press('Enter');
  await lists('Personal Icons Fonts Alone');
  await saved.waitFor();
  await page.keyboard.press('Escape');
  await toast.getByRole('button', { name: 'Undo' }).click();
  await lists('Personal Icons Fonts Blog');

  // Words that are not saved keep the settings that hold them, whatever other group is made or opened.
  await menu('Blog', 'Move to group', 'New group');
  await page.locator('.menu').first().waitFor({ state: 'detached' });
  await page.keyboard.type('First');
  await page.keyboard.press('Enter');
  await saved.waitFor();
  await word.fill('First of all');
  await menu('Fonts', 'Move to group', 'New group');
  await lists('Personal Icons New group First');
  assert.equal(await word.inputValue(), 'First of all');
  await menu('New group', 'Group settings');
  await toast.getByText('Unsaved changes in First').waitFor();
  assert.equal(await word.inputValue(), 'First of all');
  // The menu gives the focus to the place a project went to, also beside the settings of another group.
  await menu('Personal', 'Keep under More');
  await until(async () => assert.equal(await more.evaluate(e => e === document.activeElement), true), 'the focus is on More');
  await toast.getByRole('button', { name: 'Undo' }).click();
  await lists('Personal Icons New group First');
  await word.press('Enter');
  await lists('Personal Icons New group First of all');
  await saved.waitFor();
  await page.keyboard.press('Escape');
  for (const [name, left] of [['First of all', 'Personal Icons Blog New group'], ['New group', 'Personal Icons Fonts Blog']]) {
    await menu(name, 'Group settings');
    await settings.getByRole('button', { name: 'Delete group' }).click();
    await settings.getByRole('button', { name: 'Delete', exact: true }).click();
    await lists(left);
  }

  // A click into a field while a menu is open leaves the focus there, also once the menu has faded out.
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  for (const from of [row('Blog'), page.locator('.o-row').first()]) {
    await from.click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Copy link' }).waitFor();
    await page.getByPlaceholder('Add a task…').click();
    await page.locator('.menu').first().waitFor({ state: 'detached' });
    assert.equal(await page.evaluate(() => document.activeElement.placeholder), 'Add a task…');
  }
  await page.emulateMedia({ reducedMotion: 'reduce' });

  // On a phone the message lies over the open list, so Undo is in reach.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: 'Projects', exact: true }).click();
  await menu('Fonts', 'Keep under More');
  await lists('Personal Icons Blog');
  await toast.getByRole('button', { name: 'Undo' }).click();
  await lists('Personal Icons Fonts Blog');
  // It is there too over the settings of a new group, whole and within the screen.
  await page.setViewportSize({ width: 390, height: 600 });
  await menu('Fonts', 'Move to group', 'New group');
  await toast.getByText('Group made').waitFor();
  const card = settings.locator('.o-setup');
  const said = await toast.boundingBox(), form = await card.boundingBox(), save = await saved.boundingBox();
  assert.ok(save.y + save.height <= form.y + form.height, 'the whole Save is in sight: ' + JSON.stringify([save, form]));
  assert.deepEqual([said.x >= 10, said.x + said.width <= 380, said.y >= 0 && said.y + said.height <= form.y, await toast.locator('span').evaluate(e => e.scrollWidth <= e.clientWidth)], [true, true, true, true], JSON.stringify([said, form]));
  // A tap beside the list leaves it open under words that are not saved.
  await word.fill('Draft');
  await page.mouse.click(385, 10);
  assert.equal(await page.locator('.o-left[data-open]').count(), 1);
  await toast.getByRole('button', { name: 'Undo' }).click();
  await lists('Personal Icons Fonts Blog');
  // A refused deletion says more, and the settings that come back leave all of it in sight.
  await menu('Fonts', 'Move to group', 'New group');
  await word.fill('Open source packages our plugins and themes are built on');
  await page.keyboard.press('Enter');
  await saved.waitFor();
  await page.keyboard.press('Escape');
  await menu('Blog', 'Move to group', 'Open source packages our plugins and themes are built on');
  await toast.getByText('Moved to Open source').waitFor();
  await page.route('**/api/projects', route => route.request().postDataJSON()?.remove ? route.fulfill({ status: 409, json: { error: 'The group is in use by somebody else, so it was not deleted' } }) : route.fallback());
  await menu('Open source', 'Group settings');
  await settings.getByRole('button', { name: 'Delete group' }).click();
  await settings.getByRole('button', { name: 'Delete', exact: true }).click();
  await toast.getByText('it was not deleted. Moved to Open source').waitFor();
  await settings.waitFor();
  // A phone that is turned makes the message taller while it is there, and the group can stand last in a long list.
  for (const [width, height, before] of [[390, 600, 0], [320, 568, 0], [320, 568, 600]]) {
    await page.setViewportSize({ width, height });
    await page.locator('.o-left nav').evaluate((list, before) => { list.style.paddingTop = before ? before + 'px' : ''; }, before);
    await page.locator('.o-left [data-group][aria-label^="Open source"]').evaluate(line => line.scrollIntoView({ block: 'end' }));
    await until(async () => { const [box, form, cross] = [await toast.boundingBox(), await card.boundingBox(), await settings.locator('.o-caption button').boundingBox()];
      assert.ok(box.height > 62 && box.y >= 0 && box.x + box.width <= cross.x && box.y + box.height < form.y + form.height && form.y + form.height <= height, JSON.stringify([width, height, before, box, form, cross])); }, 'the message is whole and leaves the cross free');
  }
  await page.locator('.o-left nav').evaluate(list => { list.style.paddingTop = ''; });
  await page.unrouteAll();
  await toast.getByRole('button', { name: 'Undo' }).click();
  await page.keyboard.press('Escape');
  await lists('Personal Icons Blog Open source packages our plugins and themes are built on');
  await menu('Open source', 'Group settings');
  await settings.getByRole('button', { name: 'Delete group' }).click();
  await settings.getByRole('button', { name: 'Delete', exact: true }).click();
  await lists('Personal Icons Fonts Blog');

  // Words that are not saved keep a project's details open under a tap on a link beside them.
  const touch = await browser.newPage({ viewport: { width: 1280, height: 768 }, hasTouch: true, isMobile: true, reducedMotion: 'no-preference' }), asked = [];
  touch.on('dialog', dialog => { asked.push(dialog.type()); return dialog.accept(); });
  await touch.goto(url('/project/' + id.Quiet));
  const details = touch.getByRole('complementary', { name: 'Details' });
  await details.getByRole('button', { name: 'Project settings' }).tap();
  const purpose = details.getByRole('textbox', { name: 'What it is for' });
  await purpose.fill('Not saved');
  await touch.getByRole('link', { name: 'Backlog' }).tap();
  await touch.getByText('Unsaved changes in Quiet').waitFor();
  assert.equal(await purpose.inputValue(), 'Not saved');
  await details.getByRole('button', { name: 'Cancel' }).tap();
  await touch.getByRole('link', { name: 'Backlog' }).tap();
  await touch.waitForURL('**/backlog');
  assert.deepEqual(asked, []);
});

test('a member starts from the team’s order and keeps only what they change', {
  skip: !process.env.PLAYWRIGHT_CORE && 'Set PLAYWRIGHT_CORE to run Chromium',
}, async t => {
  const { projects: others, workspaces } = await read(), [{ version: team }] = Object.values(workspaces), id = {};
  const write = async body => { const { status, body: answer } = await post('/api/projects', { operation: randomUUID(), uuid: randomUUID(), ...body }); assert.equal(status, 200, JSON.stringify(answer)); return answer; };
  const away = test => Object.fromEntries(others.filter(p => !p.scope === test).map(p => [p.id, 'more']));
  await write({ action: 'order', order: away(true) });
  await write({ action: 'order', reset: true, team });
  for (const name of ['Ash', 'Birch', 'Cedar', 'Date', 'Elm', 'Fig']) ({ id: id[name] } = await write({ action: 'project', name, members: null, team }));
  ({ id: id.Trees } = await write({ action: 'group', name: 'Trees', projects: [id.Elm, id.Fig], team }));
  const order = { ...away(false), [id.Ash]: 1, [id.Birch]: 2, [id.Cedar]: 3, [id.Trees]: 4, [id.Elm]: 4.1, [id.Fig]: 4.2, [id.Date]: 5 };
  await write({ action: 'order', share: true, order, groups: { [id.Elm]: id.Trees, [id.Fig]: id.Trees }, team });
  await write({ action: 'group', id: id.Trees, rules: { water: { text: 'Water it first' } }, team });
  await fetch(cloudUrl + '/__owner?id=m-2');
  t.after(() => fetch(cloudUrl + '/__owner?id=m-1'));
  const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE), browser = await launch(chromium, cookie);
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
  page.setDefaultTimeout(5000);
  await page.addInitScript(() => localStorage.setItem('oner:side', '260'));
  await page.goto(url('/'));
  const nav = page.getByRole('navigation', { name: 'Projects' }), toast = page.locator('.o-toast'), settings = page.getByRole('dialog', { name: 'Group settings' });
  const row = name => nav.locator(`:is([data-project],[data-group])[aria-label^="${name}"]`);
  const menu = async (name, ...path) => { await row(name).click({ button: 'right' }); for (const label of path) await page.getByRole('menuitem', { name: label, exact: true }).click(); };
  const until = async (check, what) => { let last; for (let i = 0; i < 100; i++) { try { await check(); return; } catch (error) { last = error; } await new Promise(done => setTimeout(done, 30)); } throw new Error(what, { cause: last }); };
  const lists = names => until(async () => assert.equal((await nav.locator('[data-project],[data-group]').evaluateAll(all => all.map(e => e.getAttribute('aria-label').split(',')[0]))).join(' '), names), names);
  // What the cloud keeps for this member alone: places in the order, and projects in another group than the team's.
  const names = Object.fromEntries(Object.entries(id).map(([name, one]) => [one.split(':').at(-1), name]));
  const own = (ranks, homes = {}) => until(async () => { const kept = await state();
    assert.deepEqual([Object.fromEntries(Object.entries(kept.order).map(([one, rank]) => [names[one], rank])), Object.fromEntries(Object.entries(kept.places).map(([one, group]) => [names[one] ?? one, group && (names[group] ?? kept.groups[group].name)]))], [ranks, homes]); }, 'kept: ' + JSON.stringify([ranks, homes]));
  await lists('Ash Birch Cedar Date Trees');
  await own({});

  // One moved project is one place of their own, and Undo leaves none.
  await menu('Date', 'Move up');
  await lists('Ash Birch Date Cedar Trees');
  await own({ Date: 2.5 });
  await menu('Date', 'Keep under More');
  await lists('Ash Birch Cedar Trees');
  await toast.getByRole('button', { name: 'Undo' }).click();
  await lists('Ash Birch Date Cedar Trees');
  await own({ Date: 2.5 });
  // What followed the team follows it after Undo too, also when its owner has moved it meanwhile.
  const owner = member => fetch(cloudUrl + '/__owner?id=' + member);
  await menu('Cedar', 'Keep under More');
  await toast.getByRole('button', { name: 'Undo' }).waitFor();
  await owner('m-1');
  await write({ action: 'order', share: true, order: { [id.Cedar]: 3.2 }, groups: {}, team });
  await owner('m-2');
  await toast.getByRole('button', { name: 'Undo' }).click();
  await lists('Ash Birch Date Cedar Trees');
  await own({ Date: 2.5 });
  await owner('m-1');
  await write({ action: 'order', share: true, order: { [id.Cedar]: 3 }, groups: {}, team });
  await owner('m-2');
  // The team's order moved under it: at the same place as another, it still goes where it is put, and only it is theirs.
  await write({ action: 'order', order: { [id.Date]: 3 }, team });
  await page.reload();
  await lists('Ash Birch Cedar Date Trees');
  await menu('Ash', 'Move down');
  await lists('Birch Ash Cedar Date Trees');
  await own({ Date: 3, Ash: 2.5 });
  await menu('Ash', 'Move down');
  await lists('Birch Cedar Ash Date Trees');
  await until(async () => assert.deepEqual(Object.keys((await state()).order).map(one => names[one]).sort(), ['Ash', 'Date']), 'nobody else is moved');

  // A group of the team says what holds for its projects, and only its owner changes that.
  await menu('Trees', 'Group settings');
  await settings.getByText('Only Robin Member can change it').waitFor();
  await settings.getByText('Water it first').waitFor();
  assert.equal(await settings.getByRole('button').count(), 0);
  await page.keyboard.press('Escape');
  // One that only they keep there does not follow them.
  await menu('Ash', 'Move to group', 'Trees');
  await menu('Trees', 'Group settings');
  await settings.getByText('Not for Ash: only you keep it here.').waitFor();
  await page.keyboard.press('Escape');
  await toast.getByRole('button', { name: 'Undo' }).click();
  await lists('Birch Cedar Ash Date Trees');
  // Out of it in their own list, a project still follows its rules. A new group and its Undo leave it out.
  await row('Trees').click();
  await menu('Elm', 'Take out of Trees');
  await lists('Birch Cedar Ash Date Elm Trees Fig');
  await menu('Elm', 'Move to group', 'New group');
  await lists('Birch Cedar Ash Date Trees Fig New group Elm');
  await page.keyboard.press('Escape');
  await toast.getByRole('button', { name: 'Undo' }).click();
  await lists('Birch Cedar Ash Date Elm Trees Fig');
  await until(async () => assert.equal((await read()).projects.find(p => p.id === id.Elm).group, undefined), 'still out of the group');
  await row('Elm').click();
  await page.getByRole('complementary', { name: 'Details' }).getByRole('button', { name: 'Rules for agents' }).click();
  const guidance = page.getByRole('dialog', { name: 'Rules for agents' });
  await guidance.getByRole('heading', { name: 'From Trees' }).waitFor();
  await guidance.getByText('Water it first').waitFor();
  await page.keyboard.press('Escape');
  // Their own group is theirs to name and delete, and a project of the team's group goes back there.
  await menu('Elm', 'Move to group', 'New group');
  await page.keyboard.type('Later');
  await page.keyboard.press('Enter');
  await settings.getByText('Only you see it', { exact: true }).waitFor();
  const saved = settings.getByRole('button', { name: 'Save changes', disabled: true });
  await saved.waitFor();
  assert.equal(await settings.getByRole('textbox', { name: 'Group name' }).inputValue(), 'Later');
  assert.deepEqual(await settings.getByRole('button').allTextContents(), ['Add logo', 'Save changes', 'Delete group']);
  await settings.getByRole('button', { name: 'Delete group' }).click();
  await settings.getByText('go back to where the team keeps them').waitFor();
  await settings.getByRole('button', { name: 'Delete', exact: true }).click();
  await lists('Birch Cedar Ash Date Trees Elm Fig');
  await until(async () => assert.deepEqual([(await state()).places, (await read()).groups.map(g => g.name)], [{}, ['Trees']]), 'nothing of the group is left');

  // Going back forgets every change and names the groups that go; setting the order for all is not theirs.
  await menu('Fig', 'Move to group', 'New group');
  await page.keyboard.type('Reading');
  await page.keyboard.press('Enter');
  await saved.waitFor();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Settings and tools' }).click();
  await page.getByRole('menuitem', { name: 'Back to the team’s order' }).waitFor();
  assert.equal(await page.getByRole('menuitem', { name: /Set my order/ }).count(), 0);
  await page.getByRole('menuitem', { name: 'Back to the team’s order' }).click();
  const ask = page.getByRole('dialog', { name: 'Back to the team’s order' });
  await ask.getByText('Your group “Reading” is deleted; its projects stay.').waitFor();
  await ask.getByRole('button', { name: 'Go back' }).click();
  await lists('Ash Birch Cedar Date Trees Elm Fig');
  await own({});
  assert.deepEqual((await read()).order.personal, 'more');

  // The owner took a project out for themselves. When they delete its group, everyone still finds each in its place.
  await owner('m-1');
  await page.goto(url('/'));
  await menu('Elm', 'Take out of Trees');
  await menu('Elm', 'Keep under More');
  await lists('Ash Birch Cedar Date Trees Fig');
  await own({ Elm: 'more' }, { Elm: null });
  await menu('Trees', 'Group settings');
  await settings.getByRole('button', { name: 'Delete group' }).click();
  await settings.getByRole('button', { name: 'Delete', exact: true }).click();
  await lists('Ash Birch Cedar Fig Date');
  await own({ Elm: 'more' });
  const everyones = async (...list) => { const { teamOrder } = await read(); return list.map(name => teamOrder[id[name]]); };
  assert.deepEqual(await everyones('Elm', 'Fig'), [4 - 2 ** -19, 4 - 2 ** -20]);

  // Whoever stands still in a group around the one they move there follows the team once it has a place for them.
  for (const name of ['Gum', 'Hop']) ({ id: id[name] } = await write({ action: 'project', name, members: null, team }));
  ({ id: id.Herbs } = await write({ action: 'group', name: 'Herbs', projects: [id.Gum, id.Hop], team }));
  await write({ action: 'order', share: true, order: { [id.Herbs]: 6 }, groups: { [id.Gum]: id.Herbs, [id.Hop]: id.Herbs }, team });
  await page.reload();
  await menu('Ash', 'Move to group', 'Herbs');
  await lists('Birch Cedar Fig Date Herbs');
  const bare = (...list) => list.map(name => id[name].split(':').at(-1)).sort();
  await until(async () => { const { order, standing } = await state();
    assert.deepEqual([Object.keys(order).sort(), Object.keys(standing).sort()], [bare('Elm', 'Ash', 'Gum', 'Hop'), bare('Gum', 'Hop')]); }, 'only the moved one is chosen');
  await page.getByRole('button', { name: 'Settings and tools' }).click();
  await page.getByRole('menuitem', { name: 'Set my order for the team' }).click();
  await page.getByRole('button', { name: 'Set for the team' }).click();
  await toast.getByText('Everyone starts from this order now').waitFor();
  await own({});
  assert.deepEqual((await everyones('Gum', 'Hop', 'Ash', 'Elm')).map(place => typeof place), ['number', 'number', 'number', 'string']);

  // A deleted group shows its projects in their places before the cloud answers, and a move made meanwhile stays where it was put.
  let answer;
  const held = new Promise(done => { answer = done; });
  await page.route('**/api/projects', async route => { if (route.request().postDataJSON()?.remove) await held; await route.fallback(); });
  await menu('Herbs', 'Group settings');
  await settings.getByRole('button', { name: 'Delete group' }).click();
  await settings.getByRole('button', { name: 'Delete', exact: true }).click();
  await lists('Birch Cedar Fig Date Gum Hop Ash');
  await menu('Gum', 'Move down');
  await lists('Birch Cedar Fig Date Hop Gum Ash');
  answer();
  await until(async () => assert.deepEqual([(await read()).groups, Object.keys((await state()).order)], [[], bare('Gum')]), 'both are saved');
  await page.reload();
  await lists('Birch Cedar Fig Date Hop Gum Ash');

  // The owner sorted inside a group for themselves: its projects keep that order in the owner's list when it goes.
  const roots = async (name, ...inside) => { ({ id: id[name] } = await write({ action: 'group', name, projects: inside, team })); names[bare(name)[0]] = name; };
  await roots('Roots', id.Hop, id.Ash, id.Gum);
  await write({ action: 'order', share: true, order: { [id.Roots]: 7, [id.Hop]: 7.1, [id.Ash]: 7.2, [id.Gum]: 7.3 }, groups: Object.fromEntries(['Hop', 'Ash', 'Gum'].map(name => [id[name], id.Roots])), team });
  await page.reload();
  await row('Roots').click();
  await menu('Gum', 'Move up');
  await lists('Birch Cedar Fig Date Roots Hop Gum Ash');
  const drop = async name => { await menu(name, 'Group settings'); await settings.getByRole('button', { name: 'Delete group' }).click(); await settings.getByRole('button', { name: 'Delete', exact: true }).click(); };
  await drop('Roots');
  await until(async () => assert.deepEqual([(await read()).groups, Object.keys((await state()).order).sort()], [[], bare('Hop', 'Gum', 'Ash')]), 'Roots is deleted, and the order in it is kept');
  await page.reload();
  await lists('Birch Cedar Fig Date Hop Gum Ash');

  // A move that is saved only after its group was deleted offers no Undo: there is no group to go back to.
  await roots('Later', id.Fig);
  await write({ action: 'order', order: { [id.Later]: 4 }, team });
  await page.reload();
  await lists('Birch Cedar Date Hop Gum Ash Later');
  let moved;
  const slow = new Promise(done => { moved = done; });
  await page.route('**/api/projects', async route => { if (route.request().postDataJSON()?.action === 'regroup') await slow; await route.fallback(); });
  await menu('Birch', 'Move to group', 'Later');
  await lists('Cedar Date Hop Gum Ash Later');
  await drop('Later');
  await lists('Cedar Fig Birch Date Hop Gum Ash');
  moved();
  await until(async () => assert.deepEqual((await read()).groups, []), 'Later is deleted');
  assert.equal(await toast.getByRole('button', { name: 'Undo' }).count(), 0);
  await lists('Cedar Fig Birch Date Hop Gum Ash');
  await page.unrouteAll();

  // One of their own at the very rank of a team's group stays on its side of the projects that take its place.
  const everyone = async (order, group, ...inside) => {
    await write({ action: 'order', share: true, order: Object.fromEntries(Object.entries(order).map(([name, rank]) => [id[name], rank])), groups: Object.fromEntries(inside.map(name => [id[name], id[group]])), team });
    await write({ action: 'order', reset: true, team });
  };
  await roots('Nook', id.Ash, id.Birch);
  await everyone({ Fig: 1, Nook: 2, Ash: 2.1, Birch: 2.2, Cedar: 9, Date: 3, Hop: 4, Gum: 5, Elm: 'more' }, 'Nook', 'Ash', 'Birch');
  await write({ action: 'order', order: { [id.Cedar]: 2 }, team });
  await page.reload();
  await lists('Fig Cedar Date Hop Gum Nook');
  await drop('Nook');
  await lists('Fig Ash Birch Cedar Date Hop Gum');
  await until(async () => assert.deepEqual((await read()).groups, []), 'Nook is deleted');
  await page.reload();
  await lists('Fig Ash Birch Cedar Date Hop Gum');
  // So does one of this computer that stands closer to the group than Oner Cloud knows.
  await roots('Nook', id.Ash, id.Birch);
  await everyone({ Fig: 1, Nook: 2, Ash: 2.1, Birch: 2.2, Cedar: 9, Date: 3, Hop: 4, Gum: 5, Elm: 'more' }, 'Nook', 'Ash', 'Birch');
  await write({ action: 'order', order: { personal: 2 - 2 ** -21 } });
  await page.reload();
  await lists('Fig Personal Date Hop Gum Cedar Nook');
  await drop('Nook');
  await lists('Fig Personal Ash Birch Date Hop Gum Cedar');
  await until(async () => { const { groups, order } = await read(); assert.deepEqual([groups, order.personal < order[id.Ash]], [[], true]); }, 'Nook is deleted, and Personal made room');
  await page.reload();
  await lists('Fig Personal Ash Birch Date Hop Gum Cedar');
  await write({ action: 'order', order: { personal: 'more' } });
  await write({ action: 'order', order: { [id.Cedar]: 2 }, team });
  // The order set for everyone has no two at one rank, so nobody else finds them another way round.
  await write({ action: 'order', order: { [id.Date]: 4 }, team });
  await page.reload();
  await lists('Fig Ash Birch Cedar Hop Date Gum');
  await page.getByRole('button', { name: 'Settings and tools' }).click();
  await page.getByRole('menuitem', { name: 'Set my order for the team' }).click();
  await page.getByRole('button', { name: 'Set for the team' }).click();
  await toast.getByText('Everyone starts from this order now').waitFor();
  await lists('Fig Ash Birch Cedar Hop Date Gum');
  const ranks = await everyones('Fig', 'Ash', 'Birch', 'Cedar', 'Hop', 'Date', 'Gum');
  assert.deepEqual(ranks, [...new Set(ranks)].sort((a, b) => a - b));

  // The Undo of a slow move is still there when the deletion of its group was refused, or when another group went.
  await roots('Nest', id.Fig);
  await roots('Yard', id.Gum);
  await everyone({ Nest: 1, Ash: 2, Birch: 3, Cedar: 4, Hop: 5, Date: 6, Yard: 7, Fig: 1, Gum: 7 }, 'Nest', 'Fig');
  await everyone({ Yard: 7 }, 'Yard', 'Gum');
  await page.reload();
  await lists('Ash Birch Cedar Hop Date Nest Yard');
  const during = async (deletion, refused) => {
    let saved;
    const slow = new Promise(done => { saved = done; });
    await page.route('**/api/projects', async route => {
      const body = route.request().postDataJSON();
      if (body?.action === 'regroup') await slow;
      return body?.remove && refused ? route.fulfill({ status: 409, json: { error: 'The group is in use' } }) : route.fallback();
    });
    await menu('Birch', 'Move to group', 'Nest');
    await drop(deletion);
    saved();
  };
  await during('Nest', true);
  await toast.getByText('The group is in use. Moved to Nest', { exact: true }).waitFor();
  await lists('Ash Cedar Hop Date Nest Yard');
  // Asked for again, it says the same once.
  await settings.getByRole('button', { name: 'Delete group' }).click();
  await settings.getByRole('button', { name: 'Delete', exact: true }).click();
  await toast.getByText('The group is in use. Moved to Nest', { exact: true }).waitFor();
  await toast.getByRole('button', { name: 'Undo' }).click();
  await lists('Ash Birch Cedar Hop Date Nest Yard');
  await page.keyboard.press('Escape');
  await page.unrouteAll();
  await during('Yard');
  await toast.getByText('Moved to Nest', { exact: true }).waitFor();
  await until(async () => assert.deepEqual((await read()).groups.map(g => g.name), ['Nest']), 'Yard is deleted');
  await toast.getByRole('button', { name: 'Undo' }).click();
  await lists('Ash Birch Cedar Hop Date Gum Nest');
  await own({});
  await page.unrouteAll();

  // Once the group is gone the message offers no Undo, also when the places after it were refused.
  await menu('Birch', 'Move to group', 'Nest');
  await toast.getByText('Moved to Nest', { exact: true }).waitFor();
  await until(async () => assert.equal(Object.keys((await state()).places).length, 1), 'the move is saved');
  await page.route('**/api/projects', route => route.request().postDataJSON()?.action === 'order' ? route.fulfill({ status: 409, json: { error: 'Try again later' } }) : route.fallback());
  await drop('Nest');
  await toast.getByText('Only a part of this was saved. Try again later', { exact: true }).waitFor();
  assert.equal(await toast.getByRole('button', { name: 'Undo' }).count(), 0);
  await page.unrouteAll();
  await until(async () => assert.deepEqual((await read()).groups, []), 'Nest is deleted');
  await roots('Nest', id.Fig);
  // Sorted inside a group that its owner has deleted meanwhile, a project stays where everyone finds it.
  await everyone({ Nest: 1, Fig: 1, Ash: 1.5 }, 'Nest', 'Fig', 'Ash');
  await page.reload();
  await row('Nest').click();
  await lists('Birch Cedar Hop Date Gum Nest Fig Ash');
  await write({ action: 'group', id: id.Nest, remove: true, team });
  await menu('Ash', 'Move up');
  await lists('Fig Ash Birch Cedar Hop Date Gum');
  await own({});

  // A project whose place already fits the group it goes to keeps that place as their own, whatever the team's becomes.
  await everyone({ Fig: 1, Ash: 2, Birch: 3, Cedar: 4 });
  await roots('Den', id.Fig, id.Ash);
  await write({ action: 'order', order: { [id.Den]: .5, [id.Fig]: 1, [id.Ash]: 2 }, team });
  await page.reload();
  await lists('Birch Cedar Hop Date Gum Den');
  await menu('Birch', 'Move to group', 'Den');
  await lists('Cedar Hop Date Gum Den');
  await own({ Den: .5, Fig: 1, Ash: 2, Birch: 3 }, { Fig: 'Den', Ash: 'Den', Birch: 'Den' });
  await toast.getByRole('button', { name: 'Undo' }).click();
  await lists('Birch Cedar Hop Date Gum Den');
  await own({ Den: .5, Fig: 1, Ash: 2 }, { Fig: 'Den', Ash: 'Den' });
});

test('History of a team project shows what was said lately, though a list comes without discussions', {
  skip: !process.env.PLAYWRIGHT_CORE && 'Set PLAYWRIGHT_CORE to run Chromium',
}, async t => {
  const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE), browser = await launch(chromium, cookie);
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  const scope = createHash('sha256').update(cloudUrl).digest('hex'), project = `team:${scope}:${projectSeed.id}`, team = (await read()).workspaces[scope].version;
  const say = text => post('/api/projects', { action: 'comment', uuid: recordSeed.uuid, id: randomUUID(), text, project, team });
  await say('Ready for Monday.');
  const link = page.getByRole('link', { name: 'History' }), said = page.locator('.o-said', { hasText: recordSeed.title });

  // An Oner Cloud from before this leaves History as it was.
  await fetch(`${cloudUrl}/__old?on=1`);
  await page.goto(url('/project/0123456789'));
  await link.click();
  await page.locator('.o-page .o-row, .o-calm').first().waitFor();
  assert.deepEqual([(await read('?comments=1')).comments, await said.count()], [[], 0]);
  await fetch(`${cloudUrl}/__old`);

  // The answer a pointer asked for ahead shows while the page's own is still out.
  await page.goto('about:blank'); // The page so far may still ask, and its request would be held as the first one.
  const held = [];
  let hold = true;
  await page.route('**/api/projects?comments=1', async route => {
    const response = await route.fetch();
    if (hold) await new Promise(go => held.push(go));
    await route.fulfill({ response });
  });
  const asked = async times => { for (let i = 0; held.length < times; i++) { assert.ok(i < 150, 'it was asked for'); await page.waitForTimeout(20); } };
  await page.goto(url('/project/0123456789'));
  await link.hover();
  await asked(1);
  await link.click();
  await asked(2);
  held[0]();
  await said.filter({ hasText: 'Ready for Monday.' }).waitFor();
  const before = await said.count();
  held[1]();
  // What an agent leaves for the next one stays out, and what a person says comes with the next look at the page, also when an older answer comes after it.
  const look = () => page.evaluate(() => dispatchEvent(new Event('focus')));
  await look();
  await asked(3);
  hold = false;
  await fetch(`${cloudUrl}/api/records/${recordSeed.uuid}/comments`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${JSON.parse(readFileSync(join(home, '.oner/cloud/session.json'), 'utf8')).accessToken}` },
    body: JSON.stringify({ operation: randomUUID(), text: 'For the next agent', agentActivity: true }) });
  await say('One more thing.');
  await look();
  await said.filter({ hasText: 'One more thing.' }).waitFor();
  held[2]();
  await page.waitForTimeout(200);
  assert.equal(await said.count(), before + 1);
  // The same words stand on the record once, though they are known from both.
  await said.filter({ hasText: 'One more thing.' }).getByRole('link').click();
  await page.locator('.comment').filter({ hasText: 'One more thing.' }).waitFor();
  await page.goBack();
  await said.filter({ hasText: 'One more thing.' }).waitFor();
  assert.equal(await said.count(), before + 1);
  // The archive shows no talk and asks for none.
  const archive = url('/project/0123456789/archive'), astray = [];
  page.on('request', request => { if (page.url() === archive && request.url().includes('comments=')) astray.push(request.url()); });
  await page.goto(archive);
  await page.locator('.o-page .o-row, .o-calm').first().waitFor();
  assert.deepEqual(astray, []);
});

test('one name and avatar, set in Settings, show on team and personal work and replace the old ones', {
  skip: !process.env.PLAYWRIGHT_CORE && 'Set PLAYWRIGHT_CORE to run Chromium',
}, async t => {
  const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE), browser = await launch(chromium, cookie);
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  const scope = createHash('sha256').update(cloudUrl).digest('hex'), team = { ...(await read()).workspaces[scope] };
  const project = `team:${scope}:${projectSeed.id}`, mine = 'bbbbbbbb-0000-4000-8000-000000000002';
  await post('/api/projects', { action: 'edit', uuid: recordSeed.uuid, project, team: team.version,
    before: { assignee: (await state()).records[recordSeed.uuid].assignee }, changes: { assignee: team.writer } });
  await post('/api/projects', { action: 'comment', uuid: recordSeed.uuid, id: randomUUID(), text: 'On it.', project, team: team.version });
  await post('/api/projects', { action: 'comment', uuid: mine, id: randomUUID(), text: 'Mine too.' });
  const people = async () => { const data = await read(); return { me: data.me, team: data.workspaces[scope].people, local: data.people, avatars: Object.keys(data.workspaces[scope].avatars), avatar: data.avatar?.src }; };
  const name = page.getByRole('textbox', { name: 'Your name' }), bearer = () => JSON.parse(readFileSync(join(home, '.oner/cloud/session.json'), 'utf8')).accessToken;
  const rename = async to => { await name.fill(to); await name.press('Enter'); };

  // An avatar this computer had before the account had one becomes the account's without a word from the person.
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
  const { panelId } = await (await fetch(url('/api/panel'))).json();
  const local = await fetch(url('/api/projects'), { method: 'POST', headers: { 'X-Token': token, 'X-Profile': panelId, 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'avatar', project: 'personal', uuid: randomUUID(), operation: randomUUID(), previous: null, image: png }) });
  assert.equal(local.status, 200);
  const before = await people();
  assert.deepEqual([before.me, before.avatars], [team.writer, [team.writer]]);

  // A click on the avatar asks for a file, and the picture saves with nothing more to press.
  await page.goto(url('/settings'));
  const picture = async () => (await read()).workspaces[scope].avatars[team.writer].src, first = await picture();
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: 'Change avatar' }).click()]);
  await chooser.setFiles(resolve('desktop/icon.png'));
  await page.waitForFunction(src => !document.querySelector('.o-me img')?.src.endsWith(src), first);
  await page.locator('.own-avatar[aria-busy=false]').waitFor();
  assert.notEqual(await picture(), first);
  await chooser.setFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('no') });
  await page.getByText('Choose a PNG, JPEG or WebP up to 10 MiB.').waitFor();

  await rename('Robin Member');
  await page.getByText('Someone else here is already called Robin Member').waitFor();
  assert.equal((await people()).me, team.writer);
  await rename('Alexa');
  await page.locator('.o-me').getByText('Alexa').waitFor({ state: 'attached' });
  assert.deepEqual({ ...await people(), avatar: undefined }, { me: 'Alexa', team: ['Alexa', 'Robin Member'], local: ['Alexa'], avatars: ['Alexa'], avatar: undefined });
  await page.locator('.o-me img').waitFor({ state: 'attached' });
  for (const [path, said] of [[`/task/${recordSeed.id}`, 'On it.'], ['/local/task/ON-1', 'Mine too.']]) {
    await page.goto(url(path + '#discussion'));
    await page.getByRole('button', { name: 'Search discussion' }).click();
    await page.getByRole('searchbox', { name: 'Search discussion' }).fill(said);
    const comment = page.locator('.comment').filter({ hasText: said }).last();
    await comment.getByText('Alexa').waitFor();
    await comment.locator('img.initial').waitFor();
  }

  await page.goto(url('/settings'));
  await page.getByRole('textbox', { name: 'Add a person' }).fill('Sam');
  await page.getByRole('textbox', { name: 'Add a person' }).press('Enter');
  await page.getByRole('button', { name: 'Remove Sam' }).waitFor();
  await name.fill('Sam');
  await page.getByText('Sam is already in People. Saving makes their tasks and comments yours.').waitFor();
  await name.fill('Alexa');
  await page.getByRole('button', { name: 'Remove Sam' }).click();
  await page.getByRole('button', { name: 'Remove avatar' }).click();
  await page.getByRole('button', { name: 'Add avatar' }).waitFor();
  assert.deepEqual([(await people()).avatars, (await people()).avatar], [[], undefined]);

  // Someone in People who has the account's name stays apart until the person says it is them.
  await post('/api/projects', { action: 'person', operation: randomUUID(), name: 'Lexi' });
  await fetch(`${cloudUrl}/api/me`, { method: 'PATCH', headers: { 'content-type': 'application/json', authorization: `Bearer ${bearer()}` }, body: JSON.stringify({ name: 'Lexi' }) });
  const both = await people();
  assert.deepEqual([both.me, both.local], ['Alexa', ['Alexa', 'Lexi']]);
  await page.goto(url('/settings'));
  await page.getByText('Lexi is already in People. Saving makes their tasks and comments yours.').waitFor();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByText('Lexi is already in People.').waitFor({ state: 'hidden' });
  assert.deepEqual([(await people()).me, (await people()).local], ['Lexi', ['Lexi']]);

  // A picture this computer still has does not bring back an avatar removed on another one.
  await page.locator('.profile input[type=file]').setInputFiles(resolve('desktop/icon.png'));
  await page.getByRole('button', { name: 'Remove avatar' }).waitFor();
  await fetch(`${cloudUrl}/api/me/avatar`, { method: 'DELETE', headers: { authorization: `Bearer ${bearer()}` } });
  assert.deepEqual([(await people()).avatars, (await people()).avatars], [[], []]);
});

test('a busy minute in the cloud keeps the team data the page has', async () => {
  await fetch(`${cloudUrl}/__busy?on=1`);
  const data = await read();
  await fetch(`${cloudUrl}/__busy`);
  assert.ok(data.cloudUnavailable);
  assert.match(data.warning, /Wait a minute/);
  assert.equal((await read()).cloudUnavailable, undefined);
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
