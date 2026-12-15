import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { Writable } from 'node:stream';
import { test } from 'node:test';
import { media, projects } from '../panel/projects.mjs';
import { changeAccess, createTeam } from '../skills/oneshot/team.mjs';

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
  const connect = (name, seeded = true) => {
    const source = join(root, name);
    const remote = join(root, name + '.git');
    const origin = 'example.test/studio/' + name;
    put(join(source, 'oner.json'), { format: 1 });
    put(join(source, 'projects', projectId + '.json'), { id: projectId, name, repos: { [origin]: { role: 'app' } } });
    if (seeded) {
      put(join(source, 'projects/work/catalog.json'), { version: 1, projects: [{ id: projectId, items: [{
        id: 'TEST-1', uuid, title: name + ' guide', kind: 'task', bucket: 'work', status: 'To do',
        description: '', comments: [], attachments: [{ localFile: attachment }],
      }] }] });
      put(join(source, 'projects/work/media', attachment), name);
    }
    git(source, 'init', '-qb', 'main');
    git(source, 'add', '.');
    git(source, 'commit', '-qm', 'Fixture');
    git(source, 'clone', '-q', '--bare', '.', remote);
    createTeam(home, null, name).connect(remote);
    changeAccess(home, [origin], 'team', name);
    return { remote, origin, head: () => git(remote, 'rev-parse', 'HEAD') };
  };
  return { connect, home, put };
}

function scopeFor(data, name) {
  const project = data.projects.find(p => p.workspace === name);
  return { scope: project.scope, project: project.id, team: data.workspaces[project.scope].version };
}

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
