import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';

const require = createRequire(import.meta.url);
let electron;
try { electron = require('electron'); } catch {}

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
  const html = await (await fetch(origin + '/')).text();
  const headers = { 'Content-Type': 'application/json', 'X-Token': /name="token" content="([^"]+)"/.exec(html)[1],
    'X-Profile': /name="draft-profile" content="([^"]+)"/.exec(html)[1] };
  const create = await fetch(origin + '/api/projects', { method: 'POST', headers,
    body: JSON.stringify({ action: 'project', operation: crypto.randomUUID(), name: 'Desktop' }) });
  assert.equal(create.status, 200);
  const saved = join(home, '.oner/workspace/projects/work/local.json');
  assert.ok(existsSync(saved));
  assert.deepEqual(JSON.parse(readFileSync(saved, 'utf8')).projects.map(p => p.name), ['Desktop']);
});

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
  async function until(check, message) {
    for (let i = 0; i < 100; i++) {
      const value = await check();
      if (value) return value;
      await new Promise(done => setTimeout(done, 200));
    }
    assert.fail(message);
  }

  launch();
  const first = await until(async () => (await pages()).find(target => target.title.endsWith('· Oner')), 'The window shows the Oner app');
  const socket = new WebSocket(first.webSocketDebuggerUrl);
  await new Promise(done => socket.addEventListener('open', done));
  socket.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression: "window.open('/projects?view=people', '_blank')" } }));
  await until(async () => (await paths()).includes('/projects?view=people'), 'A link to a new tab opens a tab');
  socket.close();
  assert.equal((await fetch(`http://127.0.0.1:${port}/json/list`).then(res => res.json())).filter(target => target.url.endsWith('/tabs.html')).length, 1,
    'The tab opens in the same window');

  spawn(electron, [resolve('.'), ...args, 'oner://open/projects?view=projects'], { env, stdio: 'ignore' });
  await until(async () => (await paths()).includes('/projects?view=projects'), 'An oner:// link opens a tab in the running app');
  await new Promise(done => setTimeout(done, 1000));

  await stop();
  launch();
  const expected = ['/', '/projects?view=people', '/projects?view=projects'];
  await until(async () => JSON.stringify(await paths()) === JSON.stringify(expected), 'The tabs come back after a restart');
});

test('Check for Updates opens one window that shows the check, its result and a way to try again', {
  skip: !(electron && process.env.PLAYWRIGHT_CORE) && 'Run pnpm install and set PLAYWRIGHT_CORE to test the update window',
}, async t => {
  const { _electron } = require(process.env.PLAYWRIGHT_CORE);
  const home = mkdtempSync(join(tmpdir(), 'oner-desktop-'));
  const env = { ...process.env, HOME: home };
  for (const key of ['ONER_WORKSPACE', 'XDG_DATA_HOME', 'XDG_CONFIG_HOME']) delete env[key];
  const app = await _electron.launch({ executablePath: electron, env,
    args: [resolve('.'), '--ozone-platform=headless', '--no-sandbox', '--user-data-dir=' + join(home, 'app')] });
  t.after(async () => {
    await app.close();
    rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });
  await app.firstWindow();
  // GitHub answers only when the test lets it, so the window has to show that a check is running.
  await app.evaluate(({ net }) => {
    net.fetch = () => new Promise((answer, fail) => { globalThis.github = { answer, fail }; });
  });
  const check = () => app.evaluate(({ Menu }) => {
    const items = Menu.getApplicationMenu().items.flatMap(menu => menu.submenu.items);
    items.find(item => item.label === 'Check for Updates…').click();
  });
  const upToDate = () => app.evaluate(() => globalThis.github.answer(new Response(JSON.stringify({ tag_name: 'v0.0.1', assets: [] }))));
  const opened = app.waitForEvent('window', { timeout: 5000 });
  await check();
  const page = await opened;
  page.setDefaultTimeout(5000);
  const shows = heading => page.getByRole('heading', { name: heading, exact: true }).waitFor();
  await shows('Checking for updates…');
  await app.evaluate(() => globalThis.github.fail(new Error('net::ERR_INTERNET_DISCONNECTED')));
  await shows('Could not check for updates');
  await page.getByText('Check your internet connection and try again.').waitFor();
  await page.getByRole('button', { name: 'Try Again' }).click();
  await shows('Checking for updates…');
  await check();
  assert.equal(app.windows().filter(window => window.url().endsWith('/update.html')).length, 1);
  await upToDate();
  await shows('Oner is up to date');
  const closed = page.waitForEvent('close');
  await page.getByRole('button', { name: 'Close' }).click();
  await closed;
});
