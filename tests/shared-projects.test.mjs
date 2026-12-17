import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { projectJournal } from '../panel/project-journal.mjs';
import { projects as readProjects } from '../panel/projects.mjs';
import { projectSubmissions, resolveProjectSubmission, submitProject, syncProjectWorkspace } from '../panel/project-sync.mjs';
import { changeAccess, createTeam } from '../skills/oneshot/team.mjs';
import { writerKey } from '../panel/workspace.mjs';

const origin = 'example.test/studio/books';
const other = 'example.test/studio/notes';
const guide = { id: 'TEST-1', uuid: randomUUID(), title: 'Field guide', kind: 'task', bucket: 'work',
  description: '[Planet](https://example.test/Mercury_(planet))', status: 'To do', comments: [], attachments: [] };

function setup(t) {
  const saved = process.env.ONER_WORKSPACE;
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'shared-projects-')));
  t.after(() => {
    if (saved === undefined) delete process.env.ONER_WORKSPACE;
    else process.env.ONER_WORKSPACE = saved;
    rmSync(root, { recursive: true, force: true });
  });
  const remote = join(root, 'team.git');
  const git = (...args) => execFileSync('git', ['-C', root, '-c', 'user.name=Demo', '-c', 'user.email=demo@example.test', ...args], { encoding: 'utf8' });
  git('init', '-qb', 'main');
  mkdirSync(join(root, 'projects'));
  mkdirSync(join(root, 'projects/work'));
  const put = (path, data) => writeFileSync(join(root, path), JSON.stringify(data));
  put('oner.json', { format: 1 });
  for (const [id, name, key] of [['p-aaaaaaaaaa', 'Books', origin], ['p-bbbbbbbbbb', 'Notes', other], ['p-cccccccccc', 'Rules', 'example.test/rules']]) {
    put('projects/' + id + '.json', { id, name, repos: { [key]: { role: 'app' } } });
  }
  put('projects/work/catalog.json', { version: 1, projects: [{ id: 'p-aaaaaaaaaa', items: [guide] }] });
  git('add', '.');
  git('commit', '-qm', 'Import');
  git('clone', '-q', '--bare', '.', remote);
  const clients = ['Robin', 'Alex'].map(name => {
    const home = join(root, name);
    createTeam(home, null, 'default').connect(remote);
    changeAccess(home, [origin, other], 'team', 'default');
    mkdirSync(join(home, 'projects/work'), { recursive: true });
    const request = body => {
      process.env.ONER_WORKSPACE = home;
      return readProjects(body);
    };
    return { request, home };
  });
  put('Robin/projects/work/roster.json', { version: 1, me: 'Robin', people: ['Robin', 'Alex', 'Private contact'] });
  const [robin, alex] = clients;
  const data = robin.request();
  const project = name => data.projects.find(p => p.name === name).id;
  const scope = data.projects.find(p => p.name === 'Books').scope;
  const team = data.workspaces[scope].version;
  const config = createTeam(robin.home, null, 'default').config();
  put(`Robin/projects/work/writer-${writerKey('default', config)}.json`, { name: 'Robin' });
  const a = body => robin.request({ team, writer: 'Robin', project: project('Books'), ...body });
  const version = alex.request().workspaces[scope].version;
  const b = body => alex.request({ team: version, writer: 'Alex', project: project('Books'), ...body });
  return { a, b, robin, alex, scope, project, remote, git, put };
}

test('two clients share imported edits, new work, comments and moves without publishing private copies', t => {
  const { a, b, robin, alex, scope, project, remote, git, put } = setup(t);
  assert.ok(robin.request().workspaces[scope].version);
  const local = { action: 'create', project: 'personal', uuid: randomUUID(), title: 'Private journal', kind: 'document' };
  assert.deepEqual(robin.request(local), { uuid: local.uuid });
  put('Alex/projects/work/local.json', { version: 1, items: [], edits: [{ uuid: guide.uuid, scope, title: 'Private draft', comments: [] }] });
  const create = { action: 'create', uuid: randomUUID(), title: 'Redwoods', description: 'Tall trees', kind: 'document' };
  assert.deepEqual(a(create), { uuid: create.uuid });
  assert.deepEqual(a(create), { uuid: create.uuid });
  assert.equal(b({ action: 'comment', uuid: guide.uuid, id: randomUUID(), text: 'Not identified' }).status, 409);
  assert.equal(b({ action: 'identify', name: 'Alex' }).writer, 'Alex');
  assert.equal(b({ action: 'refresh' }).error, undefined);
  const doc = alex.request().items.find(i => i.uuid === create.uuid);
  assert.equal(doc.creator, 'Robin');
  assert.equal(doc.description, 'Tall trees');
  assert.equal(doc.bucket, 'library');
  const task = { action: 'create', uuid: randomUUID(), title: 'Take notes', kind: 'task' };
  assert.deepEqual(b(task), { uuid: task.uuid });
  const comment = { action: 'comment', uuid: guide.uuid, id: randomUUID(), text: 'Check the index' };
  assert.deepEqual(b(comment), { uuid: guide.uuid });
  assert.deepEqual(b(comment), { uuid: guide.uuid });
  const edit = { action: 'edit', uuid: guide.uuid, before: { title: guide.title }, changes: { title: 'New guide' } };
  assert.deepEqual(a(edit), { uuid: guide.uuid });
  assert.equal(b({ ...edit, changes: { title: 'Stale' } }).status, 409);
  assert.deepEqual(b({ action: 'edit', uuid: guide.uuid, before: { status: 'To do', assignee: null },
    changes: { status: 'In progress', assignee: 'Robin' } }), { uuid: guide.uuid });
  assert.deepEqual(a({ action: 'edit', uuid: create.uuid, before: { project: project('Books') },
    changes: { project: project('Notes') } }), { uuid: create.uuid });
  assert.equal(b({ action: 'refresh' }).error, undefined);
  const previous = git('--git-dir', remote, 'rev-parse', 'HEAD');
  assert.deepEqual(a({ action: 'edit', uuid: create.uuid, before: { project: project('Books') },
    changes: { project: project('Notes') } }), { uuid: create.uuid });
  assert.deepEqual(a(edit), { uuid: guide.uuid });
  assert.equal(git('--git-dir', remote, 'rev-parse', 'HEAD'), previous);
  const data = alex.request();
  assert.equal(data.items.find(i => i.uuid === create.uuid).project, project('Notes'));
  assert.equal(data.items.find(i => i.uuid === guide.uuid).title, 'Private draft');
  assert.equal(data.items.find(i => i.uuid === guide.uuid).shared, false);
  assert.equal(readProjects(undefined, null, guide.uuid, scope).items.find(i => i.uuid === guide.uuid).title, 'New guide');
  const item = robin.request().items.find(i => i.uuid === guide.uuid);
  assert.equal(item.title, 'New guide');
  assert.equal(item.assignee, 'Robin');
  assert.equal(item.status, 'In progress');
  assert.deepEqual(item.comments.map(c => [c.author, c.body]), [['Alex', comment.text]]);
  assert.ok(robin.request().items.some(i => i.creator === 'Alex' && i.title === task.title));
  const shared = git('--git-dir', remote, 'show', 'HEAD:projects/work/changes.json');
  assert.doesNotMatch(shared, /Private|Not identified|Stale/);
  assert.equal(git('--git-dir', remote, 'show', 'HEAD:projects/work/catalog.json'), readFileSync(join(remote, '../projects/work/catalog.json'), 'utf8'));
});

test('teammates share an archived record in a file that versions without an archive can read', t => {
  const { a, b, alex, git, remote } = setup(t);
  const bucket = () => alex.request().items.find(i => i.uuid === guide.uuid).bucket;
  assert.deepEqual(a({ action: 'edit', uuid: guide.uuid, before: { bucket: 'work', status: 'To do' },
    changes: { bucket: 'archive', status: 'Done' } }), { uuid: guide.uuid });
  b({ action: 'refresh' });
  assert.equal(bucket(), 'archive');
  const { edits: [edit], archive } = JSON.parse(git('--git-dir', remote, 'show', 'HEAD:projects/work/changes.json'));
  assert.deepEqual(edit, { uuid: guide.uuid, comments: [], bucket: 'history', status: 'Done', updatedAt: edit.updatedAt, updatedBy: 'Robin' });
  assert.deepEqual(archive, { [guide.uuid]: { closedAt: edit.updatedAt } });
  assert.equal(b({ action: 'identify', name: 'Alex' }).writer, 'Alex');
  assert.deepEqual(b({ action: 'edit', uuid: guide.uuid, before: { status: 'Done' }, changes: { status: 'To do' } }), { uuid: guide.uuid });
  assert.equal(bucket(), 'work');
});

test('a private copy with only text edits follows the team in and out of the archive', t => {
  const { a, alex, b, scope } = setup(t);
  const copy = () => alex.request().items.find(i => i.uuid === guide.uuid);
  const write = (before, changes) => {
    assert.deepEqual(a({ action: 'edit', uuid: guide.uuid, before, changes }), { uuid: guide.uuid });
    assert.equal(b({ action: 'refresh' }).error, undefined);
  };
  write({ status: 'To do', bucket: 'work' }, { status: 'Done', bucket: 'archive' });
  alex.request({ action: 'comment', uuid: guide.uuid, scope, id: randomUUID(), text: 'Private note' });
  assert.equal(copy().teamCopy, true);
  assert.equal(copy().bucket, 'archive');
  const { closedAt } = copy();
  write({ bucket: 'archive' }, { bucket: 'work' });
  assert.equal(copy().bucket, 'work');
  assert.equal(copy().restored, true);
  write({ status: 'Done' }, { status: 'To do' });
  write({ status: 'To do' }, { status: 'Done' });
  assert.notEqual(copy().closedAt, closedAt);
  assert.equal(copy().restored, undefined);
});

test('failed deliveries keep their scope across offline retries, permission changes and reconnects', t => {
  const { a, robin, project, remote, git } = setup(t);
  const create = { action: 'create', uuid: randomUUID(), title: 'Retry once', kind: 'task' };
  const head = () => git('--git-dir', remote, 'rev-parse', 'HEAD');
  const initial = head();
  assert.ok(a({ ...create, project: project('Rules') }).error);
  assert.ok(a({ ...create, project: 'personal' }).error);
  assert.ok(a({ ...create, description: 'ghp_' + 'X'.repeat(32) }).error);
  assert.ok(a({ ...create, writer: 'Alex' }).error);
  assert.ok(a({ ...create, description: 'https://reader:password@example.test/doc' }).error);
  assert.ok(a({ ...create, title: 'api_key=example-test-value' }).error);
  assert.equal(head(), initial);
  renameSync(remote, remote + '.offline');
  assert.equal(a(create).status, 503);
  assert.ok(!robin.request().items.some(i => i.uuid === create.uuid));
  renameSync(remote + '.offline', remote);
  assert.deepEqual(a(create), { uuid: create.uuid });
  const published = head();
  const clone = join(robin.home, 'team/repo');
  const diverted = remote + '.different';
  git('clone', '-q', '--bare', remote, diverted);
  git('-C', clone, 'remote', 'set-url', '--push', 'origin', diverted);
  assert.ok(a({ ...create, uuid: randomUUID() }).error);
  assert.equal(git('--git-dir', diverted, 'rev-parse', 'HEAD'), published);
  assert.equal(git('-C', clone, 'rev-parse', 'HEAD'), published);
  git('-C', clone, 'remote', 'set-url', '--push', 'origin', remote);
  changeAccess(robin.home, [origin], 'rules', 'default');
  assert.ok(a({ ...create, uuid: randomUUID() }).error);
  const team = createTeam(robin.home, null, 'default');
  team.connect('--personal');
  createTeam(robin.home, null, 'default').connect(remote);
  changeAccess(robin.home, [origin], 'team', 'default');
  assert.ok(a({ ...create, uuid: randomUUID() }).error);
  assert.equal(head(), published);
});

test('submitted operations survive retries, lost acknowledgements and permission changes', t => {
  const { a, b, robin, scope, project, remote, git, put } = setup(t);
  assert.equal(b({ action: 'identify', name: 'Alex' }).writer, 'Alex');
  const alice = robin.request().workspaces[scope];
  const input = {
    action: 'edit', uuid: guide.uuid, before: { title: guide.title }, changes: { title: 'Revised guide' },
    project: project('Books'), team: alice.version, writer: alice.writer, operation: randomUUID(),
  };
  assert.equal(submitProject(input).state, 'pending');
  assert.equal(submitProject(input).state, 'pending');
  assert.equal(submitProject({ ...input, changes: { title: 'Different' } }).status, 409);
  const otherScope = 'b'.repeat(64);
  mkdirSync(join(robin.home, 'projects/work/outbox', otherScope));
  put('Robin/projects/work/outbox/' + otherScope + '/' + randomUUID() + '.json', '{');
  put('Robin/projects/work/outbox/' + otherScope + '/' + randomUUID() + '.json', {
    body: { ...input, project: 'team:' + otherScope + ':p-aaaaaaaaaa' }, createdAt: Date.now(), state: 'conflict',
  });
  put('Robin/projects/work/outbox/' + otherScope + '/' + randomUUID() + '.json', {
    body: { ...input, changes: undefined, project: 'team:' + otherScope + ':p-aaaaaaaaaa' },
    createdAt: Date.now(), state: 'conflict', result: { conflicts: { title: 'Other title' } },
  });
  const damaged = new Set();
  assert.equal(projectSubmissions(damaged)[0].state, 'pending');
  assert.deepEqual([...damaged], [otherScope]);

  renameSync(remote, remote + '.offline');
  assert.equal(syncProjectWorkspace(scope, alice.version).state, 'offline');
  assert.equal(projectSubmissions()[0].state, 'pending');
  renameSync(remote + '.offline', remote);
  assert.deepEqual(a(input), { uuid: guide.uuid }, 'the remote accepted it before the local acknowledgement');
  assert.deepEqual(b({ action: 'edit', uuid: guide.uuid, before: { title: 'Revised guide' }, changes: { title: 'Newest guide' } }), { uuid: guide.uuid });
  robin.request();
  assert.equal(syncProjectWorkspace(scope, alice.version).state, 'current');
  assert.equal(projectSubmissions()[0].state, 'confirmed');
  assert.equal(robin.request().items.find(item => item.uuid === guide.uuid).title, 'Newest guide');
  assert.equal(submitProject(input).state, 'confirmed');

  const staleTitle = { ...input, operation: randomUUID(), changes: { title: 'My draft' } };
  assert.equal(submitProject(staleTitle).state, 'pending');
  syncProjectWorkspace(scope, alice.version);
  assert.deepEqual(projectSubmissions().find(({ id }) => id === staleTitle.operation).result.conflicts, { title: 'Newest guide' });
  const resolution = { ...staleTitle, operation: randomUUID(), before: { title: 'Newest guide' },
    replace: staleTitle.operation, replacesOperation: staleTitle.operation };
  assert.equal(submitProject(resolution).state, 'pending');
  assert.equal(b({ action: 'edit', uuid: guide.uuid, before: { title: 'Newest guide' }, changes: { title: 'Newer team title' } }).uuid, guide.uuid);
  robin.request();
  syncProjectWorkspace(scope, alice.version);
  assert.deepEqual(projectSubmissions().find(({ id }) => id === staleTitle.operation).result.conflicts, { title: 'Newer team title' });
  assert.equal(submitProject({ ...resolution, operation: randomUUID() }).status, 409);

  const note = { ...input, action: 'comment', id: randomUUID(), operation: randomUUID(), text: 'Private pending note' };
  assert.equal(submitProject(note).state, 'pending');
  changeAccess(robin.home, [origin], 'rules', 'default');
  syncProjectWorkspace(scope, alice.version);
  assert.equal(projectSubmissions().find(({ id }) => id === note.operation).state, 'blocked');
  assert.doesNotMatch(git('--git-dir', remote, 'show', 'HEAD:projects/work/changes.json'), /Private pending note/);
  changeAccess(robin.home, [origin], 'team', 'default');
  assert.equal(resolveProjectSubmission({ action: 'retry', scope, id: note.operation, operation: note.operation }).state, 'pending');
  syncProjectWorkspace(scope, alice.version);
  assert.equal(projectSubmissions().find(({ id }) => id === note.operation).state, 'confirmed');

  const filed = { ...note, operation: randomUUID(), id: randomUUID(), text: 'Follow-up after filing' };
  assert.equal(submitProject(filed).state, 'pending');
  assert.equal(a({ action: 'edit', uuid: guide.uuid, before: { project: project('Books') },
    changes: { project: project('Notes') } }).uuid, guide.uuid);
  syncProjectWorkspace(scope, alice.version);
  const moved = robin.request().items.find(item => item.uuid === guide.uuid);
  assert.equal(moved.project, project('Notes'));
  assert.equal(moved.comments.at(-1).body, filed.text);

  const stale = { ...note, operation: randomUUID(), id: randomUUID(), text: 'Before reconnect' };
  assert.equal(submitProject(stale).state, 'pending');
  const team = createTeam(robin.home, null, 'default');
  team.connect('--personal');
  createTeam(robin.home, null, 'default').connect(remote);
  changeAccess(robin.home, [origin], 'team', 'default');
  syncProjectWorkspace(scope, alice.version);
  assert.equal(projectSubmissions().find(({ id }) => id === stale.operation).state, 'blocked');
  assert.doesNotMatch(git('--git-dir', remote, 'show', 'HEAD:projects/work/changes.json'), /Before reconnect/);
});

test('Projects rejects invalid edit values before adding them to the outbox', t => {
  const { robin, scope, project } = setup(t);
  const { version, writer } = robin.request().workspaces[scope];
  const input = { action: 'edit', uuid: guide.uuid, project: project('Books'), team: version, writer };
  const cli = spawnSync(process.execPath, ['bin/oner.mjs', 'projects', 'edit', '--stdin'], {
    encoding: 'utf8', input: JSON.stringify({ ...input, action: undefined, operation: randomUUID(),
      before: { status: 'To do' }, changes: { status: 'Completed' } }),
  });
  assert.equal(cli.status, 2, cli.stdout);
  assert.equal(JSON.parse(cli.stdout).error,
    'Choose a status: Backlog, To do, In progress, In review, Needs decision, Paused, Done, Canceled, Duplicate.');
  for (const [field, value] of Object.entries({ status: 'Reviewing', kind: 'epic', bucket: 'other', title: '', unknown: 'value' })) {
    assert.equal(submitProject({ ...input, operation: randomUUID(), before: { [field]: null }, changes: { [field]: value } }).status, 400, field);
  }
  assert.deepEqual(projectSubmissions(), []);
});

test('Projects hides failed edits only after later confirmations cover every field on the same record', t => {
  const { a, robin, scope, project, remote } = setup(t);
  const { version, writer } = robin.request().workspaces[scope];
  const input = { action: 'edit', uuid: guide.uuid, project: project('Books'), team: version, writer };
  const journal = projectJournal(robin.home);
  function failed(changes, overrides = {}) {
    const operation = randomUUID();
    const before = Object.fromEntries(Object.keys(changes).map(key => [key, guide[key]]));
    assert.equal(journal.entry(scope, operation).save({ state: 'blocked', createdAt: 1,
      body: { ...input, ...overrides, operation, before, changes }, result: { status: 400, error: 'Invalid field.' } }), true);
    return operation;
  }
  const statusOnly = failed({ status: 'Completed' });
  const twoFields = failed({ status: 'Completed', title: 'Unsent title' });
  const untouched = failed({ description: 'Unsent description' });
  const otherRecord = randomUUID();
  assert.equal(a({ action: 'create', uuid: otherRecord, title: 'Separate task', kind: 'task' }).uuid, otherRecord);
  const unrelated = failed({ status: 'Completed' }, { uuid: otherRecord });
  const previousConnection = failed({ status: 'Completed' }, { team: 'b'.repeat(64) });
  const olderReceipt = randomUUID();
  assert.equal(journal.entry(scope, olderReceipt).save({ state: 'confirmed', createdAt: 2,
    body: { ...input, operation: olderReceipt }, result: { uuid: guide.uuid } }), true);
  const visible = id => projectSubmissions().find(entry => entry.id === id)?.state;
  syncProjectWorkspace(scope, version);
  assert.equal(visible(statusOnly), 'blocked');
  function save(before, changes) {
    const body = { ...input, operation: randomUUID(), before, changes };
    assert.equal(submitProject(body).state, 'pending');
    assert.equal(visible(twoFields), 'blocked');
    syncProjectWorkspace(scope, version);
    assert.equal(submitProject(body).state, 'confirmed');
  }
  save({ status: 'To do' }, { status: 'Done' });
  assert.equal(visible(statusOnly), undefined);
  assert.equal(visible(twoFields), 'blocked');
  save({ title: guide.title }, { title: 'Saved title' });
  assert.equal(visible(twoFields), undefined);
  assert.equal(visible(untouched), 'blocked');
  assert.equal(visible(unrelated), 'blocked');
  assert.equal(visible(previousConnection), 'blocked');
  const interrupted = failed({ status: 'Completed' });
  const pending = { ...input, operation: randomUUID(), before: { title: 'Saved title' },
    changes: { title: 'Another draft' } };
  assert.equal(submitProject(pending).state, 'pending');
  renameSync(remote, remote + '.offline');
  assert.equal(syncProjectWorkspace(scope, version).state, 'offline');
  assert.equal(visible(interrupted), undefined);
  assert.equal(visible(pending.operation), 'pending');
  renameSync(remote + '.offline', remote);
  const item = robin.request().items.find(item => item.uuid === guide.uuid);
  assert.deepEqual([item.status, item.title, item.description], ['Done', 'Saved title', guide.description]);
});

test('a later save preserves an unresolved Projects conflict', t => {
  const { a, robin, scope, project } = setup(t);
  const { version, writer } = robin.request().workspaces[scope];
  assert.equal(a({ action: 'edit', uuid: guide.uuid, before: { title: guide.title },
    changes: { title: 'Team title' } }).uuid, guide.uuid);
  const input = { action: 'edit', uuid: guide.uuid, project: project('Books'), team: version, writer };
  const draft = { ...input, operation: randomUUID(), before: { title: guide.title }, changes: { title: 'My draft' } };
  assert.equal(submitProject(draft).state, 'pending');
  syncProjectWorkspace(scope, version);
  assert.equal(projectSubmissions().find(({ id }) => id === draft.operation)?.state, 'conflict');
  const later = { ...input, operation: randomUUID(), before: { title: 'Team title' }, changes: { title: 'Later title' } };
  assert.equal(submitProject(later).state, 'pending');
  syncProjectWorkspace(scope, version);
  const conflict = projectSubmissions().find(({ id }) => id === draft.operation);
  assert.equal(conflict?.state, 'conflict');
  assert.equal(conflict.body.changes.title, 'My draft');
});

test('an offline privacy probe leaves a hosted submission pending', t => {
  const { robin, git, put } = setup(t);
  const hosted = 'https://git.example.test/demo/atlas.git';
  const clone = join(robin.home, 'team/repo');
  const config = createTeam(robin.home, null, 'default').config();
  put('Robin/team/config.json', { ...config, remote: hosted });
  git('-C', clone, 'remote', 'set-url', 'origin', hosted);
  changeAccess(robin.home, [origin, other], 'team', 'default');
  const data = robin.request();
  const { id: project, scope } = data.projects.find(p => p.name === 'Books');
  const { version: team } = data.workspaces[scope];
  assert.equal(robin.request({ action: 'identify', project, team, name: 'Robin' }).writer, 'Robin');
  const input = {
    action: 'comment', uuid: guide.uuid, id: randomUUID(), text: 'Read this later', project, team, writer: 'Robin', operation: randomUUID(),
  };
  assert.equal(submitProject(input).state, 'pending');
  const path = process.env.PATH;
  const previousGit = process.env.ONER_SYNC_TEST_GIT;
  process.env.ONER_SYNC_TEST_GIT = execFileSync('which', ['git'], { encoding: 'utf8' }).trim();
  const bin = join(robin.home, 'bin');
  mkdirSync(bin);
  const stub = join(bin, 'git');
  writeFileSync(stub, '#!/bin/sh\ncase " $* " in *"https://git.example.test/demo/atlas.git"*)\n' +
    '  echo "fatal: unable to access repository: Could not resolve host: git.example.test" >&2\n  exit 128;;\nesac\n' +
    'exec "$ONER_SYNC_TEST_GIT" "$@"\n');
  chmodSync(stub, 0o755);
  process.env.PATH = bin + ':' + path;
  t.after(() => {
    process.env.PATH = path;
    if (previousGit === undefined) delete process.env.ONER_SYNC_TEST_GIT;
    else process.env.ONER_SYNC_TEST_GIT = previousGit;
  });
  assert.equal(syncProjectWorkspace(scope, team).state, 'offline');
  assert.equal(projectSubmissions()[0].state, 'pending');
});

test('Projects sync preserves unshared Git files and commits while recovering submissions', t => {
  const { robin, scope, project, git, put } = setup(t);
  const { version, writer } = robin.request().workspaces[scope];
  const clone = join(robin.home, 'team/repo');
  const file = 'Fixture.txt';
  const input = {
    action: 'edit', uuid: guide.uuid, before: { title: guide.title }, changes: { title: 'Revised guide' },
    project: project('Books'), team: version, writer, operation: randomUUID(),
  };
  assert.equal(submitProject(input).state, 'pending');
  put('Robin/team/repo/' + file, 'Unshared note');
  syncProjectWorkspace(scope, version);
  assert.equal(projectSubmissions()[0].state, 'blocked');
  assert.equal(JSON.parse(readFileSync(join(clone, file), 'utf8')), 'Unshared note');
  git('-C', clone, 'add', file);
  git('-C', clone, 'commit', '-qm', 'Unshared fixture');
  const local = git('-C', clone, 'rev-parse', 'HEAD');
  assert.equal(syncProjectWorkspace(scope, version).state, 'blocked');
  assert.equal(git('-C', clone, 'rev-parse', 'HEAD'), local);
  assert.equal(JSON.parse(readFileSync(join(clone, file), 'utf8')), 'Unshared note');
});

test('Projects sync recovers confirmed checkout files and follows a rewritten remote branch', t => {
  const { a, b, robin, remote, git, scope, put } = setup(t);
  const clone = join(robin.home, 'team/repo');
  const { version } = robin.request().workspaces[scope];
  assert.equal(a({ action: 'edit', uuid: guide.uuid, before: { status: 'To do' }, changes: { status: 'In progress' } }).uuid, guide.uuid);
  assert.equal(b({ action: 'identify', name: 'Alex' }).writer, 'Alex');
  assert.equal(b({ action: 'edit', uuid: guide.uuid, before: { title: guide.title }, changes: { title: 'Confirmed title' } }).uuid, guide.uuid);
  git('-C', clone, 'fetch', '-q', 'origin');
  const changes = 'projects/work/changes.json';
  writeFileSync(join(clone, changes), git('--git-dir', remote, 'show', 'HEAD:' + changes));
  assert.equal(git('-C', clone, 'status', '--porcelain'), ' M projects/work/changes.json\n');
  robin.request();
  assert.equal(syncProjectWorkspace(scope, version).state, 'current');
  assert.equal(robin.request().items.find(item => item.uuid === guide.uuid).title, 'Confirmed title');
  const published = git('--git-dir', remote, 'rev-parse', 'HEAD').trim();

  put('projects/p-aaaaaaaaaa.json', { id: 'p-aaaaaaaaaa', name: 'Renamed books', repos: { [origin]: { role: 'app' } } });
  git('add', 'projects/p-aaaaaaaaaa.json');
  git('commit', '-qm', 'Rewrite published fixture');
  git('push', '-q', '--force-with-lease=refs/heads/main:' + published, remote, 'HEAD:refs/heads/main');
  assert.equal(syncProjectWorkspace(scope, version).state, 'current');
  const data = robin.request();
  assert.equal(data.projects.find(p => p.scope === scope && p.name === 'Renamed books').id, 'team:' + scope + ':p-aaaaaaaaaa');
  assert.equal(data.items.find(item => item.uuid === guide.uuid).title, guide.title);
});

test('two panels converge without manual refresh, recover offline work and resolve field conflicts', {
  skip: !process.env.PLAYWRIGHT_CORE && 'Set PLAYWRIGHT_CORE to run Chromium',
}, async t => {
  const { robin, alex, scope, remote, git } = setup(t);
  const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE);
  const browser = await chromium.launch();
  const servers = [];
  async function start({ home }, port = 5100 + process.pid % 200 + servers.length) {
    const server = spawn(process.execPath, ['bin/ui.mjs', '--port', String(port)], {
      env: { ...process.env, HOME: home, ONER_WORKSPACE: home, ONER_CONFIG: '' },
    });
    servers.push(server);
    const url = await new Promise((resolve, reject) => {
      server.once('exit', code => reject(new Error('Panel exited with ' + code)));
      server.stdout.once('data', data => resolve(/Panel: (\S+)/.exec(data)[1]));
    });
    return { server, url };
  }
  async function open(url, width) {
    const context = await browser.newContext({ viewport: { width, height: 800 } });
    const page = await context.newPage();
    page.setDefaultTimeout(5000);
    await page.goto(url + 'projects?item=' + guide.uuid + '&scope=' + scope);
    await page.locator('article').waitFor();
    assert.equal(await page.evaluate(() => document.body.scrollWidth), width);
    return page;
  }
  try {
    // The automatic check runs every 15 seconds, with a separate browser status poll.
    const automatic = { timeout: 23_000 };
    const first = await start(robin);
    const second = await start(alex);
    const a = await open(first.url, 1280);
    const b = await open(second.url, 390);
    for (const endpoint of ['api/projects', 'api/project-sync']) {
      const wrong = await a.request.get(first.url + endpoint, { headers: { 'X-Profile': 'another-profile' } });
      assert.equal(wrong.status(), 409);
      assert.equal((await wrong.json()).profileChanged, true);
    }
    const title = page => page.getByLabel('Title', { exact: true });
    const comment = page => page.locator('footer textarea');
    await title(a).fill('Revised guide');
    await title(b).fill('Unsent title');
    await title(b).evaluate(node => node.setSelectionRange(2, 5));
    await title(a).press('Control+Enter');
    await a.waitForFunction(async () => !(await (await fetch('/api/project-sync')).json()).submissions.length);
    await comment(a).fill('Reviewed');
    await comment(a).press('Control+Enter');
    await b.locator('.comment').getByText('Reviewed').waitFor(automatic);
    assert.deepEqual(await title(b).evaluate(node => [node.value, node.selectionStart, node.selectionEnd]), ['Unsent title', 2, 5]);
    await title(b).press('Control+Enter');
    const identity = b.getByRole('dialog', { name: 'Share with team' });
    await identity.getByRole('textbox').fill('Alex');
    await identity.getByRole('button', { name: 'Continue' }).click();
    const line = b.locator('.unsaved');
    const list = b.locator('.unsaved-list');
    await b.getByRole('button', { name: '1 edit needs your choice' }).click();
    assert.equal(await list.locator('.value').allTextContents().then(values => values.join('|')), 'Revised guide|Unsent title');
    await list.getByRole('radio', { name: /Team/ }).check();
    await list.getByRole('button', { name: 'Save choice' }).click();
    await line.waitFor({ state: 'detached' });
    assert.equal(await title(b).inputValue(), 'Revised guide');
    renameSync(remote, remote + '.offline');
    await comment(b).fill('Read this later');
    await comment(b).press('Control+Enter');
    await b.getByRole('button', { name: 'Offline · 1 waiting' }).waitFor(automatic);
    await title(b).fill('Private draft after restart');
    await b.getByRole('textbox', { name: 'Description' }).fill('Private description after restart');
    const port = Number(new URL(second.url).port);
    await new Promise(resolve => {
      second.server.once('exit', resolve);
      second.server.kill();
    });
    await start(alex, port);
    b.on('dialog', dialog => dialog.accept());
    await b.reload();
    assert.equal(await title(b).inputValue(), 'Private draft after restart');
    const newTab = b.waitForEvent('popup');
    await b.evaluate(() => { window.open(location.href, '_blank'); });
    const tab = await newTab;
    assert.equal(await title(tab).inputValue(), 'Revised guide');
    await tab.locator('article').getByText('Recover a draft', { exact: true }).click();
    await tab.locator('article form details button').first().click();
    assert.equal(await tab.getByRole('textbox', { name: 'Description' }).innerText(), 'Private description after restart');
    await title(tab).fill('Independent tab draft');
    assert.equal(await title(b).inputValue(), 'Private draft after restart');
    await tab.close({ runBeforeUnload: false });
    await b.getByRole('button', { name: 'Offline · 1 waiting' }).focus();
    changeAccess(alex.home, [origin, other], 'rules', 'default');
    renameSync(remote + '.offline', remote);
    await b.evaluate(() => dispatchEvent(new Event('online')));
    await b.locator('.unsaved[data-danger]').waitFor(automatic);
    assert.equal(await line.evaluate(node => document.activeElement === node), true);
    assert.match(await b.getByLabel('Unsaved record text', {exact:true}).inputValue(), /Private draft after restart/);
    assert.match(await b.getByLabel('Unsaved record text', {exact:true}).inputValue(), /Private description after restart/);
    await b.getByRole('button', { name: 'Discard unsaved record text' }).click();
    await b.getByRole('dialog').getByRole('button', { name: 'Discard', exact: true }).click();
    assert.equal(await b.evaluate(() => window.dispatchEvent(new Event('beforeunload', { cancelable: true }))), true);
    assert.match(await b.getByLabel('Unsaved record text', {exact:true}).inputValue(), /Independent tab draft/);
    changeAccess(alex.home, [origin, other], 'team', 'default');
    await b.evaluate(() => dispatchEvent(new Event('online')));
    await line.click();
    await list.getByRole('listitem').filter({ hasText: 'Read this later' }).getByRole('button', { name: 'Retry' }).click(automatic);
    await b.locator('.comment').getByText('Read this later').waitFor(automatic);
    await a.locator('.comment').getByText('Read this later').waitFor(automatic);
    assert.equal(await a.locator('.comment').count(), 2);
    assert.equal(await a.locator('.comment').filter({ hasText: 'Read this later' }).locator('.line')
      .evaluate(line => line.childNodes[1].textContent), 'Alex');
    await a.route('**/api/project-sync', route => {
      if (route.request().method() === 'POST' && route.request().postDataJSON().action === 'submit') {
        return route.fulfill({ status: 409, json: { profileChanged: true, error: 'Waiting for the original Projects panel to reconnect.' } });
      }
      return route.continue();
    });
    for (const value of ['First offline title', 'Second offline title']) {
      await title(a).fill(value);
      await title(a).press('Control+Enter');
      await a.locator('.metadata, article').getByText('Submitted', { exact: true }).waitFor();
    }
    await a.getByRole('button', { name: 'Edits aren’t sending' }).click();
    await a.locator('.unsaved-list').getByText(/^2 edits are kept on this device/).waitFor();
    await a.keyboard.press('Escape');
    await a.unroute('**/api/project-sync');
    await a.evaluate(() => dispatchEvent(new Event('online')));
    await b.waitForFunction(async uuid => (await (await fetch('/api/projects')).json()).items
      .some(item => item.uuid === uuid && item.title === 'Second offline title'), guide.uuid, automatic);
    await a.getByRole('combobox', { name: 'Action' }).click();
    await a.getByRole('option', { name: 'Document', exact: true }).click();
    await comment(a).fill('New reference\nNotes');
    await comment(a).press('Enter');
    await b.getByRole('button', { name: 'Search', exact: true }).click();
    const search = b.getByRole('searchbox', { name: 'Search projects' });
    await search.fill('New reference');
    await b.waitForFunction(async () => (await (await fetch('/api/projects')).json()).items.some(item => item.title === 'New reference'));
    await search.press('Escape');
    await title(b).fill('Revised guide');
    await a.getByRole('button', { name: 'Search', exact: true }).click();
    await a.getByRole('searchbox', { name: 'Search projects' }).fill('New reference');
    const reference = await a.getByRole('link', { name: /New reference/ }).getAttribute('href', automatic);
    await a.getByRole('searchbox', { name: 'Search projects' }).press('Escape');
    await b.goto(new URL(reference, b.url()).href);
    assert.equal(await title(b).inputValue(), 'New reference');
    await title(b).fill('Draft while disconnected');
    renameSync(join(alex.home, 'team/config.json'), join(alex.home, 'team/disconnected.json'));
    await b.reload();
    await b.getByRole('heading', { name: 'Item unavailable' }).waitFor();
    assert.equal(await b.getByLabel('Unsaved record text', { exact: true }).inputValue(), 'Draft while disconnected');
    const discard = b.getByRole('button', { name: 'Discard unsaved record text' });
    await discard.click();
    await b.getByRole('dialog').getByRole('button', { name: 'Discard', exact: true }).click();
    assert.equal(await b.getByLabel('Unsaved record text', { exact: true }).count(), 0);
    const changes = git('--git-dir', remote, 'show', 'HEAD:projects/work/changes.json');
    assert.doesNotMatch(changes, /Draft while disconnected/);
    assert.doesNotMatch(changes, /Unsent title/);
    assert.doesNotMatch(changes, /Private draft after restart|Independent tab draft/);
    assert.equal(changes.split('Read this later').length, 2);
    const books = robin.request().projects.find(p => p.name === 'Books').id;
    git('pull', '-q', '--ff-only', remote, 'main');
    writeFileSync(join(remote, '../projects/work/changes.json'), '{');
    git('commit', '-qam', 'Damaged shared changes');
    git('push', '-q', remote, 'main');
    await a.getByRole('button', { name: 'Refresh team projects', exact: true }).click();
    await a.getByRole('button', { name: 'Check projects' }).waitFor();
    await a.goto(new URL(a.url()).origin + '/projects?item=' + guide.uuid + '&scope=' + scope);
    await a.locator('article').waitFor();
    assert.equal(await a.locator('article a[href*=Mercury]').getAttribute('href'), 'https://example.test/Mercury_(planet)');
    assert.match(await a.locator('.metadata').ariaSnapshot(), /To do/);
    await a.goto(new URL(a.url()).origin + '/projects?project=' + books);
    assert.equal(await comment(a).isEditable(), false);
  } finally {
    for (const server of servers) server.kill();
    await browser.close();
  }
});

test('team links never open a private overlay after a permission change or disconnect', t => {
  const { robin, scope, put } = setup(t);
  put('Robin/projects/work/local.json', { version: 1, items: [], edits: [{ uuid: guide.uuid, scope, title: 'Private draft', comments: [] }] });
  changeAccess(robin.home, [origin], 'rules', 'default');
  assert.equal(robin.request().items[0].title, 'Private draft');
  const shared = readProjects(undefined, null, guide.uuid, scope).items[0];
  assert.equal(shared.title, guide.title);
  assert.equal(shared.readOnly, true);
  createTeam(robin.home, null, 'default').connect('--personal');
  put('Robin/projects/work/visual-portfolio.json', { version: 1, project: { id: 'visual-portfolio' }, items: [guide] });
  assert.equal(readProjects(undefined, null, guide.uuid, scope).items.some(item => item.scope === scope), false);
});

test('a private roster name can stay local and team members never enter the personal roster', t => {
  const { a, b, robin, scope, put } = setup(t);
  put('Alex/projects/work/roster.json', { version: 1, me: 'private@example.test', people: [] });
  assert.equal(b({ action: 'identify', name: 'Dana' }).writer, 'Dana');
  assert.equal(b({ action: 'create', writer: 'Dana', uuid: guide.uuid, title: 'Duplicate', kind: 'task' }).status, 409);
  const uuid = randomUUID();
  assert.deepEqual(b({ action: 'create', writer: 'Dana', uuid, title: 'New task', kind: 'task' }), { uuid });
  assert.equal(a({ action: 'refresh' }).error, undefined);
  assert.ok(robin.request().workspaces[scope].people.includes('Dana'));
  assert.ok(!robin.request().people.includes('Dana'));
  const personal = randomUUID();
  robin.request({ action: 'create', project: 'personal', uuid: personal, title: 'Home', kind: 'task' });
  assert.deepEqual(robin.request({ action: 'edit', uuid: personal, changes: { assignee: 'Dana' }, before: { assignee: null } }).status, 400);
});

test('a damaged sibling import and unreadable shared edits leave healthy records available', t => {
  const { a, robin, scope, git, put, remote } = setup(t);
  const publish = () => {
    git('add', 'projects/work');
    git('commit', '-qm', 'Update catalog');
    git('push', '-q', remote, 'main');
  };
  put('projects/work/catalog.json', { version: 1, projects: [
    { id: 'p-aaaaaaaaaa', items: [{ ...guide, description: 'Read guide with robin@example.test' }] },
    { id: 'p-bbbbbbbbbb', items: [{ title: 'Missing fields' }] },
  ] });
  publish();
  const comment = { action: 'comment', id: randomUUID(), uuid: guide.uuid, text: 'Ready' };
  assert.deepEqual(a(comment), { uuid: guide.uuid });
  const edit = { action: 'edit', uuid: guide.uuid, before: { description: 'Read guide with robin@example.test' } };
  assert.equal(a({ ...edit, changes: { description: 'Read the guide with other@example.test' } }).status, 400);
  assert.deepEqual(a({ ...edit, changes: { description: 'Read the guide with robin@example.test' } }), { uuid: guide.uuid });
  git('pull', '-q', '--ff-only', remote, 'main');
  put('projects/work/changes.json', { version: 42 });
  publish();
  assert.equal(a({ action: 'refresh' }).error, undefined);
  const data = robin.request();
  assert.equal(data.items[0].title, guide.title);
  assert.equal(data.items[0].readOnly, true);
  assert.ok(data.workspaces[scope].version);
  assert.ok(a(comment).error);
});

test('a status from a newer copy keeps team edits readable and the record writable', t => {
  const { a, robin, scope, git, put, remote } = setup(t);
  const uuid = randomUUID();
  assert.deepEqual(a({ action: 'create', uuid, title: 'Take notes', kind: 'task' }), { uuid });
  git('pull', '-q', '--ff-only', remote, 'main');
  const file = 'projects/work/changes.json';
  const changes = JSON.parse(readFileSync(join(robin.home, '..', file), 'utf8'));
  put(file, { ...changes, edits: [{ uuid: guide.uuid, comments: [], status: 'Awaiting release', updatedBy: 'Alex' }] });
  git('commit', '-qam', 'Set a newer status');
  git('push', '-q', remote, 'main');
  assert.equal(a({ action: 'refresh' }).error, undefined);
  const data = robin.request();
  assert.equal(data.warning, undefined);
  assert.equal(data.workspaces[scope].readOnly, false);
  assert.deepEqual(data.items.map(item => [item.title, item.status]).sort(), [['Field guide', 'Awaiting release'], ['Take notes', 'To do']]);
  const edit = { action: 'edit', uuid: guide.uuid, before: { status: 'Awaiting release' } };
  assert.equal(a({ ...edit, changes: { status: 'Awaiting launch' } }).reason, 'status');
  assert.deepEqual(a({ ...edit, before: { title: guide.title }, changes: { title: 'New guide' } }), { uuid: guide.uuid });
  assert.equal(robin.request().items.find(item => item.uuid === guide.uuid).status, 'Awaiting release');
  assert.deepEqual(a({ ...edit, changes: { status: 'In review' } }), { uuid: guide.uuid });
});

test('a refused edit keeps the reason the panel acts on', t => {
  const { a, robin, scope, project } = setup(t);
  const team = robin.request().workspaces[scope].version;
  const refused = change => {
    const operation = randomUUID();
    submitProject({ operation, uuid: guide.uuid, team, writer: 'Robin', project: project('Books'), ...change });
    syncProjectWorkspace(scope, team);
    return projectSubmissions().find(entry => entry.operation === operation).result.reason;
  };
  assert.equal(refused({ action: 'edit', before: { assignee: null }, changes: { assignee: 'Nobody' } }), 'assignee');
  assert.equal(refused({ action: 'comment', id: randomUUID(), text: 'password: synthetic' }), 'invalid');
  assert.equal(refused({ action: 'comment', id: randomUUID(), uuid: randomUUID(), text: 'No such record' }), 'missing');
  assert.equal(refused({ action: 'comment', id: randomUUID(), writer: 'Sam', text: 'Another writer' }), 'access');
  const books = project('Books'), notes = project('Notes');
  const move = { action: 'edit', before: { project: books }, changes: { project: notes } };
  assert.equal(refused({ ...move, changes: { project: books.slice(0, -10) + 'cccccccccc' } }), 'invalid');
  assert.deepEqual(a({ ...move, uuid: guide.uuid }), { uuid: guide.uuid });
  assert.equal(refused({ ...move, before: { ...move.before, status: 'To do' }, changes: { project: notes, status: 'Done' } }), 'moved');
});

test('pending projects can refresh and a damaged local identity never hides shared work', t => {
  const { a, alex, robin, scope, remote } = setup(t);
  const uuid = randomUUID();
  assert.deepEqual(a({ action: 'create', uuid, title: 'Published', kind: 'task' }), { uuid });
  const team = createTeam(robin.home, origin, 'default');
  renameSync(remote, remote + '.offline');
  team.queue({ op: 'create', project: team.canonical({ id: 'p-dddddddddd', name: 'Atlas', repos: { [origin]: { role: 'app' } } }) });
  renameSync(remote + '.offline', remote);
  const first = robin.request().projects.find(p => p.shared);
  assert.equal(first.name, 'Atlas');
  assert.equal(a({ action: 'refresh', project: first.id }).error, undefined);
  assert.equal(team.pending().length, 1);
  const version = alex.request().workspaces[scope].version;
  const config = createTeam(alex.home, null, 'default').config();
  writeFileSync(join(alex.home, 'projects/work', 'writer-' + writerKey('default', config) + '.json'), '{');
  assert.equal(alex.request({ action: 'refresh', project: alex.request().projects.find(p => p.shared).id, team: version }).error, undefined);
  const data = alex.request();
  assert.equal(data.items.find(i => i.uuid === uuid)?.title, 'Published');
  assert.match(data.warning, /display name for the team workspace/);
});

test('shared catalog names can be assigned and a repeated import does not disable writes', t => {
  const { a, robin, scope, project, git, put, remote } = setup(t);
  put('projects/work/catalog.json', { version: 1, projects: [
    { id: 'p-aaaaaaaaaa', items: [{ ...guide, assignee: 'Sam' }] },
    { id: 'p-bbbbbbbbbb', items: [{ ...guide, title: 'Repeated import' }] },
  ] });
  git('add', 'projects/work/catalog.json');
  git('commit', '-qm', 'Catalog fixture');
  git('push', '-q', remote, 'main');
  assert.deepEqual(a({ action: 'refresh' }), {});
  const data = robin.request();
  assert.ok(data.workspaces[scope].people.includes('Sam'));
  assert.ok(!data.people.includes('Sam'));
  assert.deepEqual(data.items.filter(item => item.uuid === guide.uuid).map(item => [item.project, item.title]),
    [[project('Books'), guide.title]]);
  const uuid = randomUUID();
  assert.deepEqual(a({ action: 'create', uuid, title: 'Follow-up', kind: 'task' }), { uuid });
  assert.deepEqual(a({ action: 'edit', uuid, before: { assignee: null }, changes: { assignee: 'Sam' } }), { uuid });
});
