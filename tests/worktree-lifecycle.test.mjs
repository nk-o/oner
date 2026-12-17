import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, symlinkSync, utimesSync, writeFileSync, existsSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
import { afterEach, test } from 'node:test';
import netModule from 'node:net';
import { createHash } from 'node:crypto';
import { stateFor } from './project-state-fixture.mjs';
import { OLD } from '../skills/oneshot/migrate.mjs';

const wt = resolve('skills/worktree/wt.sh');
const tidy = resolve('skills/dev-tidy/dev-tidy');
const git = execFileSync('which', ['git'], { encoding: 'utf8' }).trim();
const fixtures = [];
const children = [];
afterEach(async () => {
  for (const child of children.splice(0)) {
    if (child.exitCode === null && child.signalCode === null) {
      const stopped = new Promise(resolvePromise => child.once('exit', resolvePromise));
      child.kill('SIGKILL');
      await stopped;
    }
  }
  for (const root of fixtures.splice(0)) rmSync(root, { recursive: true, force: true });
});

function server(cwd, port = 0) {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(process.execPath, ['-e', `require('http').createServer((q,s)=>s.end('fixture')).listen(${port},'127.0.0.1',function(){console.log(this.address().port)})`], { cwd, stdio: ['ignore', 'pipe', 'pipe'] });
    children.push(child);
    child.once('error', reject);
    child.stderr.on('data', data => reject(new Error(String(data))));
    child.stdout.once('data', data => resolvePromise({ child, port: Number(String(data).trim()) }));
  });
}

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'port lifecycle '));
  fixtures.push(root);
  const repo = join(root, 'repo');
  const bin = join(root, 'bin');
  mkdirSync(repo); mkdirSync(bin);
  const runGit = (...args) => execFileSync(git, ['-C', repo, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  runGit('init', '-q', '-b', 'main');
  runGit('config', 'user.email', 'fixture@example.test');
  runGit('config', 'user.name', 'Fixture');
  writeFileSync(join(repo, '.gitignore'), '.claude/launch.json\n.claude/worktrees/\n');
  mkdirSync(join(repo, '.claude'));
  writeFileSync(join(repo, '.claude/worktree.json'), JSON.stringify({ servers: [{ name: 'web', command: 'node server.mjs --port {port}', portRange: [38101, 38110] }] }));
  writeFileSync(join(repo, 'content'), 'initial\n');
  runGit('add', '.'); runGit('commit', '-qm', 'Initialize fixture');
  const sha = runGit('rev-parse', 'HEAD');
  runGit('remote', 'add', 'origin', 'https://github.com/fixture/project.git');
  runGit('update-ref', 'refs/remotes/origin/main', sha);
  runGit('symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main');
  writeFileSync(join(bin, 'git'), `#!/bin/sh\nfor arg in "$@"; do [ "$arg" = fetch ] && exit 0; done\nexec '${git}' "$@"\n`, { mode: 0o755 });
  writeFileSync(join(bin, 'gh'), '#!/bin/sh\n[ "${FAIL_GH:-}" = 1 ] && exit 1\nprintf "feature\\t%s\\t%s\\n" "$FIXTURE_SHA" "${FIXTURE_STATE:-MERGED}"\n', { mode: 0o755 });
  const env = { ...process.env, HOME: root, ONER_WORKSPACE: join(root, 'workspace'), PATH: `${bin}:${process.env.PATH}`, FIXTURE_SHA: sha,
    DEV_TIDY_CLAUDE_SESSIONS: join(root, 'sessions'), DEV_TIDY_CODEX_HOME: join(root, 'codex'), DEV_TIDY_T3_HOME: join(root, 't3') };
  const worktree = (name) => { const dir = join(repo, '.claude/worktrees', name); runGit('worktree', 'add', '-qb', name, dir); return dir; };
  const launch = (dir, port = 38101) => { mkdirSync(join(dir, '.claude'), { recursive: true }); writeFileSync(join(dir, '.claude/launch.json'), JSON.stringify({ version: '0.0.1', configurations: [{ name: 'web', runtimeExecutable: 'node', runtimeArgs: ['server.mjs', '--port', String(port)], port }] })); };
  const run = (script, args, cwd = repo, extraEnv = {}) => spawnSync('bash', [script, ...args], { cwd, env: { ...env, ...extraEnv }, encoding: 'utf8', timeout: 30000 });
  return { root, repo, env, sha, runGit, worktree, launch, run };
}

function t3State(f, dir, { settled = true, running = false, session = false, custom = false, subagent = false, shared = false, enclosing = null } = {}) {
  const userdata = join(f.env.DEV_TIDY_T3_HOME, 'userdata');
  mkdirSync(userdata, { recursive: true });
  writeFileSync(join(userdata, 'settings.json'), JSON.stringify(custom ? { worktreesDirectory: join(f.root, 'custom-checkouts') } : {}));
  const thread = { id: 'thread', projectId: 'project', branch: 'feature', worktreePath: dir,
    deletedAt: null, archivedAt: null, settledAt: settled ? '2026-01-01T00:00:00Z' : null,
    lineage: { parentThreadId: null, relationshipToParent: null } };
  const threads = [thread];
  if (enclosing) threads.push({ ...thread, id: 'enclosing', worktreePath: enclosing });
  if (subagent) threads.push({ ...thread, id: 'child', settledAt: null, lineage: { parentThreadId: 'thread', relationshipToParent: 'subagent' } });
  if (shared) threads.push({ ...thread, id: 'independent', settledAt: null });
  const result = spawnSync('python3', ['-c', `
import sqlite3,sys,json
data=json.load(sys.stdin)
c=sqlite3.connect(sys.argv[1])
c.execute('CREATE TABLE IF NOT EXISTS projection_projects (project_id TEXT, workspace_root TEXT)')
c.execute('DELETE FROM projection_projects')
c.execute('INSERT INTO projection_projects VALUES (?,?)',('project',data['repo']))
c.execute('CREATE TABLE IF NOT EXISTS orchestration_v2_projection_threads (payload_json TEXT)')
c.execute('DELETE FROM orchestration_v2_projection_threads')
c.executemany('INSERT INTO orchestration_v2_projection_threads VALUES (?)',[(json.dumps(t),) for t in data['threads']])
for table in ['runs','runtime_requests','subagents']:
 c.execute('CREATE TABLE IF NOT EXISTS orchestration_v2_projection_'+table+' (thread_id TEXT, status TEXT)')
 c.execute('DELETE FROM orchestration_v2_projection_'+table)
if data['running']: c.execute("INSERT INTO orchestration_v2_projection_runs VALUES ('thread','running')")
c.execute('CREATE TABLE IF NOT EXISTS orchestration_v2_effect_outbox (thread_id TEXT, status TEXT)')
c.execute('CREATE TABLE IF NOT EXISTS orchestration_v2_projection_provider_sessions (payload_json TEXT, status TEXT)')
c.execute('DELETE FROM orchestration_v2_projection_provider_sessions')
if data['session']: c.execute('INSERT INTO orchestration_v2_projection_provider_sessions VALUES (?,?)',(json.dumps({'cwd':data['dir']}),'ready'))
c.commit()
`, join(userdata, 'statev2.sqlite')], { input: JSON.stringify({ repo: f.repo, dir, threads, running, session }), encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
}

function dockerFixture(f) {
  const home = join(f.root, 'wp-env'); const project = 'wp-env-fixture';
  mkdirSync(join(home, project), { recursive: true });
  const core = join(home, project, 'WordPress'); mkdirSync(core); f.runGit('-C', core, 'init', '-qb', 'main');
  writeFileSync(join(home, project, 'docker-compose.yml'), `services:\n  wordpress:\n    volumes:\n      - '${core}:/var/www/html'\n      - '${f.repo}:/var/www/html/wp-content/plugins/fixture'\n`);
  const statePath = join(f.root, 'docker.json');
  const initial = { running: ['container'], volumes: ['database', 'uploads'], images: [
    { tag: `${project}-wordpress:latest`, id: 'used' },
    { tag: `${project}-cli:latest`, id: 'unused' },
    { tag: 'redis:latest', id: 'redis' },
  ] };
  writeFileSync(statePath, JSON.stringify(initial));
  writeFileSync(join(f.root, 'bin/docker'), `#!${process.execPath}
const fs = require('node:fs');
const path = ${JSON.stringify(statePath)};
const s = JSON.parse(fs.readFileSync(path));
const a = process.argv.slice(2);
const out = x => process.stdout.write(x + '\\n');
const busy = () => require('node:child_process').execFileSync('python3', ['-c', "import sqlite3,sys; c=sqlite3.connect(sys.argv[1]); c.execute(\\"INSERT INTO orchestration_v2_projection_runs VALUES ('thread','running')\\"); c.commit()", s.database]);
if (a[0] === 'info') process.exit(0);
if (a[0] === 'ps' && a.includes('-q') && s.busyAt === 'inventory') busy();
if (a[0] === 'ps') out((a.includes('-q') ? s.running : ['container']).join('\\n'));
if (a[0] === 'inspect') {
  if (s.failInspect) process.exit(1);
  out('sha256:used');
}

if (a[0] === 'images' && a.includes('--format')) {
  const format = a[a.indexOf('--format') + 1];
  if (format.includes('.Tag')) out(s.images.map(i => i.tag + '|' + i.id).join('\\n'));
}
if (a[0] === 'stop') {
  if (s.failStop) { console.error('stop failed'); process.exit(1); }
  s.running = s.running.filter(id => id !== a[1]);
  if (s.busyAt === 'stop') busy();
}
if (a[0] === 'rmi') s.images = s.images.filter(i => i.tag !== a[1]);
if (a[0] === 'volume' && a[1] === 'ls') process.exit(0);
if (['rm', 'volume'].includes(a[0])) { console.error('data deletion forbidden'); process.exit(1); }
fs.writeFileSync(path, JSON.stringify(s));
`, { mode: 0o755 });
  return { home, initial, read: () => JSON.parse(readFileSync(statePath)),
    write: state => writeFileSync(statePath, JSON.stringify(state)) };
}

function purgeFixture(f, runtime = true, project = 'wp-env-fixture') {
  const home = join(f.root, 'purge-home'); const dir = join(home, project);
  if (runtime) {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'docker-compose.yml'), 'services:\n  mysql:\n    image: mariadb:lts\n');
    writeFileSync(join(dir, 'uploads'), 'discarded WordPress uploads');
  }
  const initial = {
    container: [
      { Id: 'wp', Name: '/' + project + '-wordpress-1', Image: 'wp-image', Config: { Labels: { 'com.docker.compose.project': project } }, Mounts: [{ Type: 'volume', Name: 'wp-data' }] },
      { Id: 'other', Name: '/demo-notes', Image: 'other-image', Config: { Labels: null }, Mounts: [{ Type: 'volume', Name: 'other-data' }] },
    ],
    volume: [{ Name: 'wp-data', Labels: { 'com.docker.compose.project': project } }, { Name: 'other-data', Labels: null }],
    image: [
      { Id: 'wp-image', RepoTags: [project + (project.startsWith('wp-env') ? '-' : '_') + 'wordpress:latest'], Config: { Labels: null } },
      { Id: 'other-image', RepoTags: ['redis:latest'], Config: { Labels: null } },
      ...(runtime ? [{ Id: 'mysql-image', RepoTags: ['mariadb:lts'], Config: { Labels: null } }] : []),
    ],
  };
  const file = join(f.root, 'purge.json'); writeFileSync(file, JSON.stringify(initial));
  writeFileSync(join(f.root, 'bin/docker'), `#!${process.execPath}
const fs = require('node:fs');
const file = ${JSON.stringify(file)};
const s = JSON.parse(fs.readFileSync(file));
const [kind, action, ...args] = process.argv.slice(2);
const key = kind === 'volume' ? 'Name' : 'Id';
const out = value => process.stdout.write(value + '\\n');
if (kind === 'info') { out(s.engine || 'fixture-engine'); process.exit(0); }
if (kind === 'buildx' && action === 'version') { process.exit(s.noBuildx ? 1 : 0); }
if (kind === 'buildx' && action === 'imagetools') {
  const reference = args.at(-1);
  fs.appendFileSync(file + '.registry', reference + '\\n');
  if (s.aliasOnRegistry) {
    const { imageId, digest } = s.aliasOnRegistry;
    s.image.find(image => image.Id === imageId).RepoDigests.push(digest);
    delete s.aliasOnRegistry;
    fs.writeFileSync(file, JSON.stringify(s));
  }
  process.exit((s.registryDigests || []).includes(reference) ? 0 : 1);
}
if (s.fail === action || s.fail === kind + '-' + action) { console.error('fixture failure'); process.exit(1); }
if (action === 'ls') out(s[kind].map(x => x[key]).join('\\n'));
else if (action === 'inspect') out(JSON.stringify(s[kind].filter(x => args.includes(x[key]))));
else if (action === 'rm') {
  const id = args.at(-1);
  if (kind === 'image') {
    if (s.retagOnRemove) {
      const { from, to, tag } = s.retagOnRemove;
      s.image.find(x => x.Id === from).RepoTags = [];
      s.image.push({ Id: to, RepoTags: [tag], RepoDigests: [] });
    }
    s.image = s.image.filter(x => {
      if (x.Id === id) return false;
      x.RepoTags = (x.RepoTags || []).filter(tag => tag !== id);
      return x.RepoTags.length > 0;
    });
  } else s[kind] = s[kind].filter(x => x[key] !== id);
  if (kind === 'container' && s.shareAfterRemove) s.container[0].Mounts.push({ Type: 'volume', Name: 'wp-data' });
} else process.exit(2);
fs.writeFileSync(file, JSON.stringify(s));
`, { mode: 0o755 });
  return { home, dir, initial, read: () => JSON.parse(readFileSync(file)), write: value => writeFileSync(file, JSON.stringify(value)),
    registryRequests: () => readFileSync(file + '.registry', 'utf8').trim().split('\n'),
    run: (...args) => f.run(tidy, ['--purge-wp-env', ...args], f.repo, { WP_ENV_HOME: home }) };
}


function publicImageFixture(f) {
  const d = purgeFixture(f, false);
  const imageId = value => `sha256:${value.repeat(64)}`;
  const publicId = imageId('1');
  const localId = imageId('2');
  const missingId = imageId('3');
  const usedId = imageId('4');
  const digest = `docker.io/library/node@${imageId('a')}`;
  const usedDigest = `docker.io/library/redis@${imageId('b')}`;
  const multiDigest = `docker.io/library/php@${imageId('e')}`;
  const initial = {
    volume: [],
    container: [{ Id: 'stopped-container', Image: usedId }],
    image: [
      { Id: publicId, RepoTags: ['node:22'], RepoDigests: [digest] },
      { Id: localId, RepoTags: ['private-compose:latest'], RepoDigests: [`private-compose@${imageId('c')}`] },
      { Id: missingId, RepoTags: ['ubuntu:expired'], RepoDigests: [`ubuntu@${imageId('d')}`] },
      { Id: usedId, RepoTags: ['redis:latest'], RepoDigests: [usedDigest] },
      { Id: imageId('5'), RepoTags: ['php:8.3', 'php:latest'], RepoDigests: [multiDigest] },
    ],
    registryDigests: [digest, usedDigest, multiDigest],
  };
  d.write(initial);
  const plan = join(f.root, 'docker-image-plan.json');
  return { ...d, initial, publicId, plan,
    runThroughLink: () => {
      const link = join(f.root, 'bin', 'dev-tidy');
      symlinkSync(tidy, link);
      return f.run(link, ['--reclaim-docker-images', plan], f.repo);
    },
    run: (...args) => f.run(tidy, ['--reclaim-docker-images', plan, ...args], f.repo) };
}

test('manual Docker image cleanup keeps local builds, unavailable digests and stopped container images', () => {
  const d = publicImageFixture(fixture());
  const preview = d.run();
  assert.equal(preview.status, 0, preview.stderr);
  assert.match(preview.stdout, /Would remove 1 reproducible Docker image/);
  assert.deepEqual(d.read().image, d.initial.image);
  const apply = d.run('--yes');
  assert.equal(apply.status, 0, apply.stderr);
  assert.deepEqual(d.read().image, d.initial.image.filter(image => image.Id !== d.publicId));
  assert.ok(d.registryRequests().every(ref => !ref.includes('private-compose')));
});

test('manual Docker image cleanup rejects tags or container references added after preview', () => {
  for (const change of ['tag', 'container']) {
    const d = publicImageFixture(fixture());
    assert.equal(d.run().status, 0);
    const state = d.read();
    if (change === 'tag') state.image[0].RepoTags.push('node:new-tag');
    else state.container.push({ Id: 'new-container', Image: d.publicId });
    d.write(state);
    const apply = d.run('--yes');
    assert.equal(apply.status, 1);
    assert.match(apply.stderr, /changed\. Preview again/);
    assert.deepEqual(d.read().image, state.image);
  }
});


test('manual Docker image cleanup preserves a digest that became unavailable and removes the other image', () => {
  const d = publicImageFixture(fixture());
  const state = d.read();
  const ubuntu = state.image.find(image => image.RepoTags.includes('ubuntu:expired'));
  const ubuntuDigest = ubuntu.RepoDigests[0].replace('ubuntu@', 'docker.io/library/ubuntu@');
  state.registryDigests.push(ubuntuDigest);
  d.write(state);
  assert.equal(d.run().status, 0);
  state.registryDigests = [ubuntuDigest];
  d.write(state);
  const apply = d.run('--yes');
  assert.equal(apply.status, 0, apply.stderr);
  assert.match(apply.stdout, /Held 1 with unavailable digests/);
  assert.deepEqual(d.read().image, state.image.filter(image => image.Id !== ubuntu.Id));
});

test('manual Docker image cleanup keeps a replacement image assigned the same tag during removal', () => {
  const d = publicImageFixture(fixture());
  assert.equal(d.run().status, 0);
  const state = d.read();
  const replacement = `sha256:${'6'.repeat(64)}`;
  state.retagOnRemove = { from: d.publicId, to: replacement, tag: 'node:22' };
  d.write(state);
  const apply = d.run('--yes');
  assert.equal(apply.status, 0, apply.stderr);
  assert.deepEqual(d.read().image.find(image => image.Id === replacement)?.RepoTags, ['node:22']);
  assert.equal(d.read().image.some(image => image.Id === d.publicId), false);
});

test('manual Docker image cleanup resolves the helper through a PATH symlink', () => {
  const d = publicImageFixture(fixture());
  const preview = d.runThroughLink();
  assert.equal(preview.status, 0, preview.stderr);
  assert.match(preview.stdout, /Would remove 1 reproducible Docker image/);
});

test('manual Docker image cleanup reports missing Buildx without writing a preview', () => {
  const d = publicImageFixture(fixture());
  d.write({ ...d.initial, noBuildx: true });
  const preview = d.run();
  assert.equal(preview.status, 1);
  assert.match(preview.stderr, /Docker Buildx is required/);
  assert.equal(existsSync(d.plan), false);
});

test('manual Docker image cleanup keeps images with digest aliases in another repository', () => {
  const d = publicImageFixture(fixture());
  const state = d.read();
  state.image[0].RepoDigests.push(`private-mirror/node@sha256:${'a'.repeat(64)}`);
  d.write(state);
  const preview = d.run();
  assert.equal(preview.status, 0, preview.stderr);
  assert.deepEqual(JSON.parse(readFileSync(d.plan)).images, []);
  assert.deepEqual(d.read().image, state.image);
});

test('manual Docker image cleanup refuses a plan when a container has an image mount', () => {
  const d = publicImageFixture(fixture());
  const state = d.read();
  state.container[0].Mounts = [{ Type: 'image', Source: '/var/lib/docker/rootfs/overlayfs/probe' }];
  d.write(state);
  const preview = d.run();
  assert.equal(preview.status, 1);
  assert.match(preview.stderr, /image mounts do not expose their pinned image IDs/);
  assert.equal(existsSync(d.plan), false);
});


test('manual Docker image cleanup keeps an image that gains a digest alias during registry verification', () => {
  const d = publicImageFixture(fixture());
  assert.equal(d.run().status, 0);
  const state = d.read();
  const digest = `private-mirror/node@sha256:${'a'.repeat(64)}`;
  state.aliasOnRegistry = { imageId: d.publicId, digest };
  d.write(state);
  const apply = d.run('--yes');
  assert.equal(apply.status, 1);
  assert.match(apply.stderr, /references changed\. Preview again/);
  assert.ok(d.read().image.find(image => image.Id === d.publicId)?.RepoDigests.includes(digest));
});

function serverRange(dir, port, names = ['web']) {
  const range = [Math.max(1024, port - 10), Math.min(65535, port + 10)];
  writeFileSync(join(dir, '.claude/worktree.json'), JSON.stringify({ servers: names.map(name => ({ name, command: 'node server.mjs --port {port}', portRange: range })) }));
  return range;
}

test('adopt repairs copied ports and keeps its assignment on repeat', () => {
  const f = fixture(); const dir = f.worktree('feature');
  f.launch(f.repo); f.launch(dir);
  const first = f.run(wt, ['adopt', '--no-install'], dir);
  assert.equal(first.status, 0, first.stderr);
  const port = JSON.parse(readFileSync(join(dir, '.claude/launch.json'))).configurations[0].port;
  assert.equal(port, 38102);
  const repeat = f.run(wt, ['adopt', '--no-install'], dir);
  assert.equal(repeat.status, 0, repeat.stderr);
  assert.match(repeat.stdout, /ports   kept/);
});

test('parallel adopt reserves different ports', async () => {
  const f = fixture(); const dirs = [f.worktree('one'), f.worktree('two')];
  await Promise.all(dirs.map(cwd => new Promise((resolvePromise, reject) => {
    const child = spawn('bash', [wt, 'adopt', '--no-install'], { cwd, env: f.env, stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = ''; child.stderr.on('data', data => { stderr += data; });
    child.on('error', reject); child.on('exit', code => { try { assert.equal(code, 0, stderr); resolvePromise(); } catch (error) { reject(error); } });
  })));
  const ports = dirs.map(dir => JSON.parse(readFileSync(join(dir, '.claude/launch.json'))).configurations[0].port);
  assert.deepEqual(ports.sort(), [38101, 38102]);
});

test('allocation recovers after its owner dies before publishing a port', () => {
  const f = fixture(); const dir = f.worktree('feature');
  const lock = join(stateFor(dir, f.env), '.ports.lock');
  const lockCommand = process.platform === 'darwin' ? ['lockf', '-k', '-t', '1'] : ['flock', '-w', '1'];
  const interrupted = spawnSync(lockCommand[0], [...lockCommand.slice(1), lock, 'sh', '-c', 'kill -KILL $$'], { env: f.env });
  assert.ok(interrupted.signal === 'SIGKILL' || interrupted.status !== 0);
  const result = f.run(wt, ['adopt', '--no-install'], dir);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(readFileSync(join(dir, '.claude/launch.json'))).configurations[0].port, 38101);
  assert.equal(f.runGit('for-each-ref', '--format=%(refname)', 'refs/oner/worktree-ports'), '');
});

test('a copied duplicate cannot move a running checkout reservation', async () => {
  const f = fixture(); const dir = f.worktree('feature'); const copied = f.worktree('copied');
  const own = await server(dir);
  const range = serverRange(dir, own.port);
  serverRange(copied, own.port);
  f.launch(dir, own.port); f.launch(copied, own.port);
  const result = f.run(wt, ['adopt', '--no-install'], dir);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(readFileSync(join(dir, '.claude/launch.json'))).configurations[0].port, own.port);
  assert.equal(own.child.exitCode, null);
  const repair = f.run(wt, ['adopt', '--no-install'], copied);
  assert.equal(repair.status, 0, repair.stderr);
  const reassigned = JSON.parse(readFileSync(join(copied, '.claude/launch.json'))).configurations[0].port;
  assert.notEqual(reassigned, own.port);
  assert.ok(Number.isInteger(reassigned) && reassigned >= range[0] && reassigned <= range[1]);
  assert.equal(own.child.exitCode, null);
});

test('an unreadable listener identity cannot retain a reserved port', () => {
  const f = fixture(); const dir = f.worktree('feature'); f.launch(dir);
  writeFileSync(join(f.root, 'bin/lsof'), `#!/bin/sh
case "$*" in
  *-tiTCP:38101*) exit 0 ;;
  *-iTCP:38101*) exit 0 ;;
esac
exit 1
`, { mode: 0o755 });
  const result = f.run(wt, ['adopt', '--no-install'], dir);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(readFileSync(join(dir, '.claude/launch.json'))).configurations[0].port, 38102);
});

test('overlapping server ranges still assign distinct ports with an owned listener', async () => {
  const f = fixture(); const dir = f.worktree('feature');
  const own = await server(dir);
  const range = serverRange(dir, own.port, ['web', 'admin']);
  f.launch(dir, own.port);
  const result = f.run(wt,['adopt','--no-install'],dir);
  assert.equal(result.status,0,result.stderr);
  const ports = JSON.parse(readFileSync(join(dir,'.claude/launch.json'))).configurations.map(c=>c.port);
  assert.equal(ports[0], own.port);
  assert.equal(new Set(ports).size, 2);
  assert.ok(ports.every(port => Number.isInteger(port) && port >= range[0] && port <= range[1]));
});

test('port cleanup waits for the same clone reservation as adopt', async () => {
  const f = fixture(); const dir = f.worktree('feature'); f.launch(dir);
  const waiting = join(f.root, 'cleanup-waiting');
  const release = join(f.root, 'release');
  const lock = join(stateFor(dir, f.env), '.ports.lock');
  const lockCommand = process.platform === 'darwin' ? ['lockf', '-k', '-t', '5'] : ['flock', '-w', '5'];
  const command = lockCommand[0];
  const realLock = execFileSync('which', [command], { encoding: 'utf8' }).trim();
  const holder = spawn(realLock, [...lockCommand.slice(1), lock, 'sh', '-c',
    'touch "$1"; while [ ! -e "$2" ]; do sleep 0.02; done', 'hold', waiting, release], { env: f.env, stdio: 'ignore' });
  children.push(holder);
  let child;
  try {
    const until = Date.now() + 5000;
    while (!existsSync(waiting) && holder.exitCode === null && Date.now() < until) {
      await new Promise((done) => setTimeout(done, 20));
    }
    assert.equal(existsSync(waiting), true, 'the allocator acquired its reservation');
    const before = join(f.root, 'cleanup-reached-lock');
    writeFileSync(join(f.root, 'bin', command), `#!/bin/sh\ntouch '${before}'\nexec '${realLock}' "$@"\n`, { mode: 0o755 });
    child = spawn('bash', [tidy, '--ports-only', '--yes', '--root', f.repo], { cwd: f.repo, env: f.env, stdio: 'ignore' });
    children.push(child);
    const closed = new Promise((done) => child.once('exit', done));
    const deadline = Date.now() + 5000;
    while (!existsSync(before) && child.exitCode === null && Date.now() < deadline) {
      await new Promise((done) => setTimeout(done, 20));
    }
    assert.equal(existsSync(before), true, 'cleanup reached the shared allocator reservation');
    assert.equal(existsSync(join(dir, '.claude/launch.json')), true);
    writeFileSync(release, '');
    assert.equal(await closed, 0);
    assert.equal(existsSync(join(dir, '.claude/launch.json')), false);
  } finally {
    writeFileSync(release, '');
  }
});

test('port repair cannot replace the primary checkout fixed assignment', () => {
  const f = fixture(); f.launch(f.repo);
  const result = f.run(wt, ['ports', f.repo]);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /primary checkout/);
  assert.equal(JSON.parse(readFileSync(join(f.repo, '.claude/launch.json'))).configurations[0].port, 38101);
});

test('ports-only dry run leaves launch, code, worktree and branch intact', () => {
  const f = fixture(); const dir = f.worktree('feature'); f.launch(dir);
  writeFileSync(join(dir, 'content'), 'uncommitted work\n');
  const result = f.run(tidy, ['--ports-only', '--kept', '--root', f.repo]);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Released 1 launch reservation\(s\).*Apply: false/);
  assert.equal(existsSync(join(dir, '.claude/launch.json')), true);
  assert.equal(readFileSync(join(dir, 'content'), 'utf8'), 'uncommitted work\n');
});

test('ports-only releases a closed task with dirty files and adopt restores it', () => {
  const f = fixture(); const dir = f.worktree('feature'); f.launch(dir);
  writeFileSync(join(dir, 'content'), 'uncommitted work\n');
  const args = ['--ports-only', '--yes', '--root', f.repo];
  const result = f.run(tidy, args, f.repo, { FIXTURE_STATE: 'CLOSED' });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(existsSync(join(dir, '.claude/launch.json')), false);
  assert.equal(readFileSync(join(dir, 'content'), 'utf8'), 'uncommitted work\n');
  assert.match(f.runGit('branch', '--list', 'feature'), /feature/);
  const key = createHash('sha256').update(realpathSync(dir)).digest('hex');
  assert.equal(JSON.parse(readFileSync(join(stateFor(dir, f.env), 'ports', key + '.json'))).configurations[0].port, 38101);
  const repeat = f.run(tidy, args, f.repo, { FIXTURE_STATE: 'CLOSED' });
  assert.equal(repeat.status, 0, repeat.stderr);
  assert.match(repeat.stdout, /Released 0 launch reservation/);
  const resume = f.run(wt, ['adopt', '--no-install'], dir);
  assert.equal(resume.status, 0, resume.stderr);
  assert.equal(JSON.parse(readFileSync(join(dir, '.claude/launch.json'))).configurations[0].port, 38101);
});

test('ports-only retains open tasks and reports unconfirmed completion', () => {
  const f = fixture(); const dir = f.worktree('feature'); f.launch(dir);
  const other = f.worktree('abandoned'); f.launch(other, 38102);
  const result = f.run(tidy, ['--ports-only', '--yes', '--kept', '--root', f.repo], f.repo, { FIXTURE_STATE: 'OPEN' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /pull request still open/);
  assert.match(result.stdout, /completion unconfirmed/);
  assert.equal(existsSync(join(dir, '.claude/launch.json')), true);
  assert.equal(existsSync(join(other, '.claude/launch.json')), true);
});

test('failed GitHub lookup reports failure and keeps reservations', () => {
  const f = fixture(); const dir = f.worktree('feature'); f.launch(dir);
  const result = f.run(tidy, ['--ports-only', '--yes', '--root', f.repo], f.repo, { FAIL_GH: '1' });
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /Could not read pull requests/);
  assert.equal(existsSync(join(dir, '.claude/launch.json')), true);
});

test('adopt keeps a running own server but reallocates a foreign listener', async () => {
  const f = fixture(); const dir = f.worktree('feature');
  const own = await server(dir);
  const range = serverRange(dir, own.port);
  f.launch(dir, own.port);
  const first = f.run(wt, ['adopt', '--no-install'], dir);
  assert.equal(first.status, 0, first.stderr);
  assert.equal(JSON.parse(readFileSync(join(dir, '.claude/launch.json'))).configurations[0].port, own.port);
  const stopped = new Promise(resolvePromise => own.child.once('exit', resolvePromise));
  own.child.kill(); await stopped;
  const foreign = await server(f.repo, own.port);
  const second = f.run(wt, ['adopt', '--no-install'], dir);
  assert.equal(second.status, 0, second.stderr);
  const reassigned = JSON.parse(readFileSync(join(dir, '.claude/launch.json'))).configurations[0].port;
  assert.notEqual(reassigned, own.port);
  assert.ok(Number.isInteger(reassigned) && reassigned >= range[0] && reassigned <= range[1]);
  assert.equal(foreign.child.exitCode, null);
});

test('ports-only stops a real orphan server despite its surviving cache directory', async () => {
  const f = fixture();
  const cwd = join(f.root, '.codex/worktrees/removed/repo/apps/dashboard');
  mkdirSync(cwd, { recursive: true });
  const orphan = await server(cwd);
  const workerFile = join(cwd, '.next/dev/build/chunks/worker.js');
  mkdirSync(resolve(workerFile, '..'), { recursive: true });
  writeFileSync(workerFile, 'setInterval(()=>{},1000); console.log("ready")');
  const worker = spawn(process.execPath, [workerFile], { cwd, stdio: ['ignore', 'pipe', 'pipe'] });
  children.push(worker);
  await new Promise((resolvePromise, reject) => { worker.once('error', reject); worker.stdout.once('data', resolvePromise); });
  const result = f.run(tidy, ['--ports-only', '--yes', '--root', f.root]);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /left over from deleted worktree/);
  const probe = spawnSync('lsof', ['-nP', `-iTCP:${orphan.port}`, '-sTCP:LISTEN']);
  assert.notEqual(probe.status, 0, 'orphan server still holds its port');
  const workerProbe = spawnSync('ps', ['-o', 'stat=', '-p', String(worker.pid)], { encoding: 'utf8' });
  assert.ok(workerProbe.status !== 0 || workerProbe.stdout.trim().startsWith('Z'), 'dev compiler worker survived cleanup');
  assert.equal(existsSync(cwd), true);
});

test('ports-only defers a completed task while a real build process runs', async () => {
  const f = fixture(); const dir = f.worktree('feature'); f.launch(dir);
  const child = spawn(process.execPath, ['-e', 'setInterval(()=>{},1000); console.log("ready")', 'build'], { cwd: dir, stdio: ['ignore', 'pipe', 'pipe'] });
  children.push(child);
  await new Promise((resolvePromise, reject) => { child.once('error', reject); child.stdout.once('data', resolvePromise); });
  const result = f.run(tidy, ['--ports-only', '--yes', '--kept', '--root', f.repo]);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /build, test, install, or migration running/);
  assert.equal(existsSync(join(dir, '.claude/launch.json')), true);
  assert.equal(child.exitCode, null);
});

test('orphan cleanup retains support for a deleted directory in another editor', async () => {
  const f = fixture();
  const cwd = join(f.root, '.cursor/worktrees/deleted');
  mkdirSync(cwd, { recursive: true });
  const orphan = await server(cwd);
  rmSync(cwd, { recursive: true });
  const result = f.run(tidy, ['--ports-only', '--yes', '--root', f.root]);
  assert.equal(result.status, 0, result.stderr);
  const probe = spawnSync('lsof', ['-nP', `-iTCP:${orphan.port}`, '-sTCP:LISTEN']);
  assert.notEqual(probe.status, 0, 'server in a deleted editor directory still holds its port');
});

test('a merged worktree that still holds an open oneshot run or series stage is kept', () => {
  const f = fixture(); const dir = f.worktree('feature');
  writeFileSync(join(f.repo, '.git/info/exclude'), '.oner/\n');
  const tidyRun = () => f.run(tidy, ['--kept', '--skip-docker', '--skip-wp-env', '--root', f.repo]).stdout;
  assert.match(tidyRun(), /worktree {2}feature {2}\[feature\]/);

  mkdirSync(join(dir, '.oner/001-feature'), { recursive: true });
  const log = join(dir, '.oner/001-feature/oneshot.md');
  writeFileSync(log, 'Lane. feature\nBranch. feature\nStatus. waiting\n');
  assert.match(tidyRun(), /kept {6}worktree feature {2}\(open oneshot run\)/);
  // A worktree no session has opened since the move still keeps its run in the old folder.
  writeFileSync(join(f.repo, '.git/info/exclude'), `.oner/\n${OLD}/\n`);
  mkdirSync(join(dir, OLD), { recursive: true });
  renameSync(join(dir, '.oner/001-feature'), join(dir, OLD, '001-feature'));
  assert.match(tidyRun(), /kept {6}worktree feature {2}\(open oneshot run\)/);
  renameSync(join(dir, OLD, '001-feature'), join(dir, '.oner/001-feature'));

  writeFileSync(log, 'Lane. feature\nBranch. feature\nStatus. done\n');
  mkdirSync(join(f.repo, '.oner/002-limits'), { recursive: true });
  const program = join(f.repo, '.oner/002-limits/program.json');
  const stage = (state) => writeFileSync(program, JSON.stringify({ status: 'running', stages: [{ id: 'one', branch: 'feature', state }] }));
  stage('merged');
  let out = tidyRun();
  assert.match(out, /kept {6}worktree feature {2}\(stage of an open oneshot series\)/);
  assert.doesNotMatch(out, /^ {2}branch {4}feature/m);

  stage('done');
  assert.match(tidyRun(), /worktree {2}feature {2}\[feature\]/);
  out = f.run(tidy, ['--kept', '--skip-docker', '--skip-wp-env', '--keep', dir, '--root', f.repo]).stdout;
  assert.match(out, /kept {6}worktree feature {2}\(kept by --keep\)/);
});

test('a worktree with an open session is kept, and one whose sessions are all archived goes once nothing would be lost', () => {
  const f = fixture();
  const sessions = join(f.root, 'sessions');
  mkdirSync(sessions);
  const session = (id, cwd, isArchived) => writeFileSync(join(sessions, `local_${id}.json`), JSON.stringify({ sessionId: id, cwd, isArchived }));
  const tidyRun = () => f.run(tidy, ['--kept', '--skip-docker', '--skip-wp-env', '--root', f.repo], f.repo,
    { DEV_TIDY_CLAUDE_SESSIONS: sessions, DEV_TIDY_CODEX_HOME: join(f.root, 'codex') }).stdout;

  const merged = f.worktree('feature');
  session('a', merged, false);
  assert.match(tidyRun(), /kept {6}worktree feature {2}\(session still open\)/);

  const idle = f.worktree('idle');
  assert.match(tidyRun(), /kept {6}worktree idle {2}\(no pull request, nothing of its own\)/);
  session('b', idle, true);
  session('c', idle, true);
  let out = tidyRun();
  assert.match(out, /worktree {2}idle {2}\[sessions archived\]/);

  writeFileSync(join(idle, 'work.txt'), 'work\n');
  f.runGit('-C', idle, 'add', '.');
  f.runGit('-C', idle, 'commit', '-qm', 'Unpushed work');
  out = tidyRun();
  assert.match(out, /kept {6}worktree idle {2}\(no pull request/);
  assert.doesNotMatch(out, /\[sessions archived\]/);

  f.runGit('update-ref', 'refs/remotes/origin/idle', f.runGit('-C', idle, 'rev-parse', 'HEAD'));
  assert.match(tidyRun(), /worktree {2}idle {2}\[sessions archived\]/);
});

test('Turborepo cache entries older than a week go, newer ones stay', () => {
  const f = fixture();
  const cache = join(f.repo, '.turbo/cache');
  mkdirSync(cache, { recursive: true });
  writeFileSync(join(cache, 'old.tar.zst'), 'x'.repeat(4096));
  writeFileSync(join(cache, 'new.tar.zst'), 'x'.repeat(4096));
  const old = new Date(Date.now() - 10 * 24 * 3600 * 1000);
  utimesSync(join(cache, 'old.tar.zst'), old, old);
  const args = ['--skip-docker', '--skip-wp-env', '--root', f.repo];
  assert.match(f.run(tidy, args).stdout, /turbo {5}.*\.turbo\/cache {2}\(\d+M older than 7 days\)/);
  assert.equal(existsSync(join(cache, 'old.tar.zst')), true);
  const applied = f.run(tidy, ['--yes', ...args]);
  assert.equal(applied.status, 0, applied.stderr);
  assert.equal(existsSync(join(cache, 'old.tar.zst')), false);
  assert.equal(existsSync(join(cache, 'new.tar.zst')), true);
  assert.doesNotMatch(f.run(tidy, ['--skip-turbo', ...args]).stdout, /turbo /);
});

test('T3 cleanup removes a landed settled checkout and keeps its resumable branch', () => {
  const f = fixture(); const original = f.worktree('feature');
  const dir = join(f.env.DEV_TIDY_T3_HOME, 'worktrees/project/t3-fixture');
  mkdirSync(join(dir, '..'), { recursive: true }); f.runGit('worktree', 'move', original, dir);
  t3State(f, dir, { subagent: true });
  const sessions = join(f.env.DEV_TIDY_CODEX_HOME, 'sessions'); mkdirSync(sessions, { recursive: true });
  writeFileSync(join(sessions, 't3.jsonl'), JSON.stringify({ type: 'session_meta', payload: { cwd: dir } }) + '\n');
  const args = ['--root', join(f.env.DEV_TIDY_T3_HOME, 'worktrees'), '--skip-docker', '--skip-wp-env', '--skip-turbo', '--kept'];
  const dry = f.run(tidy, args); assert.equal(dry.status, 0, dry.stderr);
  assert.match(dry.stdout, /Would remove 1 worktree\(s\), 0 branch/); assert.ok(existsSync(dir));
  const applied = f.run(tidy, ['--yes', ...args]); assert.equal(applied.status, 0, applied.stderr);
  assert.equal(existsSync(dir), false); assert.equal(f.runGit('rev-parse', 'feature'), f.sha);
  const repeat = f.run(tidy, ['--yes', ...args, '--root', f.repo]);
  assert.equal(repeat.status, 0, repeat.stderr); assert.equal(f.runGit('rev-parse', 'feature'), f.sha);
});

test('T3 custom checkouts keep open, running and connected tasks in both cleanup modes', () => {
  const f = fixture(); const original = f.worktree('feature');
  const dir = join(f.root, 'custom-checkouts/t3-fixture'); mkdirSync(join(dir, '..'), { recursive: true });
  f.runGit('worktree', 'move', original, dir); f.launch(dir);
  for (const state of [{ settled: false }, { running: true }, { session: true }, { shared: true }]) {
    t3State(f, dir, { custom: true, ...state });
    for (const mode of [[], ['--ports-only']]) {
      const result = f.run(tidy, ['--yes', '--kept', '--root', f.root, '--skip-docker', '--skip-wp-env', '--skip-turbo', ...mode]);
      assert.equal(result.status, 0, result.stderr); assert.match(result.stdout, /T3 Code task/);
      assert.ok(existsSync(join(dir, '.claude/launch.json'))); assert.equal(f.runGit('rev-parse', 'feature'), f.sha);
    }
  }
});

test('a checkout inside a T3 task folder follows the state of that task', async () => {
  for (const place of ['worktrees/project/task', 'scratch/task']) {
    const f = fixture(); const original = f.worktree('feature');
    const kind = place.split('/')[0]; const disk = join(realpathSync(f.root), 'disk', kind);
    mkdirSync(disk, { recursive: true }); mkdirSync(f.env.DEV_TIDY_T3_HOME); symlinkSync(disk, join(f.env.DEV_TIDY_T3_HOME, kind));
    const task = join(disk, place.slice(kind.length + 1)); const dir = join(task, 'checkout');
    mkdirSync(task, { recursive: true }); f.runGit('worktree', 'move', original, dir);
    const args = ['--yes', '--kept', '--root', f.repo, '--skip-docker', '--skip-wp-env', '--skip-turbo'];
    for (const state of [{ settled: false }, { running: true }, { session: true }]) {
      t3State(f, task, state);
      assert.equal(f.run(tidy, args).status, 0); assert.ok(existsSync(dir), `${place} ${JSON.stringify(state)}`);
    }
    t3State(f, task); writeFileSync(join(dir, 'draft'), 'uncommitted work');
    assert.equal(f.run(tidy, args).status, 0); assert.ok(existsSync(join(dir, 'draft')), place);
    rmSync(join(dir, 'draft'));
    const shell = spawn('bash', ['-c', 'read -r line'], { cwd: task, stdio: ['pipe', 'ignore', 'ignore'] }); children.push(shell);
    const live = await server(dir);
    assert.equal(f.run(tidy, [...args, '--root', disk]).status, 0); assert.ok(existsSync(dir), `${place} terminal in the task folder`);
    assert.equal((await fetch(`http://127.0.0.1:${live.port}`)).status, 200, `${place} server in a kept checkout`);
    const ended = new Promise(resolvePromise => live.child.once('exit', resolvePromise)); live.child.kill(); await ended;
    const closed = new Promise(resolvePromise => shell.once('exit', resolvePromise)); shell.kill('SIGKILL'); await closed;
    const sessions = join(f.env.DEV_TIDY_CODEX_HOME, 'sessions'); mkdirSync(sessions, { recursive: true });
    writeFileSync(join(sessions, 'inner.jsonl'), JSON.stringify({ type: 'session_meta', payload: { cwd: dir } }) + '\n');
    assert.equal(f.run(tidy, args).status, 0); assert.ok(existsSync(dir), `${place} session in the checkout`);
    rmSync(sessions, { recursive: true });
    const applied = f.run(tidy, args);
    assert.equal(applied.status, 0, applied.stderr); assert.equal(existsSync(dir), false, place);
  }
});

test('unreadable T3 state preserves its checkout, launch settings and branch', () => {
  const f = fixture(); const dir = f.worktree('feature'); f.launch(dir); t3State(f, dir);
  writeFileSync(join(f.env.DEV_TIDY_T3_HOME, 'userdata/statev2.sqlite'), 'invalid database');
  for (const mode of [[], ['--ports-only']]) {
    const result = f.run(tidy, ['--yes', '--kept', '--root', f.repo, '--skip-docker', '--skip-wp-env', '--skip-turbo', ...mode]);
    assert.equal(result.status, 0, result.stderr); assert.match(result.stdout, /T3 Code state unavailable/);
    assert.ok(existsSync(join(dir, '.claude/launch.json'))); assert.equal(f.runGit('rev-parse', 'feature'), f.sha);
  }
});

test('T3 port cleanup preserves open runs and stops a settled task server', async () => {
  const f = fixture(); const dir = f.worktree('feature'); f.launch(dir); t3State(f, dir);
  const live = await server(dir);
  writeFileSync(join(f.repo, '.git/info/exclude'), '.oner/\n');
  const log = join(dir, '.oner/001-feature/oneshot.md'); mkdirSync(join(log, '..'), { recursive: true });
  writeFileSync(log, 'Status. waiting\n');
  const args = ['--yes', '--ports-only', '--root', f.repo, '--kept'];
  const kept = f.run(tidy, args); assert.equal(kept.status, 0, kept.stderr); assert.ok(existsSync(join(dir, '.claude/launch.json')));
  writeFileSync(log, 'Status. done\n');
  const result = f.run(tidy, args); assert.equal(result.status, 0, result.stderr);
  assert.equal(existsSync(join(dir, '.claude/launch.json')), false);
  assert.notEqual(spawnSync('lsof', ['-nP', `-iTCP:${live.port}`, '-sTCP:LISTEN']).status, 0);
});

test('T3 orphan cleanup finds a deleted custom checkout despite surviving cache directories', async () => {
  const f = fixture(); const dir = join(f.root, 'custom-checkouts/project/t3-fixture');
  mkdirSync(dir, { recursive: true }); t3State(f, dir, { custom: true });
  const live = await server(dir); rmSync(dir, { recursive: true }); mkdirSync(join(dir, '.next/cache'), { recursive: true });
  const result = f.run(tidy, ['--ports-only', '--yes', '--root', f.root]);
  assert.equal(result.status, 0, result.stderr);
  assert.notEqual(spawnSync('lsof', ['-nP', `-iTCP:${live.port}`, '-sTCP:LISTEN']).status, 0);
});

test('forced cleanup cannot drop an active T3 checkout', () => {
  const f = fixture(); const dir = f.worktree('feature'); t3State(f, dir, { running: true });
  const result = f.run(tidy, ['--drop', dir, '--yes']);
  assert.equal(result.status, 1); assert.ok(existsSync(dir)); assert.equal(f.runGit('rev-parse', 'feature'), f.sha);
});

test('forced cleanup refuses aloud to drop a branch whose T3 state it cannot read', () => {
  const f = fixture(); f.runGit('branch', 'feature');
  mkdirSync(join(f.env.DEV_TIDY_T3_HOME, 'userdata'), { recursive: true });
  writeFileSync(join(f.env.DEV_TIDY_T3_HOME, 'userdata/statev2.sqlite'), 'not a database');
  const result = f.run(tidy, ['--drop', f.repo, 'feature', '--yes']);
  assert.equal(result.status, 1); assert.match(result.stderr, /Kept branch feature/);
  assert.equal(f.runGit('rev-parse', 'feature'), f.sha);
});

test('forced cleanup removes a settled T3 checkout and says it kept the branch T3 references', () => {
  const f = fixture(); const dir = f.worktree('feature'); t3State(f, dir);
  const result = f.run(tidy, ['--drop', dir, '--yes']);
  assert.equal(result.status, 0, result.stderr); assert.ok(!existsSync(dir));
  assert.match(result.stderr, /Kept branch feature/); assert.equal(f.runGit('rev-parse', 'feature'), f.sha);
});

function cacheArgs(f) {
  return ['--reclaim-caches', join(f.root, 'caches.plan'), '--skip-git', '--skip-turbo', '--skip-docker', '--skip-wp-env', '--root', f.repo];
}

function previewCaches(f) {
  const result = f.run(tidy, cacheArgs(f));
  assert.equal(result.status, 0, result.stderr);
}

test('cache reclamation preserves work while removing ignored caches only when idle', async () => {
  const f = fixture(); const dir = f.worktree('feature');
  f.runGit('config', 'core.excludesFile', join(f.root, 'excludes'));
  writeFileSync(join(f.root, 'excludes'), 'node_modules/\n.next/\n.oner/\n');
  t3State(f, dir, { settled: false, session: true });
  const cache = join(dir, 'node_modules/package'); const next = join(dir, 'apps/web/.next');
  mkdirSync(cache, { recursive: true }); mkdirSync(next, { recursive: true });
  writeFileSync(join(cache, 'index.js'), 'cached dependency'); writeFileSync(join(next, 'build'), 'cached build');
  writeFileSync(join(dir, 'draft'), 'uncommitted work');
  const args = cacheArgs(f);
  const dry = f.run(tidy, args); assert.equal(dry.status, 0, dry.stderr);
  assert.match(dry.stdout, /rebuildable/); assert.ok(existsSync(cache));
  const kept = f.run(tidy, ['--yes', '--keep', dir, ...args]); assert.equal(kept.status, 0, kept.stderr);
  assert.ok(existsSync(cache));
  t3State(f, dir, { running: true });
  assert.equal(f.run(tidy, ['--yes', ...args]).status, 0); assert.ok(existsSync(cache));
  t3State(f, dir, { settled: false, session: true });
  const live = await server(dir);
  assert.equal(f.run(tidy, ['--yes', ...args]).status, 0); assert.ok(existsSync(cache));
  const stopped = new Promise(resolvePromise => live.child.once('exit', resolvePromise)); live.child.kill(); await stopped;
  const log = join(dir, '.oner/001/oneshot.md'); mkdirSync(join(log, '..'), { recursive: true });
  writeFileSync(log, 'Status. waiting\n');
  assert.equal(f.run(tidy, ['--yes', ...args]).status, 0); assert.ok(existsSync(cache));
  writeFileSync(log, 'Status. done\n');
  const applied = f.run(tidy, ['--yes', ...args]); assert.equal(applied.status, 0, applied.stderr);
  assert.equal(existsSync(cache), false); assert.equal(existsSync(next), false);
  assert.equal(readFileSync(join(dir, 'draft'), 'utf8'), 'uncommitted work');
  assert.equal(readFileSync(join(dir, 'content'), 'utf8'), 'initial\n');
  const repeat = f.run(tidy, ['--yes', ...args]); assert.equal(repeat.status, 0, repeat.stderr);
  assert.doesNotMatch(repeat.stdout, /rebuildable\)/);
});

test('cache reclamation preserves symlink targets, tracked files and unknown task state', () => {
  const f = fixture(); const dir = f.worktree('feature'); t3State(f, dir);
  writeFileSync(join(f.repo, '.git/info/exclude'), 'node_modules/\n.next/\n');
  const shared = join(f.root, 'shared'); mkdirSync(shared); writeFileSync(join(shared, 'package'), 'shared');
  symlinkSync(shared, join(dir, 'node_modules'));
  mkdirSync(join(dir, '.next')); writeFileSync(join(dir, '.next/source'), 'tracked');
  f.runGit('-C', dir, 'add', '-f', '.next/source');
  const args = ['--yes', ...cacheArgs(f)];
  previewCaches(f);
  assert.equal(f.run(tidy, args).status, 0);
  assert.equal(readFileSync(join(shared, 'package'), 'utf8'), 'shared');
  assert.equal(readFileSync(join(dir, '.next/source'), 'utf8'), 'tracked');
  f.runGit('-C', dir, 'reset', '-q', '--', '.next/source');
  writeFileSync(join(f.env.DEV_TIDY_T3_HOME, 'userdata/statev2.sqlite'), 'invalid');
  assert.equal(f.run(tidy, args).status, 0); assert.ok(existsSync(join(dir, '.next/source')));
});

test('cache reclamation preserves nested repository code and nested worktree runs', () => {
  for (const kind of ['repository', 'worktree', 'inside-cache']) {
    const f = fixture(); const dir = f.worktree('feature'); t3State(f, dir);
    writeFileSync(join(f.repo, '.git/info/exclude'), 'vendor/\nnode_modules/\n');
    const nested = join(dir, kind === 'inside-cache' ? 'node_modules/package' : 'vendor/package');
    mkdirSync(nested, { recursive: true });
    if (kind === 'worktree') {
      rmSync(nested, { recursive: true }); f.runGit('worktree', 'add', '-qb', 'nested', nested);
    } else f.runGit('-C', nested, 'init', '-qb', 'main');
    mkdirSync(join(nested, '.next')); writeFileSync(join(nested, '.next/source'), 'tracked source');
    f.runGit('-C', nested, 'add', '.next/source');
    writeFileSync(join(nested, '.next/source'), 'uncommitted source');
    previewCaches(f);
    const result = f.run(tidy, ['--yes', ...cacheArgs(f)]);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(readFileSync(join(nested, '.next/source'), 'utf8'), 'uncommitted source', kind);
  }
});

test('cache reclamation finishes its own traversal before checking active processes', () => {
  const f = fixture(); const dir = f.worktree('feature'); t3State(f, dir);
  writeFileSync(join(f.repo, '.git/info/exclude'), 'node_modules/\n');
  mkdirSync(join(dir, 'node_modules')); writeFileSync(join(dir, 'node_modules/package'), 'rebuildable');
  writeFileSync(join(f.root, 'bin/find'), '#!/bin/sh\n/usr/bin/find "$@"\ncase " $* " in *" -xdev "*) cd "$1" && sleep 2 ;; esac\n', { mode: 0o755 });
  previewCaches(f);
  const result = f.run(tidy, ['--yes', ...cacheArgs(f)]);
  assert.equal(result.status, 0, result.stderr); assert.equal(existsSync(join(dir, 'node_modules')), false);
});

test('cache reclamation rechecks activity after either ownership scan', () => {
  for (const phase of [1, 2]) {
    const f = fixture(); const dir = f.worktree('feature'); t3State(f, dir);
    writeFileSync(join(f.repo, '.git/info/exclude'), 'node_modules/\n');
    const cache = join(dir, 'node_modules'); mkdirSync(cache); writeFileSync(join(cache, 'package'), 'rebuildable');
    previewCaches(f);
    writeFileSync(join(f.root, 'bin/find'), `#!/bin/sh
/usr/bin/find "$@" || exit $?
if [ "$(basename "$1")" = node_modules ]; then
  count=0; [ ! -f "$SCAN_COUNT" ] || count=$(cat "$SCAN_COUNT")
  count=$((count + 1)); printf '%s' "$count" > "$SCAN_COUNT"
  if [ "$count" -eq "$SCAN_PHASE" ]; then
    python3 -c 'import sqlite3,sys; c=sqlite3.connect(sys.argv[1]); c.execute("INSERT INTO orchestration_v2_projection_runs VALUES (?,?)", ("thread","running")); c.commit()' "$SCAN_DB"
  fi
fi
`, { mode: 0o755 });
    const result = f.run(tidy, ['--yes', ...cacheArgs(f)], f.repo,
      { SCAN_PHASE: String(phase), SCAN_COUNT: join(f.root, 'count'), SCAN_DB: join(f.env.DEV_TIDY_T3_HOME, 'userdata/statev2.sqlite') });
    assert.equal(result.status, 0, result.stderr); assert.ok(existsSync(join(cache, 'package')), `ownership scan ${phase}`);
  }
});

test('cache reclamation aborts before removing a previewed cache when another task becomes idle', () => {
  const f = fixture();
  const dir = f.worktree('feature');
  const later = f.worktree('later');
  writeFileSync(join(f.repo, '.git/info/exclude'), 'node_modules/\n');
  for (const checkout of [dir, later]) {
    mkdirSync(join(checkout, 'node_modules'));
    writeFileSync(join(checkout, 'node_modules/package'), 'rebuildable');
  }
  t3State(f, dir);
  previewCaches(f);
  t3State(f, dir, { enclosing: later });
  const result = f.run(tidy, ['--yes', ...cacheArgs(f)]);
  assert.ok(existsSync(join(dir, 'node_modules/package')), 'previewed cache survives candidate drift');
  assert.ok(existsSync(join(later, 'node_modules/package')), 'unpreviewed cache survives candidate drift');
  assert.equal(result.status, 1, result.stdout);
  assert.match(result.stderr, /not in the approved cache plan/);
});

test('cache reclamation respects open oneshot runs in the enclosing T3 task', () => {
  const f = fixture();
  const enclosing = join(f.env.DEV_TIDY_T3_HOME, 'worktrees/project/task');
  mkdirSync(enclosing, { recursive: true });
  const dir = join(enclosing, 'local');
  f.runGit('worktree', 'add', '-qb', 'feature', dir);
  t3State(f, dir, { enclosing });
  writeFileSync(join(f.repo, '.git/info/exclude'), 'node_modules/\n');
  const cache = join(dir, 'node_modules');
  mkdirSync(cache);
  writeFileSync(join(cache, 'package'), 'rebuildable');
  const log = join(enclosing, '.oner/001/oneshot.md');
  mkdirSync(join(log, '..'), { recursive: true });
  previewCaches(f);
  for (const status of ['waiting', 'running']) {
    writeFileSync(log, `Status. ${status}\n`);
    const result = f.run(tidy, ['--yes', ...cacheArgs(f)]);
    assert.equal(result.status, 0, result.stderr);
    assert.ok(existsSync(join(cache, 'package')), status);
  }
  writeFileSync(log, 'Status. done\n');
  const result = f.run(tidy, ['--yes', ...cacheArgs(f)]);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(existsSync(cache), false);
});

test('cache reclamation reaches repositories inside a settled T3 task folder only', async () => {
  const f = fixture();
  const task = join(realpathSync(f.root), 't3/worktrees/project/task');
  const clone = join(task, 'nested/clone'); const dir = join(task, 'checkout');
  mkdirSync(clone, { recursive: true });
  f.runGit('worktree', 'add', '-qb', 'feature', dir);
  f.runGit('-C', clone, 'init', '-qb', 'main'); f.runGit('-C', clone, 'commit', '--allow-empty', '-qm', 'Clone');
  const caches = [clone, dir].map(repo => {
    f.runGit('-C', repo, 'config', 'core.excludesFile', join(f.root, 'excludes'));
    mkdirSync(join(repo, 'node_modules')); writeFileSync(join(repo, 'node_modules/package'), 'rebuildable');
    writeFileSync(join(repo, 'draft'), 'uncommitted work');
    return join(repo, 'node_modules');
  });
  writeFileSync(join(f.root, 'excludes'), 'node_modules/\n.oner/\n');
  mkdirSync(join(task, 'node_modules')); writeFileSync(join(task, 'node_modules/package'), 'outside any repository');
  t3State(f, task); previewCaches(f);
  const apply = (...args) => { const result = f.run(tidy, ['--yes', ...args, ...cacheArgs(f)]); assert.equal(result.status, 0, result.stderr); };
  for (const state of [{ settled: false }, { running: true }, { session: true }, { shared: true }]) {
    t3State(f, task, state); apply();
    for (const cache of caches) assert.ok(existsSync(cache), JSON.stringify(state));
  }
  t3State(f, task); apply('--keep', task);
  const live = await server(clone); apply();
  for (const cache of caches) assert.ok(existsSync(cache));
  const stopped = new Promise(resolvePromise => live.child.once('exit', resolvePromise)); live.child.kill(); await stopped;
  const log = join(clone, '.oner/001/oneshot.md'); mkdirSync(join(log, '..'), { recursive: true });
  writeFileSync(log, 'Status. waiting\n'); apply();
  assert.ok(existsSync(caches[0])); assert.equal(existsSync(caches[1]), false);
  writeFileSync(log, 'Status. done\n'); apply();
  assert.equal(existsSync(caches[0]), false); assert.ok(existsSync(join(task, 'node_modules/package')));
  for (const repo of [clone, dir]) assert.equal(readFileSync(join(repo, 'draft'), 'utf8'), 'uncommitted work');
});

test('wp-env stop preserves data and unused image cleanup preserves referenced images', () => {
  const f = fixture(); const d = dockerFixture(f);
  const args = ['--skip-git', '--skip-turbo', '--root', f.repo]; const env = { WP_ENV_HOME: d.home };
  assert.equal(f.run(tidy, args, f.repo, env).status, 0); assert.deepEqual(d.read(), d.initial);
  const normal = f.run(tidy, ['--yes', ...args], f.repo, env); assert.equal(normal.status, 0, normal.stderr);
  assert.deepEqual(d.read(), { ...d.initial, images: [d.initial.images[0], d.initial.images[2]] });
  const dry = f.run(tidy, ['--stop-wp-env', ...args], f.repo, env); assert.equal(dry.status, 0, dry.stderr);
  assert.match(dry.stdout, /wp-stop/); assert.deepEqual(d.read().running, ['container']);
  const kept = f.run(tidy, ['--stop-wp-env', '--yes', '--keep', join(d.home, 'wp-env-fixture/WordPress'), ...args], f.repo, env);
  assert.equal(kept.status, 0, kept.stderr); assert.deepEqual(d.read().running, ['container']);
  const stopped = f.run(tidy, ['--stop-wp-env', '--yes', ...args], f.repo, env);
  assert.equal(stopped.status, 0, stopped.stderr); assert.deepEqual(d.read().running, []);
  assert.deepEqual(d.read().volumes, ['database', 'uploads']);
  assert.deepEqual(d.read().images, [d.initial.images[0], d.initial.images[2]]);
  const repeat = f.run(tidy, ['--stop-wp-env', '--yes', ...args], f.repo, env);
  assert.equal(repeat.status, 0, repeat.stderr); assert.doesNotMatch(repeat.stdout, /wp-stop/);
});

test('wp-env stop defers active work and reports Docker failures without deleting data', () => {
  const f = fixture(); const dir = f.worktree('feature'); t3State(f, dir, { running: true });
  const d = dockerFixture(f);
  const args = ['--stop-wp-env', '--yes', '--skip-git', '--skip-turbo', '--skip-docker', '--root', f.repo];
  const env = { WP_ENV_HOME: d.home };
  for (const target of ['wp-content/plugins/active', 'wp-content/themes/active', 'custom']) {
    writeFileSync(join(d.home, 'wp-env-fixture/docker-compose.yml'), `volumes:\n  - '${f.repo}:/var/www/html/wp-content/plugins/main'\n  - '${dir}:/var/www/html/${target}'\n`);
    assert.equal(f.run(tidy, args, f.repo, env).status, 0); assert.deepEqual(d.read(), d.initial, target);
  }
  t3State(f, dir);
  d.write({ ...d.initial, failStop: true });
  const failed = f.run(tidy, args, f.repo, env); assert.equal(failed.status, 1);
  assert.match(failed.stdout, /stop failed/); assert.deepEqual(d.read().running, ['container']);
  assert.deepEqual(d.read().volumes, ['database', 'uploads']);
  d.write({ ...d.initial, failInspect: true });
  const inspect = f.run(tidy, ['--yes', '--skip-git', '--skip-wp-env', '--skip-turbo', '--root', f.repo], f.repo, env);
  assert.equal(inspect.status, 1); assert.deepEqual(d.read().images, d.initial.images);
});

test('wp-env stop rechecks task state after inventory and between containers', () => {
  for (const phase of ['inventory', 'stop']) {
    const f = fixture(); const dir = f.worktree('feature'); t3State(f, dir);
    const d = dockerFixture(f);
    writeFileSync(join(d.home, 'wp-env-fixture/docker-compose.yml'), `volumes:\n  - '${dir}:/var/www/html/wp-content/plugins/main'\n`);
    d.write({ ...d.initial, running: ['first', 'second'], busyAt: phase, database: join(f.env.DEV_TIDY_T3_HOME, 'userdata/statev2.sqlite') });
    const result = f.run(tidy, ['--yes', '--stop-wp-env', '--skip-git', '--skip-turbo', '--skip-docker', '--root', f.repo], f.repo, { WP_ENV_HOME: d.home });
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(d.read().running, phase === 'inventory' ? ['first', 'second'] : ['second']);
    assert.deepEqual(d.read().volumes, ['database', 'uploads']);
  }
});

test('wp-env stop preserves an active runtime Git clone', () => {
  const f = fixture(); const d = dockerFixture(f);
  t3State(f, join(d.home, 'wp-env-fixture/WordPress'), { running: true });
  const result = f.run(tidy, ['--yes', '--stop-wp-env', '--skip-git', '--skip-turbo', '--skip-docker', '--root', f.repo], f.repo, { WP_ENV_HOME: d.home });
  assert.equal(result.status, 0, result.stderr); assert.deepEqual(d.read(), d.initial);
});

test('wp-env stop preserves stack data when its source disappears after preview', () => {
  const f = fixture(); const dir = f.worktree('feature'); t3State(f, dir);
  const d = dockerFixture(f);
  const compose = join(d.home, 'wp-env-fixture/docker-compose.yml');
  writeFileSync(compose, `volumes:\n  - '${dir}:/var/www/html/wp-content/plugins/main'\n`);
  const args = ['--stop-wp-env', '--skip-git', '--skip-turbo', '--skip-docker', '--root', f.repo];
  const dry = f.run(tidy, args, f.repo, { WP_ENV_HOME: d.home }); assert.match(dry.stdout, /wp-stop/);
  f.runGit('worktree', 'remove', '--force', dir);
  const result = f.run(tidy, ['--yes', ...args], f.repo, { WP_ENV_HOME: d.home });
  assert.equal(result.status, 0, result.stderr); assert.ok(existsSync(compose)); assert.deepEqual(d.read(), d.initial);
});

test('normal orphan cleanup honors kept runtime clones and stack directories', () => {
  for (const relative of ['wp-env-fixture', 'wp-env-fixture/WordPress']) {
    const f = fixture(); const dir = f.worktree('feature'); t3State(f, dir);
    const d = dockerFixture(f); const compose = join(d.home, 'wp-env-fixture/docker-compose.yml');
    writeFileSync(compose, `volumes:\n  - '${dir}:/var/www/html/wp-content/plugins/main'\n`);
    f.runGit('worktree', 'remove', '--force', dir);
    const result = f.run(tidy, ['--yes', '--skip-git', '--skip-turbo', '--skip-docker', '--keep', join(d.home, relative), '--root', f.repo], f.repo, { WP_ENV_HOME: d.home });
    assert.equal(result.status, 0, result.stderr); assert.ok(existsSync(compose), relative); assert.deepEqual(d.read(), d.initial);
  }
});

test('explicit wp-env purge previews, removes live stacks and leaves unrelated resources', () => {
  for (const [runtime, project] of [[true, 'wp-env-fixture'], [false, 'wp-env-fixture'], [true, '0123456789abcdef0123456789abcdef']]) {
    const f = fixture(); const d = purgeFixture(f, runtime, project);
    const dry = d.run(); assert.equal(dry.status, 0, dry.stderr); assert.deepEqual(d.read(), d.initial);
    const applied = d.run('--yes'); assert.equal(applied.status, 0, applied.stderr);
    const state = d.read();
    assert.deepEqual(state.container.map(x => x.Id), ['other']);
    assert.deepEqual(state.volume.map(x => x.Name), ['other-data']);
    assert.deepEqual(state.image.map(x => x.Id), ['other-image']);
    assert.equal(existsSync(d.dir), false);
    assert.equal(readFileSync(join(f.repo, 'content'), 'utf8'), 'initial\n');
    const repeat = d.run('--yes'); assert.equal(repeat.status, 0, repeat.stderr);
    assert.deepEqual(d.read(), state);
  }
});

test('wp-env purge keeps resources shared with an unrelated container', () => {
  const f = fixture(); const d = purgeFixture(f); const state = structuredClone(d.initial);
  state.container[1].Name = '/wp-env-lookalike';
  state.container[1].Config.Labels = { 'com.docker.compose.project': 'demo-notes' };
  state.container[1].Image = 'wp-image';
  state.container[1].Mounts.push({ Type: 'volume', Name: 'wp-data' }, { Type: 'bind', Source: d.dir });
  state.container.push({ Id: 'outside', Name: '/wp-env-tools-db', Image: 'outside-image', Config: { Labels: { 'com.docker.compose.project': 'wp-env-tools', 'com.docker.compose.project.working_dir': f.repo } }, Mounts: [] });
  state.volume.push({ Name: 'wp-env-fixture_demo-notes-data', Labels: { 'com.docker.compose.project': 'demo-notes' } }, { Name: 'outside-data', Labels: { 'com.docker.compose.project': 'wp-env-tools' } });
  state.image.push({ Id: 'demo-notes-build', RepoTags: ['wp-env-fixture-demo-notes:latest'], Config: { Labels: { 'com.docker.compose.project': 'demo-notes' } } }, { Id: 'outside-image', RepoTags: ['wp-env-tools-db:latest'], Config: { Labels: { 'com.docker.compose.project': 'wp-env-tools' } } });
  state.image.push({ Id: 'outside-unused', RepoTags: ['wp-env-tools-unused:latest'], Config: { Labels: null } });
  d.write(state);
  const result = d.run('--yes'); assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(d.read().container.map(x => x.Id), ['other', 'outside']);
  assert.deepEqual(d.read().volume.map(x => x.Name), ['wp-data', 'other-data', 'wp-env-fixture_demo-notes-data', 'outside-data']);
  assert.deepEqual(d.read().image.map(x => x.Id), ['wp-image', 'other-image', 'demo-notes-build', 'outside-image', 'outside-unused']);
  assert.equal(readFileSync(join(d.dir, 'uploads'), 'utf8'), 'discarded WordPress uploads');
});

test('wp-env purge retries anonymous orphan resources only on the same Docker engine', () => {
  const f = fixture(); const d = purgeFixture(f, false); const state = structuredClone(d.initial);
  state.container[0].Image = 'mysql-image';
  state.container[0].Config.Labels = { 'com.docker.compose.project': '0123456789abcdef0123456789abcdef', 'com.docker.compose.project.working_dir': join(d.home, 'missing') };
  state.volume[0].Labels = null;
  state.image.push({ Id: 'mysql-image', RepoTags: ['mariadb:lts'], Config: { Labels: { 'com.docker.compose.project': '0123456789abcdef0123456789abcdef' } } });
  d.write({ ...state, fail: 'volume-rm' });
  assert.equal(d.run('--yes').status, 1);
  assert.ok(existsSync(join(d.home, '.dev-tidy-purge.json')));
  const failed = d.read(); delete failed.fail; failed.engine = 'another-engine'; d.write(failed);
  const wrong = d.run('--yes'); assert.equal(wrong.status, 1); assert.deepEqual(d.read(), failed);
  failed.engine = 'fixture-engine'; failed.fail = 'image-rm'; d.write(failed);
  assert.equal(d.run('--yes').status, 1);
  const imageFailed = d.read(); delete imageFailed.fail; d.write(imageFailed);
  const retry = d.run('--yes'); assert.equal(retry.status, 0, retry.stderr);
  assert.deepEqual(d.read().volume.map(x => x.Name), ['other-data']);
  assert.deepEqual(d.read().image.map(x => x.Id), ['other-image']);
  assert.equal(existsSync(join(d.home, '.dev-tidy-purge.json')), false);
});

test('wp-env purge retains retry ownership while an unrelated container temporarily shares a volume', () => {
  const f = fixture(); const d = purgeFixture(f, false); const state = structuredClone(d.initial);
  state.volume[0].Labels = null;
  d.write({ ...state, fail: 'volume-rm' }); assert.equal(d.run('--yes').status, 1);
  const shared = d.read(); shared.container[0].Mounts.push({ Type: 'volume', Name: 'wp-data' }); shared.fail = 'image-rm'; d.write(shared);
  assert.equal(d.run('--yes').status, 1);
  assert.ok(JSON.parse(readFileSync(join(d.home, '.dev-tidy-purge.json'), 'utf8')).volumes['wp-data'] !== undefined);
  const released = d.read(); released.container[0].Mounts.pop(); delete released.fail; d.write(released);
  const result = d.run('--yes'); assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(d.read().volume.map(x => x.Name), ['other-data']);
  assert.deepEqual(d.read().container, [d.initial.container[1]]);
});

test('wp-env purge trusts proven ownership over an overlapping foreign project prefix', () => {
  const f = fixture(); const d = purgeFixture(f); const state = structuredClone(d.initial);
  state.volume[0].Name = 'wp-env-fixture_data'; state.volume[0].Labels = null;
  state.container[0].Mounts[0].Name = 'wp-env-fixture_data';
  state.container[1].Config.Labels = { 'com.docker.compose.project': 'wp-env', 'com.docker.compose.project.working_dir': f.repo };
  d.write(state);
  const result = d.run('--yes'); assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(d.read().volume.map(x => x.Name), ['other-data']);
  assert.deepEqual(d.read().image.map(x => x.Id), ['other-image']);
  assert.deepEqual(d.read().container, [state.container[1]]);
});

test('wp-env purge normalizes implicit tags and resumes a partly removed runtime', () => {
  const f = fixture(); const d = purgeFixture(f); const state = structuredClone(d.initial);
  writeFileSync(join(d.dir, 'docker-compose.yml'), 'services:\n  admin:\n    image: docker.io/library/phpmyadmin\n');
  state.image.push({ Id: 'admin-image', RepoTags: ['phpmyadmin:latest'], Config: { Labels: null } });
  d.write({ ...state, fail: 'volume-rm' }); assert.equal(d.run('--yes').status, 1);
  rmSync(join(d.dir, 'docker-compose.yml'));
  const failed = d.read(); delete failed.fail; d.write(failed);
  const retry = d.run('--yes'); assert.equal(retry.status, 0, retry.stderr);
  assert.deepEqual(d.read().image.map(x => x.Id), ['other-image', 'mysql-image']);
  assert.equal(existsSync(d.dir), false);
});

test('wp-env purge preserves retry evidence after failure and detects a new shared reference', () => {
  for (const failure of ['inspect', 'volume-rm', 'new-reference']) {
    const f = fixture(); const d = purgeFixture(f);
    d.write({ ...d.initial, ...(failure === 'new-reference' ? { shareAfterRemove: true } : { fail: failure }) });
    const result = d.run('--yes'); assert.equal(result.status, 1, result.stderr);
    assert.ok(existsSync(join(d.dir, 'docker-compose.yml')));
    assert.ok(d.read().volume.some(x => x.Name === 'wp-data'));
    if (failure === 'inspect') assert.deepEqual(d.read().container, d.initial.container);
    const state = d.read(); delete state.fail; delete state.shareAfterRemove;
    state.container = state.container.map(x => x.Id === 'other' ? d.initial.container[1] : x);
    d.write(state);
    const retry = d.run('--yes'); assert.equal(retry.status, 0, retry.stderr);
    assert.deepEqual(d.read().image.map(x => x.Id), ['other-image']);
    assert.equal(existsSync(d.dir), false);
  }
});

test('wp-env purge rejects conflicting modes and a source checkout as runtime home', () => {
  const f = fixture(); const d = purgeFixture(f);
  for (const args of [['--stop-wp-env'], ['--ports-only'], ['--keep', f.repo]]) {
    const result = d.run('--yes', ...args); assert.equal(result.status, 1); assert.deepEqual(d.read(), d.initial);
  }
  const unsafe = f.run(tidy, ['--purge-wp-env', '--yes'], f.repo, { WP_ENV_HOME: f.repo });
  assert.equal(unsafe.status, 1); assert.equal(readFileSync(join(f.repo, 'content'), 'utf8'), 'initial\n');
  assert.deepEqual(d.read(), d.initial);
});

test('forced cleanup cannot drop a checkout while a real build process runs', async () => {
  const f = fixture(); const dir = f.worktree('feature');
  const child = spawn(process.execPath, ['-e', 'setInterval(()=>{},1000); console.log("ready")', 'build'], { cwd: dir, stdio: ['ignore', 'pipe', 'pipe'] });
  children.push(child);
  await new Promise((resolvePromise, reject) => { child.once('error', reject); child.stdout.once('data', resolvePromise); });
  const result = f.run(tidy, ['--drop', dir, '--yes']);
  assert.equal(result.status, 1); assert.match(result.stderr, /build, test, install, or migration running/);
  assert.ok(existsSync(dir)); assert.equal(child.exitCode, null);
});

test('T3 cleanup preserves a branch renamed outside its task records', () => {
  const f = fixture(); const dir = f.worktree('feature'); t3State(f, dir);
  f.runGit('-C', dir, 'branch', '-m', 'renamed');
  const result = f.run(tidy, ['--yes', '--kept', '--root', f.repo, '--skip-docker', '--skip-wp-env']);
  assert.equal(result.status, 0, result.stderr); assert.match(result.stdout, /branch differs from checkout/);
  assert.ok(existsSync(dir)); assert.equal(f.runGit('rev-parse', 'renamed'), f.sha);
});

test('T3 cleanup keeps committed submodule work that no remote holds', () => {
  const f = fixture(); const dir = f.worktree('feature');
  f.runGit('-C', dir, '-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', f.repo, 'core');
  f.runGit('-C', dir, 'commit', '-qm', 'Add submodule');
  t3State(f, dir);
  f.runGit('-C', join(dir, 'core'), 'config', 'user.name', 'Fixture');
  f.runGit('-C', join(dir, 'core'), 'config', 'user.email', 'fixture@example.test');
  writeFileSync(join(dir, 'core/content'), 'unpublished submodule work\n');
  f.runGit('-C', join(dir, 'core'), 'commit', '-qam', 'Keep unpublished work');
  f.runGit('-C', dir, 'add', 'core'); f.runGit('-C', dir, 'commit', '-qm', 'Update submodule');
  const tip = f.runGit('-C', dir, 'rev-parse', 'HEAD');
  const result = f.run(tidy, ['--yes', '--kept', '--root', f.repo, '--skip-docker', '--skip-wp-env'], f.repo, { FIXTURE_SHA: tip });
  assert.equal(result.status, 0, result.stderr); assert.match(result.stdout, /submodule has local work/);
  assert.equal(readFileSync(join(dir, 'core/content'), 'utf8'), 'unpublished submodule work\n');
});

test('capability discovery works without optional tools, stores or project roots', () => {
  const f = fixture(); const home = join(f.root, 'empty-home'); const bin = join(f.root, 'minimal-bin');
  mkdirSync(home); mkdirSync(bin);
  for (const name of ['bash', 'dirname', 'basename', 'uname']) {
    const executable = execFileSync('which', [name], { encoding: 'utf8' }).trim(); symlinkSync(executable, join(bin, name));
  }
  const env = { HOME: home, PATH: bin, WP_ENV_HOME: join(home, '.wp-env') };
  const result = f.run(tidy, ['--capabilities'], f.repo, env);
  assert.equal(result.status, 0, result.stderr);
  for (const module of ['git', 'roots', 't3', 'docker', 'wp-env']) assert.match(result.stdout, new RegExp(`${module}\\tabsent\\t`));
  const cleanup = f.run(tidy, ['--skip-git', '--skip-turbo'], f.repo, env);
  assert.equal(cleanup.status, 0, cleanup.stderr);
  assert.match(cleanup.stdout, /Would remove 0 worktree\(s\), 0 branch\(es\), 0 wp-env stack\(s\)/);
});

test('capability discovery reports unknown app state without invoking Git or GitHub', () => {
  const f = fixture(); const log = join(f.root, 'unexpected-tool-calls');
  for (const name of ['git', 'gh']) writeFileSync(join(f.root, 'bin', name), `#!/bin/sh\nprintf '%s\\n' "$*" >> '${log}'\nexit 99\n`, { mode: 0o755 });
  const state = join(f.env.DEV_TIDY_T3_HOME, 'userdata'); mkdirSync(state, { recursive: true });
  writeFileSync(join(state, 'statev2.sqlite'), 'corrupt state');
  writeFileSync(join(f.root, 'bin/docker'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  const result = f.run(tidy, ['--capabilities', '--root', f.repo], f.repo, { WP_ENV_HOME: join(f.root, 'missing-wp') });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /git\tavailable\t/); assert.match(result.stdout, /t3\tunknown\t/);
  assert.match(result.stdout, /docker\tblocked\t/); assert.match(result.stdout, /wp-env\tunknown\t/);
  assert.equal(existsSync(log), false);
  assert.equal(readFileSync(join(state, 'statev2.sqlite'), 'utf8'), 'corrupt state');
});

test('capability discovery sees orphan WordPress resources without a runtime directory', () => {
  const f = fixture(); const script = '#!/bin/sh\ncase "$1" in\ninfo) exit 0;;\nps) echo "wp-env-orphan-wordpress-1 wp-env-orphan";;\nimages) echo "wp-env-orphan-wordpress";;\n*) exit 99;;\nesac\n';
  writeFileSync(join(f.root, 'bin/docker'), script, { mode: 0o755 });
  const result = f.run(tidy, ['--capabilities'], f.repo, { WP_ENV_HOME: join(f.root, 'missing-wp') });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /docker\tavailable\t/); assert.match(result.stdout, /wp-env\tavailable\t/);
});

test('standalone discovery and Chrome modes reject cleanup mode combinations', () => {
  const f = fixture();
  for (const args of [['--capabilities', '--yes'], ['--capabilities', '--chrome-clones'], ['--chrome-clones', '--purge-wp-env'], ['--chrome-clones', '--stop-wp-env']]) {
    const result = f.run(tidy, args);
    assert.equal(result.status, 1, `${args}: ${result.stderr}`);
    assert.match(result.stderr, /standalone/);
    assert.equal(readFileSync(join(f.repo, 'content'), 'utf8'), 'initial\n');
  }
});

const devservers = resolve('bin/devservers.mjs');
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const strays = [];
afterEach(() => { for (const pid of strays.splice(0)) if (alive(pid)) process.kill(pid, 'SIGKILL'); });
const until = async (check, ms = 15000) => { const end = Date.now() + ms; while (!check() && Date.now() < end) await new Promise(r => setTimeout(r, 100)); return check(); };

function devServer(cwd, { spin = false } = {}) {
  const code = `const c=require('child_process').spawn(process.execPath,['-e','setInterval(()=>{},1e9)'],{stdio:'ignore'});
${spin ? "setInterval(()=>{const e=Date.now()+90;while(Date.now()<e);},100);" : ''}
require('http').createServer((q,s)=>s.end('ok')).listen(0,'127.0.0.1',function(){console.log(this.address().port+' '+c.pid)})`;
  return new Promise((resolvePromise, reject) => {
    const child = spawn(process.execPath, ['-e', code], { cwd, stdio: ['ignore', 'pipe', 'pipe'] });
    children.push(child);
    child.once('error', reject);
    child.stdout.once('data', data => {
      const [port, grandchild] = String(data).trim().split(' ').map(Number);
      strays.push(grandchild);
      resolvePromise({ child, port, grandchild });
    });
  });
}

function reaper(f, args, pressure = 'normal') {
  return spawnSync(process.execPath, [devservers, ...args, '--root', f.root], {
    encoding: 'utf8', timeout: 60000, env: { ...process.env, DEVSERVERS_STATE: join(f.root, 'devservers'), DEVSERVERS_PRESSURE: pressure } });
}

test('an idle worktree dev server stops with its children, and other listeners stay', async () => {
  const f = fixture(); const dir = f.worktree('feature');
  const idle = await devServer(dir); f.launch(dir, idle.port);
  const primary = await devServer(f.repo); f.launch(f.repo, primary.port);
  const unlisted = await server(dir);
  const result = reaper(f, ['reap', '--idle', '0s']);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, new RegExp(`stopped  .*feature port ${idle.port} `));
  assert.ok(await until(() => !alive(idle.child.pid) && !alive(idle.grandchild)), 'server tree still running');
  assert.ok(alive(primary.child.pid), 'a server in the primary checkout was stopped');
  assert.ok(alive(unlisted.child.pid), 'a listener that is no dev server was stopped');
  assert.match(readFileSync(join(f.root, 'devservers/reaped.log'), 'utf8'), new RegExp(`stopped .*feature port ${idle.port} .* at normal memory pressure`));
});

test('a dev server keeps running while a client is connected or before its idle limit', async () => {
  const f = fixture(); const dir = f.worktree('feature');
  const s = await devServer(dir); f.launch(dir, s.port);
  assert.match(reaper(f, ['reap', '--idle', '1m']).stdout, /kept .* idle 0m/);
  const socket = (await import('node:net')).connect(s.port, '127.0.0.1');
  await new Promise(r => socket.once('connect', r));
  try {
    const result = reaper(f, ['reap', '--idle', '0s']);
    assert.match(result.stdout, /kept .* 1 client\(s\)/);
    assert.ok(alive(s.child.pid));
  } finally { socket.destroy(); }
});

test('a dev server busy on CPU counts as active, an idle one past its limit stops', async () => {
  const f = fixture();
  const busy = await devServer(f.worktree('busy'), { spin: true }); f.launch(join(f.repo, '.claude/worktrees/busy'), busy.port);
  const idle = await devServer(f.worktree('idle')); f.launch(join(f.repo, '.claude/worktrees/idle'), idle.port);
  assert.equal(reaper(f, ['reap', '--idle', '1h']).status, 0);
  const states = join(f.root, 'devservers/servers');
  for (const name of readdirSync(states)) {
    const file = join(states, name); const state = JSON.parse(readFileSync(file, 'utf8'));
    writeFileSync(file, JSON.stringify({ ...state, sampledAt: state.sampledAt - 2, activeAt: state.activeAt - 7200 }));
  }
  await new Promise(r => setTimeout(r, 2000));
  const result = reaper(f, ['reap', '--idle', '1h']);
  assert.match(result.stdout, /kept .*busy port/);
  assert.match(result.stdout, /stopped .*idle port/);
  assert.ok(alive(busy.child.pid));
  assert.ok(await until(() => !alive(idle.child.pid)));
});

test('the gate passes at normal pressure and holds at critical after stopping idle servers', async () => {
  const f = fixture(); const dir = f.worktree('feature');
  const s = await devServer(dir); f.launch(dir, s.port);
  const normal = reaper(f, ['gate']);
  assert.equal(normal.status, 0); assert.match(normal.stdout, /ok memory pressure normal/);
  assert.ok(alive(s.child.pid));
  const critical = reaper(f, ['gate', '--wait', '0s', '--idle', '0s'], 'critical');
  assert.equal(critical.status, 75, critical.stderr);
  assert.match(critical.stdout, /memory pressure is critical\. Defer/);
  assert.ok(await until(() => !alive(s.child.pid)));
});

test('the gate holds at warning pressure after stopping idle servers', async () => {
  const f = fixture(); const dir = f.worktree('feature');
  const s = await devServer(dir); f.launch(dir, s.port);
  const warning = reaper(f, ['gate', '--wait', '0s', '--idle', '0s'], 'warning');
  assert.equal(warning.status, 75, warning.stdout);
  assert.match(warning.stdout, /memory pressure is warning\. Defer/);
  assert.ok(await until(() => !alive(s.child.pid)));
});

const freePort = () => new Promise((resolvePromise) => {
  const probe = netModule.createServer().listen(0, '127.0.0.1', () => { const { port } = probe.address(); probe.close(() => resolvePromise(port)); });
});
const listener = (port) => Number(spawnSync('lsof', ['-ti', `tcp:${port}`, '-sTCP:LISTEN'], { encoding: 'utf8' }).stdout.trim().split('\n')[0]);
const ageState = (f, seconds) => {
  const states = join(f.root, 'devservers/servers');
  for (const name of readdirSync(states)) {
    const file = join(states, name); const state = JSON.parse(readFileSync(file, 'utf8'));
    writeFileSync(file, JSON.stringify({ ...state, sampledAt: state.sampledAt - 2, activeAt: state.activeAt - seconds }));
  }
};

test('a preview outlives the command that started it and stays up to an hour idle', async () => {
  const f = fixture(); const dir = f.worktree('feature');
  const port = await freePort();
  writeFileSync(join(dir, 'serve.sh'), `"${process.execPath}" -e "require('http').createServer((q,s)=>s.end('preview')).listen(${port},'127.0.0.1')"\n`);
  const started = spawnSync(process.execPath, [devservers, 'preview', '--port', String(port), '--', 'bash', 'serve.sh'], {
    cwd: dir, encoding: 'utf8', timeout: 60000, env: { ...process.env, TZ: 'UTC', DEVSERVERS_STATE: join(f.root, 'devservers') } });
  assert.equal(started.status, 0, started.stderr);
  assert.match(started.stdout, new RegExp(`http://localhost:${port}`));
  const pid = listener(port); if (pid > 0) strays.push(pid);
  assert.ok(pid && alive(pid), 'the preview is not listening after its starter exited');
  assert.equal(await (await fetch(`http://localhost:${port}/`)).text(), 'preview');
  const group = (p) => spawnSync('ps', ['-o', 'pgid=', '-p', String(p)], { encoding: 'utf8' }).stdout.trim();
  assert.notEqual(group(pid), group(process.pid), 'the preview shares the starter process group, so ending the turn kills it');
  const elsewhere = spawnSync(process.execPath, [devservers, 'status', '--root', f.root], {
    encoding: 'utf8', env: { ...process.env, TZ: 'America/New_York', DEVSERVERS_STATE: join(f.root, 'devservers') } });
  assert.match(elsewhere.stdout, /feature preview port/, 'a hook in another time zone lost the preview');
  assert.match(reaper(f, ['reap'], 'warning').stdout, /kept .*preview/);
  ageState(f, 1800);
  await new Promise(r => setTimeout(r, 2000));
  assert.match(reaper(f, ['reap'], 'warning').stdout, /kept .*preview/);
  assert.ok(alive(pid), 'a preview idle 30 minutes was stopped at warning pressure');
  ageState(f, 3600);
  await new Promise(r => setTimeout(r, 2000));
  assert.match(reaper(f, ['reap'], 'warning').stdout, /stopped .*preview/);
  assert.ok(await until(() => !alive(pid)));
});

test('a preview stops at its idle minute under critical pressure', async () => {
  const f = fixture(); const dir = f.worktree('feature');
  const port = await freePort(); f.launch(dir, port);
  const serve = `require('http').createServer((q,s)=>s.end('preview')).listen(${port},'127.0.0.1')`;
  const started = spawnSync(process.execPath, [devservers, 'preview', '--port', String(port), '--', process.execPath, '-e', serve], {
    cwd: dir, encoding: 'utf8', timeout: 60000, env: { ...process.env, DEVSERVERS_STATE: join(f.root, 'devservers') } });
  assert.equal(started.status, 0, started.stderr);
  const pid = listener(port); if (pid > 0) strays.push(pid);
  reaper(f, ['reap'], 'critical');
  ageState(f, 120);
  await new Promise(r => setTimeout(r, 2000));
  assert.match(reaper(f, ['reap'], 'critical').stdout, /stopped .*preview/);
  assert.ok(await until(() => !alive(pid)));
});

test('an explicit idle limit applies to a preview', async () => {
  const f = fixture(); const dir = f.worktree('feature');
  const port = await freePort();
  const serve = `require('http').createServer((q,s)=>s.end('preview')).listen(${port},'127.0.0.1')`;
  const started = spawnSync(process.execPath, [devservers, 'preview', '--port', String(port), '--', process.execPath, '-e', serve], {
    cwd: dir, encoding: 'utf8', timeout: 60000, env: { ...process.env, DEVSERVERS_STATE: join(f.root, 'devservers') } });
  assert.equal(started.status, 0, started.stderr);
  const pid = listener(port); if (pid > 0) strays.push(pid);
  assert.match(reaper(f, ['reap', '--idle', '0s']).stdout, /stopped .*preview/);
  assert.ok(await until(() => !alive(pid)));
});

test('a preview that backgrounds its server and exits fails and leaves nothing running', async () => {
  const f = fixture(); const dir = f.worktree('feature');
  const pidFile = join(f.root, 'background.pid');
  const keep = `require('fs').writeFileSync(${JSON.stringify(pidFile)}, String(process.pid)); setInterval(()=>{},1e9)`;
  const started = spawnSync(process.execPath, [devservers, 'preview', '--port', String(await freePort()), '--wait', '5s', '--', 'sh', '-c', `"${process.execPath}" -e "${keep.replace(/"/g, '\\"')}" & sleep 1`], {
    cwd: dir, encoding: 'utf8', timeout: 60000, env: { ...process.env, DEVSERVERS_STATE: join(f.root, 'devservers') } });
  assert.equal(started.status, 1, started.stdout);
  assert.match(started.stderr, /its command exited/);
  const pid = Number(readFileSync(pidFile, 'utf8')); if (pid > 0) strays.push(pid);
  assert.ok(await until(() => !alive(pid), 8000), 'the backgrounded server still runs');
});

test('a preview whose command exits before it listens fails with its log', () => {
  const f = fixture(); const dir = f.worktree('feature');
  const started = spawnSync(process.execPath, [devservers, 'preview', '--port', '1', '--wait', '10s', '--', process.execPath, '-e', "console.error('boom: the cause'); console.log('ok'); process.exit(3)"], {
    cwd: dir, encoding: 'utf8', timeout: 60000, env: { ...process.env, DEVSERVERS_STATE: join(f.root, 'devservers') } });
  assert.equal(started.status, 1);
  assert.match(started.stderr, /boom: the cause\n(.|\n)*ok|ok\n(.|\n)*boom: the cause/);
});

test('a Next.js telemetry flush left behind by a stopped server is stopped', async () => {
  const f = fixture(); const dir = f.worktree('feature');
  const script = join(dir, 'node_modules/next/dist/telemetry/detached-flush.js');
  mkdirSync(join(script, '..'), { recursive: true });
  writeFileSync(script, "require('child_process').spawn(process.execPath,['-e','setInterval(()=>{},1e9)'],{stdio:'ignore'});setInterval(()=>{},1e9);require('fs').writeFileSync(process.argv[4],String(process.pid))");
  const pidFile = join(f.root, '_events_1.json');
  spawnSync('sh', ['-c', `"${process.execPath}" "${script}" dev "${dir}" _events_1.json >/dev/null 2>&1 &`], { cwd: f.root });
  assert.ok(await until(() => existsSync(pidFile) && readFileSync(pidFile, 'utf8')));
  const pid = Number(readFileSync(pidFile, 'utf8')); strays.push(pid);
  assert.ok(alive(pid));
  assert.match(reaper(f, ['reap', '--idle', '1h']).stdout, /^(?!.*telemetry)/s);
  assert.ok(alive(pid), 'a fresh flush was stopped');
  const result = reaper(f, ['reap', '--idle', '0s']);
  assert.match(result.stdout, /stopped  Next\.js telemetry flush .*feature pid \d+/);
  assert.ok(await until(() => !alive(pid)));
});
