import assert from 'node:assert/strict';
import { execFile, execFileSync, spawnSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { test } from 'node:test';
import { promisify } from 'node:util';

const run = promisify(execFile);
const source = resolve('.');
const workspace = join(source, 'skills/oneshot/workspace.mjs');

function fixture(t) {
  const home = mkdtempSync(join(tmpdir(), 'oner-home-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const env = { ...process.env, HOME: home };
  for (const key of ['ONER_CONFIG', 'ONER_WORKSPACE', 'XDG_DATA_HOME']) delete env[key];
  const data = join(home, '.oner');
  const old = join(home, '.local', 'share', 'oner', 'workspace');
  const current = join(data, 'workspace');
  const where = (overrides = {}) => execFileSync(process.execPath, [workspace, 'where'], { env: { ...env, ...overrides }, encoding: 'utf8' }).trim();
  return { home, env, data, old, current, where };
}

function write(file, contents) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, contents);
}

function settings(repo, env) {
  const module = new URL('../build/config.mjs', import.meta.url).href;
  return JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e',
    `import { readConfig, loadConfig } from ${JSON.stringify(module)};
     const repo = process.argv[1];
     const { file, raw } = readConfig(repo);
     const config = loadConfig(repo);
     console.log(JSON.stringify({ file, raw, target: config.targets.codex.dir }));`, repo], { env, encoding: 'utf8' }));
}

test('Oner resolves the fresh workspace in its home and honors both explicit overrides', (t) => {
  const f = fixture(t);
  assert.equal(f.where(), f.current);
  assert.equal(existsSync(f.data), false);
  const xdg = join(f.home, 'xdg');
  assert.equal(f.where({ XDG_DATA_HOME: xdg }), join(xdg, 'oner', 'workspace'));
  assert.equal(f.where({ XDG_DATA_HOME: xdg, ONER_WORKSPACE: f.old }), f.old);
});

test('concurrent workspace commands move every record once and preserve the old path', async (t) => {
  const f = fixture(t);
  const records = ['tasks/open/task.json', 'tasks/archived/task.json', 'team/pending/operation.json', 'team/repo/README.md'];
  for (const file of records) write(join(f.old, file), file);
  execFileSync('git', ['init', '-q', join(f.old, 'team/repo')]);
  const before = statSync(f.old);
  const results = await Promise.all(Array.from({ length: 8 }, () => run(process.execPath, [workspace, 'where'], { env: f.env })));
  for (const result of results) assert.equal(result.stdout.trim(), f.current);
  assert.equal(statSync(f.current).ino, before.ino);
  assert.equal(readlinkSync(f.old), f.current);
  assert.equal(f.where(), f.current);
  for (const file of records) assert.equal(readFileSync(join(f.current, file), 'utf8'), file);
  assert.equal(execFileSync('git', ['-C', join(f.current, 'team/repo'), 'rev-parse', '--is-inside-work-tree'], { encoding: 'utf8' }).trim(), 'true');
  write(join(f.old, 'team/pending/legacy-client.json'), 'legacy write');
  assert.equal(readFileSync(join(f.current, 'team/pending/legacy-client.json'), 'utf8'), 'legacy write');
});

test('workspace migration completes an interrupted move and keeps both directories on conflict', (t) => {
  const f = fixture(t);
  write(join(f.old, 'record'), 'legacy data');
  const inode = lstatSync(f.old, { bigint: true });
  write(join(f.data, '.oner/workspace-migration'), `${inode.dev}:${inode.ino}`);
  execFileSync('git', ['init', '-q', f.data]);
  renameSync(f.old, f.current);
  assert.equal(f.where(), f.current);
  assert.equal(readFileSync(join(f.old, 'record'), 'utf8'), 'legacy data');
  assert.equal(existsSync(join(f.data, '.oner/workspace-migration')), false);
  execFileSync('git', ['-C', f.data, 'check-ignore', '-q', 'workspace/record']);

  rmSync(f.old);
  write(join(f.old, 'record'), 'new legacy write');
  const result = spawnSync(process.execPath, [workspace, 'where'], { env: f.env, encoding: 'utf8' });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Workspace migration found conflicting paths/);
  assert.equal(readFileSync(join(f.old, 'record'), 'utf8'), 'new legacy write');
  assert.equal(readFileSync(join(f.current, 'record'), 'utf8'), 'legacy data');
  const listing = spawnSync(process.execPath, [workspace, 'list'], { env: f.env, encoding: 'utf8' });
  assert.notEqual(listing.status, 0);
  assert.match(listing.stderr, /Workspace migration found conflicting paths/);
});

test('a symlinked legacy workspace stays on its existing storage', (t) => {
  const f = fixture(t);
  const disk = join(f.home, 'mounted-disk', 'workspace');
  write(join(disk, 'record'), 'legacy data');
  mkdirSync(dirname(f.old), { recursive: true });
  symlinkSync(disk, f.old, 'dir');
  assert.equal(f.where(), f.current);
  assert.equal(f.where(), f.current);
  assert.equal(readlinkSync(f.old), disk);
  assert.equal(readFileSync(join(f.current, 'record'), 'utf8'), 'legacy data');
  assert.equal(statSync(f.current).ino, statSync(disk).ino);
});

test('the default workspace can be created again after the migrated directory is removed', (t) => {
  const f = fixture(t);
  write(join(f.old, 'record'), 'legacy data');
  assert.equal(f.where(), f.current);
  const inode = statSync(f.current, { bigint: true });
  const journal = join(f.data, '.oner/workspace-migration');
  write(journal, `${inode.dev}:${inode.ino}`);
  rmSync(f.current, { recursive: true });
  assert.equal(f.where(), f.current);
  assert.equal(existsSync(journal), false);
  rmSync(f.old);
  assert.equal(f.where(), f.current);
});

test('settings import preserves the source and honors an existing central config and explicit overrides', (t) => {
  const f = fixture(t);
  const repo = join(f.home, 'source');
  const legacy = join(repo, 'config.json');
  const config = join(f.data, 'config.json');
  const original = '{"$schema":"./config.schema.json","language":"Russian","targets":{"codex":{"dir":"custom"}}}';
  write(legacy, original);
  const first = settings(repo, f.env);
  assert.equal(first.file, config);
  assert.equal(first.raw.language, 'Russian');
  assert.equal(first.raw.$schema, relative(f.data, join(repo, 'config.schema.json')));
  assert.equal(first.target, join(repo, 'custom'));
  assert.equal(statSync(config).mode & 0o777, 0o600);
  assert.equal(readFileSync(legacy, 'utf8'), original);
  write(config, '{"language":"English"}');
  assert.equal(settings(repo, f.env).raw.language, 'English');
  assert.equal(settings(repo, { ...f.env, ONER_CONFIG: legacy }).raw.language, 'Russian');
  const git = (...args) => execFileSync('git', ['-C', repo, ...args], { env: f.env, stdio: 'pipe' });
  git('init', '-q', '--separate-git-dir', join(f.home, 'git-metadata'));
  assert.equal(settings(repo, f.env).file, config);
  git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', 'commit', '-q', '--allow-empty', '-m', 'Initialize');
  const worktree = join(f.home, 'worktree');
  git('worktree', 'add', '-q', '--detach', worktree, 'HEAD');
  const local = join(worktree, 'config.json');
  write(local, original);
  assert.equal(settings(worktree, f.env).file, local);
  assert.equal(settings(worktree, f.env).raw.language, 'Russian');
});

test('data paths stay ignored and usable when the home is an existing source checkout', (t) => {
  const f = fixture(t);
  execFileSync('git', ['init', '-q', f.data]);
  write(join(f.old, 'record'), 'legacy');
  write(join(f.data, '.gitignore'), '.oner/\nconfig.json\n');
  write(join(f.data, 'config.json'), '{"language":"Russian"}');
  assert.equal(f.where(), f.current);
  assert.equal(settings(f.data, f.env).raw.language, 'Russian');
  execFileSync('git', ['-C', f.data, 'check-ignore', '-q', 'workspace/record']);
  execFileSync('git', ['-C', f.data, 'check-ignore', '-q', 'config.json']);
  const staged = execFileSync('git', ['-C', f.data, 'add', '-n', '-A'], { encoding: 'utf8' });
  assert.doesNotMatch(staged, /workspace|config\.json/);
  assert.equal(readFileSync(join(f.current, 'record'), 'utf8'), 'legacy');
});

test('an automatic build from a disposable checkout leaves installed settings alone', (t) => {
  const f = fixture(t);
  const repo = join(f.home, 'disposable');
  const original = '{"language":"Russian"}';
  write(join(repo, 'config.json'), original);
  const module = new URL('../build/install.mjs', import.meta.url).href;
  const result = execFileSync(process.execPath, ['--input-type=module', '-e',
    `import { build } from ${JSON.stringify(module)};
     console.log(JSON.stringify(build(process.argv[1], undefined, { auto: true }))); `, repo],
  { env: f.env, encoding: 'utf8' });
  assert.deepEqual(JSON.parse(result), []);
  assert.equal(existsSync(f.data), false);
  assert.equal(readFileSync(join(repo, 'config.json'), 'utf8'), original);
});
