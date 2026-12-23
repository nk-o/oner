import test from 'node:test';
import assert from 'node:assert/strict';
import {
  composerDraftVersion, contentLink, itemFor, mediaPath, projectWrite, recordParams, relatedItem,
} from '../ui/project-model.mjs';

const alpha = 'a'.repeat(64);
const beta = 'b'.repeat(64);
const item = { uuid: '10000000-0000-4000-8000-000000000001', id: 'ON-1', project: 'personal' };
const first = { ...item, scope: alpha, project: 'team:' + alpha + ':notes' };
const second = { ...item, scope: beta, project: 'team:' + beta + ':notes', shared: true };

test('record navigation addresses each copy of an overlapping UUID', () => {
  const items = [first, second, item];
  assert.deepEqual(recordParams(item), { item: item.uuid });
  assert.deepEqual(recordParams(first), { item: item.uuid, scope: alpha });
  assert.equal(itemFor(items, item.uuid, null), item);
  assert.equal(itemFor(items, item.uuid, beta), second);
  assert.equal(itemFor(items, item.uuid, 'missing'), undefined);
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
