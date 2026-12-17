import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { request } from 'node:http';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { after, test } from 'node:test';
import { changeAccess, createTeam } from '../panel/git-workspace/team.mjs';
import { projectJournal } from '../panel/project-journal.mjs';

const projectId = 'p-0ffff00000';
const origin = 'example.test/studio/project';
const first = randomUUID();
const second = randomUUID();
const image = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');
const imagePng = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
const variant = mark => Buffer.concat([image.subarray(0, -1), Buffer.from([0x21, 0xfe, 1, mark, 0, 0x3b])]);
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const imageSlot = key => 'image-' + digest(key);
const name = bytes => digest(bytes) + '.gif';
const markdown = '# Guide\r\n\r\n- [x] Oak\r\n\r\n| Tree | Count |\r\n| --- | --- |\r\n| Redwood | 2 |\r\n\r\n~~~js\r\nconst age = 1;\r\n~~~\r\n\r\n[Guide](https://example.test/guide)';
const embed = href => '![Preview](' + href + ')';
const git = (root, ...args) => execFileSync('git', ['-C', root, '-c', 'user.name=Demo', '-c', 'user.email=demo@example.test', ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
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

function teamRemote(root, { logoAlias = false } = {}) {
  const source = join(root, 'source');
  const remote = join(root, 'team.git');
  const put = (path, data) => {
    path = join(source, path);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, Buffer.isBuffer(data) ? data : JSON.stringify(data));
  };
  put('oner.json', { format: 1 });
  put('projects/' + projectId + '.json', { id: projectId, name: 'Atlas', repos: { [origin]: { role: 'app' } } });
  put('projects/work/catalog.json', { version: 1, projects: [{ id: projectId, items: [first, second].map((uuid, i) => ({
    id: 'TEST-' + (i + 1), uuid, title: 'Guide ' + (i + 1), kind: 'document', bucket: 'library', status: 'To do',
    description: markdown, comments: [], attachments: i === 0 ? [{ title: 'Original', localFile: name(image) }] : [],
  })) }] });
  put('projects/work/media/' + name(image), image);
  if (logoAlias) {
    const alias = 'p-1ffff00000';
    const key = 'logo:' + alias;
    const revision = randomUUID();
    put('projects/' + alias + '.json', { id: alias, name: 'Atlas', repos: { [origin]: { role: 'app' } } });
    put('projects/work/changes.json', { version: 1, items: [], edits: [], images: {
      [key]: { revision, digest: digest(imagePng) },
    } });
    put('projects/work/' + imageSlot(key) + '.png', imagePng);
  }
  git(source, 'init', '-qb', 'main');
  git(source, 'add', '.');
  git(source, 'commit', '-qm', 'Fixture');
  git(source, 'clone', '-q', '--bare', '.', remote);
  return remote;
}

async function client(t, root, remote, workspacePath, extraEnv = {}) {
  const workspace = workspacePath ?? join(root, 'workspace');
  if (remote) {
    createTeam(workspace, null, 'atlas').connect(remote);
    changeAccess(workspace, [origin], 'team', 'atlas');
  }
  let server, base, credentials;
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
      cwd: repo, env: { ...process.env, ...extraEnv, HOME: root, ONER_CONFIG: join(root, 'config.json'), ONER_WORKSPACE: workspace },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let log = '';
    server.stderr.on('data', chunk => { log += chunk; });
    base = await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.once('exit', () => reject(new Error('Panel exited: ' + log)));
      server.stdout.on('data', chunk => {
        const match = /Panel: (http:\/\/127\.0\.0\.1:\d+)\//.exec(chunk.toString());
        if (match) resolve(match[1]);
      });
    });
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
  async function cancelUpload(binding, bytes) {
    const req = request(base + '/api/project-media?' + new URLSearchParams(binding), { method: 'POST',
      headers: { ...credentials, 'Content-Type': 'image/gif', 'Content-Length': bytes.length } });
    const closed = new Promise(resolve => {
      req.on('error', () => {});
      req.on('close', resolve);
    });
    await new Promise(resolve => req.write(bytes.subarray(0, -1), resolve));
    req.destroy();
    await closed;
  }
  const data = async () => get('/api/projects').then(res => res.json());
  const binding = async () => {
    const { projects, workspaces } = await data();
    const { id: project, scope } = projects.find(p => p.workspace === 'atlas');
    return { project, scope, team: workspaces[scope].version };
  };
  t.after(stop);
  await start();
  return { get, post, upload, cancelUpload, data, binding, workspace, start, stop, get base() { return base; } };
}

async function until(read, predicate) {
  for (let attempt = 0; attempt < 120; attempt++) {
    const value = await read();
    if (predicate(value)) return value;
    await delay(100);
  }
  assert.fail('Timed out waiting for project synchronization');
}

const mediaPath = (scope, href) => href.replace('/team/', '/team/' + scope + '/');
const filesAtHead = remote => git(remote, 'ls-tree', '-r', '--name-only', 'HEAD', '--', 'projects/work/media').toString().trim().split('\n');
const filePath = bytes => 'projects/work/media/' + name(bytes);
const submit = (client, binding, uuid, before, description, writer) => client.post('/api/project-sync', {
  action: 'submit', change: { ...binding, uuid, writer, operation: randomUUID(), action: 'edit',
    before: { description: before }, changes: { description } },
});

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

test('team uploads are private until the same record submits a real media link', async t => {
  const root = temporary();
  const remote = teamRemote(root);
  const a = await client(t, join(root, 'a'), remote);
  const b = await client(t, join(root, 'b'), remote);
  const binding = await a.binding();
  const other = await b.binding();
  assert.equal((await a.post('/api/projects', { ...binding, action: 'identify', name: 'Ada' })).writer, 'Ada');
  assert.equal((await b.post('/api/projects', { ...other, action: 'identify', name: 'Ben' })).writer, 'Ben');

  const own = variant(65);
  const unused = variant(66);
  const peers = variant(67);
  const cancelled = variant(69);
  assert.equal((await a.upload({ ...binding, scope: 'a'.repeat(64), uuid: first }, own)).status, 409);
  assert.equal((await a.upload({ ...binding, team: 'b'.repeat(64), uuid: first }, own)).status, 409);
  const { href } = await a.upload({ ...binding, uuid: first }, own);
  assert.equal(href, '/project-media/team/' + name(own));
  const { href: draft } = await a.upload({ ...binding, uuid: first }, unused);
  const { href: peer } = await b.upload({ ...other, uuid: second }, peers);
  await a.cancelUpload({ ...binding, uuid: first }, cancelled);
  assert.equal((await a.get('/project-media/team/' + binding.scope + '/' + name(cancelled))).status, 404);
  assert.deepEqual(filesAtHead(remote), [filePath(image)]);
  assert.deepEqual(Buffer.from(await (await a.get(mediaPath(binding.scope, href))).arrayBuffer()), own);
  assert.equal((await b.get(mediaPath(other.scope, href))).status, 404);
  const { href: local } = await a.upload({ project: binding.project, scope: binding.scope, uuid: first }, variant(68));
  assert.match(local, /^\/project-media\/personal\//);
  assert.equal((await b.get(local)).status, 404);

  assert.equal((await submit(a, binding, second, markdown, embed(href), 'Ada')).status, 202);
  await until(() => a.get('/api/project-sync').then(res => res.json()), data => data.submissions.some(entry => entry.state === 'blocked'));
  assert.deepEqual(filesAtHead(remote), [filePath(image)]);

  renameSync(remote, remote + '.offline');
  const text = markdown + '\n\n' + embed(href) + '\n\n~~~md\n' + embed(draft) + '\n~~~\n' +
    '\nCode: `' + embed(draft) + '`\n\n<!-- ' + embed(draft) + ' -->';
  assert.equal((await submit(a, binding, first, markdown, text, 'Ada')).status, 202);
  await until(() => a.get('/api/project-sync').then(res => res.json()), data => data.workspaces[binding.scope]?.state === 'offline');
  await a.stop();
  await a.start();
  assert.deepEqual(Buffer.from(await (await a.get(mediaPath(binding.scope, href))).arrayBuffer()), own);
  assert.deepEqual(filesAtHead(remote + '.offline'), [filePath(image)]);
  renameSync(remote + '.offline', remote);
  await until(a.data, data => data.items.find(item => item.uuid === first).description === text);
  assert.deepEqual(filesAtHead(remote).sort(), [filePath(image), filePath(own)].sort());
  assert.deepEqual(git(remote, 'show', 'HEAD:' + filePath(own)), own);
  assert.deepEqual(git(remote, 'diff-tree', '--no-commit-id', '--name-only', '-r', 'HEAD').toString().trim().split('\n'),
    ['projects/work/changes.json', filePath(own)]);

  const staged = join(b.workspace, 'projects/work/media-drafts', other.scope, other.team, name(peers), projectId, digest(second));
  writeFileSync(staged, unused);
  const peerSave = await submit(b, other, second, markdown, markdown + '\n\n' + embed(peer), 'Ben');
  assert.equal(peerSave.status, 202);
  await until(() => b.get('/api/project-sync').then(res => res.json()), data => data.submissions.some(entry => entry.id === peerSave.id && entry.result?.reason === 'file'));
  assert.deepEqual(filesAtHead(remote).sort(), [filePath(image), filePath(own)].sort());
  assert.equal((await b.upload({ ...other, uuid: second }, peers)).href, peer);
  assert.equal((await b.post('/api/project-sync', { action: 'retry', scope: other.scope, id: peerSave.id, operation: peerSave.operation })).status, 202);
  const updated = await until(b.data, data => data.items.find(item => item.uuid === second).description.includes(peer));
  assert.equal(updated.items.find(item => item.uuid === first).description, text);
  assert.deepEqual(updated.items.find(item => item.uuid === first).attachments, [{ title: 'Original', localFile: name(image) }]);
  assert.deepEqual(filesAtHead(remote).sort(), [filePath(image), filePath(own), filePath(peers)].sort());
  const res = await b.get(mediaPath(other.scope, href), { Range: 'bytes=2-6' });
  assert.equal(res.status, 206);
  assert.equal(res.headers.get('content-range'), 'bytes 2-6/' + own.length);
  assert.deepEqual(Buffer.from(await res.arrayBuffer()), own.subarray(2, 7));
  assert.equal((await b.get(mediaPath(other.scope, draft))).status, 404);

  createTeam(a.workspace, null, 'atlas').connect(remote);
  assert.equal((await a.upload({ ...binding, uuid: first }, own)).status, 409);
  assert.equal((await a.get(mediaPath(binding.scope, draft))).status, 404);
});

test('two editors keep private selections and resolve an offline description conflict with media', {
  skip: !process.env.PLAYWRIGHT_CORE && 'Set PLAYWRIGHT_CORE to run Chromium',
}, async t => {
  const root = temporary();
  const remote = teamRemote(root);
  const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE);
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const open = async (name, width) => {
    const panel = await client(t, join(root, name), remote);
    const binding = await panel.binding();
    await panel.post('/api/projects', { ...binding, action: 'identify', name });
    const page = await browser.newPage({ viewport: { width, height: 800 } });
    await page.goto(panel.base + '/projects?item=' + first + '&scope=' + binding.scope);
    const body = page.getByRole('textbox', { name: 'Description' });
    await body.locator('table').waitFor();
    return { page, body, panel };
  };
  const a = await open('Ada', 1280);
  const b = await open('Ben', 390);
  await b.body.locator('h1').click();
  await b.page.keyboard.type(' draft');
  await b.page.keyboard.press('Shift+ArrowLeft');
  await b.page.getByRole('toolbar').waitFor();
  await a.body.locator('h1').click();
  await a.page.keyboard.type(' revised');
  await a.body.locator('p').first().click();
  await a.page.locator('article input[type=file]').setInputFiles({ name: 'New.gif', mimeType: 'image/gif', buffer: variant(81) });
  await a.body.locator('img[src]').waitFor();
  assert.deepEqual(filesAtHead(remote), [filePath(image)]);
  await a.page.getByRole('button', { name: 'Save changes' }).click();
  await until(() => filesAtHead(remote), files => files.includes(filePath(variant(81))));
  await b.page.evaluate(() => dispatchEvent(new Event('online')));
  await b.page.waitForFunction(async id => (await (await fetch('/api/projects')).json()).items
    .some(row => row.uuid === id && row.description.includes('revised')), first);
  assert.equal(await b.page.evaluate(() => getSelection().toString()), 't');
  assert.equal(await b.body.locator('h1').innerText(), 'Guide draft');
  renameSync(remote, remote + '.offline');
  await b.page.getByRole('button', { name: 'Save changes' }).click();
  await b.page.getByRole('button', { name: 'Offline · 1 waiting' }).waitFor();
  await b.page.reload();
  await b.page.getByRole('button', { name: 'Offline · 1 waiting' }).waitFor();
  renameSync(remote + '.offline', remote);
  await b.page.evaluate(() => dispatchEvent(new Event('online')));
  await b.page.getByRole('button', { name: '1 edit needs your choice' }).click();
  const versions = await b.page.locator('.unsaved-list .value').allTextContents();
  assert.match(versions[0], /Guide revised/);
  assert.equal(versions[1], markdown.replace('Guide', 'Guide draft'));
  await b.page.getByRole('radio', { name: /Team/ }).check();
  await b.page.getByRole('button', { name: 'Save choice' }).click();
  await b.page.locator('.unsaved').waitFor({ state: 'detached' });
  await b.page.reload();
  await b.body.locator('img[src]').evaluate(img => img.decode());
  assert.equal(await b.body.locator('h1').innerText(), 'Guide revised');
  assert.equal(await b.body.locator('tr').count(), 2);
  assert.equal(await b.body.locator('pre').innerText(), 'const age = 1;');
  const box = b.body.getByRole('checkbox');
  await box.click();
  await b.page.keyboard.press('ControlOrMeta+z');
  assert.equal(await box.isChecked(), true);
  assert.deepEqual(await a.panel.data().then(data => data.items[0].description),
    await b.page.inputValue('[name=description]'));
});

test('media between literal backticks in separate paragraphs is published', async () => {
  const { projectMediaLinks } = await import('../panel/project-media.mjs');
  const link = embed('/project-media/team/' + name(image));
  const description = ['Press the ` key', link, 'Press ` again'].join('\n\n');
  assert.deepEqual(projectMediaLinks(description), [{ team: true, scope: undefined, name: name(image) }]);
});

test('a submitted image follows the same record moved between two approved projects', async t => {
  const root = temporary();
  const remote = teamRemote(root);
  const other = 'example.test/studio/research';
  const id = 'p-1ffff00000';
  const source = join(root, 'source');
  writeFileSync(join(source, 'projects', id + '.json'), JSON.stringify({ id, name: 'Research', repos: { [other]: { role: 'app' } } }));
  git(source, 'add', '.');
  git(source, 'commit', '-qm', 'Research project');
  git(source, 'push', '-q', remote, 'main');
  const a = await client(t, join(root, 'a'), remote);
  changeAccess(a.workspace, [origin, other], 'team', 'atlas');
  const data = await a.data();
  const project = data.projects.find(p => p.name === 'Atlas');
  const binding = { project: project.id, scope: project.scope, team: data.workspaces[project.scope].version };
  const writer = 'Ada';
  await a.post('/api/projects', { ...binding, action: 'identify', name: writer });
  const image = variant(83);
  const { href } = await a.upload({ ...binding, uuid: first }, image);
  const target = data.projects.find(p => p.name === 'Research').id;
  await a.post('/api/project-sync', { action: 'submit', change: { ...binding, uuid: first, writer,
    operation: randomUUID(), action: 'edit', before: { project: project.id }, changes: { project: target } } });
  await until(a.data, data => data.items.find(row => row.uuid === first).project === target);
  await submit(a, binding, first, markdown, markdown + '\n' + embed(href), writer);
  await until(() => filesAtHead(remote), paths => paths.includes(filePath(image)));
  assert.deepEqual(git(remote, 'show', 'HEAD:' + filePath(image)), image);
});

test('comments and fenced examples never publish a draft or hide the next real upload', async () => {
  const { projectMediaLinks } = await import('../panel/project-media.mjs');
  const draft = embed('/project-media/team/' + name(image));
  const published = name(variant(99));
  const link = '/project-media/team/' + published;
  const examples = [
    ['<!--', draft, '-->'],
    ['<!--', '--> <!--', draft, '-->'],
    ['- First', '- Second <!--', '  ' + draft, '  -->'],
    ['- First', '  - ~~~md', '', '    ' + draft, '    ~~~'],
    ['> > ~~~md', '>> ' + draft, '>> ~~~'],
    ['- ~~~md', '  Unclosed example'],
    ['Use <!-- here'],
    ['> ~~~md', '> ' + draft, '> ~~~'],
    ['- ~~~md', '  ' + draft, '  ~~~'],
    ['10. Run', '    ~~~md', '    Example', '', '    ' + draft, '    ~~~', '11. Finish'],
  ];
  for (const lines of examples) {
    for (const live of [embed(link), '![Map](<' + link + '> (A map))', '![Map](<' + link + '>)', "![Map]( " + link + " 'title' )"]) {
      const description = [...lines, '', live].join('\n');
      assert.deepEqual(projectMediaLinks(description), [{ team: true, scope: undefined, name: published }], description);
    }
  }
});

test('private avatars survive offline and only explicitly shared images reach the second client', async t => {
  const root = temporary();
  const remote = teamRemote(root);
  const a = await client(t, join(root, 'a'), remote);
  const b = await client(t, join(root, 'b'), remote);
  const first = await a.binding(), second = await b.binding();
  const image = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
  const save = (action, previous = null, value = image) => ({
    action, previous, image:value, uuid:randomUUID(), operation:randomUUID(),
  });
  const submit = (client, change) => client.post('/api/project-sync', { action:'submit', change });
  const refresh = (client, binding) => client.post('/api/project-sync', { action:'refresh', scope:binding.scope, version:binding.team });
  const logo = data => data.projects.find(p => p.id === first.project)?.logo;
  const bytes = async (client, path) => Buffer.from(await (await client.get(path)).arrayBuffer()).toString('base64');
  assert.equal((await a.post('/api/projects', { ...first, action:'identify', name:'Robin' })).writer, 'Robin');
  assert.equal((await b.post('/api/projects', { ...second, action:'identify', name:'Sam' })).writer, 'Sam');
  const head = () => git(remote, 'rev-parse', 'HEAD').toString();
  const initial = head();
  renameSync(remote, remote + '.offline');
  assert.equal((await a.post('/api/projects', { ...save('avatar'), project:'personal' })).status, 200);
  const local = (await a.data()).avatar;
  assert.equal(await bytes(a, local.src), image);
  assert.equal((await b.get(local.src)).status, 404);
  const share = { ...save('logo'), ...first, writer:'Robin' };
  assert.equal((await submit(a, share)).state, 'pending');
  await a.stop();
  renameSync(remote + '.offline', remote);
  assert.equal(head(), initial);
  await a.start();
  assert.equal(await bytes(a, local.src), image);
  await refresh(a, first);
  const shared = logo(await until(a.data, data => logo(data)?.src));
  assert.equal(await bytes(a, shared.src), image);
  assert.equal((await submit(a, share)).state, 'confirmed');
  await refresh(b, second);
  const copy = await until(b.data, data => logo(data)?.src);
  assert.equal(await bytes(b, logo(copy).src), image);
  assert.deepEqual(copy.workspaces[second.scope].avatars, {});
  const avatar = { ...save('avatar'), ...first, writer:'Robin' };
  assert.equal((await submit(a, avatar)).state, 'pending');
  await until(a.data, data => data.workspaces[first.scope].avatars.Robin?.src);
  await refresh(b, second);
  const portrait = data => data.workspaces[second.scope].avatars.Robin;
  const peer = portrait(await until(b.data, data => portrait(data)?.src));
  assert.equal(await bytes(b, peer.src), image);
  assert.equal((await submit(b, { ...save('logo', shared.revision, null), ...second, writer:'Sam' })).state, 'pending');
  await until(b.data, data => !logo(data)?.src);
  assert.equal((await b.get(logo(copy).src)).status, 404);
  assert.equal(await bytes(b, peer.src), image);
  const stale = { ...save('logo', shared.revision), ...first, writer:'Robin' };
  assert.equal((await submit(a, stale)).state, 'pending');
  await until(() => a.get('/api/project-sync').then(r => r.json()),
    data => data.submissions.some(entry => entry.operation === stale.operation && entry.state === 'blocked'));
  changeAccess(b.workspace, [origin], 'rules', 'atlas');
  assert.equal((await b.get(peer.src)).status, 404);
});

test('logo preview stays private until saved and another tab cannot replace it from an old dialog', {
  skip: !process.env.PLAYWRIGHT_CORE && 'Set PLAYWRIGHT_CORE to run Chromium',
}, async t => {
  const c = await client(t, temporary());
  const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE);
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const context = await browser.newContext({ viewport: { width: 390, height: 800 }, hasTouch: true });
  const a = await context.newPage(), b = await context.newPage();
  const file = { name:'image.png', mimeType:'image/png',
    buffer:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64') };
  for (const page of [a, b]) {
    await page.goto(c.base + '/projects?project=personal');
    await page.locator('.metadata > summary').tap();
    await page.getByRole('button', { name:'Add logo' }).tap();
    await page.locator('.image-editor input').setInputFiles(file);
    await page.locator('canvas').waitFor();
  }
  assert.equal((await c.data()).projects[0].logo, null);
  await a.getByRole('button', { name:'Save image' }).tap();
  await a.locator('.project-title img').waitFor();
  await b.getByText('This image or workspace changed.', { exact:false }).waitFor();
  assert.ok(await b.getByRole('button', { name:'Save image' }).isDisabled());
  await b.keyboard.press('Escape');
  await b.locator('.image-editor').waitFor({ state:'hidden' });
  await b.getByRole('button', { name:'Change logo' }).tap();
  await b.getByRole('button', { name:'Remove logo' }).tap();
  await b.getByRole('button', { name:'Confirm removal' }).tap();
  await a.locator('.project-title .project-mark').waitFor();
  assert.equal(await a.locator('.project-title .project-mark').innerText(), 'P');
});

test('a teammate known only by an avatar can be assigned a shared record', async t => {
  const root = temporary();
  const remote = teamRemote(root);
  const a = await client(t, join(root, 'a'), remote);
  const b = await client(t, join(root, 'b'), remote);
  const binding = await a.binding();
  const other = await b.binding();
  assert.equal(other.scope, binding.scope);
  const writer = 'Robin';
  const assignee = 'Sam';
  assert.equal((await a.post('/api/projects', { ...binding, action: 'identify', name: writer })).writer, writer);
  assert.equal((await b.post('/api/projects', { ...other, action: 'identify', name: assignee })).writer, assignee);
  const avatar = { ...binding, writer, action: 'avatar', uuid: randomUUID(), operation: randomUUID(), previous: null,
    image: imagePng.toString('base64') };
  assert.equal((await a.post('/api/project-sync', { action: 'submit', change: avatar })).state, 'pending');
  await until(a.data, data => data.workspaces[binding.scope].avatars[writer]?.src);
  await b.post('/api/project-sync', { action: 'refresh', scope: other.scope, version: other.team });
  const shared = await until(b.data, data => data.workspaces[other.scope].avatars[writer]?.src);
  assert.ok(shared.workspaces[other.scope].people.includes(writer));
  const operation = randomUUID();
  const assignment = { ...other, writer: assignee, action: 'edit', uuid: first, operation,
    before: { assignee: null }, changes: { assignee: writer } };
  assert.equal((await b.post('/api/project-sync', { action: 'submit', change: assignment })).state, 'pending');
  const updated = await until(b.data, data => data.items.find(item => item.uuid === first).assignee === writer);
  assert.equal(updated.items.find(item => item.uuid === first).assignee, writer);
});

test('an invalid team image reference falls back without hiding shared changes', async t => {
  const root = temporary();
  const a = await client(t, join(root, 'a'), teamRemote(root));
  const teamRepo = join(a.workspace, 'teams/atlas/repo');
  const created = randomUUID();
  const now = new Date().toISOString();
  writeFileSync(join(teamRepo, 'projects/work/changes.json'), JSON.stringify({
    version: 1,
    items: [{ id: 'ON-REMOTE', uuid: created, project: projectId, title: 'Shared note', kind: 'task', bucket: 'work',
      status: 'To do', description: '', creator: 'Robin', assignee: null, executor: null, plan: null,
      comments: [], attachments: [], createdAt: now, updatedAt: now }],
    edits: [],
    images: { 'avatar:broken': { name: 'Robin', revision: 'broken', digest: 'broken' } },
  }));
  git(teamRepo, 'add', '.');
  git(teamRepo, 'commit', '-qm', 'Add damaged image reference');
  git(teamRepo, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
  const data = await a.data();
  const team = data.workspaces[(await a.binding()).scope];
  assert.equal(team.readOnly, false);
  assert.ok(data.items.some(item => item.uuid === created && item.title === 'Shared note'));
  assert.deepEqual(team.avatars, {});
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

test('a shared logo remains readable and replaceable through a merged project alias', async t => {
  const root = temporary();
  const c = await client(t, join(root, 'a'), teamRemote(root, { logoAlias: true }));
  const binding = await c.binding();
  const data = await c.data();
  const project = data.projects.find(item => item.workspace === 'atlas');
  const original = project.logo;
  const change = { ...binding, writer: 'Robin', action: 'logo', uuid: randomUUID(), operation: randomUUID(),
    previous: null, image: imagePng.toString('base64') };
  assert.ok(original?.src);
  assert.equal(Buffer.from(await (await c.get(original.src)).arrayBuffer()).toString('base64'), imagePng.toString('base64'));
  const writer = 'Robin';
  assert.equal((await c.post('/api/projects', { ...binding, action: 'identify', name: writer })).writer, writer);
  assert.equal((await c.post('/api/project-sync', { action: 'submit', change })).state, 'pending');
  await until(() => c.get('/api/project-sync').then(r => r.json()),
    data => data.submissions.some(entry => entry.operation === change.operation && entry.state === 'blocked'));
  const operation = randomUUID();
  assert.equal((await c.post('/api/project-sync', { action: 'submit', change: { ...binding, writer, action: 'logo',
    uuid: randomUUID(), operation, previous: original.revision, image: imagePng.toString('base64') } })).state, 'pending');
  const sync = await until(() => c.get('/api/project-sync').then(response => response.json()), data =>
    data.workspaces[binding.scope]?.state);
  assert.equal(sync.workspaces[binding.scope].state, 'current', JSON.stringify(sync.workspaces[binding.scope]));
  const updated = await until(c.data, current => {
    const logo = current.projects.find(item => item.workspace === 'atlas')?.logo;
    return logo?.src && logo.revision !== original.revision && logo;
  });
  const next = updated.projects.find(item => item.workspace === 'atlas').logo;
  assert.equal(Buffer.from(await (await c.get(next.src)).arrayBuffer()).toString('base64'), imagePng.toString('base64'));
  assert.equal((await c.post('/api/project-sync', { action: 'submit', change: { ...binding, writer, action: 'logo',
    uuid: randomUUID(), operation: randomUUID(), previous: next.revision, image: null } })).state, 'pending');
  await until(c.data, current => {
    const logo = current.projects.find(item => item.workspace === 'atlas')?.logo;
    return logo && !logo.src;
  });
  assert.equal((await c.get(next.src)).status, 404);
});

test('image submissions stay outside the legacy outbox reader', t => {
  const workspace = join(temporary(), 'workspace');
  const scope = 'a'.repeat(64);
  const operation = randomUUID();
  const body = { action: 'avatar', project: `team:${scope}:${projectId}`, team: 'b'.repeat(64), operation,
    uuid: randomUUID(), previous: null, image: imagePng.toString('base64') };
  const imageEntry = projectJournal(workspace, 'images').entry(scope, operation);
  assert.equal(imageEntry.save({ body, digest: digest(imagePng), state: 'pending', createdAt: Date.now() }), true);
  const damaged = new Set();
  assert.deepEqual(projectJournal(workspace).entries(undefined, damaged), []);
  assert.deepEqual([...damaged], []);
  assert.equal(projectJournal(workspace, 'images').entries(scope)[0].value.body.action, 'avatar');
});

test('a private image change reaches another panel sharing the same workspace', {
  skip: !process.env.PLAYWRIGHT_CORE && 'Set PLAYWRIGHT_CORE to run Chromium',
}, async t => {
  const root = temporary();
  const workspace = join(root, 'shared-workspace');
  const a = await client(t, join(root, 'a'), undefined, workspace);
  const b = await client(t, join(root, 'b'), undefined, workspace);
  const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE);
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const pageA = await browser.newPage();
  const pageB = await browser.newPage();
  await Promise.all([pageA.goto(a.base + '/projects?view=settings'), pageB.goto(b.base + '/projects?view=settings')]);
  await Promise.all([pageA.getByRole('button', { name: 'Add avatar', exact: true }).waitFor(),
    pageB.getByRole('button', { name: 'Add avatar', exact: true }).waitFor()]);
  await pageA.getByRole('button', { name: 'Add avatar', exact: true }).click();
  await pageA.locator('.image-editor input').setInputFiles({ name: 'avatar.png', mimeType: 'image/png', buffer: imagePng });
  await pageA.waitForFunction(() => { const canvas = document.querySelector('.image-editor canvas'); return canvas && !canvas.hidden; });
  await pageA.getByRole('button', { name: 'Save image', exact: true }).click();
  await pageA.locator('.image-editor').waitFor({ state: 'hidden' });
  await pageA.locator('.setting-row img').waitFor();
  await pageB.locator('.setting-row img').waitFor({ timeout: 5000 });
});

test('a team image Git read does not block other panel requests', async t => {
  const root = temporary();
  const remote = teamRemote(root, { logoAlias: true });
  const source = join(root, 'source');
  const imageBlob = git(source, 'hash-object', join(source, 'projects/work', imageSlot('logo:p-1ffff00000') + '.png')).toString().trim();
  const bin = join(root, 'bin');
  const marker = join(root, 'git-read-started');
  const realGit = execFileSync('which', ['git'], { encoding: 'utf8' }).trim();
  mkdirSync(bin);
  writeFileSync(join(bin, 'git'), `#!/bin/sh\nif [ "$1" = "cat-file" ] && [ "$2" = "blob" ] && [ "$3" = "${imageBlob}" ]; then\n  : > "${marker}"\n  sleep 1.5\nfi\nexec "${realGit}" "$@"\n`, { mode: 0o755 });
  const c = await client(t, join(root, 'a'), remote, undefined, { PATH: bin + ':' + process.env.PATH });
  const project = (await c.data()).projects.find(item => item.workspace === 'atlas');
  const imageRequest = c.get(project.logo.src).then(async response => {
    await response.arrayBuffer();
    return response;
  });
  await until(() => existsSync(marker), started => started);
  const panelRequest = c.get('/api/panel');
  const firstResponse = await Promise.race([imageRequest.then(() => 'image'), panelRequest.then(() => 'panel')]);
  assert.equal(firstResponse, 'panel');
  assert.equal((await imageRequest).status, 200);
  assert.equal((await panelRequest).status, 200);
});

test('two writers named Robin manage separate avatars in one workspace', async t => {
  const root = temporary();
  const remote = teamRemote(root);
  const a = await client(t, join(root, 'a'), remote);
  const b = await client(t, join(root, 'b'), remote);
  const share = async (c, previous = null, image = imagePng.toString('base64')) => {
    const binding = await c.binding();
    const writer = 'Robin';
    assert.equal((await c.post('/api/projects', { ...binding, action: 'identify', name: writer })).writer, writer);
    const operation = randomUUID();
    const change = { ...binding, writer, action: 'avatar', uuid: randomUUID(), operation, previous, image };
    assert.equal((await c.post('/api/project-sync', { action: 'submit', change })).state, 'pending');
    const data = await until(c.data, data => data.workspaces[binding.scope].ownAvatar?.revision === operation);
    return data.workspaces[binding.scope];
  };
  const robin = await share(a);
  const other = await share(b);
  assert.notEqual(other.ownAvatar.revision, robin.ownAvatar.revision);
  assert.equal(other.avatars.Robin, null);
  const removed = await share(b, other.ownAvatar.revision, null);
  assert.equal(removed.ownAvatar.src, undefined);
  assert.equal(removed.avatars.Robin.revision, robin.ownAvatar.revision);
});
