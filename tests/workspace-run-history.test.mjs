import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { stateFor } from './project-state-fixture.mjs';

const workspace = fileURLToPath(new URL('../skills/oneshot/workspace.mjs', import.meta.url));
const runner = fileURLToPath(new URL('../skills/oneshot/run.mjs', import.meta.url));
const branch = 'feature/report';
const folder = '001-report';
const logText = (status = 'done', ask = '- [x] Save the report') => `# Report

Lane. investigation
Branch. ${branch}
Base. 0123456
Status. ${status}

## Requests
${ask}

## Lane
- [x] Read before reasoning

## Checks
- Report passed. See https://example.test/changes/7
`;

function profile(t) {
  const base = mkdtempSync(join(tmpdir(), 'oner-run-history-'));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const home = join(base, 'home');
  const store = join(home, '.oner', 'workspace');
  const env = { ...process.env, HOME: home, XDG_DATA_HOME: '', GIT_CONFIG_NOSYSTEM: '1',
    GIT_CEILING_DIRECTORIES: dirname(realpathSync(base)) };
  delete env.ONER_WORKSPACE;
  mkdirSync(home);
  const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, ...args], { env, stdio: 'pipe', encoding: 'utf8' }).trim();
  const seed = join(base, 'origin');
  git(base, 'init', '-q', '-b', 'main', seed);
  writeFileSync(join(seed, '.gitignore'), '.specs/\n.oner/\n');
  git(seed, 'add', '.gitignore');
  git(seed, '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', 'commit', '-qm', 'Initialize');
  const clone = (name, b = branch) => {
    const root = join(base, name);
    git(base, 'clone', '-q', seed, root);
    git(root, 'switch', '-qc', b);
    return root;
  };
  const invoke = (script, cwd, ...args) => spawnSync(process.execPath, [script, ...args], { cwd, env, encoding: 'utf8' });
  const ok = (result) => {
    assert.equal(result.status, 0, result.stderr);
    return result.stdout;
  };
  const ws = (cwd, ...args) => ok(invoke(workspace, cwd, ...args));
  const run = (cwd, ...args) => ok(invoke(runner, cwd, ...args));
  const refused = (cwd, ...args) => {
    const result = invoke(workspace, cwd, ...args);
    assert.equal(result.status, 2, result.stderr);
    return result.stderr;
  };
  const state = (cwd) => stateFor(cwd, env);
  const log = (cwd, legacy) => join(legacy ? join(cwd, legacy) : state(cwd), folder, 'oneshot.md');
  const save = (cwd) => ws(cwd, 'save', '--log', log(cwd)).trim().split(' ')[1];
  const seedRun = (cwd, status = 'done') => {
    mkdirSync(dirname(log(cwd)), { recursive: true });
    writeFileSync(log(cwd), logText('running'));
    writeFileSync(join(dirname(log(cwd)), 'evidence.txt'), 'Draft evidence\n');
    const id = save(cwd);
    writeFileSync(log(cwd), logText(status));
    writeFileSync(join(dirname(log(cwd)), 'evidence.txt'), 'Final evidence\n');
    save(cwd);
    return id;
  };
  const blobs = (id) => readdirSync(join(store, 'tasks', id, 'blobs')).sort();
  const token = (cwd, id) => /--confirm ([a-f0-9]{64})\n$/.exec(ws(cwd, 'cleanup', id))?.[1];
  return { base, home, store, env, git, clone, log, state, seedRun, save, blobs, token, ws, run, refused };
}

test('closed and unrelated runs stay out of default discovery and history restores on request', (t) => {
  const m = profile(t);
  const a = m.clone('first');
  const id = m.seedRun(a);
  const unrelated = m.clone('unrelated', 'feature/other');
  m.run(unrelated, 'open', '--lane', 'fix', '--slug', 'other', '--request', 'Check the other report');
  assert.equal(m.ws(a, 'list'), 'No tasks.\n');
  assert.match(m.ws(unrelated, 'list'), /Check the other report/);
  assert.equal(m.ws(m.base, 'list'), 'No repository here. Use `workspace.mjs list --all` for all local runs.\n');
  assert.equal(m.ws(a, 'resume', '--hook'), '');
  assert.match(m.ws(a, 'list', '--all'), new RegExp(`${id}  archived`));
  assert.match(m.ws(a, 'list', '--all'), /Check the other report/);
  assert.match(m.ws(a, 'show', id), /https:\/\/example\.test\/changes\/7/);
  assert.match(m.ws(a, 'resume', '--task', id), /Already here/);
});

test('confirmed cleanup retains the final log and evidence after reimport and checkout deletion', (t) => {
  const m = profile(t);
  const a = m.clone('first');
  const id = m.seedRun(a);
  const before = m.blobs(id);
  assert.match(m.refused(a, 'cleanup', id, '--confirm'), /needs a value/);
  assert.match(m.ws(a, 'cleanup', id), /2 superseded files/);
  const token = m.token(a, id);
  assert.deepEqual(m.blobs(id), before);
  assert.match(m.ws(a, 'cleanup', id, '--confirm', token), /Removed 2 superseded files/);
  assert.equal(m.blobs(id).length, 2);
  assert.match(m.ws(a, 'import'), /imported 0, unchanged 1, conflicts 0/);
  assert.equal(m.blobs(id).length, 2);
  assert.match(m.refused(a, 'cleanup', id, '--confirm', token), /preview no longer matches/);
  rmSync(a, { recursive: true, force: true });
  const fresh = m.clone('fresh');
  assert.match(m.ws(fresh, 'resume', '--task', id), /Restored:.*oneshot\.md/);
  assert.equal(readFileSync(join(dirname(m.log(fresh)), 'evidence.txt'), 'utf8'), 'Final evidence\n');
  m.run(fresh, 'reopen', 'Read before reasoning');
  m.run(fresh, 'status', 'running');
  assert.match(m.ws(fresh, 'list'), new RegExp(`${id}  running`));
  assert.match(readFileSync(m.log(fresh), 'utf8'), /^- \[x\] Save the report$/m);
});

test('cleanup refuses changed confirmations, unread inbox entries and unsaved checkout state', (t) => {
  const m = profile(t);
  const a = m.clone('first');
  const id = m.seedRun(a);
  const earlier = m.token(a, id);
  const inbox = join(m.base, 'inbox.md');
  writeFileSync(inbox, '');
  writeFileSync(m.log(a), logText().replace('Status. done', `Status. done\nInbox. 0 ${inbox}`));
  m.save(a);
  assert.match(m.refused(a, 'cleanup', id, '--confirm', earlier), /preview no longer matches/);
  const token = m.token(a, id);
  assert.match(token, /^[a-f0-9]{64}$/);
  const before = m.blobs(id);
  writeFileSync(inbox, 'Check the next report\n');
  assert.match(m.refused(a, 'cleanup', id, '--confirm', token), /unread requests/);
  writeFileSync(inbox, '');
  writeFileSync(join(dirname(m.log(a)), 'evidence.txt'), 'Unsaved evidence\n');
  assert.match(m.refused(a, 'cleanup', id, '--confirm', token), /checkout has unsaved files/);
  assert.deepEqual(m.blobs(id), before);
});

test('a drained inbox can be retired and an unverified missing inbox stays protected', (t) => {
  const m = profile(t);
  const a = m.clone('first');
  const id = m.seedRun(a);
  const inbox = join(m.base, 'inbox.md');
  writeFileSync(m.log(a), logText().replace('Status. done', `Status. done\nInbox. 1 ${inbox}`));
  m.save(a);
  assert.match(m.refused(a, 'cleanup', id), /unread requests/);
  writeFileSync(inbox, 'Save the report\n');
  m.save(a);
  rmSync(inbox);
  assert.match(m.ws(a, 'cleanup', id, '--confirm', m.token(a, id)), /Removed/);
});

test('cleanup rechecks the actual saved log when a checkout uses a different state folder', (t) => {
  const m = profile(t);
  const a = m.clone('first');
  const id = m.seedRun(a);
  const oldLog = m.log(a, '.specs');
  mkdirSync(dirname(oldLog), { recursive: true });
  renameSync(m.log(a), oldLog);
  renameSync(join(dirname(m.log(a)), 'evidence.txt'), join(dirname(oldLog), 'evidence.txt'));
  m.ws(a, 'save', '--log', oldLog);
  const token = m.token(a, id);
  writeFileSync(oldLog, logText('waiting'));
  assert.match(m.refused(a, 'cleanup', id, '--confirm', token), /checkout has unsaved files/);
});

test('unchanged current and older restored checkouts cannot clear a skipped attachment', (t) => {
  const m = profile(t);
  const a = m.clone('first');
  const b = m.clone('second');
  const id = m.seedRun(a);
  m.ws(b, 'resume', '--task', id);
  writeFileSync(join(dirname(m.log(a)), 'screen-recording.bin'), Buffer.alloc(5 * 1024 * 1024 + 1));
  m.save(a);
  assert.match(m.ws(b, 'save', '--log', m.log(b)), /^unchanged /);
  const taskFile = join(m.store, 'tasks', id, 'task.json');
  const record = () => JSON.parse(readFileSync(taskFile, 'utf8'));
  assert.deepEqual(record().skipped, ['screen-recording.bin']);
  const legacy = m.clone('legacy');
  m.ws(legacy, 'resume', '--task', id);
  const stored = record();
  delete stored.attempts.at(-1).log;
  writeFileSync(taskFile, JSON.stringify(stored));
  assert.match(m.ws(legacy, 'save', '--log', m.log(legacy)), /^unchanged /);
  assert.deepEqual(record().skipped, ['screen-recording.bin']);
});

test('a legacy attachment can be removed by its last writer while a stale legacy copy stays unchanged', (t) => {
  const m = profile(t);
  const a = m.clone('first');
  const b = m.clone('second');
  const id = m.seedRun(a);
  const taskFile = join(m.store, 'tasks', id, 'task.json');
  const record = () => JSON.parse(readFileSync(taskFile, 'utf8'));
  const withoutSkipped = record().attempts[0].held;
  const attachment = join(dirname(m.log(a)), 'screen-recording.bin');
  writeFileSync(attachment, Buffer.alloc(5 * 1024 * 1024 + 1));
  m.save(a);
  const legacy = () => {
    const stored = record();
    delete stored.attempts[0].log;
    delete stored.attempts[0].skipped;
    stored.attempts[0].held = withoutSkipped;
    writeFileSync(taskFile, JSON.stringify(stored));
  };
  legacy();
  rmSync(attachment);
  assert.match(m.ws(a, 'save', '--log', m.log(a)), /^saved /);
  assert.deepEqual(record().skipped, []);
  writeFileSync(attachment, Buffer.alloc(5 * 1024 * 1024 + 1));
  m.save(a);
  legacy();
  m.ws(b, 'resume', '--task', id);
  m.run(b, 'status', 'waiting');
  assert.match(m.ws(a, 'save', '--log', m.log(a)), /^unchanged /);
  assert.equal(record().status, 'waiting');
  assert.deepEqual(record().skipped, ['screen-recording.bin']);
  writeFileSync(join(dirname(m.log(a)), 'second-recording.bin'), Buffer.alloc(5 * 1024 * 1024 + 1));
  assert.match(m.ws(a, 'save', '--log', m.log(a)), /^conflict /);
  assert.ok(record().conflicts[0].skipped.includes('second-recording.bin'));
});

test('a removed legacy checkout log can be restored before cleanup', (t) => {
  const m = profile(t);
  const a = m.clone('first');
  const id = m.seedRun(a);
  const taskFile = join(m.store, 'tasks', id, 'task.json');
  const record = JSON.parse(readFileSync(taskFile, 'utf8'));
  delete record.attempts[0].log;
  writeFileSync(taskFile, JSON.stringify(record));
  rmSync(dirname(m.log(a)), { recursive: true, force: true });
  assert.match(m.refused(a, 'cleanup', id), /resume --task/);
  m.ws(a, 'resume', '--task', id);
  assert.match(m.ws(a, 'cleanup', id, '--confirm', m.token(a, id)), /Removed/);
});

test('import still saves later checkouts after one checkout refuses to save', (t) => {
  const m = profile(t);
  const bad = m.clone('bad');
  const good = m.clone('good');
  mkdirSync(dirname(m.log(bad)), { recursive: true });
  writeFileSync(m.log(bad), logText().replace('Base. 0123456', 'Base. 0123456\nTask. invalid/identity'));
  const id = m.seedRun(good, 'waiting');
  rmSync(join(m.store, 'tasks', id), { recursive: true, force: true });
  assert.match(m.refused(bad, 'import', bad, good), /Invalid workspace task ID/);
  assert.match(m.ws(good, 'list'), new RegExp(`${id}  waiting`));
});

test('cleanup protects waiting, stopped, incomplete, series and conflicted runs', (t) => {
  const m = profile(t);
  const a = m.clone('first');
  const id = m.seedRun(a, 'waiting');
  assert.match(m.refused(a, 'cleanup', id), /not completed/);
  writeFileSync(m.log(a), logText('stopped: paused manually'));
  m.save(a);
  assert.match(m.refused(a, 'cleanup', id), /not completed/);
  writeFileSync(m.log(a), logText('done', '- [ ] Check the next report'));
  m.save(a);
  assert.match(m.refused(a, 'cleanup', id), /unfinished work/);
  writeFileSync(m.log(a), logText());
  const program = join(dirname(m.log(a)), 'program.json');
  writeFileSync(program, '{"status":"waiting"}\n');
  m.save(a);
  assert.match(m.refused(a, 'cleanup', id), /team task or series/);
  rmSync(program);
  m.save(a);
  const large = join(dirname(m.log(a)), 'screen-recording.bin');
  writeFileSync(large, Buffer.alloc(5 * 1024 * 1024 + 1));
  m.save(a);
  assert.match(m.refused(a, 'cleanup', id), /saved run is incomplete/);
  rmSync(large);
  m.save(a);
  const b = m.clone('second');
  m.ws(b, 'resume', '--task', id);
  writeFileSync(m.log(a), logText().replace('Report passed', 'Report passed again'));
  m.save(a);
  assert.match(m.refused(a, 'cleanup', id), /checkout has not synced/);
  writeFileSync(m.log(b), logText('waiting'));
  assert.match(m.ws(b, 'save', '--log', m.log(b)), /^conflict /);
  assert.match(m.refused(a, 'cleanup', id), /run has conflicts/);
});

test('a stale saved copy cannot recreate pruned files during import', (t) => {
  const m = profile(t);
  const a = m.clone('first');
  const b = m.clone('second');
  const id = m.seedRun(a, 'waiting');
  m.ws(b, 'resume', '--task', id);
  writeFileSync(m.log(a), logText());
  m.save(a);
  const aside = join(m.base, 'aside');
  renameSync(b, aside);
  m.ws(a, 'cleanup', id, '--confirm', m.token(a, id));
  const kept = m.blobs(id);
  renameSync(aside, b);
  assert.match(m.ws(b, 'import'), /imported 0, unchanged 1, conflicts 0/);
  assert.deepEqual(m.blobs(id), kept);
  assert.match(m.ws(b, 'show', id), /archived \(done\)/);
});

test('a concurrent save and confirmed cleanup leave every referenced file restorable', async (t) => {
  const m = profile(t);
  const a = m.clone('first');
  const id = m.seedRun(a);
  const token = m.token(a, id);
  const start = (...args) => new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [workspace, ...args], { cwd: a, env: m.env });
    let stderr = '';
    child.stderr.on('data', (data) => { stderr += data; });
    child.on('error', reject);
    child.on('close', (status) => resolve({ status, stderr }));
  });
  const draft = 'Draft evidence\n';
  writeFileSync(join(dirname(m.log(a)), 'evidence.txt'), draft);
  const [saved, cleaned] = await Promise.all([
    start('save', '--log', m.log(a)),
    start('cleanup', id, '--confirm', token),
  ]);
  assert.equal(saved.status, 0, saved.stderr);
  assert.equal(cleaned.status, 2, cleaned.stderr);
  assert.match(cleaned.stderr, /checkout has unsaved files|preview no longer matches/);
  const b = m.clone('second');
  m.ws(b, 'resume', '--task', id);
  assert.equal(readFileSync(join(dirname(m.log(b)), 'evidence.txt'), 'utf8'), draft);
});

test('older checkout and workspace paths preserve waiting work and late requests through upgrade', (t) => {
  const m = profile(t);
  const a = m.clone('existing');
  const oldLog = m.log(a, '.specs');
  mkdirSync(dirname(oldLog), { recursive: true });
  writeFileSync(oldLog, logText('waiting', '- [ ] Confirm the example'));
  writeFileSync(join(a, '.specs', 'requests.md'), 'Check the export later\n');
  const legacy = join(m.home, '.local', 'share', 'oner', 'workspace');
  mkdirSync(legacy, { recursive: true });
  const hash = createHash('sha256').update(readFileSync(oldLog)).digest('hex');
  assert.match(m.ws(a, 'import'), /imported 1, unchanged 0, conflicts 0/);
  assert.equal(existsSync(oldLog), true, 'import leaves the legacy copy until confirmation');
  assert.match(m.ws(a, 'list'), /waiting.*Confirm the example/);
  assert.match(m.run(a, 'next'), /Open requests: 1/);
  assert.match(m.ws(a, 'import'), /imported 0, unchanged 1, conflicts 0/);
  const [id] = readdirSync(join(m.store, 'tasks'));
  assert.equal(readFileSync(join(legacy, 'tasks', id, 'blobs', hash), 'utf8'), logText('waiting', '- [ ] Confirm the example'));
  rmSync(a, { recursive: true, force: true });
  const b = m.clone('fresh');
  assert.match(m.run(b, 'next'), /Open requests: 1/);
  assert.equal(readFileSync(join(m.state(b), 'requests.md'), 'utf8'), 'Check the export later\n');
  m.run(b, 'status', 'running');
  assert.match(m.ws(b, 'list'), /running.*Confirm the example/);
});

test('cleanup accepts a retired attempt that shares its final run with another worktree', (t) => {
  const m = profile(t);
  const primary = m.clone('primary');
  const linked = join(m.base, 'linked');
  m.git(primary, 'worktree', 'add', '-qb', 'backup', linked);
  const id = m.seedRun(primary);
  const record = join(m.store, 'tasks', id, 'task.json');
  const task = JSON.parse(readFileSync(record, 'utf8'));
  const [attempt] = task.attempts;
  for (const root of [primary, linked]) {
    const old = m.log(root, '.oner');
    mkdirSync(dirname(old), { recursive: true });
    writeFileSync(old, logText());
    writeFileSync(join(dirname(old), 'evidence.txt'), 'Final evidence\n');
  }
  writeFileSync(record, JSON.stringify({
    ...task,
    attempts: [
      { ...attempt, log: m.log(primary, '.oner') },
      { ...attempt, checkout: realpathSync(linked), log: m.log(linked, '.oner'), rev: task.rev - 1 },
    ],
  }));
  const imported = m.ws(primary, 'import');
  const token = /--confirm ([a-f0-9]{64})/.exec(imported)[1];
  assert.match(m.refused(primary, 'cleanup', id), /has not synced the final run/);
  const migration = fileURLToPath(new URL('../skills/oneshot/migrate.mjs', import.meta.url));
  execFileSync(process.execPath, [migration, '--confirm', token], { cwd: primary, env: m.env });
  assert.match(m.ws(primary, 'cleanup', id), /superseded files/);
});
