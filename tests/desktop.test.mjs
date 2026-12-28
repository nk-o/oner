import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { chatNotifications } from '../desktop/notifications.mjs';
import { letIn } from './let-in.mjs';

const require = createRequire(import.meta.url);
let electron;
try { electron = require('electron'); } catch {}

test('desktop notifications recover after a Cloud upgrade and distinguish a thread from its visible room', async t => {
  const home = mkdtempSync(join(tmpdir(), 'oner-alerts-'));
  const { HOME, ONER_CLOUD_URL } = process.env;
  let status = 400, feeds = [];
  const server = createServer((req, res) => res.writeHead(status).end(JSON.stringify({ feeds })));
  t.after(() => {
    server.close();
    process.env.HOME = HOME;
    if (ONER_CLOUD_URL === undefined) delete process.env.ONER_CLOUD_URL;
    else process.env.ONER_CLOUD_URL = ONER_CLOUD_URL;
    rmSync(home, { recursive: true, force: true });
  });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  process.env.HOME = home;
  const baseUrl = process.env.ONER_CLOUD_URL = `http://127.0.0.1:${server.address().port}`;
  const dir = join(home, '.oner/cloud');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'session.json'), JSON.stringify({ baseUrl, member: {id: 'me'}, accessToken: 'local', clientId: 'one' }));
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const notices = [];
  let badge;
  const check = chatNotifications({
    badge: n => { badge = n; }, changed() {},
    reading: (_, room, thread) => room === 'general' && !thread,
    show(feed, sound, current) {
      notices.push({ id: feed.latest, sound, current });
      return { close() {} };
    },
  });
  await check();
  status = 200;
  t.mock.timers.tick(60_000);
  feeds = [{room: 'dm', count: 3, latest: 5}];
  await check();
  assert.equal(badge, 3);
  assert.equal(notices.length, 0, 'no sound or banners for the backlog');
  feeds = [{room: 'general', count: 1, latest: 8}, {room: 'general', thread: 1, count: 1, latest: 7}, {room: 'dm', count: 1, latest: 6}];
  await check();
  await check();
  assert.deepEqual(notices.map(n => [n.id, n.sound]), [[7, true], [6, false]]);
  assert.ok(notices[0].current());
  rmSync(join(dir, 'session.json'));
  await check();
  assert.equal(badge, 0);
  assert.equal(notices[0].current(), false);
});

test('the desktop app serves local projects in its window and saves to ~/.oner', {
  skip: !electron && 'Run pnpm install to test the desktop app',
}, async t => {
  const home = mkdtempSync(join(tmpdir(), 'oner-desktop-'));
  const port = 9400 + (process.pid % 200);
  const env = { ...process.env, HOME: home };
  delete env.ONER_WORKSPACE;
  delete env.XDG_DATA_HOME;
  const app = spawn(electron, [resolve('.'), '--ozone-platform=headless', '--no-sandbox', `--remote-debugging-port=${port}`], { env, stdio: 'ignore' });
  t.after(async () => {
    const exited = new Promise(done => app.once('exit', done));
    app.kill();
    await exited;
    rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });
  let page;
  for (let i = 0; i < 100 && !page; i++) {
    await new Promise(done => setTimeout(done, 200));
    const list = await fetch(`http://127.0.0.1:${port}/json/list`).then(res => res.json(), () => []);
    page = list.find(target => target.type === 'page' && target.url.startsWith('http://127.0.0.1:') && target.title.endsWith('· Oner'));
  }
  assert.ok(page, 'The window shows the Oner app');
  const origin = new URL(page.url).origin;
  assert.equal((await fetch(origin + '/')).status, 401);
  const { pid } = await (await fetch(origin + '/api/panel')).json();
  const link = execFileSync(process.execPath, ['-e', `import('./panel/access.mjs').then(({ link }) => console.log(link({ port: ${new URL(origin).port}, pid: ${pid} })))`], { env, encoding: 'utf8' });
  const Cookie = await letIn(link);
  const html = await (await fetch(origin + '/', { headers: { Cookie } })).text();
  const headers = { Cookie, 'Content-Type': 'application/json', 'X-Token': /name="token" content="([^"]+)"/.exec(html)[1],
    'X-Profile': /name="draft-profile" content="([^"]+)"/.exec(html)[1] };
  const create = await fetch(origin + '/api/projects', { method: 'POST', headers,
    body: JSON.stringify({ action: 'project', operation: crypto.randomUUID(), name: 'Desktop' }) });
  assert.equal(create.status, 200);
  const saved = join(home, '.oner/workspace/projects/work/local.json');
  assert.ok(existsSync(saved));
  assert.deepEqual(JSON.parse(readFileSync(saved, 'utf8')).projects.map(p => p.name), ['Desktop']);
});

async function until(check, message) {
  for (let i = 0; i < 100; i++) {
    const value = await check();
    if (value) return value;
    await new Promise(done => setTimeout(done, 200));
  }
  assert.fail(message);
}

test('links open in tabs that come back after a restart, and oner:// links open in the running app', {
  skip: !electron && 'Run pnpm install to test the desktop app',
}, async t => {
  const home = mkdtempSync(join(tmpdir(), 'oner-desktop-'));
  const port = 9600 + (process.pid % 200);
  const env = { ...process.env, HOME: home };
  for (const key of ['ONER_WORKSPACE', 'XDG_DATA_HOME', 'XDG_CONFIG_HOME']) delete env[key];
  const args = ['--ozone-platform=headless', '--no-sandbox'];
  let app;
  const launch = () => {
    app = spawn(electron, [resolve('.'), ...args, `--remote-debugging-port=${port}`], { env, stdio: 'ignore' });
    return app;
  };
  const stop = async () => {
    const exited = new Promise(done => app.once('exit', done));
    app.kill();
    await exited;
  };
  t.after(async () => {
    await stop();
    rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });
  const pages = async () => (await fetch(`http://127.0.0.1:${port}/json/list`).then(res => res.json(), () => []))
    .filter(target => target.type === 'page' && target.url.startsWith('http://127.0.0.1:'));
  const paths = async () => (await pages()).map(target => new URL(target.url)).map(url => url.pathname + url.search).sort();

  launch();
  const first = await until(async () => (await pages()).find(target => target.title.endsWith('· Oner')), 'The window shows the Oner app');
  const socket = new WebSocket(first.webSocketDebuggerUrl);
  await new Promise(done => socket.addEventListener('open', done));
  socket.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression: "window.open('/backlog', '_blank')" } }));
  await until(async () => (await paths()).includes('/backlog'), 'A link to a new tab opens a tab');
  socket.close();
  assert.equal((await fetch(`http://127.0.0.1:${port}/json/list`).then(res => res.json())).filter(target => target.url.endsWith('/tabs.html')).length, 1,
    'The tab opens in the same window');

  spawn(electron, [resolve('.'), ...args, 'oner://open/projects?tab=history'], { env, stdio: 'ignore' });
  await until(async () => (await paths()).includes('/history'), 'An oner:// link opens a tab in the running app');
  await new Promise(done => setTimeout(done, 1000));

  await stop();
  launch();
  const expected = ['/', '/backlog', '/history'];
  await until(async () => JSON.stringify(await paths()) === JSON.stringify(expected), 'The tabs come back after a restart');
});

test('desktop tab strip: keyboard navigation, close and canceled moves', {
  skip: (!electron || !process.env.PLAYWRIGHT_CORE) && 'Install Electron and set PLAYWRIGHT_CORE to test tab input',
}, async t => {
  const home = mkdtempSync(join(tmpdir(), 'oner-tabs-'));
  const { _electron } = require(process.env.PLAYWRIGHT_CORE);
  const app = await _electron.launch({ executablePath: electron,
    args: [resolve('.'), '--ozone-platform=headless', '--no-sandbox', '--user-data-dir=' + join(home, 'app'),
      'oner://open/backlog', 'oner://open/history'],
    env: { ...process.env, HOME: home, ONER_WORKSPACE: join(home, 'workspace'), XDG_DATA_HOME: join(home, 'data'), XDG_CONFIG_HOME: join(home, 'config') },
  });
  t.after(async () => {
    await app.close();
    rmSync(home, { recursive: true, force: true, maxRetries: 10 });
  });
  const isStrip = page => page.url().endsWith('/tabs.html');
  const strip = app.windows().find(isStrip) ?? await app.waitForEvent('window', isStrip);
  strip.setDefaultTimeout(5000);
  const tabs = strip.locator('.tab');
  await strip.locator('.tab:not(.loading)').nth(2).waitFor();
  const bar = await app.evaluateHandle(({ webContents }) => webContents.getAllWebContents().find(w => w.getURL().endsWith('/tabs.html')));
  const mouse = (type, { x, y, width, height }) => bar.evaluate((w, event) => w.sendInputEvent(event),
    { type, button: 'left', x: Math.round(x + width / 2), y: Math.round(y + height / 2), clickCount: 1 });
  const key = keyCode => app.evaluate(({ webContents }, keyCode) => {
    const w = webContents.getFocusedWebContents();
    for (const type of ['keyDown', 'keyUp']) w.sendInputEvent({ type, keyCode });
  }, keyCode);

  await t.test('F6 reaches the strip, arrows keep focus there and Enter returns to the page', async () => {
    await tabs.last().click();
    for (const [code, index] of [['F6', 2], ['Left', 1], ['Left', 0], ['Right', 1], ['End', 2], ['Home', 0]]) {
      await key(code);
      await strip.locator(`.tab:nth-child(${index + 1})[aria-selected=true]:focus-visible`).waitFor();
      assert.ok(await bar.evaluate(w => w.isFocused()));
    }
    await key('Enter');
    await until(() => app.evaluate(({ webContents }) => new URL(webContents.getFocusedWebContents().getURL()).pathname === '/'),
      'The selected page gets the keyboard');
  });

  await t.test('a link to an agent reaches the system, and one to an unknown app does not', async () => {
    await app.evaluate(({ shell }) => { globalThis.sent = []; shell.openExternal = async url => { globalThis.sent.push(url); }; });
    await app.windows().find(page => page.url().endsWith('/history')).evaluate(() => {
      for (const href of ['claude-cli://open?q=a%20b', 'other://open', 'codex://new?prompt=a%20b']) setTimeout(() => Object.assign(document.createElement('a'), { href }).click(), href.length * 20);
    });
    await until(() => app.evaluate(() => globalThis.sent.length > 1), 'Both agents are opened');
    assert.deepEqual((await app.evaluate(() => globalThis.sent)).sort(), ['claude-cli://open?q=a%20b', 'codex://new?prompt=a%20b']);
  });

  await t.test('a title change during a press on a background close button neither selects it nor loses the click', async () => {
    await tabs.first().click();
    await strip.locator('.tab:first-child[aria-selected=true]').waitFor();
    const box = await tabs.nth(2).locator('.close').boundingBox();
    await mouse('mouseDown', box);
    await app.windows().find(page => page.url().endsWith('/history')).evaluate(() => { document.title = 'Updated · Oner'; });
    await strip.getByText('Updated', { exact: true }).waitFor();
    const selected = await tabs.nth(2).getAttribute('aria-selected');
    await mouse('mouseUp', box);
    assert.equal(selected, 'false');
    await tabs.nth(2).waitFor({ state: 'detached' });
    assert.equal(await tabs.nth(0).getAttribute('aria-selected'), 'true');
  });

  await t.test('staying after Move to New Window cancels the move even if the tab closes later', async () => {
    const count = await tabs.count();
    await app.windows().find(page => page.url().endsWith('/backlog')).evaluate(() => {
      window.addEventListener('beforeunload', event => event.preventDefault(), { once: true });
    });
    // Choose the native menu item, then Stay in the native dialog.
    await app.evaluate(({ Menu, dialog }) => {
      Menu.prototype.popup = function () { this.items.find(item => item.label === 'Move to New Window').click(); };
      dialog.showMessageBoxSync = () => { globalThis.stayed = true; return 1; };
    });
    await tabs.nth(1).click({ button: 'right' });
    await until(() => app.evaluate(() => globalThis.stayed), 'The move asks before leaving the page');
    await tabs.nth(1).click();
    await strip.locator('.tab:nth-child(2)[aria-selected=true]').waitFor();
    const close = await tabs.nth(1).locator('.close').boundingBox();
    await mouse('mouseDown', close);
    await new Promise(done => setTimeout(done, 110));
    await mouse('mouseUp', close);
    await tabs.nth(count - 1).waitFor({ state: 'detached' });
    assert.equal(await app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows().length), 1);
  });
});

// Playwright paints hidden windows, which hides a window that never comes up, so this test talks to the app directly.
test('a check for updates opens one window that shows the check, its result and a way to try again', {
  skip: !electron && 'Run pnpm install to test the desktop app',
}, async t => {
  const home = mkdtempSync(join(tmpdir(), 'oner-desktop-'));
  const port = 9800 + (process.pid % 200);
  const env = { ...process.env, HOME: home };
  for (const key of ['ONER_WORKSPACE', 'XDG_DATA_HOME', 'XDG_CONFIG_HOME']) delete env[key];
  // The proxy holds each request to GitHub until the test refuses it.
  let github;
  const proxy = createServer().on('connect', (req, socket) => {
    socket.on('error', () => {});
    if (req.url === 'api.github.com:443') github = socket;
    else socket.destroy();
  });
  await new Promise(done => proxy.listen(0, '127.0.0.1', done));
  const app = spawn(electron, [resolve('.'), '--ozone-platform=headless', '--no-sandbox', '--user-data-dir=' + join(home, 'app'),
    `--proxy-server=http://127.0.0.1:${proxy.address().port}`, `--remote-debugging-port=${port}`], { env, stdio: 'ignore' });
  t.after(async () => {
    const exited = new Promise(done => app.once('exit', done));
    app.kill();
    await exited;
    github?.destroy();
    proxy.close();
    rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });
  async function until(check, message) {
    for (let i = 0; i < 100; i++) {
      const value = await check();
      if (value) return value;
      await new Promise(done => setTimeout(done, 100));
    }
    assert.fail(message);
  }
  const pages = async match => (await fetch(`http://127.0.0.1:${port}/json/list`).then(res => res.json(), () => [])).filter(match);
  const updatePages = () => pages(target => target.url.endsWith('/update.html'));
  const evaluate = (target, expression) => new Promise((done, fail) => {
    const socket = new WebSocket(target.webSocketDebuggerUrl);
    socket.addEventListener('open', () => socket.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression } })));
    socket.addEventListener('message', event => { socket.close(); done(JSON.parse(event.data).result.result.value); });
    socket.addEventListener('error', fail);
  });

  const tab = await until(async () => (await pages(target => target.title.endsWith('· Oner')))[0], 'The window shows the Oner app');
  const check = () => evaluate(tab, 'onerDesktop.installUpdate()');
  await check();
  const page = await until(async () => (await updatePages())[0], 'The update window opens');
  const shows = text => until(async () => (await evaluate(page, 'document.body.innerText')).includes(text), 'The update window shows: ' + text);
  await until(async () => await evaluate(page, 'document.visibilityState') === 'visible', 'The update window comes up');
  await shows('Checking for updates…');
  await until(() => github, 'The app asks GitHub');
  github.end('HTTP/1.1 502 Bad Gateway\r\n\r\n');
  await shows('Could not check for updates');
  await shows('Check your internet connection and try again.');
  await evaluate(page, "[...document.querySelectorAll('button')].find(button => button.textContent === 'Try Again').click()");
  await shows('Checking for updates…');
  await check();
  assert.equal((await updatePages()).length, 1);
  // The window can close before it answers, which ends the connection with an error.
  void evaluate(page, "dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))").catch(() => {});
  await until(async () => !(await updatePages()).length, 'Escape closes the update window');
});
