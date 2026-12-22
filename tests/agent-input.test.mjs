import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

// Both programs are stand-ins: they keep how they were called and answer with what the test left for them.
const home = realpathSync(mkdtempSync(join(tmpdir(), 'oner-agent-test-'))), bin = join(home, 'bin'), left = join(home, 'reply.json');
const stub = `#!${process.execPath}
const { readFileSync, writeFileSync } = require('node:fs');
const args = process.argv.slice(2), stdin = readFileSync(0, 'utf8'), reply = JSON.parse(readFileSync(${JSON.stringify(left)}, 'utf8'));
writeFileSync(${JSON.stringify(join(home, 'call.json'))}, JSON.stringify({ args, stdin, cwd: process.cwd(), pid: process.pid }));
const answer = JSON.stringify(reply.results && { results: reply.results.map(r => ({ title: '', description: '', kind: 'task', project: null, priority: null, next: false, record: null, records: [], why: '', question: '', choices: [], ...r })) });
if (reply.hang) setInterval(() => {}, 1000);
else if (reply.err) { console.error(reply.err); process.exit(1); }
else if (args[0] === 'exec') writeFileSync(args[args.indexOf('--output-last-message') + 1], answer);
else { console.log(reply.out ?? JSON.stringify({ is_error: false, structured_output: JSON.parse(answer) })); process.exit(reply.code ?? 0); }
`;
mkdirSync(bin);
for (const name of ['claude', 'codex']) { writeFileSync(join(bin, name), stub); chmodSync(join(bin, name), 0o755); }
// Playwright finds its browser under the real home, so it loads before HOME changes.
const chromium = process.env.PLAYWRIGHT_CORE && createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE).chromium;
Object.assign(process.env, { HOME: home, ONER_WORKSPACE: join(home, 'workspace'), PATH: bin + ':' + process.env.PATH, SHELL: '/bin/sh' });
after(() => rmSync(home, { recursive: true, force: true }));
const { askAgent, installedAgents } = await import('../panel/agent.mjs');
const say = reply => writeFileSync(left, JSON.stringify(reply));
const call = () => JSON.parse(readFileSync(join(home, 'call.json'), 'utf8'));

const scope = 'a'.repeat(64);
const record = (uuid, project, title, extra) => ({ uuid, id: uuid.toUpperCase(), project, title, kind: 'task', bucket: 'work', status: 'To do', ...extra });
const data = {
  projects: [{ id: 'closed', name: 'Not mine', readOnly: true }, { id: 'team', name: 'Garden', scope, shared: true, description: 'Beds and paths' }, { id: 'personal', name: 'Personal' }],
  workspaces: { [scope]: { name: 'Studio' } },
  items: [record('g-1', 'team', 'Water the roses', { scope }), record('g-2', 'team', 'Finished work', { scope, status: 'Done' }), record('g-3', 'closed', 'Someone else’s'), record('on-1', 'personal', 'Buy soil')],
};
const ask = (agent, text = 'the roses are dry', more = {}, signal) => askAgent({ agent, text, ...more }, data, signal);

test('an agent sees only open records in projects the person can write to, and its places come back real', async () => {
  say({ results: [
    { do: 'file', title: 'Mulch the beds', project: 'p1', priority: 'High', next: true, why: 'Garden work.' },
    { do: 'add', record: 'r1', description: 'They are dry again.' },
    { do: 'file', title: 'Nowhere', project: 'p9' },
    { do: 'find', records: ['r2', 'r7'], why: 'One match.' },
    { do: 'ask', question: 'Which one?', choices: [{ label: 'Roses', project: null, record: 'r1' }, { label: 'Personal', project: 'p2', record: null }, { label: 'Made up', project: 'p8', record: null }] },
  ] });
  for (const agent of ['claude', 'codex']) {
    const { plans } = await ask(agent);
    assert.deepEqual(plans.map(({ do: what, project, record, records, choices }) => ({ do: what, project, record, records, choices })), [
      { do: 'file', project: 'team', record: undefined, records: undefined, choices: undefined },
      { do: 'add', project: undefined, record: { uuid: 'g-1', scope }, records: undefined, choices: undefined },
      { do: 'ask', project: undefined, record: undefined, records: undefined, choices: [] },
      { do: 'find', project: undefined, record: undefined, records: [{ uuid: 'on-1' }], choices: undefined },
      { do: 'ask', project: undefined, record: undefined, records: undefined, choices: [{ label: 'Roses', record: { uuid: 'g-1', scope } }, { label: 'Personal', project: 'personal' }, { label: 'Made up' }] },
    ], agent);
    const { stdin, args, cwd } = call();
    assert.match(stdin, /p1 Garden: Beds and paths\n {2}r1 G-1 Water the roses \[To do\]\np2 Personal/);
    assert.doesNotMatch(stdin, /Finished work|Someone else|Not mine/);
    // The agent gets no tools and an empty folder of its own, which is gone afterwards.
    assert.ok(agent === 'claude' ? args[args.indexOf('--tools') + 1] === '' && args.includes('--safe-mode') :
      args[args.indexOf('--sandbox') + 1] === 'read-only' && args.includes('features.shell_tool=false'));
    assert.ok(!readdirSync(tmpdir()).includes(cwd.split('/').at(-1)));
  }
  assert.deepEqual(installedAgents(), ['claude', 'codex']);
});

test('an agent that cannot answer says why, and leaving the page stops it', async () => {
  const reason = async reply => { say(reply); return (await ask('claude')).reason; };
  assert.equal(await reason({ out: JSON.stringify({ is_error: true, result: 'Not logged in · Please run /login' }), code: 1 }), 'signin');
  assert.equal(await reason({ err: "error: unknown option '--safe-mode'" }), 'old');
  assert.equal(await reason({ out: 'Sure! Here is what I think.' }), 'unclear');
  assert.equal(await reason({ err: 'Usage limit reached' }), 'failed');
  assert.equal((await ask('grok')).status, 400);
  assert.equal((await ask('claude', 'x'.repeat(8001))).status, 400);
  say({ hang: true });
  const stop = new AbortController(), waiting = ask('claude', 'wait', {}, stop.signal);
  rmSync(join(home, 'call.json'), { force: true });
  let running;
  for (let i = 0; i < 100 && !running; i++) { await new Promise(r => setTimeout(r, 30)); try { running = call().pid; } catch {} }
  stop.abort();
  assert.equal((await waiting).status, 502);
  await new Promise(r => setTimeout(r, 200));
  assert.throws(() => process.kill(running, 0));
});

test('questions, Next, notes and the agent work on one page and stay after a reload', {
  skip: !process.env.PLAYWRIGHT_CORE && 'Set PLAYWRIGHT_CORE to run Chromium',
}, async t => {
  const { projects } = await import('../panel/projects.mjs');
  const { serve } = await import('../panel/server.mjs');
  const { port, server } = await serve(5300 + process.pid % 400);
  t.after(() => server.close());
  const write = body => { const result = projects(body); assert.equal(result.error, undefined); return result; };
  const { id: garden } = write({ action: 'project', operation: crypto.randomUUID(), name: 'Garden', description: '' });
  const add = title => { const uuid = crypto.randomUUID(); write({ action: 'create', uuid, project: garden, kind: 'task', title, description: '' }); return uuid; };
  const [roses, paths, fence] = ['Water the roses', 'Clear the paths', 'Paint the fence'].map(add);
  const question = crypto.randomUUID();
  write({ action: 'comment', operation: crypto.randomUUID(), uuid: roses, id: question, text: 'Morning or evening?', client: 'Amp', executor: 'Amp · Claude Opus 5.5', question: { choices: [{ label: 'Morning', status: 'In progress' }, { label: 'Drop it', status: 'Canceled' }] } });
  const item = uuid => projects().items.find(i => i.uuid === uuid);
  const until = async (check, what = check) => { for (let i = 0; i < 150; i++) { if (await check()) return; await new Promise(r => setTimeout(r, 30)); } assert.fail('Timed out: ' + what); };

  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
  page.setDefaultTimeout(5000);
  await page.goto(`http://127.0.0.1:${port}/`);
  const section = name => page.locator('.o-section').filter({ has: page.getByRole('heading', { name }) });
  const titles = name => section(name).locator('.o-row > a > span').allInnerTexts();

  // A ready answer is stored as a comment on the question, and its status moves the task on.
  await section('Waiting on you').getByRole('button', { name: 'Morning' }).click();
  await section('In progress').getByText('Water the roses').waitFor();
  await until(() => item(roses).status === 'In progress' && !item(roses).question);
  assert.deepEqual((({ body, answerTo }) => ({ body, answerTo }))(item(roses).comments.at(-1)), { body: 'Morning', answerTo: question });

  // Next takes tasks from the backlog, gives one back on Undo and keeps the order it was given.
  await page.getByRole('link', { name: 'Backlog' }).click();
  for (const title of ['Clear the paths', 'Paint the fence']) {
    await page.locator('.o-row', { hasText: title }).hover();
    await page.getByRole('button', { name: 'Do next: ' + title }).click();
    await page.locator('.o-toast', { hasText: 'Added to Next' }).waitFor();
    await page.locator('.o-page .o-row', { hasText: title }).waitFor({ state: 'detached' });
  }
  await page.getByRole('button', { name: 'Undo' }).click();
  await page.locator('.o-page .o-row', { hasText: 'Paint the fence' }).waitFor();
  await until(() => projects().next.length === 1);
  await page.locator('.o-row', { hasText: 'Paint the fence' }).hover();
  await page.getByRole('button', { name: 'Do next: Paint the fence' }).click();
  await page.getByRole('link', { name: 'Today' }).click();
  await section('Next').getByText('Paint the fence').waitFor();
  await section('Next').locator('.o-row').last().hover();
  await page.getByRole('button', { name: 'More for Paint the fence' }).click();
  await page.getByRole('menuitem', { name: 'Move up' }).click();
  await until(() => projects().next[0].uuid === fence);
  await page.reload();
  await section('Next').waitFor();
  assert.deepEqual(await titles('Next'), ['Paint the fence', 'Clear the paths']);

  // Each pasted line is a note; a note that names a project becomes a task there; only the cross closes the card.
  await page.getByRole('button', { name: 'Notes', exact: true }).click();
  const notes = page.getByRole('complementary', { name: 'Notes' });
  await notes.getByRole('textbox', { name: 'New note' }).fill('Call the shop\nGarden: Order seeds');
  await page.keyboard.press('Enter');
  await until(() => projects().notes.length === 2);
  assert.deepEqual(projects().notes.map(n => n.text), ['Call the shop', 'Garden: Order seeds']);
  await notes.getByRole('listitem').filter({ hasText: 'Order seeds' }).hover();
  await notes.getByRole('button', { name: 'Make a task: Garden: Order seeds' }).click();
  await until(() => projects().notes.length === 1 && projects().items.some(i => i.title === 'Order seeds' && i.project === garden));
  await notes.getByRole('checkbox', { name: 'Done: Call the shop' }).click();
  await until(() => projects().notes[0].done);
  await page.keyboard.press('Escape');
  await page.reload();
  await notes.getByRole('button', { name: '1 done' }).waitFor();
  await notes.getByRole('button', { name: 'Close notes' }).click();
  await page.reload();
  await section('Next').waitFor();
  assert.equal(await notes.count(), 0);

  // The edge drags into a rail of logos and stays there.
  const edge = await page.getByRole('separator', { name: 'Sidebar width' }).boundingBox();
  await page.mouse.move(edge.x + edge.width / 2, 400);
  await page.mouse.down();
  await page.mouse.move(40, 400, { steps: 8 });
  await page.mouse.up();
  const side = page.getByRole('complementary', { name: 'Projects' });
  await until(async () => (await side.boundingBox()).width === 64);
  await page.reload();
  await until(async () => (await side.boundingBox()).width === 64);

  // The agent files by itself, and Undo takes the record out of every list.
  await until(async () => { await page.reload(); await page.locator('.o-face-btn').click(); return page.getByRole('button', { name: 'Claude' }).isEnabled(); }, 'Claude can be chosen');
  await page.getByRole('button', { name: 'Claude' }).click();
  const input = page.getByRole('textbox', { name: 'Tell Claude what needs doing' });
  const send = async (text, reply) => { say(reply); await input.fill(text); await input.press('Enter'); };
  const short = name => call().stdin.match(new RegExp('^(p\\d+) ' + name, 'm'))[1];
  say({ results: [{ do: 'find', why: 'Nothing.' }] });
  await send('anything?', { results: [{ do: 'find', why: 'Nothing like that yet.' }] });
  await page.locator('.o-job', { hasText: 'Nothing like that yet.' }).getByRole('button', { name: 'Close' }).click();
  await send('the hedge is wild', { results: [{ do: 'file', title: 'Trim the hedge', description: 'It is wild.', project: short('Garden'), priority: 'High', next: true, why: 'Garden work.' }] });
  const card = page.locator('.o-job', { hasText: 'Trim the hedge' });
  await card.getByRole('button', { name: 'Undo' }).waitFor();
  const hedge = projects().items.find(i => i.title === 'Trim the hedge');
  assert.deepEqual([hedge.project, hedge.description, hedge.priority.name, projects().next.at(-1).uuid], [garden, 'It is wild.', 'High', hedge.uuid]);
  await card.getByRole('button', { name: 'Undo' }).click();
  await until(() => item(hedge.uuid).status === 'Canceled' && item(hedge.uuid).bucket === 'archive');
  // It asks when stuck, and the picked project settles it without another run.
  await send('new gloves', { results: [{ do: 'ask', title: 'Buy new gloves', question: 'For which project?', choices: [{ label: 'The garden', project: short('Garden'), record: null }] }] });
  await page.getByRole('button', { name: 'The garden' }).waitFor();
  say({ err: 'must not run again' });
  await page.getByRole('button', { name: 'The garden' }).click();
  await until(() => projects().items.some(i => i.title === 'Buy new gloves' && i.project === garden));
  // A refusal keeps the person's words and files them as they are.
  await page.locator('.o-job').getByRole('button', { name: 'Close' }).click();
  await send('Garden: sweep the shed', { err: 'Usage limit reached' });
  await page.getByText('Claude stopped: Usage limit reached').waitFor();
  await page.getByRole('button', { name: 'Add as is' }).click();
  await until(() => projects().items.some(i => i.title === 'sweep the shed' && i.project === garden));
  assert.equal(item(paths).status, 'To do');
});
