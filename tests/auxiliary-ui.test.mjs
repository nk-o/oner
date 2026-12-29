import assert from 'node:assert/strict';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { openToday } from './today.mjs';

const chromium = process.env.PLAYWRIGHT_CORE && createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE).chromium;
const browser = { skip: !chromium && 'Set PLAYWRIGHT_CORE to run Chromium' };
const home = realpathSync(mkdtempSync(join(tmpdir(), 'oner-auxiliary-')));
Object.assign(process.env, { HOME: home, ONER_WORKSPACE: join(home, 'workspace') });
after(() => rmSync(home, { recursive: true, force: true }));

test('clicking back into a new group name edits it instead of replacing the draft', browser, async t => {
  const { page, open } = await openToday(t, chromium, 17508);
  await page.addInitScript(() => localStorage.setItem('oner:side', '260'));
  await open();
  await page.getByRole('button', { name: 'New project' }).click();
  await page.getByText('New group of projects').click();
  const name = page.locator('#o-group-name');
  await name.waitFor();
  await page.keyboard.type('Herbs');
  await page.keyboard.press('Tab');
  await name.click();
  await page.keyboard.type(' and spices');
  assert.equal(await name.inputValue(), 'Herbs and spices');
});

test('a project form cannot take words that it will discard when the save finishes', browser, async t => {
  const { page, open, garden, projects, until, slow, held } = await openToday(t, chromium, 17501);
  await open('/project/' + garden);
  const card = page.locator('.o-flyout');
  for (const [button, selector, text] of [
    ['Rules for agents', 'textarea', 'Check the forecast'],
    ['Add a repository', 'input[aria-label="Repository"]', 'github.com/garden/planting'],
  ]) {
    await page.getByRole('button', { name: button }).click();
    if (button === 'Rules for agents') await card.getByText('Add a rule').click();
    const field = card.locator(selector);
    await field.fill(text);
    await slow(route => route.continue());
    await card.getByRole('button', { name: 'Save' }).click();
    await until(() => held.release);
    await field.press('x');
    const value = await field.inputValue();
    held.release();
    await field.waitFor({ state: 'hidden' });
    assert.equal(value, text);
    if (await card.isVisible()) await page.keyboard.press('Escape');
  }
  const saved = projects().projects.find(p => p.id === garden);
  assert.equal(Object.values(saved.rules)[0].text, 'Check the forecast');
  assert.equal(saved.links[0].title, 'github.com/garden/planting');
});

test('a rejected link keeps the explanation typed during the request and lets the author retry it', browser, async t => {
  const { page, open, write, projects, garden, slow, held, until } = await openToday(t, chromium, 17502);
  const { id } = write({ action: 'project', operation: crypto.randomUUID(), name: 'Seeds' });
  await open('/project/' + garden);
  await page.getByRole('button', { name: 'Linked projects' }).click();
  await page.getByText('Add a project it uses').click();
  await page.locator('.o-find input').fill('Seeds');
  await slow(route => route.abort());
  await page.keyboard.press('Enter');
  await until(() => held.release);
  const note = page.locator('.o-write-link input');
  await note.fill('Order seeds');
  held.release();
  await page.locator('.o-toast, .o-write-link [role=alert]').first().waitFor();
  assert.equal(await note.isVisible(), true);
  assert.equal(await note.inputValue(), 'Order seeds');
  await note.press('Enter');
  await until(() => projects().projects.find(p => p.id === garden).usesFor?.[id] === 'Order seeds');
});

test('the read-only project list cannot be rearranged by keyboard or drag', browser, async t => {
  const { page, open } = await openToday(t, chromium, 17503);
  const scope = 'b'.repeat(64);
  const projects = ['First', 'Second'].map((name, i) => ({ id: `team:${scope}:p-123456789${i}`, name, scope, shared: true }));
  const workspaces = { [scope]: { name: 'Archive', version: 'v1', readOnly: true, people: [], avatars: {} } };
  const order = Object.fromEntries(projects.map((p, i) => [p.id, i]));
  await page.route('**/api/projects*', route => route.fulfill({ json: { me: 'Rae', people: [], items: [], projects, workspaces, order, projectAliases: {} } }));
  await open();
  const first = page.locator(`nav [data-project="${projects[0].id}"]`);
  await first.press('Alt+ArrowDown');
  assert.ok(await page.locator('nav [data-project]').first().evaluate((el, id) => el.dataset.project === id, projects[0].id));
  assert.equal(await first.evaluate(a => a.draggable), false);
});

test('Settings protects unsaved names on Escape, backdrop and unload, but Close discards them in place', browser, async t => {
  const { page, open, projects } = await openToday(t, chromium, 17509);
  await open('/settings');
  const name = page.getByLabel('Your name'), person = page.getByLabel('Add a person');
  const initial = await name.inputValue();
  const guarded = () => page.evaluate(() => !dispatchEvent(new Event('beforeunload', { cancelable: true })));
  assert.equal(await guarded(), false);
  await name.fill('Riley');
  await page.keyboard.press('Escape');
  assert.equal(await name.isVisible(), true);
  assert.equal(await name.inputValue(), 'Riley');
  assert.equal(await guarded(), true);
  await name.fill(initial);
  assert.equal(await guarded(), false);
  await person.fill('Sam');
  await page.mouse.click(20, 20);
  assert.equal(await person.inputValue(), 'Sam');
  assert.equal(await guarded(), true);
  await name.fill('Riley');
  await page.evaluate(() => { window.stayed = true; });
  await page.getByRole('button', { name: 'Close settings' }).click();
  await name.waitFor({ state: 'detached' });
  assert.equal(await page.evaluate(() => window.stayed), true);
  assert.equal(await guarded(), false);
  assert.equal(projects().me, initial);
  assert.equal(projects().people.includes('Sam'), false);
});

test('name fields reject typing during a save and a failed addition can be corrected and retried', browser, async t => {
  const { page, open, projects, slow, held, until } = await openToday(t, chromium, 17510);
  await open('/settings');
  const name = page.getByLabel('Your name'), person = page.getByLabel('Add a person');
  for (const [field, text] of [[person, 'Sam'], [name, 'Riley']]) {
    await field.fill(text);
    await slow(route => field === person ? route.abort() : route.continue());
    await field.press('Enter');
    await until(() => held.release);
    await field.press('x');
    const pending = await field.inputValue();
    held.release();
    assert.equal(pending, text);
    if (field === person) {
      await page.locator('.name-form [role=alert]').waitFor();
      await page.keyboard.press('Escape');
      assert.equal(await person.inputValue(), text);
      await person.fill('Samuel');
      await person.press('Enter');
      await page.getByLabel('Remove Samuel').waitFor();
      assert.equal(await person.inputValue(), '');
    }
  }
  await until(() => projects().me === 'Riley');
  await page.locator('.profile input:not([readonly])[aria-label="Your name"]').waitFor();
  await page.keyboard.press('Escape');
  await name.waitFor({ state: 'detached' });
});

test('Settings keeps the sign-in status readable beside a browser fallback and clears it on failure', browser, async t => {
  const { page, open } = await openToday(t, chromium, 17505, { viewport: { width: 390, height: 720 }, hasTouch: true, isMobile: true });
  await page.route('**/api/cloud', route => route.fulfill({ json: { status: 'signed_out', signing: { url: '/signin' } } }));
  await open('/settings/cloud');
  await page.locator('[data-category=cloud] .actions a').waitFor();
  const status = page.locator('#cloud-status');
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 720 });
    assert.ok((await status.boundingBox()).width >= 150);
    assert.ok(await page.locator('.settings-scroll').evaluate(el => el.scrollWidth === el.clientWidth));
  }
  await page.keyboard.press('Escape');
  await status.waitFor({ state: 'detached' });
  await page.route('**/api/cloud', route => route.fulfill({ status: 503, json: { error: 'Server busy' } }));
  await open('/settings/cloud');
  await page.locator('#cloud-error').waitFor();
  assert.equal(await status.isVisible(), false);
});

test('the close button cannot intercept a tap on Save while Settings scrolls', browser, async t => {
  const { page, open, projects, until } = await openToday(t, chromium, 17506, { viewport: { width: 390, height: 480 }, hasTouch: true, isMobile: true });
  await open('/settings');
  await page.locator('[aria-label="Your name"]').fill('Taylor');
  const [x, y] = await page.locator('.profile button[type=submit]').evaluate(button => {
    button.scrollIntoView({ block: 'start' });
    const { right, top, height } = button.getBoundingClientRect();
    return [right - 12, top + height / 2];
  });
  await page.touchscreen.tap(x, y);
  await until(() => projects().me === 'Taylor');
  assert.equal(await page.locator('.settings-scroll').isVisible(), true);
});

test('Settings waits for one sign-in check before starting another, including after a refusal', browser, async t => {
  const { page, open, until } = await openToday(t, chromium, 17507);
  const held = Promise.withResolvers();
  let calls = 0;
  await page.clock.install();
  await page.route('**/api/cloud', async route => {
    if (++calls === 1) return route.fulfill({ json: { status: 'signed_out', signing: { url: '/signin' } } });
    if (calls === 2) {
      await held.promise;
      return route.fulfill({ status: 503, json: { error: 'Waiting for the server' } });
    }
    return route.fulfill({ json: { status: 'signed_in', address: 'https://cloud.example.test', member: { name: 'Taylor', email: 'taylor@example.test' } } });
  });
  await open('/settings/cloud');
  await page.locator('#cloud-sign-in').waitFor();
  await page.clock.runFor(1100);
  await until(() => calls >= 2);
  await page.clock.runFor(1400);
  const started = calls;
  held.resolve();
  assert.equal(started, 2);
  await page.locator('#cloud-error').waitFor();
  await page.clock.runFor(1100);
  await page.locator('#cloud-sign-out').waitFor();
  assert.equal(await page.locator('#cloud-error').count(), 0);
  assert.equal(await page.getByRole('link', { name: 'Manage sign-ins' }).getAttribute('href'), 'https://cloud.example.test/account');
});

async function chats(t, refuse) {
  const { page, open } = await openToday(t, chromium, 17504);
  const scope = 'a'.repeat(64), people = ['Rae', 'Ben'];
  const team = { name: 'Team', version: 'v1', chats: true, people, members: people.map(name => ({ id: name.toLowerCase(), name })), memberId: 'rae', writer: 'Rae', avatars: {} };
  const project = { id: `team:${scope}:p-1234567890`, scope, shared: true, name: 'Garden', members: null };
  await page.route('**/api/projects*', route => route.fulfill({ json: { me: 'Rae', cloud: 'signed_in', people: [], projectAliases: {}, items: [], projects: [project], workspaces: { [scope]: team } } }));
  const room = { id: 'general', name: 'General', unread: 0, latest: 51, revision: 1 };
  const rooms = [room];
  const messages = Array.from({ length: 51 }, (_, i) => ({ id: i + 1, author: 'ben', room: room.id, text: `Line ${i + 1}`, mentions: [], reactions: {}, createdAt: new Date().toISOString() }));
  await page.route('**/api/chats', route => {
    const body = route.request().postDataJSON();
    if (body.action === 'list') return route.fulfill({ json: { rooms } });
    if (body.action === 'channel') {
      rooms.push({ ...room, id: 'new', name: body.name, latest: 0 });
      return route.fulfill({ json: { room: rooms.at(-1) } });
    }
    if (body.room === 'new') return route.fulfill({ json: { messages: [] } });
    // A lost connection is retried with the next list of rooms, a refusal waits for the person.
    if (refuse?.(body)) return route.fulfill({ status: 500, json: { error: 'Refused' } });
    return route.fulfill({ json: { older: !body.before, newer: !!body.before, messages: body.before ? messages.slice(0, 1) : messages.slice(1) } });
  });
  await open('/chats?room=general');
  await page.locator('[data-message="51"]').waitFor();
  return page;
}

test('Retry for an earlier page of chat asks for the missing messages, not the latest', browser, async t => {
  const requests = [];
  const page = await chats(t, body => { requests.push(body.before); return requests.length === 2; });
  await page.locator('.o-chat-scroll').evaluate(el => { el.scrollTop = 0; });
  await page.locator('.o-chat-write [role=alert] button').click();
  await page.locator('.o-chat-write [role=alert]').waitFor({ state: 'hidden' });
  await page.locator('[data-message="1"]').waitFor();
  assert.deepEqual(requests, [undefined, 2, 2]);
  assert.equal(await page.locator('[data-message]').count(), 51);
});

test('a channel name and a task title in chat survive an accidental dismissal until Cancel', browser, async t => {
  const page = await chats(t);
  const field = page.locator('.o-chat-form input');
  for (const action of ['New channel', 'Create task']) {
    if (action === 'Create task') {
      const row = page.locator('[data-message="51"]');
      await row.hover();
      await row.getByRole('button', { name: 'Message actions' }).click();
    }
    await page.getByRole(action === 'Create task' ? 'menuitem' : 'button', { name: action, exact: true }).click();
    await field.fill('Outdoor planting');
    await page.keyboard.press('Escape');
    await page.mouse.click(20, 20);
    assert.equal(await field.isVisible(), true);
    assert.equal(await field.inputValue(), 'Outdoor planting');
    await page.locator('.o-chat-form').getByText('Cancel').click();
    await field.waitFor({ state: 'detached' });
  }
  await page.getByRole('button', { name: 'New channel' }).click();
  await field.fill('Planting');
  await page.evaluate(() => { window.stayed = true; });
  await field.press('Enter');
  await page.waitForURL('**/chats?room=new');
  assert.equal(await page.evaluate(() => window.stayed), true);
});
