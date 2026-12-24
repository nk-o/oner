import assert from 'node:assert/strict';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { openToday } from './today.mjs';

// Playwright finds its browser under the real home, so it loads before HOME changes.
const chromium = process.env.PLAYWRIGHT_CORE && createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE).chromium;
const home = realpathSync(mkdtempSync(join(tmpdir(), 'oner-record-panel-test-')));
Object.assign(process.env, { HOME: home, ONER_WORKSPACE: join(home, 'workspace') });
after(() => rmSync(home, { recursive: true, force: true }));

test('a record opens over its list and nothing beside it moves', {
  skip: !process.env.PLAYWRIGHT_CORE && 'Set PLAYWRIGHT_CORE to run Chromium',
}, async t => {
  const { page, open, add, until } = await openToday(t, chromium, 8820 + process.pid % 160);
  for (let i = 1; i <= 24; i++) add('Task ' + i);
  await page.setViewportSize({ width: 1440, height: 900 });
  await open();
  await page.getByRole('link', { name: 'Backlog' }).click();
  await page.getByRole('button', { name: /more/ }).last().click();
  await page.locator('.o-page .o-row').nth(23).waitFor();
  await page.evaluate(() => document.fonts.ready);
  // The two at the top stay clear of the panel. locator.click() may scroll the list first, a person's click does not.
  const [one, two] = await page.locator('.o-page .o-row a > span').allInnerTexts();
  const row = name => page.locator('.o-page .o-row a', { hasText: new RegExp('^' + name + '$') });
  const record = page.getByRole('region', { name: 'Record' }), title = record.getByRole('textbox', { name: 'Title' });
  const box = locator => locator.evaluate(e => { const { x, y, width, height } = e.getBoundingClientRect(); return { x, y, width, height }; });
  const click = async name => { const { x, y } = await box(row(name)); await page.mouse.click(x + 40, y + 14); };
  const rests = async () => { let last; await until(async () => { const now = (await box(record)).y; const same = now === last; last = now; return same; }, 'the panel rests'); return last; };
  const drag = async to => {
    const { x, y, width } = await box(page.getByRole('slider', { name: 'Height of the record' }));
    await page.mouse.move(x + width / 2, y + 9);
    await page.mouse.down();
    await page.mouse.move(x + width / 2, to, { steps: 12 });
    await page.waitForTimeout(120);
    await page.mouse.up();
  };

  // Every frame while records open, take each other's place and close.
  await page.evaluate(() => {
    window.seen = new Set();
    const tick = () => {
      seen.add([...document.querySelectorAll('.o-page .o-row, .o-tabs, .o-line, .o-left .o-proj')].map(e => { const { x, y, width } = e.getBoundingClientRect(); return [x, y, width].map(Math.round); }).join(' '));
      requestAnimationFrame(tick);
    };
    tick();
  });
  await click(one);
  await title.waitFor();
  await rests();
  await click(two);
  await until(async () => (await page.title()).startsWith(two));
  await page.keyboard.press('Escape');
  await title.waitFor({ state: 'detached' });
  assert.equal(await page.evaluate(() => seen.size), 1);
  assert.equal(new URL(page.url()).pathname, '/backlog');

  // The one input comments on the record and adds something new; words wait on the record they were written for.
  await page.evaluate(() => { window.stayed = true; });
  const comment = page.getByRole('textbox', { name: 'Comment' }), fresh = page.getByRole('textbox', { name: 'New record' });
  await click(one);
  await comment.fill('Half a thought');
  await click(two);
  await until(async () => await comment.inputValue() === '');
  await page.locator('body').press('n');
  await fresh.waitFor();
  assert.equal(await comment.count(), 0);
  await click(one);
  await until(async () => await comment.inputValue() === 'Half a thought');
  assert.equal(await fresh.count(), 0);
  assert.equal(await page.evaluate(() => window.stayed), true);

  // The edge drags to a height that is kept, and all the way down closes the record.
  const before = await rests();
  await drag(90);
  const tallest = await rests();
  assert.ok(tallest < before - 100, tallest + ' is above ' + before);
  await page.reload();
  await title.waitFor();
  assert.equal(await rests(), tallest);
  await drag(880);
  await title.waitFor({ state: 'detached' });
  assert.equal(new URL(page.url()).pathname, '/backlog');

  // Every item of the rail is the same square, and notes lie beside a wide page.
  const squares = await page.locator('.o-left nav .o-proj, .o-left footer > *').evaluateAll(all => all.map(e => { const { x, y, width, height } = e.getBoundingClientRect(); return { x, y, width, height, radius: getComputedStyle(e).borderRadius }; }));
  assert.ok(squares.length >= 4);
  for (const [i, { y, ...square }] of squares.entries()) {
    const { y: first, ...shape } = squares[0];
    assert.deepEqual(square, { ...shape, height: shape.width });
    if (i) assert.ok(y - squares[i - 1].y > square.height, 'a gap above item ' + i);
  }
  const column = await box(page.locator('.o-col'));
  await page.getByRole('button', { name: 'Notes', exact: true }).click();
  const notes = await box(page.getByRole('complementary', { name: 'Notes' }));
  await page.waitForTimeout(300);
  assert.deepEqual(await box(page.locator('.o-col')), column);
  assert.ok(notes.x + notes.width < column.x);
});
