import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { test } from 'node:test';

function connect(t, home) {
  const env = { ...process.env, HOME: home };
  delete env.ONER_WORKSPACE;
  delete env.XDG_DATA_HOME;
  const child = spawn(process.execPath, [resolve('bin/oner.mjs'), 'mcp'], { env, stdio: ['pipe', 'pipe', 'inherit'] });
  t.after(() => child.kill());
  const waiting = new Map();
  createInterface({ input: child.stdout }).on('line', line => {
    const message = JSON.parse(line);
    waiting.get(message.id)?.(message);
  });
  let next = 0;
  const rpc = (method, params) => new Promise(done => {
    const id = ++next;
    waiting.set(id, done);
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
  });
  const call = async (name, args) => {
    const { result } = await rpc('tools/call', { name, arguments: args });
    return result.isError ? { error: result.content[0].text } : JSON.parse(result.content[0].text);
  };
  return { rpc, call, env };
}

test('an agent works on local projects over MCP, and the app reads the same records', async t => {
  const home = mkdtempSync(join(tmpdir(), 'local-mcp-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const { rpc, call, env } = connect(t, home);
  assert.equal((await rpc('initialize', { protocolVersion: '2025-06-18', clientInfo: { name: 'Amp' } })).result.protocolVersion, '2025-06-18');
  const names = (await rpc('tools/list')).result.tools.map(tool => tool.name);
  for (const name of ['list_projects', 'search_records', 'read_record', 'create_record', 'edit_record', 'comment_record']) assert.ok(names.includes(name), name);

  const { id: project } = await call('create_project', { name: 'Garden', purpose: 'Vegetables' });
  const operation = randomUUID();
  const created = await call('create_record', { operation, project, title: 'Plant tomatoes' });
  assert.equal((await call('create_record', { operation, project, title: 'Plant tomatoes' })).uuid, created.uuid);
  assert.deepEqual((await call('search_records', { project, query: 'tomato' })).records.map(r => r.id), [created.id]);

  const stale = await call('edit_record', { id: created.id, before: { status: 'In progress' }, changes: { status: 'Done' } });
  assert.match(stale.error, /"status":"To do"/);
  const done = await call('edit_record', { id: created.id, before: { status: 'To do' }, changes: { status: 'Done' } });
  assert.equal(done.status, 'Done');
  assert.deepEqual((await call('search_records', { project })).records, []);
  assert.equal((await call('search_records', { project, all: 'true' })).records.length, 1);
  const comment = randomUUID();
  await call('comment_record', { id: created.uuid, operation: comment, text: 'Planted three rows' });
  const read = await call('comment_record', { id: created.uuid, operation: comment, text: 'Planted three rows' });
  assert.deepEqual(read.comments.map(c => c.body), ['Planted three rows']);
  const noted = await call('comment_record', { id: created.uuid, text: 'Next: water on Friday', agentActivity: true, executor: 'Amp · GPT-6.2 Sol' });
  assert.deepEqual(noted.comments.map(c => [c.client, c.executor, c.agentActivity]),
    [['Amp', undefined, undefined], ['Amp', 'Amp · GPT-6.2 Sol', true]]);
  assert.match((await call('read_record', { id: 'ON-99' })).error, /No local record/);
  const { name: me } = await call('read_me', {});
  const owned = { operation: randomUUID(), project, title: 'Water the beds', assignee: me, executor: 'Amp · Claude Opus 5.5' };
  await call('create_record', owned);
  const again = await call('create_record', owned);
  assert.deepEqual([again.assignee, again.executor], [me, 'Amp · Claude Opus 5.5']);

  const work = await call('start_work', { id: owned.operation, executor: 'Amp · Claude Opus 5.5' });
  assert.equal(work.live, true);
  // A comment without a model takes it from the agent's own live session on the record.
  const reported = await call('comment_record', { id: owned.operation, text: 'Beds watered' });
  assert.equal(reported.comments.at(-1).executor, 'Amp · Claude Opus 5.5');
  const second = await call('start_work', { id: owned.operation, executor: 'Amp · GPT-6.2 Sol' });
  const unsure = await call('comment_record', { id: owned.operation, text: 'Which one?' });
  assert.equal(unsure.comments.at(-1).executor, undefined);
  await call('end_work', { session: second.session });
  assert.equal((await call('read_record', { id: owned.operation })).working.executor, 'Amp · Claude Opus 5.5');
  const workFile = join(home, '.oner', 'workspace', 'projects', 'work', 'work.json');
  const { readFileSync, writeFileSync } = await import('node:fs');
  const stored = JSON.parse(readFileSync(workFile, 'utf8'));
  stored.sessions[0].seenAt = new Date(Date.now() - 16 * 60_000).toISOString();
  writeFileSync(workFile, JSON.stringify(stored));
  assert.equal((await call('read_record', { id: owned.operation })).working, null);
  assert.match((await call('report_work', { session: work.session })).error, /ended/);
  const next = await call('start_work', { id: owned.operation, executor: 'Amp · Claude Opus 5.5' });
  assert.equal((await call('report_work', { session: next.session })).live, true);
  assert.equal((await call('end_work', { session: next.session })).live, false);
  assert.equal((await call('read_record', { id: owned.operation })).working, null);

  const script = "import { projects } from './panel/projects.mjs'; console.log(JSON.stringify(projects()))";
  const { execFileSync } = await import('node:child_process');
  const app = JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', script], { env }));
  assert.deepEqual(app.projects.map(p => p.name), ['Personal', 'Garden']);
  assert.deepEqual(app.items.map(i => [i.title, i.status, i.project, i.assignee, i.executor]),
    [['Plant tomatoes', 'Done', project, null, null], ['Water the beds', 'To do', project, me, 'Amp · Claude Opus 5.5']]);
});

test('agents search local records by words in any order, title matches first', async t => {
  const home = mkdtempSync(join(tmpdir(), 'oner-mcp-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const { call } = connect(t, home);
  const { id: project } = await call('create_project', { name: 'Garden' });
  const notes = await call('create_record', { project, title: 'Soil notes', description: 'Tomatoes want compost' });
  const compost = await call('create_record', { project, title: 'Compost for tomatoes' });
  assert.deepEqual((await call('search_records', { project, query: 'tomatoes compost' })).records.map(r => r.id), [compost.id, notes.id]);
});
