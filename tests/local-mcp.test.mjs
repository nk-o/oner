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
  assert.match((await call('comment_record', { id: created.uuid, text: 'Which model?' })).error, /executor/);
  await call('comment_record', { id: created.uuid, operation: comment, text: 'Planted three rows', executor: 'Amp · Claude Opus 5.5' });
  assert.deepEqual(await call('comment_record', { id: created.uuid, operation: comment, text: 'Planted three rows', executor: 'Amp · Claude Opus 5.5' }), { id: comment });
  await call('comment_record', { id: created.uuid, text: 'Next: water on Friday', agentActivity: true, executor: 'Amp · GPT-6.2 Sol' });
  assert.deepEqual((await call('read_record', { id: created.id })).comments.map(c => [c.body, c.executor, c.agentActivity]),
    [['Planted three rows', 'Amp · Claude Opus 5.5', undefined], ['Next: water on Friday', 'Amp · GPT-6.2 Sol', true]]);
  assert.match((await call('read_record', { id: 'ON-99' })).error, /No local record/);
  const { name: me } = await call('read_me', {});
  const owned = { operation: randomUUID(), project, title: 'Water the beds', assignee: me, executor: 'Amp · Claude Opus 5.5' };
  await call('create_record', owned);
  assert.deepEqual((await call('create_record', owned)).uuid, owned.operation);
  const again = await call('read_record', { id: owned.operation });
  assert.deepEqual([again.assignee, again.executor], [me, 'Amp · Claude Opus 5.5']);

  const work = await call('start_work', { id: owned.operation, executor: 'Amp · Claude Opus 5.5' });
  assert.equal(work.live, true);
  assert.equal((await call('read_record', { id: owned.operation })).working.executor, 'Amp · Claude Opus 5.5');
  const workFile = join(home, '.oner', 'workspace', 'projects', 'work', 'work.json');
  const { readFileSync, writeFileSync } = await import('node:fs');
  const stored = JSON.parse(readFileSync(workFile, 'utf8'));
  stored.sessions[0].seenAt = new Date(Date.now() - 61 * 60_000).toISOString();
  writeFileSync(workFile, JSON.stringify(stored));
  assert.equal((await call('read_record', { id: owned.operation })).working, undefined);
  // A long silent step does not end the session.
  assert.equal((await call('report_work', { session: work.session })).live, true);
  assert.equal((await call('read_record', { id: owned.operation })).working.executor, 'Amp · Claude Opus 5.5');
  assert.equal((await call('end_work', { session: work.session, outcome: 'paused', result: 'Beds 1 and 2 are done: [notes](/tmp/beds.md)' })).live, false);
  assert.equal((await call('read_record', { id: owned.operation })).working, undefined);

  const { execFileSync } = await import('node:child_process');
  const inApp = body => JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e',
    `import { projects } from './panel/projects.mjs'; console.log(JSON.stringify(projects(${body ? JSON.stringify({ operation: randomUUID(), ...body }) : ''})))`], { env }));
  const app = inApp();
  assert.deepEqual(app.projects.map(p => p.name), ['Personal', 'Garden']);
  assert.deepEqual(app.items.map(i => [i.title, i.status, i.project, i.assignee, i.executor]),
    [['Plant tomatoes', 'Done', project, null, null], ['Water the beds', 'Paused', project, me, 'Amp · Claude Opus 5.5']]);

  // What a person writes on a project's group reaches the agent with the project.
  const { id: group } = inApp({ action: 'group', name: 'Home', description: 'Outside work', projects: [project] });
  const rules = { water: { text: 'Water in the evening', mandatory: true } };
  inApp({ action: 'group', id: group, rules });
  // So does what they write on the project itself.
  const { id: tools } = await call('create_project', { name: 'Shed' });
  inApp({ action: 'project', id: project, uses: { [tools]: 'Spades and hoses' }, rules: { beds: { text: 'Keep the beds covered' } }, repos: { 'github.com/acme/garden': { role: 'plans' } } });
  const own = await call('read_project', { id: project });
  assert.deepEqual([own.uses, own.usesFor, own.rules, own.repos], [[tools], { [tools]: 'Spades and hoses' }, { beds: { text: 'Keep the beds covered' } }, { 'github.com/acme/garden': { role: 'plans' } }]);
  await call('edit_project', { id: project, usesFor: { [tools]: 'Spades' } });
  assert.deepEqual((await call('read_project', { id: project })).usesFor, { [tools]: 'Spades' });
  assert.match((await call('edit_project', { id: tools, usesFor: { [project]: 'Beds' } })).error, /not in uses/);
  // A refused call changes nothing.
  assert.ok((await call('edit_project', { id: project, uses: [], name: ' ' })).error);
  assert.deepEqual((await call('read_project', { id: project })).usesFor, { [tools]: 'Spades' });
  await call('edit_project', { id: project, uses: [], purpose: 'Vegetables and herbs' });
  const changed = await call('read_project', { id: project });
  assert.deepEqual([changed.uses, changed.usesFor, changed.purpose, changed.rules], [undefined, undefined, 'Vegetables and herbs', own.rules]);
  assert.deepEqual((await call('find_work', { repository: 'git@github.com:Acme/garden.git', about: 'zebra' })).project,
    { id: project, name: 'Garden', rules: own.rules, group: { id: group, name: 'Home', purpose: 'Outside work', rules } });
  assert.deepEqual((await call('read_project', { id: project })).group, { id: group, name: 'Home', purpose: 'Outside work', rules });
  assert.deepEqual((await call('list_projects', {})).projects.map(p => p.group), [undefined, 'Home', undefined]);
  assert.match((await call('edit_rule', { id: project, name: 'water', before: rules.water, rule: null })).error, /its group/);
  const { brief } = await call('start_work', { id: owned.operation, executor: 'Codex · GPT-5.6' });
  assert.deepEqual(brief.project, await call('read_project', { id: project }));
  assert.deepEqual(brief.record, await call('read_record', { id: owned.operation }));
  assert.deepEqual(brief.record.comments.map(c => [c.body, c.agentActivity, c.executor]),
    [['Beds 1 and 2 are done: [notes](/tmp/beds.md)', true, 'Amp · Claude Opus 5.5']]);
});

test('an agent adds, changes and removes one rule of a project, and find_work gives them', async t => {
  const home = mkdtempSync(join(tmpdir(), 'oner-rules-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  // Two agents, each with a server of its own.
  const [one, two] = [connect(t, home), connect(t, home)];
  for (const { rpc } of [one, two]) await rpc('initialize', { clientInfo: { name: 'Amp' } });
  const { id } = await one.call('create_project', { name: 'Garden' });
  const rules = async () => (await one.call('read_project', { id })).rules;

  const add = (agent, text, more) => agent.call('edit_rule', { id, rule: { text }, ...more });
  const operation = randomUUID();
  const [water, beds] = await Promise.all([add(one, 'Water in the evening', { operation }), add(two, 'Keep the beds covered')]);
  assert.deepEqual(await add(one, 'Water in the evening', { operation }), water);
  assert.deepEqual(await rules(), { [water.name]: { text: 'Water in the evening' }, [beds.name]: { text: 'Keep the beds covered' } });

  const change = (agent, text) => agent.call('edit_rule', { id, name: water.name, before: { text: 'Water in the evening' }, rule: { text, mandatory: true } });
  const both = await Promise.all([change(one, 'Water at noon'), change(two, 'Water at dawn')]);
  assert.equal(both.filter(({ error }) => error).length, 1);
  const now = (await rules())[water.name];
  assert.ok((await change(two, 'Water at night')).error.includes(JSON.stringify(now)));
  assert.ok((await add(one, 'Mine', { name: water.name })).error);
  for (const rule of [undefined, { text: ' ' }, { text: 'Weed', roles: 'all' }, { text: 'Weed', decision: 'x'.repeat(201) }, { text: 'Weed', roles: Array(51).fill('all') }]) {
    assert.match((await one.call('edit_rule', { id, rule })).error, /^Give `rule`/);
  }
  assert.match((await one.call('edit_rule', { id, rule: null })).error, /which rule/);
  assert.match((await add(one, 'Weed', { name: 'x'.repeat(101) })).error, /name up to 100/);
  assert.match((await one.call('edit_rule', { id, name: 'bed', before: { text: 'Keep the beds covered' }, rule: null })).error, /no rule bed/);
  const gone = { id, operation: randomUUID(), name: beds.name, before: { text: 'Keep the beds covered' }, rule: null };
  assert.deepEqual([await two.call('edit_rule', gone), await two.call('edit_rule', gone)], [beds, beds]);
  assert.deepEqual(await rules(), { [water.name]: now });
  // Sent again, a change does not undo what another agent did after it.
  assert.match((await add(one, 'Water in the evening', { operation })).error, /changed or removed since/);
  assert.deepEqual(await rules(), { [water.name]: now });

  // Also when the rule already said so the first time.
  const same = { id, operation: randomUUID(), name: water.name, before: { text: 'Old' }, rule: now };
  assert.deepEqual(await one.call('edit_rule', same), water);
  await two.call('edit_rule', { id, name: water.name, before: now, rule: { text: 'Water less' } });
  assert.match((await one.call('edit_rule', same)).error, /changed or removed since/);
  await two.call('edit_rule', { id, name: water.name, before: { text: 'Water less' }, rule: now });

  // The mandatory rule comes though it was written before the long ones, and those left out are counted.
  for (const n of [1, 2, 3]) await add(two, `${n} ${'x'.repeat(2990)}`);
  const { project } = await one.call('find_work', { project: id, about: 'zebra' });
  assert.deepEqual([project.rules[water.name], Object.keys(project.rules).length], [now, 3]);
  assert.equal(project.moreRules, `1 of 4 rules left out; read_project with id: "${id}" gives them all`);
});

test('an agent files documents into the sections of a project', async t => {
  const home = mkdtempSync(join(tmpdir(), 'oner-sections-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const { rpc, call } = connect(t, home);
  await rpc('initialize', { clientInfo: { name: 'Amp' } });
  const { id: project } = await call('create_project', { name: 'Garden' });
  assert.deepEqual(await call('edit_sections', { id: project, sections: ['Instructions', 'Plans'] }), { id: project, sections: ['Instructions', 'Plans'] });
  await call('create_record', { project, kind: 'document', title: 'Sowing', groupTitle: 'Plans' });
  await call('edit_sections', { id: project, sections: ['Instructions', 'Ideas'], renamed: { Plans: 'Ideas' } });
  assert.deepEqual((await call('search_records', { project })).records.map(r => [r.title, r.groupTitle]), [['Sowing', 'Ideas']]);
  const { id: pruning } = await call('create_record', { project, kind: 'document', title: 'Pruning', groupTitle: 'Ideas' });
  await call('order_documents', { id: project, places: { [pruning]: 1 } });
  assert.deepEqual((await call('search_records', { project })).records.map(r => [r.title, r.place]).sort(), [['Pruning', 1], ['Sowing', undefined]]);
  assert.match((await call('order_documents', { id: project, places: { Nothing: 1 } })).error, /Nothing/);
  assert.match((await call('edit_sections', { id: project, sections: ['Instructions'] })).error, /Ideas/);
  assert.deepEqual((await call('read_project', { id: project })).sections, ['Instructions', 'Ideas']);
});

test('a question waits for one answer from the app, which moves the record and reaches the agent', async t => {
  const home = mkdtempSync(join(tmpdir(), 'oner-ask-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const { rpc, call, env } = connect(t, home);
  const { execFileSync } = await import('node:child_process');
  const app = body => JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e',
    `import { projects } from './panel/projects.mjs'; console.log(JSON.stringify(projects(${body ? JSON.stringify(body) : ''})))`], { env }));
  await rpc('initialize', { clientInfo: { name: 'Amp' } });
  const executor = 'Amp · Claude Opus 5.5';
  const { id: project } = await call('create_project', { name: 'Garden' });
  const { uuid } = await call('create_record', { project, title: 'Plant tomatoes' });
  const { session } = await call('start_work', { id: uuid, executor });
  const choices = [{ label: 'Plant now', status: 'In progress' }, { label: 'Wait' }];
  assert.match((await call('comment_record', { id: uuid, text: 'When?', executor, question: { choices: [] } })).error, /choices/);
  assert.match((await call('comment_record', { id: uuid, text: 'When?', executor, question: { choices: [{ label: 'Wait' }, { label: ' Wait ' }] } })).error, /label/);
  const old = await call('comment_record', { id: uuid, text: 'Old question?', executor, question: { choices } });
  const asked = await call('comment_record', { id: uuid, text: 'When?', executor, question: { choices } });
  const { question } = await call('read_record', { id: uuid });
  assert.deepEqual([question.id, question.text, question.choices], [asked.id, 'When?', choices]);
  assert.deepEqual((await call('report_work', { session })).answers, []);

  const reply = { action: 'comment', uuid, id: randomUUID(), text: 'Plant now', answerTo: asked.id, choice: 'Plant now' };
  assert.equal(app({ ...reply, choice: 'Never' }).status, 400);
  // A page that still shows the replaced question neither answers it nor moves the record.
  assert.equal(app({ ...reply, id: randomUUID(), answerTo: old.id }).status, 409);
  assert.equal(app().items[0].question.id, asked.id);
  // The answer comes while the agent is away; its next session gets it, whoever worked in between.
  await call('end_work', { session, outcome: 'paused', result: 'Asked: https://example.test/thread' });
  assert.deepEqual(app(reply), { uuid });
  await call('end_work', { session: (await call('start_work', { id: uuid, executor: 'Codex · GPT-5.6' })).session, outcome: 'paused', result: 'Nothing new: https://example.test/thread' });
  const { session: next } = await call('start_work', { id: uuid, executor });
  const [item] = app().items;
  assert.deepEqual([item.question, item.status], [null, 'In progress']);
  const { answers } = await call('report_work', { session: next });
  assert.deepEqual(answers.map(({ question, text, executor }) => [question, text, executor]), [['When?', 'Plant now', undefined]]);
  await call('edit_record', { id: uuid, before: { status: 'In progress' }, changes: { status: 'In review' } });
  app(reply);
  assert.equal(app().items[0].status, 'In review');
  assert.equal(app({ ...reply, id: randomUUID(), text: 'Wait', choice: 'Wait' }).reason, 'answered');
  // An agent may pass on what a person told it, and the one that asked reads who wrote the answer.
  const { id: which } = await call('comment_record', { id: uuid, text: 'Which bed?', executor, question: { choices } });
  await call('comment_record', { id: uuid, text: 'The sunny one', executor: 'Codex · GPT-5.6', answerTo: which });
  const passed = (await call('report_work', { session: next })).answers.at(-1);
  assert.deepEqual([passed.text, passed.executor], ['The sunny one', 'Codex · GPT-5.6']);
});

test('one agent at a time works on a record, and starting sets its status and executor', async t => {
  const home = mkdtempSync(join(tmpdir(), 'oner-start-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const [amp, codex] = [connect(t, home), connect(t, home)];
  await amp.rpc('initialize', { clientInfo: { name: 'Amp' } });
  await codex.rpc('initialize', { clientInfo: { name: 'Codex' } });
  const opus = 'Amp · Claude Opus 5.6', gpt = 'Codex · GPT-6.2 Sol', link = 'https://example.test/thread';
  const { uuid } = await amp.call('create_record', { project: 'personal', title: 'Plant tomatoes' });
  const read = async id => { const { status, executor, working } = await amp.call('read_record', { id }); return [status, executor, working?.executor]; };

  const start = { id: uuid, operation: randomUUID(), executor: opus, link };
  const { session } = await amp.call('start_work', start);
  assert.deepEqual(await read(uuid), ['In progress', opus, opus]);
  assert.match((await codex.call('start_work', { id: uuid, executor: gpt })).error, /Amp · Claude Opus 5\.6 is working/);
  // Another agent does not pass for the thread by naming its link.
  assert.match((await codex.call('start_work', { id: uuid, executor: gpt, link })).error, /is working/);
  assert.deepEqual(await read(uuid), ['In progress', opus, opus]);

  // A retry finds its session and leaves the status that was set since.
  await amp.call('edit_record', { id: uuid, before: { status: 'In progress' }, changes: { status: 'In review' } });
  assert.equal((await amp.call('start_work', start)).session, session);
  assert.deepEqual(await read(uuid), ['In review', opus, opus]);
  // A thread that lost its session id starts again, and its first session ends.
  const { session: again } = await amp.call('start_work', { id: uuid, executor: opus, link });
  assert.match((await amp.call('report_work', { session })).error, /ended/);
  assert.equal((await amp.call('report_work', { session: again })).live, true);

  // A session that went silent frees the record.
  const file = join(home, '.oner', 'workspace', 'projects', 'work', 'work.json');
  const { readFileSync, writeFileSync } = await import('node:fs');
  const stored = JSON.parse(readFileSync(file, 'utf8'));
  for (const s of stored.sessions) s.seenAt = new Date(Date.now() - 61 * 60_000).toISOString();
  writeFileSync(file, JSON.stringify(stored));
  const taken = await codex.call('start_work', { id: uuid, executor: gpt });
  assert.equal(taken.live, true);
  assert.match((await amp.call('report_work', { session: again })).error, /another one took the record/);
  assert.deepEqual(await read(uuid), ['In progress', gpt, gpt]);
  // An archived task returns to the lists, also when its status stays the same.
  await codex.call('end_work', { session: taken.session, result: 'Planted: https://example.test/pull/1' });
  await codex.call('edit_record', { id: uuid, before: { bucket: 'work' }, changes: { bucket: 'archive' } });
  await codex.call('start_work', { id: uuid, executor: gpt });
  assert.equal((await codex.call('read_record', { id: uuid })).bucket, 'work');

  // Of agents that start at the same moment one gets the record. A document has no progress to show.
  const { uuid: doc } = await amp.call('create_record', { project: 'personal', title: 'Soil', kind: 'document' });
  const both = await Promise.all([amp.call('start_work', { id: doc, executor: opus }), codex.call('start_work', { id: doc, executor: gpt })]);
  assert.equal(both.filter(answer => answer.live).length, 1, JSON.stringify(both));
  const winner = both[0].live ? opus : gpt;
  assert.deepEqual(await read(doc), ['To do', winner, winner]);
});

test('ending work saves the result, the status and the end of the session together', async t => {
  const home = mkdtempSync(join(tmpdir(), 'oner-end-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const [amp, codex] = [connect(t, home), connect(t, home)];
  await amp.rpc('initialize', { clientInfo: { name: 'Amp' } });
  await codex.rpc('initialize', { clientInfo: { name: 'Codex' } });
  const executor = 'Amp · Claude Opus 5.6', result = 'Tomatoes grow: https://example.test/pull/1';
  const question = { text: 'Which bed?', choices: [{ label: 'North', status: 'Paused' }, { label: 'South' }] };
  const begin = async kind => {
    const { uuid } = await amp.call('create_record', { project: 'personal', title: 'Plant tomatoes', kind });
    return { uuid, session: (await amp.call('start_work', { id: uuid, executor })).session };
  };
  const read = id => amp.call('read_record', { id });
  const notes = async id => ((await read(id)).comments ?? []).map(c => [c.body, c.agentActivity ?? false, c.executor]);
  const file = join(home, '.oner', 'workspace', 'projects', 'work', 'work.json');
  const { readFileSync, writeFileSync } = await import('node:fs');
  const silence = id => {
    const stored = JSON.parse(readFileSync(file, 'utf8'));
    stored.sessions.find(s => s.id === id).seenAt = new Date(Date.now() - 61 * 60_000).toISOString();
    writeFileSync(file, JSON.stringify(stored));
  };

  // Without a result with a link, or a question, the work goes on and the agent learns what to give.
  const one = await begin();
  for (const args of [{}, { outcome: 'paused' }, { result: 'All done' }, { outcome: 'done', result, question }, { outcome: 'completed', result }, { question: { text: 'Which bed?', choices: [] } }]) {
    assert.match((await amp.call('end_work', { session: one.session, ...args })).error, /result|question|outcome/i, JSON.stringify(args));
  }
  assert.deepEqual([(await read(one.uuid)).status, await notes(one.uuid)], ['In progress', []]);
  assert.equal((await amp.call('report_work', { session: one.session })).live, true);

  // Two processes at once and a later retry write the result once; an ended session takes nothing new.
  const end = { session: one.session, result };
  const both = await Promise.all([amp.call('end_work', end), codex.call('end_work', end)]);
  for (const ended of [...both, await amp.call('end_work', end)]) assert.deepEqual([ended.live, ended.status], [false, 'Done']);
  const [[body, hidden, by], ...others] = await notes(one.uuid);
  assert.deepEqual([body, hidden, by, others], [result, false, executor, []]);
  assert.match((await amp.call('end_work', { ...end, result: result + '2' })).error, /already ended/);
  assert.equal((await notes(one.uuid)).length, 1);

  // A part of the work with a question: the note is for agents, the question is for a person.
  const part = await begin();
  assert.equal((await amp.call('end_work', { session: part.session, result, question })).status, 'Needs decision');
  assert.deepEqual(await notes(part.uuid), [[result, true, executor], ['Which bed?', false, executor]]);
  assert.deepEqual((await read(part.uuid)).question.choices, question.choices);

  // A status set during the work stays, a document has none to move, and neither has a record another session took.
  const review = await begin();
  await amp.call('edit_record', { id: review.uuid, before: { status: 'In progress' }, changes: { status: 'In review' } });
  assert.equal((await amp.call('end_work', { session: review.session, result })).status, 'In review');
  assert.equal((await amp.call('end_work', { session: (await begin('document')).session, result })).status, 'To do');
  const slow = await begin();
  silence(slow.session);
  const { session: next } = await codex.call('start_work', { id: slow.uuid, executor: 'Codex · GPT-6.2 Sol' });
  assert.equal((await amp.call('end_work', { session: slow.session, result })).status, 'In progress');
  assert.equal((await notes(slow.uuid)).length, 1);
  assert.equal((await codex.call('report_work', { session: next })).live, true);
  const late = await begin();
  silence(late.session);
  const between = await codex.call('start_work', { id: late.uuid, executor: 'Codex · GPT-6.2 Sol' });
  await codex.call('end_work', { session: between.session, question });
  assert.equal((await amp.call('end_work', { session: late.session, result })).status, 'Needs decision');
  assert.equal((await read(late.uuid)).question.text, 'Which bed?');
});

test('Next keeps its order and drops finished work, and notes stay as written', async t => {
  const home = mkdtempSync(join(tmpdir(), 'oner-desk-'));
  const before = process.env.ONER_WORKSPACE;
  process.env.ONER_WORKSPACE = home;
  t.after(() => {
    if (before === undefined) delete process.env.ONER_WORKSPACE;
    else process.env.ONER_WORKSPACE = before;
    rmSync(home, { recursive: true, force: true });
  });
  const { projects } = await import('../panel/projects.mjs');
  const [a, b, c] = ['A', 'B', 'C'].map(title => {
    const uuid = randomUUID();
    projects({ action: 'create', uuid, project: 'personal', title, kind: 'task' });
    projects({ action: 'next', uuid });
    return uuid;
  });
  const next = () => projects().next.map(({ uuid }) => uuid);
  assert.deepEqual(next(), [a, b, c]);
  projects({ action: 'next', uuid: c, after: a });
  assert.deepEqual(next(), [a, c, b]);
  projects({ action: 'next', uuid: b, after: null });
  assert.deepEqual(next(), [b, a, c]);
  projects({ action: 'next', uuid: a, after: a });
  assert.deepEqual(next(), [b, a, c]);
  projects({ action: 'next', uuid: b, remove: true });
  projects({ action: 'edit', uuid: a, before: { status: 'To do' }, changes: { status: 'Done' } });
  assert.deepEqual(next(), [c]);
  assert.equal(projects({ action: 'next', uuid: randomUUID() }).status, 404);

  const id = randomUUID();
  projects({ action: 'note', id, add: true, text: 'Позвонить в банк' });
  projects({ action: 'note', id, add: true, text: 'Позвонить в банк' });
  projects({ action: 'note', id, done: true });
  assert.deepEqual(projects().notes.map(({ text, done }) => [text, done]), [['Позвонить в банк', true]]);
  assert.equal(projects({ action: 'note', id: randomUUID(), done: true }).status, 404);
  projects({ action: 'note', id, remove: true });
  assert.deepEqual(projects().notes, []);
});

test('an agent finds the record a request is about, reads lists in pages and a long record in part', async t => {
  const home = mkdtempSync(join(tmpdir(), 'oner-find-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const { rpc, call } = connect(t, home);
  await rpc('initialize', { clientInfo: { name: 'Amp' } });
  const { id: project } = await call('create_project', { name: 'Shop' });
  const add = async (title, description, home = project) => (await call('create_record', { project: home, title, description })).id;
  const cart = await add('Keep the cart after sign-in', 'Корзина пустеет, когда покупатель входит');
  await add("Email receipts in the buyer's language");
  const fixed = await add('Round cart totals to cents');
  await call('edit_record', { id: fixed, before: { status: 'To do', bucket: 'work' }, changes: { status: 'Done', bucket: 'archive' } });
  const elsewhere = await add('Paint the cart', '', 'personal');
  const ids = rows => rows.map(({ id }) => id);

  const found = await call('find_work', { project, about: 'The shopping carts get emptied on sign in' });
  assert.deepEqual([found.project, ids(found.open), ids(found.done)], [{ id: project, name: 'Shop' }, [cart], [fixed]]);
  assert.deepEqual(found.open[0], { id: cart, title: 'Keep the cart after sign-in', kind: 'task', status: 'To do', about: 'Корзина пустеет, когда покупатель входит' });
  assert.deepEqual(ids((await call('find_work', { project, about: 'КОРЗИНУ покупателя' })).open), [cart]);
  assert.deepEqual(await call('find_work', { project, about: 'Dark theme for settings' }), { project: { id: project, name: 'Shop' }, open: [], done: [] });
  assert.ok(ids((await call('find_work', { repository: 'github.com/example/shop', about: 'paint cart' })).open).includes(elsewhere));

  const page = await call('search_records', { project, all: 'true', limit: 2 });
  assert.deepEqual([page.records.length, page.next], [2, 2]);
  const last = await call('search_records', { project, all: 'true', limit: 2, offset: page.next });
  assert.deepEqual([last.records.length, last.next], [1, undefined]);
  assert.equal(new Set(ids([...page.records, ...last.records])).size, 3);

  const say = text => call('comment_record', { id: cart, text, executor: 'Amp · Claude Opus 5.6' });
  const bodies = async args => (await call('read_record', { id: cart, ...args })).comments.map(({ body }) => body.slice(0, 5));
  for (const text of ['first', 'long ' + 'a'.repeat(15_000), 'next ' + 'a'.repeat(15_000)]) await say(text);
  assert.deepEqual(await bodies(), ['next ']);
  assert.match((await call('read_record', { id: cart })).earlierComments, /^2 older/);
  assert.deepEqual(await bodies({ all: 'true' }), ['first', 'long ', 'next ']);
  await say('huge ' + 'a'.repeat(30_000));
  assert.deepEqual(await bodies(), ['huge ']);

  // A comment today does not make work closed long ago recent.
  const file = join(home, '.oner', 'workspace', 'projects', 'work', 'local.json');
  const { readFileSync, writeFileSync } = await import('node:fs');
  const stored = JSON.parse(readFileSync(file, 'utf8'));
  stored.archive[stored.items.find(({ id }) => id === fixed).uuid].closedAt = new Date(Date.now() - 45 * 864e5).toISOString();
  writeFileSync(file, JSON.stringify(stored));
  await call('comment_record', { id: fixed, text: 'Still fine', executor: 'Amp · Claude Opus 5.6' });
  assert.deepEqual((await call('find_work', { project, about: 'cart totals' })).done, []);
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

test('an agent opens an image of a local record and attaches its own, which the app lists', async t => {
  const home = mkdtempSync(join(tmpdir(), 'oner-files-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const { rpc, call, env } = connect(t, home);
  const { execFileSync } = await import('node:child_process');
  const { readFileSync, writeFileSync } = await import('node:fs');
  const app = () => JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e',
    "import { projects } from './panel/projects.mjs'; console.log(JSON.stringify(projects()))"], { env })).items[0];
  const gif = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');
  const shot = join(home, 'shot.gif');
  writeFileSync(shot, gif);
  const { uuid } = await call('create_record', { project: 'personal', title: 'Layout' });

  const operation = randomUUID();
  const saved = await call('attach_file', { id: uuid, operation, name: 'Before.gif', path: shot });
  assert.deepEqual(await call('attach_file', { id: uuid, operation, name: 'Before.gif', path: shot }), saved);
  await call('attach_file', { id: uuid, name: 'After.gif', data: gif.toString('base64') });
  const localFile = saved.url.split('/').at(-1);
  assert.deepEqual(app().attachments, [{ title: 'Before.gif', localFile }, { title: 'After.gif', localFile }]);

  for (const file of [saved.url, localFile]) {
    const { result: { content } } = await rpc('tools/call', { name: 'read_file', arguments: { file } });
    assert.deepEqual(content[1], { type: 'image', data: gif.toString('base64'), mimeType: 'image/gif' });
    assert.deepEqual(readFileSync(JSON.parse(content[0].text).path), gif);
  }
  assert.match((await call('read_file', { file: '/files/' + '0'.repeat(64) + '.png' })).error, /Oner Cloud/);
  assert.match((await call('read_file', { file: '/project-media/personal/../local.json' })).error, /No such file/);
  assert.match((await call('attach_file', { id: uuid, name: 'x.png', path: shot })).error, /PNG/);
  assert.match((await call('attach_file', { id: uuid, name: 'x.gif', path: 'shot.gif' })).error, /absolute/);
  assert.match((await call('attach_file', { id: uuid, name: 'x.gif', path: join(home, 'none.gif') })).error, /ENOENT/);
  assert.equal(app().attachments.length, 2);
});
