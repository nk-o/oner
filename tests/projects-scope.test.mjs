import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { projects } from '../panel/projects.mjs';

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
  return { home, put };
}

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
