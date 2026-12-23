import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { projects as readProjects } from '../panel/projects.mjs';

const pilot = 'visual-portfolio';

function fixture(t) {
  const previous = process.env.ONER_WORKSPACE;
  const root = mkdtempSync(join(tmpdir(), 'project-catalog-'));
  process.env.ONER_WORKSPACE = root;
  t.after(() => {
    if (previous === undefined) delete process.env.ONER_WORKSPACE;
    else process.env.ONER_WORKSPACE = previous;
    rmSync(root, { recursive: true, force: true });
  });
  const put = (path, data) => {
    const file = join(root, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify(data));
    return file;
  };
  return { put, root };
}

const importedItem = () => ({
  uuid: randomUUID(), id: 'TEST-1', title: 'Field guide', kind: 'task', bucket: 'work', status: 'To do', description: '',
  groupTitle: 'Documentation', agentActivity: true, assignee: 'Imported assignee', creator: 'Imported creator',
  comments: [{ author: 'Imported author', body: 'Original note', agentActivity: true }], attachments: [],
});

function seed(put, item, project = {}) {
  return put(`projects/work/${pilot}.json`, { version: 1, project: { id: pilot, ...project }, items: [item] });
}

test('roster controls people, local authors and new assignments while keeping older edits', t => {
  const { put } = fixture(t);
  const item = importedItem();
  seed(put, item);
  assert.deepEqual(readProjects().people, []);
  assert.equal(readProjects().me, 'Me');
  const assign = (before, assignee) => readProjects({ action: 'edit', uuid: item.uuid, before: { assignee: before }, changes: { assignee } });
  assert.deepEqual(assign(item.assignee, 'Legacy name'), { uuid: item.uuid });
  const roster = { version: 1, me: 'Alex', people: ['Robin', 'Robin', 'Alex'] };
  const file = put('projects/work/roster.json', roster);
  const original = readFileSync(file, 'utf8');
  assert.deepEqual(readProjects().people, ['Robin', 'Alex']);
  assert.equal(readProjects().me, 'Alex');
  assert.equal(readProjects().items[0].assignee, 'Legacy name');
  assert.deepEqual(assign('Legacy name', 'Legacy name'), { uuid: item.uuid });
  assert.equal(assign('Legacy name', 'Imported author').status, 400);
  assert.deepEqual(assign('Legacy name', 'Robin'), { uuid: item.uuid });
  assert.deepEqual(assign('Robin', null), { uuid: item.uuid });
  const create = { action: 'create', uuid: randomUUID(), project: 'personal', kind: 'task', title: 'Make notes' };
  assert.deepEqual(readProjects(create), { uuid: create.uuid });
  assert.deepEqual(readProjects({ action: 'edit', uuid: create.uuid, before: { title: create.title }, changes: { title: 'Notebook' } }), { uuid: create.uuid });
  assert.deepEqual(readProjects(create), { uuid: create.uuid });
  const comment = { action: 'comment', uuid: create.uuid, id: randomUUID(), text: 'Field notes' };
  assert.deepEqual(readProjects(comment), { uuid: create.uuid });
  assert.deepEqual(readProjects(comment), { uuid: create.uuid });
  const saved = readProjects().items.find(i => i.uuid === create.uuid);
  assert.equal(saved.creator, 'Alex');
  assert.deepEqual(saved.comments.map(c => [c.author, c.body]), [['Alex', 'Field notes']]);
  assert.equal(readFileSync(file, 'utf8'), original);
  put('projects/work/roster.json', { ...roster, people: null });
  assert.match(readProjects().warning, /roster/i);
  assert.deepEqual(readProjects().people, []);
});

test('a main task stays in its project and never closes a loop, even through a moved task', t => {
  const { put } = fixture(t);
  seed(put, importedItem());
  const create = (title, parentId, project = 'personal') => readProjects({ action: 'create', uuid: randomUUID(), project, kind: 'task', title, parentId });
  const record = title => readProjects().items.find(i => i.title === title);
  const parent = (title, before, parentId, project) =>
    readProjects({ action: 'edit', uuid: record(title).uuid, before: { parentId: before, ...(project && { project: record(title).project }) },
      changes: { parentId, ...(project && { project }) } });
  create('Main');
  const main = record('Main');
  create('Part', main.id);
  create('Deeper', record('Part').id);
  assert.equal(record('Deeper').parentId, record('Part').id);
  assert.equal(create('Elsewhere', main.id, pilot).status, 400);
  assert.equal(parent('Main', null, main.id).status, 400);
  assert.equal(parent('Main', null, record('Deeper').id).status, 400);
  assert.deepEqual(parent('Part', main.id, null), { uuid: record('Part').uuid });
  assert.deepEqual(parent('Part', null, main.id), { uuid: record('Part').uuid });
  readProjects({ action: 'edit', uuid: record('Part').uuid, before: { project: 'personal' }, changes: { project: pilot } });
  assert.equal(record('Part').project, pilot);
  assert.equal(parent('Main', null, record('Deeper').id).status, 400);
  assert.equal(record('Main').parentId ?? null, null);
});

test('two tabs can retry or arrive out of order without undoing a newer title', t => {
  const { put } = fixture(t);
  const item = importedItem();
  const updates = [
    { before: 'Field guide', after: 'First edit' },
    { before: 'Field guide', after: 'Second tab' },
    { before: 'First edit', after: 'Final draft' },
  ];
  for (const a of updates) for (const b of updates) for (const c of updates) {
    item.uuid = randomUUID();
    seed(put, item);
    let expected = 'Field guide';
    for (const { before, after } of [a, b, c]) {
      const result = readProjects({ action: 'edit', uuid: item.uuid, before: { title: before }, changes: { title: after } });
      if (before === expected || after === expected) {
        assert.deepEqual(result, { uuid: item.uuid });
        expected = after;
      } else assert.equal(result.status, 409);
      assert.equal(readProjects().items[0].title, expected);
    }
  }
});

test('local projects and people are created once, renamed only from what was read, and hold work', t => {
  fixture(t);
  const operation = randomUUID();
  const create = { action: 'project', operation, name: ' Garden ' };
  const { id } = readProjects(create);
  assert.match(id, /^l-[a-f0-9]{12}$/);
  assert.deepEqual(readProjects(create), { id });
  assert.equal(readProjects({ ...create, name: 'Other' }).status, 409);
  const rename = { action: 'project', operation: randomUUID(), id, name: 'Home garden', description: 'Greenhouse', before: { name: 'Garden' } };
  assert.deepEqual(readProjects(rename), { id });
  assert.equal(readProjects({ ...rename, operation: randomUUID(), name: 'Stale', before: { name: 'Garden' } }).status, 409);
  assert.equal(readProjects({ action: 'project', operation: randomUUID(), name: ' ' }).status, 400);

  assert.deepEqual(readProjects({ action: 'me', operation: randomUUID(), name: 'Robin' }), { name: 'Robin' });
  readProjects({ action: 'person', operation: randomUUID(), name: 'Sam' });
  readProjects({ action: 'person', operation: randomUUID(), name: 'Alex' });
  readProjects({ action: 'person', operation: randomUUID(), name: 'Alex', remove: true });

  const uuid = randomUUID();
  assert.deepEqual(readProjects({ action: 'create', uuid, project: id, title: 'Plant tomatoes', kind: 'task' }), { uuid });
  assert.equal(readProjects({ action: 'edit', uuid, before: { assignee: null }, changes: { assignee: 'Alex' } }).reason, 'assignee');
  assert.deepEqual(readProjects({ action: 'edit', uuid, before: { assignee: null }, changes: { assignee: 'Sam' } }), { uuid });
  const state = readProjects();
  assert.deepEqual(state.projects.map(p => [p.id, p.name, p.description]), [['personal', 'Personal', undefined], [id, 'Home garden', 'Greenhouse']]);
  assert.deepEqual([state.me, state.people], ['Robin', ['Robin', 'Sam']]);
  assert.deepEqual(state.items.map(i => [i.project, i.creator, i.assignee]), [[id, 'Robin', 'Sam']]);
});

test('a person removed in local mode stays removed even when roster.json lists them', t => {
  const { put } = fixture(t);
  put('projects/work/roster.json', { version: 1, me: 'Alice', people: ['Bob', 'Carol'] });
  assert.deepEqual(readProjects().people, ['Bob', 'Carol', 'Alice']);
  assert.deepEqual(readProjects({ action: 'person', operation: randomUUID(), name: 'Bob', remove: true }), { name: 'Bob' });
  assert.deepEqual(readProjects().people.sort(), ['Alice', 'Carol']);
});

test('a write survives another process writing in the middle of it, and an agent\'s record keeps its executor', t => {
  fixture(t);
  let raced = false;
  const uuid = randomUUID(), other = randomUUID();
  const create = { action: 'create', uuid, project: 'personal', kind: 'task', executor: 'Amp · Claude',
    // Read after the file was, so the other record lands between this one's read and its commit.
    get title() {
      if (!raced) { raced = true; readProjects({ action: 'create', uuid: other, project: 'personal', kind: 'task', title: 'Water the plants' }); }
      return 'Mend the gate';
    } };
  assert.deepEqual(readProjects(create), { uuid });
  assert.deepEqual(readProjects().items.map(i => [i.uuid, i.id, i.executor]), [[other, 'ON-1', null], [uuid, 'ON-2', 'Amp · Claude']]);
});
