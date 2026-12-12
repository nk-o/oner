import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { normalizeRemote } from '../skills/oneshot/workspace.mjs';

const runner = fileURLToPath(new URL('../skills/oneshot/run.mjs', import.meta.url));
const workspace = fileURLToPath(new URL('../skills/oneshot/workspace.mjs', import.meta.url));
const hook = fileURLToPath(new URL('../skills/oneshot/hook.sh', import.meta.url));

// A machine with its own HOME, a bare origin, and a first clone on a feature branch.
function machine(t) {
  // tmpdir() is a symlink on macOS, so the scripts also run by a path that is not their real one.
  const base = mkdtempSync(join(tmpdir(), 'workspace-personal-'));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const home = join(base, 'home');
  mkdirSync(home);
  const env = { ...process.env, HOME: home, XDG_DATA_HOME: '', GIT_CONFIG_NOSYSTEM: '1' };
  delete env.ONER_WORKSPACE;
  const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, ...args], { env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const origin = join(base, 'origin.git');
  git(base, 'init', '-q', '--bare', '-b', 'main', origin);
  const seed = join(base, 'seed');
  git(base, 'clone', '-q', origin, seed);
  git(seed, 'config', 'user.email', 'fixture@example.test');
  git(seed, 'config', 'user.name', 'Fixture');
  git(seed, 'commit', '-q', '--allow-empty', '-m', 'Initialize');
  git(seed, 'push', '-q', 'origin', 'main');
  const clone = (name, branch = 'feature/notes') => {
    const dir = join(base, name);
    git(base, 'clone', '-q', origin, dir);
    git(dir, 'switch', '-q', '-c', branch);
    return dir;
  };
  const tool = (script, cwd, ...args) => spawnSync(process.execPath, [script, ...args], { cwd, env, encoding: 'utf8' });
  const ok = (script, cwd, ...args) => {
    const r = tool(script, cwd, ...args);
    assert.equal(r.status, 0, r.stderr);
    return r.stdout;
  };
  const run = (cwd, ...args) => ok(runner, cwd, ...args);
  const ws = (cwd, ...args) => ok(workspace, cwd, ...args);
  const store = join(home, '.local', 'share', 'oner', 'workspace');
  const session = (cwd, event = 'SessionStart') => spawnSync('bash', [hook], {
    env, encoding: 'utf8', input: JSON.stringify({ hook_event_name: event, cwd, source: 'startup' }),
  });
  return { base, env, git, clone, tool, run, ws, store, session };
}

const logOf = (dir) => {
  const folder = readdirSync(join(dir, '.oner')).find((name) => /^\d{3}-/.test(name));
  return join(dir, '.oner', folder, 'oneshot.md');
};
const snapshot = (dir) => readdirSync(dir, { withFileTypes: true, recursive: true })
  .map((e) => (e.isFile() ? `${join(e.parentPath, e.name)}:${readFileSync(join(e.parentPath, e.name), 'utf8')}` : join(e.parentPath, e.name)))
  .sort();

test('the store lives under the user data folder, apart from the checkout and the install', (t) => {
  const m = machine(t);
  assert.equal(m.ws(m.base, 'where'), `${m.store}\n`);
});

test('a run survives deleting its checkout and resumes in a fresh clone without replaying finished steps', (t) => {
  const m = machine(t);
  const first = m.clone('first');
  m.run(first, 'open', '--lane', 'fix', '--slug', 'notes', '--request', 'Save order notes');
  m.run(first, 'done', 'Diagnose');
  m.run(first, 'request', 'Keep notes after reload');
  const log = logOf(first);
  writeFileSync(log, readFileSync(log, 'utf8').replace('## Checks\n', '## Checks\n- node --test: 12 passed at abc1234\n'));
  writeFileSync(join(first, '.oner', readdirSync(join(first, '.oner')).find((n) => /^\d{3}-/.test(n)), 'plan.md'), '# Plan\n- [x] Pin the bug\n');
  assert.equal(m.session(first, 'Stop').status, 0);
  rmSync(first, { recursive: true, force: true });

  const second = m.clone('elsewhere/second');
  assert.equal(existsSync(join(second, '.oner')), false);
  const next = m.run(second, 'next');
  assert.match(next, /^Next: Name the mechanism \(fix\.md\)/);
  const restored = readFileSync(logOf(second), 'utf8');
  assert.match(restored, /^- \[x\] Diagnose$/m);
  assert.match(restored, /^- \[ \] Keep notes after reload$/m);
  assert.match(restored, /^- node --test: 12 passed at abc1234$/m);
  assert.equal(readFileSync(join(logOf(second), '..', 'plan.md'), 'utf8'), '# Plan\n- [x] Pin the bug\n');
  assert.match(readFileSync(join(second, '.gitignore'), 'utf8'), /^\.oner\/$/m);
  assert.equal(m.git(second, 'status', '--porcelain'), '?? .gitignore');
});

test('a session start in a fresh clone restores the branch run and says so', (t) => {
  const m = machine(t);
  const first = m.clone('first');
  m.run(first, 'open', '--lane', 'fix', '--slug', 'notes', '--request', 'Save order notes');
  rmSync(first, { recursive: true, force: true });
  const second = m.clone('second');
  const start = m.session(second);
  assert.equal(start.status, 0, start.stderr);
  assert.match(start.stdout, /Restored this branch's run from the local workspace into \.oner\/001-notes\/oneshot\.md/);
  assert.match(start.stdout, /Goal: Save order notes/);
  assert.match(start.stdout, /Next step: Diagnose/);
  assert.equal(m.session(second).stdout.includes('Restored'), false);
});

test('resume on another branch names runs whose checkout is gone, and open refuses a duplicate', (t) => {
  const m = machine(t);
  const first = m.clone('first');
  m.run(first, 'open', '--lane', 'fix', '--slug', 'notes', '--request', 'Save order notes');
  const id = JSON.parse(readFileSync(join(m.store, 'tasks', readdirSync(join(m.store, 'tasks'))[0], 'task.json'), 'utf8')).id;
  rmSync(first, { recursive: true, force: true });
  const other = m.clone('other', 'feature/other');
  assert.equal(m.ws(other, 'resume', '--hook'), '');
  assert.match(m.ws(other, 'resume'), new RegExp(`checkouts are gone[\\s\\S]*- ${id} feature/notes: Save order notes`));
  const again = m.clone('again');
  const refused = m.tool(runner, again, 'open', '--lane', 'fix', '--slug', 'notes');
  assert.equal(refused.status, 2);
  assert.equal(refused.stderr, `A run for this branch is open in the local workspace: ${id}. Run \`run.mjs next\` to restore it, then \`status stopped "<reason>"\` on it to start over.\n`);
});

test('importing existing runs twice copies them once and leaves the originals as they were', (t) => {
  const m = machine(t);
  const dir = m.clone('legacy');
  mkdirSync(join(dir, '.oner', '003-legacy', 'media'), { recursive: true });
  writeFileSync(join(dir, '.oner', '003-legacy', 'oneshot.md'),
    '# legacy\n\nLane. feature\nBranch. feature/notes\nBase. 0000000\nIssue. none\nStatus. waiting\n\n## Requests\n- [ ] Old ask\n\n## Lane\n- [x] Build\n- [ ] Ship\n');
  writeFileSync(join(dir, '.oner', '003-legacy', 'media', 'note.txt'), 'capture');
  writeFileSync(join(dir, '.oner', 'requests.md'), 'Look at the export later\n');
  const before = snapshot(join(dir, '.oner'));
  assert.equal(m.ws(dir, 'import'), 'imported 1, unchanged 0, conflicts 0\n');
  assert.equal(m.ws(dir, 'import'), 'imported 0, unchanged 1, conflicts 0\n');
  assert.deepEqual(snapshot(join(dir, '.oner')), before);
  rmSync(dir, { recursive: true, force: true });
  const fresh = m.clone('fresh');
  m.run(fresh, 'next');
  assert.equal(readFileSync(join(fresh, '.oner', '003-legacy', 'media', 'note.txt'), 'utf8'), 'capture');
  assert.equal(readFileSync(join(fresh, '.oner', 'requests.md'), 'utf8'), 'Look at the export later\n');
});

test('a stale copy from another checkout cannot overwrite newer progress and is kept aside', (t) => {
  const m = machine(t);
  const first = m.clone('first');
  m.run(first, 'open', '--lane', 'fix', '--slug', 'notes', '--request', 'Save order notes');
  const second = m.clone('second');
  m.run(second, 'next');
  m.run(second, 'done', 'Diagnose');
  m.run(second, 'decide', 'keep notes in order meta, because no migration');
  const newer = readFileSync(logOf(second), 'utf8');
  assert.match(m.ws(first, 'save', '--log', logOf(first)), /^conflict t[0-9a-f]{15}\n$/);
  assert.match(m.ws(first, 'save', '--log', logOf(first)), /^conflict /);
  const [id] = readdirSync(join(m.store, 'tasks'));
  const task = JSON.parse(readFileSync(join(m.store, 'tasks', id, 'task.json'), 'utf8'));
  assert.equal(task.conflicts.length, 1);
  assert.equal(readFileSync(join(m.store, 'tasks', id, 'blobs', task.files['oneshot.md']), 'utf8'), newer);
  assert.match(m.ws(first, 'show', id), /Conflicts kept aside: 1/);
  m.run(second, 'reopen', 'Diagnose');
  assert.match(readFileSync(join(m.store, 'tasks', id, 'blobs',
    JSON.parse(readFileSync(join(m.store, 'tasks', id, 'task.json'), 'utf8')).files['oneshot.md']), 'utf8'), /^- \[ \] Diagnose$/m);
});

test('the checkout that wrote last can switch lanes and stop the run, and a new run opens after it', (t) => {
  const m = machine(t);
  const dir = m.clone('first');
  m.run(dir, 'open', '--lane', 'fix', '--slug', 'notes', '--request', 'Save order notes');
  m.run(dir, 'done', 'Diagnose');
  m.run(dir, 'done', 'Name the mechanism');
  m.run(dir, 'lane', 'refactor');
  const [id] = readdirSync(join(m.store, 'tasks'));
  const read = () => JSON.parse(readFileSync(join(m.store, 'tasks', id, 'task.json'), 'utf8'));
  assert.equal(read().lane, 'refactor');
  m.run(dir, 'status', 'stopped', 'superseded');
  assert.deepEqual([read().state, read().conflicts.length], ['archived', 0]);
  assert.match(m.run(dir, 'open', '--lane', 'fix', '--slug', 'again'), /^\.oner\/002-again\/oneshot\.md/);
});

test('a finished run is archived, listed, and reopens in a new checkout with its evidence', (t) => {
  const m = machine(t);
  const first = m.clone('first');
  m.run(first, 'open', '--lane', 'investigation', '--slug', 'notes', '--request', 'Why do notes vanish');
  const log = logOf(first);
  writeFileSync(log, readFileSync(log, 'utf8').replace(/- \[ \] /g, '- [x] ').replace('## Checks\n', '## Checks\n- reload kept the note\n'));
  m.run(first, 'status', 'done');
  const [id] = readdirSync(join(m.store, 'tasks'));
  assert.equal(m.ws(first, 'list'), 'No tasks.\n');
  assert.match(m.ws(first, 'list', '--all'), new RegExp(`^${id}  archived  feature/notes  .*Why do notes vanish`));
  rmSync(first, { recursive: true, force: true });
  const second = m.clone('second');
  const out = m.ws(second, 'resume', '--task', id);
  assert.match(out, /^Restored: \.oner\/001-notes\/oneshot\.md\nTask t[0-9a-f]+: archived \(done\)/);
  assert.match(out, /- reload kept the note/);
  m.run(second, 'status', 'running');
  m.run(second, 'request', 'Also check the export');
  assert.match(m.ws(second, 'list'), new RegExp(`^${id}  running  feature/notes`));
});

test('a restore into a folder that holds another run takes the next number and keeps its identity', (t) => {
  const m = machine(t);
  const first = m.clone('first');
  m.run(first, 'open', '--lane', 'fix', '--slug', 'notes', '--request', 'Save order notes');
  const [id] = readdirSync(join(m.store, 'tasks'));
  rmSync(first, { recursive: true, force: true });
  const second = m.clone('second');
  mkdirSync(join(second, '.oner', '001-notes'), { recursive: true });
  writeFileSync(join(second, '.oner', '001-notes', 'oneshot.md'), '# other\n\nLane. fix\nBranch. other\nBase. 1111111\nStatus. done\n');
  m.run(second, 'next');
  const moved = readFileSync(join(second, '.oner', '002-notes', 'oneshot.md'), 'utf8');
  assert.match(moved, new RegExp(`^Lane\\. fix\\nTask\\. ${id}\\nBranch\\. feature/notes$`, 'm'));
  m.run(second, 'done', 'Diagnose');
  const task = JSON.parse(readFileSync(join(m.store, 'tasks', id, 'task.json'), 'utf8'));
  assert.equal(task.folder, '002-notes');
  assert.equal(task.attempts.length, 2);
});

test('remote addresses of one repository normalize to one identity', (t) => {
  const m = machine(t);
  const origin = join(m.base, 'origin.git');
  assert.equal(normalizeRemote(`file://${origin}/`), normalizeRemote(realpathSync(origin)));
  for (const url of ['git@github.com:Org/App.git', 'https://github.com/Org/App', 'ssh://git@GitHub.com/Org/App.git', 'https://user@github.com/Org/App.git/']) {
    assert.equal(normalizeRemote(url), 'github.com/Org/App');
  }
});

test('the commands run when the skill folder is reached through a symlink, as an install can be', (t) => {
  const m = machine(t);
  const linked = join(m.base, 'skills-link');
  symlinkSync(dirname(workspace), linked);
  const r = m.tool(join(linked, 'workspace.mjs'), m.base, 'where');
  assert.equal(r.stdout, `${m.store}\n`, r.stderr);
});

test('runs with the same folder and base on two branches stay two tasks', (t) => {
  const m = machine(t);
  const a = m.clone('a', 'feature/a');
  const b = m.clone('b', 'feature/b');
  m.run(a, 'open', '--lane', 'fix', '--slug', 'notes', '--request', 'First');
  m.run(a, 'done', 'Diagnose');
  m.run(b, 'open', '--lane', 'fix', '--slug', 'notes', '--request', 'Second');
  const branches = readdirSync(join(m.store, 'tasks'))
    .map((id) => JSON.parse(readFileSync(join(m.store, 'tasks', id, 'task.json'), 'utf8')).branch).sort();
  assert.deepEqual(branches, ['feature/a', 'feature/b']);
});

test('a turn end saves an open series program, whose state series.mjs writes on its own', (t) => {
  const m = machine(t);
  const dir = m.clone('primary');
  mkdirSync(join(dir, '.oner', '004-program'), { recursive: true });
  writeFileSync(join(dir, '.oner', '004-program', 'program.json'), '{"status":"running","stages":[]}\n');
  writeFileSync(join(dir, '.oner', '004-program', 'oneshot.md'),
    '# program\n\nLane. series\nBranch. feature/notes\nBase. 0000000\nStatus. series\n\n## Now\nStage one merged.\n');
  assert.equal(m.session(dir, 'Stop').status, 0);
  const [id] = readdirSync(join(m.store, 'tasks'));
  const task = JSON.parse(readFileSync(join(m.store, 'tasks', id, 'task.json'), 'utf8'));
  assert.deepEqual([task.status, Object.keys(task.files).sort()], ['series', ['oneshot.md', 'program.json']]);
});
