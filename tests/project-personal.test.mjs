import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { followAccount, projects as readProjects } from '../panel/projects.mjs';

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

test('sections of documents are ordered, renamed and deleted without losing a document or its date', t => {
  const { put, root } = fixture(t);
  const guide = { ...importedItem(), kind: 'document', bucket: 'library', groupTitle: 'Guides', updatedAt: '2026-01-02T00:00:00.000Z' };
  const spring = { ...guide, uuid: randomUUID(), id: 'TEST-2', title: 'Spring', groupTitle: 'Plans', updatedAt: '2026-01-03T00:00:00.000Z' }, plan = spring.uuid;
  put(`projects/work/${pilot}.json`, { version: 1, project: { id: pilot }, items: [guide, spring] });
  const add = (title, groupTitle, kind = 'document') => { const uuid = randomUUID(); assert.deepEqual(readProjects({ action: 'create', uuid, project: pilot, kind, title, groupTitle }), { uuid }); return uuid; };
  const task = add('Water the beds', 'Plans', 'task');
  const sections = () => readProjects().projects.find(p => p.id === pilot).sections;
  const at = uuid => readProjects().items.find(i => i.uuid === uuid);
  const write = (names, renamed) => readProjects({ action: 'sections', project: pilot, sections: names, renamed });
  // Names only documents give stand as they always did, the latest changed first.
  assert.deepEqual(sections(), ['Plans', 'Guides']);
  // Once someone files a document, the one it left stays.
  readProjects({ action: 'edit', uuid: plan, before: { groupTitle: 'Plans' }, changes: { groupTitle: 'Guides' } });
  assert.deepEqual(sections(), ['Plans', 'Guides']);
  readProjects({ action: 'edit', uuid: plan, before: { groupTitle: 'Guides' }, changes: { groupTitle: 'Plans' } });
  assert.equal(write(['Rules', 'Plans', 'Guides']).error, undefined);
  assert.deepEqual(sections(), ['Rules', 'Plans', 'Guides']);

  const before = at(plan).updatedAt;
  assert.equal(write(['How-to', 'Rules', 'Ideas'], { Guides: 'How-to', Plans: 'Ideas' }).error, undefined);
  assert.deepEqual([at(guide.uuid).groupTitle, at(guide.uuid).updatedAt], ['How-to', guide.updatedAt]);
  assert.deepEqual([at(plan).groupTitle, at(plan).updatedAt, at(task).groupTitle], ['Ideas', before, 'Plans']);

  // A page from before the rename cannot bring the old names back, and a refused change saves nothing.
  const file = join(root, 'projects/work/local.json'), saved = readFileSync(file, 'utf8');
  assert.deepEqual([write(['Guides', 'Plans', 'Rules']).status, write(['Rules', 'Rules', 'Ideas', 'How-to']).status, write(['Rules', 'How-to'], { Ideas: 'Nowhere' }).status], [409, 400, 400]);
  assert.equal(readFileSync(file, 'utf8'), saved);

  assert.equal(write(['Rules', 'Ideas'], { 'How-to': null }).error, undefined);
  assert.equal(at(guide.uuid).groupTitle ?? null, null);
  assert.deepEqual(readProjects({ action: 'edit', uuid: guide.uuid, before: { groupTitle: null }, changes: { groupTitle: ' Reference ' } }), { uuid: guide.uuid });
  assert.equal(at(guide.uuid).updatedAt, guide.updatedAt);
  assert.deepEqual(sections(), ['Rules', 'Ideas', 'Reference']);
});

test('documents keep the places they are given, and their dates', t => {
  const { put, root } = fixture(t);
  const paper = (id, more) => ({ ...importedItem(), uuid: randomUUID(), id, kind: 'document', bucket: 'library', groupTitle: 'Guides', updatedAt: '2026-01-02T00:00:00.000Z', ...more });
  const [first, second, task] = [paper('TEST-1'), paper('TEST-2'), paper('TEST-3', { kind: 'task' })];
  put(`projects/work/${pilot}.json`, { version: 1, project: { id: pilot }, items: [first, second, task] });
  const at = ({ uuid }) => readProjects().items.find(i => i.uuid === uuid);
  const order = places => readProjects({ action: 'documents', project: pilot, places });
  // A server that keeps places says so with null, and a task has none.
  assert.deepEqual([at(first).place, 'place' in at(task)], [null, false]);
  assert.equal(order({ [second.uuid]: 0, 'TEST-1': 1.5 }).error, undefined);
  assert.deepEqual([at(first).place, at(second).place, at(first).updatedAt], [1.5, 0, first.updatedAt]);
  const file = join(root, 'projects/work/local.json'), saved = readFileSync(file, 'utf8');
  for (const places of [{ [first.uuid]: 3, [task.uuid]: 1 }, { [first.uuid]: 3, Nothing: 1 }, { [first.uuid]: '3' }, {}]) assert.equal(order(places).status, 400);
  assert.equal(readFileSync(file, 'utf8'), saved);
  // A place holds in its section alone, also under the section's new name.
  readProjects({ action: 'sections', project: pilot, sections: ['How-to'], renamed: { Guides: 'How-to' } });
  assert.deepEqual([at(first).place, at(second).place], [1.5, 0]);
  readProjects({ action: 'edit', uuid: first.uuid, before: { groupTitle: 'How-to' }, changes: { groupTitle: 'Plans' } });
  assert.deepEqual([at(first).place, at(second).place, at(first).updatedAt], [null, 0, first.updatedAt]);
  // The section it is in already is no move, and one merged into another or deleted leaves its documents first.
  readProjects({ action: 'edit', uuid: second.uuid, before: { groupTitle: 'How-to', title: second.title }, changes: { groupTitle: 'How-to', title: 'Renamed' } });
  assert.equal(at(second).place, 0);
  readProjects({ action: 'sections', project: pilot, sections: ['Plans'], renamed: { 'How-to': 'Plans' } });
  assert.deepEqual([at(second).groupTitle, at(second).place], ['Plans', null]);
  order({ [second.uuid]: 4 });
  readProjects({ action: 'sections', project: pilot, sections: [], renamed: { Plans: null } });
  assert.equal(at(second).place, null);
  // Two sections under one new name are merged too.
  for (const [{ uuid }, groupTitle] of [[first, 'A'], [second, 'B']]) readProjects({ action: 'edit', uuid, before: { groupTitle: null }, changes: { groupTitle } });
  order({ [first.uuid]: 1, [second.uuid]: 0 });
  readProjects({ action: 'sections', project: pilot, sections: ['C'], renamed: { A: 'C', B: 'C' } });
  assert.deepEqual([at(first).groupTitle, at(first).place, at(second).place], ['C', null, null]);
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

test('a group keeps projects and what holds for them, and the order of both stays as the person left it', t => {
  fixture(t);
  const write = (body, operation = randomUUID()) => readProjects({ operation, ...body });
  const [garden, kitchen] = ['Garden', 'Kitchen'].map(name => write({ action: 'project', name }).id);
  const operation = randomUUID(), make = { action: 'group', name: ' Home ', projects: [garden, 'personal'] };
  const { id: home } = write(make, operation);
  assert.equal(home, 'g-' + operation.replaceAll('-', ''));
  const inside = () => Object.fromEntries(readProjects().projects.map(p => [p.id, p.group]));
  assert.deepEqual(inside(), { personal: home, [garden]: home, [kitchen]: undefined });

  // One group at a time, and a retry of its creation does not bring back a project that left.
  const { id: other } = write({ action: 'group', name: 'Rooms', projects: [garden] });
  write({ action: 'regroup', project: 'personal', group: null });
  assert.deepEqual(write(make, operation), { id: home });
  assert.deepEqual(inside(), { personal: undefined, [garden]: other, [kitchen]: undefined });
  write({ action: 'regroup', project: kitchen, group: other });

  const rule = { text: 'Water in the evening', mandatory: true };
  write({ action: 'group', id: other, rules: { water: rule, old: { text: 'Old' } } });
  write({ action: 'group', id: other, description: 'Everything at home', rules: { old: null } });
  const { groups } = readProjects();
  assert.deepEqual(groups.find(g => g.id === other), { id: other, name: 'Rooms', description: 'Everything at home', rules: { water: rule }, logo: null });
  assert.equal(groups.find(g => g.id === home).name, 'Home');

  const order = places => readProjects({ action: 'order', order: places });
  assert.deepEqual(order({ [other]: 1, personal: 1.5, [garden]: 'more', 'l-000000000000': 3 }), {});
  order({ personal: 0.5, [garden]: null });
  assert.deepEqual(readProjects().order, { [other]: 1, personal: 0.5 });
  for (const bad of [{}, { personal: 'first' }, { personal: '1' }]) assert.equal(order(bad).status, 400);

  for (const bad of [{ action: 'group', name: ' ' }, { action: 'group', id: other, name: '' }, { action: 'group', id: other, rules: { water: { text: ' ' } } }]) {
    assert.equal(write(bad).status, 400, JSON.stringify(bad));
  }
  for (const gone of [{ action: 'group', name: 'New', projects: ['l-000000000000'] }, { action: 'group', id: 'g-000000000000', name: 'New' },
    { action: 'regroup', project: garden, group: 'g-000000000000' }]) assert.equal(write(gone).status, 404, JSON.stringify(gone));
  write({ action: 'group', id: other, remove: true });
  assert.deepEqual([readProjects().groups.map(g => g.id), inside()], [[home], { personal: undefined, [garden]: undefined, [kitchen]: undefined }]);
});

test('a project keeps what it uses, its rules and repositories, each changed on its own', t => {
  const { root } = fixture(t);
  const write = body => readProjects({ action: 'project', operation: randomUUID(), ...body });
  const [shop, theme, icons] = ['Shop', 'Theme', 'Icons'].map(name => write({ name }).id), said = () => readProjects().projects.find(p => p.id === shop);
  const rule = { text: 'Ask before a release', mandatory: true };
  assert.deepEqual(write({ id: shop, uses: { [theme]: 'Its look', [icons]: '' }, rules: { ask: rule, old: { text: 'Old' } }, repos: { 'git@github.com:Acme/Shop.git': { role: 'site' }, 'https://example.test/acme/api/': {} } }), { id: shop });
  // A change of one leaves the others, and the name and purpose too.
  write({ id: shop, uses: { [icons]: 'Buttons' } });
  write({ id: shop, rules: { old: null }, repos: { 'example.test/acme/api': null } });
  // Added once more, a repository keeps its role.
  write({ id: shop, repos: { 'github.com/acme/shop': {} } });
  assert.deepEqual(said(), { id: shop, name: 'Shop', description: '', rules: { ask: rule }, links: [{ title: 'github.com/acme/shop', url: 'https://github.com/acme/shop', role: 'site' }],
    related: [theme, icons], usesFor: { [theme]: 'Its look', [icons]: 'Buttons' }, logo: null, sections: [] });
  write({ id: shop, uses: { [theme]: null } });
  assert.deepEqual([said().related, said().usesFor], [[icons], { [icons]: 'Buttons' }]);
  for (const bad of [{ uses: { [shop]: '' } }, { uses: { 'l-000000000000': '' } }, { uses: { [theme]: 'x'.repeat(201) } }, { rules: { ask: { text: ' ' } } }, { repos: { shop: {} } }, { repos: { 'file:///etc/passwd': {} } }]) {
    assert.equal(write({ id: shop, ...bad }).status, 400, JSON.stringify(bad));
  }
  assert.equal(write({ id: 'l-000000000000', uses: { [shop]: '' } }).status, 404);
  // A link to a project that is no longer here is left out, and what the file holds stays.
  const file = join(root, 'projects/work/local.json'), kept = JSON.parse(readFileSync(file, 'utf8'));
  writeFileSync(file, JSON.stringify({ ...kept, projects: kept.projects.filter(p => p.id !== icons) }));
  assert.deepEqual([said().related, said().usesFor], [undefined, undefined]);
});

test('a person removed in local mode stays removed even when roster.json lists them', t => {
  const { put } = fixture(t);
  put('projects/work/roster.json', { version: 1, me: 'Alice', people: ['Bob', 'Carol'] });
  assert.deepEqual(readProjects().people, ['Bob', 'Carol', 'Alice']);
  assert.deepEqual(readProjects({ action: 'person', operation: randomUUID(), name: 'Bob', remove: true }), { name: 'Bob' });
  assert.deepEqual(readProjects().people.sort(), ['Alice', 'Carol']);
});

test('renaming yourself renames your work and leaves no second person', t => {
  const { put } = fixture(t);
  const item = { ...importedItem(), creator: 'Me', assignee: 'Me', comments: [{ author: 'Me', body: 'Mine' }, { author: 'Sam', body: 'Not mine' }] };
  seed(put, item);
  const write = body => readProjects({ operation: randomUUID(), ...body });
  const uuid = randomUUID();
  readProjects({ action: 'create', uuid, project: 'personal', kind: 'task', title: 'Prune the roses' });
  readProjects({ action: 'comment', uuid, id: randomUUID(), text: 'Started' });
  readProjects({ action: 'edit', uuid, before: { assignee: null }, changes: { assignee: 'Me' } });
  write({ action: 'person', name: 'Sam' });
  const names = id => { const { creator, assignee, comments } = readProjects().items.find(i => i.uuid === id); return [creator, assignee, ...comments.map(c => c.author)]; };
  for (const name of ['Robin', 'Robin', 'Rob']) {
    assert.deepEqual(write({ action: 'me', name }), { name });
    assert.deepEqual([readProjects().me, readProjects().people.toSorted()], [name, [name, 'Sam'].toSorted()]);
    assert.deepEqual([names(uuid), names(item.uuid)], [[name, name, name], [name, name, name, 'Sam']]);
  }
  // Someone else may take the old name later, and only their own work carries it.
  write({ action: 'person', name: 'Robin' });
  readProjects({ action: 'edit', uuid: item.uuid, before: { assignee: 'Rob' }, changes: { assignee: 'Robin' } });
  assert.deepEqual([names(uuid), names(item.uuid)], [['Rob', 'Rob', 'Rob'], ['Rob', 'Robin', 'Rob', 'Sam']]);
  // Taking a name from People joins the two, as with one left over from an earlier rename.
  write({ action: 'me', name: 'Robin' });
  assert.deepEqual(readProjects().people.toSorted(), ['Robin', 'Sam']);
  assert.deepEqual([names(uuid), names(item.uuid)], [['Robin', 'Robin', 'Robin'], ['Robin', 'Robin', 'Robin', 'Sam']]);
});

test('signed in, this computer takes the name of the account and joins only names known to be the same person', t => {
  const { put } = fixture(t);
  const people = () => [readProjects().me, readProjects().people.toSorted()];
  const write = body => readProjects({ operation: randomUUID(), ...body });
  seed(put, { ...importedItem(), creator: 'Rob', assignee: 'Me', comments: [{ author: 'Rob', body: 'Mine' }] });
  write({ action: 'person', name: 'Rob' });
  write({ action: 'person', name: 'Sam' });
  // Rob is what the account was called at the sign-in, and what an earlier rename left here.
  followAccount('Robin', 'Rob');
  assert.deepEqual(people(), ['Robin', ['Robin', 'Sam']]);
  const [{ creator, assignee, comments }] = readProjects().items;
  assert.deepEqual([creator, assignee, comments[0].author], ['Robin', 'Robin', 'Robin']);
  // From then on the old name is free for someone else here, whatever the account is called next.
  write({ action: 'person', name: 'Rob' });
  followAccount('Robin', 'Rob');
  followAccount('Lexi', 'Rob');
  assert.deepEqual(people(), ['Lexi', ['Lexi', 'Rob', 'Sam']]);
  // The account takes the name of someone else here, who stays apart, and then another one.
  followAccount('Sam', 'Lexi');
  assert.deepEqual(people(), ['Lexi', ['Lexi', 'Rob', 'Sam']]);
  followAccount('Lee', 'Lexi');
  assert.deepEqual(people(), ['Lee', ['Lee', 'Rob', 'Sam']]);
});

test('someone else here with a name of the account stays apart, and the person here keeps one name', t => {
  fixture(t);
  readProjects({ operation: randomUUID(), action: 'person', name: 'Sam' });
  followAccount('Sam', 'Rob');
  assert.deepEqual([readProjects().me, readProjects().people.toSorted()], ['Me', ['Me', 'Sam']]);
  followAccount('Samuel', 'Sam');
  assert.deepEqual([readProjects().me, readProjects().people.toSorted()], ['Samuel', ['Sam', 'Samuel']]);
  // A name changed while signed out gives way to the account's at the next sign-in.
  readProjects({ operation: randomUUID(), action: 'me', name: 'Rae' });
  followAccount('Samuel', undefined);
  assert.deepEqual([readProjects().me, readProjects().people.toSorted()], ['Samuel', ['Sam', 'Samuel']]);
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
