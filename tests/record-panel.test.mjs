import assert from 'node:assert/strict';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { openToday } from './today.mjs';

// Playwright finds its browser under the real home, so it loads before HOME changes.
const chromium = process.env.PLAYWRIGHT_CORE && createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE).chromium;
const browser = { skip: !chromium && 'Set PLAYWRIGHT_CORE to run Chromium' };
const home = realpathSync(mkdtempSync(join(tmpdir(), 'oner-record-test-')));
Object.assign(process.env, { HOME: home, ONER_WORKSPACE: join(home, 'workspace') });
after(() => rmSync(home, { recursive: true, force: true }));

const focused = locator => locator.evaluate(e => document.activeElement === e);
const box = locator => locator.evaluate(e => { const { x, y, width, height } = e.getBoundingClientRect(); return { x, y, width, height }; });

test('a record takes the page and returns to the same place in the list', browser, async t => {
  const { page, open, add, garden, until, write, projects, nextWrite } = await openToday(t, chromium, 8820 + process.pid % 160);
  for (let i = 1; i <= 24; i++) add('Task ' + i);
  const task = title => projects().items.find(i => i.title === title);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.setViewportSize({ width: 1440, height: 900 });
  await open();
  await page.getByRole('link', { name: 'Backlog' }).click();
  await page.locator('.o-page .o-more').last().click();
  const list = page.locator('.o-page'), rows = list.locator('.o-row a');
  await rows.nth(23).waitFor();
  await page.evaluate(() => document.fonts.ready);
  const [one, two] = await rows.allInnerTexts();
  const row = name => rows.filter({ hasText: new RegExp('^' + name + '$') });
  const record = page.getByRole('region', { name: 'Record', exact: true }), title = record.getByRole('textbox', { name: 'Title' });
  const back = record.getByRole('button', { name: 'Back to Backlog' });
  const dock = await box(page.locator('.o-dock')), column = await box(page.locator('.o-col'));
  const top = await list.evaluate(e => e.scrollTop = 220);
  assert.equal(await list.evaluate(e => e.scrollTop), top);
  // Sample every frame, including the ones where the list is hidden.
  await page.evaluate(() => {
    window.seen = new Set();
    const tick = () => {
      seen.add([...document.querySelectorAll('.o-page .o-row, .o-tabs, .o-line, .o-left .o-proj')].map(e => { const { x, y, width } = e.getBoundingClientRect(); return [x, y, width].map(Math.round); }).join(' '));
      window.frame = requestAnimationFrame(tick);
    };
    tick();
  });
  await rows.nth(10).press('Enter');
  await title.waitFor();
  assert.equal(await list.isVisible(), false);
  assert.equal(await list.evaluate(e => e.inert), true);
  assert.equal(await focused(record.locator('article')), true);
  assert.deepEqual(await box(page.locator('.o-dock')), dock);
  assert.equal((await box(record.locator('h1'))).x, column.x);
  await page.keyboard.press('Escape');
  await title.waitFor({ state: 'detached' });
  assert.equal(await focused(rows.nth(10)), true);
  assert.equal(await list.evaluate(e => e.scrollTop), top);
  assert.equal(await page.evaluate(() => { cancelAnimationFrame(frame); return seen.size; }), 1);
  assert.equal(new URL(page.url()).pathname, '/backlog');

  // The second press of a double click must not hit the newly opened record.
  await list.evaluate(e => e.scrollTop = 0);
  const second = async () => {
    await page.mouse.down({ clickCount: 2 });
    await page.mouse.up({ clickCount: 2 });
  };
  await row(one).click();
  await title.waitFor();
  const done = record.getByRole('button', { name: 'Mark done', exact: true });
  const status = task(one).status;
  await done.hover();
  await second();
  assert.equal(await focused(record.locator('article')), true);
  assert.equal(task(one).status, status);
  // A click of its own, or a quick tap after a keyboard opening, still acts.
  await done.click();
  await until(() => task(one).status === 'Done');
  await page.getByRole('button', { name: 'Undo' }).click();
  await until(() => task(one).status === status);
  await back.click();
  await row(one).press('Enter');
  await done.hover();
  await second();
  await until(() => task(one).status === 'Done');
  await page.getByRole('button', { name: 'Undo' }).click();
  await until(() => task(one).status === status);

  // The one input comments on the record and adds something new; drafts stay with their records.
  await page.evaluate(() => { window.stayed = true; });
  const comment = page.getByRole('textbox', { name: 'Comment' }), fresh = page.getByRole('textbox', { name: 'New record' });
  await comment.fill('Half a thought');
  await back.click();
  await row(two).click();
  assert.equal(await comment.inputValue(), '');
  // The search gives the keyboard back to the text, so the next letter is a key and not a part of the title.
  const search = page.locator('.dialog');
  await page.keyboard.press('Control+k');
  await search.waitFor();
  await page.keyboard.press('Escape');
  await search.waitFor({ state: 'detached' });
  await page.keyboard.press('n');
  await fresh.waitFor();
  assert.equal(await comment.count(), 0);
  // The keys work by their place, so also while the keyboard types Russian.
  const press = (key, code) => record.evaluate((e, init) => { e.dispatchEvent(new KeyboardEvent('keydown', { ...init, bubbles: true })); }, { key, code });
  await press('с', 'KeyC');
  await comment.waitFor();
  await press('т', 'KeyN');
  await fresh.waitFor();
  await back.click();
  await row(one).click();
  assert.equal(await comment.inputValue(), 'Half a thought');
  assert.equal(await fresh.count(), 0);
  assert.equal(await page.evaluate(() => window.stayed), true);
  // A note for the person alone is still one after a look at the comment.
  await page.getByRole('button', { name: 'Add something new' }).click();
  await page.getByRole('button', { name: 'Add to', exact: true }).click();
  await page.getByRole('menuitemradio', { name: 'My notes' }).click();
  await fresh.fill('Only for me');
  await page.getByRole('button', { name: 'Write a comment' }).click();
  await comment.waitFor();
  await page.getByRole('button', { name: 'Add something new' }).click();
  await fresh.press('Enter');
  await until(() => projects().notes.some(n => n.text === 'Only for me'));
  await back.click();

  // Picked rows wait while a record has the input. Editing a subtask never picks another row.
  const actions = page.getByRole('toolbar', { name: 'Change selected' });
  await page.getByRole('button', { name: 'Select ' + one, exact: true }).click();
  await actions.waitFor();
  await row(two).click();
  await comment.waitFor();
  assert.equal(await actions.count(), 0);
  await record.getByRole('button', { name: 'Add a subtask' }).click();
  const part = record.getByRole('textbox', { name: 'New subtask' });
  await part.fill('Half a step');
  await part.press('Escape');
  assert.equal(await title.inputValue(), two);
  await back.click();
  await actions.waitFor();
  await page.getByRole('button', { name: 'Select ' + two, exact: true }).click();
  await page.getByText('2 selected').waitFor();
  await page.getByRole('button', { name: 'Clear selection' }).click();

  // Every item of the rail is the same square, and notes lie beside a wide page.
  await page.setViewportSize({ width: 1920, height: 900 });
  const squares = await page.locator('.o-left nav .o-proj, .o-left footer > *').evaluateAll(all => all.map(e => { const { x, y, width, height } = e.getBoundingClientRect(); return { x, y, width, height, radius: getComputedStyle(e).borderRadius }; }));
  assert.ok(squares.length >= 4);
  for (const [i, { y, ...square }] of squares.entries()) {
    const { y: first, ...shape } = squares[0];
    assert.deepEqual(square, { ...shape, height: shape.width });
    if (i) assert.ok(y - squares[i - 1].y > square.height, 'a gap above item ' + i);
  }
  const wide = await box(page.locator('.o-col'));
  await page.getByRole('button', { name: 'Notes', exact: true }).click();
  const notes = await box(page.getByRole('complementary', { name: 'Notes' }));
  await page.waitForTimeout(300);
  assert.deepEqual(await box(page.locator('.o-col')), wide);
  assert.ok(notes.x + notes.width < wide.x);

  // History goes to the discussion, not the top of the record or the window.
  write({ action: 'edit', uuid: task(one).uuid, before: { description: '' }, changes: { description: 'A long story.\n\n'.repeat(60) } });
  write({ action: 'comment', operation: crypto.randomUUID(), uuid: task(one).uuid, id: crypto.randomUUID(), text: 'Said once', client: 'Amp', executor: 'Amp · Claude Opus 5.5' });
  await page.getByRole('link', { name: 'History' }).click();
  const said = page.locator('.o-said a', { hasText: 'Said once' });
  assert.ok((await box(said)).x > wide.x, 'it stands in the column');
  await said.press('Enter');
  await record.locator('.comment', { hasText: 'Said once' }).waitFor();
  await until(async () => {
    const discussion = await box(record.locator('#discussion'));
    return discussion.y >= 72 && discussion.y + discussion.height <= dock.y;
  }, 'the discussion is in sight');
  assert.equal((await box(page.locator('.o-main'))).y, 0);
  assert.equal((await box(record.getByRole('heading', { level: 1 }))).x, wide.x);
  assert.equal(await focused(record.getByRole('tabpanel', { name: /Discussion/ })), true);
  await page.keyboard.press('Escape');
  assert.equal(await focused(said), true);

  // The scroll keys move the text of a record the pointer opened. Back ignores the second click, too.
  await page.getByRole('link', { name: 'Backlog' }).click();
  await row(one).click();
  await record.locator('article', { hasText: 'A long story.' }).waitFor();
  await page.keyboard.press('PageDown');
  await until(() => record.evaluate(e => e.scrollTop > 40), 'the text scrolls');
  assert.equal(await record.evaluate(e => getComputedStyle(e).outlineStyle), 'none');
  await page.evaluate(() => { window.struck = 0; document.querySelector('.o-main').addEventListener('mousedown', () => { if (!document.querySelector('.o-record')) struck++; }); });
  await back.click();
  await title.waitFor({ state: 'detached' });
  await second();
  assert.equal(await page.evaluate(() => struck), 0);
  await page.mouse.down();
  await page.mouse.up();
  assert.equal(await page.evaluate(() => struck), 1);

  // In a long text Save stands in sight of any place, so Tab to it moves nothing, and a message leaves it free.
  const theirs = 'See https://example.com/' + 'words-of-another-person-'.repeat(50), save = record.getByRole('button', { name: 'Save changes' });
  await row(one).click();
  await record.locator('.ProseMirror').click({ position: { x: 4, y: 8 } });
  await page.keyboard.type('Mine. ');
  const place = await record.evaluate(e => e.scrollTop);
  await page.keyboard.press('Tab');
  assert.deepEqual([await focused(save), await record.evaluate(e => e.scrollTop)], [true, place]);
  await done.click();
  await page.getByRole('button', { name: 'Undo' }).waitFor();
  assert.ok(await save.evaluate(e => { const { x, y, width, height } = e.getBoundingClientRect(); return [.1, .5, .9].every(k => e.contains(document.elementFromPoint(x + width * k, y + height / 2))); }), 'the message leaves Save free');
  await until(() => task(one).status === 'Done');
  // So does the reason of a refusal, short enough to say what the next press does. The second press of a double click is not that one, nor is a key held down.
  write({ action: 'edit', uuid: task(one).uuid, before: { description: task(one).description }, changes: { description: theirs } });
  const why = record.getByRole('alert'), retry = record.getByRole('button', { name: 'Retry' });
  let refused = 0;
  const refuse = async send => {
    await nextWrite(route => { refused++; return route.fulfill({ status: 409, json: { reason: 'conflict', conflicts: { description: theirs }, error: `Someone changed description to “${theirs}” meanwhile. Save again to replace it with yours.` } }); });
    const before = refused;
    await send();
    await until(() => refused > before, 'the save is refused');
    await why.waitFor();
  };
  await refuse(() => save.click());
  await second();
  assert.equal(await why.count(), 1);
  await page.keyboard.down('Control');
  await refuse(() => page.keyboard.down('Enter'));
  await page.keyboard.down('Enter');
  assert.equal(await why.count(), 1);
  for (const key of ['Enter', 'Control']) await page.keyboard.up(key);
  assert.match(await why.innerText(), /^Someone changed description to “See https:\/\/example\.com\/words-of-another-person-[^”]{20,}…” meanwhile\. Save again to replace it with yours\.$/);
  const reason = await box(why);
  assert.ok(reason.y >= 72 && reason.y + reason.height <= dock.y, 'the reason is in sight');
  await retry.click();
  await until(() => task(one).description.includes('Mine. '), 'the words are saved');
  await record.getByRole('button', { name: 'Reopen' }).click();
  await until(() => task(one).status !== 'Done');
  await back.click();

  // A record opened from a plan in the sidebar gives the keyboard back to that plan, also when a change there moved it up.
  for (const [name, plan] of [[two, 'Spring'], [one, 'Summer']]) write({ action: 'edit', uuid: task(name).uuid, before: { plan: null }, changes: { plan } });
  await open('/project/' + garden + '/backlog');
  const plans = page.getByRole('complementary', { name: 'Details' }).getByRole('button', { name: /^(Spring|Summer)/ }), order = async () => (await plans.allTextContents()).map(text => text.slice(0, 6));
  await plans.first().waitFor();
  assert.deepEqual(await order(), ['Summer', 'Spring']);
  await page.setViewportSize({ width: 1920, height: 340 });
  await plans.last().press('Enter');
  await page.locator('.o-flyout').getByRole('link', { name: two }).press('Enter');
  await title.waitFor();
  await page.keyboard.press('p');
  await page.getByRole('menuitemradio', { name: 'High' }).press('Enter');
  await until(() => task(two).priority?.name === 'High', 'the priority is saved');
  await page.keyboard.press('Escape');
  await title.waitFor({ state: 'detached' });
  assert.deepEqual(await order(), ['Spring', 'Summer']);
  assert.equal(await focused(plans.first()), true);
  await until(() => plans.first().evaluate(e => { const { top, bottom } = e.getBoundingClientRect(); return top >= 72 && bottom <= innerHeight; }), 'the plan is in sight');
  // A sidebar that lies over the page leaves the keyboard to the record it opened, and one press of Escape goes back.
  await page.setViewportSize({ width: 900, height: 900 });
  await page.getByRole('button', { name: 'Show details' }).press('Enter');
  await plans.first().press('Enter');
  await page.locator('.o-flyout').getByRole('link', { name: two }).press('Enter');
  await title.waitFor();
  await until(() => focused(record.locator('article')), 'the keyboard is on the text');
  await page.keyboard.press('Escape');
  await title.waitFor({ state: 'detached' });
  // Its button only gets the keyboard back, so nothing explains it over the tabs. With Tab the person asks.
  const button = page.getByRole('button', { name: 'Show details' }), tip = page.getByRole('tooltip');
  await until(() => focused(button), 'the keyboard is on the button');
  await page.waitForTimeout(200);
  assert.equal(await tip.count(), 0);
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Tab');
  await tip.getByText('Show details').waitFor();
});

test('a team record keeps keyboard focus through loading and hides the names of agent records', browser, async t => {
  const { page, open } = await openToday(t, chromium, 8820 + process.pid % 160);
  const scope = 'a'.repeat(64), project = `team:${scope}:p-0123456789`;
  const task = { id: 'T-1', uuid: crypto.randomUUID(), scope, shared: true, project, title: 'Plant roses', description: '', status: 'To do', kind: 'task', bucket: 'work', comments: [], createdAt: '2026-12-01T10:00:00.000Z' };
  const agent = { ...task, id: 'T-2', uuid: crypto.randomUUID(), title: 'Private agent work', agentActivity: true };
  const data = { me: 'Rae', cloud: 'signed_in', items: [task, agent], people: ['Rae'], projectAliases: {}, projects: [{ id: project, name: 'Garden', scope, shared: true }],
    workspaces: { [scope]: { name: 'Team', version: 'v1', people: ['Rae'], writer: 'Rae', avatars: {}, readOnly: true } } };
  const { promise, resolve } = Promise.withResolvers();
  await page.route('**/api/projects*', async route => {
    const ref = new URL(route.request().url()).searchParams.get('record');
    if (!ref) return route.fulfill({ json: data });
    await promise;
    const item = data.items.find(i => i.uuid === ref || i.id === ref);
    await route.fulfill({ json: { item: { ...item, description: 'Notes from the garden', related: ['T-2', 'T-3'] } } });
  });
  await open('/backlog');
  await page.locator('.o-page .o-row a', { hasText: task.title }).press('Enter');
  const article = page.locator('.o-record article');
  await article.locator('.skeleton').waitFor();
  assert.equal(await focused(article), true);
  // What the sidebar already says stays where it is when the text brings the links.
  const details = page.getByRole('complementary', { name: 'Details' });
  const lines = () => details.locator('section').locator('a, button, p, .o-line-fact').evaluateAll(all => all.map(e => [e.textContent, e.getBoundingClientRect().top]));
  const early = await lines();
  assert.ok(early.length);
  resolve();
  await article.getByText('Notes from the garden').waitFor();
  assert.equal(await focused(article), true);
  const late = await lines();
  assert.ok(late.length > early.length);
  assert.deepEqual(late.filter(([text]) => early.some(([was]) => was === text)), early);
  assert.notEqual(await page.locator('.o-record').evaluate(e => getComputedStyle(e).outlineStyle), 'none');
  assert.equal(await article.getByRole('textbox', { name: 'Title' }).count(), 0);
  assert.equal(await page.getByRole('textbox', { name: 'Comment' }).count(), 0);
  await details.getByText('Read only').waitFor();
  await details.getByText('T-3', { exact: true }).waitFor();
  assert.equal(await details.getByText(agent.title).count(), 0);
  const hidden = details.getByRole('link', { name: 'Agent record' });
  assert.equal(await hidden.getAttribute('href'), '/task/T-2');
  await hidden.click();
  await page.getByRole('heading', { name: 'Agent record' }).waitFor();
  assert.equal(await details.count(), 0);
  await page.getByRole('link', { name: 'Show this record' }).click();
  await page.getByRole('heading', { name: agent.title }).waitFor();
});
