import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { Writable } from 'node:stream';
import { test } from 'node:test';
import { media, projects } from '../panel/projects.mjs';
import { projectKeys } from '../skills/oneshot/repo-context.mjs';
import { changeAccess, createTeam } from '../panel/git-workspace/team.mjs';

const projectId = 'p-0ffff00000';
const uuid = '92d9434e-c523-40d1-b01a-1d3dfe157ae1';
const attachment = 'd'.repeat(64) + '.png';

function fixture(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'projects-scope-')));
  const home = join(root, 'workspace');
  const previous = process.env.ONER_WORKSPACE;
  process.env.ONER_WORKSPACE = home;
  t.after(() => {
    if (previous === undefined) delete process.env.ONER_WORKSPACE;
    else process.env.ONER_WORKSPACE = previous;
    rmSync(root, { recursive: true, force: true });
  });
  const put = (path, data) => {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, typeof data === 'string' ? data : JSON.stringify(data));
  };
  const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, '-c', 'user.name=Demo', '-c', 'user.email=demo@example.test', ...args], {
    encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
  const connect = (name, seeded = true, storage = 'projects/work') => {
    const source = join(root, name);
    const remote = join(root, name + '.git');
    const origin = 'example.test/studio/' + name;
    put(join(source, 'oner.json'), { format: 1 });
    put(join(source, 'projects', projectId + '.json'), { id: projectId, name, repos: { [origin]: { role: 'app' } } });
    if (seeded) {
      put(join(source, storage, 'catalog.json'), { version: 1, projects: [{ id: projectId, items: [{
        id: 'TEST-1', uuid, title: name + ' guide', kind: 'task', bucket: 'work', status: 'To do',
        description: '', comments: [], attachments: [{ localFile: attachment }],
      }] }] });
      put(join(source, storage, 'media', attachment), name);
    }
    git(source, 'init', '-qb', 'main');
    git(source, 'add', '.');
    git(source, 'commit', '-qm', 'Fixture');
    git(source, 'clone', '-q', '--bare', '.', remote);
    createTeam(home, null, name).connect(remote);
    changeAccess(home, [origin], 'team', name);
    return { remote, origin, source, git, head: () => git(remote, 'rev-parse', 'HEAD') };
  };
  return { connect, home, put };
}

function scopeFor(data, name) {
  const project = data.projects.find(p => p.workspace === name);
  return { scope: project.scope, project: project.id, team: data.workspaces[project.scope].version };
}

test('a local workspace addressed through a symlink keeps the same project keys offline', t => {
  const { connect, home } = fixture(t);
  const { remote } = connect('atlas');
  const alias = join(home, 'git-address');
  symlinkSync(dirname(remote), alias);
  const address = join(alias, 'atlas.git');
  const direct = join(home, 'git-remote');
  symlinkSync(remote, direct);
  const key = projectKeys('atlas', address)(projectId);
  assert.equal(projectKeys('atlas', direct)(projectId), key);
  renameSync(remote, remote + '.offline');
  assert.equal(projectKeys('atlas', address)(projectId), key);
  assert.equal(projectKeys('atlas', direct)(projectId), key);
});

async function loadMedia(path) {
  const chunks = [];
  const res = new Writable({ write(chunk, encoding, done) { chunks.push(chunk); done(); } });
  res.writeHead = status => { assert.equal(status, 200); };
  return await media(path, undefined, res) ? Buffer.concat(chunks).toString() : null;
}

test('Projects isolates colliding records, writers, media and local overlays in two named workspaces', async t => {
  const { connect, home, put } = fixture(t);
  const a = connect('atlas');
  const b = connect('forge');
  put(join(home, 'projects/work/visual-portfolio-media', attachment), 'personal image');
  const personal = { action: 'create', project: 'personal', uuid, title: 'Private journal', kind: 'document' };
  const data = projects();
  assert.equal(data.items.length, 2, 'both named workspace catalogs are visible');
  const atlas = scopeFor(data, 'atlas');
  const forge = scopeFor(data, 'forge');
  assert.notEqual(atlas.scope, forge.scope);
  assert.deepEqual(projects(personal), { uuid });
  assert.equal(projects({ ...atlas, action: 'identify', name: 'Ada' }).writer, 'Ada');
  assert.equal(projects({ ...forge, action: 'identify', name: 'Ben' }).writer, 'Ben');
  const edit = { action: 'edit', uuid, before: { title: 'atlas guide' }, changes: { title: 'Atlas revision' } };
  const forgeHead = b.head();
  assert.equal(projects({ ...forge, ...edit, writer: 'Ada' }).status, 409);
  assert.equal(projects({ ...atlas, ...edit, project: forge.project, writer: 'Ada' }).status, 409);
  assert.deepEqual(projects({ ...atlas, ...edit, writer: 'Ada' }), { uuid });
  assert.equal(b.head(), forgeHead);
  assert.deepEqual(projects({ action: 'edit', scope: atlas.scope, uuid,
    before: { title: 'Atlas revision' }, changes: { title: 'Private Atlas draft' } }), { uuid });
  const items = Object.fromEntries(projects().items.map(i => [i.scope ?? 'personal', i.title]));
  assert.deepEqual(items, { [atlas.scope]: 'Private Atlas draft', [forge.scope]: 'forge guide', personal: 'Private journal' });
  assert.equal(projects(undefined, null, uuid, atlas.scope).items.find(i => i.scope === atlas.scope).title, 'Atlas revision');
  assert.deepEqual(projects().people, []);
  assert.deepEqual(projects().workspaces[atlas.scope].people, ['Ada']);
  assert.deepEqual(projects().workspaces[forge.scope].people, ['Ben']);
  assert.equal(await loadMedia('team/' + atlas.scope + '/' + attachment), 'atlas');
  assert.equal(await loadMedia('team/' + forge.scope + '/' + attachment), 'forge');
  const syncLock = join(home, 'teams/atlas/sync.lock');
  mkdirSync(syncLock);
  assert.equal(await loadMedia('team/' + atlas.scope + '/' + attachment), 'atlas', 'confirmed media stays readable during sync');
  rmSync(syncLock, { recursive: true });
  assert.equal(await loadMedia('personal/' + attachment), 'personal image');
  assert.equal(await loadMedia('team/' + 'a'.repeat(64) + '/' + attachment), null);
  const atlasHead = a.head();
  assert.equal(projects({ ...atlas, action: 'edit', writer: 'Ada', uuid,
    before: { project: atlas.project }, changes: { project: forge.project } }).status, 409);
  changeAccess(home, [a.origin], 'rules', 'atlas');
  assert.equal(projects({ ...atlas, ...edit, writer: 'Ada' }).status, 409);
  assert.equal(a.head(), atlasHead);
  createTeam(home, null, 'atlas').connect('--personal');
  assert.equal(await loadMedia('team/' + atlas.scope + '/' + attachment), null);
  assert.equal(projects().items.find(i => i.scope === forge.scope).title, 'forge guide');
  assert.equal(projects().items.find(i => !i.scope).title, 'Private journal');
});

test('a project without a catalog accepts first work and only confirms the intended destination', t => {
  const { connect } = fixture(t);
  const { remote } = connect('empty', false);
  const scope = scopeFor(projects(), 'empty');
  assert.equal(projects({ ...scope, action: 'identify', name: 'Ada' }).writer, 'Ada');
  const create = { ...scope, writer: 'Ada', action: 'create', uuid: randomUUID(), kind: 'task', title: 'First task' };
  renameSync(remote, remote + '.offline');
  assert.equal(projects(create).status, 503);
  assert.equal(projects().items.length, 0);
  renameSync(remote + '.offline', remote);
  assert.deepEqual(projects(create), { uuid: create.uuid });
  assert.deepEqual(projects(create), { uuid: create.uuid });
  assert.deepEqual(projects().items.map(i => [i.scope, i.title]), [[scope.scope, 'First task']]);
});
test('a same-destination reconnect keeps the team writer and rejects a stale request', t => {
  const { connect, home } = fixture(t);
  const { remote } = connect('atlas');
  const before = scopeFor(projects(), 'atlas');
  assert.equal(projects({ ...before, action: 'identify', name: 'Ada' }).writer, 'Ada');
  createTeam(home, null, 'atlas').connect(remote);
  const current = projects();
  const after = scopeFor(current, 'atlas');
  assert.notEqual(after.team, before.team);
  assert.equal(current.workspaces[after.scope].writer, 'Ada');
  const create = { action: 'create', uuid: randomUUID(), kind: 'task', title: 'After connecting', writer: 'Ada' };
  assert.equal(projects({ ...before, ...create }).status, 409);
  assert.deepEqual(projects({ ...after, ...create }), { uuid: create.uuid });
});

test('a Rules-only connection refreshes Git without enabling shared saves', t => {
  const { connect, home, put } = fixture(t);
  const { origin, head, source, git, remote } = connect('atlas');
  const scope = scopeFor(projects(), 'atlas');
  const inaccessible = 'p-0ffff00001';
  const privateRepo = 'example.test/studio/personal';
  put(join(source, 'projects', inaccessible + '.json'), { id: inaccessible, name: 'A personal checkout',
    repos: { [privateRepo]: { role: 'app' } } });
  git(source, 'add', '.');
  git(source, 'commit', '-qm', 'Project fixture');
  git(source, 'push', '-q', remote, 'main');
  assert.deepEqual(projects({ ...scope, action: 'refresh' }), {});
  const privateProject = projects().projects.find(project => project.name === 'A personal checkout').id;
  const before = head();
  changeAccess(home, [origin], 'rules', 'atlas');
  changeAccess(home, [privateRepo], 'personal', 'atlas');
  assert.deepEqual(projects({ ...scope, project: privateProject, action: 'refresh' }), {});
  assert.equal(projects({ ...scope, action: 'create', uuid: randomUUID(), kind: 'task', title: 'Refused' }).status, 409);
  assert.equal(head(), before);
});

test('unmigrated personal work cannot be stranded by a new Projects write', t => {
  const { home, put } = fixture(t);
  put(join(home, 'products/local.json'), { version: 1, items: [], edits: [] });
  const result = projects({ action: 'create', project: 'personal', uuid: randomUUID(), kind: 'task', title: 'Waiting for migration' });
  assert.equal(result.status, 409);
  assert.match(result.error, /migrat/i);
  assert.match(projects().warning, /migrat/i);
});

test('unmigrated team work cannot be stranded by a new shared save', t => {
  const { connect } = fixture(t);
  const old = connect('atlas', true, 'products');
  const healthy = connect('forge', false);
  const data = projects();
  const atlas = scopeFor(data, 'atlas');
  const forge = scopeFor(data, 'forge');
  assert.match(data.warning, /atlas needs migration/);
  const before = old.head();
  assert.equal(projects({ ...atlas, action: 'identify', name: 'Ada' }).status, 409);
  assert.equal(projects({ ...atlas, action: 'create', title: 'Blocked task', kind: 'task', writer: 'Ada', uuid: randomUUID() }).status, 409);
  assert.equal(old.head(), before);
  const healthyBefore = healthy.head();
  assert.equal(projects({ ...forge, action: 'identify', name: 'Ben' }).writer, 'Ben');
  const uuid = randomUUID();
  assert.deepEqual(projects({ ...forge, action: 'create', title: 'Healthy team', kind: 'task', writer: 'Ben', uuid }), { uuid });
  assert.notEqual(healthy.head(), healthyBefore);
});

const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const imageChange = (action, project, image = png, previous = null) => ({
  action, project, uuid: randomUUID(), operation: randomUUID(), image, previous,
});

test('project images and private portraits have separate revisions, even after removal', t => {
  fixture(t);
  const local = () => projects().projects.find(p => p.id === 'personal').logo;
  const logo = imageChange('logo', 'personal');
  assert.equal(local(), null);
  assert.deepEqual(projects(logo), { uuid: logo.uuid });
  assert.equal(local().revision, logo.operation);
  assert.equal(projects().avatar, null);
  assert.equal(projects(imageChange('avatar', 'personal')).error, undefined);
  assert.notEqual(projects().avatar.src, local().src);
  assert.equal(projects(imageChange('logo', 'personal', 'bad', logo.operation)).status, 400);
  const remove = imageChange('logo', 'personal', null, logo.operation);
  assert.deepEqual(projects(remove), { uuid: remove.uuid });
  assert.equal(local().src, undefined);
  assert.equal(projects(logo).status, 409);
  assert.ok(projects().avatar.src);
});

test('shared images reject stale destinations and isolate matching names across teams', t => {
  const { connect, home } = fixture(t);
  const a = connect('atlas'), b = connect('forge');
  const data = projects();
  const atlas = scopeFor(data, 'atlas'), forge = scopeFor(data, 'forge');
  for (const target of [atlas, forge]) assert.equal(projects({ ...target, action: 'identify', name: 'Robin' }).writer, 'Robin');
  const change = { ...imageChange('avatar', atlas.project), ...atlas, writer: 'Robin' };
  const untouched = b.head();
  assert.equal(projects({ ...change, team: forge.team }).status, 409);
  assert.equal(projects({ ...change, writer: 'Other' }).status, 409);
  assert.deepEqual(projects(change), { uuid: change.uuid });
  const head = a.head();
  assert.deepEqual(projects(change), { uuid: change.uuid });
  assert.equal(a.head(), head);
  assert.ok(projects().workspaces[atlas.scope].avatars.Robin.src);
  assert.deepEqual(projects().workspaces[forge.scope].avatars, {});
  assert.equal(projects().avatar, null);
  assert.equal(projects({ ...imageChange('logo', atlas.project), project: atlas.project }).status, 409);
  changeAccess(home, [a.origin], 'rules', 'atlas');
  assert.equal(projects({ ...change, ...imageChange('avatar', atlas.project, null, change.operation) }).status, 409);
  assert.equal(a.head(), head);
  assert.equal(b.head(), untouched);
});

test('a damaged private image does not hide work or accept a corrupt replacement', t => {
  const { home, put } = fixture(t);
  const local = imageChange('avatar', 'personal');
  const bytes = Buffer.from(png, 'base64');
  bytes[31] ^= 1;
  assert.equal(projects({ ...local, image: bytes.toString('base64') }).status, 400);
  assert.deepEqual(projects(local), { uuid: local.uuid });
  const image = projects().avatar.src.split('/').at(-2);
  put(join(home, 'projects/work', image + '.json'), '{');
  assert.equal(projects().avatar, null);
  assert.ok(projects().projects.some(p => p.id === 'personal'));
});

test('image replacement and removal respect the displayed revision in every three-step sequence', t => {
  const { home } = fixture(t);
  const changes = ['logo','avatar'].map(action => imageChange(action, 'personal'));
  const paths = [''];
  for (const sequence of paths) {
    if (sequence.length < 3) paths.push(...['0','1','x','r'].map(key => sequence + key));
    process.env.ONER_WORKSPACE = join(home, 'case-' + sequence);
    let logo = null, avatar = null;
    const remove = imageChange('logo', 'personal', null, changes[0].operation);
    const replace = imageChange('logo', 'personal', png, changes[0].operation);
    for (const key of sequence) {
      const change = key === 'x' ? remove : key === 'r' ? replace : changes[Number(key)];
      const current = key === '1' ? avatar : logo;
      const valid = current === change.previous || current === change.operation;
      assert.equal(projects(change).status, valid ? undefined : 409, sequence);
      if (valid && key === '1') avatar = change.operation;
      else if (valid) logo = change.operation;
      const data = projects();
      assert.equal(data.avatar?.revision ?? null, avatar, sequence);
      assert.equal(data.projects[0].logo?.revision ?? null, logo, sequence);
      assert.equal(!!data.projects[0].logo?.src, !!logo && logo !== remove.operation, sequence);
    }
  }
});
