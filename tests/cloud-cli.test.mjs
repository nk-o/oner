import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';

const launcher = resolve('bin/oner.mjs');
const workspace = resolve('skills/oneshot/workspace.mjs');
const runner = resolve('skills/oneshot/run.mjs');
const importedId = (home, outcome) => `t-${createHash('sha256').update(`${home}\0${outcome.toLowerCase()}`).digest('hex').slice(0, 24)}`;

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
  const ws = (...args) => {
    const r = run(workspace, args);
    assert.equal(r.status, 0, r.stderr);
    return r.stdout;
  };
  const cli = (verb, data, status = 0) => {
    const r = run(launcher, ['projects', verb, ...(data === undefined ? [] : ['--stdin'])], JSON.stringify(data));
    assert.equal(r.status, status, verb + ': ' + (r.stderr || r.stdout).slice(0, 400));
    return JSON.parse(r.stdout);
  };
  const state = async () => (await fetch(`${url}/__state`)).json();
  const signIn = async () => {
    // The browser step: open the address the way a browser would, then follow its redirect home.
    const script = `import { login } from ${JSON.stringify(resolve('skills/oneshot/cloud.mjs'))};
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
  return { home, env, checkout, git, run, ws, cli, state, signIn, url };
}

test('sign-in stores the session privately, and signed out nothing leaves the computer', async (t) => {
  const f = await fixture(t);
  assert.match(f.ws('context', '--hook') + 'x', /^x$/);
  assert.match(f.ws('context'), /works locally/);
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
});

test('a signed-in checkout whose origin is in a cloud project gets its rules, others stay personal', async (t) => {
  const f = await fixture(t);
  await f.signIn();
  const context = f.ws('context');
  assert.match(context, /^Team project Shop \(p-0123456789\): Storefront$/m);
  assert.match(context, /This repository: example\.test\/team\/shop, role site/);
  assert.match(context, /Task home: Oner project p-0123456789/);
  assert.match(context, /Validate rendered forms/);
  assert.match(context, /r-2 \(advice\): Prefer short labels/);
  const hook = f.ws('context', '--hook');
  assert.match(hook, /Validate rendered forms/);
  assert.doesNotMatch(hook, /Prefer short labels|Storefront/);
  f.git('remote', 'set-url', 'origin', 'https://example.test/other/tool.git');
  assert.match(f.ws('context'), /in no project, so work here is personal/);
  assert.equal(f.ws('context', '--hook').includes('Team project'), false);
});

test('an agent finds an imported technical task instead of creating a second one', async (t) => {
  const uuid = randomUUID();
  const imported = (id, outcome, tracker) => ({ id, project: 'p-0123456789', repo: 'example.test/team/shop', outcome, tracker, goal: 'Imported', next: null,
    disposition: 'queued', result: null, executor: null, depends: [], plan: {}, requests: {}, checks: {}, decisions: {}, blockers: {}, closed: null, attempt: null });
  const external = importedId('tracker.example.test', 'ENG-12');
  const native = importedId('oner:', uuid);
  const archivedUuid = randomUUID();
  const archived = importedId('oner:', archivedUuid);
  const f = await fixture(t, {
    records: { [archivedUuid]: { uuid: archivedUuid, id: 'ONER-30', project: 'p-0123456789', title: 'Old', status: 'Done', comments: [] },
      [uuid]: { uuid, id: 'ONER-27', project: 'p-0123456789', title: 'Issue', status: 'To do', comments: [] } },
    tasks: { [external]: imported(external, 'ENG-12', 'https://tracker.example.test/work/12'), [native]: imported(native, uuid, `oner:${uuid}`),
      [archived]: { ...imported(archived, archivedUuid, `oner:${archivedUuid}`), archivedAt: '2026-01-01T00:00:00.000Z' } },
  });
  await f.signIn();
  assert.match(f.ws('task', 'add', '--outcome', 'ONER-27', '--goal', 'Again'), new RegExp(`Task ${native} already exists`));
  assert.match(f.ws('task', 'add', '--outcome', uuid.toUpperCase(), '--goal', 'Again'), /already exists/);
  assert.match(f.ws('task', 'add', '--outcome', 'ENG-12', '--tracker', 'https://tracker.example.test/work/12', '--goal', 'Again'), new RegExp(`Task ${external} already exists`));
  const register = f.cli('register', { project: 'p-0123456789', uuid, goal: 'Again' });
  assert.equal(register.task, native);
  assert.equal((await f.state()).created ?? 0, 0);
  // An archived imported task is still the task for its outcome.
  assert.match(f.ws('task', 'add', '--outcome', archivedUuid, '--goal', 'Again'), new RegExp(`Task ${archived} already exists`));
  assert.equal((await f.state()).created ?? 0, 0);
  // A new Oner issue gets exactly one task, however often it is added.
  const fresh = randomUUID();
  f.cli('create', { project: 'p-0123456789', operation: fresh, title: 'Fresh' });
  const first = f.ws('task', 'add', '--outcome', fresh, '--goal', 'Fresh goal');
  assert.match(first, /Created in Oner Cloud/);
  assert.match(f.ws('task', 'add', '--outcome', fresh, '--goal', 'Fresh goal'), /already exists/);
  assert.equal((await f.state()).created, 1);
  const refused = f.run(workspace, ['task', 'add', '--outcome', 'NOPE-9', '--goal', 'x']);
  assert.equal(refused.status, 2);
  assert.match(refused.stderr, /Oner issue/);
});

test('attempts hold a task for one run, and a run follows its attempt', async (t) => {
  const uuid = randomUUID();
  const f = await fixture(t, { records: { [uuid]: { uuid, id: 'ONER-1', project: 'p-0123456789', title: 'Issue', status: 'To do', comments: [] } } });
  await f.signIn();
  const id = /t-[a-f0-9]{24}/.exec(f.ws('task', 'add', '--outcome', uuid, '--goal', 'Improve forms'))[0];
  assert.match(f.ws('task', 'start', id, '--executor', 'Codex'), /Started task .* as attempt a-[a-f0-9]{24}; Oner Cloud confirms it/);
  const attemptId = JSON.parse(f.ws('task', 'show', id)).attempt.id;
  assert.match(f.ws('task', 'start', id), new RegExp(attemptId));
  assert.match(f.ws('context', '--task', id), new RegExp(`Team task ${id}: Improve forms[\\s\\S]*Status: running`));
  f.ws('task', 'entry', id, 'checks', 'unit', '--text', 'Tests pass', '--state', 'done');
  f.ws('task', 'set', id, '--next', 'Ship it');
  const shown = JSON.parse(f.ws('task', 'show', id));
  assert.equal(shown.next, 'Ship it');
  assert.equal(shown.checks.unit.state, 'done');
  const finishNoLink = f.run(workspace, ['task', 'finish', id]);
  assert.equal(finishNoLink.status, 2);
  assert.match(finishNoLink.stderr, /result link/);
  assert.match(f.ws('task', 'pause', id, '--no-code'), /Paused attempt/);
  assert.match(f.ws('task', 'start', id), /Started task/);
  assert.match(f.ws('task', 'finish', id, '--result', 'https://example.test/pull/1'), /Finished task/);
  assert.equal(JSON.parse(f.ws('task', 'show', id)).closed.result, 'https://example.test/pull/1');
});

test('a run opened on a team task starts the cloud attempt and ends with it', async (t) => {
  const uuid = randomUUID();
  const f = await fixture(t, { records: { [uuid]: { uuid, id: 'ONER-1', project: 'p-0123456789', title: 'Issue', status: 'To do', comments: [] } } });
  await f.signIn();
  const id = /t-[a-f0-9]{24}/.exec(f.ws('task', 'add', '--outcome', uuid, '--goal', 'Improve forms'))[0];
  const opened = f.run(runner, ['open', '--lane', 'fix', '--slug', 'forms', '--team-task', id]);
  assert.equal(opened.status, 0, opened.stderr);
  assert.match(opened.stdout, /runs as attempt a-[a-f0-9]{24}, confirmed in Oner Cloud/);
  assert.equal(JSON.parse(f.ws('task', 'show', id)).attempt.state, 'running');
  assert.match(f.run(runner, ['next']).stdout, /^Next:/m);
  // Another member's release ends the attempt; the run stops instead of carrying on.
  f.ws('task', 'release', id, '--attempt', JSON.parse(f.ws('task', 'show', id)).attempt.id);
  const stopped = f.run(runner, ['next']);
  assert.equal(stopped.status, 2);
  assert.match(stopped.stderr, /no longer holds team task/);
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

test('an expired session asks to sign in again and never reads local copies of team data', async (t) => {
  const f = await fixture(t);
  await f.signIn();
  const file = join(f.home, '.oner', 'cloud', 'session.json');
  const session = JSON.parse(readFileSync(file, 'utf8'));
  // A short-lived access token is refreshed without asking.
  writeFileSync(file, JSON.stringify({ ...session, expiresAt: new Date(Date.now() - 1000).toISOString() }));
  assert.match(f.ws('context'), /Team project Shop/);
  assert.equal((await f.state()).refreshCount, 1);
  assert.notEqual(JSON.parse(readFileSync(file, 'utf8')).accessToken, session.accessToken);
  // Revoked on the cloud: no refresh works, so the session is over.
  await fetch(`${f.url}/__revoke`);
  const refused = f.run(workspace, ['context']);
  assert.equal(refused.status, 2);
  assert.match(refused.stderr, /oner login/);
  const callsBefore = (await f.state()).calls.length;
  const again = f.cli('read', { project: 'p-0123456789', id: 'ONER-1' }, 1);
  assert.match(again.error, /oner login/);
  assert.equal((await f.state()).calls.length, callsBefore);
  assert.match(f.ws('context', '--hook'), /oner login/);
  // Personal work goes on.
  const personal = randomUUID();
  assert.equal(f.cli('create', { project: 'personal', operation: personal, title: 'Mine' }).state, 'confirmed');
});

test('a session is never sent to another cloud address than the one it was made for', async (t) => {
  const f = await fixture(t);
  await f.signIn();
  const moved = spawnSync(process.execPath, [workspace, 'context'], { cwd: f.checkout, env: { ...f.env, ONER_CLOUD_URL: 'http://127.0.0.1:9' }, encoding: 'utf8' });
  assert.equal(moved.status, 2);
  assert.match(moved.stderr, /belongs to .*oner login/);
});

test('after a pause and a restart the linked run follows the new attempt, and an own running attempt is reused', async (t) => {
  const uuid = randomUUID();
  const f = await fixture(t, { records: { [uuid]: { uuid, id: 'ONER-1', project: 'p-0123456789', title: 'Issue', status: 'To do', comments: [] } } });
  await f.signIn();
  const id = /t-[a-f0-9]{24}/.exec(f.ws('task', 'add', '--outcome', uuid, '--goal', 'Improve forms'))[0];
  assert.equal(f.run(runner, ['open', '--lane', 'fix', '--slug', 'forms', '--team-task', id]).status, 0);
  const first = JSON.parse(f.ws('task', 'show', id)).attempt.id;
  f.ws('task', 'pause', id, '--no-code');
  f.ws('task', 'start', id);
  const second = JSON.parse(f.ws('task', 'show', id)).attempt.id;
  assert.notEqual(first, second);
  assert.equal(f.run(runner, ['next']).status, 0);
  assert.match(f.ws('task', 'start', id), new RegExp(second));
  // A commit origin does not hold is no handoff.
  f.ws('task', 'pause', id, '--no-code');
  f.ws('task', 'start', id);
  const unpushed = f.run(workspace, ['task', 'pause', id, '--branch', 'feature/work', '--commit', 'a'.repeat(40)]);
  assert.equal(unpushed.status, 2);
  assert.match(unpushed.stderr, /Push feature\/work first/);
  assert.equal(JSON.parse(f.ws('task', 'show', id)).attempt.state, 'running');
});
