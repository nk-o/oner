import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { text } from 'node:stream/consumers';
import { after, beforeEach, test } from 'node:test';
import { accountVersion, cloudWrite, teamId } from '../panel/cloud-projects.mjs';
import { projects } from '../panel/projects.mjs';

const home = mkdtempSync(join(tmpdir(), 'oner-guards-'));
process.env.HOME = home;
beforeEach(() => { process.env.ONER_WORKSPACE = mkdtempSync(join(home, 'workspace-')); });
after(() => rmSync(home, { recursive: true, force: true }));

test('note edits and deletions compare only the fields given, including on a retry', () => {
  const id = randomUUID(), note = body => projects({ action: 'note', id, ...body });
  note({ add: true, text: 'Original' });
  note({ text: 'Newer' });
  assert.equal(note({ text: 'Undo', before: { text: 'Original' } }).status, 409);
  assert.deepEqual(note({ done: true, before: { done: false } }), { id });
  assert.equal(note({ done: false, before: { done: false } }).status, 409);
  assert.equal(note({ remove: true, before: { text: 'Newer', done: false } }).status, 409);
  assert.equal(note({ remove: true, before: { text: 'Original', done: true } }).status, 409);
  assert.deepEqual(note({ text: 'Final', before: { text: 'Newer' } }), { id });
  assert.deepEqual(projects().notes.map(n => [n.text, n.done]), [['Final', true]]);
  const remove = { remove: true, before: { text: 'Final', done: true } };
  assert.deepEqual(note(remove), { id });
  assert.equal(note(remove).status, 409);
  assert.deepEqual(note({ remove: true }), { id });
});

const project = 'personal';
const paper = (title, groupTitle, kind = 'document') => projects({ action: 'create', project, uuid: randomUUID(), title, groupTitle, kind }).uuid;

test('a change of places checks exactly the affected documents by uuid and saves all or none', () => {
  const a = paper('First'), b = paper('Second', 'Plans');
  const positions = { [a]: { groupTitle: null, place: null }, [b]: { groupTitle: 'Plans', place: 0 } };
  const places = { [projects().items[0].id]: 1, [b]: null };
  const order = before => projects({ action: 'documents', project, places, before });
  projects({ action: 'documents', project, places: { [b]: 0 } });
  for (const stale of [{ [a]: positions[a] }, { ...positions, [randomUUID()]: positions[a] },
    { ...positions, [b]: { groupTitle: 'Plans', place: null } }, { ...positions, [a]: { groupTitle: 'Plans', place: null } }]) {
    assert.equal(order(stale).status, 409);
  }
  const gone = randomUUID();
  assert.equal(projects({ action: 'documents', project, places: { [gone]: 1 }, before: { [gone]: positions[a] } }).status, 409);
  assert.deepEqual(projects().items.map(i => i.place), [null, 0]);
  assert.deepEqual(order(positions), { id: project, places });
  assert.deepEqual(projects().items.map(i => i.place), [1, null]);
});

test('sections compare their order and every document of every renamed section, even in the archive', () => {
  const a = paper('First', 'Plans'), b = paper('Second', 'Guides', 'reference');
  projects({ action: 'edit', uuid: b, before: { bucket: 'library' }, changes: { bucket: 'archive' } });
  assert.equal(projects().items.find(i => i.uuid === b).bucket, 'archive');
  const old = ['Plans', 'Guides'], sections = ['Guides', 'Plans', 'Other'];
  const write = body => projects({ action: 'sections', project, ...body });
  assert.deepEqual(write({ sections, before: { sections: old, documents: {} } }), { id: project, sections });
  assert.equal(write({ sections: ['Other', ...old], before: { sections: ['Plans', 'Guides', 'Other'], documents: {} } }).status, 409);
  const rename = documents => write({ sections: ['Ideas', 'Other'], renamed: { Plans: 'Ideas', Guides: null }, before: { sections, documents } });
  const documents = { [a]: { groupTitle: 'Plans', place: null }, [b]: { groupTitle: 'Guides', place: null } };
  assert.equal(write({ sections: ['Other', ...old], before: { sections, documents } }).status, 409);
  assert.equal(rename({ [a]: documents[a] }).status, 409);
  assert.equal(rename({ ...documents, [b]: { groupTitle: 'Guides', place: 1 } }).status, 409);
  const later = paper('Third', 'Plans');
  assert.equal(rename(documents).status, 409);
  assert.deepEqual(projects().projects[0].sections, sections);
  assert.equal(rename({ ...documents, [later]: documents[a] }).error, undefined);
  assert.deepEqual(projects().items.map(i => i.groupTitle), ['Ideas', null, 'Ideas']);
});

test('a local group deletion compares details, rules and membership again if another write commits first', () => {
  const write = body => projects({ operation: randomUUID(), ...body });
  const garden = write({ action: 'project', name: 'Garden' }).id;
  const { id } = write({ action: 'group', name: 'Home', projects: [garden] });
  const remove = before => write({ action: 'group', id, remove: true, before });
  const initial = { name: 'Home', description: '', rules: {}, projects: [garden] };
  const rules = { water: { text: 'At dusk', mandatory: true } };
  write({ action: 'group', id, rules });
  assert.equal(remove(initial).status, 409);
  let raced = false;
  assert.equal(remove({ ...initial, get rules() {
    if (!raced) { raced = true; write({ action: 'regroup', group: id, project }); }
    return rules;
  } }).status, 409);
  const current = { ...initial, rules, projects: [project, garden] };
  assert.equal(remove({ ...current, name: 'Old' }).status, 409);
  assert.equal(remove({ ...current, description: 'Old' }).status, 409);
  assert.deepEqual(projects().groups[0].rules, rules);
  assert.deepEqual(remove(current), { id });
  assert.deepEqual(projects().groups, []);
});

test('Cloud receives the guards as JSON, even on note deletion, and its conflicts reach the caller', async t => {
  const requests = [];
  const server = createServer(async (req, res) => {
    const raw = await text(req);
    requests.push([req.method, req.url, req.headers['content-type'], raw ? JSON.parse(raw) : undefined]);
    res.writeHead(409).end(JSON.stringify({ error: { code: 'conflict', message: 'Changed' } }));
  });
  t.after(() => server.close());
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  const baseUrl = process.env.ONER_CLOUD_URL = `http://127.0.0.1:${server.address().port}`;
  const dir = join(home, '.oner/cloud');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'session.json'), JSON.stringify({ baseUrl, member: { id: 'me' }, accessToken: 'local' }));
  const id = randomUUID(), uuid = randomUUID(), team = accountVersion('me');
  const documents = { [uuid]: { groupTitle: 'Plans', place: 0 } };
  const send = async (action, fields) => {
    const result = await cloudWrite({ team, project: teamId('shop'), id, action, ...fields });
    assert.equal(result.status, 409);
  };
  const edit = { done: true, before: { done: false } }, before = { text: 'Note', done: true };
  const sections = { sections: [], renamed: { Plans: null }, before: { sections: ['Plans'], documents } };
  const order = { places: { [uuid]: null }, before: documents };
  await send('note', edit);
  await send('note', { remove: true, before });
  await send('note', { remove: true });
  await send('group', { id: teamId('group'), remove: true });
  await send('sections', sections);
  await send('documents', order);
  assert.deepEqual(requests, [
    ['PATCH', `/api/notes/${id}`, 'application/json', edit],
    ['DELETE', `/api/notes/${id}`, 'application/json', { before }],
    ['DELETE', `/api/notes/${id}`, undefined, undefined],
    ['DELETE', '/api/groups/group', undefined, undefined],
    ['PATCH', '/api/projects/shop/sections', 'application/json', sections],
    ['PATCH', '/api/projects/shop/documents', 'application/json', order],
  ]);
});
