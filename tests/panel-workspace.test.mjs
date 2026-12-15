import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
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

function confirmTeamCopy() {
  const git = (...args) => execFileSync('git', ['-C', join(process.env.ONER_WORKSPACE, 'team/repo'),
    '-c', 'user.name=Demo', '-c', 'user.email=demo@example.test', ...args],
    { env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' } });
  git('init', '-q', '-b', 'main');
  git('add', '.');
  git('commit', '-qm', 'Confirmed');
  git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  return git;
}

test('personal mode hides the previous team and keeps open runs without their logs or history', (t) => {
  const put = fixture(t);
  put('team/config.json', { mode: 'personal' });
  put('team/repo/projects/p-aaaaaaaaaa.json', { id: 'p-aaaaaaaaaa', name: 'Previous team' });
  for (const status of ['running', 'waiting', 'done']) {
    put('tasks/' + status + '/task.json', {
      state: status === 'done' ? 'archived' : 'open', status, repo: 'file:/private/source',
      branch: 'fix/' + status, goal: 'Personal request', attempts: [{ checkout: '/private/source' }],
    });
  }
  const result = workspace();
  assert.equal(result.team, null);
  assert.deepEqual(result.runs.map((r) => r.branch).sort(), ['fix/running', 'fix/waiting']);
  assert.doesNotMatch(JSON.stringify(result), /private\/source|Personal request|Previous team/);
  assert.equal(workspace('p-aaaaaaaaaa'), null);
});

test('the offline summary counts pending edits for one team and opens one project at a time', (t) => {
  const put = fixture(t);
  const remote = 'https://reader:password@example.test/studio/shared.git?key=hidden';
  put('team/config.json', { mode: 'team', remote, branch: 'main' });
  const project = 'p-aaaaaaaaaa';
  const repo = 'example.test/studio/reader';
  const hash = value => createHash('sha256').update(value).digest('hex');
  const access = `access/${hash(repo)}.json`;
  put(access, { mode: 'team', name: 'default', destination: hash(remote) });
  const edit = { id: 'edit', op: 'create', team: remote, sources: [repo], project: {
    id: project, name: 'Reader', purpose: 'Read guides', repos: { [repo]: { role: 'app' } },
    rules: { first: { mandatory: true, roles: ['app'], text: 'Check the index' }, other: { roles: ['service'], text: 'Other role' } },
  } };
  const path = put('team/pending/edit.json', edit);
  put('team/pending/old.json', { ...edit, team: 'old' });
  put('team/repo/projects/p-bbbbbbbbbb.json', { id: 'p-bbbbbbbbbb', name: 'Writer', purpose: 'Unrelated purpose' });
  for (const letter of ['a', 'b', 'c']) {
    const id = 't-' + letter.repeat(24);
    put('team/repo/tasks/' + id + '.json', { id, repo, project, goal: letter === 'a' ? 'Index guides' : 'Old work', checks: { one: { text: 'Raw output' } } });
    put('team/repo/attempts/' + id + '.json', letter === 'a' ? { attempt: { state: 'paused' } } : { closed: { at: '2026-01-01' }, archived: letter === 'c' });
  }
  confirmTeamCopy();
  put('tasks/local/task.json', { state: 'open', repo, status: 'running', branch: 'fix/guide' });
  const result = workspace();
  assert.equal(result.team.pending, 1);
  assert.equal(result.runs[0].project, undefined);
  assert.equal(result.team.repository, 'example.test/studio/shared');
  assert.doesNotMatch(JSON.stringify(result), /password|hidden|Read guides|Check the index|Index guides|Unrelated purpose|Raw output/);
  const details = workspace(project);
  assert.deepEqual(details.repos, [{ repo, role: 'app' }]);
  assert.equal(details.rules[0].text, 'Check the index');
  assert.equal(details.rules[0].mandatory, true);
  assert.equal(details.tasks[0].status, 'paused');
  assert.equal(details.tasks[0].goal, 'Index guides');
  assert.doesNotMatch(JSON.stringify(details), /password|hidden|Other role|Old work|Raw output|Unrelated purpose/);
  assert.equal(workspace('../config'), null);
  assert.deepEqual(JSON.parse(readFileSync(path)), edit);
  put(access, { mode: 'personal' });
  assert.equal(workspace().runs[0].project, undefined);
  assert.equal(workspace().team.pending, 0);
  assert.equal(workspace(project), null);
});

test('a broken team copy does not hide personal work or return parser details', (t) => {
  const put = fixture(t);
  put('tasks/local/task.json', { state: 'open', status: 'waiting', branch: 'notes' });
  writeFileSync(put('team/config.json', {}), 'private error text');
  const result = workspace();
  assert.equal(result.runs[0].branch, 'notes');
  assert.deepEqual(result.team, { error: true });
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

test('a local attempt that Git did not accept never appears as confirmed work', (t) => {
  const put = fixture(t);
  const project = 'p-aaaaaaaaaa';
  const repo = 'example.test/studio/reader';
  const id = 't-' + 'a'.repeat(24);
  put('team/config.json', { mode: 'team', remote: 'git@example.test:studio/shared.git', branch: 'main' });
  put('team/repo/projects/' + project + '.json', { id: project, name: 'Reader', repos: { [repo]: {} } });
  put('team/repo/tasks/' + id + '.json', { id, repo, project, goal: 'Index guides' });
  const git = confirmTeamCopy();
  put('team/repo/attempts/' + id + '.json', { attempt: { state: 'running' } });
  git('add', '.');
  assert.equal(workspace(project).tasks, null);
  git('commit', '-qm', 'Unconfirmed');
  assert.equal(workspace(project).tasks, null);
  git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  assert.equal(workspace(project).tasks[0].status, 'running');
  put('team/repo/projects/' + project + '.json', { id: project, name: 'Reader', repos: {} });
  git('commit', '-qam', 'Remove repository locally');
  assert.equal(workspace(project).tasks, null);
});

test('the panel accepts only credential-free team Git addresses and keeps the previous connection on failure', async (t) => {
  const put = fixture(t);
  const { changeConnection, connection } = await import('../panel/workspace.mjs');
  const file = put('team/config.json', { mode: 'personal', chosen: 'before' });
  for (const url of ['--personal', '/tmp/demo', 'file:///tmp/demo', 'https://user:pass@example.test/demo',
    'https://example.test/demo?token=test', 'git@-host:repo', 'ssh://other@example.test/repo', 'https://example.test/../demo']) {
    assert.match(changeConnection({ url, version: connection().version }).error, /address/);
  }
  assert.equal(JSON.parse(readFileSync(file)).chosen, 'before');
});

test('an interrupted clone swap restores the previous team before reading projects', (t) => {
  const put = fixture(t);
  put('team/config.json', { mode: 'team', chosen: 'first', remote: 'git@example.test:demo/first.git', branch: 'main' });
  put('team/switch.json', { chosen: 'second', previous: true });
  put('team/repo.previous/projects/p-aaaaaaaaaa.json', { id: 'p-aaaaaaaaaa', name: 'First' });
  put('team/repo/projects/p-bbbbbbbbbb.json', { id: 'p-bbbbbbbbbb', name: 'Second' });
  assert.deepEqual(workspace().team.projects.map((p) => p.name), ['First']);
  assert.deepEqual(workspace().team.projects.map((p) => p.name), ['First']);
});

test('cleanup of an unreadable backup cannot hide a committed workspace', (t) => {
  const put = fixture(t);
  put('team/config.json', { mode: 'team', chosen: 'second', remote: 'git@example.test:demo/second.git', branch: 'main' });
  put('team/switch.json', { chosen: 'second', previous: true });
  const dir = dirname(put('team/repo.previous/data/file.json', {}));
  chmodSync(dir, 0o500);
  try {
    assert.equal(workspace().team.repository, 'example.test/demo/second');
  } finally {
    const root = join(process.env.ONER_WORKSPACE, 'team');
    for (const name of readdirSync(root).filter((entry) => entry.startsWith('repo.previous'))) {
      chmodSync(join(root, name, 'data'), 0o700);
    }
  }
});

test('a concurrent switch cannot combine an old repository name with another team’s projects', (t) => {
  const put = fixture(t);
  const file = put('team/config.json', { mode: 'team', chosen: 'first', remote: 'git@example.test:demo/first.git', branch: 'main' });
  put('team/repo/projects/p-aaaaaaaaaa.json', { id: 'p-aaaaaaaaaa', name: 'First' });
  confirmTeamCopy();
  const path = process.env.PATH;
  const bin = join(process.env.ONER_WORKSPACE, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'git'), `#!/bin/sh
echo '{"mode":"personal"}' > "${file}"
exit 1
`, { mode: 0o755 });
  process.env.PATH = bin + ':' + path;
  t.after(() => { process.env.PATH = path; });
  assert.deepEqual(workspace().team, { error: true });
});

test('only an authorized task attempt links its run to the matching named project', t => {
  const put = fixture(t);
  const remote = 'https://example.test/team/work.git';
  const repo = 'example.test:8443/studio/c++';
  const hash = value => createHash('sha256').update(value).digest('hex');
  const id = 't-' + 'b'.repeat(24);
  const project = 'p-bbbbbbbbbb';
  const attempt = 'a-' + 'c'.repeat(24);
  const run = '/private/fixture/oneshot.md';
  put('team/config.json', { mode: 'team', remote, branch: 'main' });
  const access = put('access/' + hash(repo) + '.json', { mode: 'team', name: 'default', destination: hash(remote) });
  for (const [key, name] of [['p-aaaaaaaaaa', 'Other'], [project, 'Gallery'], ['p-cccccccccc', '   ']]) {
    put('team/repo/projects/' + key + '.json', { id: key, name, repos: { [repo]: {} } });
  }
  put('team/repo/tasks/' + id + '.json', { id, repo, project, goal: 'Field notes' });
  put('team/repo/attempts/' + id + '.json', { attempt: { state: 'running', id: attempt } });
  put('team/launch/' + hash(JSON.stringify([remote, id])).slice(0, 24) + '.json', { task: id, attempt, state: 'running', run });
  put('tasks/local/task.json', { state: 'open', repo: 'example.test/studio/c++', status: 'running', branch: 'guide', attempts: [{ log: run }] });
  confirmTeamCopy();
  const view = workspace();
  assert.equal(view.runs[0].project, view.team.projects.find(p => p.id === project).key);
  assert.ok(view.runs[0].project.endsWith(':' + project));
  assert.equal(view.team.projects.find(p => p.name === '   ').key, undefined);
  assert.doesNotMatch(JSON.stringify(view), /private\/fixture/);
  writeFileSync(access, '{');
  const broken = workspace();
  assert.equal(broken.team.projects.length, 3);
  assert.equal(broken.runs[0].project, undefined);
});
