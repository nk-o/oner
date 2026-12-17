import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { after, before, test } from 'node:test';

const source = resolve('.');
const PORT = 4890 + (process.pid % 50);
let home;
let repo;
let config;
let server;
let env;
let openLog;

function exec(args, environment = env) {
  return new Promise((done) => {
    const child = spawn(process.execPath, ['bin/ui.mjs', '--port', String(PORT), ...args], { cwd: repo, env: environment, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { out += d; });
    child.on('exit', (code) => done({ code, out }));
  });
}

before(async () => {
  home = realpathSync(mkdtempSync(join(tmpdir(), 'panel-home-')));
  repo = join(home, 'oner');
  config = join(home, '.oner', 'config.json');
  cpSync(source, repo, {
    recursive: true,
    filter: (p) => !/^\/workspace(\/|$)/.test(p.slice(source.length)) &&
      !/\/(\.git|\.claude|\.oner|node_modules|tests|docs|local|config\.json(?:\.[^/]+\.tmp)?|\.build-state\.json|\.update-check\.json|\.local-clone-[^/]+)(\/|$)/.test(p.slice(source.length)),
  });
  execFileSync('git', ['-C', repo, 'init', '-q']);
  execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'x']);
  const bin = join(home, 'bin');
  mkdirSync(bin);
  openLog = join(home, 'open.log');
  for (const name of ['open', 'xdg-open']) {
    writeFileSync(join(bin, name), `#!/bin/sh\necho "$1" >> "${openLog}"\n`);
    chmodSync(join(bin, name), 0o755);
  }
  writeFileSync(join(bin, 'gh'), '#!/bin/sh\necho "gh: not logged in" >&2\nexit 1\n');
  chmodSync(join(bin, 'gh'), 0o755);
  env = { ...process.env, ONER_CONFIG: '', ONER_WORKSPACE: join(home, '.oner', 'workspace'), HOME: home, PATH: `${bin}:${process.env.PATH}` };
});

after(async () => {
  try {
    const { pid } = await (await fetch(`http://127.0.0.1:${PORT}/api/panel`)).json();
    process.kill(pid);
  } catch {}
  rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

const url = (path) => `http://127.0.0.1:${PORT}${path}`;
let token;
async function post(path, body) {
  const res = await fetch(url(path), { method: 'POST', headers: { 'X-Token': token, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return { status: res.status, body: await res.json() };
}

test('any number of --open runs leave one server and open the browser each time', async () => {
  const runs = await Promise.all([exec(['--open']), exec(['--open']), exec(['--open'])]);
  for (const run of runs) assert.equal(run.code, 0, run.out);
  const ports = new Set(runs.map((r) => /Panel: http:\/\/127\.0\.0\.1:(\d+)/.exec(r.out)?.[1]));
  assert.deepEqual([...ports], [String(PORT)]);
  const again = await exec([]);
  assert.equal(again.code, 0);
  assert.match(again.out, new RegExp(`:${PORT}/`));
  const { pid } = await (await fetch(url('/api/panel'))).json();
  assert.ok(pid);
  const opened = () => (existsSync(openLog) ? readFileSync(openLog, 'utf8').trim().split('\n').length : 0);
  for (let i = 0; i < 50 && opened() < 3; i++) await new Promise((r) => setTimeout(r, 50));
  assert.equal(opened(), 3);
  assert.equal(await fetch(`http://127.0.0.1:${PORT + 1}/api/panel`).then(() => true, () => false), false);
  const page = await (await fetch(url('/'))).text();
  for (const legacy of ['/products', '/api/products', '/product-media/old']) {
    assert.equal((await fetch(url(legacy))).status, 404);
  }
  assert.match(page, /src="\/app.js"/);
  token = /<meta name="token" content="([0-9a-f]+)"/.exec(page)?.[1];
  for (const query of ['view=settings', 'view=skills', 'view=workspace']) {
    assert.equal(await (await fetch(url('/?' + query))).text(), page);
  }
  assert.ok(token);
  const credentials = await (await fetch(url('/?view=settings'))).text();
  assert.equal(/const TOKEN = "([0-9a-f]+)"/.exec(credentials)?.[1], token);
  assert.equal(/const panelId = "([0-9a-f]+)"/.exec(credentials)?.[1], (await (await fetch(url('/api/panel'))).json()).panelId);
});

async function choose(page, selector, name) {
  await page.click(selector);
  await page.getByRole('option', { name, exact: true }).click();
}

const projectsPath = '/api/projects';
const getProjects = () => fetch(url(projectsPath)).then(res => res.json());
const sourceItem = {
  id: 'TEST-42', uuid: 'sample-uuid', title: 'Field guide', kind: 'document', bucket: 'library',
  description: 'Read about redwood trees', status: 'Backlog', assignee: 'Robin', labels: [],
  comments: [{ author: 'Sam', body: 'Original note' }], attachments: [], url: 'https://example.test/guide',
};
const projectsDir = () => join(env.ONER_WORKSPACE, 'projects/work');
function seed(items) {
  mkdirSync(projectsDir(), { recursive: true });
  const file = join(projectsDir(), 'visual-portfolio.json');
  writeFileSync(file, JSON.stringify({ version: 1, project: { id: 'visual-portfolio' }, items }));
  return file;
}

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

test('one application links project work, settings and personal skills', {
  skip: !process.env.PLAYWRIGHT_CORE && 'Set PLAYWRIGHT_CORE to run Chromium',
}, async t => {
  const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE);
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  const external = [];
  await page.route('https://**', route => { external.push(route.request().url()); return route.abort(); });
  await page.goto(url('/'));
  await page.getByRole('button', { name: 'Settings and tools' }).click();
  await page.getByRole('menuitem', { name: 'Settings' }).click();
  await page.waitForSelector('#language');
  assert.equal(await page.locator('meta[name=draft-profile]').getAttribute('content'), (await (await fetch(url('/api/panel'))).json()).panelId);
  await page.getByRole('button', { name: 'Settings and tools' }).click();
  await page.getByRole('menuitem', { name: 'Personal skills' }).click();
  await page.waitForSelector('#view-skills');
  await page.reload();
  await page.waitForSelector('#view-skills');
  await page.getByRole('link', { name: 'Oner home' }).click();
  await page.waitForSelector('footer textarea');
  assert.equal(page.url(), url('/'));
  assert.deepEqual(external, []);
});

test('project pages link to search results, protect drafts and copy a stable prompt', {
  skip: !process.env.PLAYWRIGHT_CORE && 'Set PLAYWRIGHT_CORE to run Chromium',
}, async t => {
  const description = 'Read about redwoods\r\n\r\n![Example](https://example.test/a.jpg)\r\n' +
    '[Field guide](https://example.test/guide)\r\n~~~js\r\nconst x = 1;\r\n~~~';
  seed([{ ...sourceItem, kind: 'task', bucket: 'work', description, status: 'In progress',
    comments: [...sourceItem.comments, { author: 'Sam', body: 'Agent checklist', agentActivity: true }] },
    { ...sourceItem, uuid: 'agent', id: 'TEST-43', title: 'Agent summary', agentActivity: true }]);
  writeFileSync(join(projectsDir(), 'roster.json'), JSON.stringify({ version: 1, people: ['Robin', 'Alex'], me: 'Alex' }));
  const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE);
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const external = [];
  await context.route('https://**', route => { external.push(route.request().url()); return route.abort(); });
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  await page.goto(url('/'));
  await page.waitForSelector('footer textarea');
  await page.goto(url('/projects'));
  await page.waitForSelector('footer textarea');
  await page.keyboard.press('Control+k');
  const search = page.locator('[role=dialog] input');
  await search.fill('Agent');
  assert.equal(await page.textContent('#results'), 'No matches');
  await search.fill('Sam');
  assert.equal(await page.textContent('#results'), 'No matches');
  await search.fill('redwoods');
  const result = page.locator('#results a');
  assert.equal(await result.getAttribute('href'), '/projects?item=sample-uuid');
  await search.press('Escape');
  await page.locator('[role=dialog]').waitFor({ state: 'detached' });
  await page.keyboard.press('Control+k');
  await search.fill('Robin');
  await search.press('ArrowDown');
  await search.press('Enter');
  await page.waitForSelector('article');
  assert.equal(page.url(), url('/projects?item=sample-uuid'));
  await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { value: undefined }));
  await page.click('.copy button');
  assert.equal(await page.inputValue('.copy textarea'),
    'Study TEST-42 and start implementation.\n' + page.url() + '\nhttps://example.test/guide');
  const other = await context.newPage();
  await other.goto(page.url());
  await page.fill('textarea[name=text]', 'Keep this draft');
  assert.equal(await page.getByRole('button', { name: 'Edit', exact: true }).count(), 0);
  assert.equal(await page.getByText('Agent checklist').count(), 0);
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
  assert.equal(await page.inputValue('textarea[name=text]'), 'Keep this draft');
  await page.fill('textarea[name=text]', '');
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
  await page.click('.metadata > summary');
  const assignee = page.getByRole('button', { name: 'Assignee', exact: true });
  await assignee.click();
  const options = page.getByRole('textbox', { name: 'Search Assignee' });
  await options.fill('Alex');
  await options.press('Enter');
  await page.getByRole('button', { name: 'Save details' }).click();
  await page.waitForSelector('.metadata [role=status]:text-is("Saved on this device")');
  assert.equal((await current()).assignee, 'Alex');
  await other.getByRole('button', { name: 'Pause', exact: true }).click();
  await other.waitForSelector('button:text-is("Continue")');
  assert.equal((await current()).status, 'Paused');
  await other.click('button:text-is("Continue")');
  await other.waitForSelector('button:text-is("Pause")');
  assert.equal((await current()).status, 'In progress');
  await other.getByRole('link', { name: 'Show agent comments' }).click();
  await other.getByText('Agent checklist').waitFor();
  await other.keyboard.press('Control+k');
  await other.locator('[role=dialog] input').fill('Agent summary');
  assert.equal(await other.locator('#results a').getAttribute('href'), '/projects?item=agent&agents=1');
  assert.deepEqual(external, []);
});

test('project capture keeps its scope, retries once and searches only visible answers', {
  skip: !process.env.PLAYWRIGHT_CORE && 'Set PLAYWRIGHT_CORE to run Chromium',
}, async t => {
  const long = 'ExtremelyLongProjectName'.repeat(30);
  seed([{ ...sourceItem, uuid: 'large-document', title: long, description: 'Maple season\n\n' + 'Long paragraph\n\n'.repeat(150),
    comments: Array.from({ length: 60 }, (_, i) => ({ author: 'Robin', body: 'Field note ' + i })) }]);
  const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE);
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 390, height: 800 } });
  page.setDefaultTimeout(5000);
  await page.goto(url('/projects?project=visual-portfolio&bucket=library'));
  const input = page.locator('footer textarea');
  const mode = page.getByRole('combobox', { name: 'Action' });
  assert.equal(await mode.textContent(), 'Document');
  await mode.click();
  await page.getByRole('option', { name: 'Ask', exact: true }).click();
  await input.fill('Maple');
  await input.press('Enter');
  await page.locator('#answer a').waitFor();
  assert.equal(await page.locator('#answer a').textContent(), long);
  await mode.click();
  await page.getByRole('option', { name: 'Bug', exact: true }).click();
  await input.fill('Wrong caption\nOn a small screen');
  await page.route('**/api/projects', async route => {
    await route.fetch();
    await route.abort();
  }, { times: 1 });
  await input.press('Enter');
  await page.locator('footer [role=alert]:visible').waitFor();
  assert.equal(await input.inputValue(), 'Wrong caption\nOn a small screen');
  await input.press('Enter');
  await page.waitForSelector('article .prose');
  const created = (await getProjects()).items.filter(i => i.title === 'Wrong caption');
  assert.deepEqual(created.map(i => [i.project, i.kind, i.description]), [['visual-portfolio', 'bug', 'On a small screen']]);
  await page.goto(url('/projects?item=large-document#discussion'));
  const article = page.locator('article');
  await article.locator('.prose[contenteditable]').waitFor();
  assert.equal(await article.evaluate(el => el.querySelector('#discussion').getBoundingClientRect().top < el.getBoundingClientRect().bottom), true);
  assert.equal(await article.evaluate(e => e.scrollWidth === e.clientWidth && e.scrollHeight > e.clientHeight), true);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.mouse.move(0, 0);
  const width = await article.evaluate(e => e.clientWidth);
  await article.hover();
  assert.equal(await article.evaluate(e => e.clientWidth), width);
  await page.locator('footer textarea').fill('Review the notes');
  await page.getByRole('button', { name: 'Comment', exact: true }).click();
  await article.locator('.comment').getByText('Review the notes', { exact: true }).waitFor();
  assert.ok(await article.evaluate(el => el.querySelector('.comment:last-child').getBoundingClientRect().bottom <= el.getBoundingClientRect().bottom));
  const comments = (await getProjects()).items.find(i => i.uuid === 'large-document').comments;
  assert.equal(comments.at(-1).body, 'Review the notes');
});

test('visual descriptions keep untouched Markdown, undo and local drafts across clients', {
  skip: !process.env.PLAYWRIGHT_CORE && 'Set PLAYWRIGHT_CORE to run Chromium',
}, async t => {
  const uuid = 'mixed-editor';
  const rest = [
    '', '## Notes', '', '- [x] Book tickets', '- [ ] Repérer le sentier', '  - [ ] 林の音',
    '', '3. Three', '4. Four', '', '| Trial | Rating |', '| :-- | --: |', '| A | **High** |',
    '', '~~~~ts', 'const literal = "**ok**";', '~~~~', '', '![Photo](https://example.test/no.jpg)',
    '', '<custom detail="preserve exactly">A & B</custom>', '',
  ].join('\r\n');
  const description = 'Read **this** [guide](/projects)\r\n' + rest;
  seed([{ ...sourceItem, uuid, description }]);
  const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE);
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  const other = await browser.newPage();
  const external = [];
  for (const tab of [page, other]) {
    tab.setDefaultTimeout(5000);
    await tab.route('https://**', route => { external.push(route.request().url()); return route.abort(); });
    await tab.goto(url('/projects?item=' + uuid));
  }
  const body = page.getByRole('textbox', { name: 'Description' });
  await body.focus();
  await page.keyboard.press('Control+Home');
  await page.keyboard.type('First ');
  assert.equal(await body.locator('p').first().innerText(), 'First Read this guide');
  assert.equal(await body.locator('h2').innerText(), 'Notes');
  assert.equal(await body.locator('pre').innerText(), 'const literal = "**ok**";');
  assert.equal(await body.locator('ol').getAttribute('start'), '3');
  assert.equal(await body.locator('table td strong').innerText(), 'High');
  assert.equal(await body.locator('input:checked').count(), 1);
  assert.equal(await page.inputValue('[name=description]'), 'First ' + description);
  await page.reload();
  await body.waitFor();
  assert.equal(await page.inputValue('[name=description]'), 'First ' + description);
  assert.equal(await other.inputValue('[name=description]'), description);
  await page.getByRole('button', { name: 'Save changes' }).click();
  await page.waitForSelector('article [role=status]:text-is("Saved on this device")');
  await other.reload();
  const second = other.getByRole('textbox', { name: 'Description' });
  assert.equal(await second.locator('p').first().innerText(), 'First Read this guide');
  await second.getByRole('checkbox').nth(1).click();
  assert.equal(await other.inputValue('[name=description]'), 'First ' + description.replace('- [ ] Repérer','- [x] Repérer'));
  await other.keyboard.press('ControlOrMeta+z');
  assert.equal(await other.inputValue('[name=description]'), 'First ' + description);
  assert.deepEqual(external, []);
});

test('editor commands preserve focus and selection through links, tables, lists and undo', {
  skip: !process.env.PLAYWRIGHT_CORE && 'Set PLAYWRIGHT_CORE to run Chromium',
}, async t => {
  const uuid = 'editor-commands';
  seed([{ ...sourceItem, uuid, description: 'Notes' }]);
  const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE);
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 360, height: 720 }, hasTouch: true });
  page.setDefaultTimeout(5000);
  await page.goto(url('/projects?item=' + uuid));
  const body = page.getByRole('textbox', { name: 'Description' });
  const button = name => page.getByRole('button', { name, exact: true });
  const action = name => page.getByRole('menuitem', { name, exact: true });
  const source = () => page.inputValue('[name=description]');
  const select = async () => { await body.focus(); await page.keyboard.press('ControlOrMeta+a'); };
  await select();
  await page.keyboard.press('Alt+F10');
  assert.equal(await button('Block type').evaluate(el => el === document.activeElement), true);
  await page.keyboard.press('Escape');
  await page.getByRole('toolbar').waitFor({ state: 'hidden' });
  assert.equal(await body.evaluate(el => el === document.activeElement), true);
  await body.press('ArrowRight');
  await select();
  await page.keyboard.press('Alt+F10');
  await page.keyboard.press('Enter');
  await action('Task list').tap();
  await body.getByRole('checkbox').waitFor();
  assert.equal(await source(), '- [ ] Notes');
  await body.getByRole('checkbox').tap();
  assert.equal(await source(), '- [x] Notes');
  await body.press('ControlOrMeta+z');
  await body.press('ControlOrMeta+z');
  assert.equal(await source(), 'Notes');
  await select();
  await button('Link').tap();
  const link = page.getByRole('textbox', { name: 'Link address' });
  await link.fill('javascript:alert(1)');
  assert.equal(await button('Apply').isDisabled(), true);
  assert.equal(await source(), 'Notes');
  await link.fill('/projects');
  await button('Apply').tap();
  assert.equal(await source(), '[Notes](/projects)');
  await select();
  await body.press('ControlOrMeta+k');
  await button('Remove link').click();
  assert.equal(await source(), 'Notes');
  await body.locator('p').first().click();
  await page.getByRole('toolbar').waitFor({ state: 'hidden' });
  await button('Edit description').tap();
  await action('Insert table').tap();
  const editTable = async label => {
    await button('Table actions').tap();
    await action(label).tap();
  };
  await body.locator('th').first().waitFor();
  await page.waitForFunction(() => document.activeElement?.classList.contains('ProseMirror'));
  await page.keyboard.type('Date');
  assert.equal(await body.locator('th').first().innerText(), 'Date');
  await body.locator('td').first().tap();
  await editTable('Add row below');
  await editTable('Add column right');
  assert.equal(await body.locator('tr').count(), 4);
  assert.equal(await body.locator('th').count(), 4);
  await body.locator('td').nth(1).tap();
  await editTable('Delete column');
  await editTable('Delete row');
  assert.equal(await body.locator('tr').count(), 3);
  assert.equal(await body.locator('th').count(), 3);
  await button('Save changes').tap();
  await page.waitForSelector('article [role=status]:text-is("Saved on this device")');
  await page.reload();
  assert.equal(await body.locator('th').first().innerText(), 'Date');
  await body.locator('td').last().tap();
  await editTable('Delete table');
  assert.equal(await source(), 'Notes');
  await body.press('ControlOrMeta+z');
  assert.equal(await body.locator('th').first().innerText(), 'Date');
});

test('editor media handles a file once per paste or drop, retries, cancels and undoes', {
  skip: !process.env.PLAYWRIGHT_CORE && 'Set PLAYWRIGHT_CORE to run Chromium',
}, async t => {
  const uuid = 'editor-media';
  seed([{ ...sourceItem, uuid, description: 'Notes' }]);
  const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE);
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(url('/projects?item=' + uuid));
  const body = page.getByRole('textbox', { name: 'Description' });
  const src = () => page.inputValue('[name=description]');
  const image = 'R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
  const file = Buffer.from(image, 'base64');
  const path = '/project-media/personal/' + createHash('sha256').update(file).digest('hex') + '.gif';
  const transfer = kind => body.evaluate((node, { kind, image }) => {
    const data = new DataTransfer();
    data.items.add(new File([Uint8Array.from(atob(image), ch => ch.charCodeAt(0))], 'Lake.gif', { type: 'image/gif' }));
    data.setData('text/html', '<img src="https://example.test/also.gif">');
    data.setData('text/plain', 'Duplicate');
    const init = { bubbles: true, cancelable: true };
    const rect = node.getBoundingClientRect();
    node.dispatchEvent(kind === 'paste' ? new ClipboardEvent(kind, { ...init, clipboardData: data }) :
      new DragEvent(kind, { ...init, dataTransfer: data, clientX: rect.left + 2, clientY: rect.top + 10 }));
  }, { kind, image });
  await body.focus();
  await body.locator('p').first().click();
  await page.getByRole('toolbar').waitFor({ state: 'hidden' });
  await page.route('**/api/project-media?*', route => route.abort(), { times: 1 });
  await transfer('paste');
  await page.getByRole('button', { name: 'Retry upload' }).click();
  await body.locator('img[src]').waitFor();
  assert.equal(await src(), 'Notes![Lake.gif](' + path + ')');
  await body.press('ControlOrMeta+z');
  assert.equal(await src(), 'Notes');
  await transfer('drop');
  await body.locator('img[src]').waitFor();
  assert.equal(await src(), '![Lake.gif](' + path + ')Notes');
  await page.reload();
  await body.locator('img[src]').waitFor();
  assert.equal(await body.locator('img[src]').evaluate(img => img.naturalWidth), 1);
  await page.route('**/api/project-media?*', route => route.abort(), { times: 1 });
  await transfer('paste');
  await page.getByRole('button', { name: 'Retry upload' }).waitFor();
  await page.getByRole('button', { name: 'Cancel upload' }).click();
  await page.getByRole('button', { name: 'Save changes' }).click();
  await page.waitForSelector('article [role=status]:text-is("Saved on this device")');
  assert.equal((await getProjects()).items.find(i => i.uuid === uuid).description, '![Lake.gif](' + path + ')Notes');
  assert.deepEqual(errors, []);
});

test('editor round-trips overlapping marks, literal block prefixes, nested lists and code in cells', {
  skip: !process.env.PLAYWRIGHT_CORE && 'Set PLAYWRIGHT_CORE to run Chromium',
}, async t => {
  const uuid = 'editor-round-trip';
  const lines = ['One two three', '', 'Next paragraph', 'snake_case_name [`file.ts`](https://example.test/a)',
    '1. [x] Done', '2. [ ] Next', '', '- First', '  | Command | Result |', '  | --- | --- |', '  | `ls \\| wc` | Output |',
    '  More text', '- Last'];
  seed([{ ...sourceItem, uuid, description: lines.join('\n') }]);
  const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE);
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 390, height: 800 } });
  page.setDefaultTimeout(5000);
  await page.goto(url('/projects?item=' + uuid));
  const body = page.getByRole('textbox', { name: 'Description' });
  await body.focus();
  await page.keyboard.press('Control+Home');
  for (const [key, count, reverse] of [['b', 7, false], ['i', 9, true]]) {
    if (reverse) await body.locator('p').first().click();
    for (let i = 0; i < count; i++) await page.keyboard.press(reverse ? 'Shift+ArrowLeft' : 'Shift+ArrowRight');
    await page.keyboard.press('ControlOrMeta+' + key);
  }
  await page.keyboard.press('Escape');
  await body.locator('p').nth(1).click();
  await page.keyboard.type('~~~');
  await body.locator('p').nth(3).click({ position: { x: 1, y: 8 } });
  await page.keyboard.type('Added ');
  await body.getByRole('checkbox').nth(1).click();
  await body.locator('td').last().click();
  await page.keyboard.type(' edited');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await page.waitForSelector('article [role=status]:text-is("Saved on this device")');
  await page.reload();
  const first = body.locator('p').first();
  assert.equal(await first.innerText(), 'One two three');
  assert.equal(await first.locator('strong').innerText(), 'One two');
  assert.equal(await first.locator('em').allTextContents().then(parts => parts.join('')), 'two three');
  assert.equal(await body.locator('p').nth(1).innerText(), '~~~');
  assert.equal(await body.locator('p').nth(2).innerText(), 'Next paragraph');
  assert.equal(await body.locator('p').nth(3).innerText(), 'Added snake_case_name file.ts');
  assert.equal(await body.locator('a code').innerText(), 'file.ts');
  assert.equal(await body.locator('ol[data-tasks]').getAttribute('start'), '1');
  assert.equal(await body.locator('input:checked').count(), 2);
  assert.equal(await body.locator('li table td code').innerText(), 'ls | wc');
  assert.equal(await body.locator('li table + p, li .table-scroll + p').innerText(), 'More text');
});

test('touch links, clipboard lines, imported embeds and retired assignees stay editable', {
  skip: !process.env.PLAYWRIGHT_CORE && 'Set PLAYWRIGHT_CORE to run Chromium',
}, async t => {
  const description = '3 * 4 * 5 and src/**/*.ts\n- a\n- b\n~~~js\nconst x = 1;\n~~~~\n~~~linear-image\n{"linear-image":"test"}\n~~~\nText\n[Guide](' + url('/projects?item=touch-target') +
    ')\nGET /api/projects returns work.\nOpen /projects.\n[Quarter](/projects?plan=Q3(final))';
  const uuid = 'editor-example';
  const comments = [{ author: 'Robin', body: 'GET /api/projects returns work. Open /projects.' }];
  seed([{ ...sourceItem, uuid, assignee: 'Former member', description, comments }]);
  writeFileSync(join(projectsDir(), 'roster.json'), JSON.stringify({ version: 1, people: ['Robin'], me: 'Robin' }));
  const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE);
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 390, height: 800 }, hasTouch: true });
  page.setDefaultTimeout(5000);
  await page.goto(url('/projects?item=' + uuid));
  const body = page.getByRole('textbox', { name: 'Description' });
  assert.equal((await body.innerText()).split('\n')[0], '3 * 4 * 5 and src/**/*.ts');
  assert.doesNotMatch(await body.innerText(), /linear-image/);
  assert.equal(await body.locator('p').filter({ hasText: 'GET /api/projects returns work.' }).locator('a').count(), 0);
  assert.equal(await body.getByRole('link', { name: '/projects', exact: true }).getAttribute('href'), '/projects');
  assert.equal(await body.getByRole('link', { name: 'Quarter', exact: true }).getAttribute('href'), '/projects?plan=Q3(final)');
  assert.equal(await page.locator('.comment').getByRole('link', { name: '/projects', exact: true }).count(), 1);
  const popup = page.waitForEvent('popup');
  await body.getByRole('link', { name: 'Guide', exact: true }).tap();
  const linked = await popup;
  assert.equal(linked.url(), url('/projects?item=touch-target'));
  await linked.close();
  await body.locator('.embedded').tap();
  const mediaText = await body.evaluate(node => {
    const clipboardData = new DataTransfer();
    node.dispatchEvent(new ClipboardEvent('copy', { bubbles: true, cancelable: true, clipboardData }));
    return clipboardData.getData('text/plain');
  });
  assert.equal(mediaText, '~~~linear-image\n{"linear-image":"test"}\n~~~');
  await body.focus();
  await page.keyboard.press('ControlOrMeta+a');
  const copied = await body.evaluate(node => {
    const clipboardData = new DataTransfer();
    node.dispatchEvent(new ClipboardEvent('copy', { bubbles: true, cancelable: true, clipboardData }));
    return clipboardData.getData('text/plain');
  });
  assert.equal(copied, description);
  await body.getByText('Text', { exact: true }).evaluate(node => {
    window.getSelection().collapse(node.firstChild, 0);
  });
  await page.keyboard.press('Backspace');
  assert.match(await body.innerText(), /Text/);
  assert.equal(await page.inputValue('[name=description]'), description);
  await page.keyboard.press('ControlOrMeta+z');
  await body.evaluate(node => window.getSelection().collapse(node.firstChild.firstChild, 0));
  await page.keyboard.type('New ');
  await page.getByRole('button', { name: 'Save changes' }).tap();
  await page.waitForSelector('article [role=status]:text-is("Saved on this device")');
  const current = async () => (await getProjects()).items.find(i => i.uuid === uuid);
  assert.equal((await current()).description, 'New ' + description);
  const blocks = '# Plan\n- Detail\n~~~json\n{"linear-image":"example"}\n~~~';
  await body.focus();
  await page.keyboard.press('ControlOrMeta+a');
  await body.evaluate((node, source) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData('text/plain', source);
    node.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData }));
  }, blocks);
  await page.keyboard.press('ControlOrMeta+a');
  await page.getByRole('button', { name: 'Bold', exact: true }).click();
  assert.equal(await page.inputValue('[name=description]'), '# **Plan**\n- **Detail**\n~~~json\n{"linear-image":"example"}\n~~~');
  assert.equal(await body.locator('.embedded').count(), 0);
  await page.locator('.metadata > summary').tap();
  await page.getByRole('button', { name: 'Assignee' }).tap();
  await page.getByRole('button', { name: 'Unassigned' }).tap();
  await page.getByRole('button', { name: 'Save details' }).tap();
  await page.waitForSelector('.metadata [role=status]:text-is("Saved on this device")');
  assert.equal((await current()).assignee, null);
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
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 360, height: 720 }, hasTouch: true });
  page.setDefaultTimeout(5000);
  const project = '/projects?project=visual-portfolio';
  const visible = async path => {
    await page.goto(url(path));
    await page.waitForSelector('main a[href*="item=record-"]');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 360);
    return page.locator('main a[href*="item=record-"]').evaluateAll(rows => rows.map(a => new URL(a.href).searchParams.get('item')));
  };
  for (const path of ['/', '/projects?view=people', project,
    ...['plans', 'people', 'activity'].map(bucket => project + '&bucket=' + bucket)]) {
    assert.deepEqual(await visible(path), ['record-0'], path);
  }
  assert.deepEqual(await visible(project + '&bucket=library'), ['record-4']);
  assert.deepEqual(await visible('/projects?person=Robin'), ['record-4', 'record-0']);
  for (const path of [project, '/projects?person=Robin']) {
    assert.deepEqual(await visible(path + '&bucket=completed'), ['record-3', 'record-2', 'record-1']);
    await page.getByRole('link', { name: 'Archive 2' }).tap();
    await page.locator('main a[href*="item=record-6"]').waitFor();
    assert.deepEqual(await visible(path + '&bucket=archive'), ['record-6', 'record-5']);
  }
  await page.getByRole('button', { name: 'Search', exact: true }).tap();
  const search = page.getByRole('searchbox', { name: 'Search projects' });
  await search.waitFor();
  const hits = page.locator('#results .row[href*="item=record-"]');
  assert.equal(await hits.count(), 1);
  await search.fill('gallery');
  assert.equal(await hits.count(), 7);
  assert.equal(await hits.first().getAttribute('href'), '/projects?item=record-0');
  const order = ['record-0', 'record-4', 'record-3', 'record-2', 'record-1', 'record-6', 'record-5'];
  const keys = ['ArrowUp', 'ArrowDown', 'Control+k'];
  for (const first of keys) {
    for (const second of keys) {
      await search.fill('gallery');
      let index = 0;
      for (const key of [first, second]) {
        await search.press(key);
        if (key !== 'Control+k') index = (index + (key === 'ArrowUp' ? -1 : 1) + order.length) % order.length;
        await page.locator('#results .current[href="/projects?item=' + order[index] + '"]').waitFor();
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
  assert.equal(await page.locator('.crumbs > span').innerText(), 'TEST-15 · Archived');
  await page.locator('.metadata > summary').tap();
  await page.getByRole('button', { name: 'Restore', exact: true }).tap();
  await page.locator('.crumbs > span').getByText('TEST-15', { exact: true }).waitFor();
  assert.equal((await getProjects()).items.find(i => i.uuid === 'record-5').bucket, 'library');
  const picker = page.getByRole('button', { name: 'Assignee', exact: true });
  await picker.tap();
  await page.getByLabel('Search Assignee').press('Escape');
  await page.locator('.menu').waitFor({ state: 'detached' });
  assert.equal(await picker.evaluate(node => document.activeElement === node), true);
  assert.equal(await page.locator('.metadata').evaluate(node => node.open), true);
  await page.locator('.metadata > summary').tap();
  await page.getByRole('button', { name: 'Search', exact: true }).focus();
  await page.keyboard.press('Enter');
  await search.fill('test-11');
  await search.press('Escape');
  await page.locator('[role=dialog]').waitFor({ state: 'detached' });
  assert.equal(await page.evaluate(() => document.activeElement.id), 'search');
});

test('picker shortcuts cannot submit an edit and new work follows a moved record', {
  skip: !process.env.PLAYWRIGHT_CORE && 'Set PLAYWRIGHT_CORE to run Chromium',
}, async t => {
  seed([{ ...sourceItem, uuid: 'movable' }]);
  writeFileSync(join(projectsDir(), 'roster.json'), JSON.stringify({ version: 1, people: ['Robin', 'Alex'], me: 'Alex' }));
  const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE);
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  await page.goto(url('/projects?item=movable&project=unknown'));
  await choose(page, 'footer [role=combobox]', 'Task');
  await page.locator('footer textarea').fill('Already drafted');
  await page.getByRole('button', { name: 'Project', exact: true }).click();
  await page.getByRole('button', { name: 'Personal', exact: true }).click();
  await page.getByRole('button', { name: 'Assignee', exact: true }).click();
  const input = page.getByLabel('Search Assignee');
  await input.fill('Alex');
  await input.press('Control+Enter');
  await page.getByRole('button', { name: 'Save details' }).click();
  await page.waitForSelector('.crumbs a[href*="project=personal"]');
  assert.equal((await getProjects()).items.find(i => i.uuid === 'movable').assignee, 'Alex');
  assert.equal(await page.getByRole('button', { name: 'Create', exact: true }).isDisabled(), true);
  assert.equal(await page.locator('footer textarea').isEditable(), true);
  await page.getByRole('button', { name: 'Use Personal' }).click();
  assert.equal(await page.locator('footer textarea').inputValue(), 'Already drafted');
  await page.locator('footer textarea').fill('Follow up on the move');
  await page.locator('footer textarea').press('Enter');
  await page.waitForURL(/item=(?!movable)/);
  assert.equal((await getProjects()).items.find(i => i.title === 'Follow up on the move').project, 'personal');
});

test('a forged Host is refused, and a write needs the token', async () => {
  const forged = await new Promise((done) => {
    const child = spawn('curl', ['-s', '-o', '/dev/null', '-w', '%{http_code}', '-H', 'Host: evil.example', url('/api/state')], { stdio: ['ignore', 'pipe', 'ignore'] });
    let out = '';
    child.stdout.on('data', (d) => { out += d; });
    child.on('exit', () => done(out));
  });
  assert.equal(forged, '403');
  for (const path of ['/api/projects', '/api/local/save', '/api/connection', '/api/permissions', '/api/config', '/api/state']) {
    assert.equal((await fetch(url(path), { method: 'POST', body: '{}' })).status, 403, path);
  }
  assert.equal((await fetch(url('/api/state'), { method: 'DELETE', headers: { 'X-Token': token } })).status, 405);
});

test('a path the URL parser refuses does not bring the server down', async () => {
  const code = execFileSync('curl', ['-s', '--path-as-is', '-o', '/dev/null', '-w', '%{http_code}', `http://127.0.0.1:${PORT}//`], { encoding: 'utf8' });
  assert.ok(['400', '404', '500'].includes(code), code);
  assert.equal((await fetch(url('/api/panel'))).status, 200);
});

test('retired dashboards, collectors and assets are unavailable', async () => {
  for (const route of ['/api/today', '/api/machine', '/api/stats?from=2026-01-01', '/range.js', '/panel.js',
    '/?view=today', '/?view=machine', '/?range=7d', '/projects.js', '/project-controls.js']) {
    assert.equal((await fetch(url(route))).status, 404, route);
  }
});

test('the editor saves through the real build, and a build refusal restores the file', async () => {
  const created = await post('/api/local/create', { name: 'panel-made', description: 'Made from the panel' });
  assert.equal(created.status, 200, JSON.stringify(created.body));
  const installed = join(home, '.claude', 'skills', 'panel-made', 'SKILL.md');
  assert.equal(existsSync(installed), true);

  const file = (await (await fetch(url(`/api/local/file?path=${encodeURIComponent(created.body.path)}`))).json());
  const good = file.text.replace('# panel-made', '# panel-made\n\nEdited.');
  const saved = await post('/api/local/save', { path: file.path, text: good, baseHash: file.hash });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.match(readFileSync(installed, 'utf8'), /Edited\./);

  const refused = await post('/api/local/save', { path: file.path, text: 'no frontmatter at all', baseHash: saved.body.hash });
  assert.equal(refused.status, 400);
  assert.match(refused.body.error, /frontmatter/);
  assert.equal(readFileSync(join(repo, 'local', file.path), 'utf8'), good);
  assert.match(readFileSync(installed, 'utf8'), /Edited\./);

  const multibyte = `${good}\nUTF-8 crosses chunk boundaries.\n${'🌐€'.repeat(80000)}\n`;
  const long = await post('/api/local/save', { path: file.path, text: multibyte, baseHash: saved.body.hash });
  assert.equal(long.status, 200, JSON.stringify(long.body));
  assert.equal(readFileSync(join(repo, 'local', file.path), 'utf8'), multibyte);
  const back = await post('/api/local/save', { path: file.path, text: good, baseHash: long.body.hash });
  assert.equal(back.status, 200);

  const stale = await post('/api/local/save', { path: file.path, text: 'x', baseHash: file.hash });
  assert.equal(stale.status, 409);
  assert.equal(stale.body.disk, good);

  const removed = await post('/api/local/delete', { name: 'panel-made' });
  assert.equal(removed.status, 200, JSON.stringify(removed.body));
  assert.equal(existsSync(installed), false);
  const restored = await post('/api/local/restore', { id: removed.body.id, name: 'panel-made' });
  assert.equal(restored.status, 200);
  assert.equal(existsSync(installed), true);
});

test('saving work recommendations writes config and executors.md, and a refused list leaves both', async () => {
  const assign = [{ work: 'code and API', executor: 'codex' }, { work: 'screens and copy', executor: 'claude', model: 'sonnet', effort: 'high' }];
  const saved = await post('/api/config', { assign });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.deepEqual(saved.body.state.assignments, assign);
  assert.equal(saved.body.state.configPath, config);
  assert.equal(existsSync(join(repo, 'config.json')), false);
  assert.deepEqual(JSON.parse(readFileSync(config, 'utf8')).executors.assign, assign);
  const table = join(home, '.claude', 'oner', 'session', 'executors.md');
  assert.match(readFileSync(table, 'utf8'), /\| code and API \| codex \| by tier \| by tier \|\n\| screens and copy \| claude \| sonnet \| high \|/);
  assert.deepEqual(saved.body.state.executors.find((e) => e.name === 'cursor').efforts, []);
  assert.deepEqual(saved.body.state.executors.find((e) => e.name === 'codex').efforts, ['low', 'medium', 'high']);
  assert.deepEqual((await post('/api/config', { language: 'English' })).body.state.assignments, assign);
  const invalid = await post('/api/config', { assign: [{ ...assign[0], effort: 'max' }] });
  assert.equal(invalid.status, 400);
  assert.match(readFileSync(table, 'utf8'), /screens and copy \| claude \| sonnet \| high/);
  const refused = await post('/api/config', { assign: [...assign, { work: 'code and API', executor: 'claude' }] });
  assert.equal(refused.status, 400);
  assert.match(refused.body.error, /executors\.assign\.2\.work: repeats an earlier entry/);
  assert.deepEqual(JSON.parse(readFileSync(config, 'utf8')).executors.assign, assign);
  const cleared = await post('/api/config', { assign: [] });
  assert.equal(cleared.status, 200, JSON.stringify(cleared.body));
  assert.doesNotMatch(readFileSync(table, 'utf8'), /Recommendations/);
});

test('tier edits preserve pins and disabled providers, reject invalid effort and restore defaults', async () => {
  const assign = [{ work: 'All code', executor: 'codex', model: 'pinned' }];
  const saved = await post('/api/config', { assign, executors: { codex: false }, tiers: {
    claude: { build: { model: 'sonnet' } }, codex: { light: { effort: 'low' } },
  } });
  assert.equal(saved.status, 200);
  const claude = saved.body.state.executors.find((e) => e.name === 'claude');
  assert.deepEqual(claude.tiers.build, { model: 'sonnet', effort: 'medium' });
  assert.deepEqual(claude.overrides.build, { model: 'sonnet' });
  const table = () => readFileSync(join(home, '.claude', 'oner', 'session', 'executors.md'), 'utf8');
  assert.match(table(), /claude \| build \| sonnet \| medium/);
  assert.match(table(), /All code \| codex \(off\) \| pinned/);
  const invalid = await post('/api/config', { tiers: { codex: { light: { effort: 'max' } } } });
  assert.equal(invalid.status, 400);
  const reset = await post('/api/config', { tiers: { claude: { build: { model: null } } } });
  assert.equal(reset.status, 200);
  assert.match(table(), /claude \| build \| opus \| medium/);
  const { executors } = JSON.parse(readFileSync(config, 'utf8'));
  assert.deepEqual(executors.codex, { enabled: false, light: { effort: 'low' } });
  assert.deepEqual(executors.assign, assign);
  assert.equal(executors.claude.build, undefined);
  await post('/api/config', { assign: [], executors: { codex: true }, tiers: { codex: { light: { effort: null } } } });
});

test('saving a personal repository downloads files and clearing it keeps the checkout', async () => {
  const remote = join(home, 'personal-remote');
  mkdirSync(remote);
  execFileSync('git', ['-C', remote, 'init', '-q', '-b', 'main']);
  writeFileSync(join(remote, 'downloaded.md'), 'Personal repository download.\n');
  execFileSync('git', ['-C', remote, 'add', '--all']);
  execFileSync('git', ['-C', remote, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'personal files']);
  const saved = await post('/api/config', { localRepository: remote });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.equal(saved.body.state.localRepository, remote);
  assert.equal(readFileSync(join(repo, 'local', 'downloaded.md'), 'utf8'), 'Personal repository download.\n');
  assert.equal(JSON.parse(readFileSync(config, 'utf8')).local.repository, remote);
  const cleared = await post('/api/config', { localRepository: null });
  assert.equal(cleared.status, 200, JSON.stringify(cleared.body));
  assert.equal(cleared.body.state.localRepository, null);
  assert.equal(existsSync(join(repo, 'local', '.git')), true);
  assert.equal(readFileSync(join(repo, 'local', 'downloaded.md'), 'utf8'), 'Personal repository download.\n');
  const refused = await post('/api/config', { localRepository: 'ext::unsafe' });
  assert.equal(refused.status, 400);
  assert.equal(JSON.parse(readFileSync(config, 'utf8')).local.repository, null);
});

test('team connection stages real Git clones and protects work when switching', async (t) => {
  const wrapper = join(home, 'bin', 'git');
  const actual = execFileSync('which', ['git'], { encoding: 'utf8' }).trim();
  const git = (...args) => execFileSync(actual, args, { env });
  const dir = join(env.ONER_WORKSPACE, 'team');
  const remote = 'https://example.test/';
  const change = (body) => post('/api/connection', body);
  const read = async () => (await fetch(url('/api/connection'))).json();
  for (const name of ['first', 'second', 'broken']) git('init', '-q', '-b', 'main', join(home, name));
  const broken = join(home, 'broken');
  writeFileSync(join(broken, 'oner.json'), '{"format":1}');
  mkdirSync(join(broken, 'projects'));
  writeFileSync(join(broken, 'projects', 'bad.json'), '{');
  git('-C', broken, 'add', '.');
  git('-C', broken, '-c', 'user.name=Demo', '-c', 'user.email=demo@example.test', 'commit', '-qm', 'Malformed project');
  // Simulate the anonymous Git host only. Signed-in Git reads the local fixtures.
  writeFileSync(wrapper, `#!/bin/sh
if [ "$GIT_CONFIG_GLOBAL" = /dev/null ]; then echo "Authentication failed" >&2; exit 1; fi
exec "${actual}" -c "url.${home}/.insteadOf=${remote}" "$@"
`, { mode: 0o755 });
  t.after(() => rmSync(wrapper));
  const initial = await read();
  const first = await change({ version: initial.version, url: remote + 'first' });
  assert.equal(first.body.repository, 'example.test/first');
  assert.equal(existsSync(join(env.ONER_WORKSPACE, 'access')), false);
  const { version } = first.body;
  assert.equal((await change({ version: initial.version, personal: true })).status, 400);
  for (const name of ['broken', 'missing']) {
    const refused = await change({ version, url: remote + name });
    assert.equal(refused.status, 400);
    assert.doesNotMatch(refused.body.error, /example.test|broken|missing/);
    assert.deepEqual(await read(), first.body);
    assert.equal(git('-C', join(dir, 'repo'), 'config', 'remote.origin.url').toString().trim(), remote + 'first');
  }
  const named = await change({ name: 'studio', create: true, url: remote + 'second' });
  assert.equal(named.body.repository, 'example.test/second');
  assert.equal((await change({ name: 'studio', create: true, url: remote + 'first' })).status, 400);
  const permissions = () => post('/api/permissions', {});
  const initialAccess = (await permissions()).body;
  assert.equal('terminal' in initialAccess, false);
  assert.equal('workspacePath' in initialAccess, false);
  assert.deepEqual(initialAccess.workspaces.map(item => item.name), ['default', 'studio']);
  assert.equal((await read()).repository, 'example.test/first');
  const studio = join(env.ONER_WORKSPACE, 'teams', 'studio');
  const project = 'p-aaaaaaaaaa';
  const origins = Array.from({ length: 51 }, (_, index) => 'example.test/group/repository-' + index);
  const projectFile = join(studio, 'repo', 'projects', project + '.json');
  mkdirSync(join(studio, 'repo', 'projects'));
  writeFileSync(projectFile, JSON.stringify({
    id: project, name: 'Studio', purpose: 'A shared project',
    repos: Object.fromEntries(origins.map(origin => [origin, { role: 'app' }])),
  }));
  const detail = await fetch(url('/api/workspace?name=studio&project=' + project));
  assert.equal((await detail.json()).repos.length, 51);
  assert.equal((await fetch(url('/api/workspace?project=' + project))).status, 404);
  assert.equal((await (await fetch(url('/api/workspace?name='))).json()).team, null);
  const batch = { name: 'studio', origins, mode: 'personal', version: initialAccess.version };
  assert.equal((await post('/api/permissions', batch)).status, 400);
  assert.equal(existsSync(join(env.ONER_WORKSPACE, 'access')), false);
  const current = (await permissions()).body;
  assert.equal(current.repositories.filter(row => row.mode === 'unclassified').length, 51);
  const attempts = await Promise.all([0, 1].map(() => post('/api/permissions', { ...batch, version: current.version })));
  assert.deepEqual(attempts.map(result => result.status).sort(), [200, 400]);
  const updated = attempts.find(result => result.status === 200);
  assert.equal(updated.body.repositories.filter(row => row.mode === 'personal').length, 51);
  assert.equal((await post('/api/permissions', { ...batch, version: current.version })).status, 400);
  const disconnect = { name: 'studio', version: named.body.version, personal: true };
  assert.equal((await change(disconnect)).status, 400);
  if (process.env.PLAYWRIGHT_CORE) {
    const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE);
    const browser = await chromium.launch();
    t.after(() => browser.close());
    const page = await browser.newPage({ hasTouch: true });
    page.setDefaultTimeout(5000);
    await page.route('https://**', route => route.abort());
    await page.goto(url('/?view=settings&section=team'));
    await choose(page, '#connection-name', /^studio ·/);
    await page.waitForSelector('#permission-list .project');
    assert.match(await page.textContent('#connection-name'), /studio.*example.test\/second/i);
    assert.equal(await page.isVisible('#team-url'), false);
    await page.locator('#permission-list .project input').first().press('Space');
    assert.equal(await page.textContent('#selection-count'), '51 of 51 selected');
    await page.click('#settings-nav [data-section=general]');
    await page.click('#settings-nav [data-section=team]');
    assert.equal(await page.textContent('#connection-message'), '');
    assert.equal(await page.textContent('#selection-count'), '51 of 51 selected');
    await page.fill('#permission-search', 'repository-50');
    assert.equal(await page.textContent('#selection-count'), '0 of 1 selected');
    await page.setViewportSize({ width: 360, height: 720 });
    await page.tap('#select-visible');
    assert.equal(await page.textContent('#selection-count'), '1 of 1 selected');
    assert.equal(await page.textContent('#apply-access'), 'Save permissions');
    assert.equal(await page.locator('#access-command').count(), 0);
    await choose(page, '#permission-mode', 'Team');
    assert.equal(await page.isEnabled('#apply-access'), true);
    await choose(page, '#permission-mode', 'Personal');
    await page.tap('#apply-access');
    await page.waitForSelector('#permission-message:has-text("Updated 1 repository.")');
    assert.equal(await page.textContent('#selection-count'), '0 of 1 selected');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - document.body.clientWidth), 0);
    await page.reload();
    await page.waitForSelector('#permission-list .project');
    assert.match(await page.textContent('#connection-name'), /^studio ·/);
    assert.equal(await page.textContent('#selection-count'), '0 of 51 selected');
    await page.goto(url('/?view=workspace&name=studio'));
    await page.waitForSelector('#workspace details');
    assert.match(await page.textContent('#workspace-view'), /studio.*example.test\/second/i);
    assert.doesNotMatch(await page.textContent('#workspace'), /null/);
    await page.route('**/api/workspace*', route => route.fulfill({ status: 500, json: { error: 'Unavailable' } }), { times: 1 });
    await page.click('#workspace-refresh');
    await page.waitForSelector('#workspace .notice');
    assert.equal(await page.isVisible('#workspace-view'), true);
    await choose(page, '#workspace-view', 'Personal runs only');
    await page.waitForSelector('#workspace details', { state: 'detached' });
    await choose(page, '#workspace-view', /^studio ·/);
    await page.waitForSelector('#workspace details');
    await page.tap('#view-workspace a[data-view-link=settings]');
    await page.waitForSelector('#permission-list .project');
    assert.match(await page.textContent('#connection-name'), /^studio ·/);
    assert.equal((await permissions()).body.version, updated.body.version);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.click('#settings-nav [data-section=general]');
    await page.click('#settings-nav [data-section=team]');
    await choose(page, '#connection-name', /^Default ·/i);
    await page.waitForSelector('#connection-name:enabled');
    await page.goBack();
    await page.goBack();
    await page.waitForSelector('#permission-list .project');
    assert.equal(new URL(page.url()).searchParams.get('name'), 'studio');
    assert.match(await page.textContent('#connection-name'), /^studio ·/);
    await page.click('#settings-nav [data-section=general]');
    await page.click('#settings-nav [data-section=team]');
    await choose(page, '#connection-name', /^Default ·/i);
    await page.goBack();
    await page.click('#settings-nav [data-section=team]');
    await page.waitForSelector('#permission-list .project');
    assert.equal(new URL(page.url()).searchParams.get('name'), 'studio');
    assert.match(await page.textContent('#connection-name'), /^studio ·/);
  }
  rmSync(projectFile);
  mkdirSync(join(studio, 'launch'));
  writeFileSync(join(studio, 'launch', 'run.json'), '{"state":"running"}');
  assert.match((await change(disconnect)).body.error, /active team tasks/);
  rmSync(join(studio, 'launch', 'run.json'));
  assert.equal((await change(disconnect)).body.repository, null);
  assert.equal((await read()).repository, 'example.test/first');
  for (const [file, text] of [
    ['launch/run.json', '{"state":"running"}'],
    ['launch/run.json', '{"state":"claiming"}'],
    ['pending/edit.json', JSON.stringify({ team: remote + 'first' })],
    ['repo/unshared', 'draft'],
  ]) {
    mkdirSync(join(dir, file.split('/')[0]), { recursive: true });
    writeFileSync(join(dir, file), text);
    const blocked = await change({ version, personal: true });
    assert.equal(blocked.status, 400);
    if (text.includes('claiming')) assert.match(blocked.body.error, /Retry unconfirmed/);
    assert.equal((await change({ version, url: remote + 'second' })).status, 400);
    assert.equal(readFileSync(join(dir, file), 'utf8'), text);
    rmSync(join(dir, file));
  }
  mkdirSync(join(dir, 'launch', 'stale.lock'));
  writeFileSync(join(dir, 'launch', 'stale.lock', 'pid'), '2147483647');
  const second = await change({ version, url: remote + 'second' });
  assert.equal(second.body.repository, 'example.test/second');
  assert.equal((await change({ version: second.body.version, personal: true })).body.repository, null);
});

test('published projects route rules and a single save resolves overlapping workspaces', {
  skip: !process.env.PLAYWRIGHT_CORE && 'Set PLAYWRIGHT_CORE to run Chromium',
}, async (t) => {
  const origin = 'example.test/demo/shop';
  const checkout = join(home, 'shop');
  const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, ...args], { env });
  mkdirSync(checkout);
  git(checkout, 'init', '-q');
  git(checkout, 'remote', 'add', 'origin', 'https://' + origin);
  const workspace = (...args) => execFileSync(process.execPath, [join(repo, 'skills/oneshot/workspace.mjs'), ...args],
    { cwd: checkout, env, encoding: 'utf8' });
  function publish(name) {
    const dir = join(env.ONER_WORKSPACE, 'teams', name);
    const clone = join(dir, 'repo');
    mkdirSync(join(clone, 'projects'), { recursive: true });
    t.after(() => rmSync(dir, { recursive: true }));
    const remote = join(home, name + '.git');
    writeFileSync(join(dir, 'config.json'), JSON.stringify({ mode: 'team', remote, branch: 'main' }));
    const id = 'p-bbbbbbbbbb';
    writeFileSync(join(clone, 'projects', id + '.json'), JSON.stringify({
      id, name: 'Shop', purpose: 'Demo', repos: { [origin]: { role: 'app' } }, rules: { demo: { text: 'Follow ' + name } },
    }));
    git(clone, 'init', '-q', '-b', 'main');
    git(clone, 'add', '.');
    git(clone, '-c', 'user.name=Demo', '-c', 'user.email=demo@example.test', 'commit', '-qm', 'Publish shop');
    git(clone, 'init', '--bare', '-q', '-b', 'main', remote);
    git(clone, 'remote', 'add', 'origin', remote);
    git(clone, 'push', '-q', 'origin', 'main');
  }
  publish('east');
  const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE);
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 360, height: 720 } });
  page.setDefaultTimeout(5000);
  await page.route('https://**', route => route.abort());
  await page.goto(url('/?view=settings&section=team&name=east'));
  const status = page.locator('#permission-list .mode');
  assert.equal(await status.textContent(), 'Rules only');
  assert.match(workspace('context'), /Follow east/);
  publish('west');
  await page.reload();
  assert.equal(await status.textContent(), 'Choose workspace · east, west');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - document.body.clientWidth), 0);
  for (const [mode, label] of [['rules', 'Rules only'], ['team', 'Team'], ['personal', 'Personal']]) {
    await page.check('#permission-list input');
    await choose(page, '#permission-mode', label);
    await page.click('#apply-access');
    await page.waitForSelector('#selection-count:has-text("0 of 1 selected")');
    assert.equal(await status.textContent(), label);
    assert.match(workspace('access'), mode === 'personal' ? /personal/ : new RegExp(mode + ' east'));
    if (mode === 'rules') {
      const context = workspace('context');
      assert.match(context, /Follow east/);
      assert.doesNotMatch(context, /Follow west/);
    }
  }
});

test('settings preserve drafts through keyboard navigation, history, validation and mobile saves', {
  skip: !process.env.PLAYWRIGHT_CORE && 'Set PLAYWRIGHT_CORE to run Chromium',
}, async (t) => {
  const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE);
  const assign = [{ work: 'Design', executor: 'codex', model: 'demo', effort: 'high' }];
  assert.equal((await post('/api/config', { assign })).status, 200);
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  await page.route('https://**', (route) => route.abort());
  await page.goto(url('/?view=settings&section=workflow'));
  await page.fill('#parallel', '999999999999999999999');
  await page.locator('#settings-nav [data-section=general]').press('Enter');
  await page.fill('#language', 'German');
  await page.goBack();
  assert.equal(await page.inputValue('#parallel'), '999999999999999999999');
  await page.goForward();
  assert.equal(await page.inputValue('#language'), 'German');
  await page.click('#save');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'parallel');
  await page.click('#discard');
  assert.equal(await page.inputValue('#parallel'), '');
  assert.equal(await page.locator('#parallel').evaluate((field) => field.validity.valid), true);
  await page.setViewportSize({ width: 360, height: 720 });
  const categories = { general: 'General', agents: 'Agents', team: 'Team workspace', personal: 'Personal files',
    skills: 'Skills', reviews: 'Reviews', delegation: 'Delegation', workflow: 'Workflow' };
  for (const key of Object.keys(categories)) {
    await choose(page, '#category', categories[key]);
    assert.equal(await page.locator('[data-category]:visible').first().getAttribute('data-category'), key);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - document.body.clientWidth), 0, key);
  }
  await page.fill('#parallel', '3');
  await choose(page, '#release', 'Merge automatically');
  await choose(page, '#category', 'Delegation');
  const provider = page.locator('#delegate-codex');
  const enabled = await provider.isChecked();
  await provider.click();
  await page.click('#save');
  await page.waitForSelector('#result');
  assert.match(await page.textContent('#result'), /Saved and rebuilt/);
  const saved = JSON.parse(readFileSync(config));
  assert.equal(saved.orchestration.parallel, 3);
  assert.equal(saved.oneshot.release, 'production');
  assert.equal(saved.executors.codex.enabled, !enabled);
  assert.deepEqual(saved.executors.assign, assign);
  await page.click('[aria-label="Settings and tools"]');
  await page.click('[href="/?view=workspace"]');
  await page.click('#view-workspace a[data-view-link=settings]');
  await page.fill('#team-url', 'https://reader:password@example.test/repo');
  await page.click('#connect');
  await page.waitForSelector('#connection-message.error');
  assert.doesNotMatch(await page.textContent('#connection-message'), /password@example/);
  assert.doesNotMatch(page.url(), /reader/);
});

test('one broken workspace leaves the other workspace choices available', async (t) => {
  const dir = join(env.ONER_WORKSPACE, 'teams', 'broken');
  mkdirSync(dir, { recursive: true });
  t.after(() => rmSync(dir, { recursive: true }));
  writeFileSync(join(dir, 'config.json'), '{');
  const data = await (await fetch(url('/api/workspace?name=broken'))).json();
  assert.equal(data.team.error, true);
  assert.ok(data.connections.some(item => item.name === 'default'));
  assert.equal(data.connections.find(item => item.name === 'broken').error, true);
  assert.equal((await (await fetch(url('/api/workspace?name='))).json()).team, null);
});

test('a failed revision read does not report an update', async () => {
  const head = join(repo, '.git', 'HEAD');
  renameSync(head, head + '.saved');
  try {
    assert.equal((await (await fetch(url('/api/panel'))).json()).outdated, false);
  } finally {
    renameSync(head + '.saved', head);
  }
});

test('a legacy server shows recovery instructions instead of empty workspace controls', {
  skip: !process.env.PLAYWRIGHT_CORE && 'Set PLAYWRIGHT_CORE to run Chromium',
}, async (t) => {
  const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE);
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  await page.route('https://**', route => route.abort());
  await page.route('**/api/panel', route => route.fulfill({ json: { app: 'oner-panel', pid: 1 } }));
  await page.route('**/api/workspace*', route => route.fulfill({ json: { runs: [], path: 'local' } }));
  await page.route('**/api/connection*', route => route.fulfill({ json: { repository: null } }));
  await page.goto(url('/?view=workspace'));
  await page.waitForSelector('#workspace > :not(.loading)');
  assert.match(await page.textContent('#panel-update'), /oner.*terminal/i);
  assert.equal(await page.isVisible('#workspace-view'), false);
  assert.match(await page.textContent('#workspace'), /oner.*terminal/i);
  await page.click('#view-workspace a[data-view-link=settings]');
  await page.waitForSelector('#connection-message.error');
  assert.equal(await page.isVisible('#connection-name'), false);
  assert.match(await page.textContent('#connection-message'), /oner.*terminal/i);
  await page.unroute('**/api/connection*');
  await page.click('#retry-connection');
  await page.waitForSelector('#connection-name:enabled');
  assert.match(await page.textContent('#connection-name'), /default/i);
  await page.goto(url('/?view=settings&section=team&name=missing'));
  await page.waitForSelector('#connection-message.error');
  assert.equal(await page.textContent('#connection-name'), 'Choose a workspace');
  await choose(page, '#connection-name', /^Default ·/i);
  await page.waitForSelector('#team-url:enabled');
});

test('a server left from before an update of this checkout is replaced', async (t) => {
  let clean, draft;
  if (process.env.PLAYWRIGHT_CORE) {
    const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE);
    const browser = await chromium.launch();
    t.after(() => browser.close());
    clean = await browser.newPage();
    draft = await browser.newPage();
    for (const page of [clean, draft]) {
      page.setDefaultTimeout(5000);
      await page.route('https://**', route => route.abort());
    }
    await clean.goto(url('/?view=workspace'));
    await draft.goto(url('/?view=settings'));
    await draft.fill('#language', 'Italian');
  }
  const before = await (await fetch(url('/api/panel'))).json();
  execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'update']);
  const script = join(repo, 'ui', 'app.js');
  const original = readFileSync(script, 'utf8');
  writeFileSync(script, original + '\n// updated');
  assert.equal((await (await fetch(url('/app.js'))).text()).endsWith('// updated'), false);
  assert.equal((await (await fetch(url('/api/panel'))).json()).outdated, true);
  if (clean) {
    await clean.evaluate(() => window.dispatchEvent(new Event('focus')));
    await clean.waitForSelector('#panel-update');
  }
  const run = await exec(['--open']);
  assert.equal(run.code, 0, run.out);
  const after_ = await (await fetch(url('/api/panel'))).json();
  assert.notEqual(after_.pid, before.pid);
  assert.notEqual(after_.revision, before.revision);
  if (clean) {
    await Promise.all([clean.waitForEvent('load'), clean.evaluate(() => window.dispatchEvent(new Event('focus')))]);
    assert.equal(await clean.isVisible('#panel-update'), false);
    await draft.evaluate(() => window.dispatchEvent(new Event('focus')));
    await draft.waitForSelector('#panel-update');
    assert.equal(await draft.inputValue('#language'), 'Italian');
    await draft.route(url('/?view=settings'), async route => {
      const response = await route.fetch();
      const body = (await response.text()).replace(/name="draft-profile" content="[^"]+"/, 'name="draft-profile" content="other"');
      await route.fulfill({ response, body });
    }, { times: 1 });
    await draft.click('#save');
    await draft.waitForSelector('#result.error');
    assert.notEqual(JSON.parse(readFileSync(config)).language, 'Italian');
    await draft.click('#save');
    await draft.waitForSelector('#result[role=status]');
    assert.equal(JSON.parse(readFileSync(config)).language, 'Italian');
  }
});

test('launching after a local script edit serves the changed script without a commit', async () => {
  const script = join(repo, 'ui', 'app.js');
  writeFileSync(script, readFileSync(script, 'utf8') + '\n// local edit');
  assert.equal((await (await fetch(url('/api/panel'))).json()).outdated, true);
  const run = await exec(['--open']);
  assert.equal(run.code, 0, run.out);
  assert.ok((await (await fetch(url('/app.js'))).text()).endsWith('// local edit'));
});

async function openProfile(environment) {
  const run = await exec(['--open'], { ...env, ONER_WORKSPACE: undefined, XDG_DATA_HOME: undefined, ...environment });
  assert.equal(run.code, 0, run.out);
  const address = /Panel: (http:\/\/127\.0\.0\.1:\d+)/.exec(run.out)[1];
  assert.notEqual(address, url(''));
  return { address, ...await (await fetch(address + '/api/panel')).json() };
}

test('the panel tracks its own revision when launched from another Git checkout', async (t) => {
  const other = join(home, 'other');
  execFileSync('git', ['init', '-q', other]);
  const panel = await openProfile({ XDG_DATA_HOME: other, GIT_DIR: join(other, '.git') });
  t.after(() => process.kill(panel.pid));
  assert.equal(panel.revision, execFileSync('git', ['-C', repo, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim());
});

test('different XDG workspace directories open separate panels on the same revision', async (t) => {
  const ids = new Set();
  for (const profile of ['first', 'second']) {
    const panel = await openProfile({ XDG_DATA_HOME: join(home, profile) });
    assert.ok(!ids.has(panel.panelId));
    t.after(() => process.kill(panel.pid));
    ids.add(panel.panelId);
    assert.equal((await (await fetch(panel.address + '/api/workspace')).json()).path, '~/' + profile + '/oner/workspace');
  }
});

test('moving the default workspace keeps the open panel identity', async (t) => {
  const profile = { HOME: join(home, 'moving'), ONER_WORKSPACE: undefined, XDG_DATA_HOME: undefined };
  mkdirSync(join(profile.HOME, '.local/share/oner/workspace'), { recursive: true });
  const before = await openProfile(profile);
  t.after(() => process.kill(before.pid));
  execFileSync(process.execPath, [join(repo, 'skills/oneshot/workspace.mjs'), 'where'], { cwd: repo, env: { ...env, ...profile } });
  assert.ok(existsSync(join(profile.HOME, '.oner/workspace')));
  const after = await openProfile(profile);
  if (before.pid !== after.pid) t.after(() => process.kill(after.pid));
  assert.equal(after.panelId, before.panelId);
});

test('a config.json with a mistake still serves the panel', async () => {
  writeFileSync(config, '{ "language": 5 }');
  const port = PORT + 30;
  const child = spawn(process.execPath, ['bin/ui.mjs', '--port', String(port)], { cwd: repo, env, stdio: ['ignore', 'pipe', 'inherit'] });
  try {
    await new Promise((done) => child.stdout.once('data', done));
    assert.equal((await fetch(`http://127.0.0.1:${port}/projects`)).status, 200);
    const state = await fetch(`http://127.0.0.1:${port}/api/state`);
    assert.equal(state.status, 400);
    assert.match((await state.json()).error, /language/);
  } finally {
    child.kill();
    rmSync(config);
  }
});

test('Projects links the same workspace project from search, settings, plans and imported records', {
  skip: !process.env.PLAYWRIGHT_CORE && 'Set PLAYWRIGHT_CORE to run Chromium',
}, async t => {
  const profile = join(home, 'directory');
  const root = join(profile, 'oner/workspace');
  const put = (folder, file, value) => {
    mkdirSync(join(root, folder), { recursive: true });
    writeFileSync(join(root, folder, file), JSON.stringify(value));
  };
  const id = 'p-aaaaaaaaaa';
  const name = 'Visual Portfolio';
  put('team', 'config.json', { mode: 'team', remote: 'https://example.test/team/work.git', branch: 'main' });
  put('team/repo/projects', id + '.json', { id, name, repos: { 'example.test/studio/gallery': { role: 'app' } } });
  const scope = createHash('sha256').update(JSON.stringify(['default', 'example.test/team/work'])).digest('hex');
  put('projects/work', 'imports.json', { catalog: scope, pilotProject: `team:${scope}:${id}` });
  const document = { ...sourceItem, plan: 'Spring release' };
  put('projects/work', 'visual-portfolio.json', { version: 1, project: { id: 'visual-portfolio', name }, items: [document] });
  const task = { ...sourceItem, kind: 'task', bucket: 'work', plan: null, uuid: 'independent', id: 'TEST-1', title: 'Review captions' };
  put('projects/work', 'catalog.json', { version: 1, projects: [{ id, name: 'Spring release', items: [document, task] }] });
  const panel = await openProfile({ XDG_DATA_HOME: profile });
  t.after(() => process.kill(panel.pid));
  const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE);
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  await page.route('https://**', route => route.abort());
  await page.goto(panel.address + '/projects?view=projects');
  const matches = page.locator('main a.row', { hasText: name });
  await matches.first().waitFor();
  assert.equal(await matches.count(), 1);
  assert.equal(await page.locator('main a.row', { hasText: 'Spring release' }).count(), 0);
  const href = await matches.getAttribute('href');
  assert.equal(new URL(href, panel.address).searchParams.get('project').endsWith(':' + id), true);
  await page.keyboard.press('Control+k');
  const search = page.locator('[role=dialog] input');
  assert.equal(await search.getAttribute('aria-label'), 'Search projects');
  await search.fill(name);
  assert.deepEqual(await page.locator('#results a').evaluateAll(rows => rows.map(a => a.getAttribute('href'))), [href]);
  await search.press('Enter');
  await page.locator('main a.row', { hasText: 'Review captions' }).waitFor();
  assert.equal(page.url(), panel.address + href);
  assert.equal(await page.title(), name + ' · Oner');
  await page.goto(panel.address + href + '&bucket=plans');
  await page.getByText('Spring release', { exact: false }).first().waitFor();
  assert.equal(await page.locator('main .list .row').count(), 1);
  await page.locator('main .list .row').click();
  await page.locator('article').waitFor();
  assert.equal(page.url(), panel.address + '/projects?item=sample-uuid');
  assert.equal(await page.locator('.crumbs a').getAttribute('href'), href + '&bucket=library');
  await page.goto(panel.address + '/projects?project=personal');
  await page.locator('main h1').waitFor();
  assert.equal(await page.title(), 'Personal · Oner');
  await page.goto(panel.address + '/?view=workspace');
  assert.equal(await page.locator('#view-workspace a[href="/projects?view=projects"]').textContent(), 'Projects');
  await page.locator('#workspace summary').first().click();
  assert.equal(await page.getByRole('link', { name: 'Open project' }).getAttribute('href'), href);
});
