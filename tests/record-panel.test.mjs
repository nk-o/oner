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
  const { page, open, add, until, write, projects } = await openToday(t, chromium, 8820 + process.pid % 160);
  for (let i = 1; i <= 24; i++) add('Task ' + i);
  const task = title => projects().items.find(i => i.title === title);
  // The other tests run without motion, and this one is about it.
  await page.emulateMedia({ reducedMotion: 'no-preference' });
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
  const rests = async () => { let last; await until(async () => { const now = (await box(record.locator('.o-task'))).y; const same = now === last; last = now; return same; }, 'the panel rests'); return last; };
  const drag = async (to, rest = 120) => {
    const { x, y, width } = await box(page.getByRole('slider', { name: 'Height of the record' }));
    await page.mouse.move(x + width / 2, y + 9);
    await page.mouse.down();
    await page.mouse.move(x + width / 2, to, { steps: 12 });
    await page.waitForTimeout(rest);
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

  // The second click of a double click lands on the record that came under the pointer, and changes nothing there.
  await click(one);
  await rests();
  const done = await box(record.getByRole('button', { name: 'Mark done', exact: true }));
  await page.keyboard.press('Escape');
  await title.waitFor({ state: 'detached' });
  const at = [done.x + 20, done.y + 20], under = await page.evaluate(([x, y]) => document.elementFromPoint(x, y).closest('.o-row').querySelector('a').innerText, at);
  const status = task(under).status;
  await page.mouse.click(...at);
  await page.waitForTimeout(400);
  await page.mouse.move(...at);
  await page.mouse.down({ clickCount: 2 });
  await page.mouse.up({ clickCount: 2 });
  await until(async () => (await page.title()).startsWith(under));
  await page.waitForTimeout(200);
  assert.equal(task(under).status, status);
  // A click of its own does what the button says.
  await page.mouse.click(...at);
  await until(() => task(under).status === 'Done');
  await page.getByRole('button', { name: 'Undo' }).click();
  await until(() => task(under).status === status);
  // So does a quick tap that counts as a second click only because another control beside it was tapped just before.
  await page.keyboard.press('Escape');
  await title.waitFor({ state: 'detached' });
  await page.getByRole('link', { name: under }).first().press('Enter');
  await until(async () => (await page.title()).startsWith(under));
  await rests();
  await page.mouse.move(...at);
  await page.mouse.down({ clickCount: 2 });
  await page.mouse.up({ clickCount: 2 });
  await until(() => task(under).status === 'Done');
  await page.getByRole('button', { name: 'Undo' }).click();
  await until(() => task(under).status === status);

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
  // A note for the person alone is still one after a look at the comment.
  await page.getByRole('button', { name: 'Add something new' }).click();
  await page.getByRole('combobox', { name: 'Add to' }).click();
  await page.getByRole('option', { name: 'My notes' }).click();
  await fresh.fill('Only for me');
  await page.getByRole('button', { name: 'Write a comment' }).click();
  await comment.waitFor();
  await page.getByRole('button', { name: 'Add something new' }).click();
  await fresh.press('Enter');
  await until(() => projects().notes.some(n => n.text === 'Only for me'));

  // The edge drags to a height that is kept, and all the way down closes the record.
  const before = await rests();
  await drag(90);
  const tallest = await rests();
  assert.ok(tallest < before - 100, tallest + ' is above ' + before);
  await page.reload();
  await title.waitFor();
  assert.equal(await rests(), tallest);
  // Held still at the lowest height, it stays there however fast it came.
  await drag(480, 500);
  assert.ok(await rests() > before);
  assert.equal(await title.count(), 1);
  // A flick closes it, also when a busy page gets the whole of it at once and has drawn none of it at the release.
  const hand = await page.context().newCDPSession(page), edge = await box(page.getByRole('slider', { name: 'Height of the record' })), now = Date.now();
  await Promise.all([['mousePressed', 0, 0, 1], ['mouseMoved', 120, 70, 1], ['mouseReleased', 120, 98, 0]].map(([type, down, at, buttons]) =>
    hand.send('Input.dispatchMouseEvent', { type, x: edge.x + edge.width / 2, y: edge.y + 9 + down, button: 'left', buttons, clickCount: 1, timestamp: (now + at) / 1000 })));
  await title.waitFor({ state: 'detached' });
  await click(one);
  await rests();
  await drag(880);
  await title.waitFor({ state: 'detached' });
  assert.equal(new URL(page.url()).pathname, '/backlog');

  // Picked rows wait while a record has the input, and picking one closes the record.
  const actions = page.getByRole('toolbar', { name: 'Change selected' });
  await page.getByRole('button', { name: 'Select ' + one, exact: true }).click();
  await actions.waitFor();
  await click(two);
  await comment.waitFor();
  assert.equal(await actions.count(), 0);
  // A record with words that are not saved yet stays, and the row is picked all the same.
  const pick = page.getByRole('button', { name: 'Select ' + two, exact: true }), part = record.getByRole('textbox', { name: 'New subtask' });
  await record.getByRole('button', { name: 'Add a subtask' }).click();
  await part.fill('Half a step');
  await pick.click();
  await until(async () => await pick.getAttribute('aria-pressed') === 'true');
  assert.equal(await part.inputValue({ timeout: 1000 }), 'Half a step');
  assert.equal(new URL(page.url()).pathname.includes(task(two).id), true);
  await part.fill('');
  await pick.click();
  await pick.click();
  await page.getByText('2 selected').waitFor();
  await title.waitFor({ state: 'detached' });
  await page.getByRole('button', { name: 'Clear selection' }).click();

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

  // A comment opens from History at its place in the record, and the window stays where it is.
  write({ action: 'comment', operation: crypto.randomUUID(), uuid: task(one).uuid, id: crypto.randomUUID(), text: 'Said once', client: 'Amp', executor: 'Amp · Claude Opus 5.5' });
  await page.getByRole('link', { name: 'History' }).click();
  await page.evaluate(() => {
    window.tops = new Set();
    const tick = () => { tops.add(document.querySelector('.o-main').getBoundingClientRect().y); requestAnimationFrame(tick); };
    tick();
  });
  await page.locator('.o-said a', { hasText: 'Said once' }).click();
  await title.waitFor();
  await rests();
  assert.deepEqual(await page.evaluate(() => [...tops]), [0]);
  // The panel stands out past the list, clear of the notes, and its text keeps the list's edge.
  const sheet = await box(record);
  assert.ok(sheet.x <= column.x - 40, 'the panel stands out');
  assert.ok(notes.x + notes.width + 8 <= sheet.x, 'the notes stay clear of the panel');
  assert.equal((await box(record.getByRole('heading').first())).x, column.x);

  // The scroll keys move the text of a record the pointer opened, and a double click on its cross only closes it.
  write({ action: 'edit', uuid: task(one).uuid, before: { description: '' }, changes: { description: 'A long story.\n\n'.repeat(60) } });
  await page.goto(new URL('/backlog', page.url()).href);
  await row(one).waitFor();
  await click(one);
  await page.locator('.o-panel article', { hasText: 'A long story.' }).waitFor();
  await rests();
  await page.keyboard.press('PageDown');
  await until(() => page.locator('.o-panel article').evaluate(e => e.scrollTop > 40), 'the text scrolls');
  const cross = await box(record.getByRole('button', { name: 'Close', exact: true })), over = [cross.x + cross.width / 2, cross.y + cross.height / 2];
  await page.evaluate(() => { window.struck = 0; document.querySelector('.o-page').addEventListener('mousedown', () => struck++); });
  await page.mouse.click(...over);
  await page.waitForTimeout(300);
  await page.mouse.down({ clickCount: 2 });
  await page.mouse.up({ clickCount: 2 });
  await title.waitFor({ state: 'detached' });
  assert.equal(await page.evaluate(() => struck), 0);
  await page.mouse.click(...over);
  assert.equal(await page.evaluate(() => struck), 1);
});
