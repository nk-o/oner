import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { openToday } from './today.mjs';

const chromium = process.env.PLAYWRIGHT_CORE && createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE).chromium;
const home = mkdtempSync(join(tmpdir(), 'oner-history-'));
Object.assign(process.env, { HOME: home, ONER_WORKSPACE: join(home, 'workspace') });
after(() => rmSync(home, { recursive: true, force: true }));

test('ticket history follows the user’s actions, even while the last archive is saving', { skip: !chromium }, async t => {
  const { page, open, add, item, until, slow, held, write, lost } = await openToday(t, chromium, 17121);
  const a = 'Review the mobile layout', b = 'Check the welcome email';
  const first = add(a), second = add(b);
  add('Update the help center');
  const row = title => page.locator('.o-page .o-row', { hasText: title });
  const button = name => page.getByRole('button', { name, exact: true });
  const archive = async title => {
    await row(title).click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'More', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Archive' }).click();
  };
  const press = key => page.keyboard.press(key);
  const alert = page.locator('.o-toast[role=alert]');
  await open('/backlog');
  await archive(a);
  await until(() => item(first).bucket === 'archive');
  await slow(route => route.continue());
  await archive(b);
  await until(() => held.release);
  try {
    await row(b).waitFor({ state: 'detached' });
    await button('Undo').click();
  } finally { held.release(); }
  await button('Redo').waitFor();
  assert.equal(item(second).bucket, 'work');
  assert.equal(item(first).bucket, 'archive');
  await page.getByRole('link', { name: 'History', exact: true }).click();
  await press('Control+z');
  await row(a).waitFor();
  assert.equal(new URL(page.url()).pathname, '/backlog');
  await press('Control+Shift+z');
  await press('Control+y');
  await until(() => [first, second].every(id => item(id).bucket === 'archive'));
  await press('Control+k');
  const search = page.getByRole('searchbox', { name: 'Search projects' });
  await search.press('r');
  await search.press('Control+z');
  assert.equal(await search.inputValue(), '');
  await search.fill('undo');
  await page.locator('#results button.current', { hasText: b }).waitFor();
  await search.press('Enter');
  // The closing dialog can still be mounted when the next shortcut arrives.
  await press('Control+z');
  await row(a).waitFor();
  await row(b).waitFor();

  // Partial success is one step, and only the saved records take part in either direction.
  for (const title of [a, b]) await button('Select ' + title).click();
  await lost();
  await archive(b);
  await alert.waitFor();
  const saved = [first, second].filter(id => item(id).bucket === 'archive');
  assert.equal(saved.length, 1);
  await alert.getByRole('button', { name: 'Undo' }).click();
  await until(() => item(saved[0]).bucket === 'work');
  await button('Redo').click();
  await until(() => item(saved[0]).bucket === 'archive');
  assert.equal(item(saved[0] === first ? second : first).bucket, 'work');
  await press('Control+z');
  await until(() => item(saved[0]).bucket === 'work');
  await row(a).getByRole('link').click();
  await page.locator('.o-beside [data-field=priority]').click();
  await page.getByRole('menuitemradio', { name: 'High' }).click();
  await until(() => item(first).priority?.name === 'High');
  await press('Control+Shift+z');
  await write({ action: 'edit', uuid: first, changes: { priority: 'Low' }, before: { priority: 'High' } });
  await press('Control+z');
  await alert.waitFor();
  assert.doesNotMatch(await alert.innerText(), /draft/i);
  assert.equal(item(first).priority.name, 'Low');
  assert.equal(item(saved[0]).bucket, 'work');
});

test('the Projects drawer blocks shortcuts and a failed Undo stops later keypresses until retry', { skip: !chromium }, async t => {
  const { page, open, add, item, until, slow, held } = await openToday(t, chromium, 17129);
  const a = add('Prepare'), b = add('Review');
  await open('/backlog');
  for (const title of ['Prepare', 'Review']) {
    await page.getByRole('link', { name: title, exact: true }).hover();
    await page.keyboard.press('d');
    await until(() => item(title === 'Prepare' ? a : b).status === 'Done');
  }
  await slow(route => route.abort());
  await page.setViewportSize({ width: 390, height: 750 });
  await page.locator('.o-burger').click();
  await page.locator('.o-left[data-open]').waitFor();
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Escape');
  await page.locator('.o-burger:focus').waitFor();
  assert.equal(await page.locator('.o-dock .o-toast span').innerText(), 'Done · Review');
  assert.equal(held.release, undefined);

  await page.keyboard.press('Control+z');
  await until(() => held.release);
  try { await page.keyboard.press('Control+z'); } finally { held.release(); }
  await page.locator('.o-toast[role=alert] button', { hasText: 'Undo' }).waitFor();
  assert.deepEqual([item(a).status, item(b).status], ['Done', 'Done']);
  await page.keyboard.press('Control+z');
  await until(() => item(b).status === 'To do');
  assert.equal(item(a).status, 'Done');
  await page.keyboard.press('Control+z');
  await until(() => item(a).status === 'To do');
});

test('a refused edit keeps Redo and reversing a status respects a newer archive', { skip: !chromium }, async t => {
  const { page, open, add, write, item, until, lost } = await openToday(t, chromium, 17131);
  const id = add('Water the seedlings');
  const link = page.getByRole('link', { name: 'Water the seedlings', exact: true });
  const alert = page.locator('.o-toast[role=alert]');
  await open('/backlog');
  await link.hover();
  await page.keyboard.press('d');
  await until(() => item(id).status === 'Done');
  await page.keyboard.press('Control+z');
  await page.getByRole('button', { name: 'Redo' }).waitFor();
  await lost();
  await link.hover();
  await page.keyboard.press('d');
  await alert.waitFor();
  assert.equal(item(id).status, 'To do');
  await page.keyboard.press('Control+Shift+z');
  await until(() => item(id).status === 'Done');
  await alert.waitFor({ state: 'detached' });
  write({ action: 'edit', uuid: id, changes: { bucket: 'archive' }, before: { bucket: 'work' } });
  await page.keyboard.press('Control+z');
  await alert.waitFor();
  assert.deepEqual([item(id).bucket, item(id).status], ['archive', 'Done']);
});

test('creating a task still gives one Undo when adding it to Next fails', { skip: !chromium }, async t => {
  const { page, open, projects, garden } = await openToday(t, chromium, 17133);
  const title = 'Order new pots';
  const records = () => projects().items.filter(i => i.title === title);
  await open('/projects?project=' + garden + '&tab=backlog');
  const input = page.getByRole('textbox', { name: 'New record' });
  await input.fill(title);
  await page.getByRole('button', { name: 'Add to', exact: true }).click();
  await page.getByRole('menuitemradio', { name: 'Next', exact: true }).click();
  await page.route('**/api/projects', route => route.request().postDataJSON()?.action === 'next' ? route.abort() : route.continue());
  await input.press('Enter');
  await page.locator('.o-toast[role=alert]').waitFor();
  assert.equal(await input.inputValue(), '');
  assert.equal(records().length, 1);
  await page.getByRole('button', { name: 'Undo' }).click();
  await page.getByRole('button', { name: 'Redo' }).click();
  await page.getByRole('button', { name: 'Undo' }).waitFor();
  assert.doesNotMatch(await page.locator('.o-toast').innerText(), /Added to Next/);
  assert.equal(records()[0].bucket, 'work');
  assert.equal(records().length, 1);
  assert.ok(!projects().next.some(n => n.uuid === records()[0].uuid));
});

test('saved text is one record edit, typing keeps its own history, and redo never replaces a new draft', { skip: !chromium }, async t => {
  const { page, open, add, item, until, projects } = await openToday(t, chromium, 17123);
  const uuid = add('Plan the release');
  await open('/backlog');
  const button = name => page.getByRole('button', { name, exact: true });
  const textbox = name => page.getByRole('textbox', { name, exact: true });
  await page.getByRole('link', { name: 'Plan the release' }).click();
  await button('Mark done').click();
  await textbox('Title').fill('Review the release');
  const description = textbox('Description');
  await description.click();
  await page.keyboard.type('Monday');
  await page.keyboard.press('Control+z');
  assert.equal((await description.innerText()).trim(), '');
  assert.equal(item(uuid).status, 'Done');
  await page.keyboard.press('Control+Shift+z');
  await button('Save changes').click();
  await until(() => item(uuid).description === 'Monday');
  await button('Undo').click();
  await button('Redo').waitFor();
  assert.equal(item(uuid).title, 'Plan the release');
  assert.equal(item(uuid).description, '');
  await page.keyboard.press('Control+z');
  await until(() => item(uuid).status === 'To do');
  await page.keyboard.press('Control+Shift+z');
  await page.keyboard.press('Control+Shift+z');
  await until(() => item(uuid).title === 'Review the release' && item(uuid).status === 'Done');
  assert.equal(item(uuid).description, 'Monday');

  await button('Back to Backlog').click();
  const composer = textbox('New record');
  await composer.fill('Garden: Draw up a checklist');
  await composer.press('Enter');
  const created = () => projects().items.filter(i => i.title === 'Draw up a checklist');
  await until(() => created().length === 1);
  await button('Undo').click();
  await button('Redo').waitFor();
  assert.equal(await composer.inputValue(), 'Garden: Draw up a checklist');
  await composer.fill('Start another draft');
  await button('Redo').click();
  await until(() => created()[0].bucket === 'work');
  assert.equal(await composer.inputValue(), 'Start another draft');
  assert.equal(created().length, 1);
});

test('Next keeps the position across a refused Undo, a retry and a Redo', { skip: !chromium }, async t => {
  const { page, open, projects, write, add, until, lost, slow, held } = await openToday(t, chromium, 17125);
  const [a, b, c] = ['Prepare', 'Review', 'Publish'].map(add);
  for (const uuid of [a, b, c]) write({ action: 'next', uuid });
  const order = () => projects().next.map(n => n.uuid);
  const button = name => page.getByRole('button', { name, exact: true });
  await open();
  await button('Select Prepare').click();
  await button('Select Review').click({ modifiers: ['Shift'] });
  assert.equal(await button('Do next').count(), 0);
  await button('Clear selection').click();
  await page.locator('.o-row', { hasText: 'Review' }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Move down' }).click();
  await until(() => order()[1] === c);
  await lost();
  await button('Undo').click();
  await page.locator('.o-toast[role=alert]').waitFor();
  assert.deepEqual(order(), [a, c, b]);
  await button('Undo').click();
  await button('Redo').waitFor();
  assert.deepEqual(order(), [a, b, c]);
  await slow(route => route.continue());
  await button('Redo').click();
  await until(() => held.release);
  const input = page.getByRole('textbox', { name: 'New record' });
  try { await input.fill('Keep writing here'); } finally { held.release(); }
  await button('Undo').waitFor();
  assert.deepEqual(order(), [a, c, b]);
  await page.keyboard.press('End');
  await page.keyboard.type('!');
  assert.equal(await input.inputValue(), 'Keep writing here!');

  write({ action: 'next', uuid: b, remove: true });
  await button('Undo').click();
  await page.locator('.o-toast[role=alert]').waitFor();
  assert.deepEqual(order(), [a, c]);
});

test('a private draft keeps its destination when another tab changes the preferred agent', { skip: !chromium }, async t => {
  const { page, open, projects, until } = await openToday(t, chromium, 17127);
  await page.route('**/api/agent', route => route.abort());
  await open('/backlog');
  const input = page.getByRole('textbox', { name: 'New record' });
  await input.fill('Private reminder');
  await page.getByRole('button', { name: 'Add to', exact: true }).click();
  await page.getByRole('menuitemradio', { name: 'My notes' }).click();
  await page.evaluate(() => localStorage.setItem('oner:agent', 'claude'));
  await page.reload();
  await page.locator('.o-composer').waitFor();
  assert.equal(await page.getByRole('button', { name: 'Add to', exact: true }).count(), 1);
  await input.press('Enter');
  await until(() => projects().notes.some(n => n.text === 'Private reminder'));
  assert.ok(!projects().items.some(i => i.title === 'Private reminder'));
});
