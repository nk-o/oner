import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';

const launcher = resolve('bin/oner.mjs');
const workspace = resolve('skills/oneshot/workspace.mjs');

function fixture(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'oner-agents-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const member = (writer, client) => {
    const home = join(root, writer);
    mkdirSync(home);
    const options = { cwd: home, encoding: 'utf8', env: { ...process.env, HOME: home,
      ONER_WORKSPACE: join(home, 'workspace'), GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_ALLOW_PROTOCOL: 'file' } };
    const installed = process.env.ONER_TEST_INSTALL;
    const run = (command, ...args) => execFileSync(command, args, options).trim();
    const git = (...args) => run('git', ...args);
    const ws = (...args) => run(process.execPath, installed ? join(installed, client, 'skills/oneshot/workspace.mjs') : workspace, ...args);
    const cli = (verb, data, status = 0) => {
      const file = installed ? join(installed, '.local/bin/oner') : launcher;
      const result = spawnSync(process.execPath, [file, 'projects', verb, ...(data === undefined ? [] : ['--stdin'])],
        { ...options, input: typeof data === 'string' ? data : JSON.stringify(data), maxBuffer: 8 * 1024 * 1024 });
      assert.equal(result.status, status, verb + ': ' + (result.stderr || result.stdout).slice(0, 400));
      return JSON.parse(result.stdout);
    };
    git('init', '-qb', 'main');
    git('remote', 'add', 'origin', 'https://example.test/team/shop.git');
    const connect = (name, repo, init = true) => {
      const remote = join(root, name + '.git');
      if (init) git('init', '-q', '--bare', '-b', 'main', remote);
      git('remote', 'set-url', 'origin', 'https://example.test/team/' + repo + '.git');
      ws('connect', remote, '--workspace', name);
      ws('access', 'team', '--workspace', name);
      if (init) ws('project', 'add', '--name', 'Shop', '--purpose', 'Storefront');
      const { id: project, team } = cli('list').projects.find(p => p.workspace === name);
      assert.equal(cli('identify', { project, team, name: writer }).state, 'confirmed');
      return { project, team, writer };
    };
    const panel = body => JSON.parse(run(process.execPath, '--input-type=module', '-e',
      `import { projects } from ${JSON.stringify(new URL('../panel/projects.mjs', import.meta.url))};
       console.log(JSON.stringify(projects(${JSON.stringify(body)})));`));
    return { cli, git, ws, connect, panel };
  };
  return { root, member, ...member('Alex', '.codex') };
}

test('Projects CLI requires exact scope and reads Unicode, closed work and literal IDs without a running panel', t => {
  const { cli } = fixture(t);
  const project = 'personal';
  assert.equal(cli('list').projects[0].id, project);
  for (const bad of ['', '{', '[]', '{}', '{"project":"unknown"}']) assert.ok(cli('search', bad, 2).error);
  const operation = randomUUID();
  const data = { project, operation, title: 'Café', description: 'First\nparagraph' };
  assert.equal(cli('create', data).uuid, operation);
  assert.equal(cli('create', data).state, 'confirmed');
  assert.equal(cli('search', { project, query: 'CAFÉ' }).items.length, 1);
  assert.deepEqual(cli('search', { project, query: 'ON-11' }).items, []);
  const { item } = cli('read', { project, id: 'ON-1' });
  assert.equal(item.description, data.description);
  assert.equal(cli('read', { project, id: 'ON-' }, 2).state, 'blocked');
  const edit = { project, uuid: item.uuid, operation: randomUUID(), before: { status: 'To do' }, changes: { status: 'Done' } };
  assert.equal(cli('edit', edit).state, 'confirmed');
  assert.deepEqual(cli('search', { project }).items, []);
  assert.equal(cli('search', { project, all: true }).items[0].status, 'Done');
  assert.equal(cli('edit', { ...edit, operation: randomUUID(), changes: { status: 'Backlog' } }, 1).state, 'conflict');
  assert.equal(cli('read', { project, uuid: item.uuid }).item.status, 'Done');
  assert.equal(cli('edit', { ...edit, operation: randomUUID(), before: { bucket: 'work' }, changes: { bucket: 'archive' } }).state, 'confirmed');
  assert.equal(cli('search', { project, all: true }).items[0].bucket, 'archive');
  cli('create', { project, operation: randomUUID(), title: 'ON-1 migration' });
  assert.equal(cli('search', { project, query: 'ON-1' }).items[0].title, 'ON-1 migration');
  assert.equal(cli('search', { project, query: 'ON-1', all: true }).items[0].uuid, item.uuid);
  assert.equal(cli('read', { project, reference: 'oner:' + item.uuid }).item.title, 'Café');
});

test('session context names the task home, and a search there returns what a write needs', t => {
  const { root, member, cli, ws, connect } = fixture(t);
  const team = connect('east', 'shop');
  const newcomer = member('Robin', '.claude');
  newcomer.git('remote', 'set-url', 'origin', 'https://example.test/team/shop.git');
  newcomer.ws('connect', join(root, 'east.git'), '--workspace', 'east');
  newcomer.ws('access', 'team', '--workspace', 'east');
  assert.equal(newcomer.cli('search', { project: team.project }).writer, null);
  for (const context of [ws('context'), ws('context', '--hook')]) {
    assert.ok(context.split('\n').includes(`Task home: Oner project ${team.project}`), context);
  }
  const found = cli('search', { project: team.project });
  assert.deepEqual({ project: found.project, team: found.team, writer: found.writer }, team);
  const operation = randomUUID();
  assert.equal(cli('create', { ...team, operation, title: 'Receipt totals' }).state, 'confirmed');
  const read = cli('read', { project: team.project, uuid: operation });
  assert.deepEqual({ project: read.project, team: read.team, writer: read.writer }, team);

  ws('access', 'rules', '--workspace', 'east');
  assert.doesNotMatch(ws('context'), /Task home/);
});

test('Projects CLI shows the values an edit accepts before the edit, and the guide uses the same statuses', t => {
  const { root, cli, connect, git } = fixture(t);
  const project = 'personal';
  const uuid = randomUUID();
  cli('create', { project, operation: uuid, title: 'Receipts' });
  const { item, allowed } = cli('read', { project, uuid });
  assert.deepEqual(cli('list').allowed, allowed);
  assert.deepEqual(cli('search', { project }).allowed, allowed);
  const set = (field, value, status = 0) => cli('edit', { project, uuid, operation: randomUUID(),
    before: { [field]: cli('read', { project, uuid }).item[field] ?? null }, changes: { [field]: value } }, status);
  for (const [field, values] of Object.entries(allowed)) {
    for (const value of values) assert.equal(set(field, value).state, 'confirmed', field + ': ' + value);
  }
  const readOnly = ['uuid', 'project', 'id', 'creator', 'comments', 'createdAt', 'updatedAt'];
  const open = ['title', 'description', 'assignee', 'executor', 'plan'];
  assert.deepEqual(Object.keys(item).sort(), [...readOnly, ...open, ...Object.keys(allowed)].sort());
  for (const field of open) assert.equal(set(field, 'Anything').state, 'confirmed', field);

  const help = execFileSync(process.execPath, [launcher, 'projects', '--help'], { encoding: 'utf8' });
  for (const [field, values] of Object.entries(allowed)) assert.ok(help.includes(`\n${field}  ${values.join(', ')}\n`), field);
  const guide = readFileSync('skills/issue-tracker/references/writing.md', 'utf8').split('| Moment | Status | Write |')[1].split('\n\n')[0];
  const named = guide.split('\n').flatMap(row => [...(row.split('|')[2] ?? '').matchAll(/`([^`]+)`/g)].map(match => match[1]));
  assert.deepEqual(named.sort(), [...allowed.status].sort());

  const team = connect('east', 'shop');
  const seed = join(root, 'seed');
  git('clone', '-q', join(root, 'east.git'), seed);
  mkdirSync(join(seed, 'projects/work'), { recursive: true });
  writeFileSync(join(seed, 'projects/work/catalog.json'), JSON.stringify({ version: 1, projects: [{ id: team.project.split(':')[2],
    items: [{ uuid, id: 'SHOP-1', title: 'Receipts', description: '', kind: 'task', bucket: 'work', status: 'Completed',
      creator: 'robin@example.test', assignee: 'Robin', comments: [{ author: 'Robin', body: 'Sent' }], attachments: [] }] }] }));
  git('-C', seed, 'add', '-A');
  git('-C', seed, '-c', 'user.name=Robin', '-c', 'user.email=robin@example.invalid', 'commit', '-qm', 'Import');
  git('-C', seed, 'push', '-q', 'origin', 'main');
  const shared = cli('read', { project: team.project, uuid, refresh: true });
  assert.deepEqual(shared.allowed, { ...allowed, assignee: [null, 'Robin', 'Alex'] });
  const before = { status: 'Completed', assignee: 'Robin' };
  for (const assignee of ['Alex', 'Robin', null]) {
    const changes = { status: 'In progress', assignee };
    assert.equal(cli('edit', { ...team, uuid, operation: randomUUID(), before, changes }).state, 'confirmed', String(assignee));
    Object.assign(before, changes);
  }
});

test('Projects CLI scopes identical records, denies stale or revoked writers, and retries an offline comment once', t => {
  const { root, cli, connect, ws } = fixture(t);
  const east = connect('east', 'shop');
  const west = connect('west', 'store');
  const uuid = randomUUID();
  for (const context of [east, west]) {
    const input = { ...context, operation: uuid, title: context === east ? 'First' : 'Second' };
    assert.equal(cli('create', input).state, 'confirmed');
    assert.equal(cli('create', input).state, 'confirmed');
  }
  assert.equal(cli('read', { project: east.project, uuid }).item.title, 'First');
  assert.equal(cli('comment', { ...east, uuid, operation: randomUUID(), text: 'a'.repeat(2 * 1024 * 1024 + 1) }, 1).state, 'blocked');
  assert.equal(cli('register', { ...east, uuid, goal: 'Wrong checkout' }, 1).state, 'blocked');
  const operation = randomUUID();
  const comment = { ...east, uuid, operation, text: 'Ready to review' };
  assert.equal(cli('comment', { ...comment, team: west.team }, 1).state, 'blocked');
  assert.equal(cli('comment', { ...comment, writer: 'Someone else' }, 1).state, 'blocked');
  const remote = join(root, 'east.git');
  renameSync(remote, remote + '.offline');
  const first = { ...comment, text: 'First review', operation: randomUUID() };
  assert.equal(cli('comment', first, 1).state, 'pending');
  assert.equal(cli('comment', comment, 1).state, 'pending');
  assert.equal(cli('comment', comment, 1).state, 'pending');
  assert.equal(cli('read', { project: east.project, uuid, refresh: true }, 1).state, 'blocked');
  assert.equal(cli('read', { project: east.project, uuid }).freshness, 'local');
  renameSync(remote + '.offline', remote);
  assert.equal(cli('retry', { ...east, operation }).state, 'confirmed');
  assert.equal(cli('comment', comment).state, 'confirmed');
  assert.deepEqual(cli('read', { project: east.project, uuid }).item.comments.map(c => c.body), [first.text, comment.text]);
  assert.deepEqual(cli('read', { project: west.project, uuid }).item.comments, []);
  const queued = { ...comment, ...west, operation: randomUUID() };
  const second = join(root, 'west.git');
  renameSync(second, second + '.offline');
  assert.equal(cli('comment', queued, 1).state, 'pending');
  ws('access', 'rules', '--workspace', 'west');
  renameSync(second + '.offline', second);
  assert.equal(cli('retry', { ...west, operation: queued.operation }, 1).state, 'blocked');
  assert.deepEqual(cli('read', { project: west.project, uuid, refresh: true }).item.comments, []);
  assert.equal(cli('comment', { ...comment, ...west }, 1).state, 'blocked');
  ws('connect', '--personal', '--workspace', 'west');
  assert.equal(cli('create', { ...west, operation: randomUUID(), title: 'Disconnected' }, 1).state, 'blocked');
  assert.equal(cli('read', { project: east.project, uuid }).item.title, 'First');
  assert.deepEqual(cli('search', { project: 'personal', all: true }).items, []);
});

test('native Oner assignment links one shared outcome across agents and keeps technical checks off the issue', t => {
  const { root, member, cli, connect, ws, git } = fixture(t);
  const a = connect('studio', 'shop');
  const b = member('Robin', '.claude');
  const other = b.connect('studio', 'shop', false);
  const uuid = randomUUID();
  cli('create', { ...a, operation: uuid, title: 'Receipts' });
  const read = b.cli('read', { project: other.project, uuid, refresh: true });
  assert.equal(read.item.title, 'Receipts');
  const update = { uuid, before: { title: 'Receipts' } };
  cli('edit', { ...a, ...update, operation: randomUUID(), changes: { title: 'Receipt totals' } });
  const conflict = b.cli('edit', { ...other, ...update, operation: randomUUID(), changes: { title: 'Totals' } }, 1);
  assert.equal(conflict.state, 'conflict');
  assert.equal(conflict.conflicts.title, 'Receipt totals');
  const resolveConflict = { ...other, uuid, operation: randomUUID(), before: { title: 'Receipt totals' },
    changes: { title: 'Review receipt totals' }, replace: conflict.replace, replacesOperation: conflict.replacesOperation };
  assert.equal(b.cli('edit', resolveConflict).state, 'confirmed');
  assert.equal(b.cli('edit', resolveConflict).state, 'confirmed');
  b.cli('comment', { ...other, uuid, operation: randomUUID(), text: 'Ready' });
  cli('edit', { ...a, uuid, operation: randomUUID(), before: { assignee: null }, changes: { assignee: 'Robin' } });
  const registration = { ...a, uuid, goal: 'Check receipt totals' };
  const hook = join(root, 'studio.git/hooks/pre-receive');
  writeFileSync(hook, '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  const queued = cli('register', registration, 1);
  assert.equal(queued.state, 'pending');
  rmSync(hook);
  const { task } = cli('register', registration);
  assert.equal(task, queued.task);
  assert.match(task, /^t-[a-f0-9]{24}$/);
  assert.equal(b.cli('register', { ...registration, ...other }).task, task);
  ws('task', 'set', task, '--executor', 'Codex');
  ws('task', 'entry', task, 'checks', 'test', '--text', 'Verified totals', '--state', 'done');
  const details = JSON.parse(b.ws('task', 'refresh', task));
  assert.equal(details.tracker, 'oner:' + uuid);
  assert.equal(details.executor, 'Codex');
  assert.equal(details.checks.test.state, 'done');
  const { item } = b.cli('read', { project: other.project, uuid, refresh: true });
  assert.equal(item.title, 'Review receipt totals');
  assert.equal(item.assignee, 'Robin');
  assert.equal(item.executor, null);
  assert.deepEqual(item.comments.map(c => c.body), ['Ready']);
  assert.equal(b.cli('search', { project: other.project, all: true }).items.length, 1);
  git('remote', 'set-url', 'origin', 'https://example.test/team/docs.git');
  ws('access', 'team', '--workspace', 'studio');
  ws('project', 'add', '--name', 'Docs', '--purpose', 'Guides');
  const next = cli('list').projects.find(p => p.name === 'Docs').id;
  const move = { ...a, uuid, operation: randomUUID(), before: { project: a.project }, changes: { project: next } };
  assert.equal(cli('edit', move).state, 'confirmed');
  assert.equal(cli('edit', move).state, 'confirmed');
  assert.equal(b.cli('read', { project: other.project, reference: details.tracker, refresh: true }).item.project, next);
  assert.equal(b.cli('read', { project: other.project, uuid }, 2).state, 'blocked');
});

test('personal edit receipts survive an intervening panel edit, reject key reuse and confirm repeated moves', t => {
  const { root, cli, panel } = fixture(t);
  const project = 'personal';
  const destination = 'visual-portfolio';
  const work = join(root, 'Alex', 'workspace', 'projects', 'work');
  mkdirSync(work, { recursive: true });
  writeFileSync(join(work, destination + '.json'), JSON.stringify({
    version: 1, project: { id: destination, name: 'Field guides' },
    items: [{ uuid: randomUUID(), id: 'TEST-1', title: 'Imported guide', kind: 'task', bucket: 'work',
      status: 'To do', description: '', comments: [], attachments: [] }],
  }));
  const uuid = randomUUID();
  cli('create', { project, operation: uuid, title: 'Before' });
  const edit = { project, uuid, operation: randomUUID(), before: { title: 'Before' }, changes: { title: 'After' } };
  assert.equal(cli('edit', edit).state, 'confirmed');
  assert.deepEqual(panel({ action: 'edit', uuid, before: { title: 'After' }, changes: { title: 'Before' } }), { uuid });
  assert.equal(cli('edit', edit).state, 'confirmed');
  assert.equal(cli('read', { project, uuid }).item.title, 'Before');
  assert.equal(cli('edit', { ...edit, changes: { title: 'Different' } }, 1).state, 'blocked');
  assert.equal(panel({ ...edit, action: 'edit', operation: 'bad' }).status, 400);
  const move = { project, uuid, operation: randomUUID(), before: { project }, changes: { project: destination } };
  assert.equal(cli('edit', move).state, 'confirmed');
  assert.equal(cli('edit', move).state, 'confirmed');
  assert.equal(cli('read', { project: destination, uuid }).item.title, 'Before');
});

test('private filings stay in Personal and hyphenated search terms do not match ID prefixes', t => {
  const { cli, panel, connect } = fixture(t);
  const team = connect('studio', 'shop');
  const uuid = randomUUID();
  panel({ action: 'create', project: team.project, title: 'On-call UTF-8', kind: 'task', uuid });
  const project = 'personal';
  assert.equal(cli('read', { project, uuid }).item.title, 'On-call UTF-8');
  assert.equal(cli('search', { project, query: 'on-call' }).items[0].uuid, uuid);
  assert.equal(cli('search', { project, query: 'utf-8' }).items[0].uuid, uuid);
  for (let i = 2; i <= 10; i++) cli('create', { project, operation: randomUUID(), title: 'Extra ' + i });
  assert.deepEqual(cli('search', { project, query: 'ON-1 Extra' }).items, []);
  assert.equal(cli('search', { project, query: 'ON-10 Extra' }).items[0].title, 'Extra 10');
  cli('comment', { project, uuid, operation: randomUUID(), text: 'Private' });
  assert.equal(cli('read', { project, uuid }).item.comments[0].body, 'Private');
  assert.deepEqual(cli('search', { project: team.project, all: true }).items, []);
});

test('registration resumes from the owning repository when a teammate moved the issue while the push was pending', t => {
  const { root, member, cli, connect } = fixture(t);
  const a = connect('studio', 'shop');
  const b = member('Robin', '.claude');
  const other = b.connect('studio', 'shop', false);
  b.git('remote', 'set-url', 'origin', 'https://example.test/team/docs.git');
  b.ws('access', 'team', '--workspace', 'studio');
  b.ws('project', 'add', '--name', 'Docs', '--purpose', 'Guides');
  const next = b.cli('list').projects.find(p => p.name === 'Docs').id;
  const uuid = randomUUID();
  cli('create', { ...a, operation: uuid, title: 'Summer' });
  const input = { ...a, uuid, goal: 'Summer' };
  const hook = join(root, 'studio.git/hooks/pre-receive');
  writeFileSync(hook, '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  const queued = cli('register', input, 1);
  assert.equal(queued.state, 'pending');
  rmSync(hook);
  b.cli('read', { project: other.project, uuid, refresh: true });
  b.cli('edit', { ...other, uuid, operation: randomUUID(), before: { project: other.project }, changes: { project: next } });
  assert.equal(cli('register', input).task, queued.task);
  b.git('remote', 'set-url', 'origin', 'https://example.test/team/shop.git');
  assert.equal(JSON.parse(b.ws('task', 'refresh', queued.task)).tracker, 'oner:' + uuid);
  const unrelated = randomUUID();
  b.cli('create', { ...other, project: next, operation: unrelated, title: 'Other' });
  assert.equal(cli('register', { ...input, uuid: unrelated }, 1).state, 'blocked');
});
