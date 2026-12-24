import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { after, before, test } from 'node:test';
import { fetchWith, launch, letIn } from './let-in.mjs';

const source = resolve('.');
const PORT = 4890 + (process.pid % 50);
let home;
let repo;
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
  for (const name of ['osascript', 'xdg-open']) {
    writeFileSync(join(bin, name), `#!/bin/sh\necho "$1" >> "${openLog}"\n[ "$1" != - ] || cat > /dev/null\n`);
    chmodSync(join(bin, name), 0o755);
  }
  writeFileSync(join(bin, 'xdg-mime'), '#!/bin/sh\n[ "$3" = text/html ] && echo "${HTML_APP:-$WEB_APP}" || echo "$WEB_APP"\n');
  chmodSync(join(bin, 'xdg-mime'), 0o755);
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
let cookie;
const fetch = fetchWith(() => cookie);
async function post(path, body) {
  const res = await fetch(url(path), { method: 'POST', headers: { 'X-Token': token, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return { status: res.status, body: await res.json() };
}

test('any number of --open runs leave one server and open the browser each time', async () => {
  const runs = await Promise.all([exec(['--open']), exec(['--open']), exec(['--open'])]);
  for (const run of runs) assert.equal(run.code, 0, run.out);
  const ports = new Set(runs.map((r) => /Oner: http:\/\/127\.0\.0\.1:(\d+)/.exec(r.out)?.[1]));
  assert.deepEqual([...ports], [String(PORT)]);
  const again = await exec([]);
  assert.equal(again.code, 0);
  assert.match(again.out, new RegExp(`:${PORT}/`));
  const { pid } = await (await fetch(url('/api/panel'))).json();
  assert.ok(pid);
  const opened = () => (existsSync(openLog) ? readFileSync(openLog, 'utf8').trim().split('\n').length : 0);
  for (let i = 0; i < 50 && opened() < 3; i++) await new Promise((r) => setTimeout(r, 50));
  assert.equal(opened(), 3);
  // Every account can read the arguments of a command, so the browser gets a private file and not the link.
  assert.doesNotMatch(readFileSync(openLog, 'utf8'), /key=/);
  const opening = join(home, '.oner', `open-oner-${PORT}.html`);
  const files = [join(home, '.oner', 'server.key')];
  if (process.platform !== 'darwin') {
    assert.equal(readFileSync(openLog, 'utf8').split('\n')[0], 'file://' + opening);
    files.push(opening);
  }
  for (const file of files) assert.equal(statSync(file).mode & 0o777, 0o600, file);
  cookie = await letIn(runs[0].out);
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

async function until(check) {
  for (let i = 0; i < 100; i++) {
    if (await check()) return;
    await new Promise(resolve => setTimeout(resolve, 30));
  }
  assert.fail('Timed out: ' + check);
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
  await page.reload();
  await page.waitForSelector('#settings-location');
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

test('project pages link to search results, protect drafts and copy a stable prompt', {
  skip: !process.env.PLAYWRIGHT_CORE && 'Set PLAYWRIGHT_CORE to run Chromium',
}, async t => {
  const description = 'Read about redwoods\r\n\r\n![Example](https://example.test/a.jpg)\r\n' +
    '[Field guide](https://example.test/guide)\r\n~~~js\r\nconst x = 1;\r\n~~~';
  seed([{ ...sourceItem, kind: 'task', bucket: 'work', description, status: 'In progress',
    comments: [...sourceItem.comments, { author: 'Sam', client: 'Amp', body: 'Watered the beds' }, { author: 'Sam', client: 'Amp', executor: 'Amp · Claude Opus 5.5', body: 'Agent checklist\n\nhttps://github.com/example/app/pull/7', agentActivity: true, createdAt: new Date().toISOString() }] },
    { ...sourceItem, uuid: 'agent', id: 'TEST-43', title: 'Agent summary', agentActivity: true }]);
  writeFileSync(join(projectsDir(), 'roster.json'), JSON.stringify({ version: 1, people: ['Robin', 'Alex'], me: 'Alex' }));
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
  await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { value: undefined }));
  await page.getByRole('button', { name: 'More details' }).click();
  await page.click('.copy button');
  assert.equal(await page.inputValue('.copy textarea'),
    'Study TEST-42 and start implementation.\n' + page.url() + '\nhttps://example.test/guide');
  await page.keyboard.press('Escape');
  await page.locator('.copy').waitFor({ state: 'detached' });
  const other = await context.newPage();
  await other.goto(page.url());
  const comment = page.getByRole('textbox', { name: 'Comment' });
  await comment.fill('Keep this draft');
  assert.equal(await page.getByRole('button', { name: 'Edit', exact: true }).count(), 0);
  assert.equal(await page.getByText('Agent checklist').count(), 0);
  // An agent comment from before models were stored names the agent alone.
  assert.equal(await page.locator('.comment:has-text("Watered the beds") .line').innerText(), 'Amp\nfor Sam');
  await page.locator('.o-props a[href="https://github.com/example/app/pull/7"]').waitFor();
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
  const assignee = page.getByRole('button', { name: 'Assignee', exact: true });
  await assignee.click();
  const options = page.getByRole('textbox', { name: 'Search Assignee' });
  await options.fill('Alex');
  await options.press('Enter');
  await until(async () => (await current()).assignee === 'Alex');
  for (const status of ['Paused', 'In progress']) {
    await other.getByRole('combobox', { name: 'Status' }).click();
    await other.getByRole('option', { name: status, exact: true }).click();
    await until(async () => (await current()).status === status);
  }
  const today = new Date().toLocaleDateString('en', { month: 'short', day: 'numeric', year: 'numeric' });
  await other.evaluate(() => { window.article = document.querySelector('article'); });
  await other.getByRole('button', { name: 'Show agent notes' }).click();
  await other.getByText('Agent checklist').waitFor();
  assert.equal(await other.locator('.comment:has-text("Agent checklist") .line').innerText(), 'Amp · Claude Opus 5.5\nfor Sam\n' + today + '\nNote');
  assert.ok(await other.evaluate(() => window.article.isConnected), 'agent comments open without rebuilding the page');
  await other.getByRole('button', { name: 'Hide agent notes' }).click();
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
  await page.getByRole('menuitem', { name: 'Bug' }).click();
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
  const article = page.locator('article');
  await article.locator('.prose[contenteditable]').waitFor();
  assert.equal(await article.evaluate(el => el.querySelector('#discussion').getBoundingClientRect().top < el.getBoundingClientRect().bottom), true);
  assert.equal(await article.evaluate(e => e.scrollWidth === e.clientWidth && e.scrollHeight > e.clientHeight), true);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.mouse.move(0, 0);
  const width = await article.evaluate(e => e.clientWidth);
  await article.hover();
  assert.equal(await article.evaluate(e => e.clientWidth), width);
  await page.getByRole('textbox', { name: 'Comment' }).fill('Review the notes');
  await page.getByRole('button', { name: 'Send comment' }).click();
  await article.locator('.comment').getByText('Review the notes', { exact: true }).waitFor();
  await page.waitForFunction(() => { const el = document.querySelector('article'); return el.querySelector('.comment:last-child').getBoundingClientRect().bottom <= el.getBoundingClientRect().bottom; });
  const comments = (await getProjects()).items.find(i => i.uuid === 'large-document').comments;
  assert.equal(comments.at(-1).body, 'Review the notes');
});

test('a priority set in the task panel is saved and survives a reload', {
  skip: !process.env.PLAYWRIGHT_CORE && 'Set PLAYWRIGHT_CORE to run Chromium',
}, async t => {
  seed([{ ...sourceItem, uuid: 'ranked', kind: 'task', bucket: 'work', status: 'To do', priority: { value: 0, name: 'No priority' } }]);
  const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE);
  const browser = await launch(chromium, cookie);
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  page.setDefaultTimeout(5000);
  await page.goto(url('/projects?item=ranked'));
  const picker = page.locator('.o-props').getByRole('combobox', { name: 'Priority', exact: true });
  assert.equal(await picker.innerText(), 'Priority');
  await picker.click();
  await page.getByRole('option', { name: 'High' }).click();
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
  await page.locator('.menu').getByRole('button').filter({ hasNotText: 'Personal' }).first().click();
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
  const browser = await launch(chromium, cookie);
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
  const browser = await launch(chromium, cookie);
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
  const browser = await launch(chromium, cookie);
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
  const browser = await launch(chromium, cookie);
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
  const browser = await launch(chromium, cookie);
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
  await page.getByRole('button', { name: 'Assignee: Outside team' }).tap();
  await page.getByRole('button', { name: 'Nobody' }).tap();
  await until(async () => (await current()).assignee === null);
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
  assert.equal(await page.locator('.o-id').innerText(), 'TEST-15 · Archived');
  await page.getByRole('button', { name: 'Restore', exact: true }).tap();
  await until(async () => (await getProjects()).items.find(i => i.uuid === 'record-5').bucket === 'library');
  assert.equal(await page.locator('.o-id').innerText(), 'TEST-15');
  const picker = page.getByRole('button', { name: 'Assignee', exact: true });
  await picker.tap();
  await page.getByLabel('Search Assignee').press('Escape');
  await page.locator('.menu').waitFor({ state: 'detached' });
  assert.equal(await picker.evaluate(node => document.activeElement === node), true);
  assert.equal(await page.locator('.o-id').isVisible(), true);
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
  writeFileSync(join(projectsDir(), 'roster.json'), JSON.stringify({ version: 1, people: ['Robin', 'Alex'], me: 'Alex' }));
  const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE);
  const browser = await launch(chromium, cookie);
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  await page.goto(url('/projects?item=movable&project=unknown'));
  const comment = page.getByRole('textbox', { name: 'Comment' });
  await comment.fill('Already drafted');
  const moved = async () => (await getProjects()).items.find(i => i.uuid === 'movable');
  await page.locator('.o-props').getByRole('button', { name: 'Project', exact: true }).click();
  await page.getByRole('button', { name: 'Personal', exact: true }).click();
  await until(async () => (await moved()).project === 'personal');
  await page.getByRole('button', { name: 'Assignee', exact: true }).click();
  const input = page.getByLabel('Search Assignee');
  await input.fill('Alex');
  await input.press('Control+Enter');
  await until(async () => (await moved()).assignee === 'Alex');
  assert.equal(await comment.inputValue(), 'Already drafted');
  await comment.press('Enter');
  await page.locator('.comment', { hasText: 'Already drafted' }).waitFor();
  await until(async () => (await moved()).comments.at(-1).body === 'Already drafted');
});

test('a forged Host is refused, and a write needs the token', async () => {
  const forged = await new Promise((done) => {
    const child = spawn('curl', ['-s', '-o', '/dev/null', '-w', '%{http_code}', '-H', 'Host: evil.example', url('/api/state')], { stdio: ['ignore', 'pipe', 'ignore'] });
    let out = '';
    child.stdout.on('data', (d) => { out += d; });
    child.on('exit', () => done(out));
  });
  assert.equal(forged, '403');
  for (const path of ['/api/projects', '/api/local/save', '/api/cloud', '/api/config', '/api/state']) {
    assert.equal((await fetch(url(path), { method: 'POST', body: '{}' })).status, 403, path);
  }
  assert.equal((await fetch(url('/api/state'), { method: 'DELETE', headers: { 'X-Token': token } })).status, 405);
});

test('without the cookie another account on this computer gets no data, no token and no write', async () => {
  const stranger = (path, init) => globalThis.fetch(url(path), { redirect: 'manual', ...init });
  for (const path of ['/', '/index.html', '/projects?item=x', '/local/task/ON-1/plan', '/settings/cloud', '/api/projects', '/api/projects?images=1', '/api/cloud', '/api/workspace',
    '/project-images/x', '/project-media/personal/x.png', '/cloud-files/x', '//']) {
    const answer = await stranger(path);
    assert.ok([401, 500].includes(answer.status), path + ' ' + answer.status);
    assert.doesNotMatch(await answer.text(), new RegExp(token), path);
  }
  const write = { method: 'POST', headers: { 'X-Token': token }, body: '{}' };
  for (const path of ['/api/projects', '/api/project-media', '/api/agent', '/api/cloud']) assert.equal((await stranger(path, write)).status, 401, path);
  const [name, value] = cookie.split('=');
  for (const forged of [`${name}=`, `${name}=${value.replace(/^\d+/, '9999999999')}`, `${name}=${value.slice(0, -1)}`, `other=${value}`]) {
    assert.equal((await stranger('/api/projects', { headers: { Cookie: forged } })).status, 401, forged);
  }
});

test('a link lets one browser in once, and only on its own port', async () => {
  const { out } = await exec([]);
  const link = /http:\S+/.exec(out)[0];
  const open = address => globalThis.fetch(address, { redirect: 'manual' });
  assert.equal((await open(link.replace('?key=', '?key=x'))).headers.get('set-cookie'), null);
  const first = await open(link.replace('/?', '/projects?item=x&'));
  assert.equal(first.headers.get('location'), '/projects?item=x');
  assert.match(first.headers.get('set-cookie'), /HttpOnly; SameSite=Lax$/);
  assert.equal((await open(link)).headers.get('set-cookie'), null);
  const other = await openProfile({ XDG_DATA_HOME: join(home, 'elsewhere') });
  try {
    const foreign = /http:\S+/.exec((await exec([])).out)[0].replace(url(''), other.address);
    assert.equal((await open(foreign)).headers.get('set-cookie'), null);
  } finally { process.kill(other.pid); }
});

test('a cookie or link that another account got hold of does not work there', {
  skip: (process.platform !== 'linux' || spawnSync('sudo', ['-n', '-u', 'nobody', 'true']).status !== 0) && 'Needs Linux and sudo without a password',
}, async () => {
  const ask = (...args) => spawnSync('sudo', ['-n', '-u', 'nobody', 'curl', '-sg', '-o', '/dev/null', '-w', '%{http_code} %header{set-cookie}', ...args], { encoding: 'utf8' }).stdout;
  assert.equal((await fetch(url('/api/projects'))).status, 200);
  assert.equal(ask('-H', 'Cookie: ' + cookie, url('/api/projects')), '401 ');
  assert.equal(ask('-H', 'Cookie: ' + cookie, '-H', `Host: 127.0.0.1:${PORT}`, `http://[::ffff:127.0.0.1]:${PORT}/api/projects`), '401 ');
  assert.equal(ask(/http:\S+/.exec((await exec([])).out)[0]), '303 ');
});

test('a link reaches the browser also when an editor opens pages or the browser is a snap', { skip: process.platform === 'darwin' }, async () => {
  const opened = async apps => {
    const count = readFileSync(openLog, 'utf8').split('\n').length;
    assert.equal((await exec(['--open'], { ...env, ...apps })).code, 0);
    await until(() => readFileSync(openLog, 'utf8').split('\n').length > count);
    return readFileSync(openLog, 'utf8').trim().split('\n').at(-1);
  };
  assert.equal(await opened({ HTML_APP: 'editor.desktop', WEB_APP: 'browser.desktop' }), url('/'));
  const common = join(home, 'snap', 'firefox', 'common');
  mkdirSync(common, { recursive: true });
  assert.equal(await opened({ WEB_APP: 'firefox_firefox.desktop' }), `file://${common}/open-oner-${PORT}.html`);
});

test('a program that holds the port and answers as Oner gets no link', async (t) => {
  const { panelId, repo: checkout } = await (await fetch(url('/api/panel'))).json();
  const asked = [];
  // It passes the question on to the real server, whose answer names another port.
  const fake = createServer(async (req, res) => {
    asked.push(req.url);
    const { proof } = await (await fetch(url(req.url))).json();
    res.end(JSON.stringify({ app: 'oner-panel', repo: checkout, panelId, pid: 1, outdated: false, proof }));
  });
  await new Promise(done => fake.listen(0, '127.0.0.1', done));
  const { port } = fake.address();
  const child = spawn(process.execPath, ['bin/ui.mjs', '--port', String(port)], { cwd: repo, env, stdio: ['ignore', 'pipe', 'ignore'] });
  t.after(() => { child.kill(); fake.close(); });
  const out = String(await new Promise(done => child.stdout.once('data', done)));
  assert.notEqual(Number(/127\.0\.0\.1:(\d+)/.exec(out)[1]), port, out);
  assert.ok(asked.length && asked.every(path => path.startsWith('/api/panel?nonce=')));
});

test('a browser without the cookie learns what to do and continues where it was once let in', {
  skip: !process.env.PLAYWRIGHT_CORE && 'Set PLAYWRIGHT_CORE to run Chromium',
}, async (t) => {
  const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE);
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const context = await browser.newContext();
  context.setDefaultTimeout(5000);
  const waiting = await context.newPage();
  await waiting.goto(url('/projects?view=settings').replace('127.0.0.1', 'localhost'));
  await waiting.getByRole('heading', { name: 'Open Oner from a terminal' }).waitFor();
  const { out } = await exec(['--open']);
  const page = await context.newPage();
  const snapshots = [];
  page.on('request', request => { if (new URL(request.url()).pathname === '/api/projects') snapshots.push(request.url()); });
  await page.goto(process.platform === 'darwin' ? /http:\S+/.exec(out)[0] : 'file://' + join(home, '.oner', `open-oner-${PORT}.html`));
  await page.waitForURL(url('/'));
  await page.locator('.o-page').first().waitFor();
  assert.equal(snapshots.filter(address => !address.includes('images=')).length, 1, 'The preloaded snapshot is used: ' + snapshots);
  await waiting.getByRole('dialog', { name: 'Settings' }).waitFor();
  await waiting.waitForURL(url('/settings'));
  // A link clicked on another site, such as a chat, opens too.
  const site = await context.newPage();
  await site.route('https://chat.test/', route => route.fulfill({ contentType: 'text/html', body: `<a href="${url('/projects?view=people')}">Link</a>` }));
  await site.goto('https://chat.test/');
  await site.getByRole('link').click();
  await site.waitForURL(url('/'));
  assert.equal(await site.locator('meta[name=token]').getAttribute('content'), token);
});

test('a key that others could read is replaced, and the server that used it too', async () => {
  const key = join(home, '.oner', 'server.key');
  const before = readFileSync(key, 'utf8');
  const { pid } = await (await fetch(url('/api/panel'))).json();
  chmodSync(key, 0o644);
  const { out } = await exec(['--open']);
  assert.notEqual(readFileSync(key, 'utf8'), before);
  assert.equal(statSync(key).mode & 0o777, 0o600);
  assert.equal((await fetch(url('/api/projects'))).status, 401);
  cookie = await letIn(out);
  assert.equal((await fetch(url('/api/projects'))).status, 200);
  assert.notEqual((await (await fetch(url('/api/panel'))).json()).pid, pid);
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

test('a failed revision read does not report an update', async () => {
  const head = join(repo, '.git', 'HEAD');
  renameSync(head, head + '.saved');
  try {
    assert.equal((await (await fetch(url('/api/panel'))).json()).outdated, false);
  } finally {
    renameSync(head + '.saved', head);
  }
});

test('a server left from before an update of this checkout is replaced', async (t) => {
  let clean;
  if (process.env.PLAYWRIGHT_CORE) {
    const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE);
    const browser = await launch(chromium, cookie);
    t.after(() => browser.close());
    clean = await browser.newPage();
    clean.setDefaultTimeout(5000);
    await clean.route('https://**', route => route.abort());
    await clean.goto(url('/?view=settings'));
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
  }
});

test('launching after a local script edit serves the changed script without a commit', async () => {
  const script = join(repo, 'ui', 'app.js');
  const link = /http:\S+/.exec((await exec([])).out)[0];
  writeFileSync(script, readFileSync(script, 'utf8') + '\n// local edit');
  assert.equal((await (await fetch(url('/api/panel'))).json()).outdated, true);
  const run = await exec(['--open']);
  assert.equal(run.code, 0, run.out);
  assert.ok((await (await fetch(url('/app.js'))).text()).endsWith('// local edit'));
  assert.equal((await globalThis.fetch(link, { redirect: 'manual' })).headers.get('set-cookie'), null, 'A link ends with its server');
});

test('a program that answers as Oner cannot name another process to stop', async (t) => {
  const { panelId, repo: checkout } = await (await fetch(url('/api/panel'))).json();
  const victim = spawn('sleep', ['30'], { stdio: 'ignore' });
  const fake = createServer((_, res) => res.end(JSON.stringify({ app: 'oner-panel', repo: checkout, panelId, pid: victim.pid, outdated: true })));
  await new Promise(done => fake.listen(0, '127.0.0.1', done));
  const { port } = fake.address();
  t.after(() => { victim.kill(); fake.close(); });
  const child = spawn(process.execPath, ['bin/ui.mjs', '--port', String(port)], { cwd: repo, env, stdio: 'ignore' });
  t.after(() => child.kill());
  await Promise.race([new Promise(done => child.once('exit', done)), new Promise(done => victim.once('exit', done)), new Promise(done => setTimeout(done, 1500))]);
  assert.equal(victim.signalCode, null);
});

async function openProfile(environment) {
  const run = await exec(['--open'], { ...env, ONER_WORKSPACE: undefined, XDG_DATA_HOME: undefined, ...environment });
  assert.equal(run.code, 0, run.out);
  const address = /Oner: (http:\/\/127\.0\.0\.1:\d+)/.exec(run.out)[1];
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

