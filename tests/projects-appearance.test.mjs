import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { after, before, describe, test } from 'node:test';
import { isPage, priorityOf } from '../ui/project-model.mjs';

const chromiumTest = {
  skip: !process.env.PLAYWRIGHT_CORE && 'Set PLAYWRIGHT_CORE to run Chromium',
};

let browser;
async function projectsPage(t, data, reducedMotion = 'reduce', screen = {}) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 870 }, reducedMotion, ...screen });
  t.after(() => context.close());
  context.setDefaultTimeout(5000);
  await context.route('**/*', route => {
    const path = new URL(route.request().url()).pathname;
    if (isPage(path)) return route.fulfill({ path: 'ui/index.html', contentType: 'text/html' });
    if (['/app.js','/app.css','/markdown.js','/geist.woff2'].includes(path)) return route.fulfill({ path: 'ui' + path });
    if (path === '/api/projects') return route.fulfill({ json: { me: 'Rae', ...data } });
    return route.abort();
  });
  return context.newPage();
}

const origin = 'http://127.0.0.1/projects';

// Every page answers from its own context, so the tests share one browser and run side by side.
describe('projects', { concurrency: 4, ...chromiumTest }, () => {
before(async () => { browser = await createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE).chromium.launch(); });
after(() => browser.close());

test('a title is drawn in one font, Geist where it has the whole script', chromiumTest, async t => {
  const titles = ['Verify renewal', 'Перевірити оплату: її ґанок', 'Zażółć gęślą jaźń', 'Kiểm tra việc gia hạn', 'k\ua78ciche\ua78c', 'Συνδρομής', '\u2126μέγα'];
  const items = titles.map((title, i) => ({ id: 'Q-' + i, uuid: 'sample-' + i, project: 'personal', status: 'To do', kind: 'task', bucket: 'work', title, comments: [], plan: 'Now' }));
  const page = await projectsPage(t, { items, projects: [{ id: 'personal', name: 'Studio' }], people: [], workspaces: {}, projectAliases: {} });
  await page.goto(origin + '?view=backlog');
  await page.getByRole('link', { name: 'Backlog' }).click();
  await page.locator('.o-page .o-row').nth(4).waitFor();
  await page.getByRole('button', { name: /more/ }).last().click();
  await page.locator('.o-page .o-row').nth(6).waitFor();
  await page.evaluate(() => document.fonts.ready);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('DOM.enable');
  await cdp.send('CSS.enable');
  const drawn = {};
  for (const title of titles) {
    const { result } = await cdp.send('Runtime.evaluate', { expression: `[...document.querySelectorAll('.o-page .o-row span')].find(e => !e.children.length && e.textContent === ${JSON.stringify(title)})` });
    const { nodeId } = await cdp.send('DOM.getDocument').then(() => cdp.send('DOM.requestNode', { objectId: result.objectId }));
    const { fonts } = await cdp.send('CSS.getPlatformFontsForNode', { nodeId });
    drawn[title] = fonts.map(font => font.isCustomFont);
  }
  assert.deepEqual(drawn, Object.fromEntries(titles.map((title, i) => [title, [i < 5]])));
});

test('rows show the type of work, the backlog what sets a task apart, and the editor stays on screen', chromiumTest, async t => {
  const items = ['In progress', 'To do', 'To do', 'Done', 'Canceled', 'Paused', 'Needs decision', 'Custom'].map((status, i) => ({
    id: 'Q-' + i, uuid: 'sample-' + i, project: 'personal', status, kind: 'task', bucket: 'work',
    title: ['Verify renewal', 'Preview receipt'][i] ?? 'Sample ' + i,
    description: 'Select this text', comments: [], plan: 'Now',
    priority: [{ value: 1, name: 'Urgent' }, { value: 2, name: 'High' }, { value: 3, name: 'Medium' }][i] ?? null,
  }));
  const page = await projectsPage(t, {
    items, projects: [{ id: 'personal', name: 'Studio' }], people: [], workspaces: {}, projectAliases: {},
  });
  await page.goto(origin);
  const rows = page.locator('.o-page .o-row');
  const section = name => page.locator('.o-section').filter({ has: page.getByRole('heading', { name }) }).locator('.o-row');
  const titles = list => list.locator('a > span, .o-name > span').allInnerTexts();
  await rows.first().waitFor();
  await page.evaluate(() => document.fonts.ready);
  assert.deepEqual(await titles(section('Waiting on you')), ['Sample 6']);
  assert.deepEqual(await titles(section('In progress')), ['Verify renewal']);
  const verify = section('In progress');
  assert.equal(await verify.locator('.badge').getAttribute('aria-label'), 'Task');
  assert.equal((await verify.locator('.badge').boundingBox()).width, 27);
  assert.equal((await verify.boundingBox()).height, 42);
  await page.getByRole('link', { name: 'Backlog' }).click();
  const side = page.getByRole('complementary', { name: 'Details' });
  await side.getByRole('button', { name: 'Sort by: Priority' }).waitFor();
  await page.locator('.o-page .o-types').waitFor({ state: 'hidden' });
  assert.deepEqual((await titles(rows)).sort(), ['Preview receipt', 'Sample 2', 'Sample 5', 'Sample 7']);
  // The end of a backlog row holds only what sets it apart: a raised priority and an unusual status.
  assert.match(await rows.filter({ hasText: 'Preview receipt' }).innerText(), /High/);
  assert.doesNotMatch(await rows.filter({ hasText: 'Sample 2' }).innerText(), /Medium|To do/);
  assert.match(await rows.filter({ hasText: 'Sample 5' }).innerText(), /Paused/);
  assert.match(await rows.filter({ hasText: 'Sample 7' }).innerText(), /Custom/);
  await page.goto(origin + '?item=sample-0');
  const picker = side.getByRole('button', { name: 'Status: In progress' });
  assert.equal(await picker.locator('.status-icon path').first().getAttribute('fill'), '#287BFA');
  await picker.click();
  const menu = page.getByRole('menu');
  await menu.waitFor();
  assert.deepEqual(await menu.getByRole('menuitemradio').allInnerTexts(),
    ['To do', 'In progress', 'In review', 'Done', 'Needs decision', 'Paused', 'Backlog', 'Canceled', 'Duplicate']);
  assert.equal(await menu.locator('.option .status-icon').count(), 9);
  assert.deepEqual(await menu.getByRole('separator').evaluateAll(lines => lines.map(line => line.previousElementSibling.innerText)), ['Done', 'Backlog']);
  const box = await menu.boundingBox();
  assert.ok(box.x + box.width <= (await picker.boundingBox()).x);
  await page.keyboard.press('Escape');
  await page.setViewportSize({ width: 360, height: 760 });
  await page.reload();
  await page.locator('.ProseMirror').first().click();
  await page.keyboard.press('ControlOrMeta+a');
  const bar = page.getByRole('toolbar');
  const rect = await bar.boundingBox();
  assert.ok(rect.x >= 0 && rect.x + rect.width <= 360);
  assert.equal(await bar.locator('button svg').count(), 7);
  await page.keyboard.press('Alt+F10');
  await page.keyboard.press('Enter');
  await page.getByRole('dialog').getByRole('button', {name:'Paragraph'}).waitFor();
  await page.keyboard.press('Escape');
  assert.ok(await bar.isVisible());
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto(origin + '?item=sample-2');
  const priority = side.getByRole('button', { name: 'Priority: Medium' });
  assert.match(await priority.innerText(), /Medium/);
  await priority.click();
  await menu.waitFor();
  assert.deepEqual(await menu.getByRole('menuitemradio').allInnerTexts(), ['Urgent', 'High', 'Medium', 'Low', 'No priority']);
});

test('a comment shows lists, tables and code to read, and keeps the keys of the page', chromiumTest, async t => {
  const body = '# Result\n\n- one\n- two\n\n- [x] done\n\n| Page | Time |\n| --- | --- |\n| Home | 300 ms |\n\n```\nlet x = 1\n```\n\n<img src=x onerror=alert(1)> [guide](https://example.test/guide)\n\nhttps://example.test/results?q=_draft_&page=2';
  const comments = [body, 'First line<br>Second line'].map((body, i) => ({ id: 'c-' + i, author: 'Rae', body, createdAt: '2026-12-01T10:00:00.000Z' }));
  const page = await projectsPage(t, { items: [{ id: 'Q-1', uuid: 'sample-1', project: 'personal', status: 'To do', kind: 'task', bucket: 'work', title: 'Check the pages', description: '# Plan', comments }],
    projects: [{ id: 'personal', name: 'Studio' }], people: [], workspaces: {}, projectAliases: {} });
  await page.goto(origin + '?item=sample-1');
  await page.getByRole('textbox', { name: 'Description' }).waitFor();
  assert.equal(await page.getByRole('textbox', { name: 'Description' }).count(), 1);
  const [title, written] = await page.locator('.o-task h1').evaluateAll(headings => headings.map(h => parseFloat(getComputedStyle(h).fontSize)));
  await page.getByRole('tab', { name: /Discussion/ }).click();
  const [comment, broken] = [0, 1].map(i => page.locator('.comment').nth(i).locator('.prose'));
  await comment.locator('td', { hasText: '300 ms' }).waitFor();
  assert.deepEqual(await Promise.all(['h1', 'li', 'td', 'pre', 'img[src=x]', '[contenteditable=true]', 'input:enabled'].map(tag => comment.locator(tag).count())), [1, 3, 2, 1, 0, 0, 0]);
  assert.deepEqual(await comment.locator('a').evaluateAll(links => links.map(a => a.href)), ['https://example.test/guide', 'https://example.test/results?q=_draft_&page=2']);
  // A heading written in a text or a comment does not pass for the title of the record.
  const said = await comment.locator('h1').evaluate(h => parseFloat(getComputedStyle(h).fontSize));
  assert.ok(title > written && written > said, [title, written, said].join(', '));
  assert.equal(await broken.locator('p').evaluate(p => getComputedStyle(p, '::before').content), 'none');
  await comment.getByRole('link', { name: 'guide' }).focus();
  await page.keyboard.press('Escape');
  await page.locator('.o-task').waitFor({ state: 'detached' });
});

test('task tabs preserve edits, group adjacent notes and search their full text on a phone', chromiumTest, async t => {
  const author = 'Rae', client = 'Amp', executor = 'Amp · GPT-6.3 Astra';
  const note = { author, client, executor, agentActivity: true, body: 'Verified duplicates' };
  const comments = [{ author, body: 'What if it retries?' }, note, { ...note, author: 'Sam', executor: 'Amp · Claude Opus', body: 'Checked **receipts**' },
    { author, client, executor, body: 'It sends one.' }, { ...note, body: 'Updated tests' }];
  const item = { id: 'Q-1', uuid: 'sample-1', project: 'personal', status: 'To do', kind: 'task', bucket: 'work', title: 'Send one receipt per payment', description: 'First draft', comments };
  const page = await projectsPage(t, { items: [item], projects: [{ id: 'personal', name: 'Studio' }], people: [], workspaces: {}, projectAliases: {} });
  await page.goto(origin + '?item=sample-1');
  const task = page.getByRole('tab', { name: 'Task', exact: true }), discussion = page.getByRole('tab', { name: 'Discussion 2' });
  const description = page.getByRole('textbox', { name: 'Description' }), comment = page.getByRole('textbox', { name: 'Comment' });
  await description.fill('My changes');
  await page.getByRole('button', { name: 'Add a subtask' }).click();
  const subtask = page.getByRole('textbox', { name: 'New subtask' });
  await subtask.fill('Check retries');
  await comment.fill('Unsent reply');
  await description.evaluate(node => { window.editor = node; });
  assert.equal(await page.locator('.comment').count(), 0);
  await page.locator('.o-latest', { hasText: 'It sends one.' }).click();
  assert.equal(await discussion.getAttribute('aria-selected'), 'true');
  assert.equal(new URL(page.url()).hash, '#discussion');
  assert.equal(await description.isVisible(), false);
  assert.equal(await comment.inputValue(), 'Unsent reply');
  await page.setViewportSize({ width: 390, height: 700 });
  await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
  assert.equal(await page.getByRole('button', { name: '1 agent note', exact: true }).count(), 1);
  const stack = page.getByRole('button', { name: '2 agent notes' });
  assert.deepEqual(await stack.locator('.initial').allTextContents(), ['R', 'S']);
  assert.equal(await stack.locator('.agent-logo').count(), 2);
  await stack.press('Enter');
  const popup = page.getByRole('dialog', { name: 'Agent notes' }), search = popup.getByRole('searchbox');
  await popup.locator('strong', { hasText: 'receipts' }).waitFor();
  assert.equal(await popup.locator('.comment').count(), 2);
  assert.equal(await search.evaluate(node => node === document.activeElement), true);
  assert.equal(await popup.getByRole('button', { name: /Close/ }).count(), 1);
  await search.fill('RECEIPTS');
  assert.equal(await popup.locator('.comment').count(), 1);
  await search.fill('Not discussed');
  await popup.getByText('No matching notes').waitFor();
  await search.press('Escape');
  await popup.waitFor({ state: 'detached' });
  assert.ok(await stack.evaluate(node => node === document.activeElement));
  await page.getByRole('button', { name: 'Search discussion' }).click();
  const find = page.getByRole('searchbox', { name: 'Search discussion' });
  await find.fill('Sam');
  await page.locator('.comment strong', { hasText: 'receipts' }).waitFor();
  await find.press('Escape');
  await page.waitForFunction(() => document.activeElement.ariaLabel === 'Search discussion');
  // The second click on its cross does not open it anew.
  await page.getByRole('button', { name: 'Search discussion' }).click();
  await page.getByRole('button', { name: 'Close search' }).dblclick();
  await page.waitForFunction(() => document.activeElement.ariaLabel === 'Search discussion');
  assert.equal(await find.count(), 0);
  await discussion.press('ArrowLeft');
  assert.equal(await task.getAttribute('aria-selected'), 'true');
  assert.equal(new URL(page.url()).hash, '');
  assert.ok(await description.evaluate(node => node === window.editor));
  assert.equal(await description.innerText(), 'My changes');
  assert.equal(await subtask.inputValue(), 'Check retries');
  await page.getByRole('button', { name: 'Save changes' }).waitFor();
});

test('a long discussion follows new comments only while reading the end', chromiumTest, async t => {
  const comments = Array.from({ length: 60 }, (_, i) => ({ author: 'Rae', body: `Review ${i}` }));
  const item = { id: 'Q-1', uuid: 'sample-1', project: 'personal', status: 'To do', kind: 'task', bucket: 'work', title: 'Review receipts', description: '', comments };
  const page = await projectsPage(t, { items: [item], projects: [{ id: 'personal', name: 'Studio' }], people: [], workspaces: {}, projectAliases: {} });
  await page.setViewportSize({ width: 390, height: 700 });
  await page.goto(origin + '?item=sample-1#discussion');
  const record = page.locator('.o-record');
  const bottom = () => page.waitForFunction(() => {
    const page = document.querySelector('.o-record');
    return page?.scrollTop > 0 && page.scrollHeight - page.clientHeight - page.scrollTop < 2;
  });
  await bottom();
  assert.equal(await record.evaluate(node => node.scrollWidth), await record.evaluate(node => node.clientWidth));
  const append = async body => {
    comments.push({ author: 'Sam', body });
    await page.evaluate(() => dispatchEvent(new Event('focus')));
    await record.locator('.comment').last().getByText(body).waitFor();
  };
  await append('First addition');
  await bottom();
  await record.evaluate(node => { node.scrollTop = 230; });
  await append('Another addition');
  assert.equal(await record.evaluate(node => node.scrollTop), 230);
});

async function chatsPage(t, handle, data = {}, screen) {
  const scope = 'a'.repeat(64), people = ['Rae', 'Ben'];
  const team = { name: 'Team', version: 'v1', chats: true, people, members: people.map(name => ({ id: name.toLowerCase(), name })), memberId: 'rae', writer: 'Rae', avatars: {} };
  const page = await projectsPage(t, { cloud: 'signed_in', people: [], projectAliases: {}, items: [], projects: [], workspaces: { [scope]: team }, ...data }, 'reduce', screen);
  await page.route('**/api/chats', async route => {
    const json = await handle(route.request().postDataJSON());
    if (json) await route.fulfill({ json });
    else await route.abort();
  });
  return { page, team };
}
const themes = 'team:' + 'a'.repeat(64) + ':p-1';
const chatTasks = { projects: [{ id: themes, name: 'Themes', scope: 'a'.repeat(64), shared: true, members: null }],
  items: [{ id: 'T-1', uuid: 'u-1', title: 'One header', project: themes, scope: 'a'.repeat(64), shared: true, visibleTo: null, whole: true, kind: 'task', bucket: 'work', status: 'To do', description: '', comments: [] }] };

test('a burst groups through two minutes, stopping at midnight, unread and author changes', chromiumTest, async t => {
  const room = { id: 'general', name: 'General', unread: 2, firstUnread: 6, latest: 7, revision: 1 };
  const times = ['01T23:59:00', '02T00:00:00', '03T10:00:00', '03T10:02:00', '03T10:04:01', '03T10:04:02', '03T10:04:03'];
  const messages = times.map((time, i) => ({ id: i + 1, author: i === 6 ? 'rae' : 'ben', room: room.id,
    text: `Message ${i}`, mentions: [], reactions: {}, createdAt: `2026-09-${time}` }));
  const { page } = await chatsPage(t, body => {
    if (body.action === 'list') return { rooms: [room] };
    if (body.action === 'history') return { messages, older: false, newer: false };
    if (body.action === 'read') { room.unread = 0; return { ok: true }; }
  });
  await page.clock.setFixedTime('2026-09-03T11:00:00');
  await page.goto(new URL('/chats', origin).href);
  await page.getByText('Message 6').waitFor();
  assert.deepEqual(await page.locator('[data-message][data-joined]').evaluateAll(rows => rows.map(r => r.dataset.message)), ['4']);
  const timesShown = await page.locator('[data-message] time').allTextContents();
  assert.match(timesShown[0], /Sep.*1.*23:59/);
  assert.match(timesShown[1], /Yesterday.*00:00/);
  assert.equal(timesShown[2], '10:00');
});

test('a thread reads and posts apart from the room and keeps both drafts', chromiumTest, async t => {
  const room = { id: 'general', name: 'General', unread: 0, latest: 1, revision: 2, threadUnread: 1 };
  const base = { author: 'ben', room: room.id, mentions: [], reactions: {}, createdAt: new Date().toISOString() };
  const root = { ...base, id: 1, text: 'Ship today?', threadInfo: { count: 1, latest: 2, authors: ['ben'], lastAt: base.createdAt, firstUnread: 2, unread: 1 } };
  const replies = [{ ...base, id: 2, text: 'After review', thread: 1 }], reads = [], posts = [];
  const { page } = await chatsPage(t, body => {
    if (body.action === 'list') return { rooms: [room] };
    if (body.action === 'history') return { older: false, newer: false, ...(body.thread === 1 ? { root, messages: replies } : { messages: [root] }) };
    if (body.action === 'read') {
      reads.push([body.thread, body.through]);
      root.threadInfo.unread = room.threadUnread = 0;
      room.revision++;
      return { ok: true };
    }
    if (body.action === 'send') {
      posts.push([body.thread, body.text]);
      const message = { ...base, id: 3, text: body.text, author: 'rae', thread: body.thread };
      replies.push(message);
      Object.assign(root.threadInfo, { latest: 3, count: 2 });
      room.revision++;
      return { message };
    }
  });
  await page.goto(new URL('/chats?room=general', origin).href);
  const channel = page.getByRole('textbox', { name: 'Message #General' });
  await channel.fill('For everyone');
  const link = page.getByRole('link', { name: /1 reply/ });
  await link.click();
  await page.getByText('After review').waitFor();
  const reply = page.getByRole('textbox', { name: 'Reply in thread' });
  await reply.fill('Just for this thread');
  await page.getByLabel('Close thread', { exact: true }).click();
  assert.equal(await channel.inputValue(), 'For everyone');
  await link.click();
  assert.equal(await reply.inputValue(), 'Just for this thread');
  await reply.press('Enter');
  await page.getByText('Just for this thread', { exact: true }).waitFor();
  await page.getByRole('link', { name: /2 replies/ }).waitFor();
  assert.deepEqual(reads, [[1, 2]]);
  assert.deepEqual(posts, [[1, 'Just for this thread']]);
  assert.equal(await channel.inputValue(), 'For everyone');
});

test('closing an old thread resumes the room unless the reader has jumped to the latest', chromiumTest, async t => {
  const room = { id: 'general', name: 'General', unread: 0, latest: 110, revision: 1 };
  const messages = Array.from({ length: 110 }, (_, i) => ({ id: i + 1, author: 'ben', room: room.id, text: `Line ${i + 1}`, mentions: [], reactions: {}, createdAt: new Date().toISOString() }));
  const root = { ...messages[0], threadInfo: { count: 1, latest: 111, authors: ['ben'], lastAt: messages[0].createdAt, unread: 0 } };
  const { page } = await chatsPage(t, body => {
    if (body.action === 'list') return { rooms: [room] };
    if (body.action === 'search') return { messages: [root], older: false, newer: false };
    if (body.thread) return { root, messages: [{ ...messages[0], id: 111, thread: 1, text: 'Old reply' }], older: false, newer: false };
    if (body.around === 1) return { messages: [root, ...messages.slice(1, 50)], older: false, newer: true };
    if (body.before) return { messages: messages.slice(Math.max(0, body.before - 51), body.before - 1), older: body.before > 51, newer: true };
    return { messages: messages.slice(-50), older: true, newer: false };
  });
  const close = page.getByLabel('Close thread', { exact: true }), latest = page.getByText('Line 110', { exact: true });
  await page.goto(new URL('/chats?room=general&thread=1', origin).href);
  await page.getByText('Old reply').waitFor();
  await page.getByText('Later messages').waitFor();
  await close.click();
  await latest.waitFor();
  await page.locator('.o-chat-scroll').evaluate(el => { el.scrollTop = 120; });
  await page.getByRole('button', { name: 'Threads' }).click();
  await page.getByRole('link', { name: /Line 1 .*1 reply/ }).click();
  await page.getByText('Later messages').waitFor();
  await page.getByRole('button', { name: 'Jump to latest' }).click();
  await latest.waitFor();
  await close.click();
  await page.getByText('Jump to latest').waitFor({ state: 'hidden' });
  assert.ok(await latest.evaluate(el => el.getBoundingClientRect().bottom <= el.closest('.o-chat-scroll').getBoundingClientRect().bottom + 1));
});

test('returning from a task past a thread leaves its hidden room messages unread', chromiumTest, async t => {
  const scope = 'a'.repeat(64), project = 'team:' + scope + ':p-1';
  const task = { id: 'T-1', uuid: 'u-T-1', title: 'Update the guide', project, scope, shared: true, visibleTo: null, whole: true, kind: 'task', bucket: 'work', status: 'To do', description: '', comments: [] };
  const room = { id: 'general', name: 'General', unread: 26, firstUnread: 45, latest: 70, revision: 71 };
  const messages = Array.from({ length: 70 }, (_, i) => ({ id: i + 1, author: 'ben', room: room.id, text: `Line ${i + 1}`, mentions: [], reactions: {}, createdAt: new Date().toISOString() }));
  const root = { ...messages.at(-1), threadInfo: { count: 1, latest: 71, authors: ['ben'], lastAt: messages.at(-1).createdAt, unread: 0 } };
  const reads = [];
  const { page } = await chatsPage(t, body => {
    if (body.action === 'list') return { rooms: [room] };
    if (body.action === 'read') { reads.push(body.through); return { ok: true }; }
    if (body.action === 'search') return { messages: [root], older: false, newer: false };
    if (body.thread) return { root, messages: [{ ...messages[0], id: 71, thread: 70, task: task.uuid }], older: false, newer: false };
    const start = body.around === 45 ? 19 : 20;
    return { messages: messages.slice(start, start + 50), older: true, newer: start === 19 };
  }, { items: [task], projects: [{ id: project, name: 'Guides', scope, shared: true, members: null }] });
  await page.setViewportSize({ width: 764, height: 700 });
  await page.goto(new URL('/chats?room=general', origin).href);
  await page.getByText('Line 45', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Threads' }).click();
  await page.getByRole('link', { name: /Line 70 .*1 reply/ }).click();
  await page.locator('.o-chat-room:not(.o-chat-thread) [data-message="70"]').waitFor({ state: 'attached' });
  await page.locator('.o-chat-thread .o-chat-card').click();
  await page.locator('.o-chats[inert]').waitFor({ state: 'attached' });
  await page.evaluate(() => history.go(-2));
  await page.getByText('Line 20', { exact: true }).waitFor();
  assert.deepEqual(reads, []);
});

test('a task starts in the agent and repository the person picked, and says whose agent has it', chromiumTest, async t => {
  const [task] = chatTasks.items, shop = themes.replace('p-1', 'p-2'), url = 'https://example.test/a?x=1&y=2#z';
  const link = name => ({ title: name, url: 'https://' + name }), since = new Date(Date.now() - 9e5).toISOString();
  const at = (holder, executor) => ({ status: 'In progress', working: { holder, executor, since, seenAt: since } });
  const items = [{ title: 'One', url }, { title: 'Two', project: shop }, { title: 'Mine', ...at('Rae', 'Amp · Claude Opus 5.6') }, { title: 'Theirs', ...at('Ben', 'Claude Code · Claude Fable 5.2') },
    { title: 'Finished', status: 'Done' }, { title: 'Asks', status: 'Needs decision', question: { id: 'q', text: 'Which?', choices: [], author: 'Ben', askedAt: since } }].map((item, i) => ({ ...task, id: 'T-' + (i + 1), uuid: 'u-' + (i + 1), ...item }));
  const projects = [{ ...chatTasks.projects[0], links: [link('gitlab.com/acme/tools'), link('github.com/acme/themes')] }, { ...chatTasks.projects[0], id: shop, name: 'Shop', links: [{ ...link('github.com/acme/shop'), amp: 'orchard/shop' }, link('github.com/acme/cloud')] }];
  const messages = items.map((item, i) => ({ id: i + 1, author: 'ben', room: 'general', text: '', task: item.uuid, mentions: [], reactions: {}, createdAt: since }));
  const { page } = await chatsPage(t, body => body.action === 'list' ? { rooms: [{ id: 'general', name: 'General', unread: 0, latest: 6, revision: 1 }] } : { messages, older: false, newer: false }, { items, projects });
  await page.goto(new URL('/chats?room=general', origin).href);
  const card = title => page.locator('.o-chat-card', { hasText: title }), menu = page.getByRole('menu').first();
  const read = async row => { const { protocol, host, pathname, searchParams } = new URL(await row.getAttribute('href')); return [protocol + '//' + host + pathname, Object.fromEntries(searchParams)]; };
  const prompt = `Study T-1 and start implementation.\n${new URL('/task/T-1/one', origin)}\n${url}`, told = prompt + '\nRepository: https://github.com/acme/themes';
  assert.deepEqual(await read(card('One').getByRole('link', { name: 'Start in Amp' })), ['https://ampcode.com/new', { prompt: told }]);
  await card('One').getByRole('button', { name: 'Choose an agent' }).click();
  assert.deepEqual(await read(menu.getByRole('menuitem', { name: 'Claude Code' })), ['claude-cli://open', { repo: 'acme/themes', q: prompt }]);
  assert.deepEqual(await read(menu.getByRole('menuitem', { name: 'Cursor' })), ['https://cursor.com/link/prompt', { text: told }]);
  const codex = menu.getByRole('menuitem', { name: 'Codex' });
  assert.deepEqual(await read(codex), ['codex://new', { originUrl: 'https://github.com/acme/themes.git', prompt }]);
  await codex.click();
  await page.getByText('Opening Codex. If it does not open, copy the prompt instead.').waitFor();
  // The choice holds for every task and after a reload. A project with several repositories asks once which one.
  await page.reload();
  await card('One').getByRole('link', { name: 'Start in Codex' }).waitFor();
  await card('Two').getByRole('button', { name: 'Start in Codex' }).click();
  await menu.getByRole('menuitem', { name: 'Codex' }).click();
  await page.getByRole('menuitem', { name: 'acme/cloud' }).click();
  assert.equal((await read(card('Two').getByRole('link', { name: 'Start in Codex' })))[1].originUrl, 'https://github.com/acme/cloud.git');
  assert.equal((await read(card('One').getByRole('link', { name: 'Start in Codex' })))[1].originUrl, 'https://github.com/acme/themes.git');
  // Another agent goes to the same repository, and the menu changes it.
  await card('Two').getByRole('button', { name: 'Choose an agent' }).click();
  assert.equal((await read(menu.getByRole('menuitem', { name: 'Claude Code' })))[1].repo, 'acme/cloud');
  await menu.getByRole('menuitem', { name: 'acme/cloud' }).click();
  await page.getByRole('menuitem', { name: 'acme/shop' }).click();
  assert.equal((await read(card('Two').getByRole('link', { name: 'Start in Codex' })))[1].originUrl, 'https://github.com/acme/shop.git');
  // Amp opens in the project named for the repository, and the prompt still says which repository it is.
  await card('Two').getByRole('button', { name: 'Choose an agent' }).click();
  const [, { project, prompt: words }] = await read(menu.getByRole('menuitem', { name: 'Amp' }));
  assert.deepEqual([project, words.split('\n').at(-1)], ['orchard/shop', 'Repository: https://github.com/acme/shop']);
  await page.keyboard.press('Escape');
  await card('Mine').getByText('Your Amp is working').waitFor();
  await card('Theirs').getByText('Ben’s Claude Code is working').waitFor();
  for (const title of ['Mine', 'Theirs', 'Finished', 'Asks']) assert.equal(await card(title).getByText('Start in').count(), 0, title);
  // On a narrow page the name of whoever works has a line of its own, and every button stays in reach. The whole card opens its task.
  const box = await card('Theirs').boundingBox();
  await page.setViewportSize({ width: 700, height: 800 });
  await card('Theirs').click({ position: { x: 200, y: box.height - 14 } });
  await page.locator('.o-task').getByText('Ben’s Claude Code is working').waitFor();
  await page.getByRole('button', { name: 'More actions' }).click();
  await page.getByRole('button', { name: 'Copy link' }).waitFor();
});

test('anyone answers an agent on the card of its task, and its owner alone continues it', chromiumTest, async t => {
  const [task] = chatTasks.items, since = new Date(Date.now() - 9e5).toISOString(), link = 'https://ampcode.com/threads/T-1', executor = 'Amp · Claude Opus 5.6';
  const question = { id: 'q', text: 'Ship it today?', choices: [{ label: 'Ship it' }, { label: 'Wait', status: 'Paused' }], author: 'Rae', executor, askedAt: since };
  const answer = { question: question.text, text: 'Ship it', author: 'Ben', at: since }, left = { executor, holder: 'Rae', link, answer, result: null };
  const items = [{ title: 'Asks', status: 'Needs decision', question, lastWork: null }, { title: 'Mine', lastWork: left }, { title: 'Terminal', lastWork: { ...left, executor: 'Claude Code · Claude Fable 5.2', link: null } },
    { title: 'Odd', lastWork: { ...left, link: 'javascript:alert(1)' } }, { title: 'Theirs', lastWork: { ...left, holder: 'Ben', link: null } }, { title: 'Taken', status: 'In progress', working: { holder: 'Ben', executor, since, seenAt: since }, lastWork: null },
    { title: 'Merged', status: 'Done', lastWork: { ...left, answer: null, result: '## Merged **[the header](https://example.test/1)** in _[#12](https://example.test/12)_.\n\nKeeps my_long_name' } }, { title: 'Undone', lastWork: { ...left, answer: null, result: 'Old news' } },
    { title: 'Dropped', status: 'Canceled', lastWork: left }, { title: 'Bare', status: 'Canceled', lastWork: { ...left, answer: null, result: '<https://example.test/pull/2>' } }, { title: 'Home', lastWork: { ...left, link: 'http://localhost:4096/s/1' } }].map((item, i) => ({ ...task, id: 'T-' + (i + 1), uuid: 'u-' + (i + 1), ...item }));
  const messages = items.map((item, i) => ({ id: i + 1, author: 'ben', room: 'general', text: '', task: item.uuid, mentions: [], reactions: {}, createdAt: since }));
  const { page } = await chatsPage(t, body => body.action === 'list' ? { rooms: [{ id: 'general', name: 'General', unread: 0, latest: 11, revision: 1 }] } : { messages, older: false, newer: false }, { ...chatTasks, items });
  const sent = [];
  let answers;
  await page.route('**/api/projects', async route => {
    if (route.request().method() !== 'POST') return route.fallback();
    sent.push(route.request().postDataJSON());
    if (sent.length === 1) {
      await new Promise(done => { answers = done; });
      return route.fulfill({ status: 409, json: { reason: 'answered', error: 'This question was already answered or replaced.' } });
    }
    Object.assign(items[0], { question: null, status: 'To do', lastWork: left });
    await route.fulfill({ json: { uuid: 'u-1' } });
  });
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto(new URL('/chats?room=general', origin).href);
  const card = title => page.locator('.o-chat-card').filter({ has: page.getByRole('link', { name: title }) }), copied = () => page.evaluate(() => navigator.clipboard.readText());
  const [asks, mine, terminal] = ['Asks', 'Mine', 'Terminal'].map(card), goes = { name: 'Continue in Amp' };
  await asks.getByText('Your Amp asks').waitFor();
  assert.equal(await asks.getByText(/Start in/).count(), 0);
  // The answer shows at once. Nobody goes on with it before it is saved, and a refusal brings the question back.
  await asks.getByRole('button', { name: 'Ship it' }).click();
  await asks.getByText('Rae: Ship it').waitFor();
  assert.equal(await asks.getByText(/^(Continue|Start) in/).count(), 0);
  answers();
  await page.getByText('This question was already answered or replaced.').waitFor();
  await asks.getByRole('button', { name: 'Ship it' }).click();
  await asks.getByText('Rae: Ship it').waitFor();
  await asks.getByText(/^(Continue in Amp)$/).waitFor();
  assert.deepEqual([sent[1].answerTo, sent[1].choice], ['q', 'Ship it']);

  await mine.getByText('Ben: Ship it').waitFor();
  assert.equal(await mine.getByRole('link', goes).getAttribute('href'), link);
  const opened = page.context().waitForEvent('page');
  await page.context().route('https://ampcode.com/**', route => route.fulfill({ body: 'Thread' }));
  await mine.getByRole('link', goes).click();
  await (await opened).close();
  await page.getByText('Copied what to tell Amp. Paste it there.').waitFor();
  assert.equal(await copied(), 'The question in T-2 is answered. Read it in Oner and go on.');
  // Another agent may take it too. A session without an address, or with one that is no web page, only gets the words.
  await mine.getByRole('button', { name: 'Choose an agent' }).click();
  await page.getByRole('menuitem', { name: 'Codex' }).waitFor();
  await page.keyboard.press('Escape');
  await terminal.getByRole('button', { name: 'Continue in Claude Code' }).click();
  await page.getByText('Copied. Paste it in your Claude Code session.').waitFor();
  assert.equal(await copied(), 'The question in T-3 is answered. Read it in Oner and go on.');
  await card('Odd').getByRole('button', goes).waitFor();

  await card('Theirs').getByText('Ben continues in Amp').waitFor();
  await card('Merged').getByText('Merged the header in #12. Keeps my_long_name', { exact: true }).waitFor();
  assert.equal(await card('Home').getByRole('link', goes).getAttribute('href'), 'http://localhost:4096/s/1');
  await card('Dropped').getByText('Ben: Ship it').waitFor();
  await card('Bare').getByText('https://example.test/pull/2').waitFor();
  for (const title of ['Theirs', 'Taken', 'Merged', 'Undone', 'Dropped', 'Bare']) assert.equal(await card(title).getByText(/^Continue in/).count(), 0, title);
  assert.equal(await card('Theirs').getByText(/^Start in/).count(), 0);
  assert.equal(await card('Undone').getByText('Old news').count(), 0);
  // On a phone the longest button and the field for own words stay inside the card.
  await page.setViewportSize({ width: 340, height: 800 });
  Object.assign(items[0], { question: { ...question, id: 'q2' }, lastWork: null });
  await page.evaluate(() => dispatchEvent(new Event('focus')));
  await asks.getByRole('button', { name: 'Write…' }).click();
  for (const [inside, control] of [[asks, asks.locator('.o-send')], [terminal, terminal.locator('.o-start')]]) {
    const [outer, box] = await Promise.all([inside.boundingBox(), control.boundingBox()]);
    assert.ok(box.x + box.width <= outer.x + outer.width - 13, JSON.stringify([outer, box]));
  }
  await page.setViewportSize({ width: 1280, height: 870 });
  // A card that grows at the end of the feed keeps the reader there.
  const home = items.at(-1), feed = page.locator('.o-chat-scroll'), refresh = () => page.evaluate(() => dispatchEvent(new Event('focus')));
  Object.assign(home, { status: 'Done', lastWork: null });
  await refresh();
  await card('Home').getByRole('link', goes).waitFor({ state: 'detached' });
  // The page learns of a scroll in the next frame.
  await feed.evaluate(el => new Promise(done => { el.scrollTop = el.scrollHeight; requestAnimationFrame(() => requestAnimationFrame(done)); }));
  Object.assign(home, { status: 'To do', lastWork: left });
  await refresh();
  await card('Home').getByRole('link', goes).waitFor();
  await page.waitForFunction(() => { const el = document.querySelector('.o-chat-scroll'); return el.scrollHeight - el.clientHeight - el.scrollTop < 2; });
  // The page of the task leaves Start to the others.
  await card('Theirs').getByRole('link', { name: 'Theirs' }).click();
  await page.locator('.o-task').getByRole('link', { name: 'Start in Amp' }).or(page.getByRole('link', { name: 'Start in Amp' })).first().waitFor();
});

test('a burst longer than a page resumes at the first unread message and retries a dropped read', chromiumTest, async t => {
  const room = { id: 'general', name: 'General', unread: 0, latest: 1, revision: 1 };
  const messages = Array.from({ length: 62 }, (_, i) => ({ id: i + 1, author: 'ben', room: room.id, text: `Line ${i + 1}`, mentions: [], reactions: {}, createdAt: new Date().toISOString() }));
  const reads = [];
  const { page } = await chatsPage(t, body => {
    if (body.action === 'list') return { rooms: [room] };
    if (body.action === 'history') {
      const start = body.after ?? (body.around ? 0 : Math.max(room.latest - 50, 0));
      return { messages: messages.slice(start, Math.min(room.latest, start + 50)), older: start > 0, newer: start + 50 < room.latest };
    }
    if (body.action === 'read') {
      reads.push(body.through);
      if (reads.length === 1) return;
      Object.assign(room, { unread: 62 - body.through, firstUnread: body.through + 1 });
      return { ok: true };
    }
  });
  await page.goto(new URL('/chats?room=general', origin).href);
  await page.getByText('Line 1', { exact: true }).waitFor();
  Object.assign(room, { firstUnread: 2, unread: 61, latest: 62, revision: 62 });
  await page.evaluate(() => dispatchEvent(new Event('focus')));
  await page.getByText('Later messages').waitFor();
  await page.getByText('Line 2', { exact: true }).waitFor();
  assert.deepEqual(reads, []);
  const boundary = Number(await page.locator('[data-message]').last().getAttribute('data-message'));
  const failure = page.waitForEvent('requestfailed', r => r.url().endsWith('/api/chats') && r.postDataJSON().action === 'read');
  await page.locator('.o-chat-scroll').evaluate(el => { el.scrollTop = el.scrollHeight; });
  await failure;
  const latest = page.getByText('Line 62', { exact: true });
  await latest.waitFor();
  assert.ok(await latest.evaluate(el => el.getBoundingClientRect().top >= el.closest('.o-chat-scroll').getBoundingClientRect().bottom), 'loading the next page must not jump to its end');
  await page.locator('.o-chat-scroll').evaluate(el => { el.scrollTop = 0; });
  await page.evaluate(() => dispatchEvent(new Event('online')));
  await page.getByRole('link', { name: /General.*1[12] unread/ }).waitFor();
  assert.deepEqual(reads, [boundary, boundary]);
});

test('a jump to latest cannot clear the next burst when its acknowledgement was lost', chromiumTest, async t => {
  const room = { id: 'general', name: 'General', unread: 80, firstUnread: 1, latest: 80, revision: 80 };
  const messages = Array.from({ length: 140 }, (_, i) => ({ id: i + 1, author: 'ben', room: room.id, text: `Line ${i + 1}`, mentions: [], reactions: {}, createdAt: new Date().toISOString() }));
  const reads = [];
  const { page } = await chatsPage(t, body => {
    if (body.action === 'list') return { rooms: [room] };
    if (body.action === 'history') {
      const start = body.after ?? (body.around ? body.around - 1 : room.latest - 50);
      return { messages: messages.slice(start, Math.min(room.latest, start + 50)), older: start > 0, newer: start + 50 < room.latest };
    }
    if (body.action === 'read') {
      reads.push(body.through);
      if (reads.length === 1) return;
      Object.assign(room, { unread: room.latest - body.through, firstUnread: body.through + 1 });
      return { ok: true };
    }
  });
  await page.goto(new URL('/chats?room=general', origin).href);
  const failure = page.waitForEvent('requestfailed', r => r.url().endsWith('/api/chats') && r.postDataJSON().action === 'read');
  await page.getByRole('button', { name: 'New messages' }).click();
  await failure;
  Object.assign(room, { unread: 140, latest: 140, revision: 140 });
  await page.evaluate(() => dispatchEvent(new Event('online')));
  await page.getByText('Line 81', { exact: true }).waitFor();
  await page.getByRole('link', { name: /General.*60 unread/ }).waitFor();
  assert.deepEqual(reads, [80, 80]);
});

test('a message shows at once, survives a refusal and is read past only after the reply before it was shown', chromiumTest, async t => {
  const room = { id: 'general', name: 'General', unread: 0, latest: 0, revision: 0 };
  const history = { messages: [], older: false, newer: false };
  const operations = [], reads = [], delivery = Promise.withResolvers();
  const { page } = await chatsPage(t, async body => {
    if (body.action === 'list') return { rooms: [room] };
    if (body.action === 'history') {
      if (room.latest) await delivery.promise;
      return history;
    }
    if (body.action === 'send') {
      operations.push(body.operation);
      if (operations.length === 1) return;
      const message = { id: 3, author: 'rae', room: 'general', text: body.text, operation: body.operation, mentions: [], reactions: {}, createdAt: new Date().toISOString() };
      history.messages = [{ ...message, id: 2, author: 'ben', text: 'In between', operation: 'other' }, message];
      Object.assign(room, { latest: 3, firstUnread: 2, unread: 1, revision: 2 });
      return { message };
    }
    if (body.action === 'read') {
      reads.push(await page.locator('.o-chat-text').allTextContents());
      room.unread = 0;
      return { ok: true };
    }
  });
  await page.goto(new URL('/chats', origin).href);
  await page.getByText('No messages yet').waitFor();
  const field = page.getByRole('textbox', { name: 'Message #General' });
  await field.fill('On my way');
  await field.press('Enter');
  // No answer has come, and the input is free for the next one.
  assert.deepEqual(await page.evaluate(() => [document.querySelector('.o-chat-text').textContent, document.activeElement.value]), ['On my way', '']);
  await field.pressSequentially('Next');
  await page.getByRole('alert').filter({ hasText: 'Not sent.' }).waitFor();
  assert.equal(await field.inputValue(), 'Next');
  // What did not arrive is still there after a reload, and is sent as the same message.
  await page.reload();
  const read = page.waitForResponse(r => r.url().endsWith('/api/chats') && r.request().postDataJSON().action === 'read');
  await page.getByRole('button', { name: 'Send again' }).click();
  assert.deepEqual(operations, [operations[0], operations[0]]);
  await page.getByRole('link', { name: /General.*1 unread/ }).waitFor();
  assert.deepEqual(await page.locator('.o-chat-text').allTextContents(), ['On my way']);
  delivery.resolve();
  await read;
  assert.deepEqual(reads, [['In between', 'On my way']]);
});

test('every message has the same signs over it, the same fill and one menu', chromiumTest, async t => {
  const room = { id: 'general', name: 'General', unread: 0, latest: 4, revision: 1 };
  const messages = ['ben', 'ben', 'ben', 'rae'].map((author, i) => ({ id: i + 1, author, room: room.id, text: 'Message ' + (i + 1) + (i === 2 ? '\nof two lines\n\nand a paragraph' : ''), operation: 'o-' + i, mentions: [], reactions: {}, createdAt: new Date().toISOString() }));
  const { page } = await chatsPage(t, body => body.action === 'list' ? { rooms: [room] } : { messages, older: false, newer: false });
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(origin).origin });
  await page.goto(new URL('/chats?room=general', origin).href);
  const shown = [];
  for (const id of [1, 2, 3, 4]) {
    const row = page.locator(`[data-message="${id}"]`);
    await row.hover();
    await row.getByRole('group', { name: 'Quick actions' }).waitFor();
    shown.push(await row.evaluate(row => {
      const box = row.getBoundingClientRect(), text = row.querySelector('.o-chat-text').getBoundingClientRect(), bar = row.querySelector('.o-chat-tools > div'), over = bar.getBoundingClientRect();
      return { signs: [...bar.querySelectorAll('button')].map(b => b.ariaLabel), above: box.top - over.top, below: box.bottom - text.bottom, room: bar.firstElementChild.getBoundingClientRect().top - over.top };
    }));
  }
  assert.deepEqual(shown[0].signs, ['Add reaction', 'Reply', 'Reply in thread', 'Save message', 'Message actions']);
  assert.ok(shown[0].above > 0 && shown[0].room > 0, JSON.stringify(shown[0]));
  for (const one of shown) assert.deepEqual(one, shown[0]);
  // The menu under the pointer and the one under More are the same.
  const names = () => page.getByRole('menuitem').evaluateAll(rows => rows.map(r => r.ariaLabel ?? r.textContent));
  const row = page.locator('[data-message="4"]');
  await row.getByRole('button', { name: 'Message actions' }).click();
  await page.getByRole('menuitem', { name: 'Copy link' }).waitFor();
  const more = await names();
  await page.keyboard.press('Escape');
  await page.getByRole('menu').waitFor({ state: 'detached' });
  await row.locator('.o-chat-text').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Copy link' }).waitFor();
  assert.deepEqual(await names(), more);
  await page.getByRole('menuitem', { name: 'Copy text' }).click();
  await page.getByText('Text copied').waitFor();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), 'Message 4');
  // What the person has selected is theirs to copy.
  await page.getByRole('menu').waitFor({ state: 'detached' });
  await row.locator('.o-chat-text').dblclick({ position: { x: 10, y: 10 } });
  await row.locator('.o-chat-text').click({ button: 'right', position: { x: 10, y: 10 } });
  assert.equal(await page.getByRole('menu').count(), 0);
  const between = await page.locator('[data-message="3"] .o-chat-text').evaluate(text => {
    getSelection().selectAllChildren(text);
    const lines = [...getSelection().getRangeAt(0).getClientRects()], first = lines[0], next = lines.find(l => l.top > first.bottom);
    // Between two lines, and on the empty one.
    return [(first.bottom + next.top) / 2, text.getBoundingClientRect().top + 2.5 * 22].map(y => [first.left + 9, y]);
  });
  for (const point of between) {
    await page.mouse.click(...point, { button: 'right' });
    assert.equal(await page.getByRole('menu').count(), 0);
    assert.match(await page.evaluate(() => String(getSelection())), /3\s+of two/);
  }
  await row.locator('.o-chat-text').dblclick({ position: { x: 10, y: 10 } });
  // The rest of the same message still answers with its menu.
  await row.locator('.o-chat-text').click({ button: 'right', position: { x: 300, y: 10 } });
  await page.getByRole('menuitem', { name: 'Copy link' }).waitFor();
  await page.keyboard.press('Escape');
  await page.getByRole('menu').waitFor({ state: 'detached' });
  // Closed in a window that has grown meanwhile, it gives the focus back to the button that opened it.
  await page.setViewportSize({ width: 600, height: 870 });
  await row.hover();
  await row.getByRole('button', { name: 'Message actions' }).click();
  await page.getByRole('button', { name: 'Copy link' }).or(page.getByRole('menuitem', { name: 'Copy link' })).waitFor();
  await page.setViewportSize({ width: 1280, height: 870 });
  await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => document.activeElement.ariaLabel === 'Message actions');
});

test('a chat answers before the server: a room seen before, the start of a thread and the last of two presses on a reaction', chromiumTest, async t => {
  const at = { mentions: [], createdAt: new Date().toISOString() }, stored = new Set();
  const rooms = ['general', 'design'].map((id, i) => ({ id, name: id, unread: 0, latest: i + 1, revision: 1 }));
  const message = i => ({ ...at, id: i + 1, operation: 'o-' + i, author: 'ben', room: rooms[i].id, text: 'In ' + rooms[i].id, reactions: stored.has(i + 1) ? { '👍': ['rae'] } : {} });
  let held; const pressed = [];
  const { page } = await chatsPage(t, async body => {
    if (body.action === 'list') return { rooms };
    if (body.action === 'react') pressed.push(body.on);
    await held?.promise;
    if (body.action === 'history') return body.thread ? { root: message(0), messages: [], older: false, newer: false } : { messages: [message(body.room === 'general' ? 0 : 1)], older: false, newer: false };
    if (body.action === 'react') { stored[body.on ? 'add' : 'delete'](body.message); rooms[0].revision++; return { ok: true }; }
  });
  await page.goto(new URL('/chats?room=general', origin).href);
  await page.getByText('In general').waitFor();
  await page.getByRole('link', { name: 'design' }).click();
  await page.getByText('In design').waitFor();
  held = Promise.withResolvers();
  await page.getByRole('link', { name: 'general' }).click();
  await page.getByText('In general').waitFor();
  const row = page.locator('.o-chat-room:not(.o-chat-thread) [data-message="1"]'), like = row.getByRole('button', { name: /👍/ });
  await row.hover();
  await row.getByRole('button', { name: 'Add reaction' }).click();
  await page.getByRole('menuitem', { name: 'Like' }).click();
  await like.waitFor();
  await like.press('Enter');
  await like.waitFor({ state: 'detached' });
  await row.hover();
  await row.getByRole('button', { name: 'Reply in thread' }).click();
  await page.locator('.o-chat-thread').getByText('In general').waitFor();
  held.resolve();
  await page.locator('.o-chat-thread').getByText('No replies yet').waitFor();
  await page.waitForFunction(() => !document.querySelector('.o-chat-reactions'));
  assert.deepEqual([...stored], []);
  // The person leaves, comes back and thinks better of it before the first answer.
  await page.getByLabel('Close thread', { exact: true }).click();
  held = Promise.withResolvers();
  pressed.length = 0;
  await row.hover();
  await row.getByRole('button', { name: 'Add reaction' }).click();
  await page.getByRole('menuitem', { name: 'Like' }).click();
  await page.getByRole('link', { name: 'design' }).click();
  await page.getByText('In design').waitFor();
  await page.getByRole('link', { name: 'general' }).click();
  await like.press('Enter');
  await like.waitFor({ state: 'detached' });
  assert.deepEqual(pressed, [true]);
  held.resolve();
  for (let i = 0; i < 50 && pressed.length < 2; i++) await page.waitForTimeout(20);
  await page.waitForTimeout(100);
  assert.deepEqual([pressed, [...stored], await like.count()], [[true, false], [], 0]);
});

test('a message sent from the middle of a burst shows at the end, and what it passed over stays unread', chromiumTest, async t => {
  const room = { id: 'general', name: 'General', unread: 120, firstUnread: 1, latest: 120, revision: 120 };
  const line = (id, more) => ({ id, author: 'ben', room: room.id, text: `Line ${id}`, operation: 'o-' + id, mentions: [], reactions: {}, createdAt: new Date().toISOString(), ...more });
  const messages = Array.from({ length: 120 }, (_, i) => line(i + 1)), reads = [];
  let held;
  const { page } = await chatsPage(t, async body => {
    if (body.action === 'list') return { rooms: [room] };
    if (body.action === 'history') {
      await held?.promise;
      const start = body.after ?? (body.around ? Math.max(body.around - 26, 0) : room.latest - 50);
      return { messages: messages.slice(start, start + 50), older: start > 0, newer: start + 50 < room.latest };
    }
    if (body.action === 'send') {
      const message = line(messages.length + 1, { author: 'rae', text: body.text, operation: body.operation });
      messages.push(message);
      Object.assign(room, { latest: message.id, revision: message.id });
      return { message };
    }
    if (body.action === 'read') { reads.push(body.through); Object.assign(room, { unread: 0, firstUnread: undefined }); return { ok: true }; }
  });
  const inSight = id => page.waitForFunction(id => {
    const row = document.querySelector(`[data-message="${id}"]`)?.getBoundingClientRect(), feed = document.querySelector('.o-chat-scroll')?.getBoundingClientRect();
    return row && row.top >= feed.top && row.bottom <= feed.bottom;
  }, id);
  const acknowledged = async id => {
    // The list of rooms may come only with the next poll.
    for (let i = 0; i < 250 && !(reads.at(-1) >= id); i++) await page.waitForTimeout(20);
    await page.waitForFunction(() => !document.querySelector('.o-chat-link small'));
  };
  await page.goto(new URL('/chats?room=general', origin).href);
  await inSight(1);
  const field = page.getByRole('textbox', { name: 'Message #General' });
  await field.fill('Reading this now');
  await field.press('Enter');
  await inSight(121);
  // A teammate goes on, and the reader stays at the end with the burst still unread.
  messages.push(line(122));
  Object.assign(room, { unread: 121, latest: 122, revision: 122 });
  await page.evaluate(() => dispatchEvent(new Event('focus')));
  await inSight(122);
  assert.deepEqual(reads, []);
  await page.locator('.o-chat-scroll').evaluate(el => { el.scrollTop -= 300; });
  await page.getByRole('button', { name: 'Jump to latest' }).click();
  await acknowledged(122);
  assert.deepEqual(reads, [122]);
  // The same before the room has loaded, though its last page holds the start of what is unread.
  Object.assign(room, { unread: 40, firstUnread: 83 });
  held = Promise.withResolvers();
  await page.reload();
  await field.fill('And this');
  await field.press('Enter');
  await page.getByText('And this').waitFor();
  held.resolve();
  await inSight(123);
  await page.waitForTimeout(100);
  assert.deepEqual(reads, [122]);
  // Read once the person has looked.
  const scroll = by => page.locator('.o-chat-scroll').evaluate((el, by) => { el.scrollTop += by; }, by);
  await scroll(-300);
  await page.getByRole('button', { name: 'Jump to latest' }).waitFor();
  await scroll(9999);
  await acknowledged(123);
  assert.deepEqual(reads, [122, 123]);
  // With nothing unread there was nothing to pass over: what comes next is read as it comes.
  await page.evaluate(() => { history.pushState({}, '', '/chats?room=general&message=5'); dispatchEvent(new PopStateEvent('popstate')); });
  await inSight(5);
  await field.fill('Back again');
  await field.press('Enter');
  await inSight(124);
  messages.push(line(125));
  Object.assign(room, { unread: 1, firstUnread: 125, latest: 125, revision: 125 });
  await page.evaluate(() => dispatchEvent(new Event('focus')));
  await inSight(125);
  await acknowledged(125);
  assert.deepEqual(reads, [122, 123, 125]);
  // A burst that fits a page is passed over too, unless it is in sight from its start.
  Object.assign(room, { unread: 25, firstUnread: 101 });
  await page.setViewportSize({ width: 1280, height: 500 });
  await page.reload();
  await inSight(101);
  await field.fill('In the middle');
  await field.press('Enter');
  await inSight(126);
  await page.waitForTimeout(100);
  assert.deepEqual(reads, [122, 123, 125]);
  await scroll(-300);
  await page.getByRole('button', { name: 'Jump to latest' }).waitFor();
  messages.push(line(127));
  Object.assign(room, { unread: 1, firstUnread: 127, latest: 127, revision: 127 });
  await page.evaluate(() => dispatchEvent(new Event('focus')));
  await page.getByRole('button', { name: 'New messages' }).waitFor();
  await field.fill('To the end');
  await field.press('Enter');
  await inSight(128);
  // The last one is the reader's own, so the one before it is enough.
  await acknowledged(127);
  assert.ok(reads.at(-1) >= 127);
});

test('a sent message stays in its place through a stale page, a refusal before it and a room that is still loading', chromiumTest, async t => {
  const rooms = ['general', 'design'].map((id, i) => ({ id, name: id, unread: 0, latest: i, revision: 1 })), messages = [];
  const at = { room: 'general', mentions: [], reactions: {}, createdAt: new Date().toISOString() };
  const first = Promise.withResolvers(), stale = Promise.withResolvers(), asked = Promise.withResolvers(), sends = [];
  let history = first.promise;
  const { page } = await chatsPage(t, async body => {
    if (body.action === 'list') return { rooms };
    if (body.action === 'history') {
      const answer = { messages: body.room === 'general' ? [...messages] : [{ ...at, id: 1, author: 'ben', text: 'In design', operation: 'd' }], older: false, newer: false };
      if (body.room !== 'general') return answer;
      if (history === stale.promise) asked.resolve();
      await history;
      return answer;
    }
    if (body.action === 'send') {
      const turn = Promise.withResolvers();
      sends.push(turn);
      if (await turn.promise === 'refuse') return;
      // The clock of the server is ahead of the one here.
      const message = { ...at, id: 10 + messages.length, author: 'rae', text: body.text, operation: body.operation, createdAt: new Date(Date.now() + 9000).toISOString() };
      messages.push(message);
      Object.assign(rooms[0], { latest: message.id, revision: message.id });
      return { message };
    }
  });
  const texts = () => page.locator('.o-chat-text').allTextContents(), field = page.locator('.o-chat-input');
  const say = async text => { await field.fill(text); await field.press('Enter'); };
  const seen = text => page.waitForFunction(text => [...document.querySelectorAll('.o-chat-text')].some(e => e.textContent === text && !e.closest('[data-busy]')), text);
  await page.goto(new URL('/chats?room=general', origin).href);
  await field.waitFor();
  await say('Long\n'.repeat(60));
  await say('Below a long one');
  await page.waitForFunction(() => { const e = [...document.querySelectorAll('.o-chat-text')].at(-1); return e?.getBoundingClientRect().bottom <= e?.closest('.o-chat-scroll').getBoundingClientRect().bottom; });
  while (sends.length < 1) await page.waitForTimeout(10);
  sends[0].resolve('refuse');
  await page.getByRole('alert').filter({ hasText: 'Not sent.' }).waitFor();
  const order = await texts();
  first.resolve();
  history = undefined;
  while (sends.length < 2) await page.waitForTimeout(10);
  // The pointer asks for the page before the message is stored, and the answer comes after it.
  await page.getByRole('link', { name: 'design' }).click();
  await page.getByText('In design').waitFor();
  history = stale.promise;
  await page.getByRole('link', { name: 'general' }).hover();
  await asked.promise;
  history = undefined;
  const stored = page.waitForResponse(r => r.url().endsWith('/api/chats') && r.request().postDataJSON().action === 'send');
  sends[1].resolve();
  await stored;
  await page.getByRole('link', { name: 'general' }).click();
  await seen('Below a long one');
  await page.evaluate(() => { window.gone = 0; new MutationObserver(() => { if (![...document.querySelectorAll('.o-chat-text')].some(e => e.textContent === 'Below a long one')) gone++; }).observe(document.querySelector('.o-chat-scroll'), { childList: true, subtree: true }); });
  const fresh = page.waitForResponse(async r => r.url().endsWith('/api/chats') && r.request().postDataJSON().action === 'history' && (await r.json()).messages[0]?.author === 'rae');
  stale.resolve();
  await fresh;
  await page.waitForTimeout(50);
  assert.equal(await page.evaluate(() => gone), 0);
  assert.deepEqual(order, ['Below a long one', 'Long\n'.repeat(60).trim()]);
  assert.deepEqual(await texts(), order);
  // One name stands over a burst, also while a part of it is still on its way.
  await say('Then');
  await say('And then');
  while (sends.length < 3) await page.waitForTimeout(10);
  sends[2].resolve();
  await seen('Then');
  assert.deepEqual(await page.locator('.o-chat-message').evaluateAll(rows => rows.slice(0, 3).map(r => !!r.dataset.joined)), [false, true, true]);
});

test('a thread opened from what is on screen starts with its message and gives the room back where it was', chromiumTest, async t => {
  const rooms = ['general', 'design'].map((id, i) => ({ id, name: id, unread: 0, latest: i ? 1 : 110, revision: 1 }));
  const messages = Array.from({ length: 110 }, (_, i) => ({ id: i + 1, author: 'ben', room: 'general', text: `Line ${i + 1}`, operation: 'o-' + i, mentions: [], reactions: {}, saved: false, createdAt: new Date().toISOString() }));
  let held; const saves = [];
  const { page } = await chatsPage(t, async body => {
    if (body.action === 'list') return { rooms };
    if (body.action === 'save') { saves.push(body.on); if (saves.length === 1) { await held.promise; return; } messages[body.message - 1].saved = body.on; return { ok: true }; }
    await held?.promise;
    if (body.room === 'design') return { messages: [{ ...messages[0], room: 'design', text: 'In design', operation: 'd' }], older: false, newer: false };
    if (body.thread) return { root: messages[body.thread - 1], messages: [], older: false, newer: false };
    const start = body.around ? Math.min(Math.max(body.around - 26, 0), messages.length - 50) : body.before ? Math.max(body.before - 51, 0) : messages.length - 50, end = body.before ? body.before - 1 : start + 50;
    return { messages: messages.slice(start, end), older: start > 0, newer: end < messages.length };
  });
  const row = id => page.locator(`.o-chat-room:not(.o-chat-thread) [data-message="${id}"]`), top = id => row(id).evaluate(e => e.getBoundingClientRect().top);
  const branch = async id => { await row(id).hover(); await row(id).getByRole('button', { name: 'Reply in thread' }).click(); };
  const close = () => page.getByLabel('Close thread', { exact: true }).click();
  await page.goto(new URL('/chats?room=general', origin).href);
  await row(110).waitFor();
  await page.getByRole('link', { name: 'design' }).click();
  await page.getByText('In design').waitFor();
  held = Promise.withResolvers();
  await page.getByRole('link', { name: 'general' }).click();
  await row(82).evaluate(e => { e.closest('.o-chat-scroll').scrollTop = e.offsetTop - 130; });
  const before = await top(82);
  await branch(82);
  await page.locator('.o-chat-thread').getByText('Line 82', { exact: true }).waitFor();
  held.resolve();
  await page.locator('.o-chat-thread').getByText('No replies yet').waitFor();
  await close();
  await page.locator('.o-chat-thread').waitFor({ state: 'detached' });
  await page.waitForTimeout(100);
  assert.equal(await top(82), before);
  // The words being read stand still while earlier ones come over them, though their line with the name goes.
  const words = () => row(61).locator('.o-chat-text').evaluate(e => e.getBoundingClientRect().top);
  held = Promise.withResolvers();
  await row(61).evaluate(e => { e.closest('.o-chat-scroll').scrollTop = 0; });
  const read = await words();
  held.resolve();
  await row(60).waitFor({ state: 'attached' });
  assert.equal(await words(), read);
  // One older than the latest page is on screen too.
  held = Promise.withResolvers();
  await row(20).evaluate(e => { e.closest('.o-chat-scroll').scrollTop = e.offsetTop - 200; });
  await branch(20);
  await page.locator('.o-chat-thread').getByText('Line 20', { exact: true }).waitFor();
  held.resolve();
  await page.locator('.o-chat-thread').getByText('No replies yet').waitFor();
  await close();
  // Only the last of several presses counts, whatever became of the first.
  held = Promise.withResolvers();
  await row(20).hover();
  for (const name of ['Save message', 'Remove from saved', 'Save message']) await row(20).getByRole('button', { name }).click();
  held.resolve();
  await page.waitForFunction(() => true);
  for (let i = 0; i < 50 && saves.length < 2; i++) await page.waitForTimeout(20);
  assert.deepEqual(saves, [true, true]);
  await row(20).getByRole('button', { name: 'Remove from saved' }).waitFor();
  // The end shows from what was seen, though another page was the last one on screen.
  await page.getByRole('link', { name: 'design' }).click();
  await page.getByText('In design').waitFor();
  await page.evaluate(() => { history.pushState({}, '', '/chats?room=general&message=5'); dispatchEvent(new PopStateEvent('popstate')); });
  await page.getByText('Later messages').waitFor();
  await page.getByRole('link', { name: 'design' }).click();
  await page.getByText('In design').waitFor();
  held = Promise.withResolvers();
  await page.getByRole('link', { name: 'general' }).click();
  await branch(105);
  await page.locator('.o-chat-thread').getByText('Line 105', { exact: true }).waitFor();
  held.resolve();
  await page.locator('.o-chat-thread').getByText('No replies yet').waitFor();
  await close();
  // A room with something new shows the end it was left at until the new has come.
  await page.getByRole('link', { name: 'design' }).click();
  await page.getByText('In design').waitFor();
  messages.push({ ...messages[109], id: 111, text: 'Line 111', operation: 'o-new' });
  Object.assign(rooms[0], { unread: 1, firstUnread: 111, latest: 111, revision: 2 });
  await page.evaluate(() => dispatchEvent(new Event('focus')));
  held = Promise.withResolvers();
  await page.getByRole('link', { name: /general.*1 unread/ }).click();
  await row(110).waitFor();
  assert.equal(await row(110).evaluate(e => { const feed = e.closest('.o-chat-scroll'); return Math.round(feed.scrollHeight - feed.scrollTop - feed.clientHeight); }), 0);
  // The reader who goes up meanwhile is not pulled back by it.
  await row(100).evaluate(e => { e.closest('.o-chat-scroll').scrollTop -= 400; });
  await page.getByRole('button', { name: 'New messages' }).waitFor();
  const kept = await top(90);
  held.resolve();
  await row(111).waitFor({ state: 'attached' });
  await page.waitForTimeout(100);
  assert.equal(await top(90), kept);
  // Nor is one who has gone up past everything the new page holds.
  const enter = async id => {
    await page.getByRole('link', { name: 'design' }).click();
    await page.getByText('In design').waitFor();
    messages.push({ ...messages[109], id, text: 'Line ' + id, operation: 'o-new-' + id });
    Object.assign(rooms[0], { unread: id - 110, firstUnread: 111, latest: id, revision: id });
    await page.evaluate(() => dispatchEvent(new Event('focus')));
    await page.getByRole('link', { name: new RegExp(`general.*${id - 110} unread`) }).waitFor();
    held = Promise.withResolvers();
    await page.getByRole('link', { name: /general/ }).click();
    await row(111).waitFor({ state: 'attached' });
    await row(111).evaluate(e => { e.closest('.o-chat-scroll').scrollTop = 0; });
    await page.getByRole('button', { name: 'New messages' }).waitFor();
  };
  await enter(112);
  const first = await page.locator('[data-message]').first().getAttribute('data-message'), stood = await top(first);
  held.resolve();
  await row(first - 1).waitFor({ state: 'attached' });
  await page.waitForTimeout(100);
  assert.equal(await top(first), stood);
  // The way to the latest message works before the page has come, too.
  await enter(113);
  await page.getByRole('button', { name: 'New messages' }).click();
  await page.waitForFunction(() => { const feed = document.querySelector('.o-chat-scroll'); return feed.scrollHeight - feed.scrollTop - feed.clientHeight < 2; });
  held.resolve();
  await row(113).waitFor();
  await page.waitForFunction(() => { const feed = document.querySelector('.o-chat-scroll'); return feed.scrollHeight - feed.scrollTop - feed.clientHeight < 2; });
});

test('the narrow chat list leaves messages unread and a jump leaves the search result for the latest page', chromiumTest, async t => {
  const room = { id: 'general', name: 'General', unread: 80, firstUnread: 1, latest: 80, revision: 80 };
  const messages = Array.from({ length: 80 }, (_, i) => ({ id: i + 1, author: 'ben', room: room.id, text: `Line ${i + 1}`, mentions: [], reactions: {}, createdAt: new Date().toISOString() }));
  const { page, team } = await chatsPage(t, body => {
    if (body.action === 'list') return { rooms: [room] };
    if (body.action === 'history') return { messages: body.around ? messages.slice(0, 50) : messages.slice(-50), older: !body.around, newer: !!body.around };
    if (body.action === 'read') { room.unread = 0; return { ok: true }; }
  });
  await page.setViewportSize({ width: 390, height: 700 });
  await page.goto(new URL('/chats', origin).href);
  await page.getByRole('link', { name: /General.*80 unread/ }).waitFor();
  await page.goto(new URL('/chats?room=general&message=5', origin).href);
  await page.getByText('Line 5', { exact: true }).waitFor();
  assert.equal(room.unread, 80);
  await page.getByRole('button', { name: 'New messages' }).click();
  await page.getByText('Line 80', { exact: true }).waitFor();
  await page.waitForFunction(() => !document.querySelector('.o-chat-link small'));
  assert.equal(room.unread, 0);
  const field = page.getByRole('textbox', { name: 'Message #General' });
  await field.fill('Not for the next account');
  await page.reload();
  assert.equal(await field.inputValue(), 'Not for the next account');
  Object.assign(team, { version: 'v2', writer: 'Ben', memberId: 'ben' });
  await page.reload();
  assert.equal(await field.inputValue(), '');
});

test('on a phone what Chats opens rises from the bottom, says what it is about and holds the words typed in it', chromiumTest, async t => {
  const room = { id: 'general', name: 'General', unread: 0, latest: 1, revision: 1 }, reactions = [];
  const message = { id: 1, author: 'ben', room: room.id, text: 'The cross is small', mentions: [], reactions: { '🎉': ['ben', 'rae'] }, createdAt: new Date().toISOString() };
  const task = { ...chatTasks.items[0] };
  const { page } = await chatsPage(t, body => {
    if (body.action === 'list') return { rooms: [room] };
    if (body.action === 'history') return { messages: [message], older: false, newer: false };
    if (body.action === 'search') return { messages: [], older: false, newer: false };
    if (body.action === 'react') { reactions.push([body.message, body.emoji, body.on]); return { ok: true }; }
  }, { ...chatTasks, items: [task] }, { viewport: { width: 390, height: 844 }, hasTouch: true });
  await page.goto(new URL('/chats?room=general', origin).href);
  const sheets = page.getByRole('dialog'), more = page.getByRole('button', { name: 'Message actions' }), about = page.getByRole('dialog', { name: 'Ben: The cross is small' });
  const focused = () => page.evaluate(() => document.activeElement.ariaLabel ?? document.activeElement.textContent);
  await more.tap();
  const box = await about.boundingBox();
  assert.deepEqual([box.x, box.width, box.y + box.height], [0, 390, 844]);
  // It says who reacted, and stays as the phone turns.
  await about.getByText('Ben, Rae').waitFor();
  const turn = async (width, height) => {
    await page.setViewportSize({ width, height });
    await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
  };
  for (const [width, height] of [[844, 390], [390, 844]]) {
    await turn(width, height);
    assert.ok(await about.isVisible(), `at ${width}px`);
  }
  await about.getByRole('button', { name: 'Love' }).tap();
  await about.waitFor({ state: 'detached' });
  assert.deepEqual(reactions, [[1, '❤️', true]]);
  // Closed on its side, what was opened upright gives the focus to the button that stands there now.
  for (const opened of [page.getByRole('dialog', { name: 'Create task' }), about]) {
    await more.tap();
    if (opened !== about) await about.getByRole('button', { name: 'Create task' }).tap();
    await opened.waitFor();
    await turn(844, 390);
    await page.keyboard.press('Escape');
    await sheets.waitFor({ state: 'detached' });
    assert.equal(await focused(), 'Message actions', String(opened));
    await turn(390, 844);
  }
  // The keys go along the reactions and past them. Its lines close it before what they open comes. A title typed there outlives a stray tap and goes with the cross.
  await more.press('Enter');
  await page.waitForFunction(() => document.activeElement.ariaLabel === 'Like');
  await page.keyboard.press('ArrowRight');
  assert.equal(await focused(), 'Love');
  await page.keyboard.press('ArrowDown');
  assert.equal(await focused(), 'Reply');
  await about.getByRole('button', { name: 'Create task' }).tap();
  await about.waitFor({ state: 'detached' });
  await page.waitForFunction(() => document.activeElement.ariaLabel === 'Task title');
  await page.keyboard.type('Bigger cross');
  await page.touchscreen.tap(195, 20);
  await sheets.getByText('Unsaved changes here').waitFor();
  assert.equal(await sheets.getByRole('textbox', { name: 'Task title' }).inputValue(), 'Bigger cross');
  await sheets.getByRole('button', { name: 'Close', exact: true }).tap();
  await sheets.waitFor({ state: 'detached' });
  // A list to pick from does not bring the keyboard. What is picked waits in the input, which has it.
  await page.getByRole('button', { name: 'Share a task' }).tap();
  await page.getByRole('dialog', { name: 'Share a task' }).waitFor();
  assert.notEqual(await focused(), 'Find: Task');
  // Over a keyboard on its side the filter leaves the cross its place.
  await turn(667, 131);
  await sheets.getByRole('button', { name: 'Close', exact: true }).tap({ trial: true });
  await turn(390, 844);
  await sheets.getByRole('button', { name: 'T-1 · One header' }).tap();
  await sheets.waitFor({ state: 'detached' });
  assert.equal(await focused(), 'Message #General');
  await page.locator('.o-chat-preview', { hasText: 'T-1 · One header' }).waitFor();
  // The second tap on what goes away over the input leaves the keyboard in it.
  const input = page.getByRole('textbox', { name: 'Message #General' });
  await input.press('@');
  for (const gone of [page.getByRole('option', { name: 'Ben' }), page.getByRole('button', { name: 'Remove task' })]) {
    const box = await gone.boundingBox(), at = [box.x + box.width / 2, box.y + box.height / 2];
    await page.touchscreen.tap(...at);
    await gone.waitFor({ state: 'detached' });
    await page.touchscreen.tap(...at);
    assert.equal(await focused(), 'Message #General');
  }
  assert.equal(await input.inputValue(), '@Ben ');
  await input.fill('');
  // The field of a search stays where it is, whatever it finds.
  await page.getByRole('button', { name: 'Search this chat' }).tap();
  const search = sheets.getByRole('searchbox');
  await page.waitForFunction(() => document.activeElement.type === 'search' && document.activeElement.closest('.o-sheet').getBoundingClientRect().bottom === innerHeight);
  const { y } = await search.boundingBox();
  await page.keyboard.type('saved');
  await sheets.getByText('No matches').waitFor();
  assert.equal((await search.boundingBox()).y, y);
  await sheets.getByRole('button', { name: 'Close search' }).tap();
  await sheets.waitFor({ state: 'detached' });
  // A refusal stands over the input and covers neither it nor what waits there.
  await more.tap();
  await about.getByRole('button', { name: 'Save message' }).tap();
  const refusal = page.locator('.o-toast[role=alert]:visible');
  await refusal.waitFor();
  await sheets.waitFor({ state: 'detached' });
  const [said, composer] = [await refusal.boundingBox(), await page.locator('.o-chat-compose').boundingBox()];
  assert.ok(said.y > 0 && said.y + said.height <= composer.y, JSON.stringify([said, composer]));
  // Nor does a list with a filter bring the keyboard.
  await page.goto(new URL('/chats', origin).href);
  await page.getByRole('button', { name: 'New direct message' }).tap();
  await sheets.getByRole('searchbox', { name: 'Find a teammate' }).waitFor();
  assert.notEqual(await focused(), 'Find a teammate');
  await sheets.getByRole('button', { name: 'Close', exact: true }).tap();
  await sheets.waitFor({ state: 'detached' });
  // The second tap on the cross of Chats does not open what stands there on the next page.
  const cross = await page.getByRole('link', { name: 'Close chats' }).boundingBox(), middle = [cross.x + cross.width / 2, cross.y + cross.height / 2];
  await page.touchscreen.tap(...middle);
  await page.locator('.o-toggle').waitFor();
  assert.ok(await page.locator('.o-toggle').evaluate((toggle, at) => toggle.contains(document.elementFromPoint(...at)), middle));
  await page.touchscreen.tap(...middle);
  assert.equal(await sheets.count(), 0);
  // What was done on the last page is said here too, and however long that is, its Undo is in the window.
  task.title = 'Wrong date format in the archive for right-to-left languages';
  await page.goto(new URL('/backlog', origin).href);
  await page.getByRole('button', { name: 'More for ' + task.title }).tap();
  await sheets.getByRole('button', { name: 'Mark done' }).tap();
  await page.getByRole('button', { name: 'Projects' }).tap();
  await page.getByRole('link', { name: 'Chats' }).tap();
  await page.getByRole('heading', { name: 'Chats' }).waitFor();
  const undo = await page.getByRole('button', { name: 'Undo' }).locator('visible=true').boundingBox();
  assert.ok(undo.x + undo.width <= 390, JSON.stringify(undo));
});

test('what Chats opened is held by nothing else, gives the focus back and does not return with the page', chromiumTest, async t => {
  const room = { id: 'general', name: 'General', unread: 0, latest: 2, revision: 1 };
  const base = { author: 'ben', room: room.id, mentions: [], reactions: {}, createdAt: new Date().toISOString() };
  const messages = [{ ...base, id: 1, text: 'The cross is small' }, { ...base, id: 2, author: 'rae', text: '', task: 'u-1' }];
  let answer;
  const { page } = await chatsPage(t, async body => {
    if (body.action === 'list') return { rooms: [room] };
    if (body.action === 'history') return { messages, older: false, newer: false };
    if (body.action === 'search') return { messages: [], older: false, newer: false };
    if (body.action === 'save') return { ok: true };
    if (body.action === 'send') { await new Promise(done => { answer = done; }); return { message: { ...base, id: 3, text: body.text } }; }
  }, chatTasks);
  await page.goto(new URL('/chats?room=general', origin).href);
  const opened = page.getByRole('dialog'), input = page.getByRole('textbox', { name: 'Message #General' }), said = page.locator('[data-message="1"]');
  const focused = () => page.evaluate(() => document.activeElement.ariaLabel);
  for (const width of [1280, 760]) {
    await page.setViewportSize({ width, height: 844 });
    await page.getByRole('button', { name: 'Search this chat' }).click();
    await opened.getByRole('button', { name: 'Close search' }).click();
    // The message is still on its way to the server.
    await input.fill('On my way');
    await input.press('Enter');
    await page.locator('.o-chat-message[data-busy]').waitFor();
    await page.getByRole('button', { name: 'New channel' }).click();
    await page.waitForFunction(() => document.activeElement.ariaLabel === 'Channel name');
    // A typed name gives way to the cross of a sheet. Elsewhere it stays until Cancel, and the dialog says why.
    await page.keyboard.type('design');
    if (width > 760) {
      await page.keyboard.press('Escape');
      await page.getByText('Unsaved changes here').locator('visible=true').waitFor();
      assert.equal(await opened.getByRole('textbox').inputValue(), 'design');
    }
    await opened.getByRole('button', { name: width > 760 ? 'Cancel' : 'Close', exact: true }).click();
    await opened.waitFor({ state: 'detached' });
    assert.equal(await focused(), 'New channel', `at ${width}px`);
    answer();
    await page.locator('.o-chat-message[data-busy]').waitFor({ state: 'detached' });
  }
  // On a computer what is typed right away goes to the list, in a narrow window too.
  await page.getByRole('button', { name: 'New direct message' }).click();
  await page.waitForFunction(() => document.activeElement.ariaLabel === 'Find a teammate');
  await page.keyboard.press('Escape');
  await opened.waitFor({ state: 'detached' });
  // Beside the message in a narrow window its reactions are in the one sheet that names it.
  await said.hover();
  await said.getByRole('button', { name: 'Add reaction' }).click();
  await page.getByRole('dialog', { name: 'Ben: The cross is small' }).getByRole('button', { name: 'Create task' }).waitFor();
  // Closed in a wide one, it leaves the focus at its message.
  await page.setViewportSize({ width: 1280, height: 844 });
  await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
  await page.keyboard.press('Escape');
  await opened.waitFor({ state: 'detached' });
  assert.ok(await said.evaluate(e => e.contains(document.activeElement)));
  // The button that saves a message changes its name and keeps the focus.
  await said.hover();
  await said.getByRole('button', { name: 'Save message' }).click();
  await said.getByRole('button', { name: 'Remove from saved' }).waitFor();
  assert.equal(await focused(), 'Remove from saved');
  await page.getByRole('link', { name: /One header/ }).click();
  await page.getByRole('tab', { name: /Discussion/ }).waitFor();
  await page.goBack();
  await said.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Create task' }).click();
  await opened.getByRole('textbox', { name: 'Task title' }).waitFor();
  await page.goForward();
  await opened.waitFor({ state: 'detached' });
  await page.goBack();
  await input.waitFor();
  assert.equal(await opened.count(), 0);
});

test('work that waits on a person leads its project and keeps its own icon', chromiumTest, async t => {
  const items = ['In progress', 'In review', 'Done', 'Needs decision', 'Awaiting release'].map((status, i) => ({
    id: 'Q-' + i, uuid: 'sample-' + i, project: 'personal', status, kind: 'task', bucket: 'work',
    title: status + ' task', description: '', comments: [], plan: 'Now',
    priority: i === 4 ? { value: 2, name: 'High' } : i === 0 ? { value: 0, name: 'No priority' } : null,
  }));
  const page = await projectsPage(t, {
    items, projects: [{ id: 'personal', name: 'Studio' }], people: [], workspaces: {}, projectAliases: {},
  });
  await page.goto(origin);
  const rows = page.locator('.o-page .o-row');
  await rows.first().waitFor();
  assert.deepEqual(await page.locator('.o-section h2').allInnerTexts(), ['Waiting on you\n2', 'In progress\n1']);
  assert.deepEqual(await rows.locator('a > span').allInnerTexts(), ['Needs decision task', 'In review task', 'In progress task']);
  await page.goto(origin + '?project=personal&tab=backlog');
  await rows.first().waitFor();
  assert.deepEqual(await rows.locator('a > span').allInnerTexts(), ['Awaiting release task']);
  await rows.locator('a').click();
  // A status this version does not know keeps its own name.
  assert.equal(await page.getByRole('button', { name: /^Status:/ }).innerText(), 'Awaiting release');
  await page.goto(origin + '?item=sample-1');
  await page.locator('.o-beside').getByRole('button', { name: 'Status: In review' }).waitFor();
  await page.setViewportSize({ width: 360, height: 900 });
  await page.locator('.o-lead').getByRole('button', { name: 'Status: In review' }).click();
  await page.getByRole('button', { name: 'Duplicate', pressed: false }).waitFor();
  assert.ok(await page.getByRole('dialog', { name: 'Status' }).evaluate(list => {
    const box = list.getBoundingClientRect();
    return list.scrollHeight <= list.clientHeight && box.left >= 0 && box.right <= innerWidth && box.top >= 0 && box.bottom <= innerHeight;
  }));
});

test('the search shortcut still opens search after a status menu was used', chromiumTest, async t => {
  const page = await projectsPage(t, {
    items: [{ id: 'Q-1', uuid: 'sample', project: 'personal', status: 'To do', kind: 'task', bucket: 'work', title: 'Sample', description: '', comments: [] }],
    projects: [{ id: 'personal', name: 'Studio' }], people: [], workspaces: {}, projectAliases: {},
  });
  await page.goto(origin + '?item=sample');
  await page.getByRole('button', { name: 'Status: To do' }).click();
  const paused = page.getByRole('menuitemradio', { name: 'Paused' });
  await paused.waitFor();
  const search = page.getByRole('searchbox', { name: 'Search projects' });
  // While the menu is open the shortcut leaves it alone.
  await page.keyboard.press('ControlOrMeta+k');
  assert.equal(await search.count(), 0);
  assert.ok(await paused.isVisible());
  await page.keyboard.press('Escape');
  await paused.waitFor({ state: 'hidden' });
  await page.keyboard.press('ControlOrMeta+k');
  await search.waitFor();
});

test('subtasks fold into their main task, which counts every level and lists the open ones', chromiumTest, async t => {
  const record = (id, title, extra = {}) => ({ id, uuid: 'u-' + id, title, project: 'personal', kind: 'task', bucket: 'work',
    status: 'To do', assignee: 'Rae', description: '', comments: [], plan: 'Now', ...extra });
  const items = [
    record('S-1', 'Main task'),
    record('S-2', 'Open part', { parentId: 'S-1' }),
    record('S-3', 'Finished part', { parentId: 'S-1', status: 'Done' }),
    record('S-4', 'Deeper part', { parentId: 'S-2' }),
    record('S-5', 'Decision part', { parentId: 'S-1', status: 'Needs decision' }),
    record('S-6', 'Unassigned part', { parentId: 'S-1', assignee: undefined }),
    record('S-7', 'Part for Sam', { parentId: 'S-1', assignee: 'Sam' }),
    record('S-8', 'Closed main', { status: 'Done' }),
    record('S-9', 'Left open', { parentId: 'S-8' }),
    record('S-10', 'Loop one', { parentId: 'S-11' }),
    record('S-11', 'Loop two', { parentId: 'S-10' }),
  ];
  const page = await projectsPage(t, {
    items, projects: [{ id: 'personal', name: 'Studio' }], people: ['Rae', 'Sam'], workspaces: {}, projectAliases: {},
  });
  await page.goto(origin + '?project=personal&tab=backlog');
  const titles = page.locator('.o-page .o-row > a > span');
  await titles.first().waitFor();
  assert.deepEqual((await titles.allInnerTexts()).sort(), ['Left open', 'Loop one', 'Loop two', 'Main task', 'Part for Sam']);
  const progress = page.getByRole('button', { name: '1 of 6 subtasks done' });
  assert.equal(await progress.innerText(), '1/6');
  await progress.click();
  const lines = page.locator('.subtasks .option');
  const names = () => lines.evaluateAll(links => links.map(link => link.querySelector('span').textContent));
  assert.deepEqual(await names(), ['Open part, To do', 'Deeper part, To do', 'Decision part, Needs decision',
    'Unassigned part, To do', 'Part for Sam, To do']);
  await page.getByRole('button', { name: '1 done' }).click();
  assert.equal((await names()).at(-1), 'Finished part, Done');
  await lines.first().click();
  await page.waitForURL('**/local/task/S-2/open-part');
  assert.equal(await page.locator('.o-part').innerText(), 'Part of Main task');
  await page.locator('.o-part').click();
  await page.waitForURL('**/local/task/S-1/main-task');
  // As the window narrows the list stays, and then gives the focus to the button that stands there now.
  await page.goto(origin + '?project=personal&tab=backlog');
  await progress.click();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
  assert.ok(await lines.first().isVisible());
  await page.keyboard.press('Escape');
  await lines.first().waitFor({ state: 'detached' });
  assert.ok(await progress.evaluate(e => e === document.activeElement));
  // On a phone the list lies over the page, so it gives way to the subtask picked from it. The way back ends on what opened the list.
  await progress.press('Enter');
  await page.locator('.subtasks .option:focus').press('Enter');
  await page.waitForURL('**/local/task/S-2/open-part');
  await page.getByRole('dialog').waitFor({ state: 'detached' });
  await page.getByRole('button', { name: 'Back to Backlog' }).press('Enter');
  await page.locator('.o-task').waitFor({ state: 'detached' });
  assert.ok(await progress.evaluate(e => e === document.activeElement));
  await page.setViewportSize({ width: 1280, height: 870 });
  await page.goto(origin + '?project=personal');
  await page.getByRole('heading', { name: 'Waiting on you' }).waitFor();
  assert.deepEqual(await titles.allInnerTexts(), ['Decision part']);
});

test('documents stand in sections a person adds, renames, orders and fills, and Undo brings one back', chromiumTest, async t => {
  const paper = (id, title, groupTitle) => ({ id, uuid: 'u-' + id, title, project: 'personal', kind: 'document', bucket: 'library', status: 'To do', description: '', comments: [], groupTitle });
  const data = { items: [paper('S-1', 'Start a site', 'Guides'), paper('S-2', 'Spring', 'Plans'), paper('S-3', 'Loose sheet')],
    projects: [{ id: 'personal', name: 'Studio', sections: ['Guides', 'Plans'] }], people: ['Rae'], workspaces: {}, projectAliases: {} };
  const page = await projectsPage(t, data);
  await page.route('**/api/projects', route => {
    if (route.request().method() !== 'POST') return route.fulfill({ json: { me: 'Rae', ...data } });
    const { action, sections, renamed = {}, uuid, changes } = route.request().postDataJSON();
    if (action === 'sections') data.projects[0].sections = sections;
    data.items = data.items.map(i => action === 'sections' ? i.groupTitle in renamed ? { ...i, groupTitle: renamed[i.groupTitle] } : i : i.uuid === uuid ? { ...i, ...changes } : i);
    return route.fulfill({ json: { id: 'personal' } });
  });
  await page.goto(origin + '?project=personal&tab=documents');
  const heads = page.locator('.o-page .o-section > h2');
  const shows = async list => {
    const now = () => page.locator('.o-page .o-section').evaluateAll(all => all.map(s => [s.querySelector('h2 > span')?.textContent, ...[...s.querySelectorAll('.o-row a > span')].map(x => x.textContent)].join(': ')));
    for (let i = 0; i < 100 && (await now()).join() !== list.join(); i++) await page.waitForTimeout(20);
    assert.deepEqual(await now(), list);
  };
  const menu = async (name, item) => { await heads.filter({ hasText: name }).hover(); await page.getByRole('button', { name: 'More for ' + name, exact: true }).click(); await page.getByRole('menuitem', { name: item, exact: true }).click(); };
  const undo = () => page.getByRole('button', { name: 'Undo' }).click();
  await shows(['Guides: Start a site', 'Plans: Spring', 'No section: Loose sheet']);

  // Its status is a rare thing to change, and shows on the document only while it says something.
  await page.getByRole('link', { name: 'Loose sheet' }).click();
  const side = page.getByRole('complementary', { name: 'Details' }), status = side.getByRole('button', { name: /^Status/ });
  await side.getByText('Studio', { exact: true }).waitFor();
  assert.equal(await status.count(), 0);
  await page.getByRole('button', { name: 'More actions' }).click();
  await page.getByRole('menuitem', { name: /^Status/ }).click();
  await page.getByRole('menuitemradio', { name: 'In review' }).click();
  await status.waitFor();
  await page.getByRole('button', { name: 'Hide details' }).click();
  await page.locator('.o-lead').getByRole('button', { name: 'Status: In review' }).waitFor();
  await page.getByRole('button', { name: 'Show details' }).click();
  await status.click();
  await page.getByRole('menuitemradio', { name: 'To do' }).click();
  await page.getByRole('button', { name: 'Back to Documents' }).click();
  await page.getByRole('link', { name: 'Loose sheet' }).press('s');
  await page.getByRole('menuitemradio', { name: 'To do', checked: true }).waitFor();
  await page.keyboard.press('Escape');

  await page.getByRole('button', { name: 'New section' }).click();
  // Until it has a name of its own nothing is made, and a name that is taken stays in the field.
  await page.keyboard.type('Plans');
  await page.keyboard.press('Enter');
  await page.getByText('There is already a section Plans').waitFor();
  assert.equal(await page.getByRole('textbox', { name: 'Section name' }).inputValue(), 'Plans');
  assert.deepEqual(data.projects[0].sections, ['Guides', 'Plans']);
  await page.getByRole('textbox', { name: 'Section name' }).fill('Rules');
  await page.keyboard.press('Enter');
  await shows(['Guides: Start a site', 'Plans: Spring', 'Rules', 'No section: Loose sheet']);
  await page.locator('.o-row', { hasText: 'Loose sheet' }).dragTo(heads.filter({ hasText: 'Rules' }));
  await shows(['Guides: Start a site', 'Plans: Spring', 'Rules: Loose sheet']);

  await menu('Rules', 'Move up');
  await shows(['Guides: Start a site', 'Rules: Loose sheet', 'Plans: Spring']);
  // Under the section above it Plans would stay where it is, so no line shows there; over that one it moves.
  const [from, over] = [await heads.filter({ hasText: 'Plans' }).boundingBox(), await page.locator('.o-section', { hasText: 'Rules' }).boundingBox()];
  await page.mouse.move(from.x + 20, from.y + 10);
  await page.mouse.down();
  await page.mouse.move(from.x + 30, from.y + 10, { steps: 3 });
  for (const [y, mark] of [[.2, 'before'], [.8, undefined], [.2, 'before']]) {
    for (const x of [30, 31]) await page.mouse.move(over.x + x, over.y + over.height * y, { steps: 3 });
    const now = () => page.evaluate(() => document.querySelector('[data-over]')?.dataset.over);
    for (let i = 0; i < 50 && await now() !== mark; i++) await page.waitForTimeout(20);
    assert.equal(await now(), mark);
  }
  await page.mouse.move(from.x + 30, from.y + 10, { steps: 3 });
  await page.mouse.up();
  await heads.filter({ hasText: 'Plans' }).dragTo(heads.filter({ hasText: 'Guides' }));
  await shows(['Plans: Spring', 'Guides: Start a site', 'Rules: Loose sheet']);

  await menu('Guides', 'Rename');
  await page.keyboard.type('Instructions');
  await page.keyboard.press('Enter');
  await shows(['Plans: Spring', 'Instructions: Start a site', 'Rules: Loose sheet']);
  await menu('Instructions', 'Delete section');
  await shows(['Plans: Spring', 'Rules: Loose sheet', 'No section: Start a site']);
  await undo();
  await shows(['Plans: Spring', 'Instructions: Start a site', 'Rules: Loose sheet']);
  assert.deepEqual(data.projects[0].sections, ['Plans', 'Instructions', 'Rules']);

  // A document filed in a new section from its menu can be taken back, and the section stays.
  await page.locator('.o-row', { hasText: 'Spring' }).hover();
  await page.getByRole('button', { name: 'More for Spring', exact: true }).click();
  await page.getByRole('menuitem', { name: 'New section' }).click();
  // The keys come faster than a person's: the menu hands the focus over once it has closed.
  await page.locator('.menu').first().waitFor({ state: 'detached' });
  await page.keyboard.type('Ideas');
  await page.keyboard.press('Enter');
  await shows(['Plans', 'Instructions: Start a site', 'Rules: Loose sheet', 'Ideas: Spring']);
  await page.getByText('Moved to Ideas').waitFor();
  await page.waitForFunction(() => document.activeElement.getAttribute('aria-label') === 'More for Ideas');
  await undo();
  await shows(['Plans: Spring', 'Instructions: Start a site', 'Rules: Loose sheet', 'Ideas']);

  await page.locator('.o-row', { hasText: 'Spring' }).hover();
  await page.getByRole('button', { name: 'More for Spring', exact: true }).click();
  await page.getByRole('menuitem', { name: /^Section/ }).hover();
  await page.getByRole('menuitemradio', { name: 'Rules' }).click();
  await shows(['Plans', 'Instructions: Start a site', 'Rules: Spring: Loose sheet', 'Ideas']);
  await page.waitForFunction(() => document.activeElement.getAttribute('aria-label') === 'More for Spring');
  await undo();
  await shows(['Plans: Spring', 'Instructions: Start a site', 'Rules: Loose sheet', 'Ideas']);

  // A menu opened while another one fades out keeps the keyboard.
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  for (const name of ['Loose sheet', 'Start a site']) {
    await page.locator('.o-row', { hasText: name }).hover();
    await page.getByRole('button', { name: 'More for ' + name, exact: true }).click();
    await page.waitForTimeout(250);
  }
  assert.ok(await page.evaluate(() => !!document.activeElement.closest('.menu')));
  await page.keyboard.press('Escape');
  await page.emulateMedia({ reducedMotion: 'reduce' });

  // A click that ends the naming still reaches what it was on.
  await menu('Ideas', 'Rename');
  await page.keyboard.type('Notes');
  await page.locator('.o-row a', { hasText: 'Loose sheet' }).click({ delay: 60 });
  await page.waitForURL(/\/doc\//);
  await page.goBack();
  await shows(['Plans: Spring', 'Instructions: Start a site', 'Rules: Loose sheet', 'Notes']);

  // Another server keeps no sections yet: the headings stay and offer nothing it would refuse.
  delete data.projects[0].sections;
  await page.reload();
  await shows(['Instructions: Start a site', 'Plans: Spring', 'Rules: Loose sheet']);
  assert.equal(await page.getByRole('button', { name: /^(More for (Plans|Rules|Instructions)|New section)$/ }).count(), 0);

  // A project with nothing in it can start with a section.
  Object.assign(data, { items: [], projects: [{ id: 'personal', name: 'Studio', sections: [] }] });
  await page.reload();
  await page.getByRole('button', { name: 'New section' }).click();
  await page.keyboard.type('Rules');
  await page.keyboard.press('Enter');
  await shows(['Rules']);
});

test('documents are dragged or stepped to their place, within a section and into another, and Undo puts them back', chromiumTest, async t => {
  const paper = (id, title, groupTitle, day) => ({ id, uuid: 'u-' + id, title, project: 'personal', kind: 'document', bucket: 'library', status: 'To do', description: '', comments: [], groupTitle, place: null, updatedAt: `2026-01-0${day}T00:00:00.000Z` });
  const data = { items: [paper('S-1', 'Alpha', 'Guides', 5), paper('S-2', 'Beta', 'Guides', 4), paper('S-3', 'Gamma', 'Guides', 3), paper('S-4', 'Delta', 'Plans', 2), paper('S-5', 'Echo', 'Plans', 1)],
    projects: [{ id: 'personal', name: 'Studio', sections: ['Guides', 'Plans', 'Rules'] }], people: ['Rae'], workspaces: {}, projectAliases: {} };
  const page = await projectsPage(t, data);
  let refuse = false, held;
  await page.route('**/api/projects', async route => {
    if (route.request().method() !== 'POST') return route.fulfill({ json: { me: 'Rae', ...data } });
    if (held) await new Promise(done => held.push(done));
    if (refuse === true || refuse === route.request().postDataJSON().action) return route.fulfill({ status: 409, json: { error: 'Not now' } });
    const { action, uuid, changes, places, sections, renamed = {} } = route.request().postDataJSON();
    if (action === 'sections') data.projects[0].sections = sections;
    data.items = data.items.map(i => action === 'sections' ? { ...i, groupTitle: renamed[i.groupTitle] ?? i.groupTitle } : action === 'documents' ? i.uuid in places ? { ...i, place: places[i.uuid] } : i : i.uuid === uuid ? { ...i, ...changes, place: null } : i);
    return route.fulfill({ json: { id: 'personal' } });
  });
  await page.goto(origin + '?project=personal&tab=documents');
  const now = () => page.locator('.o-page .o-section').evaluateAll(all => all.map(s => [...s.querySelectorAll('.o-row a > span')].map(x => x.textContent).join(' ')));
  // The page shows a change at once, and the server then holds the same.
  const stored = () => data.projects[0].sections.map(name => data.items.filter(i => i.groupTitle === name)
    .sort((a, b) => (a.place ?? -1) - (b.place ?? -1) || b.updatedAt.localeCompare(a.updatedAt)).map(i => i.title).join(' '));
  const shows = async (...list) => {
    for (const read of [now, stored]) {
      for (let i = 0; i < 100 && (await read()).join('|') !== list.join('|'); i++) await page.waitForTimeout(20);
      assert.deepEqual(await read(), list);
    }
  };
  const row = name => page.locator('.o-row', { hasText: name });
  const drag = async (name, onto, y, seen) => {
    const from = await row(name).boundingBox(), to = await onto.boundingBox();
    await page.mouse.move(from.x + 90, from.y + 20);
    await page.mouse.down();
    await page.mouse.move(from.x + 90, from.y + 30, { steps: 3 });
    // The first move over a row only enters it; the next one, a pixel on, is over it.
    for (const x of [90, 91]) await page.mouse.move(to.x + x, to.y + to.height * y, { steps: 5 });
    const marks = () => page.locator('[data-over]').evaluateAll(all => all.map(x => [x.querySelector('a > span')?.textContent ?? '', x.dataset.over]));
    // The page hears of the pointer over it a frame later.
    for (let i = 0; seen && i < 50 && (await marks()).join() !== seen.join(); i++) await page.waitForTimeout(20);
    if (seen) assert.deepEqual(await marks(), seen);
    await page.mouse.up();
    assert.equal(await page.locator('[data-over],[data-carried],.o-carried').count(), 0);
  };
  const undo = () => page.getByRole('button', { name: 'Undo' }).click();
  const menu = async (name, item) => { await row(name).hover(); await page.getByRole('button', { name: 'More for ' + name, exact: true }).click(); await page.getByRole('menuitem', { name: item, exact: true }).click(); };
  await shows('Alpha Beta Gamma', 'Delta Echo', '');

  // Of two quick moves only the last one offers its Undo: the first one's knows an older order.
  held = [];
  const sent = async () => { for (let i = 0; i < 100 && !held.length; i++) await page.waitForTimeout(20); };
  // Answers the oldest request, and with it the first of the moves waiting.
  const silent = async () => {
    await sent();
    held.shift()();
    await sent();
    await page.waitForTimeout(100);
    assert.equal(await page.getByRole('button', { name: 'Undo' }).count(), 0);
  };
  const last = () => { held.shift()(); held = undefined; };
  await menu('Alpha', 'Move down');
  await menu('Echo', 'Move up');
  await silent();
  last();
  await undo();
  await shows('Beta Alpha Gamma', 'Delta Echo', '');

  // So it is around a document its menu files in another section.
  const file = async (name, section) => {
    await row(name).hover();
    await page.getByRole('button', { name: 'More for ' + name, exact: true }).click();
    await page.getByRole('menuitem', { name: /^Section/ }).hover();
    await page.getByRole('menuitemradio', { name: section }).click();
  };
  held = [];
  await menu('Gamma', 'Move up');
  await file('Echo', 'Rules');
  await menu('Alpha', 'Move up');
  await silent();
  await silent();
  last();
  await undo();
  await shows('Beta Gamma Alpha', 'Delta', 'Echo');
  held = [];
  await menu('Gamma', 'Move up');
  await file('Echo', 'Plans');
  await silent();
  last();
  await menu('Gamma', 'Move down');
  await shows('Beta Gamma Alpha', 'Delta Echo', '');
  // An Undo of a new name keeps the order all along.
  await page.locator('.o-section > h2', { hasText: 'Guides' }).hover();
  await page.getByRole('button', { name: 'More for Guides', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Rename' }).click();
  await page.keyboard.type('How-to');
  await page.keyboard.press('Enter');
  await page.getByText('Renamed to How-to').waitFor();
  held = [];
  await undo();
  await sent();
  assert.equal((await now())[0], 'Beta Gamma Alpha');
  held.shift()();
  held = undefined;
  await menu('Alpha', 'Move up');
  await shows('Beta Alpha Gamma', 'Delta Echo', '');

  await drag('Alpha', row('Gamma'), .8, [['Gamma', 'after']]);
  await shows('Beta Gamma Alpha', 'Delta Echo', '');
  // Beside itself it would stay where it is, so nothing is offered.
  await drag('Gamma', row('Beta'), .8, []);
  await drag('Alpha', row('Delta'), .8, [['Delta', 'after']]);
  await shows('Beta Gamma', 'Delta Alpha Echo', '');
  await page.getByText('Moved to Plans').waitFor();
  await undo();
  await shows('Beta Gamma Alpha', 'Delta Echo', '');
  // The heading takes it first, and an empty section takes it whole.
  await drag('Alpha', page.locator('.o-section > h2', { hasText: 'Plans' }), .5, [['Delta', 'before']]);
  await shows('Beta Gamma', 'Alpha Delta Echo', '');
  await drag('Alpha', page.locator('.o-section', { hasText: 'Rules' }), .5, [['', 'into']]);
  await shows('Beta Gamma', 'Delta Echo', 'Alpha');

  await menu('Gamma', 'Move up');
  await shows('Gamma Beta', 'Delta Echo', 'Alpha');
  await page.waitForFunction(() => document.activeElement.getAttribute('aria-label') === 'More for Gamma');
  // A document moved by its menu, or left without its section, comes back to its place as well.
  await file('Beta', 'Plans');
  await shows('Gamma', 'Beta Delta Echo', 'Alpha');
  await page.getByText('Moved to Plans').waitFor();
  await undo();
  await shows('Gamma Beta', 'Delta Echo', 'Alpha');

  refuse = true;
  await drag('Gamma', row('Echo'), .8);
  await page.getByText('Not now').waitFor();
  await shows('Gamma Beta', 'Delta Echo', 'Alpha');
  // The section saved and the order did not, so the move can still be taken back.
  refuse = 'documents';
  await drag('Gamma', row('Echo'), .8);
  await page.getByText('Not now. Moved to Plans').waitFor();
  refuse = false;
  // Its section comes back first, its place there after it.
  const settled = page.waitForResponse(r => r.request().postData()?.includes('"action":"documents"'));
  await undo();
  await settled;
  await shows('Gamma Beta', 'Delta Echo', 'Alpha');

  // Refused after a later move has begun, it says so and leaves the Undo to that one.
  held = [];
  await drag('Gamma', row('Echo'), .8);
  await sent();
  held.shift()();
  await sent();
  await menu('Delta', 'Move down');
  refuse = 'documents';
  held.shift()();
  await page.getByText('Not now. Moved to Plans').waitFor();
  assert.equal(await page.getByRole('button', { name: 'Undo' }).count(), 0);
  refuse = false;
  await sent();
  held.shift()();
  held = undefined;
  await page.getByText('Document moved').waitFor();
  data.items = data.items.map(i => i.title === 'Gamma' ? { ...i, groupTitle: 'Guides' } : i);

  // A server from before places still files documents, and offers no order it would not keep.
  data.items = data.items.map(({ place: _, ...i }) => i);
  await page.reload();
  await row('Gamma').hover();
  await page.getByRole('button', { name: 'More for Gamma', exact: true }).click();
  assert.equal(await page.getByRole('menuitem', { name: /^Move (up|down)$/ }).count(), 0);
  await page.keyboard.press('Escape');
  await drag('Gamma', row('Echo'), .8, [['Delta', 'into']]);
  await page.getByText('Moved to Plans').waitFor();
});

test('a record only this person sees carries a lock, and who sees it changes from its menu', chromiumTest, async t => {
  const scope = 'a'.repeat(64), project = 'team:' + scope + ':p-1';
  const row = (id, title, more) => ({ id, uuid: 'u-' + id, title, project, scope, shared: true, kind: 'document', bucket: 'library', status: 'To do', description: '', comments: [], place: null, visibleTo: null, canHide: true, ...more });
  const data = { cloud: 'signed_in', items: [row('T-1', 'Server access', { visibleTo: 'me' }), row('T-2', 'Theme checklist'), row('T-3', 'Ben wrote this', { canHide: false }), row('T-4', 'Install it', { kind: 'task', bucket: 'work', visibleTo: 'me' })],
    projects: [{ id: project, name: 'Themes', scope, shared: true, members: null, sections: [] }], people: [], projectAliases: {},
    workspaces: { [scope]: { name: 'Team', version: 'v1', people: ['Rae', 'Ben'], members: [{ id: 'm-1', name: 'Rae' }, { id: 'm-2', name: 'Ben' }], memberId: 'm-1', owner: 'm-2', writer: 'Rae', avatars: {} } } };
  const page = await projectsPage(t, data);
  await page.route('**/api/projects', route => {
    if (route.request().method() !== 'POST') return route.fulfill({ json: { me: 'Rae', ...data } });
    const { uuid, changes } = route.request().postDataJSON();
    data.items = data.items.map(i => i.uuid === uuid ? { ...i, ...changes } : i);
    return route.fulfill({ json: { uuid } });
  });
  await page.goto(origin + '?project=' + project + '&tab=documents');
  const locked = async names => {
    const now = () => page.locator('.o-page .o-row:has([title="Only you can see it"]) a[aria-description="Only you can see it"]').allInnerTexts();
    for (let i = 0; i < 100 && (await now()).join() !== names.join(); i++) await page.waitForTimeout(20);
    assert.deepEqual(await now(), names);
  };
  await page.locator('.o-row').first().waitFor();
  await locked(['Server access']);
  const menu = async name => { await page.locator('.o-row', { hasText: name }).hover(); await page.getByRole('button', { name: 'More for ' + name, exact: true }).click(); };
  await menu('Theme checklist');
  await page.getByRole('menuitem', { name: 'More', exact: true }).hover();
  await page.getByRole('menuitem', { name: 'Show only to me' }).click();
  await locked(['Server access', 'Theme checklist']);
  await page.getByText('Only you see it now').waitFor();
  await page.getByRole('button', { name: 'Undo' }).click();
  await locked(['Server access']);
  // Oner Cloud says whose choice it is: a list names no creator.
  await menu('Ben wrote this');
  await page.getByRole('menuitem', { name: 'More', exact: true }).hover();
  await page.getByRole('menuitem', { name: 'Assignee' }).waitFor();
  assert.equal(await page.getByRole('menuitem', { name: /Show only to me|Show to everyone/ }).count(), 0);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');

  await page.locator('.o-row a', { hasText: 'Server access' }).click();
  const lock = page.locator('.o-beside .o-ident .o-private');
  assert.equal(await lock.innerText(), 'Only you see it');
  await lock.locator('svg').waitFor();
  await page.getByRole('button', { name: 'More actions' }).click();
  await page.getByRole('menuitem', { name: 'Show to everyone' }).click();
  await page.getByText('Everyone in the project sees it now').waitFor();
  assert.equal(await lock.count(), 0);
  assert.equal(data.items[0].visibleTo, null);
  await page.keyboard.press('ControlOrMeta+k');
  await page.getByRole('searchbox', { name: 'Search projects' }).fill('install it');
  await page.locator('#results [title="Only you can see it"]').waitFor();
});

test('Undo of a new team task or of a note made one leaves it to its member, and Redo shows it again', chromiumTest, async t => {
  const scope = 'a'.repeat(64), project = 'team:' + scope + ':p-1';
  const data = { cloud: 'signed_in', items: [], notes: [{ id: 'n-1', text: 'Call the bank', done: false, createdAt: '2026-11-01T10:00:00.000Z', scope }],
    projects: [{ id: project, name: 'Themes', scope, shared: true, members: null, sections: [] }], people: [], projectAliases: {},
    workspaces: { [scope]: { name: 'Team', version: 'v1', people: ['Rae', 'Ben'], members: [{ id: 'm-1', name: 'Rae' }, { id: 'm-2', name: 'Ben' }], memberId: 'm-1', owner: 'm-2', writer: 'Rae', avatars: {} } } };
  const page = await projectsPage(t, data);
  await page.route('**/api/projects', route => {
    if (route.request().method() !== 'POST') return route.fulfill({ json: { me: 'Rae', ...data } });
    const { action, uuid, id, title, changes, remove, add, text } = route.request().postDataJSON();
    if (action === 'create') data.items.push({ id: 'T-' + data.items.length, uuid, title, project, scope, shared: true, kind: 'task', bucket: 'work', status: 'To do', description: '', comments: [], visibleTo: null, canHide: true });
    if (action === 'edit') data.items = data.items.map(i => i.uuid === uuid ? { ...i, ...changes } : i);
    if (action === 'note' && remove) data.notes = data.notes.filter(n => n.id !== id);
    if (action === 'note' && add) data.notes.push({ id, text, done: false, createdAt: '2026-11-01T10:00:00.000Z', scope });
    return route.fulfill({ json: uuid ? { uuid } : { id } });
  });
  await page.goto(origin + '?project=' + project + '&tab=backlog');
  const button = name => page.getByRole('button', { name, exact: true });
  const seen = async (title, expected) => {
    const now = () => { const i = data.items.find(i => i.title === title); return i && [i.status, i.bucket, i.visibleTo]; };
    for (let i = 0; i < 100 && JSON.stringify(now()) !== JSON.stringify(expected); i++) await page.waitForTimeout(20);
    assert.deepEqual(now(), expected);
  };
  const back = async title => {
    await seen(title, ['To do', 'work', null]);
    await button('Undo').click();
    await seen(title, ['Canceled', 'archive', 'me']);
    await button('Redo').click();
    await seen(title, ['To do', 'work', null]);
  };
  const input = page.getByRole('textbox', { name: 'New record' });
  await input.fill('Update the guide');
  await input.press('Enter');
  await back('Update the guide');
  await button('Notes').click();
  await page.locator('.o-notes li').hover();
  await button('Make a task: Call the bank').click();
  await back('Call the bank');
});

test('work is given only to people who see it, and whoever had it keeps their name on it', chromiumTest, async t => {
  const scope = 'a'.repeat(64), [everyone, some] = ['p-1', 'p-2'].map(id => 'team:' + scope + ':' + id);
  const task = (n, project, more) => ({ id: 'T-' + n, uuid: 'u-' + n, title: 'Task ' + n, project, scope, shared: true, kind: 'task', bucket: 'work', status: 'To do', description: '', comments: [], assignee: null, visibleTo: null, ...more });
  const people = ['Rae', 'Ben', 'Kim'];
  const page = await projectsPage(t, { cloud: 'signed_in', people: [], projectAliases: {},
    items: [task(1, everyone), task(2, everyone, { visibleTo: 'me' }), task(3, some, { assignee: 'Kim' }), task(4, some, { assignee: 'Zoe' })],
    projects: [{ id: everyone, name: 'Themes', scope, shared: true, members: null }, { id: some, name: 'Contracts', scope, shared: true, members: ['m-1', 'm-2'] }],
    workspaces: { [scope]: { name: 'Team', version: 'v1', people, members: people.map((name, n) => ({ id: 'm-' + (n + 1), name })), memberId: 'm-1', owner: 'm-1', writer: 'Rae', avatars: {} } } });
  const offered = async button => {
    await button.click();
    await page.getByRole('menuitemradio', { name: 'Nobody' }).waitFor();
    // A name stands after a face with its first letter.
    return (await page.getByRole('menuitemradio').allInnerTexts()).map(text => text.split('\n').at(-1));
  };
  // Kim had hers before the project was shown to fewer. Zoe is not in the team at all.
  for (const [n, had, names] of [[1, 'Assign', people], [2, 'Assign', ['Rae']], [3, 'Assignee: Kim', ['Rae', 'Ben']], [4, 'Assignee: Outside team', ['Rae', 'Ben']]]) {
    await page.goto(new URL('/task/T-' + n, origin).href);
    assert.deepEqual(await offered(page.getByRole('button', { name: had, exact: true })), [...names, 'Nobody'], 'Task ' + n);
  }
  // Several go to those who see all of them.
  await page.goto(origin + '?tab=backlog');
  for (const n of [1, 3]) await page.getByRole('button', { name: 'Select Task ' + n }).click();
  assert.deepEqual(await offered(page.getByRole('button', { name: 'Assignee of the picked' })), ['Rae', 'Ben', 'Nobody']);
});

test('a document placed past the fold of a long section stays in sight', chromiumTest, async t => {
  const paper = (n, groupTitle) => ({ id: 'S-' + n, uuid: 'u-' + n, title: 'Paper ' + n, project: 'personal', kind: 'document', bucket: 'library', status: 'To do', description: '', comments: [], groupTitle, place: null, updatedAt: '2026-01-01T00:00:00.000Z' });
  const data = { items: [...Array.from({ length: 33 }, (_, at) => paper(at + 1, 'Guides')), paper(50, 'Plans')],
    projects: [{ id: 'personal', name: 'Studio', sections: ['Plans', 'Guides'] }], people: ['Rae'], workspaces: {}, projectAliases: {} };
  const page = await projectsPage(t, data);
  await page.route('**/api/projects', route => {
    if (route.request().method() !== 'POST') return route.fulfill({ json: { me: 'Rae', ...data } });
    const { action, uuid, changes, places } = route.request().postDataJSON();
    data.items = data.items.map(i => action === 'documents' ? i.uuid in places ? { ...i, place: places[i.uuid] } : i : i.uuid === uuid ? { ...i, ...changes, place: null } : i);
    return route.fulfill({ json: { id: 'personal' } });
  });
  await page.goto(origin + '?project=personal&tab=documents');
  const guides = page.locator('.o-section', { hasText: 'Guides' });
  const ends = async (...names) => {
    const now = () => guides.locator('.o-row a > span').evaluateAll(all => all.slice(-2).map(x => x.textContent));
    for (let i = 0; i < 100 && (await now()).join() !== names.join(); i++) await page.waitForTimeout(20);
    assert.deepEqual(await now(), names);
  };
  // Tall enough that dragging does not scroll it.
  await page.setViewportSize({ width: 1280, height: 2200 });
  await ends('Paper 29', 'Paper 30');
  await page.locator('.o-row', { hasText: 'Paper 30' }).hover();
  await page.getByRole('button', { name: 'More for Paper 30', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Move down', exact: true }).click();
  await ends('Paper 31', 'Paper 30');
  await page.waitForFunction(() => document.activeElement.getAttribute('aria-label') === 'More for Paper 30');
  await page.getByRole('button', { name: '2 more' }).waitFor();

  await page.locator('.o-row', { hasText: 'Paper 50' }).dragTo(page.locator('.o-row', { hasText: 'Paper 30' }), { targetPosition: { x: 90, y: 38 } });
  await ends('Paper 30', 'Paper 50');
  // With all of them open the list still folds.
  await page.getByRole('button', { name: '2 more' }).click();
  await page.locator('.o-row', { hasText: 'Paper 32' }).hover();
  await page.getByRole('button', { name: 'More for Paper 32', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Move down', exact: true }).click();
  await ends('Paper 33', 'Paper 32');
  await page.getByRole('button', { name: 'Show fewer' }).click();
  await ends('Paper 29', 'Paper 31');

  // Filed from its menu it stands by its date, here the last one, and is as much in sight.
  data.items = data.items.map(i => ({ ...i, place: null, groupTitle: i.id === 'S-50' ? 'Plans' : 'Guides' }));
  await page.reload();
  await ends('Paper 29', 'Paper 30');
  await page.locator('.o-row', { hasText: 'Paper 50' }).hover();
  await page.getByRole('button', { name: 'More for Paper 50', exact: true }).click();
  await page.getByRole('menuitem', { name: /^Section/ }).hover();
  await page.getByRole('menuitemradio', { name: 'Guides' }).click();
  await ends('Paper 33', 'Paper 50');
  await page.waitForFunction(() => document.activeElement.getAttribute('aria-label') === 'More for Paper 50');
  await page.getByRole('button', { name: 'Show fewer' }).click();
  await ends('Paper 29', 'Paper 30');
  // Folded, it stays so while other documents come and go.
  await page.locator('.o-row', { hasText: 'Paper 12' }).hover();
  await page.getByRole('button', { name: 'More for Paper 12', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Archive' }).click();
  await ends('Paper 30', 'Paper 31');
  await page.getByRole('button', { name: '3 more' }).waitFor();
  // A list opened later is cut as ever.
  await page.getByRole('link', { name: 'Backlog' }).or(page.getByRole('tab', { name: 'Backlog' })).first().click();
  await page.getByRole('link', { name: 'Documents' }).or(page.getByRole('tab', { name: 'Documents' })).first().click();
  await ends('Paper 30', 'Paper 31');
});

test('a task page lists its open subtasks, adds more and picks its main task', chromiumTest, async t => {
  const record = (id, title, extra = {}) => ({ id, uuid: 'u-' + id, title, project: 'personal', kind: 'task', bucket: 'work',
    status: 'To do', description: '', comments: [], ...extra });
  const items = [
    record('S-1', 'Main task', { related: ['S-20'] }),
    ...[2, 3, 4, 5, 6, 7].map(n => record('S-' + n, 'Part ' + n, { parentId: 'S-1' })),
    record('S-8', 'Finished part', { parentId: 'S-1', status: 'Done' }),
    record('S-9', 'Deeper part', { parentId: 'S-2' }),
    record('S-10', 'Other task'),
    record('S-11', 'Closed task', { status: 'Done' }),
    record('S-20', 'Linked note'),
    { ...record('S-12', 'Elsewhere'), project: 'other' },
    record('S-13', 'Only mine', { visibleTo: 'me' }),
  ];
  const page = await projectsPage(t, {
    items, projects: [{ id: 'personal', name: 'Studio' }, { id: 'other', name: 'Other' }], people: [], workspaces: {}, projectAliases: {},
  });
  const writes = [];
  let down = false;
  await page.route('**/api/projects', route => {
    if (route.request().method() !== 'POST') return route.fallback();
    if (down) return route.fulfill({ status: 500, json: { error: 'Down' } });
    const change = route.request().postDataJSON();
    writes.push(change);
    if (change.action === 'create') items.push(record('S-' + (items.length + 30), change.title, { uuid: change.uuid, parentId: change.parentId, visibleTo: change.visibleTo }));
    if (change.changes?.status) items.find(i => i.uuid === change.uuid).status = change.changes.status;
    return route.fulfill({ json: { uuid: change.uuid } });
  });
  await page.goto(origin + '?item=u-S-1');
  const section = page.locator('.subtask-list');
  assert.equal(await section.locator('h2').innerText(), 'Subtasks\n1 of 8 done');
  const names = () => section.locator('.row .name > span').allInnerTexts();
  assert.deepEqual(await names(), ['Part 2', 'Part 3', 'Part 4', 'Part 5', 'Part 6']);
  await section.getByRole('button', { name: 'Show 1 more' }).click();
  await section.getByRole('button', { name: '1 done' }).click();
  assert.deepEqual(await names(), ['Part 2', 'Part 3', 'Part 4', 'Part 5', 'Part 6', 'Part 7', 'Finished part']);
  const links = page.locator('.o-beside section', { has: page.getByRole('heading', { name: 'Links' }) }).getByRole('link');
  assert.deepEqual(await links.allInnerTexts(), ['Linked note']);
  assert.equal(await links.getAttribute('href'), '/local/task/S-20/linked-note');
  await section.getByRole('button', { name: 'Add a subtask' }).click();
  const title = section.getByRole('textbox', { name: 'New subtask' });
  await title.fill('Write the tests');
  await title.press('Enter');
  await page.waitForFunction(() => !document.querySelector('.subtask-form input').value);
  assert.ok(await title.evaluate(input => input === document.activeElement));
  assert.deepEqual(writes.map(({ action, project, kind, title, parentId }) => ({ action, project, kind, title, parentId })),
    [{ action: 'create', project: 'personal', kind: 'task', title: 'Write the tests', parentId: 'S-1' }]);

  // The keys change the subtask under the pointer, and a title that was not sent waits on the record.
  await title.blur();
  await section.locator('.row', { hasText: 'Part 3' }).hover();
  await page.keyboard.press('d');
  await page.waitForFunction(() => document.querySelector('.o-toast')?.innerText.startsWith('Done'));
  assert.deepEqual([writes.at(-1).uuid, writes.at(-1).changes], ['u-S-3', { status: 'Done' }]);
  await title.fill('Write the docs');
  await title.blur();
  // A pointer left where a subtask comes to lie as the record opens means the record, until it moves.
  const part = await section.locator('.row', { hasText: 'Part 4' }).boundingBox();
  await page.mouse.move(part.x + 90, part.y + part.height / 2);
  await page.keyboard.press('Escape');
  await title.waitFor({ state: 'detached' });
  await page.goBack();
  assert.equal(await title.inputValue(), 'Write the docs');
  for (const [name, uuid] of [['High', 'u-S-1'], ['Low', 'u-S-4']]) {
    await page.keyboard.press('p');
    await page.getByRole('menuitemradio', { name }).press('Enter');
    await page.waitForFunction(name => document.querySelector('.o-toast')?.innerText.startsWith('Priority set to ' + name), name);
    assert.deepEqual([writes.at(-1).uuid, writes.at(-1).changes], [uuid, { priority: name }]);
    await page.mouse.move(part.x + 130, part.y + part.height / 2);
  }

  // Every action for a picked task stands inside the bar, beside a count of what comes along.
  await page.goto(origin + '?tab=backlog');
  await page.getByRole('button', { name: 'Select Main task' }).click();
  const bar = page.getByRole('toolbar', { name: 'Change selected' });
  await bar.getByText('open subtasks').waitFor();
  assert.deepEqual(await bar.evaluate(e => [...e.querySelectorAll('button')].filter(b => b.getBoundingClientRect().right > e.getBoundingClientRect().right).map(b => b.ariaLabel ?? b.textContent)), []);

  await page.goto(origin + '?item=u-S-2');
  assert.equal(await page.locator('.o-part').innerText(), 'Part of Main task');
  await page.getByRole('button', { name: 'More actions' }).click();
  const main = page.getByRole('menuitem', { name: /^Main task/ });
  assert.equal(await main.locator('small').innerText(), 'Main task');
  await main.click();
  const choices = page.getByRole('menuitemradio');
  await choices.first().waitFor();
  const options = await choices.allInnerTexts();
  assert.deepEqual([options[0], options.at(-1)], ['Main task', 'No main task']);
  for (const hidden of ['Part 2', 'Deeper part', 'Closed task', 'Elsewhere', 'Finished part']) assert.ok(!options.includes(hidden), hidden);
  await page.getByLabel('Find: Main task').fill('other');
  assert.deepEqual(await choices.allInnerTexts(), ['Other task']);
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.querySelector('.o-part')?.innerText === 'Part of Other task');
  const edit = writes.at(-1);
  assert.deepEqual([edit.action, edit.changes, edit.before], ['edit', { parentId: 'S-10' }, { parentId: 'S-1' }]);

  // The first subtask turns the empty state into a list without closing the form.
  await page.goto(origin + '?item=u-S-10');
  await page.getByRole('button', { name: 'Add a subtask' }).click();
  await page.getByRole('textbox', { name: 'New subtask' }).fill('First');
  await page.keyboard.press('Enter');
  await page.locator('.subtask-list .row', { hasText: 'First' }).waitFor();
  assert.ok(await page.getByRole('textbox', { name: 'New subtask' }).evaluate(input => input === document.activeElement));
  assert.equal(writes.at(-1).visibleTo, undefined);

  // A subtask of a record that only this person sees is theirs alone too.
  await page.goto(origin + '?item=u-S-13');
  await page.getByRole('button', { name: 'Add a subtask' }).click();
  await page.getByRole('textbox', { name: 'New subtask' }).fill('Second');
  await page.keyboard.press('Enter');
  await page.locator('.subtask-list .row', { hasText: 'Second' }).getByTitle('Only you can see it').waitFor();
  for (let i = 0; i < 50 && writes.at(-1).title !== 'Second'; i++) await page.waitForTimeout(50);
  assert.deepEqual([writes.at(-1).title, writes.at(-1).visibleTo], ['Second', 'me']);
  // Not saved and taken up again from the input below, it still is.
  down = true;
  await page.getByRole('textbox', { name: 'New subtask' }).fill('Third');
  await page.keyboard.press('Enter');
  await page.getByRole('alert').filter({ hasText: '“Third” was not saved' }).waitFor();
  down = false;
  await page.getByRole('textbox', { name: 'New subtask' }).blur();
  await page.keyboard.press('Escape');
  await page.getByText('Recover a draft').click();
  await page.locator('.recovery button').click();
  assert.equal(await page.getByRole('textbox', { name: 'New record' }).inputValue(), 'Third');
  await page.getByRole('textbox', { name: 'New record' }).press('Enter');
  await page.waitForFunction(() => document.querySelector('.o-toast')?.innerText.includes('Third'));
  assert.deepEqual([writes.at(-1).title, writes.at(-1).visibleTo], ['Third', 'me']);
});

test('a private subtask that was not saved stays private with an agent picked and once its main task is shown to everyone', chromiumTest, async t => {
  const main = { id: 'S-1', uuid: 'u-S-1', title: 'Only mine', project: 'personal', kind: 'task', bucket: 'work', status: 'To do', description: '', comments: [], visibleTo: 'me' };
  const page = await projectsPage(t, { items: [main], projects: [{ id: 'personal', name: 'Studio' }, { id: 'garden', name: 'Garden' }], agents: ['claude'], people: [], workspaces: {}, projectAliases: {} });
  const writes = [], asked = [];
  let down = false, slow;
  await page.route('**/api/projects', async route => {
    if (route.request().method() !== 'POST') return route.fallback();
    if (down) { await slow; return route.fulfill({ status: 500, json: { error: 'Down' } }); }
    const { action, title, visibleTo, project, uuid } = route.request().postDataJSON();
    if (action === 'create') writes.push([title, visibleTo, project]);
    return route.fulfill({ json: { uuid } });
  });
  await page.route('**/api/agent', route => { asked.push(route.request().postDataJSON().text); return route.fulfill({ json: { plans: [] } }); });
  const field = page.getByRole('textbox', { name: 'New subtask' }), input = page.getByRole('textbox', { name: 'New record' }), lock = page.locator('.o-composer').getByTitle('Only you will see it');
  const refuse = async title => {
    main.visibleTo = 'me';
    await page.goto(origin + '?item=u-S-1');
    await page.getByRole('button', { name: 'Add a subtask' }).click();
    down = true;
    await field.fill(title);
    await field.press('Enter');
    await page.getByRole('alert').filter({ hasText: `“${title}” was not saved` }).waitFor();
    down = false;
  };
  const leave = async () => {
    await field.blur();
    await page.keyboard.press('Escape');
    await field.waitFor({ state: 'detached' });
  };
  const take = async title => {
    await page.getByText('Recover a draft').click();
    // The newest comes first.
    await page.locator('.recovery button').first().click();
    assert.equal(await page.locator('.o-composer textarea').inputValue(), title);
    // A recovered draft then leaves its old place.
    await page.waitForFunction(title => !Object.entries(localStorage).some(([key, value]) => key.includes(':copy-') && JSON.parse(value).values.text === title), title);
  };
  const recover = async title => {
    await leave();
    await take(title);
  };
  const shown = async () => {
    main.visibleTo = null;
    await Promise.all([page.waitForResponse(response => response.url().includes('/api/projects')), page.evaluate(() => dispatchEvent(new Event('focus')))]);
    await page.getByTitle('Only you can see it').first().waitFor({ state: 'detached' });
  };
  const saved = async (title, visibleTo, project = 'personal') => {
    for (let i = 0; i < 50 && !writes.length && !asked.length; i++) await page.waitForTimeout(50);
    assert.deepEqual([writes.splice(0), asked], [[[title.trim(), visibleTo, project]], []]);
    // The page has its answer once it no longer holds the words.
    await page.waitForFunction(() => !Object.values(localStorage).some(value => value.includes('"sending"')));
  };

  // The main task is shown to everyone before the words are sent again, from the input below, from the same field, and reworded there.
  await refuse('First');
  await shown();
  await recover('First');
  await lock.waitFor();
  await input.press('Enter');
  await saved('First', 'me');
  await refuse('Second');
  await shown();
  await field.press('Enter');
  await saved('Second', 'me');
  await refuse('Third');
  await shown();
  await field.fill('Third, reworded');
  await field.press('Enter');
  await saved('Third, reworded', 'me');
  // Reworded words that wait on the record over a reload are no different.
  await refuse('Third');
  await field.fill('Third, later');
  main.visibleTo = null;
  await page.reload();
  await page.locator('.subtask-form').getByTitle('Only you will see it').waitFor();
  await field.press('Enter');
  await saved('Third, later', 'me');
  // Cleared and brought back they are too, and what is typed instead of them is not.
  const subtaskLock = page.locator('.subtask-form').getByTitle('Only you will see it');
  const clear = async box => { await box.press('ControlOrMeta+a'); await box.press('Backspace'); };
  main.visibleTo = 'me';
  await page.goto(origin + '?item=u-S-1');
  await page.getByRole('button', { name: 'Add a subtask' }).click();
  await field.pressSequentially('Back');
  await shown();
  for (let i = 0; i < 4; i++) await field.press('Backspace');
  assert.equal(await subtaskLock.count(), 0);
  await field.press('ControlOrMeta+z');
  assert.equal(await field.inputValue(), 'Back');
  await subtaskLock.waitFor();
  await clear(field);
  await field.pressSequentially('Instead');
  assert.equal(await subtaskLock.count(), 0);
  await field.press('Enter');
  await saved('Instead', undefined);
  // Nor is what is typed while the private words are refused.
  await refuse('Late');
  await shown();
  let refused;
  down = true;
  slow = new Promise(resolve => { refused = resolve; });
  await field.press('Enter');
  await field.pressSequentially('Meanwhile');
  refused();
  await page.getByRole('alert').filter({ hasText: '“Late” was not saved' }).waitFor();
  down = false;
  assert.equal(await subtaskLock.count(), 0);
  await field.press('Enter');
  await saved('Meanwhile', undefined);
  assert.equal(await field.inputValue(), 'Late');
  await field.press('Enter');
  await saved('Late', 'me');
  // Undo can put private words together with others that the field held. The whole is private.
  const undone = async box => { const before = await box.inputValue(); await box.press('ControlOrMeta+z'); const after = await box.inputValue(); assert.notEqual(after, before); return after; };
  await refuse('Held');
  await shown();
  down = true;
  slow = new Promise(resolve => { refused = resolve; });
  await field.press('Enter');
  await field.pressSequentially('Other');
  await clear(field);
  refused();
  await page.waitForFunction(() => document.querySelector('.subtask-form input').value === 'Held');
  down = false;
  const both = await undone(field);
  await subtaskLock.waitFor();
  await field.press('Enter');
  await saved(both, 'me');
  // The same words typed anew are like any other.
  await refuse('Again');
  await shown();
  await field.press('Enter');
  await saved('Again', 'me');
  await field.pressSequentially('Again');
  await field.press('Backspace');
  assert.equal(await undone(field), 'Again');
  assert.equal(await subtaskLock.count(), 0);
  await field.press('Enter');
  await saved('Again', undefined);
  // Nor does a longer title share the mark of a refused one it starts with.
  await refuse('Call');
  await shown();
  await clear(field);
  await field.pressSequentially('Calling');
  assert.equal(await subtaskLock.count(), 0);
  // Undo back to the refused words brings their mark back, and it stays as they are added to.
  await clear(field);
  for (let i = 0; i < 10 && await field.inputValue() !== 'Call'; i++) await field.press('ControlOrMeta+z');
  await field.press('End');
  await field.pressSequentially(' Bob');
  assert.equal(await field.inputValue(), 'Call Bob');
  await subtaskLock.waitFor();
  await field.press('Enter');
  await saved('Call Bob', 'me');
  await clear(field);
  await field.pressSequentially('Calling');
  await field.press('Enter');
  await saved('Calling', undefined);
  await field.press('Enter');
  await saved('Call', 'me');
  // Of two refused titles the second is offered once the first is saved, as private as it was.
  await refuse('Left');
  down = true;
  await field.fill('Right');
  await field.press('Enter');
  await page.getByRole('alert').filter({ hasText: '“Left”, “Right” were not saved' }).waitFor();
  down = false;
  await shown();
  await field.press('Enter');
  await saved('Left', 'me');
  assert.equal(await field.inputValue(), 'Right');
  await field.press('End');
  await field.pressSequentially(' away');
  await field.press('Enter');
  await saved('Right away', 'me');
  await field.press('Enter');
  await saved('Right', 'me');
  // What is typed after that is for everyone, like the task.
  await field.fill('Open');
  assert.equal(await page.locator('.subtask-form').getByTitle('Only you will see it').count(), 0);
  await field.press('Enter');
  await saved('Open', undefined);

  // With an agent picked they still go straight to their project.
  await refuse('Fourth');
  await page.goto(origin);
  await page.locator('.o-face-btn').click();
  await page.getByRole('button', { name: 'Claude' }).click();
  await refuse('Fifth');
  await recover('Fifth');
  await lock.waitFor();
  await page.locator('.o-composer textarea').press('Enter');
  await saved('Fifth', 'me');
  // Also cleared and brought back, and sent to another project.
  const area = page.locator('.o-composer textarea');
  await refuse('Cleared');
  await recover('Cleared');
  await area.press('ControlOrMeta+a');
  await area.press('Backspace');
  await lock.waitFor({ state: 'detached' });
  await area.press('ControlOrMeta+z');
  assert.equal(await area.inputValue(), 'Cleared');
  await lock.waitFor();
  await area.press('Enter');
  await saved('Cleared', 'me');
  // What is typed instead of them has no mark, also over undo and redo.
  const typed = async () => {
    await clear(area);
    await area.pressSequentially('Fresh');
    await area.press('Backspace');
    await area.press('ControlOrMeta+z');
    await area.press('ControlOrMeta+Shift+z');
    return area.inputValue();
  };
  await page.goto(origin);
  await page.locator('.o-face-btn').click();
  await page.getByRole('button', { name: /^No agent/ }).click();
  await refuse('Replaced');
  await recover('Replaced');
  const fresh = await typed();
  assert.equal(await lock.count(), 0);
  await area.press('Enter');
  await saved(fresh, undefined);
  await page.goto(origin);
  await page.locator('.o-face-btn').click();
  await page.getByRole('button', { name: 'Claude' }).click();
  await refuse('Moved');
  await recover('Moved');
  await page.locator('.o-composer').getByRole('button', { name: /^Project/ }).click();
  await page.getByRole('menuitemradio', { name: 'Garden' }).click();
  await lock.waitFor();
  await area.press('Enter');
  await saved('Moved', 'me', 'garden');
  // Undo changes the words and leaves the project that was picked.
  await refuse('Kept');
  await recover('Kept');
  await area.pressSequentially(' x');
  await page.locator('.o-composer').getByRole('button', { name: /^Project/ }).click();
  await page.getByRole('menuitemradio', { name: 'Garden' }).click();
  await area.focus();
  const kept = await undone(area);
  await lock.waitFor();
  await area.press('Enter');
  await saved(kept, 'me', 'garden');
  // Two drafts that undo puts together stay private too, with an agent picked.
  await refuse('One');
  await leave();
  await refuse('Two');
  await recover('Two');
  await clear(area);
  await take('One');
  const joined = await undone(area);
  assert.ok(joined.includes('One') && joined.includes('Two'), joined);
  await lock.waitFor();
  await area.press('Enter');
  await saved(joined, 'me');
  // An agent picked for one of them is not picked for the other.
  await refuse('Mine');
  await leave();
  await refuse('Given');
  await recover('Given');
  await clear(area);
  await take('Mine');
  await page.locator('.o-face-btn').click();
  await page.getByRole('button', { name: 'Claude' }).click();
  await lock.waitFor({ state: 'detached' });
  const mixed = await undone(area);
  assert.ok(mixed.includes('Given'), mixed);
  await lock.waitFor();
  await area.press('Enter');
  await saved(mixed, 'me');
  // Until the person picks an agent for them.
  await refuse('Sixth');
  await recover('Sixth');
  await page.goto(origin);
  await lock.waitFor();
  await page.locator('.o-face-btn').click();
  await page.getByRole('button', { name: 'Claude' }).click();
  await lock.waitFor({ state: 'detached' });
  const tell = page.getByRole('textbox', { name: 'Tell Claude what needs doing' });
  await tell.press('Enter');
  for (let i = 0; i < 50 && !asked.length; i++) await page.waitForTimeout(50);
  assert.deepEqual(asked.splice(0), ['Sixth']);
  // What is typed anew goes to the agent as before.
  await tell.fill('Water the garden');
  assert.equal(await lock.count(), 0);
  await tell.press('Enter');
  for (let i = 0; i < 50 && !asked.length; i++) await page.waitForTimeout(50);
  assert.deepEqual(asked, ['Water the garden']);
});

test('a saved team status is the precondition of the next edit', chromiumTest, async t => {
  const scope = 'a'.repeat(64);
  const project = 'team:' + scope + ':p-aaaaaaaaaa';
  const data = {
    items: [{ id: 'Q-1', uuid: 'sample', project, scope, shared: true, title: 'Verify renewal',
      description: '', status: 'In progress', kind: 'task', bucket: 'work', comments: [] }],
    projects: [{ id: project, scope, shared: true, name: 'Studio' }], projectAliases: {}, people: [],
    workspaces: { [scope]: { name: 'Studio', version: 'test', writer: 'Alex', people: ['Alex'], avatars: {} } },
  };
  const page = await projectsPage(t, data);
  const edits = [];
  await page.route('**/api/projects', route => {
    if (route.request().method() !== 'POST') return route.fallback();
    const change = route.request().postDataJSON();
    edits.push([change.before.status, change.changes.status]);
    data.items[0].status = change.changes.status;
    return route.fulfill({ json: { uuid: 'sample', state: 'confirmed' } });
  });
  await page.goto(origin + '?item=sample&scope=' + scope);
  const picker = page.getByRole('button', { name: /^Status:/ });
  for (const [at, name] of ['Paused', 'In progress'].entries()) {
    await picker.click();
    await page.getByRole('menuitemradio', { name }).click();
    assert.equal(await picker.innerText(), name);
    for (let i = 0; i < 50 && edits.length <= at; i++) await page.waitForTimeout(20);
  }
  assert.deepEqual(edits, [['In progress', 'Paused'], ['Paused', 'In progress']]);
});

function workspaceLabelsFixture(multiple) {
  const first = 'a'.repeat(64);
  const second = 'b'.repeat(64);
  const project = (scope, workspace, name, key) => ({ id: 'team:' + scope + ':p-' + key.repeat(10), scope, shared: true, workspace, name });
  const primary = project(first, 'default', 'Studio', 'a');
  const projects = [primary, project(first, 'default', 'Library', 'c'), { id: 'personal', name: 'Personal' }];
  const workspace = (name, people) => ({ name, version: 'test', writer: 'Alex', people, avatars: {} });
  const workspaces = { [first]: workspace('default', ['Alex', 'Sam']) };
  if (multiple) {
    projects.push(project(second, 'Field', 'Studio ', 'b'));
    workspaces[second] = workspace('Field', ['Alex']);
  } else {
    projects.push({ id: 'local-library', name: 'Library' });
  }
  const items = [{ id: 'Q-1', uuid: 'sample', project: primary.id, scope: first, shared: true, title: 'Verify renewal',
    description: 'Review the receipt.', status: 'In progress', kind: 'task', bucket: 'work', assignee: 'Alex', comments: [] }];
  return { primary, data: { cloud: 'signed_in', projects, workspaces, items, people: ['Rae', 'Sam'], projectAliases: {} } };
}

test('the sidebar lists team and local projects, and a team project shows its rules for agents', chromiumTest, async t => {
  const { primary, data } = workspaceLabelsFixture(false);
  Object.assign(data.workspaces[primary.scope], { members: [{ id: 'm-1', name: 'Alex' }, { id: 'm-2', name: 'Sam' }], memberId: 'm-1' });
  Object.assign(primary, { members: ['m-1', 'm-2'], description: 'Shared studio work' });
  const page = await projectsPage(t, data);
  const asked = [];
  await page.route('**/api/workspace?*', route => {
    asked.push(new URL(route.request().url()).searchParams.get('project'));
    return route.fulfill({ json: { purpose: '', repos: [], tasks: [{ goal: 'Ship the page', repo: 'nk-o/oner', status: 'In progress' }],
      rules: [{ key: 'ask', text: 'Ask first', mandatory: false }, { key: 'tests', text: 'Run the tests', mandatory: true, roles: ['developer'], when: 'before a pull request' }] } });
  });
  // The Workspace page's old address opens every project.
  await page.goto(origin + '?view=workspace');
  const list = page.getByRole('navigation', { name: 'Projects' });
  await list.getByRole('link').first().waitFor();
  assert.equal(await page.title(), 'Today · Oner');
  assert.deepEqual(await list.getByRole('link').allTextContents(), ['All projects', 'SStudio']);
  await page.getByRole('button', { name: '3 more' }).click();
  assert.deepEqual(await page.locator('.o-switch section').evaluateAll(groups => groups.map(group =>
    [group.querySelector('h3').textContent, ...[...group.querySelectorAll('a')].map(a => a.textContent)])),
  [['Team', 'LLibrary'], ['On this computer', 'LLibrary', 'PPersonal']]);
  await page.getByRole('button', { name: 'Settings and tools' }).click();
  await page.getByRole('menuitem').first().waitFor();
  assert.deepEqual(await page.getByRole('menuitem').allTextContents(), ['Settings', 'Refresh team projects', 'Show agent activity']);
  await page.keyboard.press('Escape');

  // A project opens in place, with its rules beside it.
  await page.evaluate(() => { window.stayed = true; });
  await list.getByRole('link', { name: 'Studio' }).click();
  const side = page.getByRole('complementary', { name: 'Details' });
  await side.getByText('Shared studio work').waitFor();
  await side.getByRole('button', { name: 'Rules for agents 2' }).click();
  const rules = page.getByRole('dialog', { name: 'Rules for agents' }).locator('.rule');
  await rules.first().waitFor();
  assert.equal(await page.evaluate(() => window.stayed), true);
  assert.deepEqual(asked, [primary.id.split(':').at(-1)]);
  assert.deepEqual(await rules.allInnerTexts(),
    ['Run the tests\ndeveloper · before a pull request', 'Ask first\nAdvice']);
  await side.getByRole('button', { name: 'Agent tasks 1' }).click();
  const tasks = page.getByRole('dialog', { name: 'Agent tasks' });
  await tasks.getByText('In progress · nk-o/oner', { exact: true }).waitFor();
  assert.match(await tasks.innerText(), /Ship the page/);
  await page.keyboard.press('Escape');
  // Back on the project its rules stand at once, while they are read anew.
  await page.unroute('**/api/workspace?*');
  await page.route('**/api/workspace?*', () => {});
  await list.getByRole('link', { name: 'All projects' }).click();
  await list.getByRole('link', { name: 'Studio' }).click();
  await side.getByRole('button', { name: 'Rules for agents 2' }).waitFor();
  // Rules that could not be read say so, also when an older question is answered after that.
  const reads = [];
  await page.route('**/api/workspace?*', route => { reads.push(route); });
  await page.route('**/api/projects', route => route.request().method() === 'POST' ? route.fulfill({ json: {} }) : route.fallback());
  await list.getByRole('button', { name: '3 more' }).click();
  // One as the project opens, and one more after a save.
  const two = async () => {
    reads.length = 0;
    await page.getByRole('link', { name: 'Library' }).first().click();
    await side.getByRole('button', { name: 'Add a repository' }).click();
    await page.getByRole('textbox', { name: 'Repository' }).fill('github.com/acme/library');
    await page.keyboard.press('Enter');
    for (let i = 0; i < 50 && reads.length < 2; i++) await page.waitForTimeout(20);
    return reads;
  };
  const unread = side.getByRole('alert').filter({ hasText: 'Could not read the rules for agents' });
  for (const route of (await two()).reverse()) {
    await route.abort();
    await unread.waitFor();
    await page.waitForTimeout(60);
  }
  assert.ok(await unread.isVisible());
  // What an older question brings stands also when the newer one is still out, and when that one fails.
  await list.getByRole('link', { name: 'Studio' }).click();
  const [older, newer] = await two();
  await older.fulfill({ json: { purpose: '', repos: [], tasks: [], rules: [{ key: 'ask', text: 'Ask first', mandatory: false }] } });
  const read = side.getByRole('button', { name: 'Rules for agents 1' });
  await read.waitFor();
  await newer.abort();
  await page.waitForTimeout(60);
  assert.ok(await read.isVisible());
  await list.getByRole('link', { name: 'Studio' }).click();
  // A slow answer keeps the form from sending twice, and a refusal stands in it.
  let sent = 0, answer;
  await page.route('**/api/projects', route => {
    if (route.request().method() !== 'POST') return route.fallback();
    sent++;
    answer = () => route.fulfill({ status: 409, json: { error: 'The team changed.' } });
  });
  await side.getByRole('button', { name: 'Project settings' }).click();
  const form = side.locator('form.o-managing');
  await form.getByText('Only me', { exact: true }).click();
  await form.getByRole('button', { name: 'Save changes' }).click();
  const saving = form.getByRole('button', { name: 'Saving…' });
  await saving.waitFor();
  assert.equal(await saving.isDisabled(), true);
  await form.evaluate(form => form.requestSubmit());
  await answer();
  await form.getByRole('alert').filter({ hasText: 'The team changed.' }).waitFor();
  assert.equal(sent, 1);
  assert.ok(await form.getByRole('radio', { name: 'Only me' }).isChecked());

  for (const [cloud, action] of [['signed_out', 'Sign in for team projects'], ['expired', 'Sign in again']]) {
    const local = await projectsPage(t, { ...data, cloud, workspaces: {}, projects: data.projects.filter(p => !p.scope) });
    await local.goto(origin);
    await local.getByRole('navigation', { name: 'Projects' }).waitFor();
    const link = local.getByRole('link', { name: action, exact: true });
    assert.equal(await link.getAttribute('href'), '/settings/cloud');
  }
});

test('the sidebar lists each repository once and never passes a clone address off as a web link', chromiumTest, async t => {
  const { primary, data } = workspaceLabelsFixture(false);
  primary.links = [{ title: 'github.com/acme/studio', url: 'https://github.com/acme/studio' }];
  const page = await projectsPage(t, data);
  await page.route('**/api/workspace?*', route => route.fulfill({ json: { purpose: '', rules: [], tasks: [],
    repos: [{ repo: 'github.com/acme/studio', role: '' }, { repo: 'git@github.com:acme/site.git', role: 'Website' }] } }));
  await page.goto(origin + '?project=' + primary.id);
  const repos = page.locator('.o-beside section', { has: page.getByRole('heading', { name: 'Repositories' }) });
  await repos.getByText('Website', { exact: true }).waitFor();
  assert.equal(await repos.locator('.o-box > *').count(), 2);
  assert.equal(await repos.getByRole('link').getAttribute('href'), 'https://github.com/acme/studio');
  assert.deepEqual(await repos.locator('code').allInnerTexts(), ['git@github.com:acme/site.git']);
});

test('Projects hides the only workspace name while keeping project and person search', chromiumTest, async t => {
  const { primary, data } = workspaceLabelsFixture(false);
  const page = await projectsPage(t, data);
  await page.goto(origin + '?item=sample&scope=' + primary.scope);
  const project = page.locator('.o-beside').getByRole('button', { name: 'Project: Studio', exact: true });
  assert.equal(await project.locator('span').last().textContent(), 'Studio');

  await page.goto(origin + '?project=' + primary.id);
  await page.getByRole('button', { name: 'Project settings' }).click();
  await page.getByRole('button', { name: 'Add logo' }).click();
  await page.getByText('Shared with default', { exact: true }).waitFor();
  await page.waitForFunction(() => document.activeElement.closest('.dialog'));
  await page.keyboard.press('Escape');
  await page.locator('.o-beside').getByRole('button', { name: 'Back', exact: true }).click();
  await page.getByRole('textbox', { name: 'New record' }).fill('Sample');
  const picker = page.locator('.o-composer').getByRole('button', { name: 'Project', exact: true });
  await picker.click();
  await page.getByLabel('Find: Project').fill('default');
  const options = page.getByRole('menuitemradio');
  assert.deepEqual(await options.locator('> span:not(.check)').allTextContents(), ['Studio', 'Library · Team']);
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  await page.getByRole('searchbox', { name: 'Search projects' }).fill('default');
  const results = page.locator('#results .row');
  assert.equal(await results.count(), 4);
  assert.doesNotMatch((await results.allTextContents()).join(' '), /default/);

  await page.getByRole('searchbox', { name: 'Search projects' }).fill('Sam');
  assert.deepEqual(await results.locator('small').allTextContents(), ['Personal', 'Team']);

  await results.filter({ hasText: 'Team' }).click();
  await page.locator('[role=dialog]').waitFor({ state: 'detached' });
  assert.equal(new URL(page.url()).searchParams.get('team'), primary.scope.slice(0, 8));
  assert.equal(await page.title(), 'Sam · Today · Oner');

});

test('Projects distinguishes matching projects and people across connected workspaces', chromiumTest, async t => {
  const { primary, data } = workspaceLabelsFixture(true);
  const page = await projectsPage(t, data);
  await page.goto(origin + '?item=sample&scope=' + primary.scope);
  const project = page.locator('.o-beside').getByRole('button', { name: 'Project: Studio', exact: true });
  assert.equal(await project.locator('span').last().textContent(), 'Studio');

  await page.goto(origin);
  await page.getByRole('button', { name: '3 more' }).click();
  assert.deepEqual(await page.locator('.o-switch h3').allTextContents(), ['default', 'Field', 'On this computer']);
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  await page.getByRole('searchbox', { name: 'Search projects' }).fill('Alex');
  assert.deepEqual(await page.locator('#results section').filter({ has: page.getByRole('heading', { name: 'People' }) })
    .locator('.row small').allTextContents(), ['default', 'Field']);

  await page.locator('#results .row', { hasText: 'Alex' }).first().click();
  await page.waitForFunction(() => document.title === 'Alex · Today · Oner');
  assert.equal(new URL(page.url()).searchParams.get('team'), primary.scope.slice(0, 8));
  assert.deepEqual(await page.locator('.o-page .o-row > a > span').allInnerTexts(), ['Verify renewal']);
  const faces = page.getByRole('group', { name: 'Whose tasks' });
  await faces.getByRole('link', { name: 'Only Alex · Field' }).click();
  await page.getByText('Nothing is waiting on you').waitFor();
  assert.equal(new URL(page.url()).searchParams.get('team'), 'bbbbbbbb');
  assert.equal(await page.locator('.o-page .o-row').count(), 0);
  await faces.getByRole('link', { name: 'Only Alex · Field' }).click();
  await page.getByRole('link', { name: 'Verify renewal' }).waitFor();

  // One press lights one face, also when the account has the same name in another workspace.
  Object.assign(data, { me: 'Alex', account: { name: 'Alex', scope: primary.scope } });
  await page.goto(origin);
  await faces.getByRole('link', { name: 'Only Alex', exact: true }).click();
  await faces.locator('[aria-current]').first().waitFor();
  assert.deepEqual(await faces.locator('[aria-current]').evaluateAll(lit => lit.map(face => face.getAttribute('aria-label'))), ['Only Alex']);
});

// Each case starts from the same two questions and two tasks and keeps what the page saved.
async function deskPage(t, size, cloudUrl = 'https://app.oner.so', reducedMotion) {
  const ask = (id, text, labels) => ({ id: 'c-' + id, text, choices: labels.map(label => ({ label, status: 'To do' })), author: 'Rae', executor: 'Amp · Claude Opus 5.5', askedAt: '2026-12-01T10:00:00.000Z' });
  const item = (id, title, extra) => ({ id, uuid: 'u-' + id, project: 'personal', title, kind: 'task', bucket: 'work', status: 'To do', description: 'What it is about.', comments: [], ...extra });
  const items = [
    item('A-1', 'First question', { question: ask('A-1', 'Which one? '.repeat(80), [1, 2, 3, 4, 5, 6].map(n => `Answer ${n} `.repeat(12).trim())), updatedAt: '2026-12-01T10:00:00.000Z' }),
    item('A-3', 'Third question', { question: ask('A-3', 'And that?', ['Yes', 'No']), updatedAt: '2026-12-02T09:00:00.000Z' }),
    item('A-2', 'Second question', { question: ask('A-2', 'And this?', ['Yes', 'No']), updatedAt: '2026-12-02T10:00:00.000Z' }),
    item('B-1', 'Plain task'), item('B-2', 'Another task', { priority: { value: 1, name: 'Urgent' } }),
  ];
  const page = await projectsPage(t, { cloudUrl, items, projects: [{ id: 'personal', name: 'Studio' }], people: ['Rae', 'Sam'], workspaces: {}, projectAliases: {}, next: [], notes: [] }, reducedMotion);
  await page.setViewportSize(size);
  const writes = [];
  await page.route('**/api/projects', route => {
    if (route.request().method() !== 'POST') return route.fallback();
    const change = route.request().postDataJSON(), found = items.find(i => i.uuid === change.uuid);
    writes.push(change);
    if (change.action === 'comment') Object.assign(found, { question: null });
    if (change.action === 'edit') Object.assign(found, change.changes, 'priority' in change.changes && { priority: priorityOf(change.changes.priority) });
    return route.fulfill({ json: { uuid: change.uuid } });
  });
  return { page, writes, items };
}

test('opening a record keeps the list’s text and input in place, and hiding details applies to both pages', chromiumTest, async t => {
  const { page } = await deskPage(t, { width: 1600, height: 900 });
  await page.goto(origin + '?tab=backlog');
  const row = page.locator('.o-page .o-row a', { hasText: 'Plain task' });
  const side = page.getByRole('complementary', { name: 'Details' });
  const edges = selector => page.locator(selector).evaluate(el => {
    const { x, width } = el.getBoundingClientRect();
    return [x, width];
  });
  await side.getByRole('button', { name: 'Sort by: Priority' }).waitFor();
  const list = await edges('.o-page .o-col'), input = await edges('.o-dock');
  assert.equal(list[1], 800);
  await row.press('Enter');
  await side.getByRole('button', { name: 'Status: To do' }).waitFor();
  assert.equal(await row.isVisible(), false);
  assert.deepEqual(await edges('.o-task article h1'), list);
  assert.deepEqual(await edges('.o-dock'), input);
  await page.getByRole('button', { name: 'Hide details' }).click();
  await page.locator('.o-lead').getByRole('button', { name: 'Status: To do' }).waitFor();
  await page.keyboard.press('Escape');
  await row.waitFor();
  assert.ok(await row.evaluate(el => el === document.activeElement));
  await page.getByRole('button', { name: 'Sort and group: Priority' }).waitFor();
  await page.reload();
  await page.getByRole('button', { name: 'Show details' }).click();
  const sort = side.getByRole('button', { name: 'Sort by: Priority' });
  await sort.waitFor();
  await page.getByRole('button', { name: 'Sort and group: Priority' }).waitFor({ state: 'hidden' });

  // A window that narrows under an open list keeps the line it belongs to, now over the page.
  await sort.click();
  await page.getByRole('menu').waitFor();
  await page.setViewportSize({ width: 900, height: 900 });
  await page.locator('.o-dim').waitFor();
  await page.waitForFunction(() => document.querySelector('.menu').getBoundingClientRect().right <= innerWidth);
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => document.activeElement.getAttribute('aria-label') === 'Sort by: Priority');
});

test('what to do with a record and its Undo stay in reach on its page', chromiumTest, async t => {
  // Beside a wide list of projects a record has a narrow page in a window that is not narrow. On a phone a long id gives way to the buttons.
  for (const [width, list, id] of [[1180, 64], [900, 300], [360, 64, 'WORKSHOP24-12345']]) {
    const { page, writes, items } = await deskPage(t, { width, height: 800 });
    // An agent names itself as its work begins, long before the work is done.
    const by = async said => {
      if (width <= 760) await page.getByRole('button', { name: 'Show details' }).click();
      await page.getByText(said + ' by Amp · Claude Opus 5.5', { exact: true }).waitFor({ state: 'attached' });
      if (width <= 760) await page.keyboard.press('Escape');
    };
    Object.assign(items.find(i => i.uuid === 'u-B-1'), { executor: 'Amp · Claude Opus 5.5', ...(id && { id }) });
    await page.addInitScript(list => localStorage.setItem('oner:side', list), String(list));
    await page.goto(origin + '?item=u-B-1');
    await by('Worked on');
    // Reopen comes where Mark done was, and the second click of a double one is not for it.
    await page.getByRole('button', { name: 'Mark done' }).dblclick();
    await by('Done');
    await page.getByRole('button', { name: 'Undo' }).click();
    await page.getByRole('button', { name: 'Mark done' }).waitFor();
    await page.locator('.o-toast', { hasText: 'Undone' }).locator('visible=true').waitFor();
    assert.deepEqual(writes.map(w => w.changes.status), ['Done', 'To do'], width + ' px');
    await page.getByRole('button', { name: 'Status: To do' }).click();
    await page.getByRole(width <= 760 ? 'button' : 'menuitemradio', { name: 'To do', exact: true }).click();
    await page.getByRole('button', { name: 'More actions' }).click();
    await page.getByRole(width <= 760 ? 'button' : 'menuitem', { name: 'Copy link' }).waitFor();
  }
});

test('open notes leave the titles beside them free, with the sidebar and without it', chromiumTest, async t => {
  const { page } = await deskPage(t, { width: 1600, height: 900 });
  await page.addInitScript(() => localStorage.setItem('oner:side', '256'));
  await page.goto(origin + '?tab=backlog');
  const button = page.getByRole('button', { name: 'Notes', exact: true }), notes = page.getByRole('complementary', { name: 'Notes' }), details = page.getByRole('complementary', { name: 'Details' });
  await button.click();
  // Opened again, they go on after the words left there.
  await page.keyboard.type('Water');
  const note = page.getByRole('textbox', { name: 'New note' }), again = async () => { for (let i = 0; i < 2; i++) await button.click(); };
  await again();
  await page.keyboard.type(' the roses');
  assert.equal(await note.inputValue(), 'Water the roses');
  // Of a long text the end is in sight. A caret put before the words is still there when the person comes back to the field.
  await note.fill('Water the roses\n'.repeat(12));
  await again();
  assert.ok(await note.evaluate(e => e.scrollHeight > e.clientHeight && e.scrollTop + e.clientHeight >= e.scrollHeight - 1));
  await note.evaluate(e => e.setSelectionRange(0, 0));
  await button.focus();
  await note.focus();
  assert.equal(await note.evaluate(e => e.selectionStart), 0);
  await note.fill('');
  for (const width of [1600, 1500, 1440, 1360]) {
    await page.setViewportSize({ width, height: 900 });
    await page.waitForFunction(() => document.querySelector('.o-notes').getBoundingClientRect().right <= document.querySelector('.o-page .o-col').getBoundingClientRect().left);
  }

  // A record with room for one of the two leaves it to the sidebar, and one press swaps them.
  await page.setViewportSize({ width: 1300, height: 900 });
  await details.waitFor({ state: 'hidden' });
  await page.getByRole('link', { name: 'Plain task' }).click();
  await details.waitFor();
  await notes.waitFor({ state: 'hidden' });
  await button.click();
  await notes.waitFor();
  await details.waitFor({ state: 'hidden' });
  await button.click();
  await details.waitFor();
  await notes.waitFor({ state: 'hidden' });

  // Over a narrow page the notes lie under the actions for picked rows.
  await page.keyboard.press('Escape');
  await button.click();
  await page.getByRole('button', { name: 'Select Plain task' }).click();
  await page.setViewportSize({ width: 1000, height: 768 });
  await notes.waitFor();
  // Whether nothing lies over it, at its edges either.
  const free = locator => locator.evaluate(e => { const { x, y, width, height } = e.getBoundingClientRect(); return [[.5, .04], [.02, .5], [.98, .5], [.5, .96]].every(([h, v]) => e.contains(document.elementFromPoint(x + width * h, y + height * v))); });
  assert.ok(await free(page.getByRole('button', { name: 'Clear selection' })), 'the button is free');
  // They lie under the reason of a refusal too, and what was refused besides stands below it.
  await page.getByRole('button', { name: 'Clear selection' }).click();
  await page.getByRole('link', { name: 'Plain task' }).click();
  await page.route('**/api/**', route => route.abort());
  await page.getByRole('textbox', { name: 'Description' }).fill('Another way to say it. '.repeat(300));
  await page.getByRole('button', { name: 'Save changes' }).click();
  await page.getByRole('button', { name: 'Mark done' }).click();
  await page.locator('.o-toast[role=alert]').waitFor();
  if (!await notes.isVisible()) await button.click();
  for (const part of [page.locator('.o-task [role=alert]'), page.getByRole('button', { name: 'Copy draft' }), page.getByRole('button', { name: 'Retry' }), page.locator('.o-toast')]) assert.ok(await free(part), await part.innerText());
});

test('a record on a phone keeps the keyboard, and going back returns it to the same row', chromiumTest, async t => {
  const { page, writes } = await deskPage(t, { width: 390, height: 800 }, undefined, 'no-preference');
  const session = await page.context().newCDPSession(page);
  await session.send('Emulation.setTouchEmulationEnabled', { enabled: true });
  await page.goto(origin + '?tab=backlog');
  const row = page.locator('.o-page .o-row a', { hasText: 'Plain task' });
  const details = page.locator('.o-page .o-end', { hasText: 'Urgent' });
  await details.waitFor();
  await row.focus();
  await page.keyboard.press('Enter');
  await page.locator('.o-task .ProseMirror').waitFor();
  assert.equal(await row.isVisible(), false);
  assert.equal(await details.isVisible(), false, 'priorities and faces from the list must not show through the record');
  assert.equal(await page.getByRole('main').getByRole('textbox', { name: 'Title' }).count(), 1);
  const place = () => page.evaluate(() => !!document.activeElement.closest('.o-page, .o-bar'));
  for (let i = 0; i < 20; i++) {
    await page.keyboard.press('Tab');
    assert.equal(await place(), false, 'Tab ' + (i + 1));
  }
  assert.equal(await page.locator('h1').count(), 1);
  // Two quick presses beside the details put them away and do not go back as well.
  await page.getByRole('button', { name: 'Show details' }).click();
  await page.locator('.o-tray').dblclick({ position: { x: 25, y: 30 } });
  await page.getByRole('button', { name: 'Show details' }).waitFor();
  assert.equal(await page.locator('.o-task').count(), 1);
  // In a window that grows wide they stand beside the page, and their button hides them there.
  await page.getByRole('button', { name: 'Show details' }).click();
  await page.setViewportSize({ width: 1180, height: 820 });
  await page.locator('.o-sheet').waitFor({ state: 'detached' });
  assert.equal((await page.getByRole('complementary', { name: 'Details' }).boundingBox()).width, 312);
  await page.getByRole('button', { name: 'Hide details' }).click();
  await page.getByRole('button', { name: 'Show details' }).waitFor();
  // A second press must not pick the value now over the trigger.
  await page.setViewportSize({ width: 360, height: 540 });
  await page.getByRole('button', { name: 'Show details' }).click();
  const status = page.getByRole('complementary', { name: 'Details' }).getByRole('button', { name: 'Status: To do' }), list = page.getByRole('dialog', { name: 'Status' });
  await status.dblclick();
  await list.waitFor();
  await page.waitForFunction(() => document.querySelector('.o-sheet .menu')?.closest('.o-sheet').getBoundingClientRect().bottom === innerHeight);
  await page.mouse.click(24, 12);
  await list.waitFor({ state: 'detached' });
  assert.ok(await status.evaluate(e => e === document.activeElement));
  assert.deepEqual(writes, []);
  await page.keyboard.press('Escape');
  await page.setViewportSize({ width: 390, height: 800 });
  await page.getByRole('button', { name: 'Edit description' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Paragraph' }).waitFor();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Back to Backlog' }).click();
  await page.locator('.o-task').waitFor({ state: 'detached' });
  assert.equal(await row.evaluate(el => el === document.activeElement), true);
  assert.equal(await page.locator('h1').count(), 1);
});

for (const size of [{ width: 1440, height: 800 }, { width: 390, height: 667 }]) {
  test('every answer to a long question can be reached on the record at ' + size.width + ' px', chromiumTest, async t => {
    const { page, writes } = await deskPage(t, size);
    await page.goto(origin + '?item=u-A-1');
    const answers = page.locator('.o-task .o-replies .o-chip');
    const description = page.getByRole('textbox', { name: 'Description' });
    await answers.first().waitFor();
    await description.waitFor();
    assert.ok(await page.locator('.o-task article').evaluate(e => e.clientHeight) >= 180, 'the record keeps room to be read');
    const seen = await answers.first().evaluate(e => { const a = e.getBoundingClientRect(), box = e.closest('.o-foot').getBoundingClientRect(); return a.top >= box.top && a.bottom <= box.bottom; });
    assert.ok(seen, 'the first answer shows without scrolling at ' + size.width + ' px');
    await description.fill('A long description. '.repeat(300));
    await page.locator('.o-record').evaluate(node => node.scrollTop = 0);
    const save = page.getByRole('button', { name: 'Save changes' });
    await save.waitFor();
    assert.ok(await save.evaluate(button => button.getBoundingClientRect().bottom <= document.querySelector('.o-foot').getBoundingClientRect().top), 'answers leave room to save');
    // The line being written stays above both. In a low window, as over the keyboard of a phone, the question gives its place to it.
    for (const height of [size.height, 450]) {
      await page.setViewportSize({ ...size, height });
      await page.keyboard.type('More');
      const line = await page.evaluate(() => { const { x, top, bottom } = getSelection().getRangeAt(0).getBoundingClientRect(); return document.elementFromPoint(x - 4, (top + bottom) / 2)?.closest('.ProseMirror') ? 'free' : [x, top, bottom]; });
      assert.equal(line, 'free', height + ' px high');
    }
    // There a message leaves the answers free at the end of the record.
    const refuse = route => route.request().method() === 'POST' ? route.abort() : route.fallback(), toast = page.locator('.o-dock > .o-toast');
    await page.route('**/api/**', refuse);
    await page.getByRole('button', { name: /^Status: / }).click();
    await page.getByRole(size.width <= 760 ? 'button' : 'menuitemradio', { name: 'In progress' }).click();
    await toast.waitFor();
    await page.unroute('**/api/**', refuse);
    await page.waitForFunction(() => {
      const dock = document.querySelector('.o-dock');
      return parseFloat(getComputedStyle(dock).getPropertyValue('--stack')) === dock.offsetHeight;
    });
    const said = await toast.boundingBox();
    await page.locator('.o-record').evaluate(node => node.scrollTop = node.scrollHeight);
    const asked = await page.locator('.o-task .o-foot').boundingBox();
    assert.ok(asked.y + asked.height <= said.y, `the question ends at ${asked.y + asked.height}, the message begins at ${said.y}`);
    await toast.getByRole('button', { name: 'Close' }).click();
    await page.setViewportSize(size);
    await answers.nth(5).click();
    for (let i = 0; i < 50 && !writes.length; i++) await page.waitForTimeout(20);
    assert.match(writes[0].text, /^Answer 6/, size.width + ' px');
  });
}

test('a double click presses only what stood there at first, not what takes its place', chromiumTest, async t => {
  const { page, writes, items } = await deskPage(t, { width: 1280, height: 870 });
  await page.goto(origin);
  const answer = page.locator('.o-page .o-replies .o-chip').first();
  await answer.waitFor();
  const { x, y } = await answer.boundingBox();
  for (let i = 0; i < 2; i++) { await page.mouse.click(x + 12, y + 12); await page.waitForTimeout(150); }
  await page.waitForTimeout(500);
  assert.deepEqual(writes.map(w => w.uuid), ['u-A-2']);
  // A person who means the next question answers it a moment later.
  await answer.click();
  await page.waitForTimeout(200);
  assert.deepEqual(writes.map(w => w.uuid), ['u-A-2', 'u-A-3']);
  // Nor does it open the task that comes under the pointer as a folded list opens.
  for (let n = 0; n < 40; n++) items.push({ ...items[3], id: 'C-' + n, uuid: 'u-C-' + n, title: 'Later task ' + n });
  await page.goto(origin + '?tab=backlog');
  await page.locator('.o-page').getByRole('button', { name: / more$/ }).dblclick();
  await page.locator('.o-page').getByRole('button', { name: 'Show fewer' }).waitFor();
  assert.equal(new URL(page.url()).pathname, '/backlog');
});

for (const [where, cloudUrl, words] of [['on this computer', undefined, 'Oner isn’t answering'], ['on Oner Cloud', '', 'No connection to Oner']]) test('a change the server never took goes back and says why ' + where, chromiumTest, async t => {
  const { page } = await deskPage(t, { width: 1280, height: 870 }, cloudUrl);
  await page.goto(origin + '?item=u-B-1');
  const status = page.getByRole('button', { name: /^Status:/ });
  await status.waitFor();
  await page.route('**/api/**', route => route.abort());
  await status.click();
  await page.getByRole('menuitemradio', { name: 'In progress' }).click();
  await page.locator('.o-toast[role=alert]', { hasText: words }).waitFor();
  assert.equal(await status.innerText(), 'To do');
});

test('a phone offers every action for several picked tasks', chromiumTest, async t => {
  const { page, writes } = await deskPage(t, { width: 390, height: 800 });
  await page.goto(origin + '?tab=backlog');
  for (const title of ['Plain task', 'Another task']) await page.getByRole('button', { name: 'Select ' + title }).click();
  const bar = page.getByRole('toolbar', { name: 'Change selected' });
  for (const name of ['Done', 'Do next', 'Status of the picked', 'Priority of the picked', 'Assignee of the picked', 'Project of the picked', 'Drop', 'Clear selection']) {
    const box = await bar.getByRole('button', { name, exact: true }).boundingBox();
    assert.ok(box && box.x >= 0 && box.x + box.width <= 390 && box.y >= 0 && box.y + box.height <= 800, name);
  }
  // From the width of a tablet they stand on two lines.
  for (const width of [540, 600, 684, 700, 768]) {
    await page.setViewportSize({ width, height: 800 });
    assert.ok((await bar.boundingBox()).height < 100, width + ' px');
  }
  await page.setViewportSize({ width: 390, height: 800 });
  await bar.getByRole('button', { name: 'Priority of the picked' }).click();
  await page.getByRole('button', { name: 'High', pressed: false }).click();
  await page.waitForTimeout(200);
  assert.deepEqual(writes.map(w => w.changes.priority), ['High', 'High']);
});

test('in a narrow window a keyboard goes through a sheet as through a menu', chromiumTest, async t => {
  const { page, writes } = await deskPage(t, { width: 720, height: 800 });
  const sheet = page.getByRole('dialog'), risen = name => page.waitForFunction(name => document.activeElement.closest('.o-sheet')?.querySelector('h2').textContent === name, name);
  await page.goto(origin + '?tab=backlog');
  const changes = () => writes.map(w => w.changes);
  // A space in the middle of a typed name picks nothing.
  for (const [title, letter, name, keys] of [['Plain task', 'p', 'Priority', ['1']], ['Plain task', 'a', 'Assignee', ['s', 'a', 'Enter']], ['Another task', 's', 'Status', [...'in r', 'Enter']]]) {
    await page.locator('.o-row a', { hasText: title }).focus();
    await page.keyboard.press(letter);
    await risen(name);
    for (const key of keys) await page.keyboard.press(key);
    await sheet.waitFor({ state: 'detached' });
  }
  // A menu opened by a key starts on its first line. Right goes into the list of a line, and Left back to that line.
  await page.getByRole('button', { name: 'More for Plain task' }).press('ArrowDown');
  await risen('Plain task');
  const line = () => page.evaluate(() => document.activeElement.querySelector('span').textContent), lines = [await line()];
  for (const key of ['End', 'Home', 'ArrowDown', 'ArrowDown', 'ArrowRight', 'ArrowLeft']) {
    await page.keyboard.press(key);
    if (key === 'ArrowRight') await risen('Status');
    if (key === 'ArrowLeft') await risen('Plain task');
    lines.push(await line());
  }
  assert.deepEqual(lines, ['Do next', 'Drop', 'Do next', 'Mark done', 'Status', 'To do', 'Status']);
  // Held on, Enter presses nothing in what it opened. What is typed goes to the field that finds, and without a word there Enter picks nothing.
  for (const name of ['More', 'Plan']) {
    await page.getByRole('button', { name, exact: name === 'More' }).last().focus();
    for (let i = 0; i < 2; i++) { await page.keyboard.down('Enter'); await risen(name); }
    await page.keyboard.up('Enter');
  }
  const find = page.getByRole('searchbox', { name: 'Find: Plan' });
  await find.press('Enter');
  await find.evaluate(e => e.closest('.o-sheet').focus());
  await page.keyboard.type('Shed');
  assert.equal(await find.inputValue(), 'Shed');
  await page.keyboard.press('Enter');
  await sheet.first().waitFor({ state: 'detached' });
  assert.deepEqual(changes(), [{ priority: 'Urgent' }, { assignee: 'Sam' }, { status: 'In review' }, { plan: 'Shed' }]);
  // The keys scroll what is longer than the window, and search opens over it, over notes too.
  await page.setViewportSize({ width: 720, height: 420 });
  const scrolled = async part => {
    await page.keyboard.press('End');
    await page.waitForFunction(part => document.querySelector('.o-sheet ' + part).scrollTop > 0, part);
  };
  for (const [button, name, part] of [['Show details', 'Details', '.o-beside'], ['Notes', 'Notes']]) {
    await page.getByRole('button', { name: button, exact: true }).press('Enter');
    await risen(name);
    if (part) await scrolled(part);
    await page.keyboard.press('Control+k');
    await risen('Search projects');
    await page.keyboard.press('Escape');
  }
  await page.goto(new URL('/settings', origin).href);
  await risen('Settings');
  await scrolled('.settings-scroll');
  // A press beside with a mouse leaves the keyboard in the words that hold the sheet.
  const name = page.getByLabel('Your name');
  await name.fill('Ray');
  await page.mouse.click(360, 6);
  await page.getByText('Unsaved changes here').locator('visible=true').waitFor();
  await page.keyboard.type(' Green');
  assert.equal(await name.inputValue(), 'Ray Green');
});

test('sorting on a phone leaves its answers under the finger, and a turn keeps the place in it', chromiumTest, async t => {
  const { page, items } = await deskPage(t, { width: 375, height: 553 });
  for (const n of [4, 5, 6]) items.push({ ...items[4], id: 'B-' + n, uuid: 'u-B-' + n, title: n === 5 ? 'Show again what was typed '.repeat(6) : 'New task ' + n, bucket: 'review', ...(n > 4 && { createdAt: '2020-01-01T00:00:00.000Z' }) });
  await page.goto(origin + '?tab=backlog');
  await page.getByRole('button', { name: /new to sort/ }).click();
  const sorter = page.getByRole('dialog', { name: 'Sort new tasks' }), title = sorter.getByRole('heading', { level: 1 }), skip = sorter.getByRole('button', { name: 'Skip' });
  // The keys scroll a card taller than the window, and nothing they come to stays behind the answers.
  await page.keyboard.press('End');
  await page.waitForFunction(() => document.querySelector('.o-deal').scrollTop > 0);
  await page.keyboard.press('Home');
  await page.waitForFunction(() => !document.querySelector('.o-deal').scrollTop);
  await sorter.getByRole('button', { name: /^Drop all 2 older/ }).focus();
  assert.ok(await page.evaluate(() => document.activeElement.getBoundingClientRect().bottom <= document.querySelector('.o-deal-foot').getBoundingClientRect().top));
  // Only the first card is taller than the window and offers to drop all the old ones.
  const places = [];
  for (const left of ['3 left', '2 left', '1 left']) {
    await sorter.getByText(left).waitFor();
    places.push([await sorter.getByRole('button', { name: /^Drop all 2 older/ }).count(), (await skip.boundingBox()).y]);
    if (left !== '1 left') await skip.click();
  }
  const [[, y]] = places;
  assert.deepEqual(places, [[1, y], [0, y], [0, y]]);
  // On its side the phone still shows both the task and its answers.
  const last = await title.innerText();
  for (const [width, height] of [[667, 331], [375, 553]]) {
    await page.setViewportSize({ width, height });
    await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
    assert.deepEqual([await sorter.getByText('1 left').count(), await title.innerText()], [1, last], width + ' px');
    for (const part of [title, ...['Drop', 'Keep', 'Do next', 'Skip'].map(name => sorter.getByRole('button', { name, exact: true }))]) {
      const box = await part.boundingBox();
      assert.ok(box.y >= 0 && box.y + box.height <= height, await part.innerText() + ' at ' + width + ' px');
    }
  }
});

test('a person can comment while a question stays open, and Undo follows a change from a row', chromiumTest, async t => {
  const { page, writes } = await deskPage(t, { width: 1440, height: 870 });
  await page.goto(origin + '?item=u-A-2');
  await page.getByRole('textbox', { name: 'Comment' }).fill('Which key do you mean?');
  await page.getByRole('button', { name: 'Send comment' }).click();
  for (let i = 0; i < 50 && !writes.length; i++) await page.waitForTimeout(20);
  assert.deepEqual([writes[0].text, writes[0].answerTo], ['Which key do you mean?', undefined]);
  await page.goto(origin + '?tab=backlog');
  await page.locator('.o-row', { hasText: 'Plain task' }).hover();
  await page.getByRole('button', { name: 'More for Plain task' }).click();
  await page.getByRole('menuitem', { name: /^Priority/ }).hover();
  await page.getByRole('menuitemradio', { name: 'High' }).click();
  await page.getByRole('button', { name: 'Undo' }).click();
  for (let i = 0; i < 50 && writes.length < 3; i++) await page.waitForTimeout(20);
  assert.deepEqual(writes.slice(1).map(w => w.changes.priority), ['High', null]);
});

test('a right click changes one task or every picked one, and Undo follows a change on the card', chromiumTest, async t => {
  const { page, writes } = await deskPage(t, { width: 1280, height: 870 });
  const saved = async (count, key) => { for (let i = 0; i < 50 && writes.length < count; i++) await page.waitForTimeout(20); return writes.splice(0).map(w => [w.uuid, w.changes[key]]); };
  await page.goto(origin + '?tab=backlog');
  await page.locator('.o-row', { hasText: 'Plain task' }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: /^Status/ }).click();
  await page.getByRole('menuitemradio', { name: 'Paused' }).click();
  await page.getByRole('button', { name: 'Undo' }).click();
  assert.deepEqual(await saved(2, 'status'), [['u-B-1', 'Paused'], ['u-B-1', 'To do']]);

  for (const title of ['Plain task', 'Another task']) await page.getByRole('button', { name: 'Select ' + title }).click();
  await page.locator('.o-row', { hasText: 'Another task' }).click({ button: 'right' });
  await page.getByRole('menu', { name: '2 selected' }).getByRole('menuitem', { name: /^Assignee/ }).click();
  await page.getByRole('menuitemradio', { name: 'Sam' }).click();
  assert.deepEqual((await saved(2, 'assignee')).sort(), [['u-B-1', 'Sam'], ['u-B-2', 'Sam']]);
  await page.getByRole('toolbar', { name: 'Change selected' }).waitFor({ state: 'detached' });
  // Everything else keeps the system's menu.
  assert.ok(await page.locator('.o-tabs a').first().evaluate(e => e.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))));

  await page.goto(origin + '?item=u-B-1');
  await page.getByRole('button', { name: 'Status: To do' }).click();
  await page.getByRole('menuitemradio', { name: 'In progress' }).click();
  await page.getByRole('button', { name: 'Undo' }).click();
  assert.deepEqual(await saved(2, 'status'), [['u-B-1', 'In progress'], ['u-B-1', 'To do']]);

  // A key changes the row the keyboard is on, not one the pointer was left on, until the pointer moves again.
  await page.goto(origin + '?tab=backlog');
  const row = title => page.locator('.o-page .o-row', { hasText: title }), bar = page.getByRole('toolbar', { name: 'Change selected' });
  await row('Another task').hover();
  await row('Plain task').getByRole('link').focus();
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Tab');
  await page.keyboard.press('p');
  await page.getByRole('menuitemradio', { name: 'High' }).click();
  assert.deepEqual(await saved(1, 'priority'), [['u-B-1', 'High']]);
  await row('Another task').hover();
  await page.keyboard.press('p');
  await page.getByRole('menuitemradio', { name: 'Low' }).click();
  assert.deepEqual(await saved(1, 'priority'), [['u-B-2', 'Low']]);
  // As its list closes, the focus goes back to where it was, and the next key still changes the row under the pointer.
  await row('Plain task').getByRole('link').focus();
  await row('Another task').hover();
  for (const [name, value] of [['Rae', 'Rae'], ['Nobody', null]]) {
    await page.keyboard.press('a');
    await page.getByRole('menuitemradio', { name }).press('Enter');
    await page.getByRole('menu').waitFor({ state: 'detached' });
    assert.deepEqual(await saved(1, 'assignee'), [['u-B-2', value]]);
    // So does the window, as the person comes back to it.
    await page.keyboard.press('Alt');
    await page.evaluate(() => { dispatchEvent(new Event('blur')); document.activeElement.dispatchEvent(new FocusEvent('focusin', { bubbles: true })); });
  }
  // D does what Done in the bar does: nothing stays picked for the next change.
  for (const title of ['Plain task', 'Another task']) await page.getByRole('button', { name: 'Select ' + title }).click();
  await bar.waitFor();
  await page.keyboard.press('d');
  await bar.waitFor({ state: 'detached' });
  assert.deepEqual((await saved(2, 'status')).sort(), [['u-B-1', 'Done'], ['u-B-2', 'Done']]);
});

test('a copied link opens team work on the web, where the whole team can read it, and local work here', chromiumTest, async t => {
  const scope = 'a'.repeat(64), team = 'team:' + scope + ':p-aaaaaaaaaa';
  const item = (uuid, project, title, extra) => ({ id: uuid, uuid, project, title, kind: 'task', bucket: 'work', status: 'To do', comments: [], updatedAt: new Date().toISOString(), ...extra });
  const page = await projectsPage(t, { cloudUrl: 'https://cloud.test', people: [], projectAliases: {}, items: [item('team-1', team, 'Team task', { scope, shared: true }), item('local-1', 'personal', 'Local task')],
    projects: [{ id: team, scope, shared: true, name: 'Studio' }, { id: 'personal', name: 'Personal' }], workspaces: { [scope]: { name: 'Studio', version: 'test', writer: 'Rae', people: ['Rae'], avatars: {} } } });
  await page.addInitScript(() => { navigator.clipboard.writeText = async text => { window.copied = text; }; });
  await page.goto(origin + '?tab=backlog');
  const copied = async row => {
    await row.click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Copy link' }).click();
    await page.getByRole('menu').waitFor({ state: 'detached' });
    return page.evaluate(() => window.copied);
  };
  assert.equal(await copied(page.locator('.o-page .o-row', { hasText: 'Team task' })), 'https://cloud.test/task/team-1/team-task');
  assert.equal(await copied(page.locator('.o-page .o-row', { hasText: 'Local task' })), 'http://127.0.0.1/local/task/local-1/local-task');
  assert.equal(await copied(page.locator('.o-left [data-project]', { hasText: 'Studio' })), 'https://cloud.test/project/studio-aaaaaaaaaa');
});

test('an address names the record, opens the one it was made for and follows a new title', chromiumTest, async t => {
  const scope = 'a'.repeat(64), team = 'team:' + scope + ':p-aaaaaaaaaa';
  const item = (id, uuid, project, title, extra) => ({ id, uuid, project, title, kind: 'task', bucket: 'work', status: 'To do', comments: [], description: '', updatedAt: new Date().toISOString(), ...extra });
  const data = { cloudUrl: 'https://cloud.test', people: [], projectAliases: { 'l-bbbbbbbbbbbb': team },
    items: [item('ON-1', 'u-team', team, 'Team task', { scope, shared: true }), item('ON-1', 'u-local', 'personal', 'Local task'), item('ON-2', 'u-russian', 'personal', 'Починить вход'), item('Z-1', 'u-twin', 'personal', 'Twin'), item('Z-1', 'u-other', 'personal', 'Other twin')],
    projects: [{ id: team, scope, shared: true, name: 'Studio' }, { id: 'personal', name: 'Personal' }], workspaces: { [scope]: { name: 'Studio', version: 'test', writer: 'Rae', people: ['Rae'], avatars: {} } } };
  const page = await projectsPage(t, data);
  const asked = [];
  await page.route('**/api/projects?*record=*', route => { asked.push(new URL(route.request().url()).searchParams.get('record')); return route.fulfill({ json: { item: { ...data.items[0], description: 'Its text' } } }); });
  const heading = page.locator('.o-task h1 textarea'), at = path => page.waitForURL('http://127.0.0.1' + path);
  const opens = async (address, title, path) => {
    await page.goto('http://127.0.0.1' + address);
    await page.locator('.o-task h1:visible').waitFor();
    if (address.endsWith('#discussion')) await page.getByRole('tabpanel', { name: /Discussion/ }).getByText('No comments yet').waitFor();
    assert.equal(await heading.inputValue(), title, address);
    await at(path);
  };
  // A personal record and a team one share the id.
  await opens('/task/ON-1/old-title#discussion', 'Team task', '/task/ON-1/team-task#discussion');
  assert.equal(asked[0], 'ON-1', 'the text is asked for beside the snapshot');
  await opens('/local/task/ON-1', 'Local task', '/local/task/ON-1/local-task');
  await opens('/projects?item=u-team&scope=' + scope, 'Team task', '/task/ON-1/team-task');
  await opens('/local/task/ON-2', 'Починить вход', '/local/task/ON-2/pochinit-vkhod');
  await opens('/projects?item=u-twin', 'Twin', '/local/task/u-twin/twin');
  await page.goto('http://127.0.0.1/local/task/Z-1');
  await page.getByRole('heading', { name: 'Item unavailable' }).waitFor();
  // A project keeps its address through a new name and a move to Oner Cloud.
  for (const address of ['/projects?project=' + encodeURIComponent(team) + '&tab=backlog', '/project/former-name-aaaaaaaaaa/backlog', '/project/mine-bbbbbbbbbbbb/backlog']) {
    await page.goto('http://127.0.0.1' + address);
    await at('/project/studio-aaaaaaaaaa/backlog');
  }
  await page.locator('.o-page .o-row a', { hasText: 'Team task' }).click();
  await at('/task/ON-1/team-task');
  // Someone renames the record while its card holds unsent words: the address follows and the card stays.
  await page.getByRole('textbox', { name: 'Comment' }).fill('Unsent');
  await page.evaluate(() => { window.card = document.querySelector('.o-task'); });
  data.items = [{ ...data.items[0], title: 'New name' }, ...data.items.slice(1)];
  await page.evaluate(() => dispatchEvent(new Event('focus')));
  await at('/task/ON-1/new-name');
  assert.ok(await page.evaluate(() => window.card.isConnected));
  assert.equal(await page.getByRole('textbox', { name: 'Comment' }).inputValue(), 'Unsent');
  await page.getByRole('textbox', { name: 'Comment' }).fill('');
  await page.goBack();
  await at('/project/studio-aaaaaaaaaa/backlog');
  await page.locator('.o-task').waitFor({ state: 'detached' });
  await page.goForward();
  await at('/task/ON-1/new-name');
  await page.getByRole('button', { name: 'Back to Backlog' }).click();
  await at('/project/studio-aaaaaaaaaa/backlog');
});

test('words left on a record that is gone are still found by its address', chromiumTest, async t => {
  const item = { id: 'ON-1', uuid: 'u-1', project: 'personal', title: 'Leaving', kind: 'task', bucket: 'work', status: 'To do', comments: [], description: '' };
  const data = { people: [], projectAliases: {}, items: [item], projects: [{ id: 'personal', name: 'Personal' }], workspaces: {} };
  const page = await projectsPage(t, data);
  await page.goto('http://127.0.0.1/local/task/ON-1');
  await page.getByRole('textbox', { name: 'Comment' }).fill('Do not lose me');
  await page.evaluate(() => { location.hash = 'discussion'; });
  data.items = [];
  await page.evaluate(() => dispatchEvent(new Event('focus')));
  await page.getByRole('heading', { name: 'Item unavailable' }).waitFor();
  assert.equal(await page.getByRole('textbox', { name: 'Unsaved comment' }).inputValue(), 'Do not lose me');
  page.on('dialog', dialog => dialog.accept());
  await page.reload();
  await page.getByRole('heading', { name: 'Item unavailable' }).waitFor();
  assert.equal(await page.getByRole('textbox', { name: 'Unsaved comment' }).inputValue(), 'Do not lose me');
});

test('words typed at the old Projects address are offered on Today', chromiumTest, async t => {
  const page = await projectsPage(t, { people: [], projectAliases: {}, items: [], projects: [{ id: 'personal', name: 'Personal' }], workspaces: {} });
  await page.goto('http://127.0.0.1/');
  await page.evaluate(() => {
    const { content } = document.querySelector('meta[name=draft-profile]');
    localStorage.setItem(`oner:projects:${content}:draft:[null,null,"projects",false,"composer"]:closed-tab`, JSON.stringify({ values: { text: 'From an old tab' }, time: 1 }));
  });
  await page.reload();
  await page.getByText('Recover a draft').click();
  await page.locator('.recovery button').click();
  assert.equal(await page.getByRole('textbox', { name: 'New record' }).inputValue(), 'From an old tab');
});

test('History keeps finished work of any age', chromiumTest, async t => {
  const page = await projectsPage(t, { projects: [{ id: 'personal', name: 'Studio' }], people: [], workspaces: {}, projectAliases: {},
    items: [{ id: 'O-1', uuid: 'old', project: 'personal', title: 'Finished long ago', kind: 'task', bucket: 'work', status: 'Done', comments: [], updatedAt: '2024-03-05T10:00:00.000Z' }] });
  await page.goto(origin + '?tab=history');
  await page.locator('.o-row', { hasText: 'Finished long ago' }).waitFor();
  assert.equal(await page.locator('.o-section h2').innerText(), 'March 5, 2024');
});

test('a refusal shows beside a question without covering its answers or the page', chromiumTest, async t => {
  // Over a page this narrow open notes lie too, and in a low window there is no room above the question for them.
  for (const { notes, ...size } of [{ width: 1440, height: 900 }, { width: 1180, height: 800 }, { width: 1024, height: 800, notes: true }, { width: 761, height: 360, notes: true }, { width: 390, height: 844 }]) {
    // With the motion people see, which moves what this measures.
    const { page } = await deskPage(t, size, undefined, 'no-preference');
    await page.goto(origin + '?item=u-A-3');
    await page.locator('.o-task .o-replies .o-chip').first().waitFor();
    await page.route('**/api/**', route => route.abort());
    await page.getByRole('button', { name: 'Status: To do' }).click();
    await page.getByRole(size.width <= 760 ? 'button' : 'menuitemradio', { name: 'In progress' }).click();
    const toast = page.locator('.o-toast[role=alert]:visible');
    await toast.waitFor();
    await page.locator('.o-lead .unsaved').waitFor();
    if (notes) await page.getByRole('button', { name: 'Notes', exact: true }).click();
    await page.waitForTimeout(300);
    const wrong = await page.evaluate(() => {
      const box = e => e.getBoundingClientRect(), cross = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
      const toast = document.querySelector('.o-toast'), inner = box(toast.querySelector('button')), outer = box(toast);
      const notice = box(document.querySelector('.o-lead .unsaved'));
      return [
        inner.right > outer.right && `Close leaves the message by ${inner.right - outer.right}px`,
        [...document.querySelectorAll('.o-task .o-replies button')].some(e => cross(box(e), outer)) && 'the message covers an answer',
        (notice.left < 0 || notice.right > innerWidth) && 'the notice leaves the page',
        [...document.querySelectorAll('.o-lead button:not(.unsaved), .o-toggle')].some(e => cross(box(e), notice)) && 'the actions cover the notice',
      ].filter(Boolean);
    });
    assert.deepEqual(wrong, [], size.width + 'x' + size.height);
    // The message and the question stay above the notes, the question also once the message is gone.
    const under = () => page.evaluate(() => [...document.querySelectorAll('.o-toast:not([hidden]), .o-task .o-talk')].filter(e => {
      const { left, top, width, height } = e.getBoundingClientRect();
      return [.02, .2, .4].some(x => [.1, .5, .9].some(y => document.elementFromPoint(left + width * x, top + height * y)?.closest('.o-notes')));
    }).map(e => e.className));
    if (notes) {
      assert.deepEqual(await under(), [], size.width + 'x' + size.height);
      await toast.getByRole('button', { name: 'Close' }).click();
      assert.deepEqual(await under(), [], size.width + 'x' + size.height + ' without the message');
    }
    await page.getByRole('button', { name: 'Back to Today' }).click();
    const notice = await page.locator('.o-bar .unsaved').boundingBox();
    const tabs = await page.locator('.o-tabs').boundingBox();
    assert.ok(tabs.x + tabs.width <= notice.x || notice.y + notice.height <= tabs.y, `the tabs cover the notice at ${size.width} px`);
  }
  // Two requests that failed leave no room above the question in a low window. The message stays in reach there too.
  const { page, items } = await deskPage(t, { width: 761, height: 440 });
  await page.addInitScript(() => sessionStorage.setItem('oner:requests', JSON.stringify([1, 2].map(id => ({ job: { id, text: 'Move the picture', asks: [], done: [], failed: { text: 'Claude did not answer.' } }, accounts: [] })))));
  await page.goto(origin + '?item=u-A-3');
  await page.locator('.o-job').nth(1).waitFor();
  await page.getByRole('button', { name: 'Status: To do' }).press('Enter');
  await page.getByRole('menuitemradio', { name: 'In progress' }).click();
  await page.locator('.o-toast').getByRole('button', { name: 'Undo' }).click();
  for (let i = 0; i < 50 && items[1].status !== 'To do'; i++) await page.waitForTimeout(20);
  assert.equal(items[1].status, 'To do');
});

test('Settings on a phone stacks the sections and keeps the title clear of the cross', chromiumTest, async t => {
  const { page } = await deskPage(t, { width: 390, height: 844 });
  await page.goto(origin + '?view=settings');
  const dialog = page.getByRole('dialog', { name: 'Settings' });
  const close = dialog.getByRole('button', { name: 'Close', exact: true });
  const right = await dialog.getByRole('heading', { name: 'Settings', exact: true }).evaluate(title => {
    const range = document.createRange();
    range.selectNodeContents(title);
    return range.getBoundingClientRect().right;
  });
  const cross = await close.boundingBox();
  assert.ok(right <= cross.x && cross.x + cross.width <= 390);
  assert.equal(await dialog.getByRole('combobox', { name: 'Settings category' }).count(), 0);
  const general = await dialog.locator('[data-category=general]').boundingBox();
  const cloud = await dialog.locator('[data-category=cloud]').boundingBox();
  assert.ok(general.x === cloud.x && general.y + general.height <= cloud.y);
  const name = dialog.getByLabel('Your name');
  // A stray tap does not lose what is typed, and the sheet says why it stays. The cross leaves all the same.
  await name.fill('Unfinished');
  await page.mouse.click(20, 8);
  await dialog.getByText('Unsaved changes here').waitFor();
  assert.equal(await name.inputValue(), 'Unfinished');
  await close.click();
  await dialog.waitFor({ state: 'detached' });
  // An Undo that is still there is worth more than that.
  await page.goto(origin + '?tab=backlog');
  await page.getByRole('link', { name: 'Plain task' }).click({ button: 'right' });
  await page.getByRole('button', { name: /^Status/ }).click();
  await page.getByRole('button', { name: 'In progress', pressed: false }).click();
  await page.getByRole('button', { name: 'Undo' }).waitFor();
  await page.getByRole('button', { name: 'Projects', exact: true }).click();
  await page.getByRole('button', { name: 'Settings and tools' }).click();
  await page.getByRole('link', { name: 'Settings', exact: true }).click();
  await name.fill('Unfinished');
  await page.mouse.click(20, 8);
  await dialog.getByRole('button', { name: 'Undo' }).click();
  assert.equal(await name.inputValue(), 'Unfinished');
});

// A team page whose writes, and at first its reads of a text, wait until the test lets them go or refuses them.
async function heldPage(t) {
  const scope = 'a'.repeat(64), project = `team:${scope}:p-0123456789`;
  const record = (n, title) => ({ id: 'T-' + n, uuid: `aaaaaaaa-0000-4000-8000-00000000000${n}`, scope, shared: true, project, title, description: '', status: 'To do', kind: 'task',
    bucket: 'work', comments: [], createdAt: '2026-12-01T10:00:00.000Z', updatedAt: '2026-12-01T10:00:00.000Z' });
  const data = { me: 'Rae', cloud: 'signed_in', items: [record(1, 'Fix the cart'), record(2, 'Water the roses')], people: ['Rae'], projectAliases: {}, projects: [{ id: project, name: 'Shop', scope, shared: true }],
    workspaces: { [scope]: { name: 'Team', version: 'v1', people: ['Rae'], writer: 'Rae', avatars: {}, members: [{ id: 'm', name: 'Rae' }], memberId: 'm' } } };
  const page = await projectsPage(t, {});
  const waiting = [], texts = {}, held = { reads: true };
  await page.context().route('**/api/projects*', async route => {
    const query = new URL(route.request().url()).searchParams, body = route.request().method() === 'POST' && route.request().postDataJSON();
    if (!body && !query.has('record')) return route.fulfill({ json: data });
    const ref = query.get('record'), uuid = body ? body.uuid : (data.items.find(i => i.id === ref)?.uuid ?? ref), description = texts[uuid] ?? 'Text of ' + uuid.at(-1);
    const ok = !body && !held.reads || await new Promise(done => waiting.push(Object.assign(done, { write: !!body })));
    if (route.request().frame().page().isClosed()) return;
    if (!ok) return route.fulfill({ status: 400, json: { error: 'The shop is closed.' } });
    if (body.changes?.description) texts[uuid] = body.changes.description;
    return route.fulfill({ json: body ? { uuid } : { item: { uuid, scope, description, labels: ['Paint'], comments: [] } } });
  });
  // Answers the request that waits longest, or the longest waiting write.
  const answer = async (ok, write = false) => {
    for (let i = 0; ; i++) {
      const at = waiting.findIndex(done => !write || done.write);
      if (at >= 0) return waiting.splice(at, 1)[0](ok);
      assert.ok(i < 100, 'a request came');
      // One test closes this page and goes on in the next, so the wait is not the page's.
      await new Promise(done => setTimeout(done, 20));
    }
  };
  await page.goto(origin + '?tab=backlog');
  return { page, held, answer, row: name => page.locator('.o-page .o-row a', { hasText: name }), text: page.locator('.o-task .ProseMirror') };
}

test('a team record, a comment and a new task show before the server answers, and refused words come back', chromiumTest, async t => {
  const { page, held, answer, row, text } = await heldPage(t);
  await row('Fix the cart').click();
  assert.equal(await page.locator('.o-task h1').innerText(), 'Fix the cart');
  assert.equal(await page.getByRole('button', { name: /^Status:/ }).innerText(), 'To do');
  assert.equal(await text.count(), 0);
  // A text that did not come says so and can be asked for again.
  await answer(false);
  await page.getByText('Could not load the text.').waitFor();
  await page.getByRole('button', { name: 'Retry' }).click();
  await page.locator('.o-task').getByText('Loading text…').waitFor({ state: 'attached' });
  await answer(true);
  await text.filter({ hasText: 'Text of 1' }).waitFor();
  await page.getByRole('button', { name: 'Back to Backlog' }).click();
  await row('Fix the cart').click();
  assert.equal(await text.innerText(), 'Text of 1');
  // Text read before stays when it cannot be read anew, and the card says so.
  const stale = page.locator('.o-task').getByText('Could not check for newer text.');
  await answer(false);
  await stale.waitFor();
  assert.equal(await text.innerText(), 'Text of 1');
  await page.getByRole('button', { name: 'Retry' }).click();
  await stale.waitFor({ state: 'detached' });
  held.reads = false;
  await answer(true);

  const box = page.getByRole('textbox', { name: 'Comment' }), said = page.locator('.comment');
  await box.fill('It rounds down');
  await box.press('Enter');
  assert.match(await said.innerText(), /Rae[\s\S]*It rounds down/);
  assert.equal(await box.inputValue(), '');
  await answer(false);
  await page.locator('.o-line [role=alert]', { hasText: 'The shop is closed.' }).waitFor();
  assert.deepEqual([await said.count(), await box.inputValue()], [0, 'It rounds down']);
  // Words typed meanwhile stay, and the refused ones wait beside them.
  await box.press('Enter');
  await box.fill('Another thought');
  await answer(false);
  await said.waitFor({ state: 'detached' });
  assert.equal(await box.inputValue(), 'Another thought');
  await box.fill('');
  await page.locator('.o-line .recovery summary').click();
  await page.locator('.o-line .recovery button').click();
  assert.equal(await box.inputValue(), 'It rounds down');
  await box.fill('');

  // The same input adds something new once it is switched.
  await page.getByRole('button', { name: 'Add something new' }).click();
  const input = page.getByRole('textbox', { name: 'New record' });
  await input.fill('Paint the door');
  await input.press('Enter');
  assert.deepEqual([await input.inputValue(), await input.evaluate(el => el === document.activeElement)], ['', true]);
  await page.getByRole('button', { name: 'Back to Backlog' }).click();
  await row('Paint the door').waitFor();
  await answer(false);
  await page.locator('.o-toast', { hasText: 'The shop is closed.' }).waitFor();
  assert.deepEqual([await row('Paint the door').count(), await input.inputValue()], [0, 'Paint the door']);
});

test('refused and overtaken words stay with the person', chromiumTest, async t => {
  const { page, held, answer, row, text } = await heldPage(t);
  const add = async words => { await text.click(); await page.keyboard.press('ControlOrMeta+End'); await page.keyboard.type(words); await page.getByRole('button', { name: 'Save changes' }).click(); };
  await row('Fix the cart').click();
  await answer(true);
  await text.filter({ hasText: 'Text of 1' }).waitFor();
  const labels = page.locator('.o-beside .o-imported');
  await labels.getByRole('button', { name: '1 label', expanded: false }).click();
  await labels.getByText('Paint', { exact: true }).waitFor();
  await labels.getByRole('button', { name: '1 label', expanded: true }).click();
  // A read begun before the save answers after it with the old text.
  await page.evaluate(() => dispatchEvent(new Event('focus')));
  await add(' and more');
  await answer(true, true);
  held.reads = false;
  await answer(true);
  await page.getByText('Saved on this device').waitFor();
  assert.equal(await text.innerText(), 'Text of 1 and more');
  // Refused, the text keeps its words and the keyboard its button. A letter typed on meanwhile changes nothing.
  await add('!');
  await page.keyboard.press('d');
  assert.equal(await page.getByRole('button', { name: 'Mark done' }).count(), 1);
  await answer(false, true);
  await page.getByRole('button', { name: 'Retry' }).waitFor();
  await page.keyboard.press('Enter');
  await answer(true, true);
  await page.getByText('Saved on this device').waitFor();
  assert.equal(await text.innerText(), 'Text of 1 and more!');

  // Three titles sent in a row and refused are all still there, and the field offers them one by one.
  await page.getByRole('button', { name: 'Add a subtask' }).click();
  const title = page.getByRole('textbox', { name: 'New subtask' });
  for (const name of ['Sand', 'Prime', 'Paint']) { await title.fill(name); await title.press('Enter'); }
  for (let i = 0; i < 3; i++) await answer(false);
  await page.getByText('“Sand”, “Prime”, “Paint” were not saved. The shop is closed.').waitFor();
  assert.equal(await title.inputValue(), 'Sand');
  await title.press('Enter');
  assert.equal(await title.inputValue(), 'Prime');
  await answer(true);
  await page.getByText('“Prime”, “Paint” were not saved.').waitFor();

  // A comment refused after its card was closed and opened again does not lie under the new words.
  const box = page.getByRole('textbox', { name: 'Comment' });
  await box.fill('It rounds down');
  await box.press('Enter');
  await page.getByRole('button', { name: 'Back to Backlog' }).click();
  await row('Fix the cart').click();
  await box.fill('Another thought');
  await answer(false);
  await page.locator('.o-toast', { hasText: 'The shop is closed.' }).waitFor();
  assert.equal(await box.inputValue(), 'Another thought');
  await box.fill('');
  await page.locator('.o-line .recovery summary').click();
  await page.locator('.o-line .recovery button').click();
  assert.equal(await box.inputValue(), 'It rounds down');
});

test('words on their way or refused outlive the card and the page', chromiumTest, async t => {
  const { page: first, held, answer, row } = await heldPage(t);
  await row('Fix the cart').click();
  // The text is not here yet, and the comment shows all the same.
  await first.getByRole('textbox', { name: 'Comment' }).fill('It rounds down');
  await first.getByRole('textbox', { name: 'Comment' }).press('Enter');
  assert.match(await first.locator('.comment').innerText(), /Rae[\s\S]*It rounds down/);
  assert.equal(await first.locator('.o-line .recovery').count(), 0);
  // The tab goes before the answer comes, and the next one offers the words.
  const page = await first.context().newPage(), opened = first.url();
  await first.close();
  held.reads = false;
  await page.goto(opened);
  const box = page.getByRole('textbox', { name: 'Comment' }), kept = page.locator('.o-line .recovery');
  await kept.locator('summary').click();
  await kept.locator('button').click();
  assert.equal(await box.inputValue(), 'It rounds down');
  await box.fill('');

  await page.getByRole('tab', { name: 'Task', exact: true }).click();
  await page.getByRole('button', { name: 'Add a subtask' }).click();
  const title = page.getByRole('textbox', { name: 'New subtask' });
  await title.fill('Sand');
  await title.press('Enter');
  for (let i = 0; i < 2; i++) await answer(false, true);
  await page.getByText('“Sand” was not saved.').waitFor();
  await page.getByRole('button', { name: 'Back to Today' }).click();
  await page.locator('.o-dock .recovery summary').click();
  await page.locator('.o-dock .recovery button').click();
  assert.equal(await page.getByRole('textbox', { name: 'New record' }).inputValue(), 'Sand');
});

test('an image an agent put in a description or a comment shows as an image', chromiumTest, async t => {
  const scope = 'a'.repeat(64), project = 'team:' + scope + ':p-0123456789';
  const text = '![Preview](/files/' + 'c'.repeat(64) + '.png)';
  const data = { projects: [{ id: project, name: 'Shop', scope, shared: true }], people: [], projectAliases: {},
    workspaces: { [scope]: { name: 'Oner Cloud', version: 'v', writer: 'Rae', people: ['Rae'], members: [], avatars: {} } },
    items: [{ id: 'SHOP-1', uuid: 'sample', scope, project, shared: true, status: 'To do', kind: 'task', bucket: 'work', title: 'Layout',
      description: text, comments: [{ author: 'Rae', body: 'Done:\n' + text, createdAt: '2026-01-01T00:00:00Z' }] }] };
  const page = await projectsPage(t, data);
  await page.route('**/api/projects?*record=*', route => route.fulfill({ json: { item: data.items[0] } }));
  await page.goto(origin + '?item=sample&scope=' + scope);
  const shown = page.locator('article img[alt="Preview"]');
  await shown.first().waitFor({ state: 'attached' });
  await page.getByRole('tab', { name: /Discussion/ }).click();
  await shown.nth(1).waitFor({ state: 'attached' });
  assert.deepEqual(await shown.evaluateAll(all => all.map(img => new URL(img.src).pathname)),
    Array(2).fill('/project-media/team/' + scope + '/' + 'c'.repeat(64) + '.png'));
});
});
