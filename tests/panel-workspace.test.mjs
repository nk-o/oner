import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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
  put('team/config.json', { mode: 'team', remote });
  const project = 'p-aaaaaaaaaa';
  const repo = 'example.test/studio/reader';
  const edit = { id: 'edit', op: 'create', team: remote, project: {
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
  const result = workspace();
  assert.equal(result.team.pending, 1);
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
});

test('a broken team copy does not hide personal work or return parser details', (t) => {
  const put = fixture(t);
  put('tasks/local/task.json', { state: 'open', status: 'waiting', branch: 'notes' });
  writeFileSync(put('team/config.json', {}), 'private error text');
  const result = workspace();
  assert.equal(result.runs[0].branch, 'notes');
  assert.deepEqual(result.team, { error: true });
});
