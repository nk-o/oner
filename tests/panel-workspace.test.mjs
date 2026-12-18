import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const read = (env) => JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e',
  "import { workspace, workspaceRoot } from './panel/workspace.mjs'; console.log(JSON.stringify({ ...workspace(), root: workspaceRoot() }))"], { env }));

function home(t) {
  const root = mkdtempSync(join(tmpdir(), 'panel-workspace-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const env = { ...process.env, HOME: root };
  delete env.ONER_WORKSPACE;
  delete env.XDG_DATA_HOME;
  return { root, env };
}

test('personal data lives in ~/.oner/workspace by default', (t) => {
  const { root, env } = home(t);
  const result = read(env);
  assert.equal(result.path, '~/.oner/workspace');
  assert.equal(result.root, join(root, '.oner/workspace'));
});

test('a legacy workspace is read where it is and never moved', (t) => {
  const { root, env } = home(t);
  mkdirSync(join(root, '.local/share/oner/workspace'), { recursive: true });
  assert.equal(read(env).path, '~/.local/share/oner/workspace');
  assert.equal(existsSync(join(root, '.oner/workspace')), false);
});

test('two different workspaces at both locations are refused, a link between them is one', (t) => {
  const { root, env } = home(t);
  mkdirSync(join(root, '.local/share/oner/workspace'), { recursive: true });
  mkdirSync(join(root, '.oner/workspace'), { recursive: true });
  assert.throws(() => read(env));
  rmSync(join(root, '.local/share/oner/workspace'), { recursive: true });
  symlinkSync(join(root, '.oner/workspace'), join(root, '.local/share/oner/workspace'), 'dir');
  assert.equal(read(env).path, '~/.oner/workspace');
});

test('ONER_WORKSPACE and XDG_DATA_HOME choose the workspace', (t) => {
  const { root, env } = home(t);
  assert.equal(read({ ...env, XDG_DATA_HOME: join(root, 'data') }).root, join(root, 'data/oner/workspace'));
  assert.equal(read({ ...env, XDG_DATA_HOME: join(root, 'data'), ONER_WORKSPACE: join(root, 'w') }).root, join(root, 'w'));
});
