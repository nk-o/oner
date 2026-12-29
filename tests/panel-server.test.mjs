import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { test } from 'node:test';
import { launch } from './let-in.mjs';
import { cookie, enter, env, exec, fetch, getProjects, home, openLog, PORT, post, repo, token, until, url } from './panel.mjs';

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
  await enter(runs[0].out);
  assert.equal(await fetch(`http://127.0.0.1:${PORT + 1}/api/panel`).then(() => true, () => false), false);
  const page = await (await fetch(url('/'))).text();
  for (const legacy of ['/products', '/api/products', '/product-media/old']) {
    assert.equal((await fetch(url(legacy))).status, 404);
  }
  const script = /src="([^"]+)"/.exec(page)[1];
  assert.notEqual(script, '/app.js');
  assert.equal(await (await fetch(url(script))).text(), readFileSync(join(repo, 'ui', 'app.js'), 'utf8'));
  for (const query of ['view=settings', 'view=skills', 'view=workspace']) {
    assert.equal(await (await fetch(url('/?' + query))).text(), page);
  }
  assert.ok(token);
  const credentials = await (await fetch(url('/?view=settings'))).text();
  assert.equal(/const TOKEN = "([0-9a-f]+)"/.exec(credentials)?.[1], token);
  assert.equal(/const panelId = "([0-9a-f]+)"/.exec(credentials)?.[1], (await (await fetch(url('/api/panel'))).json()).panelId);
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

test('open tabs wait for their own server while another program has its port', {
  skip: !process.env.PLAYWRIGHT_CORE && 'Set PLAYWRIGHT_CORE to run Chromium',
}, async (t) => {
  const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE);
  const browser = await launch(chromium, cookie);
  t.after(() => browser.close());
  const uuid = randomUUID();
  assert.equal((await post('/api/projects', { action: 'create', project: 'personal', kind: 'task', title: 'Water the garden', uuid })).status, 200);
  const open = async (path, options) => {
    const page = await browser.newPage(options);
    page.setDefaultTimeout(5000);
    await page.goto(url(path));
    return page;
  };
  const record = await open('/projects?item=' + uuid);
  const comment = record.getByRole('textbox', { name: 'Comment' });
  await comment.fill('Use the rain barrel');
  const body = record.getByRole('textbox', { name: 'Description' });
  await body.waitFor();
  const list = await open('/');
  await list.getByText('Water the garden').first().waitFor();
  const settings = await open('/settings');
  await settings.getByRole('dialog', { name: 'Settings' }).waitFor();
  const locked = await open('/', { storageState: undefined });
  await locked.getByRole('heading', { name: 'Open Oner from a terminal' }).waitFor();
  const tabs = { record, list, settings, locked };
  const loads = [];
  for (const [name, tab] of Object.entries(tabs)) tab.on('load', () => loads.push(name));

  const panel = await (await fetch(url('/api/panel'))).json();
  process.kill(panel.pid);
  await until(() => fetch(url('/api/panel')).then(() => false, () => true));
  const sent = [], asked = new Set();
  let status = 200;
  const other = createServer((req, res) => {
    asked.add(req.url.split('?')[0]);
    if (req.method !== 'GET') sent.push(req.url.split('?')[0]);
    req.resume();
    if (!req.url.startsWith('/api/')) return res.setHeader('Content-Type', 'text/html').end('<title>Another program</title>');
    res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify({ ...panel, pid: 1, outdated: false, proof: 'f'.repeat(64) }));
  });
  await new Promise(done => other.listen(PORT, '127.0.0.1', done));
  t.after(() => other.close());

  await body.evaluate(element => {
    const data = new DataTransfer();
    data.items.add(new File(['GIF89a'], 'garden.gif', { type: 'image/gif' }));
    element.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data }));
  });
  await record.getByRole('button', { name: 'Send comment' }).click();
  await settings.evaluate(() => window.dispatchEvent(new Event('focus')));
  status = 401;
  await list.getByText('Water the garden').first().click();
  status = 200;
  await until(() => asked.has('/api/panel') && asked.has('/api/projects'));
  await new Promise(done => setTimeout(done, 2000));
  assert.deepEqual({ sent, loads }, { sent: [], loads: [] });

  other.closeAllConnections();
  await new Promise(done => other.close(done));
  await enter((await exec(['--open'])).out);
  await comment.waitFor();
  assert.equal(await comment.inputValue(), 'Use the rain barrel');
  await record.getByRole('button', { name: 'Send comment' }).click();
  await until(async () => (await getProjects()).items.find(item => item.uuid === uuid).comments.length === 1);
  await Promise.all([settings.waitForEvent('load'), settings.evaluate(() => window.dispatchEvent(new Event('focus')))]);
  await locked.context().addCookies([{ name: cookie.split('=')[0], value: cookie.slice(cookie.indexOf('=') + 1), url: url('/') }]);
  await locked.locator('.o-page').first().waitFor();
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
  await enter(out);
  assert.equal((await fetch(url('/api/projects'))).status, 200);
  assert.notEqual((await (await fetch(url('/api/panel'))).json()).pid, pid);
});

test('Oner opens in a browser that holds files or a service worker of another server from the same address', {
  skip: !process.env.PLAYWRIGHT_CORE && 'Set PLAYWRIGHT_CORE to run Chromium',
}, async (t) => {
  const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE);
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const files = {
    '/app.js': "document.title = 'Other';",
    '/files/worker.js': "oninstall = () => skipWaiting(); onactivate = event => event.waitUntil(clients.claim()); onfetch = event => { if (event.request.mode === 'navigate') event.respondWith(new Response('<title>Other</title>', { headers: { 'Content-Type': 'text/html' } })); };",
  };
  const scripts = ["import('/app.js');", "navigator.serviceWorker.register('/files/worker.js', { scope: '/' }).then(() => navigator.serviceWorker.ready).then(() => { document.title = 'Other'; });"];
  await Promise.all(scripts.map(async script => {
    const other = createServer((req, res) => files[req.url] ? res.writeHead(200, { 'Content-Type': 'text/javascript', 'Cache-Control': 'max-age=31536000, immutable', 'Service-Worker-Allowed': '/' }).end(files[req.url])
      : res.writeHead(200, { 'Content-Type': 'text/html' }).end(`<script type="module">${script}</script>`));
    await new Promise(done => other.listen(0, '127.0.0.1', done));
    const { port } = other.address(), page = await browser.newContext().then(context => context.newPage());
    await page.goto(`http://127.0.0.1:${port}/`);
    await page.waitForFunction(() => document.title === 'Other');
    await page.goto('about:blank');
    const typed = await page.context().newPage();
    await typed.goto(`http://127.0.0.1:${port}/`);
    await typed.evaluate(() => document.body.append(document.createElement('input')));
    await typed.locator('input').fill('Not sent yet');
    other.closeAllConnections();
    await new Promise(done => other.close(done));
    const oner = spawn(process.execPath, ['bin/ui.mjs', '--port', String(port)], { cwd: repo, env: { ...env, XDG_DATA_HOME: join(home, String(port)) }, stdio: ['ignore', 'pipe', 'ignore'] });
    t.after(() => oner.kill());
    await page.goto(/http:\S+/.exec(await new Promise(done => oner.stdout.once('data', done)))[0]);
    await page.locator('.o-page').first().waitFor({ timeout: 10000 });
    assert.equal(await typed.locator('input').inputValue(), 'Not sent yet');
  }));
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
  const child = spawn(process.execPath, ['bin/ui.mjs', '--port', String(port)], { cwd: repo, env, stdio: ['ignore', 'pipe', 'ignore'] });
  t.after(() => child.kill());
  // It has dealt with the program by the time it prints its own address.
  assert.match(String(await new Promise(done => { child.stdout.once('data', done); child.once('exit', done); })), /Oner: http/);
  await new Promise(done => setTimeout(done, 100));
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

