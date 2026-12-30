import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { launch, letIn } from './let-in.mjs';
import { openToday } from './today.mjs';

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
else {
  // Long answers arrive in pieces that can end inside a letter.
  const out = Buffer.from(reply.out ?? JSON.stringify({ is_error: false, structured_output: JSON.parse(answer) })), cut = out.findIndex(byte => byte > 127) + 1;
  process.exitCode = reply.code ?? 0;
  process.stdout.write(out.subarray(0, cut));
  setTimeout(() => process.stdout.write(out.subarray(cut)), 50);
}
`;
mkdirSync(bin);
for (const name of ['claude', 'codex']) { writeFileSync(join(bin, name), stub); chmodSync(join(bin, name), 0o755); }
// Playwright finds its browser under the real home, so it loads before HOME changes.
const chromium = process.env.PLAYWRIGHT_CORE && createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE).chromium;
Object.assign(process.env, { HOME: home, ONER_WORKSPACE: join(home, 'workspace'), PATH: bin + ':' + process.env.PATH, SHELL: '/bin/sh' });
after(() => rmSync(home, { recursive: true, force: true }));
const { link } = await import('../panel/access.mjs');
const { askAgent, installedAgents } = await import('../panel/agent.mjs');
const { reveals } = await import('../ui/project-model.mjs');
const say = reply => writeFileSync(left, JSON.stringify(reply));
const call = () => JSON.parse(readFileSync(join(home, 'call.json'), 'utf8'));

const scope = 'a'.repeat(64);
const record = (uuid, project, title, extra) => ({ uuid, id: uuid.toUpperCase(), project, title, kind: 'task', bucket: 'work', status: 'To do', ...extra });
const data = {
  projects: [{ id: 'closed', name: 'Not mine', readOnly: true }, { id: 'team', name: 'Garden', scope, shared: true, description: 'Beds and paths', group: 'g-1' }, { id: 'personal', name: 'Personal' }],
  groups: [{ id: 'g-1', name: 'Home', description: 'Outside work' }],
  workspaces: { [scope]: { name: 'Studio' } },
  items: [record('g-1', 'team', 'Water the roses', { scope }), record('g-2', 'team', 'Finished work', { scope, status: 'Done' }), record('g-3', 'closed', 'Someone else’s'), record('on-1', 'personal', 'Buy soil')],
};
const ask = (agent, text = 'the roses are dry', more = {}, signal) => askAgent({ agent, text, ...more }, data, signal);

test('an agent sees only open records in projects the person can write to, and its places come back real', async () => {
  say({ results: [
    { do: 'file', title: 'Mulch the beds', project: 'p1', priority: 'High', next: true, why: 'Работа в саду.' },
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
    assert.equal(plans[0].why, 'Работа в саду.');
    const { stdin, args, cwd } = call();
    assert.match(stdin, /p1 Garden: Beds and paths · Outside work\n {2}r1 G-1 Water the roses \[To do\]\np2 Personal/);
    assert.doesNotMatch(stdin, /Finished work|Someone else|Not mine/);
    // The agent gets no tools and an empty folder of its own, which is gone afterwards.
    assert.ok(agent === 'claude' ? args[args.indexOf('--tools') + 1] === '' && args.includes('--safe-mode') :
      args[args.indexOf('--sandbox') + 1] === 'read-only' &&
      ['features.shell_tool=false', 'features.view_image=false', 'web_search="disabled"', 'project_doc_max_bytes=0'].every(set => args.includes(set)));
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

test('words are held back only from readers who cannot see where they come from', () => {
  const other = 'b'.repeat(64);
  const lists = {
    groups: [{ id: 'home', description: 'Until the divorce' }],
    projects: [{ id: 'mine', name: 'Personal', group: 'home' }, { id: 'open', name: 'Garden', scope, members: null }, { id: 'solo', name: 'Diary', scope, members: ['me'] },
      { id: 'pair', name: 'Pair work', scope, members: ['me', 'ann'] }, { id: 'client', name: 'Client', scope: other, members: null }],
    items: [record('a', 'mine', 'Order insulin'), record('b', 'solo', 'Ответить хирургу', { id: 'WREN-42' }), record('c', 'pair', 'Hire Montgomery'), record('d', 'open', 'Repair the greenhouse'), record('f', 'open', 'Ask about Lisbon', { visibleTo: 'me' }), record('g', 'mine', 'Fly to Lisbon'), record('e', 'client', 'Order the greenhouse')],
    workspaces: { [scope]: { memberId: 'me' }, [other]: { memberId: 'me-there' } },
  };
  const held = (text, project, said = 'the glass is broken') => reveals(text, said, lists.projects.find(p => p.id === project), lists);
  assert.equal(held('Replace the greenhouse glass', 'open'), false);
  assert.equal(held('Order glass and insulin', 'open'), true);
  assert.equal(held('Written to хирурга', 'open'), true);
  assert.equal(held('Ask Montgomery', 'open'), true);
  assert.equal(held('See wren', 'open'), true);
  // A record only this person sees is no more known to the project's readers than one elsewhere.
  assert.equal(held('Glass from Lisbon', 'open'), true);
  assert.equal(held('Glass after the divorce', 'open'), true);
  // The person typed it, or everyone who reads the project knows it already.
  assert.equal(held('Order insulin', 'open', 'we must order insulin'), false);
  assert.equal(held('Ask Montgomery', 'pair'), false);
  assert.equal(held('Order insulin', 'pair'), true);
  assert.equal(held('Order the greenhouse', 'client'), false);
  assert.equal(held('Repair the glass', 'client'), true);
  // Nobody else reads these.
  for (const project of ['mine', 'solo']) assert.equal(held('Order insulin, ask Montgomery', project), false);
  const alone = { ...lists, workspaces: { [scope]: { memberId: 'me', members: [{ id: 'me' }] } } }, both = { ...lists, workspaces: { [scope]: { memberId: 'me', members: [{ id: 'me' }, { id: 'ann' }] } } };
  assert.equal(reveals('Order insulin', '', lists.projects[1], alone), false);
  assert.equal(reveals('Ask Montgomery', 'Ask', lists.projects[1], both), false);
  assert.equal(reveals('Order insulin', 'Order', lists.projects[1], both), true);
  // Words that were translated or spelled another way still show by their length.
  assert.equal(held('x'.repeat(19 + 100), 'open'), false);
  assert.equal(held('x'.repeat(19 + 101), 'open'), true);
});

test('the agent files what the person typed, and its records and requests stay after a reload', {
  skip: !process.env.PLAYWRIGHT_CORE && 'Set PLAYWRIGHT_CORE to run Chromium',
}, async t => {
  const { page, open, projects, write, add, garden, item, until, nextWrite, held, slow } = await openToday(t, chromium, 5300 + process.pid % 400);
  const paths = add('Clear the paths');
  write({ action: 'next', uuid: paths });
  await open();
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

  // A request that did not go through is still there after a reload.
  await send('mend the gate', { err: 'Usage limit reached' });
  await page.locator('.o-job', { hasText: 'mend the gate' }).getByRole('button', { name: 'Try again' }).waitFor();
  await page.reload();
  await page.locator('.o-job', { hasText: 'mend the gate' }).getByRole('button', { name: 'Discard the request' }).click();

  // One that was being saved goes on with the same plan, so the task is not added twice.
  await slow(route => route.abort());
  await nextWrite(async route => { await route.fetch(); return route.fallback(); });
  await send('the latch is loose', { results: [{ do: 'file', title: 'Repair the latch', project: short('Garden') }] });
  await until(() => held.release && projects().items.some(i => i.title === 'Repair the latch'), 'the task is saved, but the page does not know');
  await page.reload();
  const latch = page.locator('.o-job', { hasText: 'the latch is loose' });
  await latch.getByRole('button', { name: 'Try again' }).waitFor();
  assert.equal(await latch.getByRole('button', { name: 'Add as is' }).count(), 0);
  await latch.getByRole('button', { name: 'Try again' }).click();
  await page.locator('.o-job', { hasText: 'Repair the latch' }).getByRole('button', { name: 'Close' }).click();
  assert.equal(projects().items.filter(i => i.title === 'Repair the latch').length, 1);

  // Cancel also stops what the agent planned but the page has not saved yet.
  await slow(route => route.continue());
  await send('two things', { results: ['First of two', 'Second of two'].map(title => ({ do: 'file', title, project: short('Garden') })) });
  await until(() => held.release, 'the first record is on its way');
  await page.getByRole('button', { name: 'Cancel the request' }).click();
  held.release();
  await until(() => projects().items.some(i => i.title === 'First of two'));
  await page.waitForTimeout(300);
  assert.ok(!projects().items.some(i => i.title === 'Second of two'));

  // A plan made under one account is not saved as another that signed in meanwhile.
  const crew = `team:${scope}:p-crew`, sent = [];
  let version = 'ann', away = false;
  await page.route('**/api/projects*', async route => {
    if (route.request().method() === 'POST') { sent.push(route.request().postDataJSON()); return route.abort(); }
    if (route.request().url().includes('images')) return route.fallback();
    const reply = await (await route.fetch()).json();
    if (away) return route.fulfill({ json: { ...reply, cloud: 'signed_in', cloudUnavailable: version } });
    return route.fulfill({ json: { ...reply, cloud: 'signed_in', projects: [...reply.projects, { id: crew, name: 'Crew', scope, shared: true }], workspaces: { [scope]: { name: 'Studio', version, people: [], writer: version, avatars: {} } } } });
  });
  await page.reload();
  await page.route('**/api/agent', async route => {
    version = 'bob';
    await page.evaluate(() => dispatchEvent(new Event('focus')));
    await page.waitForResponse(response => response.url().includes('/api/projects') && response.request().method() === 'GET');
    await page.waitForTimeout(200);
    return route.fulfill({ json: { plans: [{ do: 'file', project: crew, title: 'From Ann', description: '', kind: 'task', priority: null, next: false, why: '' }] } });
  });
  await input.fill('for the crew');
  await input.press('Enter');
  await page.locator('.o-job', { hasText: 'The account changed' }).waitFor();
  assert.deepEqual(sent, []);
  for (const name of ['Add as is', 'Try again']) {
    await page.getByRole('button', { name }).click();
    await page.waitForTimeout(600);
    await page.locator('.o-job', { hasText: 'The account changed' }).waitFor();
    assert.deepEqual(sent, [], name);
  }
  // Also when Oner Cloud could not be reached as the request was made.
  await page.getByRole('button', { name: 'Discard the request' }).click();
  [version, away] = ['ann', true];
  await page.reload();
  await page.route('**/api/agent', route => away ? route.fulfill({ status: 502, json: { error: 'Usage limit reached' } }) :
    route.fulfill({ json: { plans: [{ do: 'file', project: crew, title: 'From Ann', description: '', kind: 'task', priority: null, next: false, why: '' }] } }));
  await input.fill('for them');
  await input.press('Enter');
  await page.getByText('Usage limit reached').waitFor();
  [version, away] = ['bob', false];
  await Promise.all([page.waitForResponse(response => response.url().endsWith('/api/projects') && response.request().method() === 'GET'), page.evaluate(() => dispatchEvent(new Event('focus')))]);
  await page.waitForTimeout(200);
  await page.getByRole('button', { name: 'Try again' }).click();
  await page.locator('.o-job', { hasText: 'The account changed' }).waitFor();
  assert.deepEqual(sent, []);
});

test('a team task cannot make the agent hand personal records to the team unseen', {
  skip: !process.env.PLAYWRIGHT_CORE && 'Set PLAYWRIGHT_CORE to run Chromium',
}, async t => {
  const { projects } = await import('../panel/projects.mjs');
  const { serve } = await import('../panel/server.mjs');
  const { port, server } = await serve(6100 + process.pid % 400);
  t.after(() => server.close());
  assert.equal(projects({ action: 'create', uuid: crypto.randomUUID(), project: 'personal', kind: 'task', title: 'Order insulin', description: '' }).error, undefined);
  const browser = await launch(chromium, await letIn(link({ port, pid: process.pid })));
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
  page.setDefaultTimeout(5000);
  const crew = `team:${scope}:p-crew`, sent = [];
  const later = [];
  let plans, refuse = false, readers = null;
  await page.route('**/api/projects*', async route => {
    if (route.request().method() === 'POST') {
      sent.push(route.request().postDataJSON());
      return refuse ? route.abort() : route.fulfill({ json: { state: 'saved' } });
    }
    if (route.request().url().includes('images')) return route.fallback();
    const reply = await (await route.fetch()).json();
    if (!reply.projects) return route.fulfill({ status: 404, json: reply });
    return route.fulfill({ json: { ...reply, agents: ['claude'], cloud: 'signed_in', projects: [...reply.projects, { id: crew, name: 'Crew', scope, shared: true, members: readers }],
      items: [...reply.items, ...later, record('c-1', crew, 'Mend the gate', { scope, shared: true, comments: [], description: '' })],
      workspaces: { [scope]: { name: 'Studio', version: 'ann', people: [], writer: 'Ann', avatars: {}, memberId: 'me', members: [{ id: 'me', name: 'Me' }, { id: 'ann', name: 'Ann' }] } } } });
  });
  await page.route('**/api/agent', route => route.fulfill({ json: { plans } }));
  await page.goto(`http://127.0.0.1:${port}/`);
  await page.locator('.o-face-btn').click();
  await page.getByRole('button', { name: 'Claude' }).click();
  const input = page.getByRole('textbox', { name: 'Tell Claude what needs doing' });
  const send = async (text, plan) => { sent.length = 0; plans = [{ title: '', description: '', kind: 'task', priority: null, next: false, why: 'Crew work.', ...plan }]; await input.fill(text); await input.press('Enter'); };
  const close = () => page.locator('.o-job').getByRole('button', { name: /Close|Cancel the request/ }).first().click();
  const save = page.locator('.o-job').getByRole('button', { name: 'Save', exact: true });

  // What the person typed goes to the team as before.
  await send('the hinge squeaks', { do: 'file', project: crew, title: 'Oil the hinge' });
  await page.locator('.o-job', { hasText: 'Crew work.' }).waitFor();
  assert.equal(sent[0].title, 'Oil the hinge');
  await close();

  // A personal title in the plan stops it, and the card shows everything that would be saved, also after a reload.
  await send('the hinge squeaks', { do: 'file', project: crew, title: 'Oil the hinge', description: 'Also open: Order insulin' });
  await page.locator('.o-job', { hasText: 'Save this to Crew?' }).waitFor();
  assert.match(await page.locator('.o-job').innerText(), /Oil the hinge\s+Also open: Order insulin/);
  assert.deepEqual(sent, []);
  await page.reload();
  refuse = true;
  await save.click();
  await page.getByRole('button', { name: 'Try again' }).waitFor();
  // The person has agreed to these words, so a second try does not ask again.
  refuse = false;
  sent.length = 0;
  await page.getByRole('button', { name: 'Try again' }).click();
  await page.locator('.o-job', { hasText: 'Crew work.' }).waitFor();
  assert.equal(sent[0].description, 'Also open: Order insulin');
  await close();

  // A long text opens at the question, not at its end, and Save keeps the keyboard on the card.
  await send('the hinge squeaks', { do: 'file', project: crew, title: 'Oil the hinge', description: 'Order insulin\n'.repeat(60) });
  const long = page.locator('.o-job', { hasText: 'Save this to Crew?' });
  await long.waitFor();
  await page.waitForFunction(() => { const [box, card] = ['.o-jobs', '.o-job'].map(name => document.querySelector(name).getBoundingClientRect()); return card.top >= box.top && card.top < box.top + 20; });
  await save.click();
  await page.locator('.o-job', { hasText: 'Crew work.' }).waitFor();
  assert.ok(await page.evaluate(() => !!document.activeElement.closest('.o-job')));
  await close();

  // The same for words added to a team task, and Cancel saves nothing.
  await send('the gate again', { do: 'add', record: { uuid: 'c-1', scope }, description: 'Order insulin' });
  await page.locator('.o-job', { hasText: 'Save this to Mend the gate?' }).waitFor();
  await close();
  await page.waitForTimeout(200);
  assert.deepEqual(sent, []);

  // The card shows what Save sends, also when the agent put the words in the title, and Another… sends no other words.
  await send('the gate again', { do: 'add', record: { uuid: 'c-1', scope }, title: 'Order insulin' });
  await page.locator('.o-job', { hasText: 'Order insulin' }).waitFor();
  await save.click();
  await page.locator('.o-job', { hasText: 'Crew work.' }).waitFor();
  assert.equal(sent[0].text, 'Order insulin');
  await close();
  await send('the gate again', { do: 'add', record: { uuid: 'c-1', scope }, title: 'Ask the surgeon', description: 'Order insulin' });
  await page.locator('.o-job', { hasText: 'Order insulin' }).waitFor();
  await page.getByRole('button', { name: 'Another…' }).click();
  await page.locator('.o-job').getByRole('button', { name: 'Project: Choose project' }).click();
  await page.getByRole('menuitemradio', { name: 'Crew', exact: true }).click();
  await page.locator('.o-job', { hasText: 'Crew work.' }).waitFor();
  assert.deepEqual([sent[0].title, sent[0].description], ['the gate again', 'Order insulin']);
  await close();

  // Words kept back as a comment are kept back as a task of their own too.
  await send('the gate again', { do: 'add', record: { uuid: 'c-1', scope }, title: 'Order insulin', description: 'It sticks' });
  await page.getByRole('button', { name: 'Make it separate' }).click();
  await page.locator('.o-job', { hasText: 'Save this to Crew?' }).waitFor();
  assert.deepEqual(sent.map(body => body.action), ['comment']);
  await close();

  // A private record added while the agent was thinking counts as well.
  await page.unroute('**/api/agent');
  await page.route('**/api/agent', async route => {
    later.push(record('p-2', 'personal', 'Call Montgomery', { comments: [], description: '' }));
    await Promise.all([page.waitForResponse(response => response.url().endsWith('/api/projects') && response.request().method() === 'GET'), page.evaluate(() => dispatchEvent(new Event('focus')))]);
    await page.waitForTimeout(200);
    return route.fulfill({ json: { plans } });
  });
  await send('the gate again', { do: 'file', project: crew, title: 'Montgomery' });
  await page.locator('.o-job', { hasText: 'Save this to Crew?' }).waitFor();
  assert.deepEqual(sent, []);
  await close();

  // Words go into a record only this person sees without a question, unless it was shown to everyone meanwhile.
  const fresh = () => Promise.all([page.waitForResponse(response => response.url().endsWith('/api/projects') && response.request().method() === 'GET'), page.evaluate(() => dispatchEvent(new Event('focus')))]).then(() => page.waitForTimeout(200));
  const mine = record('c-2', crew, 'Gate budget', { scope, shared: true, comments: [], description: '', visibleTo: 'me' });
  later.push(mine);
  await fresh();
  await page.unroute('**/api/agent');
  await page.route('**/api/agent', route => route.fulfill({ json: { plans } }));
  await send('the gate again', { do: 'add', record: { uuid: 'c-2', scope }, description: 'Order insulin' });
  await page.locator('.o-job', { hasText: 'Crew work.' }).waitFor();
  assert.equal(sent[0].text, 'Order insulin');
  await close();
  await page.unroute('**/api/agent');
  await page.route('**/api/agent', async route => { mine.visibleTo = null; await fresh(); return route.fulfill({ json: { plans } }); });
  await send('the gate again', { do: 'add', record: { uuid: 'c-2', scope }, description: 'Order insulin' });
  await page.locator('.o-job', { hasText: 'Save this to Gate budget?' }).waitFor();
  assert.deepEqual(sent, []);
  await close();
  // The same for a whole project.
  readers = ['me'];
  await fresh();
  await page.unroute('**/api/agent');
  await page.route('**/api/agent', async route => { readers = null; await fresh(); return route.fulfill({ json: { plans } }); });
  await send('the gate again', { do: 'file', project: crew, title: 'Order insulin' });
  await page.locator('.o-job', { hasText: 'Save this to Crew?' }).waitFor();
  assert.deepEqual(sent, []);
  await close();
  await page.unroute('**/api/agent');
  await page.route('**/api/agent', route => route.fulfill({ json: { plans } }));

  // A question from the agent that the person settles with a team project is checked too.
  await send('the gate again', { do: 'ask', title: 'Order insulin', question: 'Where?', choices: [{ label: 'The crew', project: crew }] });
  await page.getByRole('button', { name: 'The crew Crew' }).click();
  await page.locator('.o-job', { hasText: 'Save this to Crew?' }).waitFor();
  assert.deepEqual(sent, []);
  await close();

  // Another round with the agent does not turn its words into words the person typed.
  await send('the gate again', { do: 'ask', title: 'Order insulin', question: 'When?', choices: [{ label: 'Tomorrow' }] });
  await page.getByRole('button', { name: 'Tomorrow' }).waitFor();
  plans = [{ ...plans[0], do: 'file', project: crew, title: 'Order insulin tomorrow', choices: undefined }];
  await page.getByRole('button', { name: 'Tomorrow' }).click();
  await page.locator('.o-job', { hasText: 'Save this to Crew?' }).waitFor();
  assert.deepEqual(sent, []);
});

test('text begun in a project before the update can be recovered there', {
  skip: !process.env.PLAYWRIGHT_CORE && 'Set PLAYWRIGHT_CORE to run Chromium',
}, async t => {
  const { serve } = await import('../panel/server.mjs');
  const { port, server } = await serve(5700 + process.pid % 300);
  t.after(() => server.close());
  const browser = await launch(chromium, await letIn(link({ port, pid: process.pid })));
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  await page.goto(`http://127.0.0.1:${port}/projects?project=personal`);
  const input = page.getByRole('textbox', { name: 'New record' });
  await input.waitFor();
  // Oner 0.15 kept one draft per project, under the project's own address.
  await page.evaluate(() => {
    const prefix = Object.keys(sessionStorage).find(key => key.endsWith(':tab')).slice(0, -3);
    localStorage.setItem(prefix + 'draft:' + JSON.stringify([null, null, 'personal', false, 'composer']) + ':' + sessionStorage.getItem(prefix + 'tab'),
      JSON.stringify({ values: { text: 'Half a thought', mode: 'task', projectId: 'personal', uuid: crypto.randomUUID() }, time: Date.now() }));
  });
  await page.reload();
  await page.getByText('Recover a draft').click();
  await page.locator('.recovery button').click();
  assert.equal(await input.inputValue(), 'Half a thought');
  await input.press('Enter');
  await page.locator('.o-toast', { hasText: 'Added to the backlog' }).waitFor();
  assert.equal(await page.getByText('Recover a draft').count(), 0);
});
