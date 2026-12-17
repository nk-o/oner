import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { Writable } from 'node:stream';
import { projects as readProjects, media } from '../panel/projects.mjs';

const pilot = 'visual-portfolio';
const first = 'p-aaaaaaaaaa';
const second = 'p-bbbbbbbbbb';
const hidden = 'p-cccccccccc';
const origin = 'example.test/studio/portfolio';

function fixture(t) {
  const previous = process.env.ONER_WORKSPACE;
  const root = mkdtempSync(join(tmpdir(), 'project-catalog-'));
  process.env.ONER_WORKSPACE = root;
  t.after(() => {
    if (previous === undefined) delete process.env.ONER_WORKSPACE;
    else process.env.ONER_WORKSPACE = previous;
    rmSync(root, { recursive: true, force: true });
  });
  const put = (path, data) => {
    const file = join(root, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify(data));
    return file;
  };
  const git = (...args) => execFileSync('git', ['-C', join(root, 'team/repo'), '-c', 'user.name=Demo',
    '-c', 'user.email=demo@example.test', ...args], {
    env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' },
  });
  return { put, git, root };
}

const importedItem = () => ({
  uuid: randomUUID(), id: 'TEST-1', title: 'Field guide', kind: 'task', bucket: 'work', status: 'To do', description: '',
  groupTitle: 'Documentation', agentActivity: true, assignee: 'Imported assignee', creator: 'Imported creator',
  comments: [{ author: 'Imported author', body: 'Original note', agentActivity: true }], attachments: [],
});

function seed(put, item, project = {}) {
  return put(`projects/work/${pilot}.json`, { version: 1, project: { id: pilot, ...project }, items: [item] });
}

function configure(put, dir = 'team', overrides = {}) {
  const config = { mode: 'team', branch: 'main', remote: 'https://reader:password@example.test/studio/shared.git?key=hidden', ...overrides };
  put(`${dir}/config.json`, config);
  return config;
}

function project(put, dir, id, fields) {
  put(`${dir}/repo/projects/${id}.json`, { id, ...fields });
}

test('catalog scopes projects and relations to connected workspaces and exposes safe links and confirmed summaries', t => {
  const { put, git } = fixture(t);
  configure(put);
  configure(put, 'teams/other');
  configure(put, 'teams/offline', { mode: 'personal' });
  project(put, 'team', first, { name: 'Field guides', purpose: 'Write field guides', uses: [second, hidden], repos: {
    [origin]: { role: 'app' }, 'file:/tmp/private': { role: 'private' }, 'reader:password@example.test/studio/other': {},
  } });
  project(put, 'team', second, { name: 'Companion' });
  project(put, 'teams/other', first, { name: 'Second workspace' });
  project(put, 'teams/offline', hidden, { name: 'Unavailable project' });
  const id = 't-' + 'a'.repeat(24);
  put(`team/repo/tasks/${id}.json`, { id, project: first, repo: origin, goal: 'Index guides', checks: { one: { text: 'Raw output' } } });
  const wrongRepo = 't-' + 'b'.repeat(24);
  put(`team/repo/tasks/${wrongRepo}.json`, { id: wrongRepo, project: first, repo: 'example.test/studio/wrong', goal: 'Unavailable task' });
  const requested = readProjects().projects.find(p => p.name === 'Field guides').id;
  assert.equal(readProjects(undefined, requested).projects.find(p => p.name === 'Field guides').tasks, undefined);
  git('init', '-q', '-b', 'main');
  git('add', '.');
  git('commit', '-qm', 'Confirmed');
  git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  assert.equal(readProjects().projects.find(p => p.name === 'Field guides').tasks, undefined);
  const result = readProjects(undefined, requested);
  const guides = result.projects.find(p => p.name === 'Field guides');
  const companion = result.projects.find(p => p.name === 'Companion');
  const other = result.projects.find(p => p.name === 'Second workspace');
  assert.deepEqual(guides, { id: guides.id, logo: null, name: 'Field guides', workspace: 'default', scope: guides.scope, description: 'Write field guides',
    related: [companion.id], links: [{ title: origin, url: `https://${origin}`, role: 'app' }],
    tasks: [{ title: 'Index guides', status: 'queued' }],
  });
  assert.equal(other.workspace, 'other');
  assert.equal(new Set(result.projects.map(p => p.id)).size, 4);
  assert.ok(guides.id);
  assert.notEqual(guides.id, other.id);
  assert.equal(readProjects().projects.find(p => p.name === 'Field guides').id, guides.id);
  assert.doesNotMatch(JSON.stringify(result), /Unavailable|Raw output|private|password|hidden/);
  configure(put, 'team', { remote: 'https://example.test/other/shared.git', mode: 'personal' });
  assert.equal(readProjects().projects.some(p => p.id === guides.id), false);
  configure(put, 'teams/other', { remote: 'https://example.test/other/shared.git' });
  assert.notEqual(readProjects().projects.find(p => p.name === 'Second workspace').id, other.id);
});

test('a workspace mid-switch stays out of the catalog and its journal stays intact', t => {
  const { put } = fixture(t);
  configure(put);
  project(put, 'team', first, { name: 'Unavailable project' });
  const journal = put('team/switch.json', { chosen: 'new', previous: false });
  const original = readFileSync(journal, 'utf8');
  const result = readProjects();
  assert.match(result.warning, /workspace/i);
  assert.doesNotMatch(JSON.stringify(result), /Unavailable project/);
  assert.equal(readFileSync(journal, 'utf8'), original);
});

test('pilot binding preserves provenance, local edits and filing through retries and removal', t => {
  const { put, root } = fixture(t);
  const item = importedItem();
  const file = seed(put, item, { origin: `git@example.test:studio/portfolio.git` });
  const original = readFileSync(file, 'utf8');
  const edit = (before, changes) => readProjects({ action: 'edit', uuid: item.uuid, before, changes });
  assert.deepEqual(edit({ title: item.title }, { title: 'Edited guide' }), { uuid: item.uuid });
  configure(put);
  project(put, 'team', first, { name: 'Renamed portfolio', repos: { [origin]: {} } });
  project(put, 'team', second, { name: 'Companion' });
  const matched = readProjects().projects.find(p => p.name === 'Renamed portfolio').id;
  put('projects/work/imports.json', { pilotProject: matched });
  const { projects, items } = readProjects();
  const companion = projects.find(p => p.name === 'Companion').id;
  assert.equal(projects.some(p => p.id === pilot), false);
  assert.deepEqual(JSON.parse(JSON.stringify(items[0])), { ...item, title: 'Edited guide', project: matched, updatedAt: items[0].updatedAt });
  assert.equal(edit({ project: matched }, { project: 'unknown' }).status, 400);
  assert.deepEqual(edit({ project: matched }, { project: companion }), { uuid: item.uuid });
  const localFile = join(root, 'projects/work/local.json');
  const filed = readFileSync(localFile, 'utf8');
  assert.deepEqual(edit({ project: matched }, { project: companion }), { uuid: item.uuid });
  assert.equal(readFileSync(localFile, 'utf8'), filed);
  assert.equal(edit({ project: matched }, { project: 'personal' }).status, 409);
  assert.equal(readProjects().items[0].project, companion);
  configure(put, 'team', { mode: 'personal' });
  assert.equal(readProjects().items[0].project, pilot);
  assert.equal(readProjects().items[0].title, 'Edited guide');
  configure(put);
  assert.equal(readProjects().items[0].project, companion);
  assert.equal(readFileSync(file, 'utf8'), original);
});

test('an imported pilot keeps its proven filing when a different workspace adds the same project name', t => {
  const { put } = fixture(t);
  seed(put, importedItem());
  configure(put);
  project(put, 'team', first, { name: 'Visual Portfolio' });
  const id = readProjects().projects.find(p => p.workspace === 'default').id;
  put('projects/work/imports.json', { pilotProject: id });
  assert.equal(readProjects().items[0].project, id);
  configure(put, 'teams/other');
  project(put, 'teams/other', first, { name: 'Visual Portfolio' });
  assert.equal(readProjects().items[0].project, id);
});

test('roster controls people, local authors and new assignments while keeping older edits', t => {
  const { put } = fixture(t);
  const item = importedItem();
  seed(put, item);
  assert.deepEqual(readProjects().people, []);
  assert.equal(readProjects().me, 'Me');
  const assign = (before, assignee) => readProjects({ action: 'edit', uuid: item.uuid, before: { assignee: before }, changes: { assignee } });
  assert.deepEqual(assign(item.assignee, 'Legacy name'), { uuid: item.uuid });
  const roster = { version: 1, me: 'Alex', people: ['Robin', 'Robin', 'Alex'] };
  const file = put('projects/work/roster.json', roster);
  const original = readFileSync(file, 'utf8');
  assert.deepEqual(readProjects().people, ['Robin', 'Alex']);
  assert.equal(readProjects().me, 'Alex');
  assert.equal(readProjects().items[0].assignee, 'Legacy name');
  assert.deepEqual(assign('Legacy name', 'Legacy name'), { uuid: item.uuid });
  assert.equal(assign('Legacy name', 'Imported author').status, 400);
  assert.deepEqual(assign('Legacy name', 'Robin'), { uuid: item.uuid });
  assert.deepEqual(assign('Robin', null), { uuid: item.uuid });
  const create = { action: 'create', uuid: randomUUID(), project: 'personal', kind: 'task', title: 'Make notes' };
  assert.deepEqual(readProjects(create), { uuid: create.uuid });
  assert.deepEqual(readProjects({ action: 'edit', uuid: create.uuid, before: { title: create.title }, changes: { title: 'Notebook' } }), { uuid: create.uuid });
  assert.deepEqual(readProjects(create), { uuid: create.uuid });
  const comment = { action: 'comment', uuid: create.uuid, id: randomUUID(), text: 'Field notes' };
  assert.deepEqual(readProjects(comment), { uuid: create.uuid });
  assert.deepEqual(readProjects(comment), { uuid: create.uuid });
  const saved = readProjects().items.find(i => i.uuid === create.uuid);
  assert.equal(saved.creator, 'Alex');
  assert.deepEqual(saved.comments.map(c => [c.author, c.body]), [['Alex', 'Field notes']]);
  assert.equal(readFileSync(file, 'utf8'), original);
  put('projects/work/roster.json', { ...roster, people: null });
  assert.match(readProjects().warning, /roster/i);
  assert.deepEqual(readProjects().people, []);
});

test('two tabs can retry or arrive out of order without undoing a newer title', t => {
  const { put } = fixture(t);
  const item = importedItem();
  const updates = [
    { before: 'Field guide', after: 'First edit' },
    { before: 'Field guide', after: 'Second tab' },
    { before: 'First edit', after: 'Final draft' },
  ];
  for (const a of updates) for (const b of updates) for (const c of updates) {
    item.uuid = randomUUID();
    seed(put, item);
    let expected = 'Field guide';
    for (const { before, after } of [a, b, c]) {
      const result = readProjects({ action: 'edit', uuid: item.uuid, before: { title: before }, changes: { title: after } });
      if (before === expected || after === expected) {
        assert.deepEqual(result, { uuid: item.uuid });
        expected = after;
      } else assert.equal(result.status, 409);
      assert.equal(readProjects().items[0].title, expected);
    }
  }
});

test('catalog imports only accessible default projects and preserves filing, links and edits on reimport', t => {
  const { put, root } = fixture(t);
  configure(put);
  configure(put, 'teams/other');
  project(put, 'team', first, { name: 'Visual Portfolio' });
  project(put, 'team', second, { name: 'Field guides' });
  project(put, 'teams/other', first, { name: 'Different workspace' });
  project(put, 'teams/other', hidden, { name: 'Other project' });
  const primary = importedItem();
  const extra = { ...importedItem(), id: 'TEST-2', title: 'Supplement' };
  const guide = { ...importedItem(), id: 'TEST-3', title: 'Other guide', related: [primary.id], agentActivity: false };
  seed(put, primary);
  const catalog = { version: 1, projects: [
    { id: first, name: 'Visual Portfolio', items: [{ ...primary, title: 'Duplicate' }, extra] },
    { id: second, name: 'Field guides', items: [guide] },
    { id: hidden, name: 'Other project', items: [{ ...importedItem(), title: 'Inaccessible note' }] },
  ] };
  const file = put('projects/work/catalog.json', catalog);
  const original = readFileSync(file, 'utf8');
  const bound = readProjects().projects.find(p => p.workspace === 'default' && p.name === 'Visual Portfolio');
  put('projects/work/imports.json', { catalog: bound.scope, pilotProject: bound.id });
  const data = readProjects();
  const id = name => data.projects.find(p => p.name === name).id;
  assert.deepEqual(data.items.map(i => [i.title, i.project]), [
    ['Field guide', id('Visual Portfolio')], ['Supplement', id('Visual Portfolio')], ['Other guide', id('Field guides')],
  ]);
  assert.deepEqual(data.items.at(-1).related, [primary.id]);
  const edit = { action: 'edit', uuid: guide.uuid, before: { title: guide.title }, changes: { title: 'My draft' } };
  assert.deepEqual(readProjects(edit), { uuid: guide.uuid });
  assert.equal(readFileSync(file, 'utf8'), original);
  const local = JSON.parse(readFileSync(join(root, 'projects/work/local.json'), 'utf8'));
  assert.equal(local.edits[0].sourceProject, id('Field guides'));
  guide.title = 'Reimported';
  put('projects/work/catalog.json', catalog);
  assert.equal(readProjects().items.find(i => i.uuid === guide.uuid).title, 'My draft');
  configure(put, 'team', { mode: 'personal' });
  assert.deepEqual(readProjects().items.map(i => i.id), [primary.id]);
  assert.equal(readProjects(edit).status, 404);
  configure(put);
  assert.equal(readProjects().items.find(i => i.uuid === guide.uuid).title, 'My draft');
  writeFileSync(file, '{');
  const result = readProjects();
  assert.match(result.warning, /catalog/i);
  assert.deepEqual(result.items.map(i => i.id), [primary.id]);
});

test('reconnecting and merging duplicate projects retain local work and catalog aliases', t => {
  const { put, git } = fixture(t);
  configure(put, 'team', { connectionId: 'original' });
  project(put, 'team', second, { name: 'Field guides' });
  const guide = importedItem();
  put('projects/work/catalog.json', { version: 1, projects: [{ id: second, name: 'Field guides', items: [guide] }] });
  const { id: oldId, scope } = readProjects().projects.find(p => p.name === 'Field guides');
  put('projects/work/imports.json', { catalog: scope });
  const create = { action: 'create', uuid: randomUUID(), title: 'Field notes', kind: 'task', project: oldId };
  assert.deepEqual(readProjects(create), { uuid: create.uuid });
  assert.deepEqual(readProjects({ action: 'edit', uuid: guide.uuid, before: { title: guide.title }, changes: { title: 'Revised' } }), { uuid: guide.uuid });
  configure(put, 'team', { connectionId: 'reconnected' });
  assert.equal(readProjects().items.find(i => i.uuid === create.uuid).project, oldId);
  project(put, 'team', first, { name: 'Field guides' });
  const merged = readProjects();
  const projectId = merged.projects.find(p => p.name === 'Field guides').id;
  assert.notEqual(projectId, oldId);
  git('init', '-q', '-b', 'main');
  git('add', '.');
  git('commit', '-qm', 'Confirmed');
  git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  const current = readProjects(undefined, oldId).projects.find(p => p.id === projectId);
  assert.deepEqual(current.tasks, []);
  assert.deepEqual(merged.items.map(i => [i.project, i.title]), [[projectId, 'Revised'], [projectId, 'Field notes']]);
  assert.deepEqual(readProjects(create), { uuid: create.uuid });
});

test('a different repository origin cannot bind the pilot by name', t => {
  const { put } = fixture(t);
  configure(put);
  project(put, 'team', first, { name: 'Visual Portfolio', repos: { [origin]: {} } });
  seed(put, importedItem(), { origin: 'https://example.test/other/guide.git' });
  assert.equal(readProjects().items[0].project, pilot);
});

test('both roster members can use the same staged project without changing earlier authors', t => {
  const { put } = fixture(t);
  configure(put);
  project(put, 'team', first, { name: 'Field guides' });
  const guide = importedItem();
  const file = put('projects/work/catalog.json', { version: 1, projects: [{ id: first, name: 'Field guides', items: [guide] }] });
  const original = readFileSync(file, 'utf8');
  const people = ['Robin', 'Sam'];
  for (const me of people) {
    put('projects/work/roster.json', { version: 1, me, people });
    const data = readProjects();
    assert.equal(data.me, me);
    const item = data.items.find(i => i.uuid === guide.uuid);
    const create = { action: 'create', project: item.project, uuid: randomUUID(), kind: 'idea', title: 'Notes by ' + me };
    assert.deepEqual(readProjects(create), { uuid: create.uuid });
    const comment = { action: 'comment', id: randomUUID(), uuid: guide.uuid, text: 'Reply from ' + me };
    assert.deepEqual(readProjects(comment), { uuid: guide.uuid });
  }
  const { items } = readProjects();
  assert.deepEqual(items.map(i => i.creator), ['Imported creator', 'Robin', 'Sam']);
  assert.deepEqual(items[0].comments.map(c => c.author), ['Imported author', 'Robin', 'Sam']);
  assert.equal(readFileSync(file, 'utf8'), original);
});

test('confirmed shared and personal imports retain separate edits and enforce team media scope', async t => {
  const { put, git, root } = fixture(t);
  configure(put);
  project(put, 'team', first, { name: 'Visual Portfolio' });
  project(put, 'team', second, { name: 'Field guides' });
  const primary = importedItem();
  seed(put, primary);
  const local = { action: 'edit', uuid: primary.uuid, before: { title: primary.title }, changes: { title: 'Local note' } };
  assert.deepEqual(readProjects(local), { uuid: primary.uuid });
  const guide = { ...importedItem(), id: 'TEST-2', title: 'Staged guide' };
  put('projects/work/catalog.json', { version: 1, projects: [{ id: second, items: [guide] }] });
  const allowed = 'a'.repeat(64) + '.png';
  const unavailable = 'b'.repeat(64) + '.png';
  const ignored = 'c'.repeat(64) + '.png';
  for (const filename of [allowed, unavailable]) put('team/repo/projects/work/media/' + filename, 'fixture');
  const fetchMedia = async name => {
    const response = new Writable({ write(chunk, encoding, callback) { callback(); } });
    response.writeHead = status => { assert.equal(status, 200); };
    return media('team/' + scope + '/' + name, undefined, response);
  };
  const { scope } = readProjects().projects.find(p => p.workspace === 'default');
  put('projects/work/imports.json', { catalog: scope });
  const file = put('team/repo/projects/work/catalog.json', { version: 1, projects: [
    { id: first, items: [{ ...primary, description: 'Shared revision', relatedProjects: [second, hidden], related: [guide.id] }] },
    { id: second, items: [{ ...guide, title: 'Shared guide', attachments: [{ localFile: allowed }, { localFile: ignored }] }] },
    { id: hidden, items: [{ ...importedItem(), title: 'Hidden record', attachments: [{ localFile: unavailable }] }] },
  ] });
  const original = readFileSync(file, 'utf8');
  git('init', '-q', '-b', 'main');
  git('add', '.');
  git('commit', '-qm', 'Catalog');
  writeFileSync(join(root, 'team/repo/.git/info/exclude'), ignored + '\n');
  put('team/repo/projects/work/media/' + ignored, 'fixture');
  git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  const data = readProjects();
  assert.deepEqual(data.items.map(i => [i.title, i.description]), [
    ['Field guide', 'Shared revision'], ['Shared guide', ''], ['Local note', ''], ['Staged guide', ''],
  ]);
  assert.deepEqual(data.items[0].relatedProjects, [data.projects.find(p => p.name === 'Field guides').id]);
  assert.deepEqual(data.items[0].related, ['TEST-2']);
  assert.equal(await fetchMedia(allowed), true);
  assert.equal(await fetchMedia(unavailable), false);
  assert.equal(await fetchMedia(ignored), false);
  const comment = { action: 'comment', scope, id: randomUUID(), uuid: guide.uuid, text: 'Keep local' };
  assert.deepEqual(readProjects(comment), { uuid: guide.uuid });
  assert.equal(readFileSync(file, 'utf8'), original);
  assert.equal(readFileSync(join(root, 'projects/work/local.json'), 'utf8').includes('Keep local'), true);
  const updated = JSON.parse(original);
  updated.projects[1].items.push(updated.projects[0].items.pop());
  put('team/repo/projects/work/catalog.json', updated);
  git('add', '.');
  git('commit', '-qm', 'Move the guide');
  git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  assert.equal(readProjects().items.find(i => i.uuid === primary.uuid && !i.scope).title, 'Local note');
  assert.deepEqual(readProjects({ ...comment, uuid: primary.uuid }), { uuid: primary.uuid });
  git('switch', '-qc', 'unrelated');
  assert.match(readProjects().warning, /shared catalog/i);
  assert.equal(await fetchMedia(allowed), false);
  assert.equal(readProjects().items.find(i => i.uuid === guide.uuid).title, 'Staged guide');
  git('switch', '-q', 'main');
  configure(put, 'team', { mode: 'personal' });
  assert.deepEqual(readProjects().items.map(i => i.title), ['Local note']);
  assert.equal(await fetchMedia(allowed), false);
});

test('a project move in the same workspace keeps edits and repeated display IDs keep separate records', t => {
  const { put } = fixture(t);
  configure(put);
  project(put, 'team', first, { name: 'Field guides' });
  project(put, 'team', second, { name: 'Examples' });
  const guide = importedItem();
  const { scope } = readProjects().projects.find(p => p.workspace === 'default');
  put('projects/work/imports.json', { catalog: scope });
  const another = { ...importedItem(), title: 'Separate example' };
  const publish = (next, rest = []) => put('projects/work/catalog.json', { version: 1, projects: [
    { id: next, items: [guide] }, { id: first, items: rest },
  ] });
  publish(first);
  const edit = { action: 'edit', uuid: guide.uuid, before: { title: guide.title }, changes: { title: 'My notes' } };
  assert.deepEqual(readProjects(edit), { uuid: guide.uuid });
  publish(second, [another]);
  assert.deepEqual(readProjects().items.map(i => i.title), ['My notes', 'Separate example']);
  const comment = { action: 'comment', id: randomUUID(), uuid: guide.uuid, text: 'Follow-up' };
  assert.deepEqual(readProjects(comment), { uuid: guide.uuid });
  assert.equal(readProjects().items[0].comments.at(-1).body, 'Follow-up');
  configure(put, 'team', { remote: 'https://example.test/other/collection.git' });
  assert.equal(readProjects().items.length, 0);
  assert.equal(readProjects(comment).status, 404);
});
