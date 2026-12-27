import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { openToday } from './today.mjs';

const chromium = process.env.PLAYWRIGHT_CORE && createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE).chromium;
const home = mkdtempSync(join(tmpdir(), 'oner-documents-'));
Object.assign(process.env, { HOME: home, ONER_WORKSPACE: join(home, 'workspace') });
after(() => rmSync(home, { recursive: true, force: true }));

async function documents(t, port) {
  const desk = await openToday(t, chromium, port);
  const { page, open, write, projects, garden } = desk;
  const paper = (title, groupTitle) => write({ action: 'create', uuid: crypto.randomUUID(), project: garden, kind: 'document', title, groupTitle }).uuid;
  const a = paper('Spring', 'Plans'), b = paper('Summer', 'Plans'), c = paper('Harvest', 'Guides');
  write({ action: 'documents', project: garden, places: { [a]: 4, [b]: 9, [c]: 12 } });
  const { id: orchard } = write({ action: 'project', operation: crypto.randomUUID(), name: 'Orchard' });
  await open('/projects?project=' + garden + '&tab=documents');
  const row = name => page.locator('.o-page .o-row', { hasText: name });
  const button = name => page.getByRole('button', { name, exact: true });
  const menu = async (name, action, option) => {
    await page.locator('.o-page .o-row, .o-paper > h2').filter({ has: button('More for ' + name) }).click({ button: 'right' });
    const entry = page.getByRole('menuitem', { name: action, exact: true });
    if (!option) return entry.click();
    await entry.hover();
    await page.getByRole('menuitemradio', { name: option, exact: true }).click();
  };
  const state = () => {
    const { projects: list, items } = projects();
    return [list.find(p => p.id === garden).sections, ...[a, b, c].map(uuid => {
      const { project, groupTitle, place } = items.find(i => i.uuid === uuid);
      return [project, groupTitle ?? null, place];
    })];
  };
  const travel = async (key, expected) => {
    await page.keyboard.press(key);
    await page.locator('.o-toast span', { hasText: key === 'Control+z' ? /^Undone:/ : /^Redone:/ }).waitFor();
    assert.deepEqual(state(), expected);
  };
  await row('Spring').waitFor();
  return { ...desk, a, b, c, orchard, paper, button, menu, row, state, travel, alert: page.locator('.o-toast[role=alert]') };
}

test('document moves, names, section order and a deletion replay together with their exact places', { skip: !chromium }, async t => {
  const { page, button, row, menu, state, travel, garden, orchard } = await documents(t, 17951);
  const steps = [state()];
  const saved = async text => {
    await page.getByText(text, { exact: true }).waitFor();
    steps.push(state());
  };
  await menu('Spring', 'Move down');
  await saved('Document moved');
  await row('Summer').dragTo(row('Harvest'), { targetPosition: { x: 80, y: 5 } });
  await saved('Moved to Guides');
  await menu('Guides', 'Move up');
  await saved('Guides moved');
  await menu('Guides', 'Rename');
  await page.keyboard.type('Notes');
  await page.keyboard.press('Enter');
  await saved('Renamed to Notes');
  await menu('Notes', 'Delete section');
  await saved('Notes deleted, its documents stay');
  assert.deepEqual(state(), [['Plans'], [garden, 'Plans', 1], [garden, null, null], [garden, null, null]]);
  await menu('Spring', /^Project/, 'Orchard');
  await saved('Moved to Orchard');
  assert.deepEqual(state()[1], [orchard, 'Plans', null]);
  for (let cycle = 0; cycle < 2; cycle++) {
    for (const previous of steps.slice(0, -1).reverse()) await travel('Control+z', previous);
    for (const next of steps.slice(1)) await travel('Control+Shift+z', next);
  }
  await button('Undo').click();
  await row('Spring').waitFor();
});

test('filing in a new section leaves the empty section for the next Undo, even while saving', { skip: !chromium }, async t => {
  const { page, menu, button, state, travel, slow, held, until, garden } = await documents(t, 17953);
  const start = state();
  await slow(route => route.continue());
  await menu('Summer', 'New section');
  await page.locator('.menu').first().waitFor({ state: 'detached' });
  await page.keyboard.type('Ideas');
  await page.keyboard.press('Enter');
  await until(() => held.release);
  try {
    await button('More for Ideas').waitFor();
    await page.keyboard.press('Control+z');
  } finally { held.release(); }
  await button('Redo').waitFor();
  const empty = [['Plans', 'Guides', 'Ideas'], ...start.slice(1)];
  assert.deepEqual(state(), empty);
  await travel('Control+z', start);
  await travel('Control+y', empty);
  await travel('Control+y', empty.with(2, [garden, 'Ideas', null]));
});

test('an order made while a drop is saving undoes to the places that actually saved', { skip: !chromium }, async t => {
  const { page, menu, row, state, travel, garden, until } = await documents(t, 17957);
  const start = state(), filed = start.with(2, [garden, 'Guides', null]);
  let refuse;
  await page.route('**/api/projects', async route => {
    if (!refuse && route.request().postDataJSON()?.action === 'documents') {
      await new Promise(resolve => { refuse = resolve; });
      return route.fulfill({ status: 409, json: { error: 'Not now' } });
    }
    return route.continue();
  });
  await row('Summer').dragTo(row('Harvest'), { targetPosition: { x: 80, y: 5 } });
  await until(() => refuse);
  try { await menu('Harvest', 'Move up'); } finally { refuse(); }
  await page.getByText('Document moved', { exact: true }).waitFor();
  const ordered = state();
  assert.deepEqual(ordered.slice(2), [[garden, 'Guides', 1], [garden, 'Guides', 0]]);
  await travel('Control+z', filed);
  await travel('Control+z', start);
  await travel('Control+y', filed);
  await travel('Control+y', ordered);
});

test('retrying a deleted section finishes the filing without replacing subsequent changes', { skip: !chromium }, async t => {
  const { page, menu, state, travel, button, alert, write, garden, a, b } = await documents(t, 17955);
  const start = state();
  await menu('Plans', 'Delete section');
  await button('Undo').waitFor();
  const deleted = state();
  let refuse = true;
  await page.route('**/api/projects', route => {
    if (refuse && route.request().postDataJSON()?.action === 'documents') {
      refuse = false;
      return route.abort();
    }
    return route.continue();
  });
  await button('Undo').click();
  await alert.waitFor();
  assert.deepEqual(state().slice(1, 3), [[garden, 'Plans', null], [garden, 'Plans', null]]);
  await travel('Control+z', start);
  await travel('Control+y', deleted);
  write({ action: 'edit', uuid: b, before: { groupTitle: null }, changes: { groupTitle: 'Guides' } });
  await button('Undo').click();
  await alert.waitFor();
  assert.deepEqual(state(), deleted.with(2, [garden, 'Guides', null]));
  assert.equal(await button('Redo').count(), 0);
  await menu('Summer', /^Section/, 'No section');
  await button('Undo').waitFor();
  write({ action: 'documents', project: garden, places: { [a]: 15, [b]: 18 } });
  await button('Undo').click();
  await alert.waitFor();
  assert.deepEqual(state().slice(1, 3), [[garden, null, 15], [garden, null, 18]]);
});

test('a section replay keeps a newer section order and never takes another document along', { skip: !chromium }, async t => {
  const { page, menu, state, button, alert, write, garden, paper, item } = await documents(t, 17959);
  await menu('Guides', 'Move up');
  await button('Undo').waitFor();
  write({ action: 'sections', project: garden, sections: ['Plans', 'Guides'] });
  await button('Undo').click();
  await alert.waitFor();
  assert.deepEqual(state()[0], ['Plans', 'Guides']);
  assert.equal(await button('Redo').count(), 0);

  await button('New section').click();
  await page.keyboard.type('Ideas');
  await page.keyboard.press('Enter');
  await button('Undo').waitFor();
  const later = paper('Planting', 'Ideas');
  await button('Undo').click();
  await alert.waitFor();
  assert.equal(item(later).groupTitle, 'Ideas');
  assert.deepEqual(state()[0], ['Plans', 'Guides', 'Ideas']);
});

test('section deletion remembers confirmed places and a retry recognizes lost restore responses', { skip: !chromium }, async t => {
  const { page, menu, state, button, slow, until, held, nextWrite } = await documents(t, 17961);
  const original = state();
  await slow(route => route.abort());
  await menu('Spring', 'Move down');
  await until(() => held.release);
  try { await menu('Plans', 'Delete section'); } finally { held.release(); }
  await until(() => state()[0].length === 1);
  for (let i = 0; i < 2; i++) {
    await nextWrite(async route => { assert.ok((await route.fetch()).ok()); await route.abort(); });
    await page.keyboard.press('Control+z');
    await page.locator('.o-toast[role=alert] button', { hasText: 'Undo' }).waitFor();
  }
  await page.keyboard.press('Control+z');
  await button('Redo').waitFor();
  assert.deepEqual(state(), original);
});

test('a refused new section cannot file a document or leave a phantom section', { skip: !chromium }, async t => {
  const { page, menu, state, lost, alert } = await documents(t, 17962);
  const start = state();
  await lost();
  await menu('Summer', 'New section');
  await page.locator('.menu').first().waitFor({ state: 'detached' });
  await page.keyboard.type('Ideas');
  await page.keyboard.press('Enter');
  await alert.waitFor();
  await page.waitForLoadState('networkidle');
  assert.deepEqual(state(), start);
});
