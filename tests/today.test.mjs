import assert from 'node:assert/strict';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { openToday } from './today.mjs';

// Playwright finds its browser under the real home, so it loads before HOME changes.
const chromium = process.env.PLAYWRIGHT_CORE && createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE).chromium;
const home = realpathSync(mkdtempSync(join(tmpdir(), 'oner-today-test-')));
Object.assign(process.env, { HOME: home, ONER_WORKSPACE: join(home, 'workspace') });
after(() => rmSync(home, { recursive: true, force: true }));

test('questions, Next and notes work on one page and stay after a reload', {
  skip: !process.env.PLAYWRIGHT_CORE && 'Set PLAYWRIGHT_CORE to run Chromium',
}, async t => {
  const { page, open, projects, write, add, garden, item, until, nextWrite, lost, held, slow } = await openToday(t, chromium, 9000 + process.pid % 400);
  const [roses, paths, fence] = ['Water the roses', 'Clear the paths', 'Paint the fence'].map(add);
  const question = crypto.randomUUID();
  write({ action: 'comment', operation: crypto.randomUUID(), uuid: roses, id: question, text: 'Morning or evening?', client: 'Amp', executor: 'Amp · Claude Opus 5.5', question: { choices: [{ label: 'Morning', status: 'In progress' }, { label: 'Drop it', status: 'Canceled' }] } });
  await open();
  const section = name => page.locator('.o-section').filter({ has: page.getByRole('heading', { name }) });
  const titles = name => section(name).locator('.o-row > a > span').allInnerTexts();

  // The person's own words stay in place when they could not be sent.
  await section('Waiting on you').getByRole('button', { name: 'Write…' }).click();
  const own = page.getByRole('textbox', { name: 'Your answer' });
  await own.fill('At noon');
  await page.getByRole('button', { name: 'Fold Water the roses' }).click();
  assert.ok(await page.evaluate(() => !dispatchEvent(new Event('beforeunload', { cancelable: true }))));
  await page.getByRole('button', { name: 'Unfold Water the roses' }).click();
  assert.equal(await own.inputValue(), 'At noon');
  await lost();
  await own.press('Enter');
  await page.locator('.o-toast[role=alert]').waitFor();
  assert.equal(await own.inputValue(), 'At noon');
  await own.press('Escape');

  // A ready answer is stored as a comment on the question, and its status moves the task on.
  await section('Waiting on you').getByRole('button', { name: 'Morning' }).click();
  await section('In progress').getByText('Water the roses').waitFor();
  await until(() => item(roses).status === 'In progress' && !item(roses).question);
  assert.deepEqual((({ body, answerTo }) => ({ body, answerTo }))(item(roses).comments.at(-1)), { body: 'Morning', answerTo: question });

  // Next takes tasks from the backlog, gives one back on Undo and keeps the order it was given.
  await page.getByRole('link', { name: 'Backlog' }).click();
  for (const title of ['Clear the paths', 'Paint the fence']) {
    await page.locator('.o-row', { hasText: title }).hover();
    await page.getByRole('button', { name: 'Do next: ' + title }).click();
    await page.locator('.o-toast', { hasText: 'Added to Next' }).waitFor();
    await page.locator('.o-page .o-row', { hasText: title }).waitFor({ state: 'detached' });
  }
  await page.getByRole('button', { name: 'Undo' }).click();
  await page.locator('.o-page .o-row', { hasText: 'Paint the fence' }).waitFor();
  await until(() => projects().next.length === 1);
  await page.locator('.o-row', { hasText: 'Paint the fence' }).hover();
  await page.getByRole('button', { name: 'Do next: Paint the fence' }).click();
  await page.getByRole('link', { name: 'Today' }).click();
  await section('Next').getByText('Paint the fence').waitFor();
  await section('Next').locator('.o-row').last().hover();
  await page.getByRole('button', { name: 'More for Paint the fence' }).click();
  await page.getByRole('menuitem', { name: 'Move up' }).click();
  await until(() => projects().next[0].uuid === fence);
  await page.reload();
  await section('Next').waitFor();
  assert.deepEqual(await titles('Next'), ['Paint the fence', 'Clear the paths']);
  // A right click sends a task back to the backlog, and Undo returns its status and its place.
  await section('Next').locator('.o-row').first().click({ button: 'right' });
  await page.getByRole('menuitem', { name: /^Status/ }).click();
  await page.getByRole('menuitemradio', { name: 'Backlog' }).click();
  await until(() => projects().next.length === 1 && item(fence).status === 'Backlog');
  await page.getByRole('button', { name: 'Undo' }).click();
  await until(() => projects().next[0].uuid === fence && item(fence).status === 'To do');
  assert.deepEqual(await titles('Next'), ['Paint the fence', 'Clear the paths']);
  // A refused status leaves the task where it was.
  const refuse = route => route.request().postDataJSON()?.action === 'edit' ? route.abort() : route.fallback();
  await page.route('**/api/projects', refuse);
  await section('Next').locator('.o-row').first().click({ button: 'right' });
  await page.getByRole('menuitem', { name: /^Status/ }).click();
  await page.getByRole('menuitemradio', { name: 'Backlog' }).click();
  await page.locator('.o-toast[role=alert]').waitFor();
  assert.deepEqual(projects().next.map(n => n.uuid), [fence, paths]);
  await page.unroute('**/api/projects', refuse);
  // A task that waits keeps its place while Next hides it, and gives it up and takes it back the same way.
  write({ action: 'edit', uuid: fence, before: { status: 'To do' }, changes: { status: 'In review' } });
  await page.reload();
  await section('Waiting on you').locator('.o-row', { hasText: 'Paint the fence' }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: /^Status/ }).click();
  await page.getByRole('menuitemradio', { name: 'Backlog' }).click();
  await until(() => projects().next.length === 1);
  await page.getByRole('button', { name: 'Undo' }).click();
  await until(() => projects().next.length === 2 && item(fence).status === 'In review');
  assert.deepEqual(projects().next.map(n => n.uuid), [fence, paths]);
  write({ action: 'edit', uuid: fence, before: { status: 'In review' }, changes: { status: 'To do' } });

  // Each pasted line is a note; a note that names a project becomes a task there; only the cross closes the card.
  await page.getByRole('button', { name: 'Notes', exact: true }).click();
  const notes = page.getByRole('complementary', { name: 'Notes' });
  await notes.getByRole('textbox', { name: 'New note' }).fill('Call the shop\nGarden: Order seeds');
  await page.keyboard.press('Enter');
  await until(() => projects().notes.length === 2);
  assert.deepEqual(projects().notes.map(n => n.text), ['Call the shop', 'Garden: Order seeds']);
  // Words that could not be saved stay where they were typed.
  const fresh = notes.getByRole('textbox', { name: 'New note' }), first = notes.getByRole('textbox', { name: 'Note', exact: true }).first();
  await lost();
  await fresh.fill('Buy twine');
  await fresh.press('Enter');
  await page.locator('.o-toast[role=alert]').waitFor();
  await until(async () => await fresh.inputValue() === 'Buy twine', 'the new note is still there');
  // So do words that were not sent yet, when the card closes or the page reloads.
  await notes.getByRole('button', { name: 'Close notes' }).click();
  await page.getByRole('button', { name: 'Notes', exact: true }).click();
  assert.equal(await fresh.inputValue(), 'Buy twine');
  await page.reload();
  assert.equal(await fresh.inputValue(), 'Buy twine');
  // Saved, but the page never heard so: sending it again adds no second note.
  await nextWrite(async route => { await route.fetch(); await route.abort(); });
  await fresh.press('Enter');
  await until(async () => projects().notes.length === 3 && await fresh.inputValue() === 'Buy twine', 'the note is offered again');
  await fresh.press('Enter');
  await until(async () => await fresh.inputValue() === '');
  await notes.getByRole('listitem').filter({ hasText: 'Buy twine' }).hover();
  await notes.getByRole('button', { name: 'Delete: Buy twine' }).click();
  await until(() => projects().notes.length === 2);
  await lost();
  await first.fill('Call the shop at noon');
  await first.press('Enter');
  await notes.getByRole('button', { name: 'Save: Call the shop at noon' }).waitFor();
  assert.equal(await first.inputValue(), 'Call the shop at noon');
  await notes.getByRole('button', { name: 'Close notes' }).click();
  await page.getByRole('button', { name: 'Notes', exact: true }).click();
  assert.equal(await first.inputValue(), 'Call the shop at noon');
  await page.reload();
  assert.equal(await first.inputValue(), 'Call the shop at noon');
  await first.press('Enter');
  await until(() => projects().notes[0].text === 'Call the shop at noon');
  // Marking a note done also saves words that were refused before.
  await lost();
  await first.fill('Call the shop at one');
  await first.press('Enter');
  await notes.getByRole('button', { name: 'Save: Call the shop at one' }).waitFor();
  await notes.getByRole('checkbox', { name: 'Done: Call the shop at noon' }).click();
  await until(() => projects().notes[0].done);
  assert.equal(projects().notes[0].text, 'Call the shop at one');
  await notes.getByRole('button', { name: '1 done' }).click();
  await notes.getByRole('checkbox', { name: 'Done: Call the shop at one' }).click();
  await until(() => !projects().notes[0].done);
  await first.fill('Call the shop at noon');
  await first.press('Enter');
  await until(() => projects().notes[0].text === 'Call the shop at noon');
  await notes.getByRole('listitem').filter({ hasText: 'Order seeds' }).hover();
  await notes.getByRole('button', { name: 'Make a task: Garden: Order seeds' }).click();
  await until(() => projects().notes.length === 1 && projects().items.some(i => i.title === 'Order seeds' && i.project === garden));
  // Undo puts a deleted note back where it was.
  await fresh.fill('Newest');
  await fresh.press('Enter');
  await until(() => projects().notes.length === 2);
  const kept = projects().notes;
  await notes.getByRole('listitem').last().hover();
  await notes.getByRole('button', { name: 'Delete: Call the shop at noon' }).click();
  await until(() => projects().notes.length === 1);
  await page.getByRole('button', { name: 'Undo' }).click();
  await until(() => projects().notes.length === 2);
  assert.deepEqual(projects().notes, kept);
  // An Undo that is quicker than the deletion it undoes still brings the note back.
  await slow(route => route.continue());
  await notes.getByRole('listitem').last().hover();
  await notes.getByRole('button', { name: 'Delete: Call the shop at noon' }).click();
  await until(() => held.release, 'the deletion is on its way');
  await page.getByRole('button', { name: 'Undo' }).click();
  await page.waitForTimeout(200);
  held.release();
  await page.waitForTimeout(400);
  assert.deepEqual(projects().notes, kept);
  // When the Undo itself is refused, the words go back to the field and are saved from there.
  await notes.getByRole('listitem').first().hover();
  await notes.getByRole('button', { name: 'Delete: Newest' }).click();
  await until(() => projects().notes.length === 1);
  await lost();
  await page.getByRole('button', { name: 'Undo' }).click();
  await until(async () => await fresh.inputValue() === 'Newest', 'the deleted words are offered again');
  await fresh.press('Enter');
  await until(() => projects().notes.length === 2);
  // A refusal that comes after the card was closed and opened again still returns the words.
  await slow(route => route.abort());
  await fresh.fill('Sharpen the shears');
  await fresh.press('Enter');
  await until(() => held.release, 'the note is on its way');
  await notes.getByRole('button', { name: 'Close notes' }).click();
  await page.getByRole('button', { name: 'Notes', exact: true }).click();
  held.release();
  await until(async () => await fresh.inputValue() === 'Sharpen the shears', 'the note is offered in the new card');
  // Another tab offers them too, as this one would after it was closed.
  await page.evaluate(() => sessionStorage.clear());
  await page.reload();
  assert.equal(await fresh.inputValue(), '');
  // A note refused meanwhile joins the recovered words instead of taking their place.
  await slow(route => route.abort());
  await fresh.fill('Coil the hose');
  await fresh.press('Enter');
  await until(() => held.release, 'the note is on its way');
  await notes.getByText('Recover a draft').click();
  await notes.locator('.recovery button').click();
  assert.equal(await fresh.inputValue(), 'Sharpen the shears');
  held.release();
  await until(async () => await fresh.inputValue() === 'Coil the hose\nSharpen the shears', 'both notes are offered');
  await fresh.fill('Sharpen the shears');
  await fresh.press('Enter');
  await until(() => projects().notes.length === 3);
  await until(async () => await notes.getByText('Recover a draft').count() === 0, 'a draft that was taken is not offered again');
  // The first click after typing in a note reaches what it points at.
  await fresh.fill('Oil the hinges');
  await fresh.press('Enter');
  await until(() => projects().notes.length === 4);
  await first.fill('Oil the hinges twice');
  const cross = notes.getByRole('button', { name: 'Delete: Sharpen the shears' });
  await notes.getByRole('listitem').filter({ hasText: 'Sharpen the shears' }).hover();
  const spot = await cross.boundingBox();
  await page.mouse.click(spot.x + spot.width / 2, spot.y + spot.height / 2);
  await until(() => projects().notes.length === 3 && projects().notes[0].text === 'Oil the hinges twice', 'the click after typing deletes the note');
  // Words that were refused come back to the field when the note is deleted elsewhere.
  await lost();
  await first.fill('Oil the hinges in May');
  await first.press('Enter');
  await notes.getByRole('button', { name: 'Save: Oil the hinges in May' }).waitFor();
  write({ action: 'note', id: projects().notes[0].id, remove: true });
  await page.evaluate(() => dispatchEvent(new Event('focus')));
  await until(async () => await fresh.inputValue() === 'Oil the hinges in May', 'the refused words are offered again');
  await fresh.fill('');
  // So do words added to a new note while it was being saved, when that save is refused.
  await slow(route => route.abort());
  await fresh.fill('Prune the pear');
  await fresh.press('Enter');
  await until(() => held.release, 'the note is on its way');
  await first.fill('Prune the pear in March');
  await first.press('Enter');
  held.release();
  await until(async () => (await fresh.inputValue()).split('\n').includes('Prune the pear in March'), 'the added words are offered again');
  await fresh.fill('');
  // A late reply to one save leaves the words typed since.
  const last = notes.getByRole('textbox', { name: 'Note', exact: true }).last();
  await slow(route => route.continue());
  await last.fill('Call on Saturday');
  await last.press('Enter');
  await until(() => held.release, 'the edit is on its way');
  await notes.getByRole('button', { name: 'Close notes' }).click();
  await page.getByRole('button', { name: 'Notes', exact: true }).click();
  await last.fill('Call on Sunday');
  held.release();
  await until(() => projects().notes[1].text === 'Call on Saturday');
  await page.waitForTimeout(200);
  await page.reload();
  assert.equal(await last.inputValue(), 'Call on Sunday');
  await last.fill('Call the shop at noon');
  await last.press('Enter');
  await until(() => projects().notes[1].text === 'Call the shop at noon');
  await notes.getByRole('listitem').first().hover();
  await notes.getByRole('button', { name: 'Delete: Newest' }).click();
  await until(() => projects().notes.length === 1);
  // Only a whole word names a project, so a private note does not land in one by accident.
  await fresh.fill('Look up gardening tips');
  await fresh.press('Enter');
  await notes.getByRole('listitem').filter({ hasText: 'gardening' }).hover();
  await notes.getByRole('button', { name: 'Make a task: Look up gardening tips' }).click();
  await until(() => projects().items.some(i => i.title === 'Look up gardening tips'));
  assert.equal(projects().items.find(i => i.title === 'Look up gardening tips').project, 'personal');
  await until(() => projects().notes.length === 1);
  // Undo after adding takes the document out of the lists and gives its words back, also on a page that adds tasks.
  const added = page.getByRole('textbox', { name: 'New record' });
  await page.getByRole('link', { name: 'Documents' }).click();
  await added.fill('Garden: Sweep the yard\nBefore Friday');
  await added.press('Enter');
  await until(() => projects().items.some(i => i.title === 'Sweep the yard'));
  await page.getByRole('link', { name: 'Today' }).click();
  // The input was away meanwhile: picking a row puts the actions for picked rows in its place.
  await page.getByRole('button', { name: 'Select Paint the fence' }).click();
  await page.getByRole('button', { name: 'Clear selection' }).click();
  await page.getByRole('button', { name: 'Undo' }).click();
  await until(async () => await added.inputValue() === 'Garden: Sweep the yard\nBefore Friday', 'the words are back');
  await page.getByRole('button', { name: 'Kind: Document' }).waitFor();
  const { status, bucket } = projects().items.find(i => i.title === 'Sweep the yard');
  assert.deepEqual([status, bucket], ['Canceled', 'archive']);
  // Words typed since stay, also while the actions for picked rows stand in the input's place.
  await added.press('Enter');
  await until(() => projects().items.filter(i => i.title === 'Sweep the yard').length === 2);
  await added.fill('Typed since');
  await page.getByRole('button', { name: 'Select Paint the fence' }).click();
  await page.getByRole('button', { name: 'Undo' }).click();
  await until(() => projects().items.filter(i => i.title === 'Sweep the yard').every(i => i.status === 'Canceled'));
  await page.getByRole('button', { name: 'Clear selection' }).click();
  assert.equal(await added.inputValue(), 'Typed since');
  await added.fill('');
  await notes.getByRole('checkbox', { name: 'Done: Call the shop at noon' }).click();
  await until(() => projects().notes[0].done);
  await page.keyboard.press('Escape');
  await page.reload();
  await notes.getByRole('button', { name: '1 done' }).waitFor();
  // Two notes with the same words stay two when they are sent again.
  await lost();
  await fresh.fill('Twin\nTwin');
  await fresh.press('Enter');
  await page.locator('.o-toast[role=alert]').waitFor();
  await until(async () => await fresh.inputValue() === 'Twin\nTwin', 'both lines are offered again');
  await fresh.press('Enter');
  await until(async () => await fresh.inputValue() === '' && projects().notes.length > 1);
  await until(() => projects().notes.filter(n => n.text === 'Twin').length === 2, 'both lines are saved');
  await notes.getByRole('button', { name: 'Close notes' }).click();
  await page.reload();
  await section('Next').waitFor();
  assert.equal(await notes.count(), 0);

  // The edge drags the rail of logos out to a list of names and back, and it stays where it was left.
  const side = page.getByRole('complementary', { name: 'Projects' });
  for (const [to, width] of [[300, 300], [40, 64]]) {
    const edge = await page.getByRole('separator', { name: 'Sidebar width' }).boundingBox();
    await page.mouse.move(edge.x + edge.width / 2, 400);
    await page.mouse.down();
    await page.mouse.move(to, 400, { steps: 8 });
    await page.mouse.up();
    await until(async () => Math.abs((await side.boundingBox()).width - width) < 8, width + ' px');
    await page.reload();
    await until(async () => Math.abs((await side.boundingBox()).width - width) < 8, width + ' px after a reload');
  }
});

test('a replacement question offers the old answer to copy, never to send', {
  skip: !chromium && 'Set PLAYWRIGHT_CORE to run Chromium',
}, async t => {
  const { page, open, garden, write, add, item, until } = await openToday(t, chromium, 17672);
  await page.addInitScript(() => { navigator.clipboard.writeText = async text => { window.copied = text; }; });
  const guarded = () => page.evaluate(() => !dispatchEvent(new Event('beforeunload', { cancelable: true })));
  for (const record of [false, true]) {
    const uuid = add('Paint the garden gate');
    const ask = text => {
      const id = crypto.randomUUID();
      write({ action: 'comment', operation: crypto.randomUUID(), uuid, id, text, client: 'Amp', executor: 'Amp', question: { choices: [{ label: 'Green' }, { label: 'Yellow' }] } });
      return id;
    };
    ask('What color for the gate?');
    await open(record ? '/projects?item=' + uuid : '/projects?project=' + garden + '&tab=today');
    const view = page.locator(record ? '.o-task' : '.o-page');
    const button = name => view.getByRole('button', { name, exact: true });
    const field = view.getByRole('textbox', { name: 'Your answer' });
    await button('Write…').click();
    await field.fill('The same blue as the shutters');
    const next = ask('What color for the fence?');
    await page.evaluate(() => dispatchEvent(new Event('focus')));
    await view.locator('.o-bubble', { hasText: 'What color for the fence?' }).waitFor();
    await page.keyboard.press('Enter');
    assert.ok(await guarded());
    await button('Copy previous answer').click();
    assert.equal(await page.evaluate(() => window.copied), 'The same blue as the shutters');
    assert.equal(item(uuid).comments.some(c => c.answerTo), false);
    await button('Write…').click();
    assert.equal(await field.inputValue(), '');
    await field.fill('White');
    await button('Discard previous answer').click();
    assert.equal(await button('Copy previous answer').count(), 0);
    assert.ok(await guarded());
    await field.press('Enter');
    await until(() => item(uuid).comments.some(c => c.answerTo === next));
    assert.deepEqual(item(uuid).comments.filter(c => c.answerTo).map(c => c.body), ['White']);
    await until(async () => !await guarded(), 'answer saved');
  }
});
