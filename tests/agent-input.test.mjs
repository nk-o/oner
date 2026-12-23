import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { launch, letIn } from './let-in.mjs';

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
  projects: [{ id: 'closed', name: 'Not mine', readOnly: true }, { id: 'team', name: 'Garden', scope, shared: true, description: 'Beds and paths' }, { id: 'personal', name: 'Personal' }],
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

test('words are held back only from readers who cannot see where they come from', () => {
  const other = 'b'.repeat(64);
  const lists = {
    projects: [{ id: 'mine', name: 'Personal' }, { id: 'open', name: 'Garden', scope, members: null }, { id: 'solo', name: 'Diary', scope, members: ['me'] },
      { id: 'pair', name: 'Pair work', scope, members: ['me', 'ann'] }, { id: 'client', name: 'Client', scope: other, members: null }],
    items: [record('a', 'mine', 'Order insulin'), record('b', 'solo', 'Ответить хирургу', { id: 'WREN-42' }), record('c', 'pair', 'Hire Montgomery'), record('d', 'open', 'Repair the greenhouse'), record('e', 'client', 'Order the greenhouse')],
    workspaces: { [scope]: { memberId: 'me' }, [other]: { memberId: 'me-there' } },
  };
  const held = (text, project, said = 'the glass is broken') => reveals(text, said, lists.projects.find(p => p.id === project), lists);
  assert.equal(held('Replace the greenhouse glass', 'open'), false);
  assert.equal(held('Order glass and insulin', 'open'), true);
  assert.equal(held('Written to хирурга', 'open'), true);
  assert.equal(held('Ask Montgomery', 'open'), true);
  assert.equal(held('See wren', 'open'), true);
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

  const browser = await launch(chromium, await letIn(link({ port, pid: process.pid })));
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
  page.setDefaultTimeout(5000);
  await page.goto(`http://127.0.0.1:${port}/`);
  const section = name => page.locator('.o-section').filter({ has: page.getByRole('heading', { name }) });
  const titles = name => section(name).locator('.o-row > a > span').allInnerTexts();

  // The person's own words stay in place when they could not be sent.
  const nextWrite = act => page.route('**/api/projects', route => {
    if (!act || route.request().method() !== 'POST') return route.fallback();
    const once = act;
    act = null;
    return once(route);
  });
  const lost = () => nextWrite(route => route.abort());
  await section('Waiting on you').getByRole('button', { name: 'Write…' }).click();
  const own = page.getByRole('textbox', { name: 'Your answer' });
  await own.fill('At noon');
  await lost();
  await own.press('Enter');
  await page.locator('.o-toast[role=alert]').waitFor();
  assert.equal(await own.inputValue(), 'At noon');
  await own.press('Escape');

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
  // A right click sends a task back to the backlog, and Undo returns its status and its place.
  await section('Next').locator('.o-row').first().click({ button: 'right' });
  await page.getByRole('menuitem', { name: /^Status/ }).click();
  await page.getByRole('menuitemradio', { name: 'Backlog' }).click();
  await until(() => projects().next.length === 1 && item(fence).status === 'Backlog');
  await page.getByRole('button', { name: 'Undo' }).click();
  await until(() => projects().next[0].uuid === fence && item(fence).status === 'To do');
  assert.deepEqual(await titles('Next'), ['Paint the fence', 'Clear the paths']);
  // A refused status leaves the task where it was.
  const refuse = route => route.request().postDataJSON()?.action === 'edit' ? route.abort() : route.fallback();
  await page.route('**/api/projects', refuse);
  await section('Next').locator('.o-row').first().click({ button: 'right' });
  await page.getByRole('menuitem', { name: /^Status/ }).click();
  await page.getByRole('menuitemradio', { name: 'Backlog' }).click();
  await page.locator('.o-toast[role=alert]').waitFor();
  assert.deepEqual(projects().next.map(n => n.uuid), [fence, paths]);
  await page.unroute('**/api/projects', refuse);
  // A task that waits keeps its place while Next hides it, and gives it up and takes it back the same way.
  write({ action: 'edit', uuid: fence, before: { status: 'To do' }, changes: { status: 'In review' } });
  await page.reload();
  await section('Waiting on you').locator('.o-row', { hasText: 'Paint the fence' }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: /^Status/ }).click();
  await page.getByRole('menuitemradio', { name: 'Backlog' }).click();
  await until(() => projects().next.length === 1);
  await page.getByRole('button', { name: 'Undo' }).click();
  await until(() => projects().next.length === 2 && item(fence).status === 'In review');
  assert.deepEqual(projects().next.map(n => n.uuid), [fence, paths]);
  write({ action: 'edit', uuid: fence, before: { status: 'In review' }, changes: { status: 'To do' } });

  // Each pasted line is a note; a note that names a project becomes a task there; only the cross closes the card.
  await page.getByRole('button', { name: 'Notes', exact: true }).click();
  const notes = page.getByRole('complementary', { name: 'Notes' });
  await notes.getByRole('textbox', { name: 'New note' }).fill('Call the shop\nGarden: Order seeds');
  await page.keyboard.press('Enter');
  await until(() => projects().notes.length === 2);
  assert.deepEqual(projects().notes.map(n => n.text), ['Call the shop', 'Garden: Order seeds']);
  // Words that could not be saved stay where they were typed.
  const fresh = notes.getByRole('textbox', { name: 'New note' }), first = notes.getByRole('textbox', { name: 'Note', exact: true }).first();
  await lost();
  await fresh.fill('Buy twine');
  await fresh.press('Enter');
  await page.locator('.o-toast[role=alert]').waitFor();
  await until(async () => await fresh.inputValue() === 'Buy twine', 'the new note is still there');
  // So do words that were not sent yet, when the card closes or the page reloads.
  await notes.getByRole('button', { name: 'Close notes' }).click();
  await page.getByRole('button', { name: 'Notes', exact: true }).click();
  assert.equal(await fresh.inputValue(), 'Buy twine');
  await page.reload();
  assert.equal(await fresh.inputValue(), 'Buy twine');
  // Saved, but the page never heard so: sending it again adds no second note.
  await nextWrite(async route => { await route.fetch(); await route.abort(); });
  await fresh.press('Enter');
  await until(async () => projects().notes.length === 3 && await fresh.inputValue() === 'Buy twine', 'the note is offered again');
  await fresh.press('Enter');
  await until(async () => await fresh.inputValue() === '');
  await notes.getByRole('listitem').filter({ hasText: 'Buy twine' }).hover();
  await notes.getByRole('button', { name: 'Delete: Buy twine' }).click();
  await until(() => projects().notes.length === 2);
  await lost();
  await first.fill('Call the shop at noon');
  await first.press('Enter');
  await notes.getByRole('button', { name: 'Save: Call the shop at noon' }).waitFor();
  assert.equal(await first.inputValue(), 'Call the shop at noon');
  await notes.getByRole('button', { name: 'Close notes' }).click();
  await page.getByRole('button', { name: 'Notes', exact: true }).click();
  assert.equal(await first.inputValue(), 'Call the shop at noon');
  await page.reload();
  assert.equal(await first.inputValue(), 'Call the shop at noon');
  await first.press('Enter');
  await until(() => projects().notes[0].text === 'Call the shop at noon');
  // Marking a note done also saves words that were refused before.
  await lost();
  await first.fill('Call the shop at one');
  await first.press('Enter');
  await notes.getByRole('button', { name: 'Save: Call the shop at one' }).waitFor();
  await notes.getByRole('checkbox', { name: 'Done: Call the shop at noon' }).click();
  await until(() => projects().notes[0].done);
  assert.equal(projects().notes[0].text, 'Call the shop at one');
  await notes.getByRole('button', { name: '1 done' }).click();
  await notes.getByRole('checkbox', { name: 'Done: Call the shop at one' }).click();
  await until(() => !projects().notes[0].done);
  await first.fill('Call the shop at noon');
  await first.press('Enter');
  await until(() => projects().notes[0].text === 'Call the shop at noon');
  await notes.getByRole('listitem').filter({ hasText: 'Order seeds' }).hover();
  await notes.getByRole('button', { name: 'Make a task: Garden: Order seeds' }).click();
  await until(() => projects().notes.length === 1 && projects().items.some(i => i.title === 'Order seeds' && i.project === garden));
  // Undo puts a deleted note back where it was.
  await fresh.fill('Newest');
  await fresh.press('Enter');
  await until(() => projects().notes.length === 2);
  const kept = projects().notes;
  await notes.getByRole('listitem').last().hover();
  await notes.getByRole('button', { name: 'Delete: Call the shop at noon' }).click();
  await until(() => projects().notes.length === 1);
  await page.getByRole('button', { name: 'Undo' }).click();
  await until(() => projects().notes.length === 2);
  assert.deepEqual(projects().notes, kept);
  // An Undo that is quicker than the deletion it undoes still brings the note back.
  let release;
  const slow = act => { release = undefined; return nextWrite(async route => { await new Promise(r => { release = r; }); return act(route); }); };
  await slow(route => route.continue());
  await notes.getByRole('listitem').last().hover();
  await notes.getByRole('button', { name: 'Delete: Call the shop at noon' }).click();
  await until(() => release, 'the deletion is on its way');
  await page.getByRole('button', { name: 'Undo' }).click();
  await page.waitForTimeout(200);
  release();
  await page.waitForTimeout(400);
  assert.deepEqual(projects().notes, kept);
  // When the Undo itself is refused, the words go back to the field and are saved from there.
  await notes.getByRole('listitem').first().hover();
  await notes.getByRole('button', { name: 'Delete: Newest' }).click();
  await until(() => projects().notes.length === 1);
  await lost();
  await page.getByRole('button', { name: 'Undo' }).click();
  await until(async () => await fresh.inputValue() === 'Newest', 'the deleted words are offered again');
  await fresh.press('Enter');
  await until(() => projects().notes.length === 2);
  // A refusal that comes after the card was closed and opened again still returns the words.
  await slow(route => route.abort());
  await fresh.fill('Sharpen the shears');
  await fresh.press('Enter');
  await until(() => release, 'the note is on its way');
  await notes.getByRole('button', { name: 'Close notes' }).click();
  await page.getByRole('button', { name: 'Notes', exact: true }).click();
  release();
  await until(async () => await fresh.inputValue() === 'Sharpen the shears', 'the note is offered in the new card');
  // Another tab offers them too, as this one would after it was closed.
  await page.evaluate(() => sessionStorage.clear());
  await page.reload();
  assert.equal(await fresh.inputValue(), '');
  // A note refused meanwhile joins the recovered words instead of taking their place.
  await slow(route => route.abort());
  await fresh.fill('Coil the hose');
  await fresh.press('Enter');
  await until(() => release, 'the note is on its way');
  await notes.getByText('Recover a draft').click();
  await notes.locator('.recovery button').click();
  assert.equal(await fresh.inputValue(), 'Sharpen the shears');
  release();
  await until(async () => await fresh.inputValue() === 'Coil the hose\nSharpen the shears', 'both notes are offered');
  await fresh.fill('Sharpen the shears');
  await fresh.press('Enter');
  await until(() => projects().notes.length === 3);
  await until(async () => await notes.getByText('Recover a draft').count() === 0, 'a draft that was taken is not offered again');
  // The first click after typing in a note reaches what it points at.
  await fresh.fill('Oil the hinges');
  await fresh.press('Enter');
  await until(() => projects().notes.length === 4);
  await first.fill('Oil the hinges twice');
  const cross = notes.getByRole('button', { name: 'Delete: Sharpen the shears' });
  await notes.getByRole('listitem').filter({ hasText: 'Sharpen the shears' }).hover();
  const spot = await cross.boundingBox();
  await page.mouse.click(spot.x + spot.width / 2, spot.y + spot.height / 2);
  await until(() => projects().notes.length === 3 && projects().notes[0].text === 'Oil the hinges twice', 'the click after typing deletes the note');
  // Words that were refused come back to the field when the note is deleted elsewhere.
  await lost();
  await first.fill('Oil the hinges in May');
  await first.press('Enter');
  await notes.getByRole('button', { name: 'Save: Oil the hinges in May' }).waitFor();
  write({ action: 'note', id: projects().notes[0].id, remove: true });
  await page.evaluate(() => dispatchEvent(new Event('focus')));
  await until(async () => await fresh.inputValue() === 'Oil the hinges in May', 'the refused words are offered again');
  await fresh.fill('');
  // So do words added to a new note while it was being saved, when that save is refused.
  await slow(route => route.abort());
  await fresh.fill('Prune the pear');
  await fresh.press('Enter');
  await until(() => release, 'the note is on its way');
  await first.fill('Prune the pear in March');
  await first.press('Enter');
  release();
  await until(async () => (await fresh.inputValue()).split('\n').includes('Prune the pear in March'), 'the added words are offered again');
  await fresh.fill('');
  // A late reply to one save leaves the words typed since.
  const last = notes.getByRole('textbox', { name: 'Note', exact: true }).last();
  await slow(route => route.continue());
  await last.fill('Call on Saturday');
  await last.press('Enter');
  await until(() => release, 'the edit is on its way');
  await notes.getByRole('button', { name: 'Close notes' }).click();
  await page.getByRole('button', { name: 'Notes', exact: true }).click();
  await last.fill('Call on Sunday');
  release();
  await until(() => projects().notes[1].text === 'Call on Saturday');
  await page.waitForTimeout(200);
  await page.reload();
  assert.equal(await last.inputValue(), 'Call on Sunday');
  await last.fill('Call the shop at noon');
  await last.press('Enter');
  await until(() => projects().notes[1].text === 'Call the shop at noon');
  await notes.getByRole('listitem').first().hover();
  await notes.getByRole('button', { name: 'Delete: Newest' }).click();
  await until(() => projects().notes.length === 1);
  // Only a whole word names a project, so a private note does not land in one by accident.
  await fresh.fill('Look up gardening tips');
  await fresh.press('Enter');
  await notes.getByRole('listitem').filter({ hasText: 'gardening' }).hover();
  await notes.getByRole('button', { name: 'Make a task: Look up gardening tips' }).click();
  await until(() => projects().items.some(i => i.title === 'Look up gardening tips'));
  assert.equal(projects().items.find(i => i.title === 'Look up gardening tips').project, 'personal');
  await until(() => projects().notes.length === 1);
  // Undo after adding takes the document out of the lists and gives its words back, also on a page that adds tasks.
  const added = page.getByRole('textbox', { name: 'New record' });
  await page.getByRole('link', { name: 'Documents' }).click();
  await added.fill('Garden: Sweep the yard\nBefore Friday');
  await added.press('Enter');
  await until(() => projects().items.some(i => i.title === 'Sweep the yard'));
  await page.getByRole('link', { name: 'Today' }).click();
  // The input was away meanwhile: picking a row puts the actions for picked rows in its place.
  await page.getByRole('button', { name: 'Select Paint the fence' }).click();
  await page.getByRole('button', { name: 'Clear selection' }).click();
  await page.getByRole('button', { name: 'Undo' }).click();
  await until(async () => await added.inputValue() === 'Garden: Sweep the yard\nBefore Friday', 'the words are back');
  await page.getByRole('button', { name: 'Kind: Document' }).waitFor();
  const { status, bucket } = projects().items.find(i => i.title === 'Sweep the yard');
  assert.deepEqual([status, bucket], ['Canceled', 'archive']);
  // Words typed since stay, also while the actions for picked rows stand in the input's place.
  await added.press('Enter');
  await until(() => projects().items.filter(i => i.title === 'Sweep the yard').length === 2);
  await added.fill('Typed since');
  await page.getByRole('button', { name: 'Select Paint the fence' }).click();
  await page.getByRole('button', { name: 'Undo' }).click();
  await until(() => projects().items.filter(i => i.title === 'Sweep the yard').every(i => i.status === 'Canceled'));
  await page.getByRole('button', { name: 'Clear selection' }).click();
  assert.equal(await added.inputValue(), 'Typed since');
  await added.fill('');
  await notes.getByRole('checkbox', { name: 'Done: Call the shop at noon' }).click();
  await until(() => projects().notes[0].done);
  await page.keyboard.press('Escape');
  await page.reload();
  await notes.getByRole('button', { name: '1 done' }).waitFor();
  // Two notes with the same words stay two when they are sent again.
  await lost();
  await fresh.fill('Twin\nTwin');
  await fresh.press('Enter');
  await page.locator('.o-toast[role=alert]').waitFor();
  await until(async () => await fresh.inputValue() === 'Twin\nTwin', 'both lines are offered again');
  await fresh.press('Enter');
  await until(async () => await fresh.inputValue() === '' && projects().notes.length > 1);
  await until(() => projects().notes.filter(n => n.text === 'Twin').length === 2, 'both lines are saved');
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

  // A request that did not go through is still there after a reload.
  await send('mend the gate', { err: 'Usage limit reached' });
  await page.locator('.o-job', { hasText: 'mend the gate' }).getByRole('button', { name: 'Try again' }).waitFor();
  await page.reload();
  await page.locator('.o-job', { hasText: 'mend the gate' }).getByRole('button', { name: 'Discard the request' }).click();

  // One that was being saved goes on with the same plan, so the task is not added twice.
  await slow(route => route.abort());
  await nextWrite(async route => { await route.fetch(); return route.fallback(); });
  await send('the latch is loose', { results: [{ do: 'file', title: 'Repair the latch', project: short('Garden') }] });
  await until(() => release && projects().items.some(i => i.title === 'Repair the latch'), 'the task is saved, but the page does not know');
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
  await until(() => release, 'the first record is on its way');
  await page.getByRole('button', { name: 'Cancel the request' }).click();
  release();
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
  let plans, refuse = false;
  await page.route('**/api/projects*', async route => {
    if (route.request().method() === 'POST') {
      sent.push(route.request().postDataJSON());
      return refuse ? route.abort() : route.fulfill({ json: { state: 'saved' } });
    }
    if (route.request().url().includes('images')) return route.fallback();
    const reply = await (await route.fetch()).json();
    if (!reply.projects) return route.fulfill({ status: 404, json: reply });
    return route.fulfill({ json: { ...reply, agents: ['claude'], cloud: 'signed_in', projects: [...reply.projects, { id: crew, name: 'Crew', scope, shared: true, members: null }],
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
  await page.locator('.o-job .project .trigger').click();
  await page.locator('.menu .option', { hasText: 'Crew' }).click();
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
  await page.unroute('**/api/agent');
  await page.route('**/api/agent', route => route.fulfill({ json: { plans } }));

  // A question from the agent that the person settles with a team project is checked too.
  await send('the gate again', { do: 'ask', title: 'Order insulin', question: 'Where?', choices: [{ label: 'The crew', project: crew }] });
  await page.getByRole('button', { name: 'The crew' }).click();
  await page.locator('.o-job', { hasText: 'Save this to Crew?' }).waitFor();
  assert.deepEqual(sent, []);
  await close();

  // Another round with the agent does not turn its words into words the person typed.
  await send('the gate again', { do: 'ask', title: 'Order insulin', question: 'When?', choices: [{ label: 'Tomorrow' }] });
  plans = [{ ...plans[0], do: 'file', project: crew, title: 'Order insulin tomorrow', choices: undefined }];
  await page.getByRole('button', { name: 'Tomorrow' }).click();
  await page.locator('.o-job', { hasText: 'Save this to Crew?' }).waitFor();
  assert.deepEqual(sent, []);
});

test('text begun in a project before the update can be recovered there', {
  skip: !process.env.PLAYWRIGHT_CORE && 'Set PLAYWRIGHT_CORE to run Chromium',
}, async t => {
  const { serve } = await import('../panel/server.mjs');
  const { port, server } = await serve(5700 + process.pid % 400);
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
