import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { projects } from '../panel/projects.mjs';

const start = Date.parse('2026-06-01T09:00:00Z');
const day = 24 * 60 * 60 * 1000;
const date = days => new Date(start + days * day).toISOString();

function fixture(t, rows) {
  const saved = process.env.ONER_WORKSPACE;
  const root = mkdtempSync(join(tmpdir(), 'project-archive-'));
  t.after(() => {
    if (saved === undefined) delete process.env.ONER_WORKSPACE;
    else process.env.ONER_WORKSPACE = saved;
    rmSync(root, { recursive: true, force: true });
  });
  process.env.ONER_WORKSPACE = root;
  t.mock.timers.enable({ apis: ['Date'], now: start });
  const folder = join(root, 'projects/work');
  mkdirSync(folder, { recursive: true });
  const items = rows.map((row, i) => ({ id: 'SHOP-' + i, title: 'Receipt layout', kind: 'task', bucket: 'work',
    description: '', status: 'To do', comments: [], attachments: [], updatedAt: date(-90), ...row }));
  writeFileSync(join(folder, 'visual-portfolio.json'), JSON.stringify({ version: 1, project: { id: 'visual-portfolio' }, items }));
  const find = uuid => projects().items.find(item => item.uuid === uuid);
  const edit = (uuid, changes) => {
    const item = find(uuid);
    return projects({ action: 'edit', uuid, changes, before: Object.fromEntries(Object.keys(changes).map(key => [key, item[key] ?? null])) });
  };
  return { find, edit, folder, go: days => t.mock.timers.setTime(start + days * day),
    filed: () => Object.fromEntries(projects().items.map(item => [item.uuid, item.bucket])) };
}

test('finished work is archived 30 days after it closed, and imported filing decides nothing else', t => {
  const { find, filed } = fixture(t, [
    { uuid: 'recent', status: 'Done', completedAt: date(-29), bucket: 'history' },
    { uuid: 'old', status: 'Done', completedAt: date(-30), bucket: 'history' },
    { uuid: 'canceled', status: 'Canceled', canceledAt: date(-40), kind: 'idea' },
    { uuid: 'undated', status: 'Duplicate', updatedAt: date(-31) },
    { uuid: 'open', updatedAt: date(-400) },
    { uuid: 'guide', status: 'Done', completedAt: date(-90), kind: 'document', bucket: 'library' },
    { uuid: 'imported', status: 'Backlog', archivedAt: date(-5), bucket: 'history' },
    { uuid: 'parent', status: 'Done', completedAt: date(-60), bucket: 'history' },
    { uuid: 'child', parentId: 'SHOP-7' },
    { uuid: 'finished-child', parentId: 'SHOP-4', status: 'Done', completedAt: date(-60) },
    { uuid: 'nested-parent', parentId: 'SHOP-4', status: 'Done', completedAt: date(-60) },
    { uuid: 'middle', parentId: 'SHOP-10', status: 'Done', completedAt: date(-60) },
    { uuid: 'nested-child', parentId: 'SHOP-11' },
  ]);
  assert.deepEqual(filed(), { recent: 'work', old: 'archive', canceled: 'archive', undated: 'archive', open: 'work', guide: 'library',
    imported: 'archive', parent: 'work', child: 'work', 'finished-child': 'archive',
    'nested-parent': 'work', middle: 'work', 'nested-child': 'work' });
  assert.equal(find('old').status, 'Done');
  assert.equal(find('old').completedAt, date(-30));
});

test('a restored task stays out, and closing it again starts a new 30 days', t => {
  const { find, edit, go, filed } = fixture(t, [{ uuid: 'task', status: 'Done', completedAt: date(-60), archivedAt: date(-10), bucket: 'history' }]);
  assert.deepEqual(edit('task', { bucket: 'work' }), { uuid: 'task' });
  go(400);
  projects({ action: 'comment', uuid: 'task', id: crypto.randomUUID(), text: 'Still needed' });
  assert.equal(filed().task, 'work');
  edit('task', { bucket: 'archive' });
  assert.equal(filed().task, 'archive');
  edit('task', { status: 'In progress' });
  assert.equal(filed().task, 'work');
  edit('task', { status: 'Done' });
  assert.equal(find('task').closedAt, date(400));
  go(429);
  assert.equal(filed().task, 'work');
  go(430);
  assert.equal(filed().task, 'archive');
});

test('reopening an imported task needs no second step, and a comment does not bring an old one back', t => {
  const { edit, go, filed } = fixture(t, [
    { uuid: 'reopened', status: 'Done', completedAt: date(-60), archivedAt: date(-10), bucket: 'history' },
    { uuid: 'discussed', status: 'Done', bucket: 'history' },
    { uuid: 'closed-here' },
  ]);
  edit('reopened', { status: 'To do' });
  projects({ action: 'comment', uuid: 'discussed', id: crypto.randomUUID(), text: 'Thanks' });
  edit('closed-here', { status: 'Done' });
  go(29);
  edit('closed-here', { plan: 'Autumn' });
  assert.deepEqual(filed(), { reopened: 'work', discussed: 'archive', 'closed-here': 'work' });
  go(30);
  assert.deepEqual(filed(), { reopened: 'work', discussed: 'archive', 'closed-here': 'archive' });
});

test('closing an archived record or changing how it closed keeps it in the archive', t => {
  const { edit, filed } = fixture(t, [
    { uuid: 'set-aside', status: 'Backlog', archivedAt: date(-5), bucket: 'history' },
    { uuid: 'closed', status: 'Done', completedAt: date(-10), archivedAt: date(-5), bucket: 'history' },
  ]);
  for (const uuid of ['set-aside', 'closed']) edit(uuid, { status: 'Canceled' });
  assert.deepEqual(filed(), { 'set-aside': 'archive', closed: 'archive' });
});

test('finishing an archived main task that its open subtask keeps in Work starts its 30 days', t => {
  const { edit, filed, go } = fixture(t, [
    { uuid: 'main', status: 'Backlog', archivedAt: date(-5), bucket: 'history' }, { uuid: 'part', parentId: 'SHOP-0' }]);
  assert.equal(filed().main, 'work');
  for (const uuid of ['main', 'part']) edit(uuid, { status: 'Done' });
  assert.equal(filed().main, 'work');
  go(30);
  assert.equal(filed().main, 'archive');
});

test('any record is archived by hand except a main task with open subtasks', t => {
  const { edit, filed, folder } = fixture(t, [{ uuid: 'guide', kind: 'document', bucket: 'library' }, { uuid: 'main' }, { uuid: 'part', parentId: 'SHOP-1' }]);
  edit('guide', { bucket: 'archive' });
  assert.match(edit('main', { bucket: 'archive' }).error, /open subtasks/);
  assert.deepEqual(filed(), { guide: 'archive', main: 'work', part: 'work' });
  edit('part', { bucket: 'archive' });
  assert.equal(filed().part, 'archive');
  assert.match(edit('main', { bucket: 'archive' }).error, /open subtasks/);
  edit('part', { status: 'Canceled' });
  assert.deepEqual(edit('main', { bucket: 'archive' }), { uuid: 'main' });
  edit('guide', { bucket: 'library' });
  assert.deepEqual(filed(), { guide: 'library', main: 'archive', part: 'archive' });
  const { edits } = JSON.parse(readFileSync(join(folder, 'local.json'), 'utf8'));
  assert.deepEqual(edits.map(saved => saved.bucket), ['library', 'history', 'history']);
});
