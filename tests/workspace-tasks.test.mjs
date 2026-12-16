import assert from 'node:assert/strict';
import { execFile, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const workspace = fileURLToPath(new URL('../skills/oneshot/workspace.mjs', import.meta.url));
const runner = fileURLToPath(new URL('../skills/oneshot/run.mjs', import.meta.url));
const hook = fileURLToPath(new URL('../skills/oneshot/hook.sh', import.meta.url));
const exec = promisify(execFile);
const idFrom = (text) => /\b(t-[a-f0-9]{24})\b/.exec(text)?.[1];

function call(command, args, options) {
  const result = spawnSync(command, args, { ...options, encoding: 'utf8' });
  assert.equal(result.status, 0, `${args.join(' ')}\n${result.stderr}`);
  return result.stdout.trim();
}

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'oner-tasks-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const bare = join(root, 'team.git');
  const git = (...args) => call('git', args, { env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' } });
  git('init', '-q', '--bare', '-b', 'main', bare);
  const member = (name, repo = 'shop') => {
    const home = join(root, name);
    const cwd = join(home, 'checkout');
    mkdirSync(cwd, { recursive: true });
    const env = { ...process.env, HOME: home, ONER_WORKSPACE: join(home, 'workspace'),
      GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_ALLOW_PROTOCOL: 'file' };
    const options = { cwd, env };
    call('git', ['init', '-q', '-b', 'main'], options);
    call('git', ['remote', 'add', 'origin', `https://example.test/team/${repo}.git`], options);
    call('git', ['-c', 'user.name=Tester', '-c', 'user.email=tester@example.test', 'commit', '-qm', 'Initialize', '--allow-empty'], options);
    call('git', ['switch', '-qc', 'feature/work'], options);
    const ws = (...args) => call(process.execPath, [workspace, ...args], options);
    const attempt = (script, ...args) => spawnSync(process.execPath, [script, ...args], { ...options, encoding: 'utf8' });
    const show = (id) => JSON.parse(ws('task', 'show', id));
    const add = (key = 'DEMO-1') => idFrom(ws('task', 'add', '--outcome', key, '--tracker', 'https://tracker.example.test/work/demo',
      '--goal', 'Show total'));
    ws('connect', bare);
    ws('access', 'team');
    return { ws, attempt, show, add, options, async: (...args) => exec(process.execPath, [workspace, ...args], options) };
  };
  const alice = member('alice');
  const project = /\bp-[a-f0-9]{10}\b/.exec(alice.ws('project', 'add', '--name', 'Shop', '--purpose', 'Storefront'))[0];
  const bob = member('bob');
  return { root, bare, git, alice, bob, project, member };
}

test('task usage lists accepted disposition and entry state values', (t) => {
  const { alice } = fixture(t);
  const usage = alice.attempt(workspace, 'task');
  assert.equal(usage.status, 2);
  assert.match(usage.stderr, /task set .*--disposition queued\|deferred/);
  assert.match(usage.stderr, /task entry .*--state open\|done/);
});

test('assign, defer, and repeat one tracker outcome without starting a run or uploading local notes', (t) => {
  const { root, bare, alice, bob, git } = fixture(t);
  const id = alice.add();
  assert.ok(id);
  assert.equal(bob.add(), id);
  const distinct = bob.add('DEMO-2');
  assert.notEqual(distinct, id);
  alice.ws('task', 'set', id, '--executor', 'Claude Code', '--disposition', 'deferred');
  assert.match(bob.ws('task', 'list'), new RegExp(`${id}  deferred  Show total`));
  assert.equal(bob.show(id).executor, 'Claude Code');
  assert.match(bob.ws('list'), /^No tasks\.$/);
  const count = git('-C', bare, 'rev-list', '--count', 'main');
  assert.equal(alice.add(), id);
  assert.equal(git('-C', bare, 'rev-list', '--count', 'main'), count);
  const privateText = 'Private notes never appear in team Git';
  const opened = alice.attempt(runner, 'open', '--lane', 'fix', '--slug', 'total', '--team-task', id, '--request', privateText);
  assert.equal(opened.status, 0, opened.stderr);
  assert.match(opened.stdout, new RegExp(`Team task ${id}`));
  const result = alice.attempt(workspace, 'task', 'entry', id, 'checks', 'test', '--text', join(root, 'local.tap'));
  assert.equal(result.status, 2);
  assert.match(result.stderr, /local path/);
  const history = git('-C', bare, 'log', '-p', '--all');
  assert.doesNotMatch(history, new RegExp(privateText));
  assert.ok(!history.includes(root));
  assert.doesNotMatch(history, /oneshot\.md/);
});

test('retrying a completed check succeeds without another commit', (t) => {
  const { bare, alice, bob, git } = fixture(t);
  const id = alice.add();
  const entry = ['task', 'entry', id, 'checks', 'summary', '--text', 'Verified totals', '--state', 'done'];
  alice.ws(...entry);
  const head = git('-C', bare, 'rev-parse', 'main');
  bob.ws(...entry);
  assert.equal(git('-C', bare, 'rev-parse', 'main'), head);
  assert.deepEqual(bob.show(id).checks.summary, { text: 'Verified totals', state: 'done',
    initial: '72de18982c2c79f1b99cd1e7adfd9b2da4e4d9f14c7d613822e1ae35001e438f' });
});

test('a different request cannot silently reuse a key', (t) => {
  const { alice, bob } = fixture(t);
  const id = alice.add();
  alice.ws('task', 'entry', id, 'requests', 'totals', '--text', 'Add totals');
  const other = bob.attempt(workspace, 'task', 'entry', id, 'requests', 'totals', '--text', 'Show discounts');
  assert.equal(other.status, 2);
  assert.match(other.stderr, /different key/);
  assert.equal(bob.show(id).requests.totals.text, 'Add totals');
});

test('concurrent entries and field changes survive retry, plan dependencies are checked, and tasks stay in scope', async (t) => {
  const { bare, alice, bob, member, git } = fixture(t);
  const id = alice.add();
  const dependency = alice.add('DEMO-2');
  alice.ws('task', 'set', id, '--depends-on', dependency);
  const cycle = alice.attempt(workspace, 'task', 'set', dependency, '--depends-on', id);
  assert.equal(cycle.status, 2);
  assert.match(cycle.stderr, /acyclic/);
  alice.ws('task', 'entry', id, 'plan', 'total', '--text', 'Calculate total');
  alice.ws('task', 'entry', id, 'plan', 'receipt', '--text', 'Show receipt', '--parent', 'total');
  await Promise.all([
    alice.async('task', 'entry', id, 'requests', 'message-1', '--text', 'Also show tax'),
    bob.async('task', 'entry', id, 'requests', 'message-2', '--text', 'Use dollars'),
  ]);
  bob.ws('task', 'set', id, '--next', 'Check rounding');
  bob.ws('sync');
  alice.ws('sync');
  const count = git('-C', bare, 'rev-list', '--count', 'main');
  alice.ws('task', 'entry', id, 'requests', 'message-1', '--text', 'Also show tax');
  assert.equal(git('-C', bare, 'rev-list', '--count', 'main'), count);
  const task = bob.show(id);
  assert.deepEqual(Object.entries(task.requests).map(([key, { text, state }]) => [key, text, state]), [
    ['message-1', 'Also show tax', 'open'],
    ['message-2', 'Use dollars', 'open'],
  ]);
  assert.equal(task.next, 'Check rounding');
  assert.equal(task.plan.receipt.parent, 'total');
  assert.deepEqual(task.depends, [dependency]);
  assert.match(bob.ws('task', 'entry', id, 'requests', 'message-1', '--state', 'done'), /Saved and shared/);
  assert.equal(alice.show(id).requests['message-1'].state, 'done');
  const other = member('other', 'blog');
  other.ws('project', 'add', '--name', 'Blog', '--purpose', 'Publishing');
  assert.equal(other.ws('task', 'list'), 'No team tasks in this repository.');
  assert.equal(other.attempt(workspace, 'task', 'show', id).status, 2);
});

test('task refresh distinguishes offline state and conflicts and acknowledgement applies to one task', (t) => {
  const { bare, project, alice, bob, git } = fixture(t);
  const a = alice.add();
  const b = alice.add('DEMO-2');
  alice.ws('context', '--task', a);
  alice.ws('context', '--task', b);
  bob.show(a);
  renameSync(bare, `${bare}.away`);
  try {
    assert.equal(bob.attempt(workspace, 'task', 'refresh', a).status, 2);
    bob.ws('task', 'set', a, '--next', 'Verify the receipt');
  } finally {
    renameSync(`${bare}.away`, bare);
  }
  alice.ws('task', 'set', a, '--next', 'Verify the cart');
  bob.ws('sync');
  assert.match(alice.attempt(workspace, 'task', 'refresh', a).stderr, /Verify the cart.*Verify the receipt/);
  assert.equal(alice.attempt(workspace, 'task', 'refresh', b).status, 0);
  alice.ws('task', 'set', a, '--next', 'Verify the receipt and cart');
  assert.equal(JSON.parse(alice.ws('task', 'refresh', a)).next, 'Verify the receipt and cart');
  bob.ws('rule', 'add', project, '--text', 'Verify totals against the receipt', '--decision', 'Team lead', '--mandatory');
  const first = alice.attempt(workspace, 'task', 'refresh', a).stderr;
  assert.match(first, /Mandatory rule .* changed/);
  const review = (text) => /--revision ([a-f0-9]+)/.exec(text)[1];
  bob.ws('rule', 'add', project, '--text', 'Check item count too', '--decision', 'Team lead', '--mandatory');
  const stale = alice.attempt(workspace, 'rules', '--ack', '--task', a, '--revision', review(first));
  assert.equal(stale.status, 2);
  assert.match(stale.stderr, /Check item count too/);
  alice.ws('rules', '--ack', '--task', a, '--revision', review(stale.stderr));
  assert.equal(alice.attempt(workspace, 'task', 'refresh', a).status, 0);
  assert.equal(alice.attempt(workspace, 'task', 'refresh', b).status, 2);
  assert.equal(git('-C', bare, 'rev-list', '--count', '--merges', 'main'), '0');
});

test('a linked run shows only its task delta at a step boundary', (t) => {
  const { alice, bob } = fixture(t);
  const id = alice.add();
  const other = bob.add('DEMO-2');
  const opened = alice.attempt(runner, 'open', '--lane', 'fix', '--slug', 'total', '--team-task', id);
  assert.equal(opened.status, 0, opened.stderr);
  bob.ws('task', 'entry', other, 'requests', 'later', '--text', 'Change the account page');
  const next = alice.attempt(runner, 'next');
  assert.equal(next.status, 0, next.stderr);
  assert.doesNotMatch(next.stdout, /Team task .*changed|Change the account page/);
  bob.ws('task', 'entry', id, 'requests', 'tax', '--text', 'Also show tax');
  const delta = alice.attempt(runner, 'next');
  assert.match(delta.stdout, /Team task .*changed/);
  assert.match(delta.stdout, /Also show tax/);
  assert.doesNotMatch(alice.attempt(runner, 'next').stdout, /Also show tax/);
  const session = call('bash', [hook, '--host', 'codex'], {
    ...alice.options, input: JSON.stringify({ hook_event_name: 'SessionStart', cwd: alice.options.cwd, source: 'resume' }),
  });
  assert.match(session, /Also show tax/);
});

test('replaying an offline edit preserves unseen conflicts and concurrent definitions of one entry', (t) => {
  const { bare, alice, bob, member } = fixture(t);
  const carol = member('carol');
  const id = alice.add();
  alice.ws('task', 'set', id, '--next', 'Read the cart');
  bob.show(id);
  renameSync(bare, `${bare}.away`);
  try {
    bob.ws('task', 'set', id, '--next', 'Verify the receipt');
    bob.ws('task', 'entry', id, 'requests', 'latest', '--text', 'Show pre-tax total');
  } finally {
    renameSync(`${bare}.away`, bare);
  }
  alice.ws('task', 'set', id, '--next', 'Verify the discount');
  alice.ws('task', 'entry', id, 'requests', 'latest', '--text', 'Show after-tax total');
  carol.show(id);
  renameSync(bare, `${bare}.away`);
  try {
    carol.ws('task', 'set', id, '--next', 'Verify the tax');
  } finally {
    renameSync(`${bare}.away`, bare);
  }
  bob.ws('sync');
  carol.ws('sync');
  const conflicts = alice.show(id).conflicts;
  assert.deepEqual(conflicts.find((item) => item.path === 'next').versions,
    ['Verify the discount', 'Verify the receipt', 'Verify the tax']);
  assert.deepEqual(conflicts.find((item) => item.path === 'requests.latest.text').versions,
    ['Show after-tax total', 'Show pre-tax total']);
  alice.ws('task', 'entry', id, 'requests', 'latest', '--revise', 'Show both totals');
  const updated = alice.show(id);
  assert.equal(updated.requests.latest.text, 'Show both totals');
  assert.deepEqual(updated.conflicts.map((item) => item.path), ['next']);
});

test('a task keeps its ID when its product repository moves to another project', (t) => {
  const { alice, project, member } = fixture(t);
  const blog = member('blog', 'blog');
  const target = /\bp-[a-f0-9]{10}\b/.exec(blog.ws('project', 'add', '--name', 'Blog', '--purpose', 'Publishing'))[0];
  const id = alice.add();
  alice.ws('project', 'repo', project, '--remove');
  assert.equal(alice.attempt(workspace, 'task', 'show', id).status, 2);
  alice.ws('project', 'repo', target, '--role', 'site');
  assert.equal(alice.show(id).project, target);
  assert.equal(alice.add(), id);
});

test('a late validation failure prevents refresh only for the affected local task', (t) => {
  const { bare, alice, bob } = fixture(t);
  const a = alice.add();
  const b = alice.add('DEMO-2');
  bob.ws('task', 'list');
  renameSync(bare, `${bare}.away`);
  try {
    bob.ws('task', 'set', a, '--depends-on', b);
  } finally {
    renameSync(`${bare}.away`, bare);
  }
  alice.ws('task', 'set', b, '--depends-on', a);
  assert.match(bob.ws('sync'), /Set aside, not shared: Task dependencies must be acyclic/);
  const refused = bob.attempt(workspace, 'task', 'refresh', a);
  assert.equal(refused.status, 2);
  assert.match(refused.stderr, /Task dependencies must be acyclic/);
  assert.equal(bob.attempt(workspace, 'task', 'refresh', b).status, 0);
});

test('a read-back before starting does not count as reading initial mandatory rules', (t) => {
  const { alice, bob, project } = fixture(t);
  const id = alice.add();
  bob.ws('rule', 'add', project, '--text', 'Use whole cents', '--decision', 'Team lead', '--mandatory');
  assert.equal(alice.attempt(workspace, 'task', 'refresh', id).status, 0);
  const opened = alice.attempt(runner, 'open', '--lane', 'fix', '--slug', 'total', '--team-task', id);
  assert.equal(opened.status, 0, opened.stderr);
  assert.match(opened.stdout, /mandatory: Use whole cents/);
});

test('identical queued adds do not undo a finished entry or fail after a repository move', (t) => {
  const { bare, alice, bob, project, member } = fixture(t);
  const blog = member('blog', 'blog');
  const target = /\bp-[a-f0-9]{10}\b/.exec(blog.ws('project', 'add', '--name', 'Blog', '--purpose', 'Publishing'))[0];
  const id = alice.add();
  bob.show(id);
  renameSync(bare, `${bare}.away`);
  try {
    bob.add('DEMO-2');
    bob.ws('task', 'entry', id, 'requests', 'tax', '--text', 'Show tax');
  } finally {
    renameSync(`${bare}.away`, bare);
  }
  const other = alice.add('DEMO-2');
  alice.ws('task', 'entry', id, 'requests', 'tax', '--text', 'Show tax');
  alice.ws('task', 'entry', id, 'requests', 'tax', '--state', 'done');
  alice.ws('project', 'repo', project, '--remove');
  alice.ws('project', 'repo', target, '--role', 'site');
  assert.equal(bob.ws('sync'), 'Up to date.');
  assert.equal(JSON.parse(bob.ws('task', 'refresh', id)).requests.tax.state, 'done');
  assert.equal(JSON.parse(bob.ws('task', 'refresh', other)).project, target);
});

test('team Git refuses token-shaped tracker IDs and entry keys', (t) => {
  const { alice, git, bare } = fixture(t);
  const id = alice.add();
  const marker = `ghp_${'x'.repeat(36)}`;
  const create = alice.attempt(workspace, 'task', 'add', '--outcome', marker,
    '--tracker', 'https://tracker.example.test/work/demo', '--goal', 'Show total');
  const entry = alice.attempt(workspace, 'task', 'entry', id, 'requests', marker, '--text', 'Show tax');
  assert.equal(create.status, 2);
  assert.match(create.stderr, /holds a secret/);
  assert.equal(entry.status, 2);
  assert.match(entry.stderr, /holds a secret/);
  assert.ok(!git('-C', bare, 'log', '-p', '--all').includes(marker));
});

test('a linked run waits for a Git read before first starting', (t) => {
  const { bare, alice } = fixture(t);
  const id = alice.add();
  renameSync(bare, `${bare}.away`);
  try {
    const opened = alice.attempt(runner, 'open', '--lane', 'fix', '--slug', 'total', '--team-task', id);
    assert.equal(opened.status, 2);
    assert.match(opened.stderr, /Could not confirm the latest task in team Git/);
    assert.equal(alice.ws('list'), 'No tasks.');
  } finally {
    renameSync(`${bare}.away`, bare);
  }
  assert.equal(alice.attempt(runner, 'open', '--lane', 'fix', '--slug', 'total', '--team-task', id).status, 0);
});

test('an older invalid task field does not bypass validation of a new edit', (t) => {
  const { alice } = fixture(t);
  const id = alice.add();
  const task = alice.show(id);
  const clone = join(alice.options.env.ONER_WORKSPACE, 'team', 'repo');
  writeFileSync(join(clone, 'tasks', `${id}.json`), JSON.stringify({ ...task, goal: ' ', outcome: `ghp_${'x'.repeat(36)}` }));
  const git = (...args) => call('git', ['-C', clone, '-c', 'user.name=Tester', '-c', 'user.email=tester@example.invalid', ...args], alice.options);
  git('add', 'tasks');
  git('commit', '-qm', 'Simulate an older task record');
  git('push', '-q', 'origin', 'main');
  const edit = alice.attempt(workspace, 'task', 'set', id, '--goal', 'First line\nSecond line');
  assert.equal(edit.status, 2);
  assert.match(edit.stderr, /Task goal must be a single line/);
  const disposition = alice.attempt(workspace, 'task', 'set', id, '--disposition', 'invalid');
  assert.equal(disposition.status, 2);
  assert.match(disposition.stderr, /Use queued or deferred/);
  alice.ws('task', 'set', id, '--next', 'Verify the receipt');
  assert.equal(alice.show(id).next, 'Verify the receipt');
  assert.equal(alice.show(id).goal, ' ');
  assert.equal(alice.show(id).disposition, 'queued');
});
