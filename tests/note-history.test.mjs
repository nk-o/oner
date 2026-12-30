import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { openToday } from './today.mjs';

const chromium = process.env.PLAYWRIGHT_CORE && createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE).chromium;
const home = mkdtempSync(join(tmpdir(), 'oner-notes-'));
Object.assign(process.env, { HOME: home, ONER_WORKSPACE: join(home, 'workspace') });
after(() => rmSync(home, { recursive: true, force: true }));

test('notes share record history and redoing a conversion reopens the same task', { skip: !chromium }, async t => {
  const { page, open, add, item, projects, until, held, slow, write } = await openToday(t, chromium, 17147);
  const id = add('Clear the path');
  const notes = () => projects().notes;
  const button = name => page.getByRole('button', { name, exact: true });
  const undo = () => page.keyboard.press('Control+z');
  const redo = () => page.keyboard.press('Control+Shift+z');
  await open('/backlog');
  await page.getByRole('link', { name: 'Clear the path', exact: true }).hover();
  await page.keyboard.press('d');
  await until(() => item(id).status === 'Done');
  await button('Notes').click();
  const fresh = page.getByRole('textbox', { name: 'New note' });
  await fresh.fill('Phone the shop\nGarden: Order a rake');
  await fresh.press('Enter');
  await until(() => notes().length === 2);
  const original = notes();
  const first = page.getByRole('textbox', { name: 'Note', exact: true }).first();
  await first.fill('Phone the shop today');
  await first.press('Enter');
  await until(() => notes()[0].text.endsWith('today'));
  await page.getByRole('checkbox', { name: 'Done: Phone the shop today' }).click();
  await until(() => notes()[0].done);
  await slow(route => route.continue());
  await undo();
  await until(() => held.release);
  try { await undo(); await undo(); await undo(); } finally { held.release(); }
  await until(() => item(id).status === 'To do');
  assert.deepEqual(notes(), []);
  await redo();
  await redo();
  await until(() => notes().length === 2);
  assert.deepEqual(notes(), original);
  assert.equal(item(id).status, 'Done');
  const convert = async () => {
    await page.locator('.o-notes li').last().hover();
    await button('Make a task: Garden: Order a rake').click();
    await until(() => notes().length === 1);
  };
  await convert();
  // The note picks its project by a name in its text, so the notice says where the task went.
  await page.locator('.o-toast', { hasText: 'Added to the backlog in Garden · Order a rake' }).waitFor();
  const tasks = () => projects().items.filter(i => i.title === 'Order a rake');
  const task = tasks()[0].uuid;
  await button('Undo').click();
  await button('Redo').waitFor();
  assert.deepEqual(notes(), original);
  assert.equal(item(task).bucket, 'archive');
  await button('Redo').click();
  await until(() => notes().length === 1);
  assert.deepEqual(tasks().map(i => [i.uuid, i.bucket]), [[task, 'work']]);
  await undo();
  await until(() => notes().length === 2);
  await convert();
  assert.equal(tasks().filter(i => i.bucket === 'work').length, 1);
  await undo();
  await button('Redo').waitFor();
  write({ action: 'note', id: original[1].id, text: 'Order two rakes' });
  await redo();
  await page.locator('.o-toast[role=alert]').waitFor();
  assert.equal(tasks().filter(i => i.bucket === 'work').length, 0);
  await undo();
  await page.locator('.o-toast[role=alert]').waitFor();
  assert.deepEqual(notes().map(n => n.text), ['Phone the shop', 'Order two rakes']);
});

test('Undo of a second note edit skips the first when it was refused', { skip: !chromium }, async t => {
  const { page, open, write, projects, until, held, slow } = await openToday(t, chromium, 17149);
  const id = crypto.randomUUID();
  write({ action: 'note', add: true, id, text: 'Original' });
  const read = () => projects().notes.find(n => n.id === id).text;
  await open();
  await page.getByRole('button', { name: 'Notes', exact: true }).click();
  const field = page.getByRole('textbox', { name: 'Note', exact: true }).first();
  await slow(route => route.abort());
  await field.fill('Refused');
  await field.press('Enter');
  await until(() => held.release);
  try {
    await field.fill('Saved');
    await field.press('Enter');
  } finally { held.release(); }
  await until(() => read() === 'Saved');
  await page.keyboard.press('Control+z');
  await page.getByRole('button', { name: 'Redo' }).waitFor();
  assert.equal(read(), 'Original');
  await page.keyboard.press('Control+Shift+z');
  await until(() => read() === 'Saved');
});

test('only saved lines of a paste are undone and retried', { skip: !chromium }, async t => {
  const { page, open, projects, until, nextWrite, lost } = await openToday(t, chromium, 17148);
  const before = projects().notes;
  await open();
  await page.getByRole('button', { name: 'Notes', exact: true }).click();
  const fresh = page.getByRole('textbox', { name: 'New note' });
  await fresh.fill('Not saved\nSaved second\nSaved first');
  await lost();
  await nextWrite(route => route.continue());
  await nextWrite(route => route.continue());
  await fresh.press('Enter');
  await until(async () => await fresh.inputValue() === 'Not saved');
  const saved = projects().notes;
  assert.deepEqual(saved.slice(0, 2).map(n => n.text), ['Saved second', 'Saved first']);
  await fresh.press('Escape');
  await lost();
  await nextWrite(route => route.continue());
  await page.keyboard.press('Control+z');
  await page.locator('.o-toast[role=alert] button', { hasText: 'Undo' }).click();
  await page.getByRole('button', { name: 'Redo' }).click();
  await until(() => projects().notes.length === saved.length);
  assert.deepEqual(projects().notes, saved);
  assert.equal(await fresh.inputValue(), 'Not saved');
  await page.keyboard.press('Control+z');
  await until(() => projects().notes.length === before.length);
  assert.deepEqual(projects().notes, before);
});

test('a lost response to conversion still restores the note; a competing edit blocks the next deletion', { skip: !chromium }, async t => {
  const { page, open, write, projects, until, held, slow, nextWrite } = await openToday(t, chromium, 17150);
  const id = crypto.randomUUID(), text = 'Garden: Gather seeds  \nSort by color';
  write({ action: 'note', add: true, id, text });
  const note = () => projects().notes.find(n => n.id === id);
  const task = () => projects().items.find(i => i.uuid === id);
  await open();
  await page.getByRole('button', { name: 'Notes', exact: true }).click();
  await page.locator('.o-notes li').first().hover();
  const answer = Promise.withResolvers();
  await nextWrite(async route => {
    assert.ok((await route.fetch()).ok());
    await answer.promise;
    await route.abort();
  });
  await nextWrite(route => route.continue());
  await page.getByRole('button', { name: /^Make a task: Garden: Gather/ }).click();
  try {
    await until(() => !note());
    await page.keyboard.press('Control+z');
    await page.locator('.o-toast', { hasText: 'Undoing' }).waitFor();
  } finally { answer.resolve(); }
  await page.getByRole('button', { name: 'Redo' }).waitFor();
  assert.equal(note()?.text, text);
  assert.deepEqual([task().title, task().bucket], ['Gather seeds', 'archive']);
  await slow(route => route.continue());
  await page.keyboard.press('Control+Shift+z');
  await until(() => held.release);
  try { write({ action: 'note', id, text: 'A newer note' }); } finally { held.release(); }
  await page.locator('.o-toast[role=alert]').waitFor();
  assert.equal(note()?.text, 'A newer note');
  assert.equal(task().bucket, 'archive');
});

test('a conflict during a partial Undo leaves Redo for just the notes it removed', { skip: !chromium }, async t => {
  const { page, open, projects, write, nextWrite, lost, until } = await openToday(t, chromium, 17151);
  await open();
  await page.getByRole('button', { name: 'Notes', exact: true }).click();
  const fresh = page.getByRole('textbox', { name: 'New note' });
  await fresh.fill('Alpha\nBeta');
  await fresh.press('Enter');
  await until(() => projects().notes[0]?.text === 'Alpha');
  const [a, b] = projects().notes;
  await lost();
  await nextWrite(route => route.continue());
  await page.getByRole('button', { name: 'Undo' }).click();
  const retry = page.locator('.o-toast[role=alert] button', { hasText: 'Undo' });
  await retry.waitFor();
  write({ action: 'note', id: a.id, text: 'Changed elsewhere' });
  await retry.click();
  await page.getByRole('button', { name: 'Redo' }).click();
  await until(() => projects().notes.some(n => n.id === b.id));
  assert.deepEqual(projects().notes.find(n => n.id === b.id), b);
  assert.equal(projects().notes.find(n => n.id === a.id).text, 'Changed elsewhere');
});
