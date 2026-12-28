import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { before, test } from 'node:test';
import { launch } from './let-in.mjs';
import { cookie, enter, exec, fetch, getProjects, post, projectsDir, projectsPath, seed, sourceItem, until, url } from './panel.mjs';

before(async () => enter((await exec(['--open'])).out));

test('personal records survive retries and independent edits from two tabs', async () => {
  assert.deepEqual((await getProjects()).items, []);
  const uuid = crypto.randomUUID();
  const create = { action: 'create', project: 'personal', kind: 'task', title: 'Plant a tree', uuid };
  const submit = body => post(projectsPath, { uuid, ...body });
  for (const result of await Promise.all([submit(create), submit(create)])) assert.equal(result.status, 200);
  const title = { action: 'edit', before: { title: create.title }, changes: { title: 'Plant an oak' } };
  const assign = { action: 'edit', before: { assignee: null }, changes: { assignee: 'Alex' } };
  for (const result of await Promise.all([submit(title), submit(assign)])) assert.equal(result.status, 200);
  assert.equal((await submit({ ...title, changes: { title: 'Stale' } })).status, 409);
  assert.equal((await submit({ ...title, changes: { uuid: 'bad' } })).status, 400);
  const { items } = await getProjects();
  assert.deepEqual(items.map(i => [i.id, i.title, i.assignee]), [['ON-1', 'Plant an oak', 'Alex']]);
});

test('reimport keeps local filing and both discussions without modifying the source', async () => {
  const file = seed([sourceItem]);
  const original = readFileSync(file, 'utf8');
  const submit = body => post(projectsPath, { uuid: sourceItem.uuid, ...body });
  const edit = { action: 'edit', before: { bucket: 'library', kind: 'document' }, changes: { bucket: 'review', kind: 'idea' } };
  const comment = { action: 'comment', text: 'Local note', id: crypto.randomUUID() };
  for (const action of [edit, comment, comment]) assert.equal((await submit(action)).status, 200);
  assert.equal(readFileSync(file, 'utf8'), original);
  const updatedAt = '2099-01-02T00:00:00Z';
  seed([sourceItem, { ...sourceItem, title: 'New guide', updatedAt }]);
  const items = (await getProjects()).items.filter(i => i.uuid === sourceItem.uuid);
  assert.equal(items[0].updatedAt, updatedAt);
  assert.deepEqual(items.map(i => [i.title, i.bucket, i.kind, i.comments.map(c => c.body)]),
    [['New guide', 'review', 'idea', ['Original note', 'Local note']]]);
  writeFileSync(file, '{');
  const data = await getProjects();
  assert.ok(data.warning);
  assert.equal(data.items[0].title, 'Plant an oak');
  for (const invalid of [{ comments: [null] }, { status: null }, { attachments: [null] }]) {
    seed([{ ...sourceItem, ...invalid }]);
    const recovered = await getProjects();
    assert.ok(recovered.warning);
    assert.equal(recovered.items[0].title, 'Plant an oak');
  }
});

test('local project media supports video seeking and ignores non-media and symlinks', async () => {
  const dir = join(projectsDir(), 'visual-portfolio-media');
  mkdirSync(dir, { recursive: true });
  const name = 'a'.repeat(64);
  seed([{ ...sourceItem, attachments: [{ title: 'Preview', localFile: name + '.mp4' }] }]);
  assert.equal((await getProjects()).items.find(i => i.uuid === sourceItem.uuid).attachments[0].title, 'Preview');
  writeFileSync(join(dir, name + '.mp4'), 'abcdefgh');
  symlinkSync(name + '.mp4', join(dir, name + '.jpg'));
  const load = ext => fetch(url('/project-media/personal/' + name + ext), { headers: { Range: 'bytes=2-4' } });
  const res = await load('.mp4');
  assert.equal(res.status, 206);
  assert.equal(res.headers.get('content-type'), 'video/mp4');
  assert.equal(res.headers.get('content-range'), 'bytes 2-4/8');
  assert.equal(await res.text(), 'cde');
  for (const ext of ['.jpg', '.html', '.mp4.bak']) assert.equal((await load(ext)).status, 404);
});

test('one application links project work and settings', {
  skip: !process.env.PLAYWRIGHT_CORE && 'Set PLAYWRIGHT_CORE to run Chromium',
}, async t => {
  const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE);
  const browser = await launch(chromium, cookie);
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  const external = [];
  await page.route('https://**', route => { external.push(route.request().url()); return route.abort(); });
  await page.goto(url('/'));
  await page.getByRole('button', { name: 'Settings and tools' }).click();
  await page.getByRole('menuitem', { name: 'Settings' }).click();
  await page.waitForSelector('#settings-location');
  assert.equal(await page.locator('meta[name=draft-profile]').getAttribute('content'), (await (await fetch(url('/api/panel'))).json()).panelId);
  // They open before the projects are there and stay as those come.
  let answer;
  const asked = new Promise(done => { answer = done; });
  await page.route('**/api/projects*', async route => { await asked; await route.fallback(); });
  await page.reload();
  const location = await page.waitForSelector('#settings-location');
  answer();
  await page.getByRole('heading', { name: 'Profile' }).waitFor();
  assert.ok(await location.isVisible());
  await page.unroute('**/api/projects*');
  await page.getByRole('button', { name: 'Close settings' }).click();
  // An address of a section leads to it, although what stands there loads after the page.
  await page.setViewportSize({ width: 1280, height: 420 });
  await page.goto(url('/settings/data'));
  await page.waitForFunction(() => {
    const place = document.querySelector('#settings-location');
    return place && place.getBoundingClientRect().bottom <= place.closest('.settings-scroll').getBoundingClientRect().bottom;
  });
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.getByRole('button', { name: 'Close settings' }).click();
  await page.waitForSelector('.o-composer textarea');
  assert.equal(page.url(), url('/'));
  // Moving between pages keeps the document: the page shows them from what it already loaded.
  await page.evaluate(() => { window.stayed = true; });
  await page.getByRole('navigation', { name: 'Projects' }).getByRole('link', { name: 'Personal', exact: true }).click();
  await page.waitForFunction(() => document.title === 'Personal · Today · Oner');
  assert.equal(page.url(), url('/project/personal'));
  await page.goBack();
  await page.waitForFunction(() => document.title === 'Today · Oner');
  assert.equal(await page.evaluate(() => window.stayed), true);
  assert.deepEqual(external, []);
});

test('the prompt can still be copied by hand without clipboard access', {
  skip: !process.env.PLAYWRIGHT_CORE && 'Set PLAYWRIGHT_CORE to run Chromium',
}, async t => {
  seed([{ ...sourceItem, kind: 'task', bucket: 'work' }]);
  const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE);
  const browser = await launch(chromium, cookie);
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  await page.goto(url('/local/task/TEST-42/field-guide'));
  await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { value: undefined }));
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.getByRole('button', { name: 'Choose an agent' }).click();
  await page.getByRole('menuitem', { name: 'Copy prompt for an agent' }).click();
  assert.deepEqual(errors, []);
  const manual = page.getByRole('textbox', { name: 'Copy manually' });
  assert.equal(await manual.inputValue(), 'Study TEST-42 and start implementation.\n' + page.url() + '\nhttps://example.test/guide');
  await page.keyboard.press('Escape');
  await manual.waitFor({ state: 'hidden' });
  await page.waitForFunction(() => document.activeElement.ariaLabel === 'Choose an agent');
  await page.getByRole('button', { name: 'More actions' }).click();
  await page.getByRole('menuitem', { name: 'Copy link', exact: true }).click();
  assert.deepEqual(errors, []);
  assert.equal(await manual.inputValue(), page.url());
  // All of it is selected on a phone too, and the button gets the focus back.
  await page.keyboard.press('Escape');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: 'More actions' }).click();
  await page.getByRole('button', { name: 'Copy link', exact: true }).click();
  await page.waitForFunction(() => { const {activeElement: field} = document; return field.ariaLabel === 'Copy manually' && !field.selectionStart && field.selectionEnd === field.value.length; });
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => document.activeElement.ariaLabel === 'More actions');
});

// The assignee menu offers search only for a long list of names.
const people = ['Robin', 'Alex', 'Chris', 'Dean', 'Ellis', 'Fran', 'Gail', 'Harry', 'Iris'];

test('project pages link to search results, protect drafts and copy a stable prompt', {
  skip: !process.env.PLAYWRIGHT_CORE && 'Set PLAYWRIGHT_CORE to run Chromium',
}, async t => {
  const description = 'Read about redwoods\r\n\r\n![Example](https://example.test/a.jpg)\r\n' +
    '[Field guide](https://example.test/guide)\r\n~~~js\r\nconst x = 1;\r\n~~~';
  const createdAt = new Date().toISOString();
  seed([{ ...sourceItem, kind: 'task', bucket: 'work', description, status: 'In progress',
    comments: [...sourceItem.comments, { author: 'Sam', client: 'Amp', body: 'Watered the beds' }, { author: 'Sam', client: 'Amp', executor: 'Amp · Claude Opus 5.5', body: 'Agent checklist\n\nhttps://github.com/example/app/pull/7', agentActivity: true, createdAt }] },
    { ...sourceItem, uuid: 'agent', id: 'TEST-43', title: 'Agent summary', agentActivity: true }]);
  writeFileSync(join(projectsDir(), 'roster.json'), JSON.stringify({ version: 1, people, me: 'Alex' }));
  const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE);
  const browser = await launch(chromium, cookie);
  t.after(() => browser.close());
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const external = [];
  await context.route('https://**', route => { external.push(route.request().url()); return route.abort(); });
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  await page.goto(url('/projects'));
  await page.waitForSelector('.o-composer textarea');
  await page.keyboard.press('Control+k');
  const search = page.locator('[role=dialog] input');
  await search.fill('Agent');
  assert.equal(await page.textContent('#results'), 'No matches');
  await search.fill('Sam');
  assert.equal(await page.textContent('#results'), 'No matches');
  await search.fill('redwoods guide');
  const result = page.locator('#results a');
  assert.equal(await result.getAttribute('href'), '/local/task/TEST-42/field-guide');
  await search.press('Escape');
  await page.locator('[role=dialog]').waitFor({ state: 'detached' });
  await page.keyboard.press('Control+k');
  await search.fill('Robin');
  await search.press('ArrowDown');
  await search.press('Enter');
  await page.waitForSelector('article');
  assert.equal(page.url(), url('/local/task/TEST-42/field-guide'));
  const details = page.getByRole('complementary', { name: 'Details' });
  await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { value: { writeText: async text => { window.copied = text; } } }));
  await details.getByRole('button', { name: 'Choose an agent' }).click();
  await page.getByRole('menuitem', { name: 'Copy prompt for an agent' }).click();
  await page.getByText('Prompt copied').waitFor();
  assert.equal(await page.evaluate(() => window.copied),
    'Study TEST-42 and start implementation.\n' + page.url() + '\nhttps://example.test/guide');
  const other = await context.newPage();
  await other.goto(page.url());
  const comment = page.getByRole('textbox', { name: 'Comment' });
  await comment.fill('Keep this draft');
  assert.equal(await page.getByRole('button', { name: 'Edit', exact: true }).count(), 0);
  await page.getByRole('tab', { name: /Discussion/ }).click();
  assert.equal(await page.getByText('Agent checklist').count(), 0);
  // An agent comment from before models were stored still names its owner and client.
  assert.equal(await page.locator('.comment:has-text("Watered the beds") .who').innerText(), 'Sam\nAmp');
  await page.getByRole('tab', { name: 'Task', exact: true }).click();
  await details.locator('a[href="https://github.com/example/app/pull/7"]').waitFor();
  const body = page.getByRole('textbox', { name: 'Description' });
  await body.focus();
  await page.keyboard.press('Control+Home');
  await page.keyboard.type('New ');
  await page.keyboard.press('ControlOrMeta+z');
  assert.equal(await page.inputValue('[name=description]'), description);
  assert.equal(await page.isVisible('button:text-is("Save changes")'), false);
  await page.keyboard.press('Control+Home');
  await page.keyboard.press('Shift+ArrowRight');
  const toolbar = page.getByRole('toolbar');
  await toolbar.waitFor();
  const heading = await page.locator('article h1').boundingBox();
  assert.ok((await toolbar.boundingBox()).y >= heading.y + heading.height);
  await page.getByRole('button', { name: 'Bold', exact: true }).click();
  await page.click('button:text-is("Save changes")');
  await page.waitForSelector('article [role=status]:text-is("Saved on this device")');
  const current = async () => (await getProjects()).items.find(i => i.uuid === sourceItem.uuid);
  assert.equal((await current()).description, '**R**' + description.slice(1));
  assert.equal(await body.locator('strong').textContent(), 'R');
  assert.equal(await page.locator('article .prose a').nth(1).getAttribute('href'), 'https://example.test/guide');
  await body.focus();
  await body.locator('strong').evaluate(node => window.getSelection().selectAllChildren(node));
  await page.getByRole('button', { name: 'Italic', exact: true }).click();
  assert.equal(await page.inputValue('[name=description]'), '***R***' + description.slice(1));
  assert.equal(await body.locator('strong em').textContent(), 'R');
  await body.fill('See https://example.test/guide. ((https://example.test/Redwood_(tree)!))');
  await body.press('Control+Enter');
  await page.waitForSelector('article [role=status]:text-is("Saved on this device")');
  assert.equal(await page.locator('article .prose a').nth(1).getAttribute('href'), 'https://example.test/Redwood_(tree)');
  assert.equal(await comment.inputValue(), 'Keep this draft');
  await comment.fill('');
  for (const [tab, title] of [[page, 'First draft'], [other, 'Other draft']]) {
    await tab.fill('textarea[name=title]', title);
  }
  await other.click('button:text-is("Save changes")');
  await other.waitForSelector('article [role=status]:text-is("Saved on this device")');
  await other.reload();
  await other.waitForSelector('article .prose a');
  assert.equal(await other.inputValue('textarea[name=title]'), 'Other draft');
  assert.equal(await other.textContent('article .prose a'), 'https://example.test/guide');
  await page.click('button:text-is("Save changes")');
  await page.waitForSelector('form [role=alert]:visible');
  assert.equal(await page.inputValue('textarea[name=title]'), 'First draft');
  assert.equal(await page.isVisible('a:text-is("Compare in a new tab")'), true);
  assert.equal((await current()).title, 'Other draft');
  await page.setViewportSize({ width: 390, height: 800 });
  await page.getByRole('button', { name: 'Show details' }).click();
  await details.getByRole('button', { name: 'Assignee: Robin' }).click();
  const options = page.getByLabel('Find: Assignee');
  await options.fill('Alex');
  await options.press('Enter');
  await until(async () => (await current()).assignee === 'Alex');
  for (const status of ['Paused', 'In progress']) {
    await other.getByRole('button', { name: /^Status:/ }).click();
    await other.getByRole('menuitemradio', { name: status, exact: true }).click();
    await until(async () => (await current()).status === status);
  }
  const today = new Date(createdAt).toLocaleDateString('en', { month: 'short', day: 'numeric', year: 'numeric' });
  await other.evaluate(() => { window.article = document.querySelector('article'); });
  await other.getByRole('tab', { name: /Discussion/ }).click();
  await other.getByRole('button', { name: '1 agent note' }).click();
  await other.getByText('Agent checklist').waitFor();
  const byline = other.locator('.comment:has-text("Agent checklist") .line');
  const time = new Date(createdAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  assert.equal(await byline.locator('.who').innerText(), `Sam\nAmp · Claude Opus 5.5\n${time}\nNote`);
  await byline.locator('.o-comment-face [data-maker=claude]').waitFor();
  assert.equal(await byline.locator('time').getAttribute('title'), today);
  assert.ok(await other.evaluate(() => window.article.isConnected), 'agent comments open without rebuilding the page');
  await other.keyboard.press('Escape');
  await other.getByText('Agent checklist').waitFor({ state: 'detached' });
  await other.getByRole('button', { name: 'Settings and tools' }).click();
  await other.getByRole('menuitem', { name: 'Show agent activity' }).click();
  await other.waitForURL(/agents=1/);
  await other.keyboard.press('Control+k');
  await other.locator('[role=dialog] input').fill('Agent summary');
  assert.equal(await other.locator('#results a').getAttribute('href'), '/local/doc/TEST-43/agent-summary?agents=1');
  await other.goto(url('/projects?project=visual-portfolio&bucket=activity&agents=1'));
  await other.locator('.o-said', { hasText: 'Agent checklist' }).locator('[title="Sam · Amp · Claude Opus 5.5"]').waitFor();
  assert.deepEqual(external, []);
});

test('project capture keeps its scope, retries once and searches only visible answers', {
  skip: !process.env.PLAYWRIGHT_CORE && 'Set PLAYWRIGHT_CORE to run Chromium',
}, async t => {
  const long = 'ExtremelyLongProjectName'.repeat(30);
  seed([{ ...sourceItem, uuid: 'large-document', title: long, description: 'Maple season\n\n' + 'Long paragraph\n\n'.repeat(150),
    comments: Array.from({ length: 60 }, (_, i) => ({ author: 'Robin', body: 'Field note ' + i })) }]);
  const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE);
  const browser = await launch(chromium, cookie);
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 390, height: 800 } });
  page.setDefaultTimeout(5000);
  await page.goto(url('/projects?project=visual-portfolio&bucket=library'));
  const input = page.getByRole('textbox', { name: 'New record' });
  await input.fill('Wrong caption\nOn a small screen');
  await page.getByRole('button', { name: 'Kind: Document' }).click();
  await page.getByRole('dialog', { name: 'Type' }).getByRole('button', { name: 'Bug' }).click();
  await page.route('**/api/projects', async route => {
    await route.fetch();
    await route.abort();
  }, { times: 1 });
  await input.press('Enter');
  await page.locator('.o-toast[role=alert]').waitFor();
  assert.equal(await input.inputValue(), 'Wrong caption\nOn a small screen');
  await input.press('Enter');
  await page.locator('.o-toast[role=status]', { hasText: 'Added to the backlog' }).waitFor();
  assert.equal(await input.inputValue(), '');
  await until(async () => (await getProjects()).items.some(i => i.title === 'Wrong caption'));
  const created = (await getProjects()).items.filter(i => i.title === 'Wrong caption');
  assert.deepEqual(created.map(i => [i.project, i.kind, i.description]), [['visual-portfolio', 'bug', 'On a small screen']]);
  // Search finds words that only the text holds and shows the line they are on.
  await page.keyboard.press('ControlOrMeta+k');
  await page.getByRole('searchbox', { name: 'Search projects' }).fill('Maple');
  assert.equal(await page.locator('#results .row .found').innerText(), 'Maple season');
  await page.keyboard.press('Escape');
  await page.goto(url('/projects?item=large-document#discussion'));
  const record = page.getByRole('region', { name: 'Record', exact: true });
  await record.locator('article .prose[contenteditable]').waitFor();
  await page.waitForFunction(() => {
    const top = document.querySelector('#discussion').getBoundingClientRect().top;
    return top >= document.querySelector('.o-lead').getBoundingClientRect().bottom && top < document.querySelector('.o-dock').getBoundingClientRect().top;
  });
  assert.equal(await record.evaluate(e => e.scrollWidth === e.clientWidth && e.scrollHeight > e.clientHeight), true);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.mouse.move(0, 0);
  await page.getByRole('complementary', { name: 'Details' }).waitFor();
  const width = await record.evaluate(e => e.clientWidth);
  await record.hover();
  assert.equal(await record.evaluate(e => e.clientWidth), width);
  await page.getByRole('textbox', { name: 'Comment' }).fill('Review the notes');
  await page.getByRole('button', { name: 'Send comment' }).click();
  await record.locator('.comment').getByText('Review the notes', { exact: true }).waitFor();
  await page.waitForFunction(() => document.querySelector('#discussion .comment:last-child').getBoundingClientRect().bottom <= document.querySelector('.o-dock').getBoundingClientRect().top);
  const comments = (await getProjects()).items.find(i => i.uuid === 'large-document').comments;
  assert.equal(comments.at(-1).body, 'Review the notes');
});

test('a priority set in the record sidebar is saved and survives a reload', {
  skip: !process.env.PLAYWRIGHT_CORE && 'Set PLAYWRIGHT_CORE to run Chromium',
}, async t => {
  seed([{ ...sourceItem, uuid: 'ranked', kind: 'task', bucket: 'work', status: 'To do', priority: { value: 0, name: 'No priority' } }]);
  const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE);
  const browser = await launch(chromium, cookie);
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  page.setDefaultTimeout(5000);
  await page.goto(url('/projects?item=ranked'));
  const picker = page.getByRole('complementary', { name: 'Details' }).locator('[data-field=priority]');
  assert.equal(await picker.innerText(), 'Set priority');
  await picker.click();
  await page.getByRole('menuitemradio', { name: 'High' }).click();
  await until(async () => (await getProjects()).items.find(i => i.uuid === 'ranked').priority?.value === 2);
  assert.deepEqual((await getProjects()).items.find(i => i.uuid === 'ranked').priority, { value: 2, name: 'High' });
  await page.reload();
  assert.match(await picker.innerText(), /High/);
});

test('Home asks where a new task goes and then offers the project used last', {
  skip: !process.env.PLAYWRIGHT_CORE && 'Set PLAYWRIGHT_CORE to run Chromium',
}, async t => {
  seed([{ ...sourceItem, id: 'HOME-1', uuid: 'home-ask', title: 'Answer from Home', kind: 'task', bucket: 'work', status: 'To do' }]);
  const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE);
  const browser = await launch(chromium, cookie);
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  await page.goto(url('/'));
  const input = page.getByRole('textbox', { name: 'New record' });
  const picker = page.locator('.o-composer').getByRole('button', { name: /^Project/ });
  const create = page.getByRole('button', { name: 'Add', exact: true });
  // A browser with storage switched off still shows the composer.
  await page.evaluate(() => { Storage.prototype.getItem = () => { throw new Error('Storage is off'); }; });
  await input.fill('Refund webhook retries');
  assert.match(await picker.textContent(), /Choose project/);
  assert.equal(await picker.getAttribute('aria-label'), 'Project: Choose project');
  assert.equal(await create.isDisabled(), true);
  await picker.click();
  await page.getByRole('menuitemradio', { name: /Visual Portfolio/i }).click();
  await input.press('Enter');
  await page.locator('.o-toast', { hasText: 'Added to the backlog' }).waitFor();
  await until(async () => (await getProjects()).items.some(i => i.title === 'Refund webhook retries'));
  const created = (await getProjects()).items.find(i => i.title === 'Refund webhook retries');
  assert.equal(created.project, 'visual-portfolio');
  t.after(() => post(projectsPath, { uuid: created.uuid, action: 'edit', before: { status: 'To do' }, changes: { status: 'Canceled' } }));
  await page.goto(url('/'));
  await input.fill('Next one');
  assert.doesNotMatch(await picker.textContent(), /Choose project|Personal/);
  assert.equal(await create.isDisabled(), false);
});

test('current work stays separate from closed work and exact search opens an archived record', {
  skip: !process.env.PLAYWRIGHT_CORE && 'Set PLAYWRIGHT_CORE to run Chromium',
}, async t => {
  const item = { ...sourceItem, kind: 'task', bucket: 'work', plan: 'Autumn', comments: [], assignee: 'Robin' };
  const names = ['Current', 'Shipped', 'Canceled', 'Duplicate', 'Guide', 'Archived', 'Historical idea'];
  const records = names.map((name, i) => ({
    ...item, title: name + ' gallery', id: 'TEST-' + (i + 10), uuid: 'record-' + i,
    kind: ['task', 'task', 'task', 'bug', 'document', 'reference', 'idea'][i],
    status: ['To do', 'Done', 'Canceled', 'Duplicate', 'Done', 'Done', 'Done'][i],
    bucket: i === 4 ? 'library' : i >= 5 ? 'history' : 'work',
    updatedAt: new Date(Date.now() - (9 - i) * 86400000).toISOString(),
    ...(i >= 5 && { completedAt: '2026-01-01T09:00:00Z', archivedAt: i === 5 ? '2026-01-02T09:00:00Z' : null }),
  }));
  seed(records);
  writeFileSync(join(projectsDir(), 'roster.json'), JSON.stringify({ version: 1, people: ['Robin'], me: 'Robin' }));
  const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE);
  const browser = await launch(chromium, cookie);
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 360, height: 720 }, hasTouch: true });
  page.setDefaultTimeout(5000);
  const project = '/projects?project=visual-portfolio';
  const visible = async path => {
    await page.goto(url(path));
    await page.waitForSelector('.o-page a[href*="/TEST-"]');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 360);
    return page.locator('.o-page a[href*="/TEST-"]').evaluateAll(rows => rows.map(a => 'record-' + (a.pathname.split('/')[3].slice(5) - 10)));
  };
  // Addresses saved before the lists were tabs open the same lists.
  for (const path of ['/', '/projects?view=people', '/projects?person=Robin', project, project + '&tab=backlog', project + '&bucket=plans']) {
    assert.deepEqual(await visible(path), ['record-0'], path);
  }
  for (const path of [project, '/projects?person=Robin']) {
    assert.deepEqual(await visible(path + '&bucket=library'), ['record-4']);
    assert.deepEqual(await visible(path + '&bucket=completed'), ['record-3', 'record-2', 'record-1']);
    await page.getByRole('link', { name: /^Archive/ }).tap();
    await page.locator('.o-page a[href*="/TEST-16/"]').waitFor();
    assert.deepEqual(await visible(path + '&bucket=archive'), ['record-6', 'record-5']);
  }
  await page.getByRole('button', { name: 'Projects', exact: true }).tap();
  await page.getByRole('button', { name: 'Search', exact: true }).tap();
  const search = page.getByRole('searchbox', { name: 'Search projects' });
  await search.waitFor();
  const hits = page.locator('#results .row[href*="/TEST-"]');
  assert.equal(await hits.count(), 1);
  await search.fill('gallery');
  assert.equal(await hits.count(), 7);
  assert.equal(await hits.first().getAttribute('href'), '/local/task/TEST-10/current-gallery');
  const order = ['record-0', 'record-4', 'record-3', 'record-2', 'record-1', 'record-6', 'record-5'];
  const keys = ['ArrowUp', 'ArrowDown', 'Control+k'];
  for (const first of keys) {
    for (const second of keys) {
      await search.fill('gallery');
      let index = 0;
      for (const key of [first, second]) {
        await search.press(key);
        if (key !== 'Control+k') index = (index + (key === 'ArrowUp' ? -1 : 1) + order.length) % order.length;
        await page.locator('#results .current[href*="/TEST-1' + order[index].at(-1) + '/"]').waitFor();
        assert.equal(await page.locator('[role=dialog]').count(), 1);
      }
      await search.fill('test-15');
    }
  }
  await search.fill('test-15');
  assert.equal(await hits.count(), 1);
  await search.press('Enter');
  await page.waitForSelector('article');
  assert.equal(await page.inputValue('[name=title]'), 'Archived gallery');
  const details = page.getByRole('complementary', { name: 'Details' });
  const hide = page.getByRole('button', { name: 'Hide details', expanded: true });
  await page.getByRole('button', { name: 'Show details' }).tap();
  await details.getByText('TEST-15', { exact: true }).waitFor();
  await details.getByText('Archived', { exact: true }).waitFor();
  await hide.tap();
  // The archive keeps every property within reach.
  await page.getByRole('button', { name: 'More actions' }).tap();
  await page.getByRole('button', { name: 'More', exact: true }).tap();
  for (const name of ['Status', 'Assignee', 'Priority', 'Plan']) await page.getByRole('dialog', { name: 'More' }).getByRole('button', { name: new RegExp('^' + name) }).waitFor();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.querySelector('.o-sheet'));
  await page.getByRole('button', { name: 'Restore', exact: true }).tap();
  await until(async () => (await getProjects()).items.find(i => i.uuid === 'record-5').bucket === 'library');
  await page.getByRole('button', { name: 'Show details' }).tap();
  await details.getByText('TEST-15', { exact: true }).waitFor();
  assert.equal(await details.getByText('Archived', { exact: true }).count(), 0);
  const picker = details.getByRole('button', { name: 'Assignee: Robin' });
  await picker.tap();
  await page.getByRole('button', { name: 'Robin', pressed: true }).waitFor();
  await page.keyboard.press('Escape');
  await page.locator('.menu').waitFor({ state: 'detached' });
  assert.equal(await picker.evaluate(node => document.activeElement === node), true);
  assert.equal(await details.isVisible(), true);
  await hide.tap();
  await page.locator('.o-id').getByText('TEST-15', { exact: true }).waitFor();
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.getByRole('button', { name: 'Search', exact: true }).focus();
  await page.keyboard.press('Enter');
  await search.fill('test-11');
  await search.press('Escape');
  await page.locator('[role=dialog]').waitFor({ state: 'detached' });
  assert.equal(await page.evaluate(() => document.activeElement.id), 'search');
});

test('a picker takes a keyboard choice and an unsent comment follows a moved record', {
  skip: !process.env.PLAYWRIGHT_CORE && 'Set PLAYWRIGHT_CORE to run Chromium',
}, async t => {
  seed([{ ...sourceItem, uuid: 'movable' }]);
  writeFileSync(join(projectsDir(), 'roster.json'), JSON.stringify({ version: 1, people, me: 'Alex' }));
  const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE);
  const browser = await launch(chromium, cookie);
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  await page.goto(url('/projects?item=movable&project=unknown'));
  const comment = page.getByRole('textbox', { name: 'Comment' });
  await comment.fill('Already drafted');
  const moved = async () => (await getProjects()).items.find(i => i.uuid === 'movable');
  const details = page.getByRole('complementary', { name: 'Details' });
  await details.getByRole('button', { name: /^Project:/ }).click();
  await page.getByRole('menuitemradio', { name: 'Personal', exact: true }).click();
  await until(async () => (await moved()).project === 'personal');
  await details.getByRole('button', { name: 'Assignee: Robin' }).click();
  const input = page.getByLabel('Find: Assignee');
  await input.fill('Alex');
  await input.press('Control+Enter');
  await until(async () => (await moved()).assignee === 'Alex');
  assert.equal(await comment.inputValue(), 'Already drafted');
  await comment.press('Enter');
  await page.locator('.comment', { hasText: 'Already drafted' }).waitFor();
  await until(async () => (await moved()).comments.at(-1).body === 'Already drafted');
});
