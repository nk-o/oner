import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, test } from 'node:test';

const tidy = resolve('skills/dev-tidy/dev-tidy');
const cleanups = [];
afterEach(() => { for (const clean of cleanups.splice(0)) clean(); });

function fixture() {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'tidy stores ')));
  cleanups.push(() => rmSync(home, { recursive: true, force: true }));
  mkdirSync(join(home, 'bin')); mkdirSync(join(home, 'tmp')); mkdirSync(join(home, 'work'));
  const env = { ...process.env, HOME: home, TMPDIR: join(home, 'tmp'), PATH: `${join(home, 'bin')}:${process.env.PATH}`,
    ONER_WORKSPACE: join(home, 'workspace'), DEV_TIDY_T3_HOME: join(home, '.t3'), PYTHONDONTWRITEBYTECODE: '1' };
  delete env.WP_ENV_HOME;
  const run = (...args) => spawnSync('bash', [tidy, ...args], { cwd: home, env, encoding: 'utf8', timeout: 60000 });
  return { home, env, run };
}

const python = (script, ...args) => {
  const result = spawnSync('python3', ['-c', script, ...args], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout;
};

function stack(f, letter, projectRoot) {
  const id = letter.repeat(64); const dir = join(f.home, '.supabase/stacks', id);
  mkdirSync(join(dir, 'data/db'), { recursive: true });
  writeFileSync(join(dir, 'data/db/rows'), 'local rows');
  writeFileSync(join(dir, 'owner.lock'), '');
  if (projectRoot) writeFileSync(join(dir, 'state.json'), JSON.stringify({ identity: { projectRoot } }));
  return { id, dir };
}
const onlySupabase = ['--skip-git', '--skip-turbo', '--skip-docker', '--skip-wp-env', '--kept'];

test('Supabase cleanup removes a stack without its project and releases only its ports', () => {
  const f = fixture();
  const gone = stack(f, 'a', join(f.home, 'work/deleted/apps/web'));
  const live = stack(f, 'b', join(f.home, 'work'));
  const unmounted = stack(f, 'c', '/Volumes/tidy-fixture-disk/project');
  const linkless = stack(f, 'e', join(f.home, 'disk/project')); symlinkSync('/Volumes/tidy-fixture-disk', join(f.home, 'disk'));
  const unreadable = stack(f, 'd');
  const ports = join(f.home, '.supabase/ports.sqlite');
  python(`import sqlite3,sys
c=sqlite3.connect(sys.argv[1]);c.execute('CREATE TABLE reservation (port INTEGER, state_root TEXT, stack_id TEXT)')
c.executemany('INSERT INTO reservation VALUES (?,?,?)',[(1001,sys.argv[2],sys.argv[3]),(1002,sys.argv[2],sys.argv[4])]);c.commit()`, ports, join(f.home, '.supabase/stacks'), gone.id, live.id);
  const dry = f.run(...onlySupabase);
  assert.equal(dry.status, 0, dry.stderr); assert.match(dry.stdout, /Supabase stacks: 1, .*Apply: false/); assert.ok(existsSync(gone.dir));
  const skipped = f.run('--yes', '--skip-supabase', ...onlySupabase);
  assert.equal(skipped.status, 0, skipped.stderr); assert.ok(existsSync(gone.dir));
  const held = f.run('--yes', '--keep', gone.dir, ...onlySupabase);
  assert.equal(held.status, 0, held.stderr); assert.ok(existsSync(gone.dir));
  const applied = f.run('--yes', ...onlySupabase);
  assert.equal(applied.status, 0, applied.stderr + applied.stdout);
  assert.equal(existsSync(gone.dir), false);
  for (const kept of [live, unmounted, linkless, unreadable]) assert.equal(readFileSync(join(kept.dir, 'data/db/rows'), 'utf8'), 'local rows');
  assert.equal(python("import sqlite3,sys;print(sqlite3.connect(sys.argv[1]).execute('SELECT port FROM reservation').fetchall())", ports).trim(), '[(1002,)]');
});

test('Supabase cleanup keeps a stack whose database still runs', () => {
  const f = fixture(); const { dir } = stack(f, 'a', join(f.home, 'work/deleted'));
  const child = spawn(process.execPath, ['-e', 'setInterval(()=>{},1000)'], { stdio: 'ignore' });
  cleanups.push(() => child.kill('SIGKILL'));
  writeFileSync(join(dir, 'data/db/postmaster.pid'), `${child.pid}\n`);
  const result = f.run('--yes', ...onlySupabase);
  assert.equal(result.status, 0, result.stderr); assert.match(result.stdout, /still running/);
  assert.ok(existsSync(join(dir, 'data/db/rows')));
});

test('Supabase cleanup finishes a stack that an earlier run left half removed', () => {
  const f = fixture(); const { dir } = stack(f, 'a', join(f.home, 'work/deleted'));
  writeFileSync(join(f.home, '.supabase/ports.sqlite'), 'not a database');
  const failed = f.run('--yes', ...onlySupabase);
  assert.equal(failed.status, 1); assert.match(failed.stdout, /could not remove/); assert.ok(existsSync(join(dir, 'state.json')));
  rmSync(join(f.home, '.supabase/ports.sqlite')); rmSync(join(dir, 'data'), { recursive: true });
  assert.equal(f.run('--yes', ...onlySupabase).status, 0); assert.equal(existsSync(dir), false);
});

test('a folder deleted from a disk counts as gone only while that disk is mounted', () => {
  const result = python(`import sys
sys.dont_write_bytecode=True;sys.path.insert(0,'skills/dev-tidy')
import os,project_gone as m
from pathlib import Path
base=Path(sys.argv[1]);m.MOUNTS=[base/'Volumes'];(base/'Volumes/Disk').mkdir(parents=True)
def ask(path):
 try: return m.project_gone(path)
 except ValueError: return 'kept'
app=base/'Volumes/Disk/app';real=os.path.ismount
print(ask(app), ask(base/'Volumes/Absent/app'), ask(Path('/tidy-fixture-absent/app')))
os.path.ismount=lambda p: Path(p)==base/'Volumes/Disk' or real(p)
print(ask(app), ask(base/'Volumes/Absent/app'))`, fixture().home);
  assert.equal(result, 'kept kept kept\nTrue kept\n');
});

function docker(f, volumes) {
  const state = join(f.home, 'docker.json'); writeFileSync(state, JSON.stringify(volumes));
  writeFileSync(join(f.home, 'bin/docker'), `#!${process.execPath}
const fs = require('node:fs'); const path = ${JSON.stringify(state)};
let s = JSON.parse(fs.readFileSync(path)); const a = process.argv.slice(2);
if (a[0] === 'volume' && a[1] === 'ls') console.log(s.filter(v => !a.includes('dangling=true') || !v.attached).map(v => v.Name).join('\\n'));
if (a[0] === 'volume' && a[1] === 'inspect') console.log(JSON.stringify(s.filter(v => a.includes(v.Name))));
if (a[0] === 'volume' && a[1] === 'rm') fs.writeFileSync(path, JSON.stringify(s.filter(v => v.Name !== a[2])));
`, { mode: 0o755 });
  return () => JSON.parse(readFileSync(state)).map(v => v.Name).sort();
}
const hash = path => createHash('md5').update(path).digest('hex').slice(0, 8);
const compose = project => ({ 'com.docker.compose.project': project });
const onlyVolumes = ['--reclaim-volumes', '--skip-git', '--skip-turbo', '--skip-supabase'];

test('Docker cleanup removes unattached volumes nothing can use and keeps the rest', () => {
  const f = fixture();
  const project = join(f.home, 'work/plugin'); mkdirSync(project);
  const live = `wp-env-plugin-${hash(join(project, '.wp-env.json'))}`;
  const gone = `wp-env-plugin-${hash(join(f.home, 'work/deleted/.wp-env.json'))}`;
  const cloud = join(f.home, 'Library/CloudStorage/Drive'); mkdirSync(join(cloud, 'shop'), { recursive: true });
  symlinkSync(cloud, join(f.home, 'Drive'));
  const linked = `wp-env-shop-${hash(join(cloud, 'shop/.wp-env.json'))}`;
  const runtime = `wp-env-other-${hash(join(f.home, 'work/other/.wp-env.json'))}`;
  mkdirSync(join(f.home, '.wp-env-second', runtime), { recursive: true });
  const read = docker(f, [
    { Name: 'a'.repeat(64), Labels: { 'com.docker.volume.anonymous': '' } },
    { Name: 'b'.repeat(64), Labels: { 'com.docker.volume.anonymous': '' }, attached: true },
    { Name: 'd'.repeat(64), Labels: null },
    { Name: 'c'.repeat(64), Labels: compose('shop') },
    { Name: 'shop_database', Labels: null },
    { Name: `${live}_mysql`, Labels: compose(live) },
    { Name: `${linked}_mysql`, Labels: compose(linked) },
    { Name: `${gone}_mysql`, Labels: compose(gone) },
    { Name: `${runtime}_mysql`, Labels: compose(runtime) },
  ]);
  const before = read();
  const dry = f.run(...onlyVolumes); assert.equal(dry.status, 0, dry.stderr); assert.deepEqual(read(), before);
  const normal = f.run('--yes', '--skip-git', '--skip-turbo', '--skip-supabase'); assert.equal(normal.status, 0, normal.stderr); assert.deepEqual(read(), before);
  const stop = f.run('--yes', '--stop-wp-env', ...onlyVolumes); assert.equal(stop.status, 1); assert.deepEqual(read(), before);
  const applied = f.run('--yes', ...onlyVolumes); assert.equal(applied.status, 0, applied.stderr + applied.stdout);
  assert.deepEqual(read(), ['b'.repeat(64), 'c'.repeat(64), 'd'.repeat(64), 'shop_database', `${live}_mysql`, `${linked}_mysql`, `${runtime}_mysql`].sort());
});

test('Docker cleanup keeps wp-env volumes when the project search is refused', () => {
  const f = fixture(); const gone = 'wp-env-plugin-00000000';
  const read = docker(f, [{ Name: `${gone}_mysql`, Labels: compose(gone) }]);
  writeFileSync(join(f.home, 'bin/find'), '#!/bin/sh\necho "find: /private: Operation not permitted" >&2\nexit 1\n', { mode: 0o755 });
  const result = f.run('--yes', ...onlyVolumes);
  assert.equal(result.status, 1); assert.deepEqual(read(), [`${gone}_mysql`]);
});

test('wp-env cleanup covers additional runtime homes and respects an explicit one', () => {
  const f = fixture(); docker(f, []);
  const make = (home, source) => {
    const dir = join(f.home, home, 'wp-env-plugin'); mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'docker-compose.yml'), `volumes:\n  - '${source}:/var/www/html/wp-content/plugins/plugin'\n`);
    return dir;
  };
  const orphan = make('.wp-env-second', join(f.home, 'work/deleted')); const live = make('.wp-env-third', join(f.home, 'work'));
  const unmounted = make('.wp-env-fourth', '/Volumes/tidy-fixture-disk/plugin');
  const args = ['--yes', '--skip-git', '--skip-turbo', '--skip-docker', '--skip-supabase'];
  const explicit = spawnSync('bash', [tidy, ...args], { env: { ...f.env, WP_ENV_HOME: join(f.home, '.wp-env') }, encoding: 'utf8' });
  assert.equal(explicit.status, 0, explicit.stderr); assert.ok(existsSync(orphan));
  const result = f.run(...args); assert.equal(result.status, 0, result.stderr);
  assert.equal(existsSync(orphan), false); assert.ok(existsSync(live)); assert.ok(existsSync(unmounted));
});
