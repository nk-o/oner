import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';

const launcher = resolve('bin/oner.mjs');

function fixture(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'oner-agents-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const member = (writer, client) => {
    const home = join(root, writer);
    mkdirSync(home);
    const options = { cwd: home, encoding: 'utf8', env: { ...process.env, HOME: home,
      ONER_WORKSPACE: join(home, 'workspace'), GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_ALLOW_PROTOCOL: 'file' } };
    const run = (command, ...args) => execFileSync(command, args, options).trim();
    const git = (...args) => run('git', ...args);
    const cli = (verb, data, status = 0) => {
      const result = spawnSync(process.execPath, [launcher, 'projects', verb, ...(data === undefined ? [] : ['--stdin'])],
        { ...options, input: typeof data === 'string' ? data : JSON.stringify(data), maxBuffer: 8 * 1024 * 1024 });
      assert.equal(result.status, status, verb + ': ' + (result.stderr || result.stdout).slice(0, 400));
      return JSON.parse(result.stdout);
    };
    git('init', '-qb', 'main');
    git('remote', 'add', 'origin', 'https://example.test/team/shop.git');
    const panel = body => JSON.parse(run(process.execPath, '--input-type=module', '-e',
      `import { projects } from ${JSON.stringify(new URL('../panel/projects.mjs', import.meta.url))};
       console.log(JSON.stringify(projects(${JSON.stringify(body)})));`));
    return { cli, git, panel };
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
  assert.equal(cli('edit', { ...edit, operation: randomUUID(), before: { priority: null }, changes: { priority: 'High' } }).state, 'confirmed');
  assert.deepEqual(cli('edit', { ...edit, operation: randomUUID(), before: { priority: null }, changes: { priority: 'Low' } }, 1).conflicts, { priority: 'High' });
  assert.equal(cli('edit', { ...edit, operation: randomUUID(), before: { bucket: 'work' }, changes: { bucket: 'archive' } }).state, 'confirmed');
  assert.equal(cli('search', { project, all: true }).items[0].bucket, 'archive');
  cli('create', { project, operation: randomUUID(), title: 'ON-1 migration' });
  assert.equal(cli('search', { project, query: 'ON-1' }).items[0].title, 'ON-1 migration');
  assert.equal(cli('search', { project, query: 'ON-1', all: true }).items[0].uuid, item.uuid);
  assert.equal(cli('read', { project, reference: 'oner:' + item.uuid }).item.title, 'Café');
});

test('Projects CLI shows the values an edit accepts before the edit', t => {
  const { cli } = fixture(t);
  const project = 'personal';
  const uuid = randomUUID();
  cli('create', { project, operation: uuid, title: 'Receipts' });
  const { item, allowed } = cli('read', { project, uuid });
  assert.deepEqual(cli('list').allowed, allowed);
  assert.deepEqual(cli('search', { project }).allowed, allowed);
  const set = (field, value, status = 0) => cli('edit', { project, uuid, operation: randomUUID(),
    before: { [field]: (field === 'priority' ? cli('read', { project, uuid }).item.priority?.name : cli('read', { project, uuid }).item[field]) ?? null }, changes: { [field]: value } }, status);
  for (const [field, values] of Object.entries(allowed)) {
    for (const value of values) assert.equal(set(field, value).state, 'confirmed', field + ': ' + value);
  }
  const readOnly = ['uuid', 'project', 'id', 'creator', 'comments', 'createdAt', 'updatedAt', 'working', 'question'];
  const open = ['title', 'description', 'assignee', 'executor', 'plan'];
  assert.deepEqual(Object.keys(item).sort(), [...readOnly, ...open, ...Object.keys(allowed)].sort());
  for (const field of open) assert.equal(set(field, 'Anything').state, 'confirmed', field);

  const help = execFileSync(process.execPath, [launcher, 'projects', '--help'], { encoding: 'utf8' });
  for (const [field, values] of Object.entries(allowed)) assert.ok(help.includes(`\n${field}  ${values.map(String).join(', ')}\n`), field);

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

test('search finds words in any order and lists title matches first', t => {
  const { cli } = fixture(t);
  const project = 'personal';
  const titles = query => cli('search', { project, query }).items.map(item => item.title);
  cli('create', { project, operation: randomUUID(), title: 'Pricing notes', description: 'Ask Polar about pilot refunds' });
  cli('create', { project, operation: randomUUID(), title: 'Live pilot: Ghost Kit subscribers switch and renew on Polar' });
  assert.deepEqual(titles('polar pilot'), ['Live pilot: Ghost Kit subscribers switch and renew on Polar', 'Pricing notes']);
  assert.deepEqual(titles('polar'), ['Live pilot: Ghost Kit subscribers switch and renew on Polar', 'Pricing notes']);
});

test('hyphenated search terms do not match ID prefixes', t => {
  const { cli } = fixture(t);
  const project = 'personal';
  const uuid = randomUUID();
  cli('create', { project, operation: uuid, title: 'On-call UTF-8' });
  assert.equal(cli('search', { project, query: 'on-call' }).items[0].uuid, uuid);
  assert.equal(cli('search', { project, query: 'utf-8' }).items[0].uuid, uuid);
  for (let i = 2; i <= 10; i++) cli('create', { project, operation: randomUUID(), title: 'Extra ' + i });
  assert.deepEqual(cli('search', { project, query: 'ON-1 Extra' }).items, []);
  assert.equal(cli('search', { project, query: 'ON-10 Extra' }).items[0].title, 'Extra 10');
  cli('comment', { project, uuid, operation: randomUUID(), text: 'Private' });
  assert.equal(cli('read', { project, uuid }).item.comments[0].body, 'Private');
});
