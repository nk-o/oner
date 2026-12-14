import assert from 'node:assert/strict';
import { execFile, spawn, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

// Two members are two independent stores and checkouts on this one computer, each talking to
// real bare Git repositories: a team repository and a product repository reached over a
// stand-in for ssh. They simulate two computers; they are not two computers.
const repoRoot = fileURLToPath(new URL('..', import.meta.url));
const workspace = join(repoRoot, 'skills/oneshot/workspace.mjs');
const runner = join(repoRoot, 'skills/oneshot/run.mjs');
const exec = promisify(execFile);
const idFrom = (text) => /\b(t-[a-f0-9]{24})\b/.exec(text)?.[1];
const attemptFrom = (text) => /\b(a-[a-f0-9]{24})\b/.exec(text)?.[1];
const quietGit = { GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' };

function call(command, args, options) {
  const result = spawnSync(command, args, { ...options, encoding: 'utf8' });
  assert.equal(result.status, 0, `${args.join(' ')}\n${result.stderr}`);
  return result.stdout.trim();
}

const until = async (check, what) => {
  for (let tries = 0; tries < 300; tries += 1) {
    if (check()) return;
    await new Promise((done) => setTimeout(done, 50));
  }
  assert.fail(`timed out waiting for ${what}`);
};

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'oner-handoff-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const env = { ...process.env, ...quietGit };
  const git = (...args) => call('git', args, { env });
  const team = join(root, 'team.git');
  git('init', '-q', '--bare', '-b', 'main', team);
  mkdirSync(join(root, 'remote', 'team'), { recursive: true });
  const product = join(root, 'remote', 'team', 'shop.git');
  git('init', '-q', '--bare', '-b', 'main', product);
  // Stands in for ssh: runs the Git server command against the folder named by its path.
  const ssh = join(root, 'ssh.sh');
  writeFileSync(ssh, `#!/bin/sh\nwhile [ $# -gt 1 ]; do shift; done\ncd '${join(root, 'remote')}' || exit 1\nexec sh -c "$(printf %s "$1" | sed "s#'/#'./#")"\n`);
  chmodSync(ssh, 0o755);
  const member = (name) => {
    const home = join(root, name);
    const cwd = join(home, 'checkout');
    mkdirSync(home, { recursive: true });
    const memberEnv = { ...env, HOME: home, NODE_OPTIONS: `--import=${new URL('./fixtures/workspace-confirm.mjs', import.meta.url)}`, ONER_WORKSPACE: join(home, 'workspace'), GIT_ALLOW_PROTOCOL: 'file:ssh',
      GIT_SSH_COMMAND: ssh, GIT_SSH_VARIANT: 'simple' };
    const options = { cwd, env: memberEnv };
    call('git', ['clone', '-q', 'ssh://example.test/team/shop.git', cwd], { env: memberEnv });
    const g = (...args) => call('git', ['-c', 'user.name=Tester', '-c', 'user.email=tester@example.test', ...args], options);
    if (!g('branch', '--list', '-r')) {
      g('commit', '-qm', 'Initialize', '--allow-empty');
      g('push', '-q', 'origin', 'HEAD:main');
    }
    g('switch', '-qc', 'feature/work');
    const run = (script, ...args) => spawnSync(process.execPath, [script, ...args], { ...options, encoding: 'utf8' });
    const ws = (...args) => call(process.execPath, [workspace, ...args], options);
    const wsTry = (...args) => run(workspace, ...args);
    const later = (...args) => exec(process.execPath, [workspace, ...args], options).then(
      ({ stdout }) => ({ status: 0, stdout, stderr: '' }), (error) => ({ status: error.code, stdout: error.stdout, stderr: error.stderr }));
    const show = (id) => JSON.parse(ws('task', 'show', id));
    ws('connect', team);
    ws('access', 'team', '--org', 'example.test/team');
    return { name, home, cwd, env: memberEnv, options, g, run, ws, wsTry, later, show };
  };
  const alice = member('alice');
  alice.ws('project', 'add', '--name', 'Shop', '--purpose', 'Storefront');
  const bob = member('bob');
  const add = (key = 'DEMO-1', who = alice) => idFrom(who.ws('task', 'add', '--outcome', key, '--tracker', `https://tracker.example.test/work/${key}`, '--goal', 'Show total'));
  const shared = (id) => {
    const text = spawnSync('git', ['-C', team, 'show', `main:attempts/${id}.json`], { env, encoding: 'utf8' });
    return text.status === 0 ? JSON.parse(text.stdout) : null;
  };
  const commits = () => Number(git('-C', team, 'rev-list', '--count', 'main'));
  return { root, team, product, git, env, member, alice, bob, add, shared, commits };
}

test('two computers start one task at once and only one attempt runs', async (t) => {
  const { alice, bob, add, shared } = fixture(t);
  for (const key of ['RACE-1', 'RACE-2', 'RACE-3', 'RACE-4']) {
    const id = add(key);
    bob.ws('task', 'list');
    const results = await Promise.all([alice.later('task', 'start', id), bob.later('task', 'start', id)]);
    const won = results.filter((result) => result.status === 0);
    assert.equal(won.length, 1, results.map((result) => result.stdout + result.stderr).join('\n'));
    const lost = results.find((result) => result.status !== 0);
    assert.equal(lost.status, 2);
    assert.match(lost.stderr, /has held task|changed after it was read/);
    const record = shared(id);
    assert.equal(record.attempt.state, 'running');
    assert.equal(record.attempt.id, attemptFrom(won[0].stdout));
    assert.deepEqual(record.history, []);
  }
});

test('two starts of one task on one computer give one attempt', async (t) => {
  const { alice, add, shared, commits } = fixture(t);
  const id = add();
  const before = commits();
  const results = await Promise.all([alice.later('task', 'start', id), alice.later('task', 'start', id), alice.later('task', 'start', id)]);
  const attempt = shared(id).attempt.id;
  assert.equal(commits(), before + 1);
  for (const result of results) {
    if (result.status === 0) assert.equal(attemptFrom(result.stdout), attempt);
    else assert.match(result.stderr, /Another start of task .* is running on this computer/);
  }
  assert.ok(results.some((result) => /^Started task/.test(result.stdout)));
  assert.match(alice.ws('task', 'start', id), new RegExp(`Attempt ${attempt} already holds task ${id} on this computer`));
  const opened = alice.run(runner, 'open', '--lane', 'feature', '--slug', 'total', '--team-task', id);
  assert.equal(opened.status, 0, opened.stderr);
  assert.match(opened.stdout, new RegExp(`runs as attempt ${attempt}`));
  alice.g('switch', '-qc', 'feature/second');
  const second = alice.run(runner, 'open', '--lane', 'feature', '--slug', 'again', '--team-task', id);
  assert.equal(second.status, 2);
  assert.match(second.stderr, /already runs on this computer/);
});

test('an unreachable team repository refuses a start and leaves nothing to land later', (t) => {
  const { team, alice, bob, add, shared } = fixture(t);
  const id = add();
  bob.ws('task', 'list');
  renameSync(team, `${team}.away`);
  const offline = bob.wsTry('task', 'start', id);
  assert.equal(offline.status, 2);
  assert.match(offline.stderr, /Could not read team Git .*nothing changed/);
  const opened = bob.run(runner, 'open', '--lane', 'feature', '--slug', 'offline', '--team-task', id);
  assert.equal(opened.status, 2);
  assert.ok(!existsSync(join(bob.cwd, '.oner', '001-offline')));
  renameSync(`${team}.away`, team);
  bob.ws('sync');
  alice.ws('sync');
  assert.equal(shared(id), null);
  assert.match(alice.ws('task', 'start', id), /^Started task/);
});

test('a start whose push arrived but whose answer was lost is found again on retry', async (t) => {
  const { team, alice, bob, add, shared, commits } = fixture(t);
  const id = add();
  const arrived = join(team, 'arrived');
  const finished = join(team, 'finished');
  writeFileSync(join(team, 'hooks', 'post-receive'), `#!/bin/sh\ntouch '${arrived}'\nsleep 2\ntouch '${finished}'\n`);
  chmodSync(join(team, 'hooks', 'post-receive'), 0o755);
  const child = spawn(process.execPath, [workspace, 'task', 'start', id], { ...alice.options, stdio: 'ignore' });
  await until(() => existsSync(arrived), 'the claim to reach the team repository');
  child.kill('SIGKILL');
  await until(() => existsSync(finished), 'the team repository to finish receiving');
  rmSync(join(team, 'hooks', 'post-receive'));
  const landed = shared(id).attempt.id;
  const count = commits();
  const retried = alice.ws('task', 'start', id);
  assert.match(retried, new RegExp(`^Started task ${id} as attempt ${landed}; team Git confirms it`));
  assert.equal(commits(), count);
  const other = bob.wsTry('task', 'start', id);
  assert.equal(other.status, 2);
  assert.match(other.stderr, new RegExp(`Attempt ${landed} has held task`));
});

test('a start reads team Git back before announcing a claim released during the push', async (t) => {
  const { team, alice, bob, add, shared } = fixture(t);
  const id = add();
  const arrived = join(team, 'arrived');
  const released = join(team, 'released');
  const hook = join(team, 'hooks', 'post-receive');
  writeFileSync(hook, `#!/bin/sh\ntouch '${arrived}'\nwhile [ ! -e '${released}' ]; do sleep 0.05; done\n`);
  chmodSync(hook, 0o755);
  const start = alice.later('task', 'start', id);
  try {
    await until(() => existsSync(arrived), 'the claim to reach the team repository');
    rmSync(hook);
    bob.ws('task', 'release', id, '--attempt', shared(id).attempt.id);
  } finally {
    writeFileSync(released, '');
  }
  const reply = await start;
  assert.equal(shared(id).attempt.state, 'released');
  assert.equal(reply.status, 2);
  assert.doesNotMatch(reply.stdout, /Started task/);
});

test('a request arriving after completion cannot disappear into the archive', (t) => {
  const { alice, bob, add } = fixture(t);
  const id = add();
  alice.ws('task', 'start', id);
  alice.ws('task', 'entry', id, 'checks', 'unit', '--text', 'Totals verified', '--state', 'done');
  alice.ws('task', 'finish', id, '--result', 'https://example.test/pull/8');
  const entry = ['task', 'entry', id, 'requests', 'late', '--text', 'Show discounts'];
  const reply = bob.wsTry(...entry);
  assert.equal(reply.status, 2);
  assert.match(reply.stderr, /task reopen/);
  alice.ws('task', 'archive', id);
  bob.ws('task', 'reopen', id);
  bob.ws(...entry);
  assert.equal(alice.show(id).requests.late.state, 'open');
});

test('edits from a computer that lost the attempt and from one that never held it are refused', (t) => {
  const { alice, bob, add, shared } = fixture(t);
  const id = add();
  const attempt = attemptFrom(alice.ws('task', 'start', id));
  for (const args of [['pause', id, '--no-code'], ['finish', id, '--result', 'https://example.test/pull/1']]) {
    const refused = bob.wsTry('task', ...args);
    assert.equal(refused.status, 2);
    assert.match(refused.stderr, /This computer holds no attempt/);
  }
  alice.ws('task', 'entry', id, 'checks', 'unit', '--text', 'Unit tests pass', '--state', 'done');
  const opened = alice.run(runner, 'open', '--lane', 'feature', '--slug', 'total', '--team-task', id);
  assert.equal(opened.status, 0, opened.stderr);
  assert.match(bob.ws('task', 'release', id, '--attempt', attempt), /Released attempt/);
  const stale = alice.wsTry('task', 'entry', id, 'checks', 'browser', '--text', 'Checked in a browser', '--state', 'done');
  assert.equal(stale.status, 2);
  assert.match(stale.stderr, new RegExp(`Attempt ${attempt} no longer holds task ${id}`));
  const late = alice.wsTry('task', 'finish', id, '--result', 'https://example.test/pull/1');
  assert.equal(late.status, 2);
  assert.match(late.stderr, /no longer holds/);
  const step = alice.run(runner, 'next');
  assert.equal(step.status, 2);
  assert.match(step.stderr, new RegExp(`Attempt ${attempt} no longer holds team task ${id}: released`));
  const after = alice.wsTry('task', 'set', id, '--result', 'https://example.test/pull/9');
  assert.equal(after.status, 2);
  assert.match(after.stderr, /no longer holds/);
  bob.ws('task', 'entry', id, 'requests', 'colors', '--text', 'Use the brand colors');
  assert.equal(shared(id).attempt.state, 'released');
  assert.equal(bob.show(id).checks.browser, undefined);
});

test('a paused attempt hands its pushed work to another computer after the first checkout is gone', (t) => {
  const { product, alice, bob, add, shared } = fixture(t);
  const id = add();
  const opened = alice.run(runner, 'open', '--lane', 'feature', '--slug', 'total', '--team-task', id);
  assert.equal(opened.status, 0, opened.stderr);
  const first = attemptFrom(opened.stdout);
  assert.match(opened.stdout, new RegExp(`Status: running, attempt ${first}`));
  alice.ws('task', 'entry', id, 'plan', 'model', '--text', 'Add the total to the model', '--state', 'done');
  alice.ws('task', 'entry', id, 'plan', 'view', '--text', 'Show the total');
  writeFileSync(join(alice.cwd, 'total.txt'), 'total\n');
  alice.g('add', 'total.txt');
  alice.g('commit', '-qm', 'Add total');
  const commit = alice.g('rev-parse', 'HEAD');
  const unpushed = alice.wsTry('task', 'pause', id, '--next', 'Show the total in the view');
  assert.equal(unpushed.status, 2);
  assert.match(unpushed.stderr, /Push feature\/work first/);
  assert.equal(shared(id).attempt.state, 'running');
  alice.g('push', '-q', 'origin', 'feature/work');
  writeFileSync(join(alice.cwd, 'draft.txt'), 'draft\n');
  const dirty = alice.wsTry('task', 'pause', id);
  assert.equal(dirty.status, 2);
  assert.match(dirty.stderr, /Commit and push the work in this checkout first/);
  rmSync(join(alice.cwd, 'draft.txt'));
  assert.match(alice.ws('task', 'pause', id, '--next', 'Show the total in the view'), /Paused attempt .*team Git confirms it/);
  assert.deepEqual(shared(id).attempt.handoff, { branch: 'feature/work', commit });
  const step = alice.run(runner, 'next');
  assert.equal(step.status, 2);
  assert.match(step.stderr, /no longer holds team task .*: paused/);
  rmSync(alice.cwd, { recursive: true, force: true });

  bob.g('push', '-q', 'origin', '--delete', 'feature/work');
  const missing = bob.wsTry('task', 'start', id);
  assert.equal(missing.status, 2);
  assert.match(missing.stderr, new RegExp(`cannot reach commit ${commit}`));
  // The deleted branch's commit is still among the remote's objects; point the branch at it again.
  call('git', ['-C', product, 'update-ref', 'refs/heads/feature/work', commit], { env: bob.env });
  const behind = bob.run(runner, 'open', '--lane', 'feature', '--slug', 'early', '--team-task', id);
  assert.equal(behind.status, 2);
  assert.match(behind.stderr, new RegExp(`does not hold the handed-over commit ${commit}`));
  assert.equal(shared(id).attempt.state, 'paused');
  const resumed = bob.ws('task', 'start', id, '--executor', 'Codex');
  const second = attemptFrom(resumed);
  assert.notEqual(second, first);
  assert.match(resumed, /Next action: Show the total in the view/);
  const record = shared(id);
  assert.equal(record.attempt.from, first);
  assert.equal(record.history[0].id, first);
  assert.equal(record.history[0].state, 'paused');
  const task = bob.show(id);
  assert.equal(task.plan.model.state, 'done');
  assert.equal(task.plan.view.state, 'open');
  bob.g('fetch', '-q', 'origin', 'feature/work');
  bob.g('switch', '-qc', 'feature/resumed', 'FETCH_HEAD');
  assert.equal(readFileSync(join(bob.cwd, 'total.txt'), 'utf8'), 'total\n');
  const run = bob.run(runner, 'open', '--lane', 'feature', '--slug', 'total', '--team-task', id);
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, new RegExp(`runs as attempt ${second}`));
  assert.match(run.stdout, /Next action: Show the total in the view/);
  assert.match(run.stdout, /Executor: Codex/);
  assert.match(run.stdout, new RegExp(`Status: running, attempt ${second}`));
});

test('completion waits for a late request and a passed check, then archives and reopens', (t) => {
  const { alice, bob, add, shared } = fixture(t);
  const id = add();
  alice.ws('task', 'start', id);
  alice.ws('task', 'entry', id, 'requests', 'total', '--text', 'Show the order total');
  alice.ws('task', 'entry', id, 'plan', 'build', '--text', 'Build it');
  const result = 'https://example.test/pull/7';
  const finish = () => alice.wsTry('task', 'finish', id, '--result', result);
  let refused = finish();
  assert.match(refused.stderr, /still has open items: requests\/total, plan\/build/);
  alice.ws('task', 'entry', id, 'requests', 'total', '--state', 'done');
  alice.ws('task', 'entry', id, 'plan', 'build', '--state', 'done');
  refused = finish();
  assert.match(refused.stderr, /has no passed check/);
  alice.ws('task', 'entry', id, 'checks', 'unit', '--text', 'Unit tests pass', '--state', 'done');
  bob.ws('task', 'entry', id, 'requests', 'currency', '--text', 'Also show the currency');
  refused = finish();
  assert.equal(refused.status, 2);
  assert.match(refused.stderr, /open items: requests\/currency/);
  alice.ws('task', 'entry', id, 'requests', 'currency', '--state', 'done');
  assert.match(finish().stdout, new RegExp(`Finished task ${id} with ${result}; team Git confirms it`));
  assert.equal(shared(id).closed.result, result);
  assert.equal(bob.show(id).result, result);
  assert.match(bob.ws('task', 'list'), new RegExp(`${id}  done  Show total`));
  assert.match(bob.ws('task', 'archive', id), /Archived task/);
  assert.match(alice.ws('task', 'archive', id), /Archived task/);
  assert.match(bob.ws('task', 'list'), /No team tasks in this repository/);
  assert.match(bob.ws('task', 'list', '--all'), new RegExp(`${id}  archived`));
  const again = bob.wsTry('task', 'start', id);
  assert.match(again.stderr, /is finished\. Reopen it/);
  assert.match(bob.ws('task', 'reopen', id), /Reopened task/);
  const reopened = bob.show(id);
  assert.equal(reopened.checks.unit.state, 'done');
  assert.equal(reopened.requests.currency.state, 'done');
  assert.equal(reopened.lifecycle.closed, undefined);
  const next = attemptFrom(bob.ws('task', 'start', id));
  const record = shared(id);
  assert.equal(record.attempt.id, next);
  assert.equal(record.history.at(-1).state, 'done');
});

test('a task shipped before attempts existed is finished without inventing one', (t) => {
  const { alice, bob, add, shared } = fixture(t);
  const id = add();
  alice.ws('task', 'set', id, '--result', 'https://example.test/pull/3');
  const unproven = bob.wsTry('task', 'finish', id, '--no-attempt');
  assert.match(unproven.stderr, /has no passed check/);
  alice.ws('task', 'entry', id, 'checks', 'production', '--text', 'Verified after release', '--state', 'done');
  assert.match(bob.ws('task', 'finish', id, '--no-attempt'), /Finished task .* with https:\/\/example\.test\/pull\/3/);
  const record = shared(id);
  assert.deepEqual(record.closed.attempt, null);
  assert.equal(record.attempt, undefined);
  assert.deepEqual(record.history, []);
  assert.match(alice.ws('task', 'show', id), /"closed"/);
  assert.match(alice.ws('task', 'list'), new RegExp(`${id}  done without a recorded attempt`));
  const other = add('DEMO-2');
  alice.ws('task', 'start', other);
  alice.ws('task', 'entry', other, 'checks', 'unit', '--text', 'Unit tests pass', '--state', 'done');
  const bypass = bob.wsTry('task', 'finish', other, '--no-attempt', '--result', 'https://example.test/pull/4');
  assert.match(bypass.stderr, /has attempts; finish it from the attempt that holds it/);
});

test('a linked run follows a later attempt its own computer started after a pause', (t) => {
  const { alice, add } = fixture(t);
  const id = add();
  const opened = alice.run(runner, 'open', '--lane', 'feature', '--slug', 'total', '--team-task', id);
  assert.equal(opened.status, 0, opened.stderr);
  const first = attemptFrom(opened.stdout);
  alice.ws('task', 'pause', id, '--no-code');
  const second = attemptFrom(alice.ws('task', 'start', id));
  assert.notEqual(second, first);
  const step = alice.run(runner, 'next');
  assert.equal(step.status, 0, step.stderr);
  const log = readFileSync(join(alice.cwd, '.oner', '001-total', 'oneshot.md'), 'utf8');
  assert.match(log, new RegExp(`^Team attempt\\. ${second}$`, 'm'));
});

test('a sync from the previous release keeps attempt records', (t) => {
  const { root, alice, add, shared, env } = fixture(t);
  const old = join(root, 'previous');
  mkdirSync(old);
  const archive = spawnSync('git', ['-C', repoRoot, 'archive', '--format=tar', '2b1f0357809111a7db8333bf0f87cf373f82fdb2', 'skills/oneshot'], { env, maxBuffer: 1 << 26 });
  if (archive.status !== 0) {
    t.skip('the previous release is not in this clone');
    return;
  }
  spawnSync('tar', ['-x', '-C', old], { input: archive.stdout });
  const id = add();
  const attempt = attemptFrom(alice.ws('task', 'start', id));
  const home = join(root, 'dave');
  const cwd = join(home, 'checkout');
  const options = { cwd, env: { ...alice.env, HOME: home, ONER_WORKSPACE: join(home, 'workspace') } };
  call('git', ['clone', '-q', 'ssh://example.test/team/shop.git', cwd], { env: options.env });
  call('git', ['switch', '-qc', 'feature/old'], options);
  const previous = (...args) => call(process.execPath, [join(old, 'skills/oneshot/workspace.mjs'), ...args], options);
  previous('connect', join(root, 'team.git'));
  previous('task', 'entry', id, 'requests', 'tax', '--text', 'Show tax separately');
  previous('task', 'set', id, '--next', 'Add tax');
  assert.equal(shared(id).attempt.id, attempt);
  const task = alice.show(id);
  assert.equal(task.requests.tax.state, 'open');
  assert.equal(task.lifecycle.attempt.id, attempt);
  alice.ws('task', 'entry', id, 'checks', 'unit', '--text', 'Unit tests pass', '--state', 'done');
});

test('an interrupted start whose push was refused never claims the task later', async (t) => {
  const { team, alice, add, shared } = fixture(t);
  const id = add();
  const arrived = join(team, 'arrived');
  writeFileSync(join(team, 'hooks', 'pre-receive'), `#!/bin/sh\ntouch '${arrived}'\nsleep 2\nexit 1\n`);
  chmodSync(join(team, 'hooks', 'pre-receive'), 0o755);
  const child = spawn(process.execPath, [workspace, 'task', 'start', id], { ...alice.options, stdio: 'ignore' });
  await until(() => existsSync(arrived), 'the claim to reach the team repository');
  child.kill('SIGKILL');
  await new Promise((done) => setTimeout(done, 2500));
  rmSync(join(team, 'hooks', 'pre-receive'));
  alice.ws('task', 'entry', id, 'requests', 'tax', '--text', 'Also show tax');
  alice.ws('sync');
  assert.equal(shared(id), null);
});

test('a run cannot take over an attempt another run on the same computer holds', (t) => {
  const { alice, add } = fixture(t);
  const id = add();
  assert.equal(alice.run(runner, 'open', '--lane', 'feature', '--slug', 'first', '--team-task', id).status, 0);
  alice.ws('task', 'pause', id, '--no-code');
  alice.g('switch', '-qc', 'feature/second');
  const second = alice.run(runner, 'open', '--lane', 'feature', '--slug', 'second', '--team-task', id);
  assert.equal(second.status, 0, second.stderr);
  alice.g('switch', '-q', 'feature/work');
  const step = alice.run(runner, 'next');
  assert.equal(step.status, 2);
  assert.match(step.stderr, /belongs to the run in .*002-second/);
});

test('a run linked before attempts claims at its next step and stops when another attempt holds the task', (t) => {
  const { alice, bob, add, shared } = fixture(t);
  const id = add();
  assert.equal(alice.run(runner, 'open', '--lane', 'feature', '--slug', 'total', '--team-task', id).status, 0);
  const log = join(alice.cwd, '.oner', '001-total', 'oneshot.md');
  alice.ws('task', 'pause', id, '--no-code');
  writeFileSync(log, readFileSync(log, 'utf8').replace(/^Team attempt\. .*\n/m, ''));
  const held = attemptFrom(bob.ws('task', 'start', id));
  const step = alice.run(runner, 'next');
  assert.equal(step.status, 2);
  assert.match(step.stderr, new RegExp(`Attempt ${held} .*has held task`));
  bob.ws('task', 'pause', id, '--no-code');
  const claimed = alice.run(runner, 'next');
  assert.equal(claimed.status, 0, claimed.stderr);
  assert.match(readFileSync(log, 'utf8'), new RegExp(`^Team attempt\\. ${shared(id).attempt.id}$`, 'm'));
});

test('a run closes after its own attempt finished the task, and a bad lane claims nothing', (t) => {
  const { alice, add, shared } = fixture(t);
  const id = add();
  const bad = alice.run(runner, 'open', '--lane', 'nonsense', '--slug', 'total', '--team-task', id);
  assert.notEqual(bad.status, 0);
  assert.equal(shared(id), null);
  assert.equal(alice.run(runner, 'open', '--lane', 'feature', '--slug', 'total', '--team-task', id).status, 0);
  alice.ws('task', 'entry', id, 'checks', 'unit', '--text', 'Unit tests pass', '--state', 'done');
  alice.ws('task', 'finish', id, '--result', 'https://example.test/pull/5');
  const log = join(alice.cwd, '.oner', '001-total', 'oneshot.md');
  writeFileSync(log, readFileSync(log, 'utf8').replace(/- \[ \]/g, '- [x]'));
  const closed = alice.run(runner, 'status', 'done');
  assert.equal(closed.status, 0, closed.stderr);
});

test('a pause retried after a lost answer reports the pause team Git already holds', (t) => {
  const { alice, add, shared } = fixture(t);
  const id = add();
  alice.ws('task', 'start', id);
  const commit = (text) => {
    writeFileSync(join(alice.cwd, 'total.txt'), text);
    alice.g('add', 'total.txt');
    alice.g('commit', '-qm', text.trim());
    alice.g('push', '-q', 'origin', 'feature/work');
    return alice.g('rev-parse', 'HEAD');
  };
  const first = commit('one\n');
  const launch = join(alice.home, 'workspace', 'team', 'launch');
  const [file] = readdirSync(launch).filter((name) => name.endsWith('.json'));
  const record = readFileSync(join(launch, file), 'utf8');
  alice.ws('task', 'pause', id);
  // The answer was lost: this computer still records the attempt as running.
  writeFileSync(join(launch, file), record);
  commit('two\n');
  writeFileSync(join(alice.cwd, 'draft.txt'), 'draft\n');
  const retried = alice.ws('task', 'pause', id, '--next', 'Write tests');
  assert.match(retried, new RegExp(`resumes from feature/work at ${first}`));
  assert.match(retried, /already held this pause from an earlier try, .*keeps the next action "unset"/);
  assert.equal(shared(id).attempt.handoff.commit, first);
});

test('a linked run checks the handed-over commit even when the attempt was started first, and a deleted run folder frees the task', (t) => {
  const { alice, bob, add } = fixture(t);
  const id = add();
  alice.ws('task', 'start', id);
  writeFileSync(join(alice.cwd, 'total.txt'), 'total\n');
  alice.g('add', 'total.txt');
  alice.g('commit', '-qm', 'Add total');
  alice.g('push', '-q', 'origin', 'feature/work');
  const commit = alice.g('rev-parse', 'HEAD');
  alice.ws('task', 'pause', id);
  bob.ws('task', 'start', id);
  const behind = bob.run(runner, 'open', '--lane', 'feature', '--slug', 'total', '--team-task', id);
  assert.equal(behind.status, 2);
  assert.match(behind.stderr, new RegExp(`does not hold the handed-over commit ${commit}`));
  bob.g('fetch', '-q', 'origin', 'feature/work');
  bob.g('switch', '-qc', 'feature/resumed', 'FETCH_HEAD');
  assert.equal(bob.run(runner, 'open', '--lane', 'feature', '--slug', 'total', '--team-task', id).status, 0);
  assert.equal(bob.run(runner, 'status', 'stopped', 'rewriting').status, 0);
  bob.g('commit', '-q', '--amend', '-m', 'Add the order total');
  bob.g('switch', '-qc', 'feature/rewritten');
  const rewritten = bob.run(runner, 'open', '--lane', 'feature', '--slug', 'rewritten', '--team-task', id);
  assert.equal(rewritten.status, 0, rewritten.stderr);
  assert.equal(bob.run(runner, 'status', 'stopped', 'done here').status, 0);
  rmSync(join(bob.cwd, '.oner', '001-total'), { recursive: true, force: true });
  // The claim is older than the window in which a missing log means a run still opening.
  const launch = join(bob.home, 'workspace', 'team', 'launch');
  const [file] = readdirSync(launch).filter((name) => name.endsWith('.json'));
  const record = JSON.parse(readFileSync(join(launch, file), 'utf8'));
  writeFileSync(join(launch, file), JSON.stringify({ ...record, at: '2000-01-01T00:00:00.000Z' }));
  bob.g('switch', '-qc', 'feature/again');
  const again = bob.run(runner, 'open', '--lane', 'feature', '--slug', 'again', '--team-task', id);
  assert.equal(again.status, 0, again.stderr);
});

test('a computer that paused its attempt can still edit the plan', (t) => {
  const { alice, add } = fixture(t);
  const id = add();
  alice.ws('task', 'start', id);
  alice.ws('task', 'pause', id, '--no-code');
  alice.ws('task', 'set', id, '--next', 'Pick up the total');
  alice.ws('task', 'entry', id, 'plan', 'view', '--text', 'Show the total');
});
