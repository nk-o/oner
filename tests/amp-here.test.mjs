// Agents in Amp through the Amp program on this computer. The program is a stand-in: it keeps how it was called and
// answers with what the test left for that command.
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, beforeEach, test } from 'node:test';

const home = realpathSync(mkdtempSync(join(tmpdir(), 'oner-amp-test-'))), bin = join(home, 'bin'), log = join(home, 'calls'), left = join(home, 'replies.json');
mkdirSync(bin);
writeFileSync(join(bin, 'amp'), `#!${process.execPath}
const { appendFileSync, readFileSync } = require('node:fs');
const args = process.argv.slice(2), stdin = readFileSync(0, 'utf8');
appendFileSync(${JSON.stringify(log)}, JSON.stringify({ args, stdin }) + '\\n');
const { out = '', err = '', code = 0 } = JSON.parse(readFileSync(${JSON.stringify(left)}, 'utf8'))[args[0] === 'threads' ? args[1] : args[0]] ?? {};
process.stderr.write(err);
process.stdout.write(out);
process.exitCode = code;
`);
chmodSync(join(bin, 'amp'), 0o755);
Object.assign(process.env, { HOME: home, PATH: bin + ':' + process.env.PATH, SHELL: '/bin/sh' });
after(() => rmSync(home, { recursive: true, force: true }));
const { ampRun, ampSignedIn, startsUnderWay } = await import('../panel/amp.mjs');
await (await import('../panel/agent.mjs')).searched;

const id = n => `T-00000000-0000-4000-8000-${String(n).padStart(12, '0')}`, url = n => 'https://ampcode.com/threads/' + id(n);
const reply = replies => writeFileSync(left, JSON.stringify(replies));
const calls = () => existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').map(line => JSON.parse(line)) : [];
let asked;
const cloud = (answers = {}) => async (action, body) => { asked.push({ action, ...body }); return answers[action]?.() ?? {}; };
const run = (body, answers, own = { threads: { 'u-1': url(1) }, working: ['u-1'] }) => ampRun({ record: 'u-1', ...body }, cloud(answers), own);
beforeEach(() => { asked = []; rmSync(log, { force: true }); });

test('an agent starts on a task it took first, and its thread is named after', async () => {
  reply({ '-ox': { out: url(2) + '\n', err: 'Warning: something\n' } });
  const start = { action: 'start', record: 'u-4', operation: 'op-1', prompt: '--help me with the header', project: 'acme/website' };
  assert.deepEqual(await run(start, { claim: () => ({ hidden: false }) }), { url: url(2) });
  assert.deepEqual(asked.map(({ action }) => action), ['claim', 'attach']);
  assert.equal(asked[1].url, url(2));
  assert.deepEqual(calls(), [{ args: ['-ox', '--project', 'acme/website'], stdin: '--help me with the header' }]);
  await run({ ...start, agent: 'claude', project: undefined }, { claim: () => ({ hidden: true }) });
  assert.deepEqual(calls()[1].args, ['-ox', '--mode', 'claude-code', '--visibility', 'private']);
});

test('a thread is known at once, before the next snapshot, and the app waits for its name', async () => {
  reply({ '-ox': { out: url(5) }, export: { out: JSON.stringify({ messages: [], agentMode: 'claude-code' }) } });
  const started = run({ action: 'start', record: 'u-5', operation: 'op-5', prompt: 'Go' });
  let waited = false;
  const wait = startsUnderWay().then(problem => { assert.equal(problem, ''); waited = asked.some(({ action }) => action === 'attach'); });
  await started;
  await wait;
  assert.deepEqual([waited, startsUnderWay()], [true, undefined]);
  // A snapshot asked for before the start may arrive after it and name the thread the task had.
  const talk = await run({ action: 'talk', record: 'u-5' }, {}, { threads: { 'u-5': url(1) }, working: [] });
  assert.deepEqual([talk.url, talk.executor], [url(5), 'Claude Code']);
});

test('a start that did not happen gives the task back, and one that did is never lost silently', async () => {
  const start = { action: 'start', record: 'u-4', operation: 'op-1', prompt: 'Go' };
  assert.equal((await run(start, { claim: () => ({ status: 409, error: 'An agent is already on this task' }) })).status, 409);
  assert.deepEqual(calls(), []);
  reply({ '-ox': { code: 1, err: 'Error: No accessible Amp project matches "acme/website"\n' } });
  assert.equal((await run(start)).error, 'Amp refused: No accessible Amp project matches "acme/website"');
  assert.deepEqual(asked.slice(1).map(({ action }) => action), ['claim', 'release']);
  reply({ '-ox': { code: 1, err: "Not logged in. Run 'amp login' to authenticate\n" } });
  assert.match((await run(start)).error, /amp login in a terminal/);
  asked = [];
  reply({ '-ox': { out: url(3) } });
  const offline = { attach: () => ({ status: 502, error: 'Offline' }) };
  assert.equal((await run(start, offline)).reason, 'unclear');
  assert.deepEqual(asked.map(({ action }) => action), ['claim', 'attach', 'attach']);
  // Another agent got the task meanwhile.
  const both = [run(start, offline), run(start, { attach: () => ({ status: 409, reason: 'unclear', error: 'Another one has this task' }) })];
  assert.match(await startsUnderWay(), /could not note its thread.*\n\nAnother one has this task$/);
  assert.match((await both[1]).error, /Another one/);
  // Amp may have started it before it broke off, so the person looks first.
  for (const end of [{ code: 1, err: 'Error: fetch failed' }, { out: 'Started' }]) {
    reply({ '-ox': end });
    const { reason, error } = await run(start);
    assert.deepEqual([reason, /Look at your threads/.test(error)], ['unclear', true]);
  }
});

test('the conversation says who wrote what, without tools and what Amp hides', async () => {
  const message = (n, role, content, meta) => ({ protocolMessageID: 'M-' + n, role, content, meta, createdAt: '2026-12-31T08:00:00.000Z' });
  const text = (value, more) => ({ type: 'text', text: value, ...more }), tool = { type: 'tool_use' };
  const messages = [message(1, 'user', [text('Fix it'), text('Secret context', { hidden: true })], { fromUserID: 'me' }), message(2, 'assistant', [{ type: 'thinking' }, text('Looking.'), tool, tool]),
    message(3, 'user', [{ type: 'tool_result' }]), message(4, 'user', [text('CI passed')], { fromAutomation: true }), message(5, 'user', [text('Hello')], { fromUserID: 'ben' }), message(6, 'user', [text('Go on')], {}), message(7, 'assistant', [tool])];
  const thread = state => ({ export: { out: JSON.stringify({ creatorUserID: 'me', archived: false, messages, meta: { lastKnownAgentState: state && { state } } }) } });
  reply(thread('working'));
  const talk = await run({ action: 'talk' });
  assert.deepEqual(talk.entries.map(({ id, by, text, steps }) => [id, by, text, steps]),
    [['M-1', 'me', 'Fix it', 0], ['M-2', 'agent', 'Looking.', 2], ['M-4', 'other', 'CI passed', 0], ['M-5', 'other', 'Hello', 0], ['M-6', 'me', 'Go on', 0], ['M-7', 'agent', '', 1]]);
  assert.deepEqual([talk.url, talk.state, asked], [url(1), 'working', []]);
  reply(thread());
  assert.equal((await run({ action: 'talk' })).state, 'starting');
  // A failed agent frees its task, whether or not somebody reads it.
  reply(thread('error'));
  const over = { over: () => ({ asOf: 'then' }) };
  assert.equal((await run({ action: 'talk' }, over)).state, 'error');
  await run({ action: 'check', record: undefined }, over, { threads: { 'u-1': url(1), 'u-2': url(2) }, working: ['u-2', 'u-3'] });
  assert.deepEqual(asked.map(({ record, url, asOf }) => [record, url, asOf]), [['u-1', url(1), undefined], ['u-1', url(1), 'then'], ['u-2', url(2), undefined], ['u-2', url(2), 'then']]);
  // Nothing is left to end.
  asked = [];
  await run({ action: 'talk' });
  assert.equal(asked.length, 1);
  // One that went on while Oner looked keeps its task.
  asked = [];
  assert.equal((await run({ action: 'talk', record: 'u-7' }, { over: () => { reply(thread('working')); return { asOf: 'then' }; } }, { threads: { 'u-7': url(7) }, working: [] })).state, 'working');
  assert.equal(asked.length, 1);
  reply({ export: { out: 'Welcome to Amp' } });
  assert.match((await run({ action: 'talk' })).error, /Update Amp/);
});

test('words reach only the thread on the page, once, and an answer the one that asked', async () => {
  reply({ continue: { out: url(1) } });
  const say = { action: 'say', url: url(1), operation: 'say-1', text: '-x go on' };
  assert.deepEqual([...await Promise.all([run(say), run(say)]), await run(say)], [{}, {}, {}]);
  assert.deepEqual(calls(), [{ args: ['threads', 'continue', id(1), '-ox'], stdin: '-x go on' }]);
  assert.equal((await run({ ...say, operation: 'say-2', url: url(9) })).status, 409);
  assert.equal((await run({ action: 'stop', url: url(1) })).status, 409);
  assert.equal((await run({ action: 'talk', record: 'u-9' })).status, 404);
  assert.deepEqual(await run({ action: 'answer', answer: 'a-1' }, { answer: () => ({ told: false, tell: { url: url(4), text: 'Blue' } }) }), { told: true });
  assert.deepEqual(calls()[1], { args: ['threads', 'continue', id(4), '-ox'], stdin: 'Blue' });
  assert.deepEqual(await run({ action: 'answer', answer: 'a-2' }, { answer: () => ({ told: false }) }), { told: false });
  // Refused words may be sent again.
  reply({ continue: { code: 1, err: 'Failed to wake remote executor' } });
  assert.match((await run({ ...say, operation: 'say-3' })).error, /Failed to wake/);
  reply({ continue: { out: url(1) } });
  assert.deepEqual(await run({ ...say, operation: 'say-3' }), {});
});

test('Amp counts as signed in only with an account', async () => {
  reply({ account: { out: '* someone@example.test (user_1)\n' } });
  assert.equal(ampSignedIn(), false);
  for (let i = 0; i < 100 && !ampSignedIn(); i++) await new Promise(done => setTimeout(done, 20));
  assert.equal(ampSignedIn(), true);
});
