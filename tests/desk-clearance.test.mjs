import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { openToday } from './today.mjs';

const chromium = process.env.PLAYWRIGHT_CORE && createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE).chromium;
const browser = { skip: !chromium && 'Set PLAYWRIGHT_CORE to run Chromium' };
const home = mkdtempSync(join(tmpdir(), 'oner-desk-test-'));
Object.assign(process.env, { HOME: home, ONER_WORKSPACE: join(home, 'workspace') });
after(() => rmSync(home, { recursive: true, force: true }));

test('the last row stays above a tall draft and a wrapped selection toolbar', browser, async t => {
  const { page, open, add, garden, until } = await openToday(t, chromium, 17630 + process.pid % 20,
    { viewport: { width: 320, height: 640 }, isMobile: true, hasTouch: true });
  for (let i = 0; i < 8; i++) add('Garden task ' + i);
  await open('/projects?project=' + garden + '&tab=backlog');
  const picks = page.locator('.o-page .o-row .o-pick');
  const lastRowClear = async () => {
    await page.locator('.o-page').evaluate(e => { e.scrollTop = e.scrollHeight; });
    const last = await picks.last().boundingBox(), dock = await page.locator('.o-dock').boundingBox();
    return last.y + last.height <= dock.y;
  };
  await page.getByRole('textbox', { name: 'New record' }).fill('Check the garden beds\n'.repeat(12));
  await until(lastRowClear, 'last row above the draft');
  await picks.first().tap();
  await page.getByRole('toolbar', { name: 'Change selected' }).waitFor();
  await until(lastRowClear, 'last row above the selection');
  await picks.last().tap();
  await page.getByText('2 selected').waitFor();
});

test('a refused section name can be retried without retyping it', browser, async t => {
  const { page, open, garden, lost, projects, until } = await openToday(t, chromium, 17630 + process.pid % 20);
  await open('/projects?project=' + garden + '&tab=documents');
  const field = page.getByRole('textbox', { name: 'Section name' });
  const sections = () => projects().projects.find(p => p.id === garden).sections;
  const retry = async name => {
    await field.fill(name);
    await lost();
    await field.press('Enter');
    await page.locator('.o-toast[role=alert]').waitFor();
    assert.equal(await field.inputValue(), name);
    await field.press('Enter');
    await until(() => sections().includes(name));
  };
  await page.getByRole('button', { name: 'New section' }).click();
  await retry('Planting plans');
  await page.getByRole('heading', { name: /Planting plans/ }).hover();
  await page.getByRole('button', { name: 'More for Planting plans' }).click();
  await page.getByRole('menuitem', { name: 'Rename' }).click();
  await retry('Planting schedules');
  assert.deepEqual(sections(), ['Planting schedules']);
});
