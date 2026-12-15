import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, readlinkSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { stateFor } from './project-state-fixture.mjs';

const migrate = resolve('skills/oneshot/migrate.mjs');
const run = resolve('skills/oneshot/run.mjs');
const hook = resolve('skills/oneshot/hook.sh');

function fixture(t) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'oner-project-state-')));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const home = join(base, 'home');
  mkdirSync(home);
  const env = { ...process.env, HOME: home, XDG_DATA_HOME: '', GIT_CONFIG_NOSYSTEM: '1' };
  delete env.ONER_WORKSPACE;
  const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', env, stdio: 'pipe' }).trim();
  const repo = (name) => {
    const dir = join(base, name);
    mkdirSync(dir, { recursive: true });
    git(dir, 'init', '-qb', 'main');
    git(dir, 'config', 'user.name', 'Fixture');
    git(dir, 'config', 'user.email', 'fixture@example.test');
    git(dir, 'commit', '-qm', 'Initialize', '--allow-empty');
    return dir;
  };
  const cli = (cwd, script, ...args) => spawnSync(process.execPath, [script, ...args], { cwd, env, encoding: 'utf8' });
  const ok = (cwd, script, ...args) => {
    const result = cli(cwd, script, ...args);
    assert.equal(result.status, 0, result.stderr);
    return result.stdout;
  };
  const state = (cwd) => stateFor(cwd, env);
  return { base, home, env, git, repo, cli, ok, state };
}

function put(file, content) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content);
}

const confirm = (text) => /--confirm ([a-f0-9]{64})/.exec(text)[1];
const legacyLog = (branch, inbox) => `# Example

Lane. fix
Branch. ${branch}
Base. 0123456
Status. running
${inbox ? `Inbox. 1 ${inbox}\n` : ''}
## Requests

## Lane
- [ ] Diagnose

## Assumptions
`;

test('migration preserves active state, complete private recovery copies and Git metadata', (t) => {
  const f = fixture(t);
  const project = f.repo('work/plugins/example');
  const group = dirname(project);
  const worktree = join(f.base, 'linked', 'example');
  f.git(project, 'worktree', 'add', '-qb', 'feature/report', worktree);
  const excluded = join(project, '.git', 'info', 'exclude');
  put(excluded, '.oner/\n.specs/\n');
  const board = join(group, '.oner', 'board.md');
  put(board, '| 4 | working | Report totals |\n');
  const inbox = join(group, '.oner', '4.inbox.md');
  put(inbox, 'Already read\nNew instruction\n');
  const oldLog = join(worktree, '.oner', '001-report', 'oneshot.md');
  put(oldLog, legacyLog('feature/report', inbox));
  const large = Buffer.alloc(6 * 1024 * 1024, 195);
  put(join(dirname(oldLog), 'large.bin'), large);
  put(join(dirname(oldLog), '.unknown'), 'private notes');
  const secret = join(f.base, 'outside.txt');
  put(secret, 'outside the migration');
  symlinkSync(secret, join(dirname(oldLog), 'outside'));

  const first = f.ok(group, migrate, '--tree', join(f.base, 'work'));
  const token = confirm(first);
  assert.equal(token, confirm(f.ok(group, migrate, '--tree', join(f.base, 'work'))));
  assert.equal(readFileSync(board, 'utf8'), '| 4 | working | Report totals |\n');
  assert.equal(f.state(project), f.state(worktree));
  const state = f.state(worktree);
  const log = join(state, '001-report', 'oneshot.md');
  assert.match(readFileSync(log, 'utf8'), /Inbox\. 1 .*\/4\.inbox\.md/);
  assert.deepEqual(readFileSync(join(state, '001-report', 'large.bin')), large);
  assert.equal(existsSync(join(state, '001-report', 'outside')), false);
  assert.match(f.ok(worktree, run, 'inbox', '--log', oldLog), /Inbox: New instruction/);
  assert.equal(f.ok(worktree, run, 'inbox'), '');

  // Confirm refuses a stale token before moving even the unchanged source.
  put(inbox, 'Already read\nNew instruction\nLate instruction\n');
  assert.match(f.cli(group, migrate, '--confirm', token).stderr, /State changed since verification/);
  assert.equal(existsSync(oldLog), true);
  assert.equal(existsSync(board), true);
  const newer = confirm(f.ok(group, migrate, '--tree', join(f.base, 'work')));
  assert.match(f.ok(worktree, run, 'inbox'), /Inbox: Late instruction/);

  assert.match(f.ok(group, migrate, '--confirm', newer), /Moved 2 verified/);
  assert.match(f.ok(group, migrate, '--confirm', newer), /Moved 0 verified/);
  assert.equal(existsSync(join(worktree, '.oner')), false);
  assert.equal(existsSync(join(group, '.oner')), false);
  assert.equal(readFileSync(excluded, 'utf8'), '.oner/\n.specs/\n');
  assert.equal(f.git(worktree, 'status', '--short'), '');
  assert.match(readFileSync(log, 'utf8'), /\[ \] Late instruction/);

  const recovery = join(f.home, '.oner', 'workspace', 'migration');
  const files = readdirSync(recovery, { recursive: true, withFileTypes: true });
  const hidden = files.find((item) => item.name === '.unknown' && item.parentPath.includes('/retired/'));
  assert.equal(readFileSync(join(hidden.parentPath, hidden.name), 'utf8'), 'private notes');
  assert.equal(readlinkSync(join(hidden.parentPath, 'outside')), secret);
  assert.equal(readFileSync(secret, 'utf8'), 'outside the migration');
});

test('same-name runs on different branches survive and same-run edits require an explicit choice', (t) => {
  const f = fixture(t);
  const project = f.repo('project');
  f.git(project, 'switch', '-qc', 'feature/first');
  const worktree = join(f.base, 'linked');
  f.git(project, 'worktree', 'add', '-qb', 'feature/second', worktree);
  put(join(project, '.git', 'info', 'exclude'), '.oner/\n');
  const first = join(project, '.oner', '001-report', 'oneshot.md');
  const second = join(worktree, '.oner', '001-report', 'oneshot.md');
  put(first, legacyLog('feature/first'));
  put(second, legacyLog('feature/second'));
  f.ok(project, migrate);
  const clean = f.ok(worktree, run, 'next', '--log', second);
  assert.match(clean, /Next: Diagnose/);
  const current = join(f.state(project), '001-report', 'oneshot.md');
  put(current, legacyLog('feature/first').replace('Status. running', 'Status. waiting'));
  put(first, legacyLog('feature/first').replace('## Assumptions', '## Assumptions\nLate change'));
  const result = f.cli(project, migrate);
  assert.match(result.stderr, /Kept both versions/);
  assert.match(f.cli(project, run, 'next').stderr, /conflicting versions/);
  assert.match(readFileSync(current, 'utf8'), /Status\. waiting/);
  assert.match(readFileSync(first, 'utf8'), /Late change/);
  f.ok(project, migrate, '--resolve', current);
  assert.match(f.ok(project, run, 'next'), /Next: Diagnose/);
  assert.equal(f.cli(project, migrate).stderr, '', 'the resolved conflict stays resolved on rerun');
});

test('migration leaves tracked and unignored directories in place', (t) => {
  const f = fixture(t);
  const repo = f.repo('project');
  put(join(repo, '.specs', 'openapi.yaml'), 'openapi: 3.1.0\n');
  f.git(repo, 'add', '.specs');
  f.git(repo, 'commit', '-qm', 'Keep the API spec');
  put(join(repo, '.oner', 'unknown.txt'), 'A project file\n');
  const result = f.cli(repo, migrate);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stderr, /Git tracks files there/);
  assert.match(result.stderr, /Git does not ignore it/);
  assert.equal(readFileSync(join(repo, '.specs', 'openapi.yaml'), 'utf8'), 'openapi: 3.1.0\n');
  assert.equal(readFileSync(join(repo, '.oner', 'unknown.txt'), 'utf8'), 'A project file\n');
});

const stageRequests = (f, repo) => f.git(repo, 'add', '-f', '--', '.oner/requests.md');
const useAlternateIndex = (f, repo) => {
  f.env.GIT_INDEX_FILE = join(f.base, 'alternate-index');
  f.git(repo, 'read-tree', 'HEAD');
};

for (const [scenario, prepare] of [
  ['when the file is staged only in the alternate Git index', (f, repo) => {
    useAlternateIndex(f, repo);
    stageRequests(f, repo);
  }],
  ['when the file is staged only in the default index', (f, repo) => {
    stageRequests(f, repo);
    useAlternateIndex(f, repo);
  }],
  ['when the Git environment points to another checkout', (f, repo) => {
    stageRequests(f, repo);
    const other = f.repo('other');
    f.env.GIT_DIR = join(other, '.git');
    f.env.GIT_WORK_TREE = other;
  }],
]) {
  test(`migration keeps a staged file ${scenario}`, (t) => {
    const f = fixture(t);
    const repo = f.repo('project');
    const requests = join(repo, '.oner', 'requests.md');
    put(join(repo, '.git', 'info', 'exclude'), '.oner/\n');
    put(requests, 'Review draft invoices\n');
    const token = confirm(f.ok(repo, migrate));

    prepare(f, repo);
    const result = f.cli(repo, migrate, '--confirm', token);
    assert.equal(result.status, 1, result.stdout);
    assert.match(result.stderr, /Git now tracks files/);
    assert.equal(readFileSync(requests, 'utf8'), 'Review draft invoices\n');
  });
}

test('migration leaves a checkout with external Git metadata in place', (t) => {
  const f = fixture(t);
  const repo = f.repo('project');
  const requests = join(repo, '.oner', 'requests.md');
  put(requests, 'Review draft invoices\n');
  f.git(repo, 'add', '.oner/requests.md');
  f.git(repo, 'commit', '-qm', 'Keep the requests');
  f.env.GIT_DIR = join(f.base, 'git-metadata');
  f.env.GIT_WORK_TREE = repo;
  renameSync(join(repo, '.git'), f.env.GIT_DIR);

  assert.doesNotMatch(f.ok(repo, migrate), /--confirm [a-f0-9]{64}/);
  assert.equal(readFileSync(requests, 'utf8'), 'Review draft invoices\n');
});

test('parallel worktrees allocate distinct runs and both installed hook variants read central state', async (t) => {
  const f = fixture(t);
  const project = f.repo('project');
  const dirs = ['left', 'right'].map((name) => {
    const dir = join(f.base, name);
    f.git(project, 'worktree', 'add', '-qb', name, dir);
    return dir;
  });
  const open = (cwd) => new Promise((done, reject) => {
    const child = spawn(process.execPath, [run, 'open', '--lane', 'fix', '--slug', 'report'], { cwd, env: f.env });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (data) => { stdout += data; });
    child.stderr.on('data', (data) => { stderr += data; });
    child.once('error', reject);
    child.once('close', (status) => done({ status, stdout, stderr }));
  });
  const results = await Promise.all(dirs.map(open));
  for (const result of results) assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(results.map(({ stdout }) => stdout.split('\n')[0].split('/').at(-2)).sort(), ['001-report', '002-report']);
  for (const [index, host] of ['claude', 'codex'].entries()) {
    const cwd = dirs[index];
    const log = results[index].stdout.split('\n')[0];
    const start = spawnSync('bash', [hook, '--host', host], {
      env: f.env, encoding: 'utf8', input: JSON.stringify({ hook_event_name: 'UserPromptSubmit', cwd }),
    });
    assert.equal(start.status, 0, start.stderr);
    assert.ok(start.stdout.includes(log));
    assert.equal(f.git(cwd, 'status', '--short'), '');
  }
});

test('confirmation resumes after a process exits between directory moves', (t) => {
  const f = fixture(t);
  const a = f.repo('one');
  const b = f.repo('two');
  for (const dir of [a, b]) {
    put(join(dir, '.git', 'info', 'exclude'), '.oner/\n');
    put(join(dir, '.oner', 'requests.md'), 'Check the report\n');
  }
  const token = confirm(f.ok(a, migrate, a, b));
  const interrupt = join(f.base, 'interrupt.cjs');
  writeFileSync(interrupt, `
    const fs = require('node:fs');
    const rename = fs.renameSync;
    fs.renameSync = (src, dest) => {
      rename(src, dest);
      if (dest.includes('/retired/')) process.exit(83);
    };
    require('node:module').syncBuiltinESMExports();
  `);
  const result = spawnSync(process.execPath, [migrate, '--confirm', token], {
    cwd: a, env: { ...f.env, NODE_OPTIONS: `--require=${interrupt}` }, encoding: 'utf8',
  });
  assert.equal(result.status, 83, result.stderr);
  assert.equal(existsSync(join(a, '.oner')), false);
  assert.equal(existsSync(join(b, '.oner')), true);
  assert.match(f.ok(a, migrate, '--confirm', token), /Moved 1 verified/);
  assert.equal(existsSync(join(b, '.oner')), false);
  assert.equal(readFileSync(join(f.state(b), 'requests.md'), 'utf8'), 'Check the report\n');
});

test('recognized old specs migrate after the ignore line was renamed, while unrelated ignored specs stay', (t) => {
  const f = fixture(t);
  const a = f.repo('one');
  const b = f.repo('two');
  put(join(a, '.git', 'info', 'exclude'), '.oner/\n');
  put(join(a, '.specs', 'requests.md'), 'Check the old report\n');
  put(join(b, '.git', 'info', 'exclude'), '.specs/\n');
  put(join(b, '.specs', 'architecture.md'), '# Internal architecture\n');
  const result = f.cli(a, migrate, a, b);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(readFileSync(join(f.state(a), 'requests.md'), 'utf8'), 'Check the old report\n');
  assert.match(result.stderr, /no Oner state files identified/);
  f.ok(a, migrate, '--confirm', confirm(result.stdout));
  assert.equal(existsSync(join(a, '.specs')), false);
  assert.equal(readFileSync(join(b, '.specs', 'architecture.md'), 'utf8'), '# Internal architecture\n');
});

test('resuming a migration preserves work that finished centrally while old inputs change', (t) => {
  const f = fixture(t);
  const project = f.repo('one');
  put(join(project, '.git', 'info', 'exclude'), '.oner/\n');
  const source = join(project, '.oner');
  put(join(source, '001-report', 'oneshot.md'), legacyLog('feature/report'));
  put(join(source, 'requests.md'), 'Check the report\n');
  f.ok(project, migrate);
  const central = f.state(project);
  rmSync(join(central, '001-report'), { recursive: true });
  rmSync(join(central, 'requests.md'));
  put(join(source, 'unrelated.txt'), 'Late legacy evidence\n');
  f.ok(project, migrate);
  assert.equal(existsSync(join(central, '001-report')), false);
  assert.equal(existsSync(join(central, 'requests.md')), false);
  put(join(source, 'requests.md'), 'Check the report\nRevisit the totals\n');
  f.ok(project, migrate);
  assert.equal(readFileSync(join(central, 'requests.md'), 'utf8'), 'Revisit the totals\n');
});

test('scanning a home never treats the active Oner home as an old grouping folder', (t) => {
  const f = fixture(t);
  const local = join(f.home, '.oner');
  put(join(local, 'config.json'), '{"language":"English"}\n');
  const result = spawnSync(process.execPath, [migrate, '--tree', f.home], {
    cwd: f.home, env: { ...f.env, ONER_WORKSPACE: join(f.base, 'other-store') }, encoding: 'utf8',
  });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /No legacy Oner directories found/);
  assert.equal(readFileSync(join(local, 'config.json'), 'utf8'), '{"language":"English"}\n');
});

test('a grouping session above the workspace still reads its board', (t) => {
  const f = fixture(t);
  const project = f.state(f.home);
  put(join(project, 'board.md'), '| 6 | working | Save the report |\n');
  const start = spawnSync('bash', [hook, '--host', 'codex'], {
    env: f.env, encoding: 'utf8', input: JSON.stringify({ hook_event_name: 'SessionStart', cwd: f.home }),
  });
  assert.equal(start.status, 0, start.stderr);
  assert.match(start.stdout, /6 working/);
});

test('a grouping folder still reads its board if T3 worktree storage is unavailable', (t) => {
  const f = fixture(t);
  const group = join(f.base, 't3-reporting');
  mkdirSync(group);
  const state = f.state(group);
  put(join(state, 'board.md'), '| 6 | working | Save the report |\n');
  mkdirSync(join(f.home, '.t3'));
  symlinkSync(join(f.base, 'missing-volume'), join(f.home, '.t3', 'worktrees'));
  const start = spawnSync('bash', [hook, '--host', 'codex'], {
    env: f.env, encoding: 'utf8', input: JSON.stringify({ hook_event_name: 'SessionStart', cwd: group }),
  });
  assert.equal(start.status, 0, start.stderr);
  assert.match(start.stdout, /6 working/);
  assert.equal(f.state(group), state);
});

function groupingFixture(t) {
  const f = fixture(t);
  const group = join(f.base, 'work', 'plugins');
  const repos = ['free', 'pro'].map((name) => f.repo(`work/plugins/${name}`));
  const mirror = (folder, children = repos) => {
    for (const repo of children) {
      f.git(repo, 'worktree', 'add', '--detach', join(folder, basename(repo)));
    }
    return folder;
  };
  const t3 = join(f.home, '.t3', 'worktrees', 'plugins');
  const start = (cwd, host, fields) => {
    const result = spawnSync('bash', [hook, '--host', host], {
      env: f.env, encoding: 'utf8', input: JSON.stringify({ hook_event_name: 'SessionStart', cwd, ...fields }),
    });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout;
  };
  return { ...f, group, repos, t3, mirror, start };
}

test('Claude and Codex session starts read the same board in a primary group and its T3 mirrors', (t) => {
  const f = groupingFixture(t);
  const existing = f.mirror(join(f.t3, 't3-existing'));
  const fresh = f.mirror(join(f.t3, 't3-fresh'));
  const legacy = join(existing, '.oner');
  const worker = join(existing, 'free');
  put(join(f.group, '.oner', 'board.md'), '| 6 | working | Save the report |\n');
  put(join(f.group, '.oner', '6.inbox.md'), 'Check the report totals\n');
  symlinkSync(join(f.group, '.oner'), legacy);
  f.git(worker, 'switch', '-qc', 'feature/report');
  const log = f.ok(worker, run, 'open', '--lane', 'fix', '--slug', 'report', '--inbox', join(legacy, '6.inbox.md')).split('\n')[0];
  const stale = join(f.base, 'stale');
  f.git(f.repos[1], 'worktree', 'add', '--detach', stale);
  rmSync(stale, { recursive: true });
  symlinkSync(join(f.base, 'unmounted'), stale);
  assert.match(f.ok(worker, run, 'inbox'), /Inbox: Check the report totals/);
  rmSync(stale);
  f.ok(f.group, migrate, '--confirm', confirm(f.ok(f.group, migrate, f.group)));
  const state = f.state(f.group);
  put(join(state, '6.inbox.md'), 'Check the report totals\nVerify the migrated totals\n');
  assert.match(f.ok(worker, run, 'inbox'), /Inbox: Verify the migrated totals/);
  rmSync(legacy);
  const oldState = join(dirname(state), createHash('sha256').update(existing).digest('hex'));
  mkdirSync(oldState, { mode: 0o700 });
  put(join(oldState, '.project'), existing);
  const transcript = join(f.base, 'session.jsonl');
  put(transcript, '<name>oneshot</name>\n');
  const sessionTag = createHash('sha1').update(transcript).digest('hex').slice(0, 12);
  put(join(oldState, `.run-stop-target-${sessionTag}`), log + '\n');

  for (const group of [f.group, existing, fresh]) {
    for (const host of ['claude', 'codex']) {
      assert.match(f.start(group, host), /6 working/, `${host} misses the shared board from ${group}`);
    }
    assert.equal(f.state(group), state);
    assert.equal(readFileSync(join(f.state(group), '6.inbox.md'), 'utf8'), 'Check the report totals\nVerify the migrated totals\n');
    assert.deepEqual(readdirSync(group).sort(), ['free', 'pro']);
  }
  put(join(state, '6.inbox.md'), 'Check the report totals\nVerify the migrated totals\nAdd the summary\n');
  assert.match(f.ok(worker, run, 'inbox'), /Inbox: Add the summary/);

  const peer = join(existing, 'pro');
  f.git(peer, 'switch', '-qc', 'feature/summary');
  const peerLog = f.ok(peer, run, 'open', '--lane', 'fix', '--slug', 'summary').split('\n')[0];
  const stopped = f.start(existing, 'codex', { hook_event_name: 'Stop', transcript_path: transcript });
  assert.ok(stopped.includes(`The oneshot run in ${log} is open`));

  put(join(state, `.run-stop-target-${sessionTag}`), peerLog + '\n');
  f.ok(worker, run, 'request', 'Check the printed summary');
  f.start(existing, 'codex', { hook_event_name: 'UserPromptSubmit', transcript_path: transcript, prompt: 'Start a new task' });
  assert.equal(f.start(existing, 'codex', { hook_event_name: 'Stop', transcript_path: transcript }), '');

  const nested = f.mirror(join(f.t3, 't3-nested'));
  f.git(nested, 'init', '-qb', 'main');
  const nestedWorker = join(nested, 'free');
  f.git(nestedWorker, 'switch', '-qc', 'feature/nested');
  f.ok(nestedWorker, run, 'open', '--lane', 'fix', '--slug', 'nested', '--inbox', join(nested, '.oner', '6.inbox.md'));
  assert.equal(f.ok(nestedWorker, run, 'inbox'), '');

  assert.notEqual(f.state(join(fresh, 'free')), state);
  assert.equal(f.state(join(fresh, 'free')), f.state(f.repos[0]));
});

test('distinct migrated state, partial mirrors and independent grouping folders keep their identities', (t) => {
  const f = groupingFixture(t);
  const state = f.state(f.group);
  put(join(state, 'board.md'), '| 6 | working | Save the report |\n');

  const distinct = f.mirror(join(f.t3, 't3-distinct'));
  put(join(distinct, '.oner', 'board.md'), '| 9 | working | Separate release |\n');
  put(join(distinct, '.oner', '9.inbox.md'), 'Prepare the release notes\n');
  const token = confirm(f.ok(distinct, migrate, distinct));
  f.ok(distinct, migrate, '--confirm', token);
  const distinctState = f.state(distinct);
  assert.notEqual(distinctState, state);
  assert.match(f.start(distinct, 'codex'), /9 working/);
  assert.equal(readFileSync(join(distinctState, '9.inbox.md'), 'utf8'), 'Prepare the release notes\n');
  assert.equal(existsSync(join(distinct, '.oner')), false);

  const partial = f.mirror(join(f.t3, 't3-partial'), [f.repos[0]]);
  const independent = f.mirror(join(f.base, 'release-worktrees'));
  const broken = f.mirror(join(f.t3, 't3-broken'), [f.repos[0]]);
  put(join(broken, 'pro', '.git'), 'gitdir: missing\n');
  for (const group of [partial, independent, broken]) {
    assert.notEqual(f.state(group), state);
    assert.doesNotMatch(f.start(group, 'claude'), /6 working/);
  }
});

test('a migration record takes precedence over an inaccessible old specs directory', (t) => {
  const f = fixture(t);
  const project = f.repo('one');
  const specs = join(project, '.specs');
  const log = join(specs, '001-report', 'oneshot.md');
  f.git(project, 'switch', '-qc', 'feature/report');
  put(join(project, '.git', 'info', 'exclude'), '.specs/\n');
  put(log, legacyLog('feature/report'));
  f.ok(project, migrate);
  chmodSync(specs, 0o000);
  try {
    assert.match(f.ok(project, run, 'next', '--log', log), /Next: Diagnose/);
  } finally {
    chmodSync(specs, 0o700);
  }
});

test('a configured workspace cannot write shared dispatcher state into a T3 group mirror', (t) => {
  const f = groupingFixture(t);
  const mirror = f.mirror(join(f.t3, 't3-report'));
  const helper = resolve('skills/oneshot/project-state.mjs');
  const result = spawnSync(process.execPath, [helper, mirror, '--create'], {
    cwd: mirror, env: { ...f.env, ONER_WORKSPACE: 'workspace' }, encoding: 'utf8',
  });
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /outside the project/);
  assert.equal(existsSync(join(mirror, 'workspace')), false);
});

test('retry stops only an unchanged migrated log that disappeared from the legacy run', (t) => {
  const f = fixture(t);
  const project = f.repo('one');
  f.git(project, 'switch', '-qc', 'feature/report');
  put(join(project, '.git', 'info', 'exclude'), '.oner/\n');
  const old = join(project, '.oner', '001-report', 'oneshot.md');
  put(old, legacyLog('feature/report'));
  put(join(dirname(old), 'evidence.txt'), 'Keep the evidence\n');
  f.ok(project, migrate);
  rmSync(old);
  f.ok(project, migrate);
  const live = join(f.state(project), '001-report');
  assert.match(readFileSync(join(live, 'oneshot.md'), 'utf8'), /Status\. stopped: Legacy run was removed/);
  assert.equal(readFileSync(join(live, 'evidence.txt'), 'utf8'), 'Keep the evidence\n');
  assert.match(f.cli(project, run, 'next').stderr, /No open oneshot run/);
});

test('a pre-rename log path still resolves after the newer legacy folder retires', (t) => {
  const f = fixture(t);
  const project = f.repo('one');
  f.git(project, 'switch', '-qc', 'feature/report');
  put(join(project, '.git', 'info', 'exclude'), '.oner/\n');
  put(join(project, '.oner', '001-report', 'oneshot.md'), legacyLog('feature/report'));
  const token = confirm(f.ok(project, migrate));
  f.ok(project, migrate, '--confirm', token);
  const previous = join(project, '.specs', '001-report', 'oneshot.md');
  assert.match(f.ok(project, run, 'next', '--log', previous), /Next: Diagnose/);
});

test('retry still sees a duplicate legacy log, then stops the last copy removed before confirmation', (t) => {
  const f = fixture(t);
  const project = f.repo('one');
  f.git(project, 'switch', '-qc', 'feature/report');
  const worktree = join(f.base, 'linked');
  f.git(project, 'worktree', 'add', '-qb', 'backup', worktree);
  put(join(project, '.git', 'info', 'exclude'), '.oner/\n');
  for (const root of [project, worktree]) {
    put(join(root, '.oner', '001-report', 'oneshot.md'), legacyLog('feature/report'));
  }
  f.ok(project, migrate);
  rmSync(join(project, '.oner'), { recursive: true });
  f.ok(project, migrate);
  assert.match(f.ok(project, run, 'next'), /Next: Diagnose/);
  rmSync(join(worktree, '.oner'), { recursive: true });
  f.ok(project, migrate);
  assert.match(f.cli(project, run, 'next').stderr, /No open oneshot run/);
});

test('migration retries an updated launch sidecar and preserves its latest bytes', (t) => {
  const f = fixture(t);
  const project = f.repo('one');
  const legacy = join(project, '.git', 'launch.released.json');
  put(legacy, '{"port":3010}\n');
  f.ok(project, migrate);
  const ports = join(f.state(project), 'ports');
  const live = join(ports, readdirSync(ports)[0]);
  assert.equal(readFileSync(live, 'utf8'), '{"port":3010}\n');
  put(legacy, '{"port":3011}\n');
  const token = confirm(f.ok(project, migrate));
  f.ok(project, migrate, '--confirm', token);
  assert.equal(existsSync(legacy), false);
  assert.equal(readFileSync(live, 'utf8'), '{"port":3011}\n');
});

test('a configured workspace cannot write operational state into a linked worktree', (t) => {
  const f = fixture(t);
  const primary = f.repo('one');
  const worktree = join(f.base, 'linked');
  f.git(primary, 'worktree', 'add', '-qb', 'feature/report', worktree);
  const helper = resolve('skills/oneshot/project-state.mjs');
  const result = spawnSync(process.execPath, [helper, worktree, '--create'], {
    cwd: worktree, env: { ...f.env, ONER_WORKSPACE: join(worktree, '.oner') }, encoding: 'utf8',
  });
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /outside the project/);
  assert.equal(existsSync(join(worktree, '.oner')), false);
});

test('a tree retry notices a removed legacy directory in a worktree outside the scanned tree', (t) => {
  const f = fixture(t);
  const primary = f.repo('work/one');
  const worktree = join(f.base, 'other', 'linked');
  f.git(primary, 'worktree', 'add', '-qb', 'feature/report', worktree);
  put(join(primary, '.git', 'info', 'exclude'), '.oner/\n');
  const legacy = join(worktree, '.oner');
  put(join(legacy, '001-report', 'oneshot.md'), legacyLog('feature/report'));
  const tree = join(f.base, 'work');
  f.ok(primary, migrate, '--tree', tree);
  assert.match(f.ok(worktree, run, 'next'), /Next: Diagnose/);
  rmSync(legacy, { recursive: true });
  f.ok(primary, migrate, '--tree', tree);
  assert.match(f.cli(worktree, run, 'next').stderr, /No open oneshot run/);
});

test('a recreated legacy directory can be retired again even if its contents are identical', (t) => {
  const f = fixture(t);
  const project = f.repo('one');
  put(join(project, '.git', 'info', 'exclude'), '.oner/\n');
  const source = join(project, '.oner', 'requests.md');
  put(source, 'Check the report\n');
  const first = confirm(f.ok(project, migrate));
  f.ok(project, migrate, '--confirm', first);
  put(source, 'Check the report\n');
  const second = confirm(f.ok(project, migrate));
  assert.notEqual(first, second);
  f.ok(project, migrate, '--confirm', second);
  assert.equal(existsSync(source), false);
  assert.equal(readFileSync(join(f.state(project), 'requests.md'), 'utf8'), 'Check the report\n');
});
