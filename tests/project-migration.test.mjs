import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { revision, writerKey } from '../panel/workspace.mjs';
import { projectKeys } from '../skills/oneshot/repo-context.mjs';

const converter = fileURLToPath(new URL('../bin/migrate-projects.mjs', import.meta.url));
const uuid = 'ae115844-cba2-45fc-8c00-8fa9ce1a0486';
const second = 'cb7d7524-4a31-4db4-b0cc-a5a2ced04990';
const media = 'a'.repeat(64) + '.png';
const projectId = 'p-aaaaaaaaaa';
const bytes = Buffer.from([0, 20, 200, 30, 0]);
const record = (uuid, extra = {}) => ({ uuid, id: 'TEST-1', title: 'Shared record', kind: 'task', bucket: 'work', status: 'To do',
  description: '', comments: [], attachments: [], ...extra });
const json = data => JSON.stringify(data, null, 2) + '\n';
const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, '-c', 'user.name=Oner Fixture',
  '-c', 'user.email=fixture@example.test', ...args], { encoding: 'utf8' }).trim();
const write = (file, data) => {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, data);
};

function fixture(t) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'oner-project-migration-')));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const root = join(base, 'workspace');
  const checkpoint = join(base, 'checkpoint');
  mkdirSync(root);
  const put = (path, data) => write(join(root, path), data);
  const read = path => readFileSync(join(root, path), 'utf8');
  const run = (...args) => spawnSync(process.execPath, [converter, '--workspace', root, ...args], { encoding: 'utf8' });
  const ok = (...args) => {
    const result = run(...args);
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trim();
  };
  const team = (name, { products = true, empty = false } = {}) => {
    const owner = join(base, `owner-${name}`);
    const remote = join(base, `remote-${name}.git`);
    const dir = join(root, name === 'default' ? 'team' : `teams/${name}`);
    const repo = join(dir, 'repo');
    mkdirSync(owner);
    git(owner, 'init', '-qb', 'main');
    const putTeam = (path, data) => write(join(owner, path), data);
    if (!empty) {
      putTeam('oner.json', json({ format: 1 }));
      const repoKey = name === 'default' ? 'example.test/team/repo' : 'example.test/team/notes';
      putTeam(`projects/${projectId}.json`, json({ id: projectId, name: name === 'default' ? 'Visual Portfolio' : 'Notes', repos: { [repoKey]: {} } }));
      putTeam('tasks/work.json', 'technical work\n');
      if (products) {
        putTeam('products/catalog.json', json({ version: 1, projects: [{ id: projectId, items: [record(uuid, {
          description: `[record](/products?item=${uuid}#discussion) ![photo](/product-media/${media})`,
          comments: [{ id: 'comment-1', body: 'https://localhost:6789/products?item=' + uuid }], attachments: [{ localFile: media }],
        })] }] }));
        putTeam('products/changes.json', json({ version: 1, items: [], edits: [{ uuid, comments: [] }] }));
        putTeam(`products/media/${media}`, bytes);
        putTeam('products/opaque/sample.bin', Buffer.from([0, 9, 255]));
      }
      git(owner, 'add', '.');
      git(owner, 'commit', '-qm', 'Fixture data');
    }
    git(owner, 'clone', '-q', '--bare', '.', remote);
    mkdirSync(dir, { recursive: true });
    git(dir, 'clone', '-q', remote, 'repo');
    write(join(dir, 'config.json'), json({ mode: 'team', remote, branch: 'main' }));
    const head = () => git(remote, 'rev-parse', 'refs/heads/main');
    const scope = projectKeys(name, remote)('').split(':')[1];
    return { dir, repo, owner, remote, head, scope, putTeam };
  };
  return { root, checkpoint, put, read, run, ok, team };
}

test('dry run is read-only and apply moves both stores with one verified commit per team', t => {
  const { root, checkpoint, put, read, ok, team } = fixture(t);
  const main = team('default');
  const other = team('personal');
  const pilot = { version: 1, project: { id: 'visual-portfolio', origin: 'https://example.test/team/repo.git' }, items: [{
    uuid, id: 'TEST-1', title: 'Local record', comments: [],
    description: `[local](/products?item=${uuid}) ![photo](/product-media/${media})`, attachments: [{ localFile: media }],
  }] };
  const teamOnly = 'def6f12c-a5c9-4ad0-9cb6-9826b4bd5488';
  const localChanges = { version: 1, items: [], edits: [
    { uuid, sourceProject: `team:${main.scope}:${projectId}`, comments: [{ id: 'private', body: `/products?item=${uuid}` }] },
    { uuid: second, sourceProject: 'visual-portfolio', comments: [] },
    { uuid: teamOnly, comments: [] },
    { uuid: 'local-only', sourceProject: `team:${main.scope}:${projectId}`, comments: [] },
  ] };
  const sharedChanges = { version: 1, items: [record(teamOnly, { project: projectId, creator: 'Fixture' })], edits: [{ uuid, comments: [] }] };
  write(join(main.repo, 'products/changes.json'), json(sharedChanges));
  git(main.repo, 'add', 'products/changes.json');
  git(main.repo, 'commit', '-qm', 'More fixture data');
  git(main.repo, 'push', '-q', 'origin', 'main');
  put('products/visual-portfolio.json', json(pilot));
  put('products/local.json', json(localChanges));
  put('products/roster.json', json({ version: 1, people: ['Synthetic'], me: 'Synthetic' }));
  put('products/writer-test.json', '{"name":"Synthetic"}\n');
  const config = JSON.parse(read('team/config.json'));
  const savedWriter = 'writer-' + revision('default', config) + '.json';
  put('products/' + savedWriter, '{"name":"Saved writer"}\n');
  put(`products/visual-portfolio-media/${media}`, Buffer.from('different local bytes'));
  const stagedCatalog = { version: 1, projects: [{ id: projectId, items: [
    { uuid, id: 'TEST-1', title: 'Staged copy' }, { uuid: 'local-only', id: 'TEST-2', title: 'Local only' },
  ] }] };
  put('products/catalog.json', json(stagedCatalog));
  put('projects/other/run.json', 'local workspace state');
  const oldHeads = [main.head(), other.head()];
  const oldTeams = [main, other].map(({ repo }) => readFileSync(join(repo, 'products/catalog.json'), 'utf8'));

  assert.match(ok(), /dry run/i);
  assert.equal(existsSync(checkpoint), false);
  assert.equal(existsSync(join(root, 'projects/work')), false);
  assert.deepEqual([main.head(), other.head()], oldHeads);
  assert.equal(read('products/local.json'), json(localChanges));
  ok('--checkpoint', checkpoint);
  assert.deepEqual([main.head(), other.head()], oldHeads);
  ok('--apply', checkpoint);
  ok('--verify', checkpoint);
  const newHeads = [main.head(), other.head()];
  [main, other].forEach(({ repo, remote }, index) => {
    assert.equal(git(remote, 'rev-parse', 'main^'), oldHeads[index]);
    assert.equal(git(repo, 'rev-parse', 'HEAD'), newHeads[index]);
    assert.equal(existsSync(join(repo, 'products')), false);
    assert.equal(readFileSync(join(repo, 'projects/work/catalog.json'), 'utf8'), oldTeams[index]
      .replaceAll('/products?item=', '/projects?item=').replace('https://localhost:6789', '')
      .replace('/product-media/', '/project-media/team/'));
    assert.deepEqual(readFileSync(join(repo, `projects/work/media/${media}`)), bytes);
    assert.deepEqual(readFileSync(join(repo, 'projects/work/opaque/sample.bin')), Buffer.from([0, 9, 255]));
    assert.equal(git(repo, 'diff', 'HEAD^', 'HEAD', '--', `projects/${projectId}.json`, 'tasks'), '');
    assert.equal(git(repo, 'status', '--porcelain'), '');
  });
  assert.deepEqual(JSON.parse(read('projects/work/imports.json')), { catalog: main.scope, pilotProject: `team:${main.scope}:${projectId}` });
  assert.equal(read('projects/work/catalog.json'), json(stagedCatalog));
  assert.equal(read('projects/work/writer-test.json'), '{"name":"Synthetic"}\n');
  assert.equal(read('projects/work/writer-' + writerKey('default', config) + '.json'), '{"name":"Saved writer"}\n');
  assert.equal(existsSync(join(root, 'projects/work', savedWriter)), false);
  assert.equal(read('projects/work/visual-portfolio.json'), json(pilot)
    .replace('/products?item=', '/projects?item=').replace('/product-media/', '/project-media/personal/'));
  assert.deepEqual(JSON.parse(read('projects/work/local.json')).edits, [
    { ...localChanges.edits[0], scope: main.scope, comments: [{ id: 'private', body: `/projects?item=${uuid}&scope=${main.scope}` }] },
    localChanges.edits[1],
    { ...localChanges.edits[2], scope: main.scope },
    localChanges.edits[3],
  ]);
  assert.equal(read('projects/other/run.json'), 'local workspace state');
  assert.equal(existsSync(join(root, 'products')), false);
  ok('--apply', checkpoint);
  assert.deepEqual([main.head(), other.head()], newHeads);
});

test('rewrites only internal links and preserves JSON whitespace, escape spellings and non-link bytes', t => {
  const { checkpoint, put, read, ok } = fixture(t);
  const source = '{ "version":1,"items":[],"edits":[],"extra":"before\\u0020café ' +
    '[open](\\/products?item=abc&agents=1#discussion), https://external.test/products?item=abc, ' +
    'Fix the /products page and http://localhost:3000/products?sort=price, [home](/products), ' +
    `/other/products?item=abc, /products.json, /product-media/${media}.zip and ` + '\\u0061fter" }\r\n';
  put('products/local.json', source);
  ok('--checkpoint', checkpoint);
  ok('--apply', checkpoint);
  assert.equal(read('projects/work/local.json'), source.replace('\\/products?', '/projects?').replace('[home](/products)', '[home](/projects)'));
});

test('a personal staging attachment uses team media only with a tracked file and an accessible catalog reference', t => {
  const { checkpoint, put, read, ok, team, root } = fixture(t);
  const main = team('default');
  const proven = 'b'.repeat(64) + '.png';
  const hidden = 'c'.repeat(64) + '.png';
  const unreferenced = 'd'.repeat(64) + '.png';
  const missing = 'e'.repeat(64) + '.png';
  const file = 'products/catalog.json';
  const shared = JSON.parse(readFileSync(join(main.repo, file), 'utf8'));
  shared.projects[0].items[0].attachments.push({ localFile: proven }, { localFile: missing });
  shared.projects.push({ id: 'p-bbbbbbbbbb', items: [record(second, { attachments: [{ localFile: hidden }] })] });
  write(join(main.repo, file), json(shared));
  for (const filename of [proven, hidden, unreferenced]) write(join(main.repo, `products/media/${filename}`), bytes);
  git(main.repo, 'add', '.');
  git(main.repo, 'commit', '-qm', 'Fixture attachment origins');
  git(main.repo, 'push', '-q', 'origin', 'main');
  const filenames = [media, proven, hidden, unreferenced, missing];
  const personal = { version: 1, projects: [{ id: projectId, items: [{ uuid: 'local-staging',
    attachments: filenames.map(localFile => ({ localFile, title: 'File' })),
    description: filenames.map(name => `![file](/product-media/${name})`).join('\n'),
  }] }] };
  put(file, json(personal));
  put(`products/visual-portfolio-media/${media}`, bytes);
  ok('--checkpoint', checkpoint);
  ok('--apply', checkpoint);
  const item = JSON.parse(read('projects/work/catalog.json')).projects[0].items[0];
  assert.deepEqual(item.attachments, filenames.map(localFile => ({ localFile, title: 'File',
    ...(localFile === proven && { mediaScope: main.scope }),
  })));
  assert.equal(item.description, filenames.map(name => `![file](/project-media/${name === proven ? `team/${main.scope}` : 'personal'}/${name})`).join('\n'));
  assert.equal(existsSync(join(root, `projects/work/media/${proven}`)), false);
  assert.deepEqual(readFileSync(join(main.repo, `projects/work/media/${proven}`)), bytes);
});

test('an empty install and an empty team do not create a catalog, destination or team commit', t => {
  const { root, checkpoint, team, ok } = fixture(t);
  const unborn = team('default', { empty: true });
  git(unborn.repo, 'symbolic-ref', 'HEAD', 'refs/heads/master');
  const existing = team('plain', { products: false });
  const head = existing.head();
  ok();
  ok('--checkpoint', checkpoint);
  ok('--apply', checkpoint);
  ok('--verify', checkpoint);
  assert.equal(existsSync(join(root, 'projects')), false);
  assert.equal(existing.head(), head);
  assert.equal(existsSync(join(existing.repo, 'projects/work')), false);
});

test('stops before any move when a remote advances after checkpoint or the source changes', t => {
  const { root, checkpoint, put, team, ok, run } = fixture(t);
  const main = team('default');
  put('products/local.json', json({ version: 1, items: [], edits: [] }));
  ok('--checkpoint', checkpoint);
  put('products/roster.json', '{"changed":true}\n');
  let result = run('--apply', checkpoint);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /local source changed/i);
  rmSync(join(root, 'products/roster.json'));
  main.putTeam('unrelated.txt', 'New remote work');
  git(main.owner, 'add', '.');
  git(main.owner, 'commit', '-qm', 'Concurrent update');
  git(main.owner, 'push', '-q', main.remote, 'main');
  const newHead = main.head();
  result = run('--apply', checkpoint);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /remote.*changed/i);
  assert.equal(main.head(), newHead);
  assert.equal(existsSync(join(root, 'projects/work')), false);
});

test('refuses an occupied destination, symlink and unconfirmed Git worktree', t => {
  const { root, put, run, team } = fixture(t);
  put('products/local.json', json({ version: 1, items: [], edits: [] }));
  put('projects/work/unrelated', 'Keep existing');
  assert.match(run().stderr, /destination already exists/i);
  rmSync(join(root, 'projects/work'), { recursive: true });
  symlinkSync(join(root, 'products/local.json'), join(root, 'products/alias.json'));
  assert.match(run().stderr, /regular file or directory/i);
  rmSync(join(root, 'products/alias.json'));
  const main = team('default');
  write(join(main.repo, 'untracked.txt'), 'Keep working copy');
  assert.match(run().stderr, /worktree.*clean/i);
});

test('resumes when the destination was installed before the local source was retired', t => {
  const { root, checkpoint, put, ok, read } = fixture(t);
  put('products/local.json', json({ version: 1, items: [], edits: [] }));
  ok('--checkpoint', checkpoint);
  ok('--apply', checkpoint);
  // Recreate the state after the destination rename and before retiring the source.
  renameSync(join(checkpoint, 'local-retired'), join(root, 'products'));
  ok('--apply', checkpoint);
  ok('--verify', checkpoint);
  assert.equal(existsSync(join(root, 'products')), false);
  assert.equal(read('projects/work/local.json'), json({ version: 1, items: [], edits: [] }));
});

test('resumes a published commit and retries only a rejected team delivery', t => {
  const { root, checkpoint, put, ok, run, team } = fixture(t);
  const main = team('default');
  const other = team('notes');
  const oldMain = main.head();
  const oldOther = other.head();
  const hook = join(other.remote, 'hooks/pre-receive');
  write(hook, '#!/bin/sh\nexit 1\n');
  chmodSync(hook, 0o700);
  put('products/roster.json', json({ version: 1, me: 'Fixture', people: ['Fixture'] }));
  ok('--checkpoint', checkpoint);
  assert.match(run('--apply', checkpoint).stderr, /Git push failed/);
  const migratedMain = main.head();
  assert.notEqual(migratedMain, oldMain);
  assert.equal(other.head(), oldOther);
  assert.equal(existsSync(join(root, 'projects/work')), false);

  // Return the disposable checkout to the state after remote delivery and before local fast-forward.
  git(main.repo, 'reset', '--hard', oldMain);
  git(main.repo, 'update-ref', 'refs/remotes/origin/main', oldMain);
  rmSync(hook);
  ok('--apply', checkpoint);
  ok('--verify', checkpoint);
  assert.equal(main.head(), migratedMain);
  assert.equal(git(main.repo, 'rev-parse', 'HEAD'), migratedMain);
  assert.equal(git(other.remote, 'rev-parse', 'main^'), oldOther);
});

test('a normal push does not recreate a branch deleted after preflight', t => {
  const { checkpoint, ok, run, team } = fixture(t);
  const main = team('default');
  const original = main.head();
  const race = join(main.dir, 'race-receive');
  write(race, '#!/bin/sh\ngit -C "$1" update-ref -d refs/heads/main\nexec git-receive-pack "$@"\n');
  chmodSync(race, 0o700);
  git(main.repo, 'config', 'remote.origin.receivepack', race);
  ok('--checkpoint', checkpoint);
  const result = run('--apply', checkpoint);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Git push failed/);
  assert.equal(git(main.repo, 'ls-remote', '--refs', 'origin', 'refs/heads/main'), '');
  assert.equal(git(main.repo, 'rev-parse', 'HEAD'), original);
  assert.equal(existsSync(join(main.repo, 'projects/work')), false);
});

test('a completed cutover can be reverted while retaining the private checkpoint', t => {
  const { root, checkpoint, put, ok, read, team } = fixture(t);
  const main = team('default');
  const originalTree = git(main.remote, 'rev-parse', 'main^{tree}');
  const local = '{ "version": 1, "items": [], "edits": [] }\n';
  put('products/local.json', local);
  ok('--checkpoint', checkpoint);
  ok('--apply', checkpoint);
  ok('--verify', checkpoint);
  const candidate = readFileSync(join(checkpoint, 'team-default/candidate'), 'utf8').trim();
  git(main.repo, 'revert', '--no-edit', candidate);
  git(main.repo, 'push', '-q', 'origin', 'HEAD:refs/heads/main');
  assert.equal(git(main.remote, 'rev-parse', 'main^{tree}'), originalTree);
  renameSync(join(root, 'projects/work'), join(checkpoint, 'local-rolled-back'));
  renameSync(join(checkpoint, 'local-retired'), join(root, 'products'));
  assert.equal(read('products/local.json'), local);
  assert.equal(readFileSync(join(checkpoint, 'local-before/local.json'), 'utf8'), local);
});
test('keeps an archived team draft separate from a personal record with the same UUID', t => {
  const { checkpoint, put, read, ok } = fixture(t);
  const scope = 'd'.repeat(64);
  put('products/visual-portfolio.json', json({ version: 1, project: { id: 'visual-portfolio' }, items: [record(uuid, { title: 'Personal guide' })] }));
  const edit = { uuid, sourceProject: `team:${scope}:${projectId}`, title: 'Archived team draft', comments: [] };
  put('products/local.json', json({ version: 1, items: [], edits: [edit] }));
  ok('--checkpoint', checkpoint);
  ok('--apply', checkpoint);
  assert.deepEqual(JSON.parse(read('projects/work/local.json')).edits, [{ ...edit, scope }]);
});

test('moves an explicit team-copy link and the pilot project link to their scoped destinations', t => {
  const { checkpoint, put, read, ok, team } = fixture(t);
  const { scope } = team('default');
  const description = `[team copy](/products?item=${uuid}&shared=1) [pilot](/products?project=visual-portfolio&bucket=plans)`;
  put('products/visual-portfolio.json', json({ version: 1, project: { id: 'visual-portfolio' }, items: [record(uuid, { description })] }));
  ok('--checkpoint', checkpoint);
  ok('--apply', checkpoint);
  const migrated = JSON.parse(read('projects/work/visual-portfolio.json')).items[0].description;
  assert.equal(migrated, `[team copy](/projects?item=${uuid}&scope=${scope}&shared=1) [pilot](/projects?project=team%3A${scope}%3A${projectId}&bucket=plans)`);
});

test('the first published sync lock can be recovered after immediate interruption', t => {
  const { root, checkpoint, put, team, ok } = fixture(t);
  const { dir, repo } = team('default');
  put('interrupt.mjs', `
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
for (const name of ['mkdirSync', 'symlinkSync']) {
  const original = fs[name];
  fs[name] = function (...args) {
    const result = original(...args);
    const path = name === 'mkdirSync' ? args[0] : args[1];
    if (typeof path === 'string' && path.endsWith('/sync.lock')) process.kill(process.pid, 'SIGKILL');
    return result;
  };
}
syncBuiltinESMExports();
`);
  ok('--checkpoint', checkpoint);
  const interrupted = spawnSync(process.execPath, ['--import', join(root, 'interrupt.mjs'), converter, '--workspace', root, '--apply', checkpoint], { encoding: 'utf8' });
  assert.equal(interrupted.signal, 'SIGKILL', interrupted.stderr);
  assert.equal(existsSync(join(dir, 'sync.lock')), true);
  ok('--apply', checkpoint);
  ok('--verify', checkpoint);
  assert.equal(existsSync(join(dir, 'sync.lock')), false);
  assert.equal(existsSync(join(repo, 'projects/work/catalog.json')), true);
});
test('selected panel ports identify Oner links without taking over other localhost routes', t => {
  const { checkpoint, put, read, ok } = fixture(t);
  const description = 'Open http://localhost:8123/products. [people](http://127.0.0.1:8123/products?view=people) ' +
    '[personal](http://localhost:8123/products?project=personal) Earlier: http://localhost:4720/products?view=projects and http://localhost:4719/products. Other app: http://localhost:4720/products?sort=price';
  put('products/visual-portfolio.json', json({ version: 1, project: { id: 'visual-portfolio' }, items: [record(uuid, { description })] }));
  ok('--checkpoint', checkpoint, '--panel-url', 'http://127.0.0.1:8123', '--panel-url', 'http://localhost:4720', '--panel-url', 'http://127.0.0.1:4719');
  ok('--apply', checkpoint);
  assert.equal(JSON.parse(read('projects/work/visual-portfolio.json')).items[0].description,
    'Open /projects. [people](/projects?view=people) [personal](/projects?project=personal) Earlier: /projects?view=projects and /projects. Other app: http://localhost:4720/products?sort=price');
});

test('a disconnected catalog edit stays personal when the confirmed checkout proves it was staged', t => {
  const { checkpoint, put, read, ok, team, root } = fixture(t);
  const prior = team('default');
  const file = join(prior.repo, 'products/catalog.json');
  const catalog = JSON.parse(readFileSync(file, 'utf8'));
  catalog.projects.push({ id: 'p-dddddddddd', items: [record(second)] });
  write(file, json(catalog));
  git(prior.repo, 'add', 'products/catalog.json');
  git(prior.repo, 'commit', '-qm', 'Unfiled catalog fixture');
  git(prior.repo, 'push', '-q', 'origin', 'main');
  write(join(prior.repo, 'untracked.txt'), 'Archived fixture notes');
  put('team/config.json', json({ mode: 'personal' }));
  put('products/catalog.json', json({ version: 1, projects: [{ id: projectId, items: [record(second)] }] }));
  const edit = { uuid: second, sourceProject: `team:${prior.scope}:${projectId}`, title: 'Private staged edit', comments: [] };
  put('products/local.json', json({ version: 1, items: [], edits: [edit] }));
  ok('--checkpoint', checkpoint);
  ok('--apply', checkpoint);
  assert.deepEqual(JSON.parse(read('projects/work/local.json')).edits, [edit]);
  assert.ok(existsSync(join(root, 'team/repo/products/catalog.json')));
});

test('an untagged personal edit does not attach to a disconnected copy', t => {
  const { checkpoint, put, read, ok, team } = fixture(t);
  team('default');
  put('team/config.json', json({ mode: 'personal' }));
  put('products/visual-portfolio.json', json({ version: 1, project: { id: 'visual-portfolio' }, items: [record(uuid)] }));
  const edit = { uuid, title: 'Private edit', comments: [] };
  put('products/local.json', json({ version: 1, items: [], edits: [edit] }));
  ok('--checkpoint', checkpoint);
  ok('--apply', checkpoint);
  assert.deepEqual(JSON.parse(read('projects/work/local.json')).edits, [edit]);
});

test('a disconnected migrated team copy still proves a shared origin', t => {
  const { checkpoint, put, read, ok, team } = fixture(t);
  const prior = team('default');
  git(prior.repo, 'mv', 'products', 'projects/work');
  git(prior.repo, 'commit', '-qm', 'Migrated workspace fixture');
  git(prior.repo, 'push', '-q', 'origin', 'main');
  put('team/config.json', json({ mode: 'personal' }));
  put('products/catalog.json', json({ version: 1, projects: [{ id: projectId, items: [record(uuid)] }] }));
  const edit = { uuid, sourceProject: `team:${prior.scope}:${projectId}`, title: 'Private team draft', comments: [] };
  put('products/local.json', json({ version: 1, items: [], edits: [edit] }));
  ok('--checkpoint', checkpoint);
  ok('--apply', checkpoint);
  assert.deepEqual(JSON.parse(read('projects/work/local.json')).edits, [{ ...edit, scope: prior.scope }]);
});
