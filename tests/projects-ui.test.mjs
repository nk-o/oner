import test from 'node:test';
import assert from 'node:assert/strict';
import {
  composerDraftVersion, contentLink, findProject, isPage, mediaPath, placeAddress, projectWrite, readAddress, recordAddress, relatedItem,
} from '../ui/project-model.mjs';
import { slug } from '../ui/components/slug.mjs';

const alpha = 'a'.repeat(64);
const beta = 'b'.repeat(64);
const item = { uuid: '10000000-0000-4000-8000-000000000001', id: 'ON-1', project: 'personal' };
const first = { ...item, scope: alpha, project: 'team:' + alpha + ':notes' };
const second = { ...item, scope: beta, project: 'team:' + beta + ':notes', shared: true };

const read = address => readAddress(new URL(address, 'http://localhost'));

test('a record address names its id and title, and tells personal records from team ones', () => {
  const team = title => recordAddress({ kind: 'task', scope: alpha }, 'ON-1', slug(title));
  assert.equal(team('Fix login: it’s broken (again)'), '/task/ON-1/fix-login-its-broken-again');
  assert.equal(team('Résumé für Zoë'), '/task/ON-1/resume-fuer-zoe');
  assert.equal(team('Починить вход в iOS'), '/task/ON-1/pochinit-vkhod-v-ios');
  assert.equal(team('修复登录'), '/task/ON-1');
  assert.equal(team('Z' + '\u0301'.repeat(200)), '/task/ON-1/z');
  assert.equal(team('word '.repeat(40)), '/task/ON-1/' + 'word-'.repeat(12).slice(0, -1));
  assert.equal(recordAddress({ kind: 'document', scope: alpha }, 'ON-1', 'plan'), '/doc/ON-1/plan');
  assert.equal(recordAddress({ kind: 'task' }, 'ON-1', 'plan'), '/local/task/ON-1/plan');
  assert.equal(recordAddress({ scope: alpha }, item.uuid, ''), '/task/' + item.uuid);
  for (const address of ['/task/ON-1', '/task/ON-1/', '/task/ON-1/another-title', '/doc/ON-1/plan']) {
    assert.ok(isPage(address), address);
    assert.deepEqual(read(address), { record: { ref: 'ON-1', team: true } }, address);
  }
  assert.deepEqual(read('/local/task/ON-1/plan'), { record: { ref: 'ON-1', team: false } });
});

test('a list address keeps its project after a rename, its tab and its person', () => {
  const ids = ['personal', 'l-aaaaaaaaaaaa', 'team:' + alpha + ':p-cb27921292', 'team:' + alpha + ':p-5e0c1a2b7d3f4c8e9a612f4b8d0e1c01', 'team:' + alpha + ':p-5e0c1a2b7d3f4c8e9a612f4b8d0e1c02'];
  for (const project of ids) for (const [tab, archive] of [['today', false], ['backlog', false], ['history', true]]) for (const [person, team] of [[undefined, undefined], ['Zoë & Co', undefined], ['Rae', 'aaaaaaaa']]) {
    const address = placeAddress({ project, tab, archive, person, team }, 'old-name'), { place } = read(address);
    assert.ok(isPage(new URL(address, 'http://localhost').pathname), address);
    assert.deepEqual({ ...place, project: findProject(ids, place.project) }, { project, tab, archive, person, team }, address);
  }
  assert.equal(placeAddress({ project: ids[2], tab: 'backlog' }, 'oner'), '/project/oner-cb27921292/backlog');
  assert.equal(findProject(ids, 'renamed-2f4b8d0e1c02'), ids[4]);
  assert.equal(findProject(ids, 'someone-ffffffffff'), undefined);
  assert.equal(placeAddress({ tab: 'today' }), '/');
  // A group has a page of the same shape, on its own word.
  const groups = ['g-5e0c1a2b7d3f4c8e9a612f4b8d0e1c02', 'team:' + alpha + ':g-5e0c1a2b7d3f4c8e9a612f4b8d0e1c03'], address = placeAddress({ group: groups[1], tab: 'documents' }, 'plugins');
  assert.equal(address, '/group/plugins-2f4b8d0e1c03/documents');
  assert.ok(isPage(address));
  const { place } = read(address);
  assert.deepEqual([place.project, findProject(groups, place.group), place.tab], [undefined, groups[1], 'documents']);
});

test('addresses from before 0.20 open what they always did', () => {
  const list = { project: undefined, tab: 'today', archive: false, person: undefined, team: undefined };
  for (const [address, opens] of [
    ['/projects', { place: list }],
    ['/projects?item=u-1', { record: { ref: 'u-1', team: false, scope: undefined } }],
    ['/projects?item=u-1&scope=' + alpha + '&agents=1', { record: { ref: 'u-1', team: true, scope: alpha } }],
    ['/projects?project=team%3Ax%3Ap-1&tab=documents', { place: { ...list, project: 'team:x:p-1', tab: 'documents' } }],
    ['/projects?project=personal&bucket=plans', { place: { ...list, project: 'personal', tab: 'backlog' } }],
    ['/projects?tab=history&bucket=archive', { place: { ...list, tab: 'history', archive: true } }],
    ['/projects?person=Rae&scope=' + alpha, { place: { ...list, person: 'Rae', team: alpha } }],
    ['/?view=settings&section=cloud', { settings: 'cloud' }],
  ]) assert.deepEqual(read(address), opens, address);
  for (const path of ['/projects.js', '/app.js', '/task', '/task/', '/api/projects', '/project/a/unknown', '/local/project/a', '//evil.test', '/sign-in']) assert.equal(isPage(path), false, path);
  assert.deepEqual(read('/task/%'), { record: { ref: '%', team: true } });
});

test('record relationships stay with their source even after filing in another project', () => {
  const overlay = { ...first, project: second.project };
  const sibling = { ...first, id: 'ON-2', uuid: '10000000-0000-4000-8000-000000000002' };
  const other = { ...sibling, scope: beta, project: second.project };
  assert.equal(relatedItem([other, sibling], sibling.id, overlay), sibling);
  assert.equal(relatedItem([other], sibling.id, overlay), undefined);
});

test('personal writes stay personal and team writes name their cloud project', () => {
  const change = { action: 'edit', uuid: item.uuid, changes: { title: 'Updated' } };
  assert.deepEqual(projectWrite(change, item), change);
  assert.throws(() => projectWrite(change, second), /Refresh/);
  assert.throws(() => projectWrite(change, second, { version: 'rev-b', readOnly: true }), /Refresh/);
  assert.deepEqual(projectWrite(change, second, { version: 'rev-b', writer: 'Rae' }), { ...change, team: 'rev-b', project: second.project });
});

test('composer ignores a previous team connection for a Personal draft', () => {
  const personal = { id: 'personal' };
  assert.equal(composerDraftVersion(personal, undefined, { version: 'rev-a' }), undefined);
});

test('composer keeps the selected connection for existing scoped drafts', () => {
  const workspace = { version: 'rev-b' };
  assert.equal(composerDraftVersion(second, workspace), 'rev-b');
  assert.equal(composerDraftVersion(second, workspace, { version: 'rev-a' }), 'rev-a');
  assert.equal(composerDraftVersion(second, workspace, {}), undefined);
  assert.equal(composerDraftVersion(first, workspace, { version: 'rev-a' }), 'rev-a');
});

test('attachment media follows its origin, including records filed under team projects', () => {
  const file = 'c'.repeat(64) + '.png';
  assert.equal(mediaPath({ ...item, project: second.project }, file), '/project-media/personal/' + file);
  assert.equal(mediaPath(first, file), '/project-media/team/' + alpha + '/' + file);
  assert.equal(mediaPath(first, file, beta), '/project-media/team/' + alpha + '/' + file);
  assert.equal(mediaPath(item, file, beta), '/project-media/team/' + beta + '/' + file);
  assert.equal(mediaPath(first, '../file.png'), undefined);
});

test('team Markdown uses this connection without changing stored links', () => {
  const reference = '/projects?item=' + item.uuid + '#discussion';
  const scoped = '/projects?item=' + item.uuid + '&scope=' + alpha + '#discussion';
  const media = '/project-media/team/' + 'c'.repeat(64) + '.png';
  assert.equal(contentLink(reference, first), scoped);
  assert.equal(contentLink(scoped, second), scoped);
  assert.equal(contentLink(reference, item), reference);
  assert.equal(contentLink('/task/ON-1/plan#discussion', first), '/task/ON-1/plan#discussion');
  assert.equal(contentLink(media, first), '/project-media/team/' + alpha + '/' + 'c'.repeat(64) + '.png');
  assert.equal(contentLink(media, item), undefined);
  // An image an agent attached shows as one; a document stays a link, and so does a file with no connection.
  assert.equal(contentLink('/files/' + 'c'.repeat(64) + '.png', second), '/project-media/team/' + beta + '/' + 'c'.repeat(64) + '.png');
  assert.equal(contentLink('/files/' + 'c'.repeat(64) + '.pdf', second), '/cloud-files/' + 'c'.repeat(64) + '.pdf');
  assert.equal(contentLink('/files/' + 'c'.repeat(64) + '.png', item), '/cloud-files/' + 'c'.repeat(64) + '.png');
});

test('migrated home, video timestamps and team-relative projects stay navigable', () => {
  const file = 'c'.repeat(64) + '.mp4';
  assert.equal(contentLink('/projects', item), '/projects');
  assert.equal(contentLink('/projects?project=p-aaaaaaaaaa&bucket=plans', first),
    '/projects?project=team%3A' + alpha + '%3Ap-aaaaaaaaaa&bucket=plans');
  assert.equal(contentLink('/project-media/team/' + file + '?preview=1#t=10', first),
    '/project-media/team/' + alpha + '/' + file + '?preview=1#t=10');
  assert.equal(contentLink('/project-media/personal/' + file + '#t=5', first), '/project-media/personal/' + file + '#t=5');
  assert.equal(contentLink('/projects?item=%', first), '/projects?item=%25&scope=' + alpha);
});
