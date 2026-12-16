import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../skills/oneshot/run.mjs', import.meta.url));
const limit = 'Finish: required work only.\n';

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'finish work '));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const cwd = join(root, 'repo');
  mkdirSync(cwd);
  const env = { ...process.env, ONER_WORKSPACE: join(root, 'workspace') };
  const options = { cwd, env, encoding: 'utf8' };
  const git = (...args) => execFileSync('git', args, options);
  git('init', '-q', '-b', 'fix/example');
  git('-c', 'user.name=Fixture', '-c', 'user.email=test@example.test', 'commit', '-qm', 'Fixture', '--allow-empty');
  const run = (...args) => execFileSync(script, args, options);
  const inbox = join(cwd, 'root inbox.md');
  writeFileSync(inbox, '');
  const log = run('open', '--lane', 'fix', '--slug', 'example', '--inbox', inbox).split('\n')[0];
  const send = (text) => appendFileSync(inbox, text);
  const read = () => readFileSync(log, 'utf8');
  return { run, send, read, log, inbox, options, git };
}

test('nested QA sees finish while its stage and coordinator wait, without consuming their mail', (t) => {
  const { run, send, read, log, options, git } = fixture(t);
  run('status', 'series');
  git('switch', '-qc', 'stage/example');
  const stage = run('open', '--lane', 'feature', '--slug', 'stage').split('\n')[0];
  writeFileSync(stage, readFileSync(stage, 'utf8').replace('Status. running', 'Status. waiting\nSeries. ' + dirname(log) + ' stage first'));
  const before = [read(), readFileSync(stage, 'utf8')];
  const qa = () => execFileSync(script, ['inbox', '--check', '--log', log], { ...options, cwd: tmpdir() });
  send('Please finish the report\nfinish\n');
  assert.equal(qa(), limit);
  assert.equal(qa(), limit);
  assert.deepEqual([read(), readFileSync(stage, 'utf8')], before);
  assert.equal(run('inbox'), limit);
  assert.match(run('next'), /^Finish: required work only\./);
  assert.match(run('inbox', '--log', log), /Inbox: Please finish the report\nInbox: finish\n/);
});

test('finish remains visible after restart, repeated delivery and a recorded outcome', (t) => {
  const { run, send, read, inbox, log } = fixture(t);
  send('finish\nfinish\n');
  assert.equal(run('inbox', '--seen', '2'), limit);
  assert.equal(run('inbox'), limit);
  assert.equal(read().match(/^- \[ \] finish$/gm)?.length, 1);
  run('request', '--tick', '1', 'required checks passed');
  send('finish\n');
  assert.match(run('done', 'Diagnose'), /Finish: required work only\./);
  assert.doesNotMatch(read(), /^- \[ \] finish$/m);
  rmSync(inbox);
  assert.equal(run('inbox', '--check', '--log', log), limit);
  assert.match(run('next'), /^Finish: required work only\./);
});

test('a missing inbox cannot clear a delegate to start optional work', (t) => {
  const { inbox, log, options } = fixture(t);
  rmSync(inbox);
  const result = spawnSync(script, ['inbox', '--check', '--log', log], options);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /ENOENT/);
  assert.equal(result.stdout, '');
});

test('hold, cancel and ordinary prose do not issue finish', (t) => {
  const { run, send, log } = fixture(t);
  send('Please finish the report\nhold\ncancel\n');
  assert.equal(run('inbox', '--check', '--log', log), 'No finish request.\n');
  assert.equal(run('inbox'), 'Inbox: Please finish the report\nInbox: hold\nInbox: cancel\n');
});

test('all pairs of finish, ordinary mail and resumed reads agree with the delegate', (t) => {
  const { run, send, log, inbox, read } = fixture(t);
  const start = read();
  const events = [' FINISH \r\n', 'finish the report\n', 'resume'];
  for (const first of events) for (const second of events) {
    writeFileSync(log, start);
    writeFileSync(inbox, '');
    let expected = 'No finish request.\n';
    for (const event of [first, second]) {
      if (event === 'resume') run('inbox');
      else send(event);
      if (event === events[0]) expected = limit;
      assert.equal(run('inbox', '--check', '--log', log), expected);
    }
  }
});

test('only an inbox control limits work, including after a prose request is ticked', (t) => {
  const { run, send, log } = fixture(t);
  run('request', 'Finish\nthe examples');
  assert.equal(run('inbox'), '');
  send('finish — include the optional examples\n');
  run('inbox');
  run('request', '--tick', '2', 'answered');
  assert.equal(run('inbox', '--check', '--log', log), 'No finish request.\n');
});

test('checking finish leaves an existing Oner source checkout untouched', (t) => {
  const { options, log } = fixture(t);
  const home = dirname(options.cwd);
  const source = join(home, '.oner');
  execFileSync('git', ['init', '-q', source], options);
  const exclude = join(source, '.git/info/exclude');
  writeFileSync(exclude, 'existing\n');
  const workspace = join(source, 'workspace');
  const env = { ...options.env, HOME: home, ONER_WORKSPACE: undefined, XDG_DATA_HOME: undefined };
  const path = log.replace(options.env.ONER_WORKSPACE, workspace);
  renameSync(options.env.ONER_WORKSPACE, workspace);
  assert.equal(execFileSync(script, ['inbox', '--check', '--log', path], { ...options, env }), 'No finish request.\n');
  assert.equal(readFileSync(exclude, 'utf8'), 'existing\n');
});

test('older runs retain their recorded finish after the inbox is retired', (t) => {
  const { run, send, log, inbox, read } = fixture(t);
  send('finish\n');
  run('inbox');
  run('request', '--tick', '1', 'required checks passed');
  writeFileSync(log, read().replace('Finish. requested\n', ''));
  rmSync(inbox);
  assert.equal(run('inbox'), limit);
  assert.equal(run('inbox', '--check', '--log', log), limit);
});

test('a read-only check can use legacy state and refuses two distinct workspaces', (t) => {
  const { options, log, send } = fixture(t);
  const home = dirname(options.cwd);
  const legacy = join(home, '.local/share/oner/workspace');
  const current = join(home, '.oner/workspace');
  mkdirSync(dirname(legacy), { recursive: true });
  renameSync(options.env.ONER_WORKSPACE, legacy);
  const env = { ...options.env, HOME: home, ONER_WORKSPACE: undefined, XDG_DATA_HOME: undefined };
  const path = log.replace(options.env.ONER_WORKSPACE, legacy);
  const args = ['inbox', '--check', '--log', path];
  send('finish\n');
  assert.equal(execFileSync(script, args, { ...options, env }), limit);
  mkdirSync(current, { recursive: true });
  assert.match(spawnSync(script, args, { ...options, env }).stderr, /conflicting paths/);
});
