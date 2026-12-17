import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { hostname, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { stateFor } from './project-state-fixture.mjs';
import { normalizeRemote } from '../skills/oneshot/repo-context.mjs';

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
  const store = join(home, '.oner', 'workspace');
  const session = (cwd, event = 'SessionStart') => spawnSync('bash', [hook], {
    env, encoding: 'utf8', input: JSON.stringify({ hook_event_name: event, cwd, source: 'startup' }),
  });
  const state = (dir) => stateFor(dir, env);
  return { base, env, git, clone, tool, run, ws, state, store, session, logOf: (dir) => logOf(state(dir)) };
}

const logOf = (dir) => {
  const folder = readdirSync(dir).find((name) => /^\d{3}-/.test(name));
  return join(dir, folder, 'oneshot.md');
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
  const log = m.logOf(first);
  writeFileSync(log, readFileSync(log, 'utf8').replace('## Checks\n', '## Checks\n- node --test: 12 passed at abc1234\n'));
  writeFileSync(join(dirname(m.logOf(first)), 'plan.md'), '# Plan\n- [x] Pin the bug\n');
  assert.equal(m.session(first, 'Stop').status, 0);
  rmSync(first, { recursive: true, force: true });

  const second = m.clone('elsewhere/second');
  assert.equal(existsSync(join(second, '.oner')), false);
  const next = m.run(second, 'next');
  assert.match(next, /^Next: Name the mechanism \(fix\.md\)/);
  const restored = readFileSync(m.logOf(second), 'utf8');
  assert.match(restored, /^- \[x\] Diagnose$/m);
  assert.match(restored, /^- \[ \] Keep notes after reload$/m);
  assert.match(restored, /^- node --test: 12 passed at abc1234$/m);
  assert.equal(readFileSync(join(m.logOf(second), '..', 'plan.md'), 'utf8'), '# Plan\n- [x] Pin the bug\n');
  assert.equal(existsSync(join(second, '.gitignore')), false);
  assert.equal(m.git(second, 'status', '--porcelain'), '');
});

test('a session start in a fresh clone restores the branch run and says so', (t) => {
  const m = machine(t);
  const first = m.clone('first');
  m.run(first, 'open', '--lane', 'fix', '--slug', 'notes', '--request', 'Save order notes');
  rmSync(first, { recursive: true, force: true });
  const second = m.clone('second');
  const start = m.session(second);
  assert.equal(start.status, 0, start.stderr);
  assert.match(start.stdout, /Restored this branch's run from local history into .*\/001-notes\/oneshot\.md/);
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
  writeFileSync(join(dir, '.git', 'info', 'exclude'), '.oner/\n');
  const before = snapshot(join(dir, '.oner'));
  assert.match(m.ws(dir, 'import'), /imported 1, unchanged 0, conflicts 0\n$/);
  assert.match(m.ws(dir, 'import'), /imported 0, unchanged 1, conflicts 0\n$/);
  assert.deepEqual(snapshot(join(dir, '.oner')), before);
  rmSync(dir, { recursive: true, force: true });
  const fresh = m.clone('fresh');
  m.run(fresh, 'next');
  assert.equal(readFileSync(join(m.state(fresh), '003-legacy', 'media', 'note.txt'), 'utf8'), 'capture');
  assert.equal(readFileSync(join(m.state(fresh), 'requests.md'), 'utf8'), 'Look at the export later\n');
});

test('a stale copy from another checkout cannot overwrite newer progress and is kept aside', (t) => {
  const m = machine(t);
  const first = m.clone('first');
  m.run(first, 'open', '--lane', 'fix', '--slug', 'notes', '--request', 'Save order notes');
  const second = m.clone('second');
  m.run(second, 'next');
  m.run(second, 'done', 'Diagnose');
  m.run(second, 'decide', 'keep notes in order meta, because no migration');
  const newer = readFileSync(m.logOf(second), 'utf8');
  assert.match(m.ws(first, 'save', '--log', m.logOf(first)), /^unchanged t[0-9a-f]{15}\n$/);
  writeFileSync(m.logOf(first), readFileSync(m.logOf(first), 'utf8').replace('## Checks\n', '## Checks\n- an older check\n'));
  assert.match(m.ws(first, 'save', '--log', m.logOf(first)), /^conflict t[0-9a-f]{15}\n$/);
  assert.match(m.ws(first, 'save', '--log', m.logOf(first)), /^conflict /);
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
  assert.match(m.run(dir, 'open', '--lane', 'fix', '--slug', 'again'), /^.*\/002-again\/oneshot\.md/);
});

test('a finished run is archived, listed, and reopens in a new checkout with its evidence', (t) => {
  const m = machine(t);
  const first = m.clone('first');
  m.run(first, 'open', '--lane', 'investigation', '--slug', 'notes', '--request', 'Why do notes vanish');
  const log = m.logOf(first);
  writeFileSync(log, readFileSync(log, 'utf8').replace(/- \[ \] /g, '- [x] ').replace('## Checks\n', '## Checks\n- reload kept the note\n'));
  m.run(first, 'status', 'done');
  const [id] = readdirSync(join(m.store, 'tasks'));
  assert.equal(m.ws(first, 'list'), 'No tasks.\n');
  assert.match(m.ws(first, 'list', '--all'), new RegExp(`^${id}  archived  feature/notes  .*Why do notes vanish`));
  rmSync(first, { recursive: true, force: true });
  const second = m.clone('second');
  const out = m.ws(second, 'resume', '--task', id);
  assert.match(out, /^Restored: .*\/001-notes\/oneshot\.md\nTask t[0-9a-f]+: archived \(done\)/);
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
  mkdirSync(join(m.state(second), '001-notes'), { recursive: true });
  writeFileSync(join(m.state(second), '001-notes', 'oneshot.md'), '# other\n\nLane. fix\nBranch. other\nBase. 1111111\nStatus. done\n');
  m.run(second, 'next');
  const moved = readFileSync(join(m.state(second), '002-notes', 'oneshot.md'), 'utf8');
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
  const output = execFileSync(join(linked, 'workspace.mjs'), ['where'], { cwd: m.base, env: m.env, encoding: 'utf8' });
  assert.equal(output, `${m.store}\n`);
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
  mkdirSync(join(m.state(dir), '004-program'), { recursive: true });
  writeFileSync(join(m.state(dir), '004-program', 'program.json'), '{"status":"running","stages":[]}\n');
  writeFileSync(join(m.state(dir), '004-program', 'oneshot.md'),
    '# program\n\nLane. series\nBranch. feature/notes\nBase. 0000000\nStatus. series\n\n## Now\nStage one merged.\n');
  assert.equal(m.session(dir, 'Stop').status, 0);
  const [id] = readdirSync(join(m.store, 'tasks'));
  const task = JSON.parse(readFileSync(join(m.store, 'tasks', id, 'task.json'), 'utf8'));
  assert.deepEqual([task.status, Object.keys(task.files).sort()], ['series', ['oneshot.md', 'program.json']]);
});

const taskOf = (m) => {
  const [id] = readdirSync(join(m.store, 'tasks'));
  return JSON.parse(readFileSync(join(m.store, 'tasks', id, 'task.json'), 'utf8'));
};

test('a stale import from an older checkout keeps the newer request, plan, and finished asks', (t) => {
  const m = machine(t);
  const a = m.clone('a');
  m.run(a, 'open', '--lane', 'fix', '--slug', 'notes', '--request', 'Save order notes');
  writeFileSync(join(m.state(a), 'requests.md'), 'Look at the export later\n');
  m.run(a, 'next');
  const b = m.clone('b');
  m.run(b, 'next');
  m.run(b, 'request', 'Confirm the new export');
  writeFileSync(join(m.logOf(b), '..', 'plan.md'), '# Plan\n- [ ] Export the notes\n');
  rmSync(join(m.state(b), 'requests.md'));
  m.run(b, 'next');
  assert.equal(m.ws(a, 'import'), 'imported 0, unchanged 1, conflicts 0\n');
  assert.equal(m.ws(a, 'import'), 'imported 0, unchanged 1, conflicts 0\n');
  const c = m.clone('c');
  m.run(c, 'next');
  assert.match(readFileSync(m.logOf(c), 'utf8'), /^- \[ \] Confirm the new export$/m);
  assert.equal(readFileSync(join(m.logOf(c), '..', 'plan.md'), 'utf8'), '# Plan\n- [ ] Export the notes\n');
  assert.equal(existsSync(join(m.state(c), 'requests.md')), false);
});

test('finished asks stay finished, and a checkout that never held them removes nothing', (t) => {
  const m = machine(t);
  const a = m.clone('a');
  m.run(a, 'open', '--lane', 'fix', '--slug', 'notes', '--request', 'Save order notes');
  writeFileSync(join(m.state(a), 'requests.md'), 'Look at the export later\n');
  m.run(a, 'next');
  const other = m.clone('other', 'feature/other');
  m.run(other, 'open', '--lane', 'fix', '--slug', 'other', '--request', 'Other work');
  m.run(other, 'next');
  rmSync(a, { recursive: true, force: true });
  const b = m.clone('b');
  m.run(b, 'next');
  assert.equal(readFileSync(join(m.state(b), 'requests.md'), 'utf8'), 'Look at the export later\n');
  rmSync(join(m.state(b), 'requests.md'));
  m.run(b, 'next');
  const c = m.clone('c');
  m.run(c, 'next');
  assert.equal(existsSync(join(m.state(c), 'requests.md')), false);
});

test('two checkouts that both changed a run keep the newer one and set the other aside whole, once', (t) => {
  const m = machine(t);
  const a = m.clone('a');
  m.run(a, 'open', '--lane', 'fix', '--slug', 'notes', '--request', 'Save order notes');
  const b = m.clone('b');
  m.run(b, 'next');
  m.run(b, 'done', 'Diagnose');
  const newer = taskOf(m).files;
  writeFileSync(join(m.logOf(a), '..', 'plan.md'), '# Plan\n- [ ] Old idea\n');
  const kept = m.tool(runner, a, 'reopen', 'Diagnose');
  assert.equal(kept.status, 0, kept.stderr);
  assert.match(kept.stderr, /changed in another checkout too/);
  m.ws(a, 'import');
  m.session(a, 'Stop');
  const task = taskOf(m);
  assert.deepEqual(task.files, newer);
  assert.equal(task.conflicts.length, 1);
  assert.deepEqual(Object.keys(task.conflicts[0].files).sort(), ['oneshot.md', 'plan.md']);
  renameSync(join(m.logOf(a), '..'), join(m.base, 'set-aside'));
  m.run(a, 'next');
  m.run(a, 'done', 'Name the mechanism');
  assert.match(readFileSync(join(m.store, 'tasks', task.id, 'blobs', taskOf(m).files['oneshot.md']), 'utf8'), /^- \[x\] Name the mechanism$/m);
});

test('a new run with the same branch, base, and slug after an archive starts a new task and leaves the archive whole', (t) => {
  const m = machine(t);
  const first = m.clone('first');
  m.run(first, 'open', '--lane', 'investigation', '--slug', 'notes', '--request', 'Why do notes vanish');
  const log = m.logOf(first);
  writeFileSync(log, readFileSync(log, 'utf8').replace(/- \[ \] /g, '- [x] ').replace('## Checks\n', '## Checks\n- reload kept the note\n'));
  m.run(first, 'status', 'done');
  const archived = taskOf(m);
  rmSync(first, { recursive: true, force: true });
  const second = m.clone('second');
  m.run(second, 'open', '--lane', 'investigation', '--slug', 'notes', '--request', 'Something else');
  m.run(second, 'done', 'Read before reasoning');
  const again = JSON.parse(readFileSync(join(m.store, 'tasks', archived.id, 'task.json'), 'utf8'));
  assert.deepEqual([again.files, again.status], [archived.files, 'done']);
  assert.equal(readdirSync(join(m.store, 'tasks')).length, 2);
  const third = m.clone('third');
  assert.match(m.ws(third, 'resume', '--task', archived.id), /^Restored: /);
  m.run(third, 'reopen', 'Read before reasoning');
  m.run(third, 'status', 'running');
  assert.match(readFileSync(m.logOf(third), 'utf8'), /^- reload kept the note$/m);
  assert.equal(JSON.parse(readFileSync(join(m.store, 'tasks', archived.id, 'task.json'), 'utf8')).state, 'open');
});

test('a restore records the version it wrote, so a save that raced it is not overwritten', async (t) => {
  const m = machine(t);
  const a = m.clone('a');
  m.run(a, 'open', '--lane', 'fix', '--slug', 'notes', '--request', 'Save order notes');
  const { restore, tasks } = await import('../skills/oneshot/workspace.mjs');
  const previous = process.env.ONER_WORKSPACE;
  process.env.ONER_WORKSPACE = m.store;
  t.after(() => { if (previous === undefined) delete process.env.ONER_WORKSPACE; else process.env.ONER_WORKSPACE = previous; });
  const [read] = tasks();
  m.run(a, 'done', 'Diagnose');
  const b = m.clone('b');
  restore(b, read);
  const late = m.tool(runner, b, 'request', 'A late ask');
  assert.match(late.stderr, /changed in another checkout too/);
  assert.match(readFileSync(join(m.store, 'tasks', read.id, 'blobs', taskOf(m).files['oneshot.md']), 'utf8'), /^- \[x\] Diagnose$/m);
});

test('a copy set aside can be taken on purpose, which sets the replaced version aside in turn', (t) => {
  const m = machine(t);
  const a = m.clone('a');
  m.run(a, 'open', '--lane', 'fix', '--slug', 'notes', '--request', 'Save order notes');
  const b = m.clone('b');
  m.run(b, 'next');
  m.run(a, 'done', 'Diagnose');
  const replaced = taskOf(m).files;
  m.run(b, 'request', 'Only in the second copy');
  assert.match(m.ws(b, 'save', '--log', m.logOf(b), '--force'), /^saved /);
  m.run(b, 'status', 'stopped', 'superseded');
  const task = taskOf(m);
  assert.equal(task.state, 'archived');
  assert.ok(task.conflicts.some((c) => JSON.stringify(c.files) === JSON.stringify(replaced)));
});

test('a record written before checkouts kept their version still saves the checkout that wrote it last', (t) => {
  const m = machine(t);
  const a = m.clone('a');
  m.run(a, 'open', '--lane', 'fix', '--slug', 'notes', '--request', 'Save order notes');
  const [id] = readdirSync(join(m.store, 'tasks'));
  const file = join(m.store, 'tasks', id, 'task.json');
  const legacy = JSON.parse(readFileSync(file, 'utf8'));
  delete legacy.rev;
  for (const attempt of legacy.attempts) { delete attempt.rev; delete attempt.held; }
  legacy.writer = `${hostname()}:${realpathSync(a)}`;
  writeFileSync(file, JSON.stringify(legacy));
  m.run(a, 'done', 'Diagnose');
  assert.match(readFileSync(join(m.store, 'tasks', id, 'blobs', taskOf(m).files['oneshot.md']), 'utf8'), /^- \[x\] Diagnose$/m);
});
