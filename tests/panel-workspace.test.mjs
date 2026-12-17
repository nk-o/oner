import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { workspace } from '../panel/workspace.mjs';

function fixture(t) {
  const previous = process.env.ONER_WORKSPACE;
  const root = mkdtempSync(join(tmpdir(), 'panel-workspace-'));
  process.env.ONER_WORKSPACE = root;
  t.after(() => {
    if (previous === undefined) delete process.env.ONER_WORKSPACE;
    else process.env.ONER_WORKSPACE = previous;
    rmSync(root, { recursive: true, force: true });
  });
  return (path, record) => {
    const file = join(root, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify(record));
    return file;
  };
}

test('open runs show without their logs or history', (t) => {
  const put = fixture(t);
  for (const status of ['running', 'waiting', 'done']) {
    put('tasks/' + status + '/task.json', {
      state: status === 'done' ? 'archived' : 'open', status, repo: 'file:/private/source',
      branch: 'fix/' + status, goal: 'Personal request', attempts: [{ checkout: '/private/source' }],
    });
  }
  const result = workspace();
  assert.deepEqual(result.runs.map((r) => r.branch).sort(), ['fix/running', 'fix/waiting']);
  assert.doesNotMatch(JSON.stringify(result), /private\/source|Personal request/);
});

test('one damaged record keeps readable runs visible and marks the list incomplete', (t) => {
  const put = fixture(t);
  put('tasks/local/task.json', { state: 'open', status: 'waiting', branch: 'notes' });
  writeFileSync(put('tasks/broken/task.json', {}), '{');
  const result = workspace();
  assert.equal(result.runs?.[0].branch, 'notes');
  assert.equal(result.incomplete, true);
});

test('a file in place of the run directory is a read error', (t) => {
  const put = fixture(t);
  put('tasks', {});
  assert.equal(workspace().incomplete, true);
});

test('a disconnected workspace volume is unavailable, not empty', (t) => {
  fixture(t);
  const link = join(process.env.ONER_WORKSPACE, 'offline');
  symlinkSync('missing-volume', link, 'dir');
  process.env.ONER_WORKSPACE = link;
  assert.throws(() => workspace(), /ENOENT/);
});

test('reading a legacy workspace leaves it in place until the CLI upgrades it', (t) => {
  const put = fixture(t);
  const old = '.local/share/oner/workspace';
  put(old + '/tasks/run/task.json', { state: 'open', status: 'running', branch: 'notes' });
  const env = { ...process.env, HOME: process.env.ONER_WORKSPACE, XDG_DATA_HOME: '' };
  delete env.ONER_WORKSPACE;
  const script = "import { workspace } from './panel/workspace.mjs'; console.log(JSON.stringify(workspace()))";
  const result = JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', script], { env }));
  assert.equal(result.runs[0].branch, 'notes');
  assert.equal(result.path, '~/' + old);
  assert.equal(existsSync(join(env.HOME, '.oner/workspace')), false);
});
