import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { projects } from '../panel/projects.mjs';
import { changeAccess, createTeam } from '../skills/oneshot/team.mjs';

const pilot = 'visual-portfolio';
const projectId = 'p-aaaaaaaaaa';
const origin = 'example.test/studio/guides';
const record = (id, title) => ({ uuid: randomUUID(), id, title, kind: 'task', bucket: 'work', status: 'To do',
  description: '', comments: [], attachments: [] });

function fixture(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'project-imports-')));
  const previous = process.env.ONER_WORKSPACE;
  t.after(() => {
    if (previous === undefined) delete process.env.ONER_WORKSPACE;
    else process.env.ONER_WORKSPACE = previous;
    rmSync(root, { recursive: true, force: true });
  });
  function put(path, data) {
    const file = join(root, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify(data));
    return file;
  }
  function workspace(name) {
    const home = join(root, name);
    process.env.ONER_WORKSPACE = home;
    return {
      connect(remote, alias = 'default') {
        createTeam(home, null, alias).connect(remote);
        changeAccess(home, [origin], 'team', alias);
        return projects().projects.find(project => project.workspace === alias);
      },
      disconnect() { createTeam(home).connect('--personal'); },
      put(file, data) { return put(`${name}/projects/work/${file}`, data); },
    };
  }
  function remote(name, items) {
    put(`${name}/oner.json`, { format: 1 });
    put(`${name}/projects/${projectId}.json`, { id: projectId, name: 'Field guides', repos: { [origin]: { role: 'app' } } });
    put(`${name}/projects/work/catalog.json`, { version: 1, projects: [{ id: projectId, items }] });
    const git = (...args) => execFileSync('git', ['-C', join(root, name), '-c', 'user.name=Demo',
      '-c', 'user.email=demo@example.test', ...args], { stdio: 'pipe' });
    git('init', '-qb', 'main');
    git('add', '.');
    git('commit', '-qm', 'Fixture');
    const bare = join(root, name + '.git');
    git('clone', '-q', '--bare', '.', bare);
    return bare;
  }
  return { workspace, remote };
}

test('a fresh Projects profile has only Personal until a real workspace is connected', t => {
  const { workspace, remote } = fixture(t);
  workspace('fresh');
  const initial = projects();
  assert.deepEqual(initial.projects.map(project => project.id), ['personal']);
  assert.match(initial.warning, /connect.*Settings.*Team workspace/i);
  const guide = record('TEST-1', 'Publish field guide');
  const shared = remote('shared', [guide]);
  for (const name of ['fresh', 'other-client']) {
    const team = workspace(name).connect(shared);
    const data = projects();
    assert.deepEqual(data.projects.map(project => project.id), ['personal', team.id]);
    assert.deepEqual(data.items.map(({ uuid, scope, title }) => [uuid, scope, title]), [[guide.uuid, team.scope, guide.title]]);
    assert.equal(data.warning, undefined);
  }
});

test('the bound workspace supersedes an unedited pilot copy and keeps independent local work', t => {
  const { workspace, remote } = fixture(t);
  const migrated = workspace('migrated');
  const guide = record('TEST-1', 'Old field guide');
  const edited = record('TEST-2', 'Old reference');
  const unique = record('TEST-3', 'Unpublished appendix');
  const personal = record('TEST-4', 'Personal notes');
  const withLocalMedia = record('TEST-5', 'Notes with a sketch');
  const revised = { ...guide, title: 'Current field guide' };
  const team = migrated.connect(remote('shared', [revised, edited, personal, withLocalMedia]));
  const other = migrated.connect(remote('other', [{ ...guide, title: 'Independent field guide' }]), 'other');
  const privateComment = { author: 'Demo', body: 'Private draft feedback' };
  const description = '![Private sketch](/project-media/personal/' + 'a'.repeat(64) + '.png)';
  migrated.put('imports.json', { pilotProject: team.id, catalog: team.scope });
  migrated.put('catalog.json', { version: 1, projects: [{ id: projectId, items: [guide] }] });
  const importFile = migrated.put(pilot + '.json', { version: 1, project: { id: pilot, name: 'Old guides' },
    items: [guide, edited, unique, { ...withLocalMedia, description }] });
  const original = readFileSync(importFile, 'utf8');
  migrated.put('local.json', { version: 1, items: [{ ...personal, title: 'Private notes', project: 'personal' }], edits: [
    { uuid: edited.uuid, sourceProject: team.id, title: 'Private reference draft', description, comments: [privateComment] },
  ] });

  const data = projects();
  const titles = uuid => data.items.filter(item => item.uuid === uuid).map(item => [item.scope, item.title]);
  assert.deepEqual(titles(guide.uuid), [[team.scope, revised.title], [other.scope, 'Independent field guide']]);
  assert.deepEqual(titles(edited.uuid), [[team.scope, edited.title], [undefined, 'Private reference draft']]);
  assert.deepEqual(titles(personal.uuid), [[team.scope, personal.title], [undefined, 'Private notes']]);
  assert.equal(data.items.find(item => item.uuid === unique.uuid).project, team.id);
  assert.equal(data.items.find(item => item.uuid === withLocalMedia.uuid && !item.scope).description, description);
  const draft = data.items.find(item => item.uuid === edited.uuid && !item.scope);
  assert.deepEqual(draft.comments, [privateComment]);
  assert.equal(draft.description, description);

  migrated.disconnect();
  const fallback = projects().items.find(item => item.uuid === guide.uuid && !item.scope);
  assert.equal(fallback.project, pilot);
  assert.equal(fallback.title, guide.title);
  assert.equal(readFileSync(importFile, 'utf8'), original);
});
