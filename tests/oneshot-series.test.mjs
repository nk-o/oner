import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { afterEach, test } from 'node:test';
import { NEW, OLD, migrate } from '../skills/oneshot/migrate.mjs';
import { isolateWorkerRegistry } from './series-worker-registry.mjs';

const seriesScript = resolve('skills/oneshot/series.mjs');
const hook = resolve('skills/oneshot/hook.sh');
const git = execFileSync('which', ['git'], { encoding: 'utf8' }).trim();
// Keep every spawned hook and run out of the user's own local workspace.
const workspace = mkdtempSync(join(tmpdir(), 'oneshot-workspace-'));
process.env.ONER_WORKSPACE = workspace;
process.on('exit', () => rmSync(workspace, { recursive: true, force: true }));
const fixtures = [];
afterEach(() => {
  for (const root of fixtures.splice(0)) rmSync(root, { recursive: true, force: true });
});

// A GitHub stand-in: pull requests keyed by head branch in a JSON file, and a
// login that can be made to fail.
const FAKE_GH = `#!/usr/bin/env node
const fs = require('fs');
const state = JSON.parse(fs.readFileSync(process.env.GH_STATE, 'utf8'));
const args = process.argv.slice(2);
fs.appendFileSync(process.env.GH_LOG, args.join(' ') + '\\n');
if (state.fail && (!state.failOn || args.includes(state.failOn))) { process.stderr.write(state.fail + '\\n'); process.exit(1); }
if (args[0] === 'pr' && args[1] === 'list') {
  const pr = state.prs[args[args.indexOf('--head') + 1]];
  process.stdout.write(JSON.stringify(pr ? [{ number: pr.number, url: pr.url }] : []));
} else if (args[0] === 'pr' && args[1] === 'view') {
  // Another process saving the program while this pass is between its read and its save.
  if (state.onView) {
    const command = state.onView;
    delete state.onView;
    fs.writeFileSync(process.env.GH_STATE, JSON.stringify(state));
    require('child_process').execSync(command, { stdio: 'ignore' });
  }
  process.stdout.write(JSON.stringify(Object.values(state.prs).find((p) => String(p.number) === args[2])));
} else process.exit(1);
`;

function fixture({ timeoutMinutes = 60, authorization = 'Yes, release every stage', reservations = false, autoReview = true, cache } = {}) {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'series-'));
  fixtures.push(root);
  const repo = join(root, 'repo');
  const origin = join(root, 'origin.git');
  const bin = join(root, 'bin');
  mkdirSync(repo);
  mkdirSync(bin);
  const g = (...args) => execFileSync(git, ['-C', repo, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  execFileSync(git, ['init', '-q', '--bare', '-b', 'main', origin]);
  g('init', '-q', '-b', 'main');
  g('config', 'user.email', 'fixture@example.test');
  g('config', 'user.name', 'Fixture');
  writeFileSync(join(repo, '.gitignore'), '.oner/\n');
  writeFileSync(join(repo, 'app.txt'), 'v0\n');
  g('add', '.');
  g('commit', '-qm', 'Initialize fixture');
  g('remote', 'add', 'origin', origin);
  g('push', '-q', 'origin', 'main');
  g('remote', 'set-head', 'origin', 'main');
  writeFileSync(join(bin, 'gh'), FAKE_GH, { mode: 0o755 });
  const ghState = join(root, 'gh.json');
  const ghLog = join(root, 'gh.log');
  writeFileSync(ghState, JSON.stringify({ prs: {} }));
  writeFileSync(ghLog, '');
  const { env: registryEnv, registry } = isolateWorkerRegistry(root, cache ? dirname(cache) : root);
  const env = { ...process.env, ...registryEnv, DEVSERVERS_STATE: join(root, 'devservers'), DEVSERVERS_PRESSURE: 'normal',
    ONER_WORKSPACE: join(root, 'workspace'),
    PATH: `${bin}:${process.env.PATH}`, GH_STATE: ghState, GH_LOG: ghLog };

  const program = join(repo, '.oner', '001-billing');
  mkdirSync(program, { recursive: true });
  const record = () => JSON.parse(readFileSync(join(program, 'program.json'), 'utf8'));
  const writeRecord = (p) => writeFileSync(join(program, 'program.json'), JSON.stringify(p, null, 2));
  writeRecord({
    status: 'running',
    ...(authorization ? { authorization } : {}),
    release: {
      checks: ['test'],
      deployed: `cat '${join(root, 'deployed')}'`,
      migrations: `test -f '${join(root, 'migrated')}'`,
      accept: [`test -f '${join(root, 'healthy')}'`],
      timeoutMinutes,
    },
    stages: [{ id: 'schema', migrations: true, accept: ['true'] }, { id: 'api', after: ['schema'], accept: ['true'] }],
  });
  writeFileSync(join(root, 'deployed'), g('rev-parse', 'HEAD') + '\n');

  const series = (args, cwd = repo, entry = seriesScript) => {
    const r = spawnSync(process.execPath, [entry, ...args], { cwd, env, encoding: 'utf8' });
    const actions = args[0] !== 'next' ? [] : r.stdout.split('\n').slice(2).filter(Boolean).map((line) => {
      const [, kind, stage, detail] = /^(\S+) (\S+): (.*)$/.exec(line);
      return { kind, stage, detail };
    });
    // These callers finish each launch before starting another pass.
    if (!reservations) {
      for (const action of actions) {
        const match = action.detail.match(/ \(attempt ([a-f0-9-]+)\)$/);
        if (!match) continue;
        const programFlag = args.indexOf('--program');
        const ended = series(['ended', '--attempt', match[1], '--program', programFlag === -1 ? program : args[programFlag + 1]], cwd);
        assert.equal(ended.status, 0, ended.stderr);
        action.detail = action.detail.slice(0, match.index);
      }
    }
    return { ...r, actions };
  };
  const gh = (update) => {
    const s = JSON.parse(readFileSync(ghState, 'utf8'));
    update(s);
    writeFileSync(ghState, JSON.stringify(s));
  };
  const stage = (id) => record().stages.find((s) => s.id === id);

  // Cuts the stage's worktree from origin/main and commits one change in it,
  // with the run folder the stage's oneshot run would leave behind.
  const build = (id, branch = `billing-${id}`) => {
    const dir = join(root, 'worktrees', branch);
    g('fetch', '-q', 'origin');
    g('worktree', 'add', '-q', '-b', branch, dir, 'origin/main');
    writeFileSync(join(dir, `${branch}.txt`), `${branch}\n`);
    execFileSync(git, ['-C', dir, 'add', '.']);
    execFileSync(git, ['-C', dir, 'commit', '-qm', `Build ${branch}`]);
    mkdirSync(join(dir, '.oner', '001-stage'), { recursive: true });
    writeFileSync(join(dir, '.oner', '001-stage', 'oneshot.md'), `# ${branch}\n\nLane. feature\nBranch. ${branch}\nStatus. done\n`);
    return { dir, branch, head: execFileSync(git, ['-C', dir, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim() };
  };
  let prNumber = 0;
  const openPr = (branch, head, rollup = [{ __typename: 'CheckRun', name: 'test', status: 'COMPLETED', conclusion: 'SUCCESS' }]) => {
    prNumber += 1;
    const number = prNumber;
    gh((s) => {
      s.prs[branch] = { number, url: `https://github.test/fixture/pull/${number}`, state: 'OPEN', headRefOid: head,
        mergeStateStatus: 'CLEAN', reviewDecision: '', statusCheckRollup: rollup, mergeCommit: null };
    });
    if (autoReview) {
      const id = record().stages.find((s) => (s.branch ?? `billing-${s.id}`) === branch)?.id;
      if (id) {
        const reviewed = series(['reviewed', '--stage', id, '--head', head]);
        assert.equal(reviewed.status, 0, reviewed.stderr);
      }
    }
    return number;
  };
  // What `gh pr merge --squash` does on GitHub: one new commit on main with the branch's tree.
  const merge = (branch, head) => {
    g('fetch', '-q', 'origin');
    const sha = g('commit-tree', `${head}^{tree}`, '-p', 'origin/main', '-m', `Squash ${branch}`);
    g('push', '-q', 'origin', `${sha}:refs/heads/main`);
    gh((s) => Object.assign(s.prs[branch], { state: 'MERGED', mergeCommit: { oid: sha } }));
    return sha;
  };
  const production = ({ deployed, migrated, healthy }) => {
    if (deployed) writeFileSync(join(root, 'deployed'), deployed + '\n');
    for (const [name, on] of [['migrated', migrated], ['healthy', healthy]]) {
      if (on === true) writeFileSync(join(root, name), '');
      if (on === false) rmSync(join(root, name), { force: true });
    }
  };
  // Walks one stage from nothing to a verified production release.
  const ship = (id) => {
    const b = build(id);
    openPr(b.branch, b.head);
    assert.equal(kinds(series(['next']), id)[0], 'merge');
    const sha = merge(b.branch, b.head);
    production({ deployed: sha, migrated: true, healthy: true });
    series(['next']);
    assert.equal(stage(id).state, 'done');
    return { ...b, merge: sha };
  };
  return { root, repo, registry, program, env, g, gh, series, record, writeRecord, stage, build, openPr, merge, production, ship, ghLog };
}

const kinds = (r, id) => r.actions.filter((a) => a.stage === id).map((a) => a.kind);

test('a series carries its first stage to production and only then starts the next', () => {
  const f = fixture();
  let r = f.series(['next']);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(kinds(r, 'schema'), ['start']);
  assert.deepEqual(kinds(r, 'api'), ['hold']);

  const b = f.build('schema');
  assert.deepEqual(kinds(f.series(['next']), 'schema'), ['build']);
  assert.equal(f.stage('schema').state, 'building');
  assert.equal(f.stage('schema').base, f.g('rev-parse', 'origin/main'));

  f.openPr(b.branch, b.head);
  r = f.series(['next']);
  assert.deepEqual(kinds(r, 'schema'), ['merge']);
  assert.match(r.actions[0].detail, new RegExp(`^gh pr merge 1 --squash --match-head-commit ${b.head}$`));
  assert.equal(f.stage('schema').approvedHead, b.head);

  // Merged, but production still runs the old commit: the stage is not done.
  const sha = f.merge(b.branch, b.head);
  assert.deepEqual(kinds(f.series(['next']), 'schema'), ['wait-deploy']);
  assert.equal(f.stage('schema').state, 'merged');
  assert.equal(f.stage('schema').merge, sha);

  // Deployed, but the migrations are not applied: still not done.
  f.production({ deployed: sha, healthy: true });
  r = f.series(['next']);
  assert.deepEqual(kinds(r, 'schema'), ['wait-verify']);
  assert.match(r.actions.find((a) => a.stage === 'schema').detail, /migrated/);
  assert.equal(f.stage('schema').state, 'deployed');

  f.production({ migrated: true });
  r = f.series(['next']);
  assert.equal(f.stage('schema').state, 'done');
  assert.equal(f.stage('schema').deployed, sha);
  assert.deepEqual(kinds(r, 'api'), ['start']);
  assert.match(r.actions.find((a) => a.stage === 'api').detail, new RegExp(`at ${sha.slice(0, 9)}`));
  assert.deepEqual(kinds(r, 'schema'), ['cleanup']);
  assert.ok(existsSync(join(f.program, 'stages', 'schema', '001-stage', 'oneshot.md')));
  assert.equal(f.record().status, 'running');
  assert.equal(f.series(['report']).status, 1);

  f.ship('api');
  r = f.series(['next']);
  assert.equal(f.record().status, 'done');
  assert.ok(r.actions.every((a) => a.kind === 'complete' || a.kind === 'cleanup'));
  const report = f.series(['report']);
  assert.equal(report.status, 0, report.stdout);
});

test('red, pending, and missing checks never produce a merge', () => {
  const f = fixture();
  const b = f.build('schema');
  const cases = [
    [[{ __typename: 'CheckRun', name: 'test', status: 'COMPLETED', conclusion: 'FAILURE' }], 'fix'],
    [[{ __typename: 'CheckRun', name: 'test', status: 'IN_PROGRESS', conclusion: '' }], 'wait-checks'],
    [[{ __typename: 'StatusContext', context: 'test', state: 'PENDING' }], 'wait-checks'],
    [[], 'wait-checks'],
    [[{ __typename: 'CheckRun', name: 'lint', status: 'COMPLETED', conclusion: 'SUCCESS' }], 'wait-checks'],
  ];
  f.openPr(b.branch, b.head);
  for (const [rollup, expected] of cases) {
    f.gh((s) => { s.prs[b.branch].statusCheckRollup = rollup; });
    const r = f.series(['next']);
    assert.deepEqual(kinds(r, 'schema'), [expected], JSON.stringify(rollup));
    assert.equal(f.stage('schema').approvedHead, undefined);
  }
  assert.match(f.series(['next']).actions[0].detail, /test \(not reported\)/);

  // A skipped run beside a passing one of the same check does not hide the pass.
  f.gh((s) => {
    s.prs[b.branch].statusCheckRollup = [
      { __typename: 'CheckRun', name: 'test', status: 'COMPLETED', conclusion: 'SUCCESS' },
      { __typename: 'CheckRun', name: 'test', status: 'COMPLETED', conclusion: 'SKIPPED' },
    ];
  });
  assert.deepEqual(kinds(f.series(['next']), 'schema'), ['merge']);

  // A required check that only skipped never ran, and nothing in the series will run it.
  f.gh((s) => { s.prs[b.branch].statusCheckRollup = [{ __typename: 'CheckRun', name: 'test', status: 'COMPLETED', conclusion: 'SKIPPED' }]; });
  assert.deepEqual(kinds(f.series(['next']), 'schema'), ['ask']);
  assert.match(f.record().waiting.action, /required checks were skipped/);

  // A record that names no check would let a head whose checks have not registered look green.
  const p = f.record();
  p.release.checks = [];
  f.writeRecord(p);
  const r = f.series(['next']);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /release.checks must name at least one check/);
});

test('a local gate replaces the checks and is named in the merge action', () => {
  const f = fixture();
  const p = f.record();
  p.release.checks = [];
  p.release.localGate = 'npm run ci:local';
  f.writeRecord(p);
  assert.equal(f.series(['next']).status, 0);
  const b = f.build('schema');
  f.series(['next']);
  f.openPr(b.branch, b.head);
  const r = f.series(['next']);
  assert.deepEqual(kinds(r, 'schema'), ['merge']);
  assert.match(r.actions[0].detail, new RegExp(`^run npm run ci:local on ${b.head.slice(0, 9)} .*then gh pr merge 1 --squash --match-head-commit ${b.head}$`));
  const refused = f.record();
  refused.release.localGate = '  ';
  f.writeRecord(refused);
  const bad = f.series(['next']);
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /release.localGate must be a command or null/);
});

test('a local gate with no checks key reaches the merge action', () => {
  const f = fixture();
  const p = f.record();
  delete p.release.checks;
  p.release.localGate = 'npm run ci:local';
  f.writeRecord(p);
  assert.equal(f.series(['next']).status, 0);
  const b = f.build('schema');
  f.series(['next']);
  f.openPr(b.branch, b.head);
  const r = f.series(['next']);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(kinds(r, 'schema'), ['merge']);
});

test('checks verified on an old head approve neither a newer head nor its merge', () => {
  const f = fixture();
  const b = f.build('schema');
  f.openPr(b.branch, b.head);
  assert.deepEqual(kinds(f.series(['next']), 'schema'), ['merge']);

  writeFileSync(join(b.dir, 'late.txt'), 'late\n');
  execFileSync(git, ['-C', b.dir, 'add', 'late.txt']);
  execFileSync(git, ['-C', b.dir, 'commit', '-qm', 'Late change']);
  const newer = execFileSync(git, ['-C', b.dir, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  f.gh((s) => Object.assign(s.prs[b.branch], {
    headRefOid: newer, statusCheckRollup: [{ __typename: 'CheckRun', name: 'test', status: 'QUEUED', conclusion: '' }],
  }));
  assert.deepEqual(kinds(f.series(['next']), 'schema'), ['wait-checks']);
  assert.equal(f.stage('schema').approvedHead, undefined);

  f.merge(b.branch, newer);
  f.gh((s) => { s.prs[b.branch].headRefOid = newer; });
  const r = f.series(['next']);
  assert.deepEqual(kinds(r, 'schema'), ['ask']);
  assert.equal(f.stage('schema').state, 'pr-open');
  assert.equal(f.stage('schema').merge, undefined);
  assert.equal(f.record().status, 'waiting');
});

test('a series without the user\'s release authorization asks instead of merging', () => {
  const f = fixture({ authorization: null });
  const b = f.build('schema');
  f.openPr(b.branch, b.head);
  const r = f.series(['next']);
  assert.deepEqual(kinds(r, 'schema'), ['ask']);
  assert.equal(f.record().waiting.reason, 'input');

  assert.equal(f.series(['resume']).status, 0);
  assert.deepEqual(kinds(f.series(['next']), 'schema'), ['ask'], 'an answer without the words authorizes nothing');
  assert.equal(f.series(['resume', '--authorization', ' ']).status, 2);
  assert.equal(f.series(['resume', '--authorization', 'Yes, release every stage']).status, 0);
  assert.equal(f.record().authorization, 'Yes, release every stage');
  assert.deepEqual(kinds(f.series(['next']), 'schema'), ['merge']);
});

test('a stale deployment fails the stage and asks, and a recheck after the fix completes it', () => {
  const f = fixture({ timeoutMinutes: 0 });
  const b = f.build('schema');
  f.openPr(b.branch, b.head);
  f.series(['next']);
  const old = f.g('rev-parse', 'origin/main');
  const sha = f.merge(b.branch, b.head);
  f.production({ deployed: old, migrated: true, healthy: true });
  f.series(['next']);
  assert.equal(f.stage('schema').state, 'failed');
  assert.equal(f.stage('schema').failure.kind, 'deploy');
  const r = f.series(['next']);
  assert.deepEqual(r.actions.map((a) => a.kind), ['ask']);
  assert.equal(f.record().status, 'waiting');

  // The user redeployed; the series reads production again instead of asking forever.
  f.production({ deployed: sha });
  assert.equal(f.series(['resume', '--recheck', 'schema']).status, 0);
  f.series(['next']);
  assert.equal(f.stage('schema').state, 'done');
  assert.equal(f.stage('schema').deployed, sha);
});

test('a failed production check fixes forward on a new branch, at most twice', () => {
  const f = fixture({ timeoutMinutes: 0 });
  const b = f.build('schema');
  f.openPr(b.branch, b.head);
  f.series(['next']);
  const sha = f.merge(b.branch, b.head);
  f.production({ deployed: sha, migrated: true, healthy: false });
  f.series(['next']);
  let r = f.series(['next']);
  assert.equal(f.stage('schema').failure.kind, 'acceptance');
  assert.deepEqual(kinds(r, 'schema'), ['fix-forward']);
  assert.match(r.actions[0].detail, /billing-schema-fix1/);
  assert.deepEqual(kinds(r, 'api'), ['hold']);

  f.build('schema', 'billing-schema-fix1');
  f.series(['next']);
  const s = f.stage('schema');
  assert.equal(s.state, 'building');
  assert.equal(s.branch, 'billing-schema-fix1');
  assert.equal(s.fixes, 1);
  assert.equal(s.history[0].failure.kind, 'acceptance');
  assert.equal(s.merge, undefined);
  assert.ok(existsSync(join(f.program, 'stages', 'schema', '001-stage')));

  const p = f.record();
  Object.assign(p.stages[0], { state: 'failed', fixes: 2, failure: { kind: 'acceptance', detail: 'still red', at: new Date().toISOString() } });
  f.writeRecord(p);
  r = f.series(['next']);
  assert.deepEqual(r.actions.map((a) => a.kind), ['ask']);
});

test('a 401 from a production check is a failed check, not a lost login', () => {
  const f = fixture({ timeoutMinutes: 0 });
  const p = f.record();
  p.release.accept = ['echo "curl: (22) The requested URL returned error: 401 Unauthorized"; exit 22'];
  f.writeRecord(p);
  const b = f.build('schema');
  f.openPr(b.branch, b.head);
  f.series(['next']);
  const sha = f.merge(b.branch, b.head);
  // A JSON version body with a numeric timestamp after the sha still names the sha.
  f.production({ deployed: `{"commit":"${sha}","builtAt":1760900000}`, migrated: true });
  const r = f.series(['next']);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(f.record().status, 'running');
  assert.equal(f.stage('schema').deployed, sha);
  assert.equal(f.stage('schema').failure.kind, 'acceptance');
});

test('merges go one at a time, even when two pull requests merge outside the series', () => {
  const f = fixture();
  const p = f.record();
  p.stages[1].after = [];
  f.writeRecord(p);
  const a = f.build('schema');
  const b = f.build('api');
  f.openPr(a.branch, a.head);
  f.openPr(b.branch, b.head);
  let r = f.series(['next']);
  assert.deepEqual(kinds(r, 'schema'), ['merge']);
  assert.deepEqual(kinds(r, 'api'), ['hold']);

  // A merge queue keeps the approved pull request open and not mergeable again;
  // the approval still holds the second stage.
  f.gh((s) => { s.prs[a.branch].mergeStateStatus = 'BLOCKED'; });
  r = f.series(['next']);
  assert.deepEqual(kinds(r, 'schema'), ['wait-checks']);
  assert.deepEqual(kinds(r, 'api'), ['hold']);

  // Somebody merges both; the record follows reality and stays loadable.
  f.merge(a.branch, a.head);
  f.merge(b.branch, b.head);
  f.gh((s) => { s.prs[b.branch].headRefOid = b.head; });
  r = f.series(['next']);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(f.stage('schema').state, 'merged');
  assert.deepEqual(kinds(r, 'api'), ['ask']);
  assert.equal(f.series(['report']).status, 1);
});

test('a stage built beside another is brought up to date before its merge', () => {
  const f = fixture();
  const p = f.record();
  p.stages[1].after = [];
  f.writeRecord(p);
  const b = f.build('api');
  f.ship('schema');
  f.openPr(b.branch, b.head);
  const r = f.series(['next']);
  assert.deepEqual(kinds(r, 'api'), ['update']);
  assert.match(r.actions.find((x) => x.stage === 'api').detail, /lacks schema/);
});

test('a closed pull request replaced by a new one is followed, not asked about again', () => {
  const f = fixture();
  const b = f.build('schema');
  f.openPr(b.branch, b.head);
  f.series(['next']);
  f.gh((s) => { s.prs[b.branch].state = 'CLOSED'; });
  let r = f.series(['next']);
  assert.deepEqual(r.actions.map((a) => a.kind), ['ask']);
  f.gh((s) => { s.prs.closed = s.prs[b.branch]; });
  f.openPr(b.branch, b.head);
  f.series(['resume']);
  r = f.series(['next']);
  assert.deepEqual(kinds(r, 'schema'), ['merge']);
  assert.equal(f.stage('schema').pr.number, 2);
});

test('a background pass does not overwrite a wait saved while it ran', () => {
  const f = fixture();
  const b = f.build('schema');
  f.openPr(b.branch, b.head);
  f.series(['next'], f.repo);
  f.gh((s) => {
    s.prs[b.branch].headRefOid = b.head;
    s.onView = `'${process.execPath}' '${seriesScript}' wait decision 'hold the series' --program '${f.program}'`;
  });
  const r = f.series(['next']);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(f.record().status, 'waiting');
  assert.equal(f.record().waiting.action, 'hold the series');
  assert.deepEqual(r.actions.map((a) => a.kind), ['ask']);
});

test('a failed migration waits for the user instead of fixing forward', () => {
  const f = fixture({ timeoutMinutes: 0 });
  const b = f.build('schema');
  f.openPr(b.branch, b.head);
  f.series(['next']);
  const sha = f.merge(b.branch, b.head);
  f.production({ deployed: sha, migrated: false, healthy: true });
  f.series(['next']);
  const r = f.series(['next']);
  assert.equal(f.stage('schema').failure.kind, 'migration');
  assert.equal(r.actions[0].kind, 'ask');
  assert.equal(f.record().status, 'waiting');
});

test('resume verifies a release merged while login was lost before starting the next stage', () => {
  const f = fixture();
  const b = f.build('schema');
  f.openPr(b.branch, b.head);
  assert.deepEqual(kinds(f.series(['next']), 'schema'), ['merge']);

  f.gh((s) => { s.fail = 'HTTP 401: Bad credentials (https://api.github.com/graphql)'; });
  let r = f.series(['next']);
  assert.equal(r.status, 3, r.stderr);
  const waiting = f.record();
  assert.equal(waiting.status, 'waiting');
  assert.equal(waiting.waiting.reason, 'auth');
  assert.match(waiting.waiting.action, /gh pr view 1/);
  assert.equal(f.stage('schema').state, 'pr-open');
  assert.equal(f.stage('schema').approvedHead, b.head);

  r = f.series(['next']);
  assert.deepEqual(r.actions.map((a) => a.kind), ['ask']);

  const sha = f.merge(b.branch, b.head);
  f.gh((s) => { delete s.fail; });
  assert.equal(f.series(['resume']).status, 0);
  writeFileSync(f.ghLog, '');
  r = f.series(['next']);
  assert.deepEqual(kinds(r, 'schema'), ['wait-deploy']);
  assert.deepEqual(kinds(r, 'api'), ['hold']);
  assert.match(readFileSync(f.ghLog, 'utf8'), /^pr view 1 /m);
  assert.equal(f.stage('schema').state, 'merged');
  assert.equal(f.stage('schema').merge, sha);
  assert.equal(f.record().waits[0].reason, 'auth');

  f.production({ deployed: sha, migrated: true, healthy: true });
  r = f.series(['next']);
  assert.deepEqual(kinds(r, 'schema'), ['cleanup']);
  assert.equal(f.stage('schema').state, 'done');
  assert.equal(f.stage('schema').deployed, sha);
  assert.deepEqual(kinds(r, 'api'), ['start']);
  assert.match(r.actions.find((action) => action.stage === 'api').detail, new RegExp(`at ${sha.slice(0, 9)}`));
});

test('an answer moves only the stage it was about, and a gated failure waits for it', () => {
  const f = fixture({ timeoutMinutes: 0 });
  const b = f.build('schema');
  f.openPr(b.branch, b.head);
  f.series(['next']);
  const sha = f.merge(b.branch, b.head);
  f.production({ deployed: sha, migrated: false, healthy: true });
  f.series(['next']);
  // A fix branch cut before anyone answered does not get past the migration gate.
  f.build('schema', 'billing-schema-fix1');
  let r = f.series(['next']);
  assert.deepEqual(r.actions.map((a) => a.kind), ['ask']);
  assert.match(r.actions[0].detail, /cut branch billing-schema-fix1/);
  assert.equal(f.stage('schema').state, 'failed');

  r = f.series(['resume', '--recheck', 'api']);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /waits on stage schema/);

  // The user chose a fix forward: resuming lets next take the branch up.
  assert.equal(f.series(['resume']).status, 0);
  f.series(['next']);
  assert.equal(f.stage('schema').state, 'building');
  assert.equal(f.stage('schema').branch, 'billing-schema-fix1');
});

test('a recheck given for another question does not accept a later unverified merge', () => {
  const f = fixture();
  const b = f.build('schema');
  f.openPr(b.branch, b.head);
  f.gh((s) => { s.prs[b.branch].reviewDecision = 'REVIEW_REQUIRED'; });
  assert.deepEqual(kinds(f.series(['next']), 'schema'), ['ask']);
  assert.equal(f.series(['resume', '--recheck', 'schema']).status, 0);
  f.gh((s) => { s.prs[b.branch].reviewDecision = 'APPROVED'; });
  assert.deepEqual(kinds(f.series(['next']), 'schema'), ['merge']);
  assert.equal(f.stage('schema').recheck, undefined);

  writeFileSync(join(b.dir, 'late.txt'), 'late\n');
  execFileSync(git, ['-C', b.dir, 'add', 'late.txt']);
  execFileSync(git, ['-C', b.dir, 'commit', '-qm', 'Late change']);
  const newer = execFileSync(git, ['-C', b.dir, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  f.merge(b.branch, newer);
  f.gh((s) => { s.prs[b.branch].headRefOid = newer; });
  assert.deepEqual(kinds(f.series(['next']), 'schema'), ['ask']);
  assert.equal(f.stage('schema').merge, undefined);
});

test('a merge seen outside the series withdraws a merge printed earlier in the same pass', () => {
  const f = fixture();
  const p = f.record();
  p.stages[1].after = [];
  f.writeRecord(p);
  const a = f.build('schema');
  const b = f.build('api');
  f.openPr(a.branch, a.head);
  f.openPr(b.branch, b.head, []);
  assert.deepEqual(kinds(f.series(['next']), 'schema'), ['merge']);
  // Somebody merges api by hand; the user accepts that merge.
  f.merge(b.branch, b.head);
  assert.deepEqual(kinds(f.series(['next']), 'api'), ['ask']);
  assert.equal(f.series(['resume', '--recheck', 'api']).status, 0);
  const r = f.series(['next']);
  assert.ok(!r.actions.some((x) => x.kind === 'merge'), JSON.stringify(r.actions));
  assert.deepEqual(kinds(r, 'schema'), ['hold']);
  assert.equal(f.stage('api').checks.acceptedByUser.startsWith('stage api:'), true);
});

test('a wait written about one stage lets the user\'s repair move that stage', () => {
  const f = fixture({ timeoutMinutes: 0 });
  const b = f.build('schema');
  f.openPr(b.branch, b.head);
  f.series(['next']);
  const sha = f.merge(b.branch, b.head);
  f.production({ deployed: sha, migrated: true, healthy: false });
  f.series(['next']);
  assert.deepEqual(kinds(f.series(['next']), 'schema'), ['fix-forward']);
  assert.equal(f.series(['wait', 'decision', 'the user will set the missing config', '--stage', 'schema']).status, 0);
  f.production({ healthy: true });
  const r = f.series(['resume', '--recheck', 'schema']);
  assert.equal(r.status, 0, r.stderr);
  f.series(['next']);
  assert.equal(f.stage('schema').state, 'done');
});

test('a full deployed sha wins over a short one printed before it', () => {
  const f = fixture();
  const old = f.g('rev-parse', 'HEAD');
  const b = f.build('schema');
  f.openPr(b.branch, b.head);
  f.series(['next']);
  const sha = f.merge(b.branch, b.head);
  f.production({ deployed: `previous ${old.slice(0, 7)} current ${sha}`, migrated: true, healthy: true });
  f.series(['next']);
  assert.equal(f.stage('schema').state, 'done');
});

test('the deployed commit is found past a timestamp printed before a short sha', () => {
  const f = fixture();
  const b = f.build('schema');
  f.openPr(b.branch, b.head);
  f.series(['next']);
  const sha = f.merge(b.branch, b.head);
  f.production({ deployed: `{"builtAt":1760900000,"commit":"${sha.slice(0, 12)}"}`, migrated: true, healthy: true });
  f.series(['next']);
  assert.equal(f.stage('schema').state, 'done');
  assert.equal(f.stage('schema').deployed, sha);
});

test('the program record survives a branch switch and the removal of a stage worktree', () => {
  const f = fixture();
  const first = f.ship('schema');
  const b = f.build('api');
  assert.deepEqual(kinds(f.series(['next'], b.dir), 'api'), ['build']);

  execFileSync(git, ['-C', f.repo, 'worktree', 'remove', '--force', first.dir]);
  execFileSync(git, ['-C', f.repo, 'switch', '-q', '-c', 'elsewhere']);
  const r = f.series(['next'], b.dir);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(f.stage('schema').state, 'done');
  assert.equal(f.stage('api').state, 'building');
  assert.ok(existsSync(join(f.program, 'stages', 'schema', '001-stage', 'oneshot.md')));
  assert.deepEqual(kinds(r, 'schema'), []);
});

test('the report and every command refuse a stage marked done without its evidence', () => {
  const f = fixture();
  const p = f.record();
  p.stages[0].state = 'done';
  f.writeRecord(p);
  for (const command of ['next', 'report']) {
    const r = f.series([command]);
    assert.equal(r.status, 2);
    assert.match(r.stderr, /stage schema is done without the evidence/);
  }
  p.stages[0].state = 'pending';
  f.writeRecord(p);
  const r = f.series(['report']);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /incomplete: schema \(pending\), api \(pending\)/);
});

test('a stage without a production check of its own is not merged until it gets one or a waiver', () => {
  const f = fixture();
  const p = f.record();
  p.stages[0].accept = [];
  f.writeRecord(p);
  assert.match(f.series(['next']).actions.find((a) => a.stage === 'schema').detail, /write its production check while you build/);
  const b = f.build('schema');
  f.openPr(b.branch, b.head);
  let r = f.series(['next']);
  assert.deepEqual(kinds(r, 'schema'), ['accept']);
  assert.match(r.actions[0].detail, /amend --stage schema --accept/);

  assert.equal(f.series(['amend', '--stage', 'schema', '--waive-accept', ' ']).status, 2);
  assert.equal(f.series(['amend', '--stage', 'schema', '--accept', `test -f '${join(f.root, 'healthy')}'`]).status, 0);
  assert.deepEqual(kinds(f.series(['next']), 'schema'), ['merge']);
  assert.equal(f.record().amendments.length, 1);
});

test('amend replaces the stages not started yet, keeps started ones, and records the approval', () => {
  const f = fixture();
  f.ship('schema');
  const file = join(f.root, 'stages.json');
  writeFileSync(file, JSON.stringify([{ id: 'ui', after: ['schema'], accept: ['true'] }, { id: 'api', after: ['ui'], accept: ['true'] }]));
  assert.match(f.series(['amend', '--stages', file]).stderr, /quotes the user's approval/);
  let r = f.series(['amend', '--stages', file, '--approval', 'Yes, release the new map']);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(f.record().stages.map((s) => [s.id, s.state]), [['schema', 'done'], ['ui', 'pending'], ['api', 'pending']]);
  assert.deepEqual(f.record().amendments[0].removed, []);
  assert.equal(f.record().amendments[0].approval, 'Yes, release the new map');
  assert.deepEqual(kinds(f.series(['next']), 'ui'), ['start']);

  writeFileSync(file, JSON.stringify([{ id: 'schema' }]));
  assert.match(f.series(['amend', '--stages', file, '--approval', 'redo']).stderr, /Stage schema has started/);
  writeFileSync(file, JSON.stringify([{ id: 'ui', state: 'done' }]));
  assert.match(f.series(['amend', '--stages', file, '--approval', 'skip']).stderr, /sets state, which only series.mjs writes/);
  writeFileSync(file, JSON.stringify([{ id: 'api', after: ['missing'] }]));
  r = f.series(['amend', '--stages', file, '--drop', 'ui', '--approval', 'broken']);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /comes after missing/);
  assert.deepEqual(f.record().stages.map((s) => s.id), ['schema', 'ui', 'api']);
});

test('amend requires each removed pending stage to be named', () => {
  const f = fixture();
  const before = f.record();
  before.stages.push({ id: 'ui', after: ['schema'], accept: ['true'] });
  f.writeRecord(before);
  const file = join(f.root, 'stages.json');
  writeFileSync(file, JSON.stringify(before.stages.slice(0, 1)));
  const amend = ['amend', '--stages', file, '--approval', 'Keep only the schema stage'];

  const missing = f.series(amend);
  assert.equal(missing.status, 2, missing.stderr);
  assert.match(missing.stderr, /--drop api --drop ui/);
  assert.deepEqual(f.record(), before);

  const extra = f.series([...amend, '--drop', 'api', '--drop', 'ui', '--drop', 'schema']);
  assert.equal(extra.status, 2, extra.stderr);
  assert.match(extra.stderr, /schema.*not being removed/);
  assert.deepEqual(f.record(), before);

  const approved = f.series([...amend, '--drop', 'api', '--drop', 'ui']);
  assert.equal(approved.status, 0, approved.stderr);
  assert.deepEqual(f.record().stages.map((s) => s.id), ['schema']);
  assert.deepEqual(f.record().amendments[0].removed, ['api', 'ui']);
});

test('release commands that call files outside the program folder are refused until moved in', () => {
  const f = fixture();
  const p = f.record();
  const tool = join(process.env.HOME, '.series-fixture-tool', 'probe.py');
  p.release.accept = [`python3 ${tool} accept`];
  f.writeRecord(p);
  let r = f.series(['next']);
  assert.equal(r.status, 2);
  assert.match(r.stderr, new RegExp(`outside the program folder: ${tool}`));
  assert.equal(f.series(['report']).status, 1);

  const release = { ...p.release, accept: [`test -f '${join(f.program, 'release', 'ok')}' || true`] };
  writeFileSync(join(f.root, 'release.json'), JSON.stringify(release));
  r = f.series(['amend', '--release', join(f.root, 'release.json'), '--approval', 'Move the probe in']);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(f.series(['next']).status, 0);
  assert.equal(f.series(['amend', '--stage', 'api', '--accept', 'cat /tmp/probe']).status, 2);
});

test('an open stage\'s run folder is copied into the program folder on every pass, not only when it closes', () => {
  const f = fixture();
  const b = f.build('schema');
  f.series(['next']);
  const archived = join(f.program, 'stages', 'schema', '001-stage', 'oneshot.md');
  assert.ok(existsSync(archived));
  assert.deepEqual(f.stage('schema').logs, ['stages/schema/001-stage']);
  writeFileSync(join(b.dir, '.oner', '001-stage', 'oneshot.md'), 'Status. running\nBranch. billing-schema\nStep two\n');
  f.series(['next']);
  assert.match(readFileSync(archived, 'utf8'), /Step two/);
  assert.deepEqual(f.stage('schema').logs, ['stages/schema/001-stage']);
});

test('a series builds no more stages at once than parallel allows, and one serial stage at a time', () => {
  const f = fixture({ reservations: true });
  const p = f.record();
  p.parallel = 2;
  p.stages = ['a', 'b', 'c', 'd', 'e', 'f'].map((id) => ({ id, accept: ['true'] }));
  f.writeRecord(p);
  const start = (r, id) => {
    const action = r.actions.find((a) => a.stage === id && a.kind === 'start');
    assert.ok(action);
    return /attempt ([a-f0-9-]+)\)$/.exec(action.detail)[1];
  };
  const bind = (id, attempt) => assert.equal(f.series(['bind', '--attempt', attempt, '--worker', id]).status, 0);
  const end = (attempt) => assert.equal(f.series(['ended', '--attempt', attempt]).status, 0);
  let r = f.series(['next']);
  const attemptA = start(r, 'a');
  assert.match(r.actions.find((a) => a.stage === 'b').detail, /waits for the reserved worker to launch/);
  bind('worker-a', attemptA);
  const attemptB = start(f.series(['next']), 'b');
  bind('worker-b', attemptB);
  r = f.series(['next']);
  assert.deepEqual(r.actions.filter((a) => a.kind === 'hold').map((a) => a.stage), ['c', 'd', 'e', 'f']);
  assert.match(r.actions.find((a) => a.stage === 'c').detail, /a, b are being built, and parallel is 2/);

  const a = f.build('a');
  f.openPr(a.branch, a.head);
  r = f.series(['next']);
  assert.deepEqual(kinds(r, 'a'), ['attach', 'merge']);
  const attemptC = start(r, 'c');
  for (const attempt of [attemptA, attemptB, attemptC]) end(attempt);

  const q = f.record();
  delete q.parallel;
  q.stages = [{ id: 'schema', serial: true, accept: ['true'] }, { id: 'lockfile', serial: true, accept: ['true'] }, { id: 'ui', accept: ['true'] }];
  f.writeRecord(q);
  r = f.series(['next']);
  bind('worker-schema', start(r, 'schema'));
  r = f.series(['next']);
  assert.deepEqual(r.actions.map((x) => [x.stage, x.kind]), [['schema', 'attach'], ['ui', 'start'], ['lockfile', 'hold']]);
  assert.match(r.actions.find((x) => x.stage === 'lockfile').detail, /schema is serial too/);

  for (const [field, value, message] of [['parallel', 0, /parallel must be a whole number/], ['serial', 'yes', /stage schema serial must be true or false/]]) {
    const bad = structuredClone(q);
    if (field === 'parallel') bad.parallel = value;
    else bad.stages[0].serial = value;
    f.writeRecord(bad);
    const refused = f.series(['next']);
    assert.equal(refused.status, 2);
    assert.match(refused.stderr, message);
  }
});

test('a stage that waits on the user holds only the stages that depend on it', () => {
  const f = fixture();
  const p = f.record();
  p.stages = [{ id: 'schema', accept: ['true'] }, { id: 'api', accept: ['true'] }, { id: 'ui', after: ['schema'], accept: ['true'] }];
  f.writeRecord(p);
  const b = f.build('schema');
  f.openPr(b.branch, b.head);
  f.gh((s) => { s.prs[b.branch].reviewDecision = 'REVIEW_REQUIRED'; });
  let r = f.series(['next']);
  assert.deepEqual(r.actions.map((x) => [x.stage, x.kind]), [['schema', 'ask'], ['api', 'start'], ['ui', 'hold']]);
  assert.equal(f.record().status, 'running');
  assert.equal(f.stage('schema').waiting.reason, 'review');
  assert.deepEqual(kinds(f.series(['next']), 'schema'), ['asked'], 'a question already asked is not asked again');

  // The independent stage is built, merged, and released while schema waits.
  f.ship('api');
  r = f.series(['next']);
  assert.equal(f.record().status, 'waiting', 'nothing can act until the user answers');
  assert.match(f.record().waiting.action, /^stage schema: .*needs an approving review/);
  assert.deepEqual(r.actions.map((x) => x.kind), ['asked']);
  assert.match(r.actions[0].detail, /needs an approving review$/);

  assert.equal(f.series(['resume']).status, 0);
  assert.equal(f.record().status, 'running');
  assert.equal(f.stage('schema').waiting, undefined);
  assert.equal(f.record().waits.at(-1).reason, 'review');
  f.gh((s) => { s.prs[b.branch].reviewDecision = 'APPROVED'; });
  assert.deepEqual(kinds(f.series(['next']), 'schema'), ['update'], 'the answer lets schema go on, behind the api merge');

  // Two waits: each answer names its stage, and the other one keeps waiting.
  assert.equal(f.series(['wait', 'decision', 'pick the column name', '--stage', 'ui']).status, 0);
  assert.equal(f.record().status, 'running');
  assert.equal(f.series(['wait', 'decision', 'confirm the backfill', '--stage', 'schema']).status, 0);
  r = f.series(['next']);
  assert.equal(f.record().status, 'waiting');
  assert.deepEqual(r.actions.map((x) => x.stage), ['schema', 'ui']);
  assert.deepEqual(f.series(['next']).actions.map((x) => x.detail.match(/resume.*$/)[0]), ['resume --stage schema', 'resume --stage ui']);
  assert.match(f.series(['resume']).stderr, /Several stages wait \(schema, ui\)/);
  assert.equal(f.series(['resume', '--stage', 'schema']).status, 0);
  assert.equal(f.record().status, 'running');
  assert.equal(f.stage('ui').waiting.action, 'pick the column name');
  r = f.series(['next']);
  assert.deepEqual(kinds(r, 'schema'), ['update']);
  assert.deepEqual(kinds(r, 'ui'), ['asked']);
});

test('a waiting stage merged outside the series keeps the release, through a later wait --stage', () => {
  const f = fixture();
  const p = f.record();
  p.stages = [{ id: 'schema', accept: ['true'] }, { id: 'api', accept: ['true'] }, { id: 'ui', accept: ['true'] }];
  f.writeRecord(p);
  f.build('ui');
  const a = f.build('schema');
  const b = f.build('api');
  f.openPr(a.branch, a.head);
  f.openPr(b.branch, b.head, [{ __typename: 'CheckRun', name: 'test', status: 'IN_PROGRESS', conclusion: '' }]);
  f.gh((s) => { s.prs[a.branch].reviewDecision = 'REVIEW_REQUIRED'; });
  assert.deepEqual(kinds(f.series(['next']), 'schema'), ['ask']);
  f.merge(a.branch, a.head);
  f.gh((s) => { s.prs[b.branch].statusCheckRollup = [{ __typename: 'CheckRun', name: 'test', status: 'COMPLETED', conclusion: 'SUCCESS' }]; });
  let r = f.series(['next']);
  assert.deepEqual(kinds(r, 'api'), ['hold']);
  assert.match(r.actions.find((x) => x.stage === 'api').detail, /schema is in release/);
  assert.equal(f.series(['wait', 'decision', 'accept the hand merge?', '--stage', 'schema']).status, 0);
  r = f.series(['next']);
  assert.ok(!r.actions.some((x) => x.kind === 'merge'), JSON.stringify(r.actions));
  assert.match(f.series(['resume', '--stage', 'schema', '--recheck', 'api']).stderr, /name different stages/);
});

test('a question raised in a pass that then loses the login is asked again after the login is back', () => {
  const f = fixture();
  const p = f.record();
  p.stages[1].after = [];
  f.writeRecord(p);
  const a = f.build('schema');
  const b = f.build('api');
  f.openPr(a.branch, a.head);
  const api = f.openPr(b.branch, b.head);
  f.gh((s) => { s.prs[a.branch].reviewDecision = 'REVIEW_REQUIRED'; s.fail = 'HTTP 401: Bad credentials'; s.failOn = String(api); });
  assert.equal(f.series(['next']).status, 3);
  assert.equal(f.stage('schema').waiting, undefined);
  f.gh((s) => { delete s.fail; });
  assert.equal(f.series(['resume']).status, 0);
  assert.deepEqual(kinds(f.series(['next']), 'schema'), ['ask']);
});

test('a stage being fixed forward takes a build slot, and an authorization clears the stages that asked for it', () => {
  const f = fixture({ timeoutMinutes: 0, authorization: null });
  const p = f.record();
  p.parallel = 1;
  p.stages[1].after = [];
  f.writeRecord(p);
  const b = f.build('schema');
  f.openPr(b.branch, b.head);
  assert.deepEqual(kinds(f.series(['next']), 'schema'), ['ask']);
  assert.equal(f.series(['wait', 'input', 'authorize the release of the billing program']).status, 0);
  assert.match(f.series(['resume', '--recheck', 'api', '--authorization', 'Yes, release every stage']).stderr, /--recheck api answers nothing/);
  assert.equal(f.series(['resume', '--authorization', 'Yes, release every stage']).status, 0);
  assert.equal(f.stage('schema').waiting, undefined);
  assert.deepEqual(kinds(f.series(['next']), 'schema'), ['merge']);
  const sha = f.merge(b.branch, b.head);
  f.production({ deployed: sha, migrated: true, healthy: false });
  f.series(['next']);
  const r = f.series(['next']);
  assert.deepEqual(kinds(r, 'schema'), ['fix-forward']);
  assert.deepEqual(kinds(r, 'api'), ['hold']);
  assert.match(r.actions.find((x) => x.stage === 'api').detail, /schema are being built, and parallel is 1/);
});

test('a pull request closed while its stage waits stops holding the release', () => {
  const f = fixture();
  const p = f.record();
  p.stages = [{ id: 'schema', accept: ['true'] }, { id: 'api', accept: ['true'] }, { id: 'ui', accept: ['true'] }];
  f.writeRecord(p);
  f.build('ui');
  const a = f.build('schema');
  const b = f.build('api');
  f.openPr(a.branch, a.head);
  f.openPr(b.branch, b.head, [{ __typename: 'CheckRun', name: 'test', status: 'IN_PROGRESS', conclusion: '' }]);
  assert.deepEqual(kinds(f.series(['next']), 'schema'), ['merge']);
  f.gh((s) => { s.prs[a.branch].reviewDecision = 'REVIEW_REQUIRED'; });
  assert.deepEqual(kinds(f.series(['next']), 'schema'), ['ask']);
  f.gh((s) => {
    s.prs[a.branch].state = 'CLOSED';
    s.prs[b.branch].statusCheckRollup = [{ __typename: 'CheckRun', name: 'test', status: 'COMPLETED', conclusion: 'SUCCESS' }];
  });
  const r = f.series(['next']);
  assert.deepEqual(kinds(r, 'api'), ['merge']);
  assert.equal(f.stage('schema').approvedHead, undefined);
});

test('amend keeps a kept stage\'s open question and lets a new independent stage start', () => {
  const f = fixture();
  assert.equal(f.series(['wait', 'decision', 'pick the column name', '--stage', 'schema']).status, 0);
  f.series(['next']);
  assert.equal(f.record().status, 'waiting');
  const file = join(f.root, 'stages.json');
  writeFileSync(file, JSON.stringify([{ id: 'schema', accept: ['true'] }, { id: 'api', after: ['schema'], accept: ['true'] }, { id: 'ui', accept: ['true'] }]));
  assert.equal(f.series(['amend', '--stages', file, '--approval', 'Add the ui stage']).status, 0);
  assert.equal(f.stage('schema').waiting.action, 'pick the column name');
  const r = f.series(['next']);
  assert.equal(f.record().status, 'running');
  assert.deepEqual(kinds(r, 'ui'), ['start']);
  assert.deepEqual(kinds(r, 'schema'), ['asked']);
});

function runHook(cwd, event, transcript, extra = {}, host = 'claude') {
  const input = JSON.stringify({ hook_event_name: event, cwd, transcript_path: transcript, background_tasks: [], session_crons: [], ...extra });
  return spawnSync('bash', [hook, ...(host === 'claude' ? [] : ['--host', host])], { input, encoding: 'utf8' }).stdout;
}

test('a session opened in a folder that holds several repositories still gets the routing reminder and its open asks', () => {
  const root = mkdtempSync(join(tmpdir(), 'oneshot-parent-'));
  const parent = join(root, 'workspace');
  mkdirSync(join(parent, 'theme'), { recursive: true });
  execFileSync('git', ['init', '-q'], { cwd: join(parent, 'theme') });
  const transcript = join(root, 'transcript.jsonl');
  for (const host of ['claude', 'codex']) {
    writeFileSync(transcript, '');
    rmSync(join(parent, '.oner'), { recursive: true, force: true });
    assert.match(runHook(parent, 'UserPromptSubmit', transcript, { prompt: 'add a date column' }, host),
      /^Before reading code for this message: /, host);
    mkdirSync(join(parent, '.oner'));
    writeFileSync(join(parent, '.oner', 'requests.md'), '- Add the date column to the export\n');
    assert.match(runHook(parent, 'SessionStart', transcript, {}, host), /Asks still open[^\n]*\n- Add the date column to the export/, host);
    writeFileSync(join(parent, '.oner', 'board.md'), '| Id | State |\n| --- | --- |\n| 3 | working |\n');
    assert.match(runHook(parent, 'SessionStart', transcript, {}, host), /dispatcher board [^\n]*board\.md has open tasks: 3 working/, host);
    writeFileSync(transcript, host === 'claude'
      ? 'Base directory for this skill: /home/u/.claude/skills/oneshot"\n'
      : `${JSON.stringify({ output: '---\nname: oneshot\ndescription: >-\n  Runs the default' })}\n`);
    assert.match(runHook(parent, 'Stop', transcript, {}, host), /Add the date column to the export/, host);
  }
  assert.deepEqual(readdirSync(parent).sort(), ['.oner', 'theme'], 'the hook writes nothing outside .oner/');
  const theme = join(parent, 'theme');
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'x'], { cwd: theme });
  execFileSync('git', ['switch', '-q', '-c', 'feature'], { cwd: theme });
  mkdirSync(join(theme, '.oner', '001-feature'), { recursive: true });
  writeFileSync(join(theme, '.oner', '001-feature', 'oneshot.md'), '# feature\n\nLane. feature\nBranch. feature\nStatus. running\n\n## Lane\n- [x] Build\n- [ ] Ship\n');
  writeFileSync(join(parent, '.oner', 'requests.md'), '');
  const stop = JSON.parse(runHook(parent, 'Stop', transcript, {}, 'codex'));
  assert.equal(stop.decision, 'block', 'a worker whose run log is in a repository below still continues');
  assert.match(stop.reason, new RegExp(`theme/\\.oner/001-feature/oneshot\\.md is open[\\s\\S]*\`cd "${theme.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}" && [^\`]*run\\.mjs status waiting\``));
  assert.match(runHook(parent, 'UserPromptSubmit', transcript, { prompt: 'go on' }, 'codex'), /An oneshot run is open on this branch, Status running/);
  const plain = join(root, 'notes');
  mkdirSync(plain);
  writeFileSync(transcript, '');
  assert.equal(runHook(plain, 'UserPromptSubmit', transcript, { prompt: 'what is this folder' }), '', 'a folder with no repository stays quiet');
  rmSync(root, { recursive: true, force: true });
});

test('Codex counts oneshot as loaded once the skill text is in the transcript, not when a brief names its path', () => {
  const f = fixture();
  rmSync(f.program, { recursive: true });
  f.g('switch', '-q', '-c', 'feature');
  const run = join(f.repo, '.oner', '002-feature');
  mkdirSync(run);
  writeFileSync(join(run, 'oneshot.md'), '# feature\n\nLane. feature\nBranch. feature\nStatus. running\n\n## Lane\n- [x] Build\n- [ ] Ship\n');
  const transcript = join(f.root, 'transcript.jsonl');
  const mention = { type: 'message', role: 'user', content: 'Read your inbox per **A worker\'s inbox** in `~/.codex/skills/oneshot/SKILL.md`.' };
  writeFileSync(transcript, `${JSON.stringify(mention)}\n`);
  assert.equal(runHook(f.repo, 'Stop', transcript, {}, 'codex'), '', 'a stale log does not steer a session that only saw the path');
  rmSync(join(run, 'oneshot.md'));
  assert.match(runHook(f.repo, 'UserPromptSubmit', transcript, { prompt: 'fix the receipt' }, 'codex'), /^Before reading code for this message: /);

  writeFileSync(join(run, 'oneshot.md'), '# feature\n\nLane. feature\nBranch. feature\nStatus. running\n\n## Lane\n- [x] Build\n- [ ] Ship\n');
  const read = { type: 'function_call_output', output: JSON.stringify({ output: '---\nname: oneshot\ndescription: >-\n  Runs the default' }) };
  writeFileSync(transcript, `${JSON.stringify(mention)}\n${JSON.stringify(read)}\n`);
  assert.deepEqual(JSON.parse(runHook(f.repo, 'Stop', transcript, {}, 'codex')).decision, 'block');
  const numbered = { type: 'function_call_output', output: '     1\t---\n     2\tname: oneshot\n     3\tdescription: >-\n' };
  writeFileSync(transcript, `${JSON.stringify(mention)}\n${JSON.stringify(numbered)}\n`);
  runHook(f.repo, 'UserPromptSubmit', transcript, { prompt: 'go on' }, 'codex');
  assert.deepEqual(JSON.parse(runHook(f.repo, 'Stop', transcript, {}, 'codex')).decision, 'block', 'a numbered read is a read');
  writeFileSync(transcript, '<skill>\n<name>oneshot</name>\n');
  runHook(f.repo, 'UserPromptSubmit', transcript, { prompt: 'go on' }, 'codex');
  assert.deepEqual(JSON.parse(runHook(f.repo, 'Stop', transcript, {}, 'codex')).decision, 'block');
});

test('an ordinary run still ends at its open pull request', () => {
  const f = fixture();
  rmSync(f.program, { recursive: true });
  f.g('switch', '-q', '-c', 'feature');
  const run = join(f.repo, '.oner', '002-feature');
  mkdirSync(run);
  const log = (status, box) => writeFileSync(join(run, 'oneshot.md'),
    `# feature\n\nLane. feature\nBranch. feature\nStatus. ${status}\n\n## Lane\n- [x] Build\n- [${box}] Ship\n`);
  const transcript = join(f.root, 'transcript.jsonl');
  writeFileSync(transcript, '<command-name>/oneshot</command-name>\n');

  log('running', ' ');
  const open = runHook(f.repo, 'Stop', transcript);
  assert.match(open, /steps still open/);
  assert.doesNotMatch(open, /series/);

  log('done', 'x');
  assert.equal(runHook(f.repo, 'Stop', transcript), '');
  assert.equal(runHook(f.repo, 'UserPromptSubmit', transcript), '');
});

test('a skill session that ends its turn with asks left in .oner/requests.md goes on to the next one', () => {
  const f = fixture();
  rmSync(f.program, { recursive: true });
  const transcript = join(f.root, 'transcript.jsonl');
  writeFileSync(transcript, '<command-name>/oneshot</command-name>\n');
  writeFileSync(join(f.repo, '.oner', 'requests.md'), '- Move plugin downloads to the demo portal\n');
  assert.match(runHook(f.repo, 'Stop', transcript), /still open in \.oner\/requests\.md:\\n- Move plugin downloads to the demo portal/);
  assert.equal(runHook(f.repo, 'Stop', transcript), '');
  runHook(f.repo, 'UserPromptSubmit', transcript, { prompt: 'go on' });
  assert.match(runHook(f.repo, 'Stop', transcript), /Move plugin downloads to the demo portal/);
  writeFileSync(join(f.repo, '.oner', 'requests.md'), '\n');
  runHook(f.repo, 'UserPromptSubmit', transcript, { prompt: 'go on' });
  assert.equal(runHook(f.repo, 'Stop', transcript), '');

  writeFileSync(join(f.repo, '.oner', 'requests.md'), '- Retire EDD\n');
  assert.match(runHook(f.repo, 'Stop', transcript), /Retire EDD/);
  const other = join(f.root, 'other.jsonl');
  writeFileSync(other, '');
  runHook(f.repo, 'UserPromptSubmit', other, { prompt: 'hello' });
  assert.equal(runHook(f.repo, 'Stop', transcript), '');
});

test('the open-asks reminder stays quiet while the series this session coordinates waits', () => {
  const f = fixture();
  const transcript = join(f.root, 'transcript.jsonl');
  writeFileSync(transcript, `<command-name>/oneshot</command-name>\nseries program: ${join(f.program, 'program.json')}\n`);
  const record = JSON.parse(readFileSync(join(f.program, 'program.json'), 'utf8'));
  writeFileSync(join(f.program, 'program.json'), JSON.stringify({ ...record, status: 'waiting' }));
  writeFileSync(join(f.repo, '.oner', 'requests.md'), '- Retire EDD\n');
  assert.equal(runHook(f.repo, 'Stop', transcript), '');
});

test('the reminder names a run log past 16 KB and stays quiet below it', () => {
  const f = fixture();
  rmSync(f.program, { recursive: true });
  f.g('switch', '-q', '-c', 'feature');
  const run = join(f.repo, '.oner', '002-feature');
  mkdirSync(run);
  const transcript = join(f.root, 'transcript.jsonl');
  writeFileSync(transcript, '<command-name>/oneshot</command-name>\n');
  const head = '# feature\n\nLane. feature\nBranch. feature\nStatus. running\n\n## Checks\n';

  writeFileSync(join(run, 'oneshot.md'), head + 'ok\n');
  assert.doesNotMatch(runHook(f.repo, 'UserPromptSubmit', transcript), /KB/);

  writeFileSync(join(run, 'oneshot.md'), head + 'x'.repeat(20 * 1024) + '\n');
  assert.match(runHook(f.repo, 'UserPromptSubmit', transcript), /run log is 20 KB, past 16 KB/);
});

test('a new or compacted session hears the open asks in .oner/requests.md, and only then', () => {
  const f = fixture();
  rmSync(f.program, { recursive: true });
  const transcript = join(f.root, 'transcript.jsonl');
  writeFileSync(transcript, '');
  // The first session on a computer also hears the one-time offer of a team repository.
  assert.match(runHook(f.repo, 'SessionStart', transcript), /^Oner keeps runs on this computer[^\n]*Do not repeat it\.\n$/);
  assert.equal(runHook(f.repo, 'SessionStart', transcript), '');
  writeFileSync(join(f.repo, '.oner', 'requests.md'), '- Compare the two tooltip offsets\n');
  assert.match(runHook(f.repo, 'SessionStart', transcript), /Asks still open[^\n]*\n- Compare the two tooltip offsets/);
  assert.doesNotMatch(runHook(f.repo, 'UserPromptSubmit', transcript, { prompt: 'go on' }), /Asks still open/);
  writeFileSync(join(f.repo, '.oner', 'requests.md'), '');
  assert.equal(runHook(f.repo, 'SessionStart', transcript), '');
});

test('a prompt in a session that has not routed yet carries the routing reminder, and later ones do not', () => {
  const f = fixture();
  rmSync(f.program, { recursive: true });
  const transcript = join(f.root, 'transcript.jsonl');
  writeFileSync(transcript, '');
  assert.match(runHook(f.repo, 'UserPromptSubmit', transcript, { prompt: 'fix the receipt' }),
    /^Before reading code for this message: [^\n]*\/references\/dispatcher\.md first; elsewhere load the oneshot skill\./);
  const reminder = runHook(f.repo, 'UserPromptSubmit', transcript, { prompt: 'fix the receipt' });
  writeFileSync(transcript, JSON.stringify({ content: reminder }) + '\n');
  assert.equal(runHook(f.repo, 'UserPromptSubmit', transcript, { prompt: 'and the coupon' }), reminder,
    'the reminder naming the reference is not a read of it');
  writeFileSync(transcript, 'Base directory for this skill: /home/u/.claude/skills/oneshot"\n');
  assert.equal(runHook(f.repo, 'UserPromptSubmit', transcript, { prompt: 'and the coupon' }), '');
  const dispatching = /^This session dispatches\. Before the turn ends, give every ask in this message a board row, a line in its task's inbox, or an answer/;
  writeFileSync(transcript, '{"input":{"file_path":"/home/u/.claude/skills/oneshot/references/dispatcher.md"}}\n');
  assert.equal(runHook(f.repo, 'UserPromptSubmit', transcript, { prompt: 'and the coupon' }), '');
  writeFileSync(transcript, '{"command":"/bin/zsh -lc \'cat /home/u/.codex/skills/oneshot/references/dispatcher.md\'"}\n');
  assert.match(runHook(f.repo, 'UserPromptSubmit', transcript, { prompt: 'and the coupon' }, 'codex'), dispatching);
});

test('a new session hears how many Guard lines wait in the git directory, and only then', () => {
  const f = fixture();
  rmSync(f.program, { recursive: true });
  const transcript = join(f.root, 'transcript.jsonl');
  writeFileSync(transcript, '');
  assert.equal(runHook(f.repo, 'SessionStart', transcript), '');
  const ledger = join(f.repo, '.git', 'oner', 'guards.md');
  mkdirSync(dirname(ledger), { recursive: true });
  writeFileSync(ledger, '- 2026-11-24 Check the price after a tab returns\n\n- 2026-11-24 Compare live third-party requests\n');
  const worktree = f.build('guards').dir;
  assert.ok(runHook(worktree, 'SessionStart', transcript).startsWith(`2 Guard lines from earlier reports wait in ${realpathSync(ledger)}.`));
  assert.equal(runHook(worktree, 'SessionStart', transcript, { source: 'compact' }), '');
  assert.doesNotMatch(runHook(f.repo, 'UserPromptSubmit', transcript, { prompt: 'go on' }), /Guard lines/);
  writeFileSync(ledger, '\n');
  assert.equal(runHook(f.repo, 'SessionStart', transcript), '');
});

test('a session in any checkout hears the board\'s open tasks and what waits on the owner, at its start only', () => {
  const f = fixture();
  rmSync(f.program, { recursive: true });
  const transcript = join(f.root, 'transcript.jsonl');
  writeFileSync(transcript, '');
  const board = join(f.repo, '.oner', 'board.md');
  writeFileSync(board, [
    '# Board', '',
    '| Id | State | Request | Worker | Slot | Branch | PR | Question |',
    '| --- | --- | --- | --- | --- | --- | --- | --- |',
    '| 4 | done | fix the footer | w1 | a1 | fix-footer | | |',
    '| 7 | working | the tax rounds down \\| on invoices | w2 | a2 | fix-tax | | |',
    '| 9 | waits on you | charge the late fee | w3 | a3 | late-fee | | Which plan? |', '',
  ].join('\n'));
  const worktree = f.build('board').dir;
  const lines = runHook(worktree, 'SessionStart', transcript, { source: 'compact' }).split('\n');
  assert.equal(lines[0], `The dispatcher board ${board} has open tasks: 7 working, 9 waits on you. Waiting on the owner: 9.`);
  assert.match(lines[1], /references\/dispatcher\.md before answering\.$/);
  assert.doesNotMatch(runHook(f.repo, 'UserPromptSubmit', transcript, { prompt: 'go on' }), /dispatcher board/);
  writeFileSync(board, '| 7 | done | the tax | w2 | a2 | fix-tax | | |\n');
  assert.equal(runHook(f.repo, 'SessionStart', transcript), '');
});

test('a run marked done with open lines, or with an open request, is not let go', () => {
  const f = fixture();
  rmSync(f.program, { recursive: true });
  f.g('switch', '-q', '-c', 'feature');
  const run = join(f.repo, '.oner', '002-feature');
  mkdirSync(run);
  const transcript = join(f.root, 'transcript.jsonl');
  writeFileSync(transcript, '<command-name>/oneshot</command-name>\n');
  const write = (status, lane, request) => writeFileSync(join(run, 'oneshot.md'),
    `# feature\n\nLane. feature\nBranch. feature\nStatus. ${status}\n\n## Requests\n- [${request}] Slides are 310px\n\n## Lane\n- [x] Build\n- [${lane}] Tail\n`);

  write('done', ' ', 'x');
  const skipped = runHook(f.repo, 'Stop', transcript);
  assert.match(skipped, /says `Status\. done`, but these lines are still open:\\n- \[ \] Tail/);
  assert.ok(JSON.parse(skipped).hookSpecificOutput.additionalContext.includes(
    `\`${join(dirname(hook), 'run.mjs')} done "<title>" --skip "<reason>" --log ${join(run, 'oneshot.md')}\``));
  assert.equal(runHook(f.repo, 'Stop', transcript), '', 'a turn that changed nothing is let go');
  assert.equal(runHook(f.repo, 'UserPromptSubmit', transcript), '', 'a finished run is not announced as open');

  write('running', 'x', ' ');
  assert.match(runHook(f.repo, 'Stop', transcript), /steps still open:\\n- \[ \] Slides are 310px/);

  write('done', 'x', 'x');
  assert.equal(runHook(f.repo, 'Stop', transcript), '');
});

test('the hook keeps the coordinator going until the series is done, once per state, and never through a wait', () => {
  const f = fixture();
  const b = f.build('schema');
  const out = f.series(['next']).stdout;
  const transcript = join(f.root, 'coordinator.jsonl');
  writeFileSync(transcript, `<command-name>/oneshot</command-name>\n${JSON.stringify({ output: out })}\n`);
  const bystander = join(f.root, 'bystander.jsonl');
  writeFileSync(bystander, '<command-name>/oneshot</command-name>\n');

  const first = runHook(b.dir, 'Stop', transcript);
  assert.match(first, /oneshot series in .*001-billing is open, 0 of 2 stages done/);
  assert.match(first, /take every action it prints, in order/);
  assert.match(first, /An ask action already recorded the wait/);
  assert.equal(runHook(b.dir, 'Stop', transcript), '', 'a turn that changed nothing is let go');
  assert.equal(runHook(b.dir, 'Stop', bystander), '');
  assert.match(runHook(b.dir, 'SessionStart', bystander), /read ## Now in .*oneshot\.md, then run/);
  assert.equal(runHook(b.dir, 'UserPromptSubmit', bystander, { prompt: 'hello' }), '');
  assert.equal(runHook(b.dir, 'Stop', transcript), '', 'another session\'s prompt does not re-arm the coordinator');
  const reporter = join(f.root, 'reporter.jsonl');
  writeFileSync(reporter, `<command-name>/oneshot</command-name>\n${JSON.stringify({ output: f.series(['report']).stdout })}\n`);
  assert.equal(runHook(b.dir, 'Stop', reporter), '', 'a session that only read the report is not the coordinator');

  // A stage run waiting on the user holds the series with it.
  writeFileSync(join(b.dir, '.oner', '001-stage', 'oneshot.md'), `# s\n\nLane. feature\nBranch. ${b.branch}\nStatus. waiting\n\n## Lane\n- [ ] Ship\n`);
  runHook(b.dir, 'UserPromptSubmit', transcript, { prompt: 'continue' });
  assert.equal(runHook(b.dir, 'Stop', transcript), '');

  runHook(b.dir, 'UserPromptSubmit', transcript, { prompt: 'continue' });
  execFileSync(git, ['-C', f.repo, 'worktree', 'remove', '--force', b.dir]);
  assert.match(runHook(f.repo, 'Stop', transcript), /0 of 2 stages done/);

  f.series(['wait', 'auth', 'gh pr view 1 needs a fresh login']);
  runHook(f.repo, 'UserPromptSubmit', transcript, { prompt: 'continue' });
  assert.equal(runHook(f.repo, 'Stop', transcript), '');

  const p = f.record();
  p.status = 'done';
  f.writeRecord(p);
  assert.equal(runHook(f.repo, 'SessionStart', transcript), '');
});

test('the hook keeps a lead coordinator going, and a new session continues a lead series through lead', () => {
  const f = fixture();
  const b = f.build('schema');
  const out = f.series(['next']).stdout;
  const transcript = join(f.root, 'lead.jsonl');
  writeFileSync(transcript, `${JSON.stringify({ text: 'Base directory for this skill: /home/u/.claude/skills/lead' })}\n${JSON.stringify({ output: out })}\n`);
  assert.match(runHook(b.dir, 'Stop', transcript), /oneshot series in .*001-billing is open/);
  const planner = join(f.root, 'planner.jsonl');
  writeFileSync(planner, `${JSON.stringify({ text: 'Base directory for this skill: /home/u/.claude/skills/lead' })}\n`);
  writeFileSync(join(b.dir, '.oner', '001-stage', 'oneshot.md'), `# s\n\nLane. feature\nBranch. ${b.branch}\nStatus. running\n\n## Lane\n- [ ] Ship\n`);
  assert.equal(runHook(b.dir, 'Stop', planner), '', 'a lead session that drives no series is not sent to a stage run');
  const bystander = join(f.root, 'bystander.jsonl');
  writeFileSync(bystander, '');
  assert.match(runHook(f.repo, 'SessionStart', bystander), /load the oneshot SKILL\.md/);
  writeFileSync(join(f.program, 'tracker.json'), '{"tracker":"linear","stages":{}}');
  assert.match(runHook(f.repo, 'SessionStart', bystander), /load the lead SKILL\.md/);
});

test('cancelling a waiting program stops next and both coordinator reminders', () => {
  const f = fixture({ reservations: true });
  const stageWait = f.series(['wait', 'input', 'pick a release time', '--stage', 'schema']);
  assert.equal(stageWait.status, 0, stageWait.stderr);
  const waiting = f.series(['next']);
  assert.match(waiting.stdout, /^status waiting,/m);
  const transcript = join(f.root, 'lead.jsonl');
  writeFileSync(transcript, `<command-name>/lead</command-name>\n${waiting.stdout}`);
  assert.match(runHook(f.repo, 'SessionStart', transcript), /series is open/);
  assert.match(f.series(['cancel', '--program']).stderr, /--program requires a directory/);
  assert.match(f.series(['cancel', '--stage', 'schema']).stderr, /Usage: series.mjs cancel/);
  assert.equal(f.record().status, 'waiting');

  const cancelled = f.series(['cancel']);
  assert.equal(cancelled.status, 0, cancelled.stderr);
  assert.equal(f.record().status, 'stopped');
  assert.equal(f.record().waiting, undefined);
  assert.deepEqual(f.series(['next', '--wait', '60']).actions.map(({ kind }) => kind), ['stopped']);
  assert.match(f.series(['resume', '--stage', 'schema']).stderr, /program is stopped/);
  assert.doesNotMatch(f.series(['report']).stdout, /waits for/);
  assert.equal(runHook(f.repo, 'SessionStart', transcript), '');
  assert.equal(runHook(f.repo, 'Stop', transcript), '');
  const stopped = f.record();
  assert.equal(f.series(['cancel']).status, 0);
  assert.deepEqual(f.record(), stopped);
});

test('cancel blocks an unstarted launch and keeps a started attempt for host reconciliation', () => {
  const f = fixture({ reservations: true });
  const runner = /attempt ([a-f0-9-]+)\)$/.exec(f.series(['reserve', '--program', f.program]).stdout.trim())?.[1];
  assert.ok(runner);
  assert.equal(f.series(['launch', '--attempt', runner]).status, 0);
  const [start] = f.series(['next', '--attempt', runner]).actions;
  assert.equal(start.kind, 'start');
  const stage = /attempt ([a-f0-9-]+)\)$/.exec(start.detail)[1];

  const cancelled = f.series(['cancel', '--program', f.program]);
  assert.equal(cancelled.status, 0, cancelled.stderr);
  assert.match(cancelled.stdout, new RegExp(`series runner.*${runner}`));
  assert.equal(f.series(['launch', '--attempt', stage]).status, 2);
  assert.equal(f.series(['reserve', '--program', f.program]).status, 2);
  assert.equal(f.series(['bind', '--attempt', runner, '--worker', 'runner-a']).status, 0);
  assert.deepEqual(f.series(['next']).actions.map(({ kind }) => kind), ['stopped']);
  assert.equal(f.series(['ended', '--attempt', runner]).status, 0);
  assert.deepEqual(JSON.parse(readFileSync(f.registry, 'utf8')), []);
});

test('a series runner reserves one attempt per program without using a worker slot', () => {
  const f = fixture({ reservations: true });
  const reserve = () => f.series(['reserve', '--program', f.program]);
  const first = reserve();
  assert.equal(first.status, 0, first.stderr);
  assert.equal(reserve().stdout, first.stdout);
  const attempt = /attempt ([a-f0-9-]+)\)$/.exec(first.stdout.trim())[1];
  assert.equal(f.series(['launch', '--attempt', attempt]).status, 0);
  assert.equal(f.series(['launch', '--attempt', attempt]).status, 2);
  assert.equal(f.series(['bind', '--attempt', attempt, '--worker', 'runner-a']).status, 0);
  writeFileSync(f.registry, JSON.stringify([{ ...JSON.parse(readFileSync(f.registry, 'utf8'))[0], expires: 0 }]));
  const duplicate = reserve();
  assert.equal(duplicate.status, 75, duplicate.stdout);
  assert.match(duplicate.stdout, /runner-a.*ask the owner to confirm/i);
  const bystander = f.series(['next', '--attempt', 'another-runner']);
  const [attached] = bystander.actions;
  assert.equal(attached.kind, 'attach');
  assert.match(attached.detail, /series runner: runner-a/);
  const transcript = join(f.root, 'bystander.jsonl');
  writeFileSync(transcript, `<command-name>/lead</command-name>\n${bystander.stdout}`);
  assert.equal(runHook(f.repo, 'Stop', transcript), '');
  assert.deepEqual(kinds(f.series(['next', '--attempt', attempt]), 'schema'), ['start']);
  assert.equal(f.series(['ended', '--attempt', attempt]).status, 0);
  assert.match(f.series(['next', '--attempt', attempt]).stderr, /runner has no active launch/);
  assert.notEqual(reserve().stdout, first.stdout);
});

test('the hook names every open series in the repository, not only the first', () => {
  const f = fixture();
  const other = join(f.repo, '.oner', '002-search');
  mkdirSync(other);
  writeFileSync(join(other, 'program.json'), readFileSync(join(f.program, 'program.json')));
  const bystander = join(f.root, 'bystander.jsonl');
  writeFileSync(bystander, '<command-name>/oneshot</command-name>\n');
  const start = runHook(f.repo, 'SessionStart', bystander);
  assert.match(start, /001-billing holds the approved spec/);
  assert.match(start, /002-search holds the approved spec/);

  // The session coordinating the second series is kept going on it.
  const out = f.series(['next', '--program', other]).stdout;
  const transcript = join(f.root, 'coordinator.jsonl');
  writeFileSync(transcript, `<command-name>/oneshot</command-name>\n${JSON.stringify({ output: out })}\n`);
  const stop = runHook(f.repo, 'Stop', transcript);
  assert.match(stop, /oneshot series in [^ ]*002-search is open/);
  assert.doesNotMatch(stop, /001-billing/);
});

// Every file under `dir` but .git, with its contents, to show a run changed nothing.
function tree(dir) {
  return readdirSync(dir, { recursive: true }).filter((name) => !name.startsWith('.git/')).sort()
    .map((name) => { try { return [name, readFileSync(join(dir, name), 'utf8')]; } catch { return [name]; } });
}

// The repository as a run from before the move left it: the program under the
// old folder, its accept check called by an absolute path there, and the old ignore line.
function beforeTheMove(f) {
  const old = join(f.repo, OLD, '001-billing');
  mkdirSync(join(f.repo, OLD));
  renameSync(f.program, old);
  mkdirSync(join(old, 'release'));
  writeFileSync(join(old, 'release', 'accept.sh'), `#!/bin/sh\ntest -d '${old}'\n`, { mode: 0o755 });
  const p = JSON.parse(readFileSync(join(old, 'program.json'), 'utf8'));
  p.release.accept = [join(old, 'release', 'accept.sh')];
  writeFileSync(join(old, 'program.json'), JSON.stringify(p, null, 2));
  writeFileSync(join(f.repo, '.gitignore'), `node_modules/\n${OLD}/\n`);
  f.g('commit', '-qam', 'Ignore the old state folder');
  return old;
}

test('series.mjs moves the old state folder into .oner/ with its paths, and takes a --program path from before the move', () => {
  const f = fixture();
  const old = beforeTheMove(f);
  const r = f.series(['next', '--program', old]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, new RegExp(`^series program: ${f.program}/program\\.json`));
  assert.deepEqual(kinds(r, 'schema'), ['start']);
  assert.equal(existsSync(join(f.repo, OLD)), false);
  assert.deepEqual(f.record().release.accept, [join(f.program, 'release', 'accept.sh')]);
  assert.equal(readFileSync(join(f.program, 'release', 'accept.sh'), 'utf8'), `#!/bin/sh\ntest -d '${f.program}'\n`);
  assert.equal(spawnSync(join(f.program, 'release', 'accept.sh')).status, 0, 'the rewritten check still runs');
  assert.equal(f.g('status', '--porcelain', '--', '.gitignore'), '', 'the tracked .gitignore stays as it was');
  assert.equal(spawnSync(git, ['-C', f.repo, 'check-ignore', '-q', `${NEW}/`]).status, 0);
  const exclude = join(f.repo, '.git', 'info', 'exclude');
  assert.match(readFileSync(exclude, 'utf8'), new RegExp(`^${NEW.replace('.', '\\.')}/$`, 'm'));

  const after = [tree(f.repo), readFileSync(exclude, 'utf8')];
  assert.deepEqual(migrate([f.repo]), []);
  assert.deepEqual([tree(f.repo), readFileSync(exclude, 'utf8')], after, 'a second run changes nothing');
  mkdirSync(join(f.repo, OLD, 'api'), { recursive: true });
  writeFileSync(join(f.repo, OLD, 'api', 'users.yaml'), 'openapi: 3.1.0\n');
  assert.deepEqual(migrate([f.repo]), []);
  assert.equal(readFileSync(join(f.repo, OLD, 'api', 'users.yaml'), 'utf8'), 'openapi: 3.1.0\n', 'a folder made under the still ignored old name later is not state');
  assert.equal(f.series(['next', '--program', old]).status, 0);
});

test('a migration cut off halfway, or blocked by a name .oner/ holds, is finished by a later run', () => {
  const f = fixture();
  const old = beforeTheMove(f);
  // The first run had listed the new folder and moved one entry when it stopped.
  writeFileSync(join(f.repo, '.gitignore'), `node_modules/\n${OLD}/\n${NEW}/\n`);
  writeFileSync(join(old, 'notes.md.4242.migrate.tmp'), 'a rewrite cut off\n');
  mkdirSync(join(f.repo, NEW, '002-search'));
  writeFileSync(join(f.repo, NEW, '002-search', 'oneshot.md'),
    `Series. ${old} stage api\nAsks. ${join(f.repo, OLD, 'requests.md')}, kept\nNotes. ${old}.md\n`);
  writeFileSync(join(f.repo, NEW, 'requests.md'), '- the new list\n');
  writeFileSync(join(f.repo, OLD, 'requests.md'), '- the old list\n');
  symlinkSync('/nowhere', join(old, 'link'));
  const locked = join(old, 'locked.md');
  writeFileSync(locked, `Series. ${old}\n`, { mode: 0o000 });
  const privileged = process.getuid?.() === 0;
  const warned = [];
  assert.deepEqual(migrate([f.repo], { warn: (line) => warned.push(line) }), [join(f.repo, OLD, 'requests.md')]);
  assert.deepEqual(readdirSync(join(f.repo, OLD)), ['requests.md']);
  assert.equal(readFileSync(join(f.repo, OLD, 'requests.md'), 'utf8'), '- the old list\n');
  assert.equal(readFileSync(join(f.repo, NEW, 'requests.md'), 'utf8'), '- the new list\n');
  assert.match(warned.join('\n'), /requests\.md in place: .*already exists/);
  assert.equal(warned.length, privileged ? 1 : 2);
  if (!privileged) assert.match(warned.join('\n'), /Could not rewrite .*locked\.md: EACCES/);
  assert.equal(readFileSync(join(f.repo, NEW, '002-search', 'oneshot.md'), 'utf8'),
    `Series. ${f.program} stage api\nAsks. ${join(f.repo, OLD, 'requests.md')}, kept\nNotes. ${old}.md\n`,
    'a path names .oner/ only where its entry went');
  assert.equal(readFileSync(join(f.program, 'notes.md.4242.migrate.tmp'), 'utf8'), 'a rewrite cut off\n');
  assert.equal(readFileSync(join(f.repo, '.gitignore'), 'utf8'), `node_modules/\n${OLD}/\n${NEW}/\n`, 'the old folder stays ignored while it holds files');
  assert.equal(f.record().release.accept[0], join(f.program, 'release', 'accept.sh'));

  // Once the user merges the two lists and the file is readable again, the next run finishes.
  rmSync(join(f.repo, NEW, 'requests.md'));
  chmodSync(join(f.program, 'locked.md'), 0o644);
  assert.deepEqual(migrate([f.repo], { warn: (line) => assert.fail(line) }), []);
  assert.equal(existsSync(join(f.repo, OLD)), false);
  assert.match(readFileSync(join(f.repo, NEW, '002-search', 'oneshot.md'), 'utf8'), new RegExp(`Asks\\. ${join(f.repo, NEW, 'requests.md')}, kept`));
  assert.equal(readFileSync(join(f.program, 'locked.md'), 'utf8'), `Series. ${f.program}\n`);
  assert.equal(readFileSync(join(f.repo, '.gitignore'), 'utf8'), `node_modules/\n${OLD}/\n${NEW}/\n`, 'the migration never removes a .gitignore line');
});

test('a checkout migrated after the primary one still has its paths to the primary rewritten', () => {
  const f = fixture();
  const old = beforeTheMove(f);
  const other = join(f.root, 'other');
  mkdirSync(join(other, OLD, '001-stage'), { recursive: true });
  execFileSync(git, ['-C', other, 'init', '-q']);
  writeFileSync(join(other, '.gitignore'), `${OLD}/\n`);
  writeFileSync(join(other, OLD, '001-stage', 'oneshot.md'), `Series. ${old} stage api\n`);
  migrate([f.repo]);
  migrate([other, f.repo]);
  assert.equal(readFileSync(join(other, NEW, '001-stage', 'oneshot.md'), 'utf8'), `Series. ${f.program} stage api\n`);

  // In one call, with the stage's checkout first, as the hook and series.mjs pass them.
  rmSync(join(other, NEW), { recursive: true });
  mkdirSync(join(other, OLD, '001-stage'), { recursive: true });
  writeFileSync(join(other, OLD, '001-stage', 'oneshot.md'), `Series. ${old} stage api\n`);
  mkdirSync(join(f.repo, OLD));
  renameSync(f.program, old);
  migrate([other, f.repo]);
  assert.equal(readFileSync(join(other, NEW, '001-stage', 'oneshot.md'), 'utf8'), `Series. ${f.program} stage api\n`);
});

test('a stage log from before the move is archived, and the stage branch stays clean', () => {
  const f = fixture();
  const b = f.build('schema');
  mkdirSync(join(b.dir, OLD));
  renameSync(join(b.dir, NEW, '001-stage'), join(b.dir, OLD, '001-stage'));
  rmSync(join(b.dir, NEW), { recursive: true });
  f.openPr(b.branch, b.head);
  f.series(['next']);
  assert.deepEqual(f.stage('schema').logs, ['stages/schema/001-stage']);
  assert.equal(existsSync(join(f.program, 'stages', 'schema', '001-stage', 'oneshot.md')), true);
  assert.equal(execFileSync(git, ['-C', b.dir, 'status', '--porcelain'], { encoding: 'utf8' }), '');
});

test('a .specs/ folder that git tracks anything in, or ignores with neither folder, is not state, and stays', () => {
  const f = fixture();
  writeFileSync(join(f.repo, '.gitignore'), 'node_modules/\n');
  mkdirSync(join(f.repo, OLD, 'api'), { recursive: true });
  writeFileSync(join(f.repo, OLD, 'api', 'users.yaml'), 'openapi: 3.1.0\n');
  const unignored = tree(f.repo);
  assert.deepEqual(migrate([f.repo]), []);
  assert.deepEqual(tree(f.repo), unignored, 'an unignored folder is left alone');
  f.g('add', OLD);
  f.g('commit', '-qm', 'Track API specs');
  writeFileSync(join(f.repo, '.gitignore'), `${NEW}/\n${OLD}/\n`);
  const before = tree(f.repo);
  assert.deepEqual(migrate([f.repo]), []);
  assert.deepEqual(tree(f.repo), before);
});

test('a new session moves the old state folder, and the ignore line where info/exclude holds it', () => {
  const f = fixture();
  rmSync(join(f.repo, NEW), { recursive: true });
  mkdirSync(join(f.repo, OLD));
  writeFileSync(join(f.repo, OLD, 'requests.md'), '- Compare the two tooltip offsets\n');
  writeFileSync(join(f.repo, '.gitignore'), 'node_modules/\n');
  writeFileSync(join(f.repo, '.git', 'info', 'exclude'), `${OLD}/\n`);
  const transcript = join(f.root, 'transcript.jsonl');
  writeFileSync(transcript, '');
  assert.match(runHook(f.repo, 'SessionStart', transcript), /Asks still open[^\n]*\n- Compare the two tooltip offsets/);
  assert.equal(existsSync(join(f.repo, OLD)), false);
  assert.equal(readFileSync(join(f.repo, '.git', 'info', 'exclude'), 'utf8'), `${OLD}/\n${NEW}/\n`);
  assert.equal(readFileSync(join(f.repo, '.gitignore'), 'utf8'), 'node_modules/\n');
});

test('the session that coordinated a series before the move is still kept going on it', () => {
  const f = fixture();
  const transcript = join(f.root, 'coordinator.jsonl');
  const before = f.program.replace(`/${NEW}/`, `/${OLD}/`);
  writeFileSync(transcript, `<command-name>/oneshot</command-name>\n${JSON.stringify({ output: `series program: ${before}/program.json` })}\n`);
  assert.match(runHook(f.repo, 'Stop', transcript), /oneshot series in [^ ]*001-billing is open/);
});

test('every spelling of an old path on one line is rewritten, and only to an entry that went', () => {
  const f = fixture();
  beforeTheMove(f);
  mkdirSync(join(f.repo, OLD, '001-billing+old'));
  mkdirSync(join(f.repo, NEW, '001-billing+old'));
  const home = process.env.HOME;
  process.env.HOME = f.root;
  try {
    writeFileSync(join(f.repo, OLD, '001-billing', 'notes.md'),
      `test -d ~/repo/${OLD}/001-billing && $HOME/repo/${OLD}/001-billing/release/accept.sh\nSee ~/repo/${OLD}/001-billing+old/plan.md.\n`);
    migrate([f.repo], { warn: () => {} });
  } finally {
    process.env.HOME = home;
  }
  assert.equal(readFileSync(join(f.program, 'notes.md'), 'utf8'),
    `test -d ~/repo/${NEW}/001-billing && $HOME/repo/${NEW}/001-billing/release/accept.sh\nSee ~/repo/${OLD}/001-billing+old/plan.md.\n`);
});

test('without release authorization only one independent stage receives a start', () => {
  const f = fixture({ authorization: null, reservations: true });
  const p = f.record();
  p.parallel = 2;
  p.stages[1].after = [];
  f.writeRecord(p);
  assert.deepEqual(f.series(['next']).actions.map(({ kind, stage }) => [kind, stage]), [['start', 'schema'], ['hold', 'api']]);
  assert.deepEqual(f.series(['next']).actions.map(({ kind, stage }) => [kind, stage]), [['attach', 'schema'], ['hold', 'api']]);
});

test('a reservation survives a second next, binds once, and can be reclaimed', () => {
  const f = fixture({ reservations: true });
  const [start] = f.series(['next']).actions;
  assert.equal(start.kind, 'start');
  const attempt = /attempt ([a-f0-9-]+)\)$/.exec(start.detail)?.[1];
  assert.ok(attempt);
  assert.match(f.series(['next']).actions[0].detail, new RegExp(attempt));
  assert.equal(f.series(['bind', '--attempt', attempt, '--worker', 'worker-a']).status, 0);
  assert.equal(f.series(['bind', '--attempt', attempt, '--worker', 'worker-b']).status, 2);
  assert.match(f.series(['next']).actions[0].detail, /^worker-a /);
  assert.equal(f.series(['ended', '--attempt', attempt]).status, 0);

  const [retry] = f.series(['next']).actions;
  assert.equal(retry.kind, 'start');
  assert.ok(!retry.detail.includes(attempt));
  const { registry } = f;
  const [slot] = JSON.parse(readFileSync(registry, 'utf8'));
  writeFileSync(registry, JSON.stringify([{ ...slot, expires: 0 }]));
  const [fresh] = f.series(['next']).actions;
  assert.equal(fresh.kind, 'start');
  assert.ok(!fresh.detail.includes(slot.attempt));
});

test('auto waits for normal memory pressure and keeps the reservation across sessions', () => {
  const f = fixture({ reservations: true });
  for (const pressure of ['warning', 'critical']) {
    f.env.DEVSERVERS_PRESSURE = pressure;
    const r = f.series(['next']);
    assert.deepEqual(kinds(r, 'schema'), ['wait-slot']);
    assert.match(r.actions[0].detail, new RegExp(pressure));
  }
  f.env.DEVSERVERS_PRESSURE = 'normal';
  assert.deepEqual(kinds(f.series(['next']), 'schema'), ['start']);
  f.env.DEVSERVERS_PRESSURE = 'warning';
  assert.deepEqual(kinds(f.series(['next']), 'schema'), ['attach']);
});

test('a leftover dispatcher task reservation does not block a stage from starting', () => {
  const f = fixture({ reservations: true });
  mkdirSync(dirname(f.registry), { recursive: true });
  writeFileSync(f.registry, JSON.stringify([{ task: 'desk-1', attempt: 'old-attempt', expires: Date.now() + 60_000 }]));

  const r = f.series(['next']);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(kinds(r, 'schema'), ['start']);
  assert.deepEqual(JSON.parse(readFileSync(f.registry, 'utf8')).map((slot) => slot.stage), ['schema']);
});

test('a launch without a recorded worker survives reservation expiry and rejects a second launch', () => {
  const f = fixture({ reservations: true });
  const [start] = f.series(['next']).actions;
  const attempt = /attempt ([a-f0-9-]+)\)$/.exec(start.detail)[1];
  assert.equal(f.series(['launch', '--attempt', attempt]).status, 0);
  const [slot] = JSON.parse(readFileSync(f.registry, 'utf8'));
  writeFileSync(f.registry, JSON.stringify([{ ...slot, expires: 0 }]));

  const [attachment] = f.series(['next']).actions;
  assert.equal(attachment.kind, 'attach');
  assert.match(attachment.detail, /ask the owner to confirm/i);
  assert.match(attachment.detail, new RegExp(attempt));
  assert.equal(f.series(['launch', '--attempt', attempt]).status, 2);
  assert.equal(f.series(['bind', '--attempt', attempt, '--worker', 'worker-a']).status, 0);
  assert.equal(f.series(['next']).actions[0].detail, `worker-a (attempt ${attempt})`);
});

function mockMemory(f, { psi, meminfo, recoverAfterReap = false } = {}) {
  const mock = join(f.root, 'memory.cjs');
  writeFileSync(mock, `
    const fs = require('node:fs');
    const child = require('node:child_process');
    const read = fs.readFileSync;
    const spawn = child.spawnSync;
    const recovered = () => ${recoverAfterReap} && fs.existsSync(${JSON.stringify(join(f.root, 'reaped'))});
    fs.readFileSync = (file, ...args) => {
      if (file === '/proc/pressure/memory') {
        if (recovered()) return 'some avg10=0 avg60=0';
        if (${Boolean(psi)}) return ${JSON.stringify(psi)};
        throw new Error('PSI unavailable');
      }
      if (file === '/proc/meminfo') return ${JSON.stringify(meminfo ?? '')};
      return read(file, ...args);
    };
    child.spawnSync = (command, args, ...rest) => {
      if (command === 'sysctl') return recovered() ? { stdout: '1', status: 0 }
        : { stdout: ${JSON.stringify(psi ? '2' : '')}, status: ${psi ? 0 : 1} };
      return spawn(command, args, ...rest);
    };
    require('node:module').syncBuiltinESMExports();
  `);
  if (!f.env.NODE_OPTIONS.includes(mock)) f.env.NODE_OPTIONS += ` --require=${mock}`;
  delete f.env.DEVSERVERS_PRESSURE;
}

test('auto admits four workers when no memory signal is available', () => {
  const first = fixture({ reservations: true });
  const programs = [first, ...Array.from({ length: 4 }, () =>
    fixture({ reservations: true, cache: first.env.XDG_CACHE_HOME }))];
  for (const f of programs) mockMemory(f);
  for (const f of programs.slice(0, 4)) {
    const [launch] = f.series(['next']).actions;
    assert.equal(launch.kind, 'start');
    const attempt = /attempt ([a-f0-9-]+)\)$/.exec(launch.detail)[1];
    assert.equal(f.series(['bind', '--attempt', attempt, '--worker', 'worker']).status, 0);
  }
  assert.deepEqual(kinds(programs[4].series(['next']), 'schema'), ['wait-slot']);
});

test('a slot can be granted after reaping relieves memory pressure', () => {
  const f = fixture({ reservations: true });
  mockMemory(f, { psi: 'some avg10=12 avg60=0', recoverAfterReap: true });
  writeFileSync(join(f.root, 'bin', 'lsof'), `#!/bin/sh\n[ "$1" = '-v' ] && exit 0\ntouch "${join(f.root, 'reaped')}"\n`, { mode: 0o755 });
  assert.deepEqual(kinds(f.series(['next']), 'schema'), ['start']);
});

test('Linux pressure detects a short PSI spike and falls back to MemAvailable', () => {
  const f = fixture();
  for (const [input, expected] of [
    [{ psi: 'some avg10=12 avg60=0' }, 'warning'],
    [{ psi: 'full avg10=6 avg60=0' }, 'critical'],
    [{ meminfo: 'MemTotal: 1000 kB\nMemAvailable: 100 kB' }, 'warning'],
  ]) {
    mockMemory(f, input);
    const module = join(dirname(seriesScript), 'pressure.mjs');
    const result = spawnSync(process.execPath, ['--input-type=module', '-e',
      `import { pressure } from ${JSON.stringify(module)}; Object.defineProperty(process, 'platform', { value: 'linux' }); console.log(pressure());`],
    { env: f.env, encoding: 'utf8' });
    assert.equal(result.stdout.trim(), expected, result.stderr);
  }
});

test('a stage waiting on GitHub review resumes when approval appears', () => {
  const f = fixture({ autoReview: false });
  const b = f.build('schema');
  f.openPr(b.branch, b.head);
  f.gh((s) => { s.prs[b.branch].reviewDecision = 'REVIEW_REQUIRED'; });
  assert.deepEqual(kinds(f.series(['next']), 'schema'), ['ask']);
  assert.equal(f.record().status, 'waiting');
  f.gh((s) => { s.prs[b.branch].reviewDecision = 'APPROVED'; });
  assert.deepEqual(kinds(f.series(['next']), 'schema'), ['review']);
  assert.equal(f.record().status, 'running');
  assert.equal(f.stage('schema').waiting, undefined);
});

test('clean base merges preserve review and a new green change needs review', () => {
  const f = fixture({ autoReview: false });
  const b = f.build('schema');
  f.openPr(b.branch, b.head);
  assert.deepEqual(kinds(f.series(['next']), 'schema'), ['review']);
  assert.equal(f.series(['reviewed', '--stage', 'schema', '--head', b.head]).status, 0);
  assert.deepEqual(kinds(f.series(['next']), 'schema'), ['merge']);

  f.g('commit', '--allow-empty', '-qm', 'Update main');
  f.g('push', '-q', 'origin', 'main');
  const inStage = (...args) => execFileSync(git, ['-C', b.dir, ...args], { encoding: 'utf8' }).trim();
  inStage('merge', '-q', '--no-edit', 'origin/main');
  const updated = inStage('rev-parse', 'HEAD');
  f.gh((s) => { s.prs[b.branch].headRefOid = updated; });
  assert.match(f.series(['next']).actions[0].detail, new RegExp(`--match-head-commit ${updated}$`));

  inStage('commit', '--allow-empty', '-qm', 'New unreviewed change');
  const changed = inStage('rev-parse', 'HEAD');
  f.gh((s) => { s.prs[b.branch].headRefOid = changed; });
  assert.deepEqual(kinds(f.series(['next']), 'schema'), ['review']);
  assert.equal(f.series(['reviewed', '--stage', 'schema', '--head', updated]).status, 2);
  assert.equal(f.stage('schema').approvedHead, undefined);
});

test('verified production repeats the tracker action until the write is acknowledged', () => {
  const f = fixture({ autoReview: false });
  const p = f.record();
  const sha = f.g('rev-parse', 'HEAD');
  p.stages = [{ id: 'schema', state: 'done', approvedHead: sha, merge: sha, deployed: sha, verifiedAt: '2026-01-01T00:00:00Z' }];
  f.writeRecord(p);
  writeFileSync(join(f.program, 'tracker.json'), '{}');
  assert.equal(f.series(['report']).status, 1);
  assert.deepEqual(kinds(f.series(['next']), 'schema'), ['tracker']);
  assert.equal(f.record().status, 'running');
  assert.deepEqual(kinds(f.series(['next']), 'schema'), ['tracker']);
  assert.equal(f.series(['tracked', '--stage', 'schema']).status, 0);
  assert.equal(f.series(['next']).actions[0].kind, 'complete');
  assert.equal(f.series(['report']).status, 0);
});

test('two writers interleaved after the comparison both keep their stage waits', async () => {
  const f = fixture();
  const marker = join(f.root, 'compared');
  const release = join(f.root, 'release');
  const preload = join(f.root, 'pause-after-compare.cjs');
  writeFileSync(preload, `
    const fs = require('node:fs');
    const write = fs.writeFileSync;
    fs.writeFileSync = function (file, ...args) {
      if (String(file).startsWith(process.env.PROGRAM_FILE + '.') && !fs.existsSync(process.env.COMPARED)) {
        write(process.env.COMPARED, '');
        const timer = new Int32Array(new SharedArrayBuffer(4));
        while (!fs.existsSync(process.env.RELEASE)) Atomics.wait(timer, 0, 0, 10);
      }
      return write(file, ...args);
    };
    require('node:module').syncBuiltinESMExports();
  `);
  const writer = (stage, env) => new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [seriesScript, 'wait', 'decision', stage, '--stage', stage], { cwd: f.repo, env });
    let stderr = '';
    child.stderr.on('data', (data) => { stderr += data; });
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, stderr }));
  });
  const first = writer('schema', { ...f.env, NODE_OPTIONS: `${f.env.NODE_OPTIONS} --require=${preload}`,
    PROGRAM_FILE: join(f.program, 'program.json'), COMPARED: marker, RELEASE: release });
  let second;
  try {
    const deadline = Date.now() + 5000;
    while (!existsSync(marker) && Date.now() < deadline) await delay(10);
    assert.ok(existsSync(marker), 'the first writer reached the write after comparing the record');
    second = writer('api', f.env);
    await Promise.race([second, delay(1000, undefined, { ref: false })]);
  } finally {
    writeFileSync(release, '');
    const a = await first;
    assert.equal(a.code, 0, a.stderr);
  }
  const b = await second;
  assert.equal(b.code, 0, b.stderr);
  assert.deepEqual(f.record().stages.map((s) => s.waiting?.action), ['schema', 'api']);
});

test('a numeric installed ceiling shares slots across programs', () => {
  const a = fixture({ reservations: true });
  const b = fixture({ reservations: true, cache: a.env.XDG_CACHE_HOME });
  const installed = join(a.root, 'series.mjs');
  writeFileSync(installed, readFileSync(seriesScript, 'utf8')
    .replace('{{orchestration_parallel}}', '1'));
  copyFileSync(join(dirname(seriesScript), 'migrate.mjs'), join(a.root, 'migrate.mjs'));
  for (const name of ['state-lock.mjs', 'pressure.mjs']) {
    const source = join(dirname(seriesScript), name);
    if (existsSync(source)) copyFileSync(source, join(a.root, name));
  }

  const [first] = a.series(['next'], a.repo, installed).actions;
  assert.equal(first.kind, 'start');
  assert.match(b.series(['next'], b.repo, installed).actions[0].detail, /no worker slot is available/);
  const attempt = /attempt ([a-f0-9-]+)\)$/.exec(first.detail)[1];
  assert.equal(a.series(['bind', '--attempt', attempt, '--worker', 'worker-a']).status, 0);
  const [slot] = JSON.parse(readFileSync(a.registry, 'utf8'));
  writeFileSync(a.registry, JSON.stringify([{ ...slot, expires: 0 }]));
  assert.match(b.series(['next'], b.repo, installed).actions[0].detail, /no worker slot is available/);
  assert.equal(a.series(['next'], a.repo, installed).actions[0].kind, 'attach');
  assert.equal(a.series(['ended', '--attempt', attempt]).status, 0);
  const [next] = b.series(['next'], b.repo, installed).actions;
  assert.equal(next.kind, 'start');
  const heldByB = /attempt ([a-f0-9-]+)\)$/.exec(next.detail)[1];
  assert.equal(b.series(['ended', '--attempt', heldByB]).status, 0);

  const p = a.record();
  p.parallel = 2;
  p.stages[1].after = [];
  a.writeRecord(p);
  const branch = a.build('schema');
  a.openPr(branch.branch, branch.head, []);
  const admitted = a.series(['next'], a.repo, installed);
  assert.deepEqual(kinds(admitted, 'schema'), ['wait-checks']);
  assert.deepEqual(kinds(admitted, 'api'), ['start']);
});

test('GitHub approval leaves the coordinator waiting for acceptance of a QA failure', () => {
  const f = fixture();
  const b = f.build('schema');
  f.openPr(b.branch, b.head);
  f.gh((s) => { s.prs[b.branch].reviewDecision = 'APPROVED'; });
  assert.equal(f.series(['wait', 'review', 'accept the failing QA case', '--stage', 'schema']).status, 0);
  assert.deepEqual(kinds(f.series(['next']), 'schema'), ['ask']);
  assert.equal(f.stage('schema').waiting.action, 'accept the failing QA case');
  assert.equal(f.series(['resume', '--stage', 'schema']).status, 0);
  assert.deepEqual(kinds(f.series(['next']), 'schema'), ['merge']);
});

test('two existing branches leave one stage eligible before authorization', () => {
  const f = fixture({ authorization: null, reservations: true });
  const p = f.record();
  p.stages[1].after = [];
  f.writeRecord(p);
  f.build('schema');
  f.build('api');
  assert.deepEqual(f.series(['next']).actions.map(({ kind, stage }) => [kind, stage]), [['build', 'schema'], ['hold', 'api']]);
  assert.equal(f.stage('api').state, 'pending');
});

test('next shares the same reservation across XDG cache directories', () => {
  const f = fixture({ reservations: true });
  const [start] = f.series(['next']).actions;
  f.env.XDG_CACHE_HOME = join(f.root, 'other-cache');
  const [next] = f.series(['next']).actions;
  assert.equal(next.kind, 'attach');
  assert.ok(next.detail.endsWith(start.detail.slice(start.detail.lastIndexOf(' (attempt '))));
});

test('a process with the same PID and a different start time does not hold a slot', () => {
  const f = fixture({ reservations: true });
  const [start] = f.series(['next']).actions;
  const attempt = /attempt ([a-f0-9-]+)\)$/.exec(start.detail)[1];
  const bound = f.series(['bind', '--attempt', attempt, '--worker', 'worker-a', '--pid', String(process.pid)]);
  assert.equal(bound.status, 0, bound.stderr);
  assert.deepEqual(kinds(f.series(['next']), 'schema'), ['attach']);
  const [slot] = JSON.parse(readFileSync(f.registry, 'utf8'));
  writeFileSync(f.registry, JSON.stringify([{ ...slot, started: 'different process start' }]));
  const [retry] = f.series(['next']).actions;
  assert.equal(retry.kind, 'start');
  assert.ok(!retry.detail.includes(attempt));
});

test('the host can end an attempt when ps becomes unavailable', () => {
  const f = fixture({ reservations: true });
  const [start] = f.series(['next']).actions;
  const attempt = /attempt ([a-f0-9-]+)\)$/.exec(start.detail)[1];
  const bound = f.series(['bind', '--attempt', attempt, '--worker', 'worker-a', '--pid', String(process.pid)]);
  assert.equal(bound.status, 0, bound.stderr);
  writeFileSync(join(f.root, 'bin', 'ps'), '#!/bin/sh\necho denied >&2\nexit 1\n', { mode: 0o755 });
  assert.equal(f.series(['next']).actions[0].detail, `worker-a (attempt ${attempt})`);
  const ended = f.series(['ended', '--attempt', attempt]);
  assert.equal(ended.status, 0, ended.stderr);
  assert.deepEqual(kinds(f.series(['next']), 'schema'), ['start']);
});

test('an expired worker lease keeps the attempt until the host reports it ended', () => {
  const f = fixture({ reservations: true });
  const [start] = f.series(['next']).actions;
  const attempt = /attempt ([a-f0-9-]+)\)$/.exec(start.detail)[1];
  assert.equal(f.series(['bind', '--attempt', attempt, '--worker', 'worker-a']).status, 0);
  const { registry } = f;
  const [slot] = JSON.parse(readFileSync(registry, 'utf8'));
  writeFileSync(registry, JSON.stringify([{ ...slot, expires: 0 }]));
  const [expired] = f.series(['next']).actions;
  assert.equal(expired.kind, 'attach');
  assert.match(expired.detail, new RegExp(`^worker-a: .*bind .*ended .* \\(attempt ${attempt}\\)$`));
  assert.equal(f.series(['bind', '--attempt', attempt, '--worker', 'worker-a']).status, 0);
  assert.equal(f.series(['next']).actions[0].detail, `worker-a (attempt ${attempt})`);
  const b = f.build('schema');
  f.openPr(b.branch, b.head, []);
  assert.deepEqual(kinds(f.series(['next']), 'schema'), ['attach', 'wait-checks']);
  assert.equal(f.series(['ended', '--attempt', attempt]).status, 0);
  assert.deepEqual(kinds(f.series(['next']), 'schema'), ['wait-checks']);
});

test('a PR merged during its GitHub review wait enters merge reconciliation', () => {
  const f = fixture();
  const b = f.build('schema');
  f.openPr(b.branch, b.head);
  f.gh((s) => { s.prs[b.branch].reviewDecision = 'REVIEW_REQUIRED'; });
  assert.deepEqual(kinds(f.series(['next']), 'schema'), ['ask']);
  f.merge(b.branch, b.head);
  f.gh((s) => { s.prs[b.branch].reviewDecision = 'APPROVED'; });
  const result = f.series(['next']);
  assert.deepEqual(kinds(result, 'schema'), ['ask']);
  assert.match(result.actions[0].detail, /was merged at/);
  assert.equal(f.stage('schema').waiting.reason, 'decision');
});

test('next polls pending checks while their PR still has an attached worker', () => {
  const f = fixture({ reservations: true });
  const [start] = f.series(['next']).actions;
  const attempt = /attempt ([a-f0-9-]+)\)$/.exec(start.detail)[1];
  assert.equal(f.series(['bind', '--attempt', attempt, '--worker', 'worker-a']).status, 0);
  const b = f.build('schema');
  f.openPr(b.branch, b.head, []);
  writeFileSync(f.ghLog, '');
  assert.deepEqual(kinds(f.series(['next', '--wait', '2']), 'schema'), ['attach', 'wait-checks']);
  assert.ok(readFileSync(f.ghLog, 'utf8').match(/^pr view /gm)?.length >= 2);
  const [slot] = JSON.parse(readFileSync(f.registry, 'utf8'));
  writeFileSync(f.registry, JSON.stringify([{ ...slot, expires: 0 }]));
  writeFileSync(f.ghLog, '');
  assert.deepEqual(kinds(f.series(['next', '--wait', '2']), 'schema'), ['attach', 'wait-checks']);
  assert.equal(readFileSync(f.ghLog, 'utf8').match(/^pr view /gm)?.length, 1);
});

test('coordinators with different TMPDIR values resolve the same default worker registry', () => {
  const f = fixture();
  const env = { ...f.env };
  delete env.XDG_CACHE_HOME;
  const lock = join(dirname(seriesScript), 'state-lock.mjs');
  const registry = (dir) => execFileSync(process.execPath, ['--input-type=module', '-e',
    `import { slotsFile } from ${JSON.stringify(lock)}; console.log(slotsFile)`], {
    env: { ...env, TMPDIR: dir }, encoding: 'utf8',
  }).trim();
  assert.equal(registry(f.root), f.registry);
  assert.equal(registry(f.repo), f.registry);
});

test('free worker capacity wakes an independent stage during another stage wait', () => {
  const a = fixture({ reservations: true });
  const b = fixture({ reservations: true, cache: a.env.XDG_CACHE_HOME });
  const p = a.record();
  p.stages[1].after = [];
  a.writeRecord(p);
  assert.equal(a.series(['wait', 'decision', 'name the column', '--stage', 'schema']).status, 0);
  const [reservation] = b.series(['next']).actions;
  const attempt = /attempt ([a-f0-9-]+)\)$/.exec(reservation.detail)[1];
  assert.deepEqual(kinds(a.series(['next']), 'api'), ['wait-slot']);
  assert.equal(a.record().status, 'running');
  assert.equal(b.series(['bind', '--attempt', attempt, '--worker', 'worker-b']).status, 0);
  assert.deepEqual(kinds(a.series(['next']), 'api'), ['start']);
  assert.equal(a.stage('schema').waiting.action, 'name the column');
});

test('a resumed manual wait still identifies its attached worker', () => {
  const f = fixture({ reservations: true });
  const [start] = f.series(['next']).actions;
  const attempt = /attempt ([a-f0-9-]+)\)$/.exec(start.detail)[1];
  assert.equal(f.series(['bind', '--attempt', attempt, '--worker', 'worker-a']).status, 0);
  assert.equal(f.series(['wait', 'review', 'accept the failing QA case', '--stage', 'schema']).status, 0);
  for (let pass = 0; pass < 2; pass += 1) {
    const r = f.series(['next']);
    assert.match(r.actions[0].detail, /^worker-a /);
    assert.equal(r.actions[0].kind, 'attach');
    assert.equal(f.record().status, 'waiting');
  }
});

test('a confined plugin eval keeps the worker registry in the run home', () => {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'series-eval-home-'));
  const userHome = join(root, 'user');
  const runHome = join(root, 'run');
  const isolated = isolateWorkerRegistry(root, userHome);
  const registry = (extra) => execFileSync(process.execPath, [
    '--input-type=module', '-e', `import { slotsFile } from ${JSON.stringify(join(dirname(seriesScript), 'state-lock.mjs'))}; console.log(slotsFile);`,
  ], { encoding: 'utf8', env: { ...process.env, ...isolated.env, HOME: runHome, ...extra } }).trim();
  try {
    assert.equal(registry({}), join(userHome, '.cache', 'oner-series-workers', 'worker-slots.json'));
    assert.equal(registry({ CLAUDE_CODE_EVAL_CONFINED: '1' }), join(runHome, '.cache', 'oner-series-workers', 'worker-slots.json'));
    const written = execFileSync(process.execPath, [
      '--input-type=module', '-e', `import { commit, slotsFile } from ${JSON.stringify(join(dirname(seriesScript), 'state-lock.mjs'))}; import { readFileSync } from 'node:fs'; commit([{ file: slotsFile, raw: null, next: '[]' }], [slotsFile + '.lock']); console.log(readFileSync(slotsFile, 'utf8'));`,
    ], { encoding: 'utf8', env: { ...process.env, ...isolated.env, SERIES_TEST_HOME: runHome, HOME: runHome, CLAUDE_CODE_EVAL_CONFINED: '1', PATH: '' } }).trim();
    assert.equal(written, '[]', 'a confined run writes its registry without starting lockf or flock');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
