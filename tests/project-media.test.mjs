import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { after, test } from 'node:test';
import { fetchWith, launch, letIn } from './let-in.mjs';

const first = randomUUID();
const image = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');
const imagePng = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
const variant = mark => Buffer.concat([image.subarray(0, -1), Buffer.from([0x21, 0xfe, 1, mark, 0, 0x3b])]);
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const imageSlot = key => 'image-' + digest(key);
const name = bytes => digest(bytes) + '.gif';
const markdown = '# Guide\r\n\r\n- [x] Oak\r\n\r\n| Tree | Count |\r\n| --- | --- |\r\n| Redwood | 2 |\r\n\r\n~~~js\r\nconst age = 1;\r\n~~~\r\n\r\n[Guide](https://example.test/guide)';
const embed = href => '![Preview](' + href + ')';
const repo = resolve('.');

const roots = [];
after(() => {
  for (const root of roots) rmSync(root, { force: true, recursive: true });
});

function temporary() {
  const root = mkdtempSync(join(tmpdir(), 'project-media-'));
  roots.push(root);
  return root;
}

async function client(t, root, workspacePath) {
  const workspace = workspacePath ?? join(root, 'workspace');
  let server, base, credentials, cookie;
  const fetch = fetchWith(() => cookie);
  async function stop() {
    if (server?.exitCode === null && server.signalCode === null) {
      server.kill();
      await once(server, 'exit');
    }
  }
  async function start() {
    const probe = createServer().listen(0, '127.0.0.1');
    await once(probe, 'listening');
    const { port } = probe.address();
    await new Promise(resolve => probe.close(resolve));
    server = spawn(process.execPath, ['bin/ui.mjs', '--port', String(port)], {
      cwd: repo, env: { ...process.env, HOME: root, ONER_CONFIG: join(root, 'config.json'), ONER_WORKSPACE: workspace },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let log = '';
    server.stderr.on('data', chunk => { log += chunk; });
    const printed = await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.once('exit', () => reject(new Error('Panel exited: ' + log)));
      server.stdout.on('data', chunk => {
        if (/Oner: \S+/.test(chunk)) resolve(chunk.toString());
      });
    });
    cookie = await letIn(printed);
    base = /http:\/\/[^/]+/.exec(printed)[0];
    const page = await get('/').then(res => res.text());
    credentials = {
      'X-Token': /<meta name="token" content="([^"]+)"/.exec(page)[1],
      'X-Profile': /<meta name="draft-profile" content="([^"]+)"/.exec(page)[1],
    };
  }
  const get = (path, headers) => fetch(base + path, { headers });
  const result = async response => {
    const res = await response;
    return { status: res.status, ...await res.json() };
  };
  const post = (path, body) => result(fetch(base + path, { method: 'POST',
    headers: { ...credentials, 'Content-Type': 'application/json' }, body: JSON.stringify(body) }));
  const upload = (binding, bytes, type = 'image/gif', headers) => result(fetch(base + '/api/project-media?' + new URLSearchParams(binding), {
    method: 'POST', headers: { ...credentials, 'Content-Type': type, ...headers }, body: bytes,
  }));
  const data = async () => get('/api/projects').then(res => res.json());
  t.after(stop);
  await start();
  return { get, post, upload, data, workspace, start, stop, get base() { return base; }, get cookie() { return cookie; } };
}

test('personal uploads are authenticated, preserve Markdown and survive a panel restart', async t => {
  const c = await client(t, temporary());
  const binding = { project: 'personal', uuid: first };
  assert.equal((await c.post('/api/projects', { ...binding, action: 'create', kind: 'document', title: 'Guide', description: markdown })).status, 200);
  assert.equal((await c.upload(binding, image, undefined, { 'X-Token': '' })).status, 403);
  assert.equal((await c.upload(binding, image, undefined, { 'X-Profile': 'old-profile' })).status, 409);
  assert.equal((await c.upload(binding, image, 'text/html')).status, 415);
  assert.equal((await c.upload(binding, Buffer.from('not an image'))).status, 415);
  assert.equal((await c.upload(binding, image.subarray(0, -1))).status, 415);
  assert.equal((await c.upload(binding, image, undefined, { 'X-Profile': '' })).status, 409);
  assert.equal((await c.upload({ ...binding, uuid: '..' }, image)).status, 404);
  const bytes = variant(65);
  const [{ href }, duplicate] = await Promise.all([c.upload(binding, bytes), c.upload(binding, bytes)]);
  assert.equal(href, '/project-media/personal/' + name(bytes));
  assert.deepEqual(duplicate, { status: 200, href });
  const next = markdown + '\n\n' + embed(href);
  assert.equal((await c.post('/api/projects', { ...binding, action: 'edit', before: { description: markdown }, changes: { description: next } })).status, 200);
  await c.stop();
  await c.start();
  assert.equal((await c.data()).items[0].description, next);
  assert.deepEqual(Buffer.from(await (await c.get(href)).arrayBuffer()), bytes);
  assert.equal((await c.get(href + '/extra')).status, 404);
});

test('logo preview stays private until saved and another tab cannot replace it from an old dialog', {
  skip: !process.env.PLAYWRIGHT_CORE && 'Set PLAYWRIGHT_CORE to run Chromium',
}, async t => {
  const c = await client(t, temporary());
  const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE);
  const browser = await launch(chromium, c.cookie);
  t.after(() => browser.close());
  const context = await browser.newContext({ viewport: { width: 390, height: 800 }, hasTouch: true, reducedMotion: 'no-preference' });
  const a = await context.newPage(), b = await context.newPage();
  for (const page of [a, b]) page.setDefaultTimeout(5000);
  const file = { name:'image.png', mimeType:'image/png',
    buffer:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64') };
  for (const page of [a, b]) {
    await page.goto(c.base + '/projects?project=personal');
    await page.locator('.o-pill').tap();
    await page.getByRole('button', { name:'Project settings' }).tap();
    await page.getByRole('button', { name:'Add logo' }).tap();
    await page.waitForFunction(() => document.activeElement.closest('[role=dialog]')?.querySelector('.image-editor'));
    await page.locator('.image-editor input').setInputFiles(file);
    await page.locator('canvas').waitFor();
  }
  assert.equal((await c.data()).projects[0].logo, null);
  await a.getByRole('button', { name:'Save image' }).tap();
  await a.locator('.o-pill img').waitFor();
  await b.getByText('This image or workspace changed.', { exact:false }).waitFor();
  assert.ok(await b.getByRole('button', { name:'Save image' }).isDisabled());
  await b.getByRole('button', { name: 'Cancel' }).tap();
  await b.locator('.image-editor').waitFor({ state:'hidden' });
  await b.getByRole('button', { name:'Change logo' }).tap();
  await b.getByRole('button', { name:'Remove logo' }).tap();
  const previous = (await c.data()).projects[0].logo.src;
  await b.route(new URL(previous, c.base).href, route => route.abort(), { times: 1 });
  await b.getByRole('button', { name:'Confirm removal' }).tap();
  await b.getByText('Could not read the logo. Try again.').waitFor();
  assert.equal((await c.data()).projects[0].logo.src, previous);
  await b.getByRole('button', { name:'Confirm removal' }).tap();
  await a.locator('.o-pill .project-mark').waitFor();
  assert.equal(await a.locator('.o-pill .project-mark').innerText(), 'P');
  // A stale Undo in the first tab must not replace the second tab's removal.
  await a.getByRole('button', { name: 'Undo' }).tap();
  await a.getByRole('alert').filter({ hasText: 'changed elsewhere' }).waitFor();
  assert.equal((await c.data()).projects[0].logo.src, undefined);
  await b.getByRole('button', { name: 'Undo' }).tap();
  await a.locator('.o-pill img').waitFor();
  await b.getByRole('button', { name: 'Redo' }).tap();
  await a.locator('.o-pill .project-mark').waitFor();
});

test('a damaged private image record can be replaced without losing compare-and-swap protection', async t => {
  const c = await client(t, temporary());
  const file = join(c.workspace, 'projects/work', imageSlot('avatar') + '.json');
  mkdirSync(join(c.workspace, 'projects/work'), { recursive: true });
  writeFileSync(file, '{');
  assert.equal((await c.data()).avatar, null);
  const result = await c.post('/api/projects', { action: 'avatar', project: 'personal', uuid: randomUUID(),
    operation: randomUUID(), previous: null, image: imagePng.toString('base64') });
  assert.equal(result.status, 200);
  assert.ok((await c.data()).avatar.src);
});

test('a private image change reaches another panel sharing the same workspace', {
  skip: !process.env.PLAYWRIGHT_CORE && 'Set PLAYWRIGHT_CORE to run Chromium',
}, async t => {
  const root = temporary();
  const workspace = join(root, 'shared-workspace');
  const a = await client(t, join(root, 'a'), workspace);
  const b = await client(t, join(root, 'b'), workspace);
  const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE);
  const browser = await launch(chromium, a.cookie, b.cookie);
  t.after(() => browser.close());
  const pageA = await browser.newPage();
  const pageB = await browser.newPage();
  await Promise.all([pageA.goto(a.base + '/projects?view=settings'), pageB.goto(b.base + '/projects?view=settings')]);
  await Promise.all([pageA.getByRole('button', { name: 'Add avatar', exact: true }).waitFor(),
    pageB.getByRole('button', { name: 'Add avatar', exact: true }).waitFor()]);
  await pageA.locator('.profile input[type=file]').setInputFiles({ name: 'avatar.png', mimeType: 'image/png', buffer: imagePng });
  await pageA.getByRole('button', { name: 'Remove avatar' }).waitFor();
  await pageB.locator('.own-avatar img').waitFor({ timeout: 5000 });
});
