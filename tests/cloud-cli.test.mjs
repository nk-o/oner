import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';

const launcher = resolve('bin/oner.mjs');

const projectSeed = { id: 'p-0123456789', name: 'Shop', purpose: 'Storefront', uses: [],
  repos: { 'example.test/team/shop': { role: 'site' } },
  rules: { 'r-1': { text: 'Validate rendered forms', mandatory: true, roles: ['site'] }, 'r-2': { text: 'Prefer short labels' } } };

async function fixture(t, seed = {}) {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'oner-cloud-')));
  const server = spawn(process.execPath, ['tests/fake-cloud.mjs', JSON.stringify({ projects: { [projectSeed.id]: projectSeed }, ...seed })], { stdio: ['ignore', 'pipe', 'inherit'] });
  t.after(() => { server.kill(); rmSync(home, { recursive: true, force: true }); });
  const { port } = JSON.parse(await new Promise((done) => server.stdout.once('data', done)));
  const url = `http://127.0.0.1:${port}`;
  const env = { ...process.env, HOME: home, ONER_WORKSPACE: join(home, 'workspace'), ONER_CLOUD_URL: url, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
  const checkout = join(home, 'shop');
  mkdirSync(checkout);
  const git = (...args) => execFileSync('git', args, { cwd: checkout, env, encoding: 'utf8' }).trim();
  git('init', '-qb', 'main');
  git('remote', 'add', 'origin', 'https://example.test/team/shop.git');
  git('-c', 'user.name=T', '-c', 'user.email=t@example.test', 'commit', '-qm', 'Initialize', '--allow-empty');
  git('switch', '-qc', 'feature/work');
  const run = (script, args, input) => spawnSync(process.execPath, [script, ...args], { cwd: checkout, env, encoding: 'utf8', input });
  const cli = (verb, data, status = 0) => {
    const r = run(launcher, ['projects', verb, ...(data === undefined ? [] : ['--stdin'])], JSON.stringify(data));
    assert.equal(r.status, status, verb + ': ' + (r.stderr || r.stdout).slice(0, 400));
    return JSON.parse(r.stdout);
  };
  const state = async () => (await fetch(`${url}/__state`)).json();
  const signIn = async () => {
    // The browser step: open the address the way a browser would, then follow its redirect home.
    const script = `import { login } from ${JSON.stringify(resolve('panel/cloud.mjs'))};
      const me = await login({ open: (a) => { fetch(a).then(r => r.json()).then(r => fetch(r.redirect)); }, log: () => {} });
      console.log(me.name);`;
    return new Promise((done, fail) => {
      const child = spawn(process.execPath, ['--input-type=module', '-e', script], { env, stdio: ['ignore', 'pipe', 'pipe'] });
      let out = '';
      child.stdout.on('data', (d) => { out += d; });
      child.stderr.on('data', (d) => { out += d; });
      child.on('close', (code) => (code === 0 ? done(out.trim()) : fail(new Error(out))));
    });
  };
  return { home, env, checkout, git, run, cli, state, signIn, url };
}

test('sign-in stores the session privately, and signed out nothing leaves the computer', async (t) => {
  const f = await fixture(t);
  assert.equal(f.cli('list').projects.every((p) => !p.cloud), true);
  assert.deepEqual((await f.state()).calls, []);
  assert.equal(await f.signIn(), 'Alex Member');
  const file = join(f.home, '.oner', 'cloud', 'session.json');
  assert.equal(statSync(file).mode & 0o777, 0o600);
  const session = JSON.parse(readFileSync(file, 'utf8'));
  assert.equal(session.member.email, 'alex@example.test');
  assert.ok(session.refreshToken);
  const out = spawnSync(process.execPath, [launcher, 'logout'], { env: f.env, encoding: 'utf8' });
  assert.match(out.stdout, /Signed out/);
  assert.throws(() => statSync(file));
  // A copy of the session taken before is worth nothing: Oner Cloud ended it too.
  assert.equal((await fetch(`${f.url}/api/me`, { headers: { authorization: `Bearer ${session.accessToken}` } })).status, 401);
});

test('a sign-out while reconnecting also stops the browser reporting success', async t => {
  const f = await fixture(t);
  await f.signIn();
  const attempt = f.run('--input-type=module', ['-e', `
    import { login, logout } from ${JSON.stringify(resolve('panel/cloud.mjs'))};
    const browser = Promise.withResolvers();
    const loginResult = login({ open: browser.resolve, log() {} }).catch(error => error.code);
    const { redirect } = await (await fetch(await browser.promise)).json();
    logout();
    console.log(await (await fetch(redirect)).text(), await loginResult);
  `]);
  assert.equal(attempt.status, 0, attempt.stderr);
  assert.match(attempt.stdout, /session_expired/);
  assert.doesNotMatch(attempt.stdout, /Signed in to Oner/);
  assert.equal(existsSync(join(f.home, '.oner/cloud/session.json')), false);
});

for (const action of ['sign out', 'sign in again', 'sign in after revocation']) test(`a late refresh cannot undo ${action}`, async (t) => {
  const f = await fixture(t, { holdRefresh: true });
  await f.signIn();
  const file = join(f.home, '.oner', 'cloud', 'session.json');
  writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), expiresAt: new Date(0).toISOString() }));
  const listing = spawn(process.execPath, [launcher, 'projects', 'list'], { cwd: f.checkout, env: f.env, stdio: 'ignore' });
  const listed = new Promise((done) => listing.once('exit', done));
  while (!(await f.state()).refreshing) {
    assert.equal(listing.exitCode, null);
    await new Promise(done => setTimeout(done, 10));
  }
  if (action === 'sign in after revocation') await fetch(`${f.url}/__revoke`);
  if (action === 'sign out') assert.equal(f.run(launcher, ['logout']).status, 0);
  else await f.signIn();
  const current = () => existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')).accessToken : null;
  const expected = current();
  await fetch(`${f.url}/__resume`);
  await listed;
  assert.equal(current(), expected);
  if (action === 'sign out') assert.equal(existsSync(file), false);
  else assert.ok(f.cli('list').projects.some(p => p.cloud));
});

test('agents write cloud records once per operation and see stale edits as conflicts', async (t) => {
  const f = await fixture(t);
  await f.signIn();
  const project = 'p-0123456789';
  assert.ok(f.cli('list').projects.some((p) => p.id === project && p.cloud));
  const operation = randomUUID();
  assert.equal(f.cli('create', { project, operation, title: 'Receipts' }).state, 'confirmed');
  assert.equal(f.cli('create', { project, operation, title: 'Receipts' }).state, 'confirmed');
  assert.equal(Object.keys((await f.state()).records).length, 1);
  const { item } = f.cli('read', { project, uuid: operation });
  assert.equal(item.title, 'Receipts');
  assert.equal(f.cli('read', { project, id: item.id }).item.uuid, operation);
  assert.equal(f.cli('search', { project, query: 'receipt' }).items.length, 1);
  assert.equal(f.cli('comment', { project, uuid: operation, operation: randomUUID(), text: 'Sent' }).state, 'confirmed');
  const edit = { project, uuid: operation, operation: randomUUID(), before: { status: 'To do' }, changes: { status: 'In progress' } };
  assert.equal(f.cli('edit', edit).state, 'confirmed');
  assert.equal(f.cli('edit', edit).state, 'confirmed');
  const stale = f.cli('edit', { ...edit, operation: randomUUID(), changes: { status: 'Done' } }, 1);
  assert.equal(stale.state, 'conflict');
  assert.deepEqual(stale.conflicts, { status: 'In progress' });
  assert.deepEqual(f.cli('search', { project, query: 'receipt', all: true }).items.map((i) => i.status), ['In progress']);
});

test('agents attach a file from disk to a cloud record and read it back', async (t) => {
  const f = await fixture(t);
  const project = 'p-0123456789', uuid = randomUUID(), operation = randomUUID();
  assert.match(f.cli('file', { project, file: `/files/${'0'.repeat(64)}.png` }, 1).error, /oner login/);
  await f.signIn();
  f.cli('create', { project, operation: uuid, title: 'Receipts' });
  writeFileSync(join(f.checkout, 'report.pdf'), 'pages');
  const saved = f.cli('attach', { project, uuid, operation, path: 'report.pdf' });
  assert.equal(f.cli('attach', { project, uuid, operation, path: 'report.pdf' }).url, saved.url);
  const { attachments } = f.cli('read', { project, uuid }).item;
  assert.deepEqual(attachments.map((a) => [a.name, a.url]), [['report.pdf', saved.url]]);
  const { path, size } = f.cli('file', { project, file: saved.url });
  t.after(() => rmSync(resolve(path, '..'), { recursive: true }));
  assert.deepEqual([readFileSync(path, 'utf8'), size, statSync(path).mode & 0o777], ['pages', 5, 0o600]);
  assert.equal(f.cli('file', { project, file: `/files/${'0'.repeat(64)}.png` }, 1).error, 'No such file.');
  assert.match(f.cli('attach', { project, uuid, operation: randomUUID(), path: 'none.png' }, 1).error, /ENOENT/);

  // The same two commands work on this computer's own records.
  const gif = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');
  writeFileSync(join(f.checkout, 'shot.gif'), gif);
  f.cli('create', { project: 'personal', operation: uuid, title: 'Mine' });
  const mine = f.cli('attach', { project: 'personal', uuid, operation, path: 'shot.gif' });
  assert.deepEqual(readFileSync(f.cli('file', { project: 'personal', file: mine.url }).path), gif);

  // Of the files in Oner's own folder only images and videos go into a record, under any name.
  const own = join(f.home, '.oner'), session = join(own, 'cloud', 'session.json');
  symlinkSync(session, join(f.checkout, 'notes.txt'));
  symlinkSync(own, join(f.checkout, 'linked'));
  writeFileSync(join(own, 'shot.gif'), gif);
  writeFileSync(join(own, 'server.key'), 'key');
  const count = f.cli('read', { project, uuid }).item.attachments.length;
  for (const path of [session, 'notes.txt', 'linked/server.key', 'linked/cloud/session.json']) {
    assert.match(f.cli('attach', { project, uuid, operation: randomUUID(), path, name: 'shot.gif' }, 1).error, /own files/, path);
  }
  f.cli('attach', { project, uuid, operation: randomUUID(), path: join(own, 'shot.gif') });
  assert.equal(f.cli('read', { project, uuid }).item.attachments.length, count + 1);
});

test('an expired session asks to sign in again and never reads local copies of team data', async (t) => {
  const f = await fixture(t);
  await f.signIn();
  const file = join(f.home, '.oner', 'cloud', 'session.json');
  const session = JSON.parse(readFileSync(file, 'utf8'));
  // A short-lived access token is refreshed without asking.
  writeFileSync(file, JSON.stringify({ ...session, expiresAt: new Date(Date.now() - 1000).toISOString() }));
  assert.ok(f.cli('list').projects.some((p) => p.name === 'Shop'));
  assert.equal((await f.state()).refreshCount, 1);
  assert.notEqual(JSON.parse(readFileSync(file, 'utf8')).accessToken, session.accessToken);
  // Revoked on the cloud: no refresh works, so the session is over.
  await fetch(`${f.url}/__revoke`);
  assert.match(f.cli('read', { project: 'p-0123456789', id: 'ONER-1' }, 1).error, /oner login/);
  const callsBefore = (await f.state()).calls.length;
  const again = f.cli('read', { project: 'p-0123456789', id: 'ONER-1' }, 1);
  assert.match(again.error, /oner login/);
  assert.equal((await f.state()).calls.length, callsBefore);
  // Personal work goes on.
  const personal = randomUUID();
  assert.equal(f.cli('create', { project: 'personal', operation: personal, title: 'Mine' }).state, 'confirmed');
});

test('a session is never sent to another cloud address than the one it was made for', async (t) => {
  const f = await fixture(t);
  await f.signIn();
  const moved = spawnSync(process.execPath, [launcher, 'projects', 'list'], { cwd: f.checkout, env: { ...f.env, ONER_CLOUD_URL: 'http://127.0.0.1:9' }, encoding: 'utf8' });
  assert.match(JSON.parse(moved.stdout).warning, /belongs to .*oner login/);
});
