import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { after, before, describe, test } from 'node:test';
import { isPage } from '../ui/project-model.mjs';

const chromiumTest = { skip: !process.env.PLAYWRIGHT_CORE && 'Set PLAYWRIGHT_CORE to run Chromium' };
const origin = 'http://127.0.0.1', scope = 'a'.repeat(64), themes = `team:${scope}:p-1`, shop = `team:${scope}:p-2`;
const link = (name, amp) => ({ title: name, url: 'https://github.com/' + name, amp });
const thread = n => `https://ampcode.com/threads/T-${n}`;

let browser;
// Oner Cloud and Amp behind it: `runs` answers each action, and `calls` keeps what was asked.
async function open(t, { tasks = [{}], amp = {}, runs = {}, screen = {} } = {}) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 870 }, reducedMotion: 'reduce', ...screen });
  t.after(() => context.close());
  context.setDefaultTimeout(5000);
  const data = {
    me: 'Rae', cloud: 'signed_in', cloudUrl: 'https://cloud.test', people: [], projectAliases: {}, amp,
    workspaces: { [scope]: { name: 'Team', version: 'v1', people: ['Rae', 'Ben'], members: [{ id: 'rae', name: 'Rae' }, { id: 'ben', name: 'Ben' }], memberId: 'rae', writer: 'Rae', avatars: {} } },
    projects: [{ id: themes, name: 'Themes', scope, shared: true, members: null, links: [link('acme/themes', 'orchard/themes')] },
      { id: shop, name: 'Shop', scope, shared: true, members: null, links: [link('acme/shop', 'orchard/shop'), link('acme/cloud')] }],
    items: tasks.map((task, i) => ({ id: 'T-' + (i + 1), uuid: 'u-' + (i + 1), title: 'Task ' + (i + 1), project: themes, scope, shared: true, visibleTo: null, whole: true, kind: 'task', bucket: 'work', status: 'To do', description: '', comments: [], lastWork: null, question: null, ...task })),
  };
  const calls = [], talk = { state: 'idle', entries: [], cursor: null, more: false };
  await context.route('**/*', async route => {
    const path = new URL(route.request().url()).pathname, body = route.request().method() === 'POST' && route.request().postDataJSON();
    if (isPage(path)) return route.fulfill({ path: 'ui/index.html', contentType: 'text/html' });
    if (['/app.js', '/app.css', '/markdown.js', '/geist.woff2'].includes(path)) return route.fulfill({ path: 'ui' + path });
    if (path === '/api/projects') {
      if (body) calls.push(body);
      return route.fulfill({ json: body ? { uuid: body.uuid } : data });
    }
    if (path !== '/api/runs') return route.abort();
    calls.push(body);
    const { status = 200, ...json } = await (runs[body.action]?.(body, { data, talk }) ?? (body.action === 'talk' ? { url: data.amp[body.record], ...talk } : {}));
    return route.fulfill({ status, json });
  });
  const page = await context.newPage(), refresh = () => page.evaluate(() => dispatchEvent(new Event('focus')));
  return { page, data, calls, talk, refresh, asked: action => calls.filter(call => call.action === action) };
}
const say = (id, by, text, steps = 0) => ({ id, by, text, steps, at: '2026-12-31T04:00:00.000Z' });
const working = holder => ({ executor: 'Amp', holder, since: new Date().toISOString(), seenAt: new Date().toISOString() });

describe('agent conversation', { concurrency: 4, ...chromiumTest }, () => {
before(async () => { browser = await createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE).chromium.launch(); });
after(() => browser.close());

test('a task starts in Amp from its page, talks there and stops', chromiumTest, async t => {
  let answer;
  const { page, talk, asked } = await open(t, { runs: {
    start: (_, { data }) => new Promise(done => { answer = () => { data.amp['u-1'] = thread(1); Object.assign(data.items[0], { status: 'In progress', executor: 'Amp', working: working('Rae') }); done({ url: thread(1) }); }; }),
    say: ({ text }, { talk }) => { talk.entries = [...talk.entries, say('M-9', 'me', text)]; return { id: 'M-9' }; },
    stop: (_, { data, talk }) => { talk.state = 'idle'; data.items[0].working = null; return {}; },
  } });
  await page.goto(origin + '/task/T-1');
  assert.equal(await page.getByRole('tab', { name: 'Agent' }).count(), 0);
  await page.getByRole('button', { name: 'Start in Amp' }).click();
  // The conversation opens at once, before Amp has answered, and a second start is out of reach.
  const list = page.getByRole('tabpanel', { name: 'Agent' });
  await list.getByText('Starting').waitFor();
  await list.getByText('Study T-1 and start implementation.').waitFor();
  assert.equal(await page.getByRole('button', { name: 'Start in Amp' }).count(), 0);
  const field = page.getByRole('textbox', { name: 'Message to Amp' });
  await field.fill('Mind the phone');
  assert.ok(await page.getByRole('button', { name: 'Send message' }).isDisabled());
  const [{ project, agent, prompt, record, team }] = asked('start');
  assert.deepEqual([project, agent, record, team], ['orchard/themes', 'amp', 'u-1', 'v1']);
  assert.match(prompt, /Repository: https:\/\/github.com\/acme\/themes$/);
  Object.assign(talk, { state: 'working', entries: [say('M-1', 'me', 'Study T-1'), say('M-2', 'agent', 'Reading it.\n\n<suggested-replies>\nGo on\n</suggested-replies>', 2), say('M-3', 'agent', '', 3), say('M-4', 'other', 'CI passed')] });
  answer();
  await list.getByText('5 steps').waitFor();
  // Buttons of Amp, which are not words of the agent.
  assert.equal(await list.getByText('suggested-replies').count(), 0);
  await list.getByText('Working').waitFor();
  assert.equal(await list.locator('.o-run-me').count(), 1);
  await field.press('Enter');
  await list.getByText('Mind the phone').waitFor();
  await page.locator('.o-run-me[data-busy]').waitFor({ state: 'detached' });
  assert.equal(await list.getByText('Mind the phone').count(), 1);
  assert.deepEqual([asked('say')[0].url, asked('say')[0].text], [thread(1), 'Mind the phone']);
  await page.getByRole('button', { name: 'Stop Amp' }).click();
  await list.getByText('Working').waitFor({ state: 'detached' });
  assert.equal(asked('stop')[0].url, thread(1));
});

test('a start or a message Amp refuses says why and loses no words', chromiumTest, async t => {
  let refuse = true, expired = false;
  const { page, asked } = await open(t, { tasks: [{}, { executor: 'Amp' }], amp: { 'u-2': thread(2) }, runs: {
    start: () => expired ? { status: 409, reason: 'not_connected', error: 'Amp no longer takes your access token' } : { status: 409, error: 'Your Amp account is out of credits' },
    say: () => refuse ? { status: 409, error: 'This thread is archived in Amp' } : { id: 'M-1' },
  } });
  await page.goto(origin + '/task/T-1');
  await page.getByRole('button', { name: 'Start in Amp' }).click();
  await page.getByRole('alert').getByText('out of credits').waitFor();
  await page.getByRole('button', { name: 'Try again' }).click();
  await page.waitForFunction(() => document.querySelector('.o-run-says'));
  assert.equal(new Set(asked('start').map(call => call.operation)).size, 2);
  expired = true;
  await page.getByRole('button', { name: 'Try again' }).click();
  assert.equal(await page.getByRole('alert').getByRole('link', { name: 'Connect Amp' }).getAttribute('href'), 'https://cloud.test/account#amp');
  await page.goto(origin + '/task/T-2#agent');
  const field = page.getByRole('textbox', { name: 'Message to Amp' });
  await field.fill('Go on');
  await field.press('Enter');
  await page.getByRole('alert').getByText('archived').waitFor();
  assert.equal(await field.inputValue(), 'Go on');
  refuse = false;
  await field.press('Enter');
  await page.getByRole('alert').getByText('archived').waitFor({ state: 'detached' });
  const [first, second] = asked('say');
  assert.equal(first.operation, second.operation, 'Amp takes the same words once');
});

test('a long conversation is read on from its last page', chromiumTest, async t => {
  const { page, asked, refresh } = await open(t, { tasks: [{ executor: 'Amp' }], amp: { 'u-1': thread(1) }, runs: {
    talk: ({ cursor }) => cursor ? { url: thread(1), state: 'idle', cursor: 'c-1', more: false, entries: [say('M-2', 'agent', 'Second, changed'), say('M-3', 'agent', 'Third')] } :
      { url: thread(1), state: 'working', cursor: 'c-1', more: true, entries: [say('M-1', 'agent', 'First'), say('M-2', 'agent', 'Second')] },
  } });
  await page.goto(origin + '/task/T-1#agent');
  await page.getByText('Third').waitFor();
  assert.deepEqual(await page.locator('.o-run-lines .prose').allInnerTexts(), ['First', 'Second, changed', 'Third']);
  assert.deepEqual(asked('talk').map(call => call.cursor), [undefined, 'c-1']);
  // The tabs keep the text of the task, and the keyboard goes through all three.
  await page.getByRole('tab', { name: 'Agent' }).press('ArrowRight');
  assert.equal(await page.getByRole('tab', { name: /Discussion/ }).getAttribute('aria-selected'), 'true');
  await page.keyboard.press('ArrowRight');
  await page.getByRole('textbox', { name: 'Comment' }).waitFor();
  assert.equal(await page.evaluate(() => location.hash), '');
  await refresh();
});

test('picked tasks start one by one, those that need a repository first stay', chromiumTest, async t => {
  let running = 0, most = 0;
  const { page, asked } = await open(t, { tasks: [{}, {}, { project: shop }, { status: 'In progress', working: working('Ben') }], runs: {
    async start({ record }) {
      most = Math.max(most, ++running);
      await new Promise(done => setTimeout(done, 30));
      running--;
      return record === 'u-2' ? { status: 409, error: 'Amp is busy' } : { url: thread(record) };
    },
  } });
  await page.goto(origin + '/');
  await page.getByRole('link', { name: 'Backlog' }).click();
  for (const n of [1, 2, 3]) await page.getByRole('button', { name: 'Select Task ' + n }).click();
  await page.getByRole('toolbar').getByRole('button', { name: 'Start in Amp' }).click();
  await page.getByText('1 of 3 started in Amp. T-2: Amp is busy. T-3 needs a repository. Start from the task to choose it').waitFor();
  assert.deepEqual([asked('start').map(call => call.record), most], [['u-1', 'u-2'], 1]);
});

test('an answer reaches the thread that asked, and Continue opens it here', chromiumTest, async t => {
  const question = { id: 'q-1', text: 'Which color?', choices: [{ label: 'Blue' }], author: 'Rae', executor: 'Amp · Claude Opus 5.6', askedAt: new Date().toISOString() };
  const left = { executor: 'Amp · Claude Opus 5.6', holder: 'Rae', link: thread(2), answer: { question: 'Which?', text: 'Blue', author: 'Ben', at: new Date().toISOString() }, result: null };
  const { page, asked, calls } = await open(t, { tasks: [{ status: 'Needs decision', question }, { lastWork: left, executor: 'Amp' }, { status: 'Needs decision', question: { ...question, id: 'q-3', author: 'Ben' } }],
    amp: { 'u-1': thread(1), 'u-2': thread(2), 'u-3': thread(3) }, runs: { answer: () => ({ told: true }) } });
  await page.goto(origin + '/task/T-1');
  await page.getByRole('button', { name: 'Blue' }).click();
  await page.getByText('Amp has your answer and goes on').waitFor();
  assert.deepEqual([asked('answer')[0].record, asked('answer')[0].answer], ['u-1', calls.find(call => call.answerTo).id]);
  await page.goto(origin + '/task/T-2');
  await page.getByRole('link', { name: 'Continue in Amp' }).click();
  await page.getByRole('tabpanel', { name: 'Agent' }).waitFor();
  // Another member's agent hears of it from Oner, not from here.
  await page.goto(origin + '/task/T-3');
  await page.getByRole('button', { name: 'Blue' }).click();
  await page.getByText('Answer saved').waitFor();
  assert.equal(asked('answer').length, 1);
});

test('several starts leave out a task the person started and stopped meanwhile', chromiumTest, async t => {
  let first;
  const { page, asked } = await open(t, { tasks: [{}, {}], runs: {
    start: async ({ record }, { data }) => {
      if (record === 'u-1') await new Promise(done => { first = done; });
      data.amp[record] = thread(record);
      return { url: thread(record) };
    },
  } });
  await page.goto(origin + '/');
  await page.getByRole('link', { name: 'Backlog' }).click();
  for (const n of [1, 2]) await page.getByRole('button', { name: 'Select Task ' + n }).click();
  await page.getByRole('toolbar').getByRole('button', { name: 'Start in Amp' }).click();
  // It ran and was stopped before its turn, so nothing works on it now.
  await page.getByRole('link', { name: /Task 2/ }).first().click();
  await page.getByRole('button', { name: 'Start in Amp' }).click();
  await page.getByRole('link', { name: 'Open in Amp' }).waitFor();
  await page.getByRole('button', { name: 'Start in Amp' }).waitFor();
  first();
  // As a reason it wraps on a phone and stays longer.
  await page.getByRole('alert').getByText('1 of 2 started in Amp. T-2 changed meanwhile').waitFor();
  assert.deepEqual(asked('start').map(call => call.record), ['u-1', 'u-2']);
});

test('a start that waited its turn leaves the page to the person writing on it', chromiumTest, async t => {
  let first;
  const { page, data, asked } = await open(t, { tasks: [{}, {}], runs: {
    start: async ({ record }) => {
      if (record === 'u-1') await new Promise(done => { first = done; });
      data.amp[record] = thread(record);
      data.items[Number(record.at(-1)) - 1].working = working('Rae');
      return { url: thread(record) };
    },
  } });
  await page.goto(origin + '/');
  await page.clock.install();
  await page.getByRole('link', { name: 'Backlog' }).click();
  for (const n of [1, 2]) await page.getByRole('button', { name: 'Select Task ' + n }).click();
  await page.getByRole('toolbar').getByRole('button', { name: 'Start in Amp' }).click();
  await page.getByRole('link', { name: /Task 2/ }).first().click();
  const field = page.getByRole('textbox', { name: 'Comment' });
  await field.pressSequentially('Keep the ');
  // By its turn the task is in a project with another repository.
  data.items[1].project = shop;
  data.projects[1].links.pop();
  await page.evaluate(() => dispatchEvent(new Event('focus')));
  await page.locator('.o-beside').getByText('Shop').waitFor();
  first();
  await page.getByRole('tab', { name: 'Agent' }).waitFor();
  await field.pressSequentially('dark border');
  assert.equal(await field.inputValue(), 'Keep the dark border');
  assert.equal(new URL(page.url()).hash, '');
  assert.match(asked('start')[1].prompt, /acme\/shop$/);
  assert.equal(asked('start')[1].project, 'orchard/shop');
  // Nobody reads the conversation, so Oner Cloud is asked now and then whether the agents still work.
  await page.getByText('2 of 2 started in Amp').waitFor();
  await page.locator('.o-beside').getByText('Your Amp').waitFor();
  assert.equal(asked('check').length, 0);
  const check = page.waitForRequest(request => request.postDataJSON()?.action === 'check');
  await page.clock.runFor(61_000);
  assert.equal((await check).postDataJSON().team, 'v1');
  assert.equal(asked('talk').length, 0);
});

test('a start that waited its turn takes no conversation the person has open', chromiumTest, async t => {
  let first;
  const { page, asked } = await open(t, { tasks: [{}, { executor: 'Amp' }], amp: { 'u-2': thread(2) }, runs: {
    start: async ({ record }, { data }) => {
      if (record === 'u-1') await new Promise(done => { first = done; });
      data.amp[record] = thread(record);
      return { url: thread(record) };
    },
    say: () => ({ id: 'M-1' }),
  } });
  await page.goto(origin + '/');
  await page.getByRole('link', { name: 'Backlog' }).click();
  for (const n of [1, 2]) await page.getByRole('button', { name: 'Select Task ' + n }).click();
  await page.getByRole('toolbar').getByRole('button', { name: 'Start in Amp' }).click();
  await page.getByRole('link', { name: /Task 2/ }).first().click();
  await page.getByRole('tab', { name: 'Agent' }).click();
  const field = page.getByRole('textbox', { name: 'Message to Amp' });
  await field.pressSequentially('Yes, drop ');
  first();
  await page.getByRole('alert').getByText('1 of 2 started in Amp. T-2: Not started while its conversation is open').waitFor();
  await field.pressSequentially('the old table');
  await field.press('Enter');
  await page.waitForFunction(() => document.querySelector('.o-composer textarea').value === '');
  assert.deepEqual(asked('say').map(({ url, text }) => [url, text]), [[thread(2), 'Yes, drop the old table']]);
  assert.deepEqual(asked('start').map(call => call.record), ['u-1']);
});

test('the menu of an open task starts its agent in sight, again too', chromiumTest, async t => {
  let n = 1;
  const { page, asked } = await open(t, { tasks: [{ executor: 'Amp' }], amp: { 'u-1': thread(1) }, screen: { viewport: { width: 900, height: 870 } }, runs: {
    start: (_, { data }) => ({ url: data.amp['u-1'] = thread(++n) }),
  } });
  await page.goto(origin + '/task/T-1');
  for (const times of [1, 2]) {
    await page.getByRole('button', { name: 'More actions' }).click();
    await page.getByRole('menuitem', { name: 'Start in Amp' }).click();
    await page.getByRole('tabpanel', { name: 'Agent' }).waitFor();
    await page.locator(`.o-run a[href="${thread(times + 1)}"]`).first().waitFor();
    assert.equal(new URL(page.url()).hash, '#agent');
    assert.equal(asked('start').length, times);
  }
  assert.equal(await page.locator('.o-toast:not([hidden])').count(), 0);
});

test('a refusal shows on every tab of the task but the one that says it already', chromiumTest, async t => {
  let refuse;
  const { page } = await open(t, { runs: {
    start: () => new Promise(done => { refuse = () => done({ status: 409, error: 'Your Amp account is out of credits' }); }),
  } });
  const toast = page.locator('.o-toast').getByText('out of credits');
  await page.goto(origin + '/');
  await page.getByRole('link', { name: 'Backlog' }).click();
  await page.getByRole('link', { name: /Task 1/ }).first().click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Start in Amp' }).click();
  await page.getByRole('link', { name: /Task 1/ }).first().click();
  await page.getByRole('tab', { name: 'Agent' }).waitFor();
  refuse();
  await toast.waitFor();
  await page.locator('.o-toast').getByRole('button', { name: 'Close' }).click();
  await page.getByRole('button', { name: 'Start in Amp' }).click();
  await page.getByRole('tabpanel', { name: 'Agent' }).getByText('Starting').waitFor();
  await page.getByRole('tab', { name: /Discussion/ }).click();
  refuse();
  await toast.waitFor();
  await page.locator('.o-toast').getByRole('button', { name: 'Close' }).click();
  await page.getByRole('tab', { name: 'Agent' }).click();
  await page.getByRole('button', { name: 'Try again' }).click();
  await page.getByRole('tabpanel', { name: 'Agent' }).getByText('Starting').waitFor();
  refuse();
  await page.getByRole('button', { name: 'Try again' }).waitFor();
  assert.equal(await toast.count(), 0);
});

test('a refusal is told once, also of a second try and from the sheet of a phone', chromiumTest, async t => {
  let answer;
  const { page, data } = await open(t, { tasks: [{}, { executor: 'Amp' }], amp: { 'u-2': thread(2) }, runs: {
    start: () => new Promise(done => { answer = done; }),
  } });
  const refuse = () => answer({ status: 409, error: 'Your Amp account is out of credits' });
  const toast = page.locator('.o-toast').getByText('out of credits'), talk = page.getByRole('tabpanel', { name: 'Agent' });
  await page.goto(origin + '/task/T-1');
  await page.getByRole('button', { name: 'Start in Amp' }).click();
  await talk.getByText('Starting').waitFor();
  refuse();
  await page.getByRole('button', { name: 'Try again' }).click();
  await talk.getByText('Starting').waitFor();
  await page.getByRole('tab', { name: /Discussion/ }).click();
  refuse();
  await toast.waitFor();
  // The conversation says it too, so the message goes.
  await page.getByRole('tab', { name: 'Agent' }).click();
  await talk.getByText('out of credits').waitFor();
  await toast.waitFor({ state: 'detached' });
  await page.getByRole('button', { name: 'Try again' }).click();
  await page.getByRole('tab', { name: 'Task' }).click();
  refuse();
  await toast.waitFor();
  await page.getByRole('button', { name: 'Start in Amp' }).click();
  await talk.getByText('Starting').waitFor();
  await toast.waitFor({ state: 'detached' });
  data.amp['u-1'] = thread(1);
  answer({ url: thread(1) });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(origin + '/task/T-2');
  await page.getByRole('button', { name: 'Show details' }).click();
  await page.locator('.o-sheet').getByRole('button', { name: 'Start in Amp' }).click();
  await page.locator('.o-sheet').waitFor({ state: 'detached' });
  refuse();
  await talk.getByText('out of credits').click({ trial: true });
  assert.equal(await toast.count(), 0);
});

test('a refused start keeps the conversation the task has', chromiumTest, async t => {
  const { page, data, refresh } = await open(t, { tasks: [{ executor: 'Codex · GPT-6.2 Sol' }], amp: { 'u-1': thread(1) }, runs: {
    start: () => ({ status: 502, reason: 'unclear', error: 'Amp did not say whether the agent started' }),
    talk: ({ record }, { data }) => ({ url: data.amp[record], executor: 'Claude Code', state: 'idle', cursor: null, more: false, entries: [say('M-1', 'agent', 'Said in ' + data.amp[record].at(-1))] }),
  } });
  await page.goto(origin + '/task/T-1');
  await page.getByRole('button', { name: 'Start in Amp' }).click();
  await page.getByRole('alert').getByRole('link', { name: 'Your threads in Amp' }).waitFor();
  await page.getByText('Said in 1').waitFor();
  // Another agent had the task since; the thread keeps its own name.
  await page.getByRole('textbox', { name: 'Message to Claude Code' }).fill('Go on');
  assert.ok(await page.getByRole('button', { name: 'Send message' }).isEnabled());
  await page.getByRole('button', { name: 'Send message' }).click();
  await page.getByRole('alert').getByText('did not say').waitFor({ state: 'detached' });
  await page.getByRole('button', { name: 'Start in Amp' }).click();
  await page.getByRole('alert').getByText('did not say').waitFor();
  // It did start, which the snapshot tells.
  data.amp['u-1'] = thread(2);
  await refresh();
  await page.getByText('Said in 2').waitFor();
  assert.equal(await page.getByRole('alert').filter({ hasText: 'did not say' }).count(), 0);
});

test('another account sees neither a start nor words to the agent', chromiumTest, async t => {
  const { page, data, refresh } = await open(t, { tasks: [{}, { executor: 'Amp' }], amp: { 'u-2': thread(2) }, runs: {
    start: () => ({ status: 409, error: 'Your Amp account is out of credits' }), say: () => ({ status: 409, error: 'This thread is archived in Amp' }),
  } });
  await page.goto(origin + '/task/T-2#agent');
  const field = page.getByRole('textbox', { name: 'Message to Amp' });
  await field.fill('Only for my agent');
  await field.press('Enter');
  await page.getByRole('alert').getByText('archived').waitFor();
  await page.getByRole('button', { name: 'Start in Amp' }).click();
  await page.getByRole('alert').getByText('out of credits').waitFor();
  Object.assign(data.workspaces[scope], { version: 'v2', memberId: 'ben', writer: 'Ben' });
  data.amp = { 'u-2': thread(3) };
  await refresh();
  await page.getByText('out of credits').waitFor({ state: 'detached' });
  await page.waitForFunction(() => document.querySelector('.o-composer textarea').value === '');
  assert.equal(await page.getByText('Recover a draft').count(), 0);
  assert.doesNotMatch(await page.locator('body').innerText(), /Only for my agent/);
});

test('refused words wait in the input for the agent, and N still adds a task', chromiumTest, async t => {
  let refuse;
  const { page, asked } = await open(t, { tasks: [{ executor: 'Amp' }], amp: { 'u-1': thread(1) }, runs: {
    say: () => new Promise(done => { refuse = () => done({ status: 409, reason: 'not_connected', error: 'Amp no longer takes your access token' }); }),
  } });
  await page.goto(origin + '/task/T-1#agent');
  const field = page.getByRole('textbox', { name: 'Message to Amp' });
  await field.fill('Keep me');
  await field.press('Enter');
  await page.getByRole('tab', { name: /Discussion/ }).click();
  await page.waitForFunction(() => document.querySelector('textarea[aria-label=Comment]'));
  refuse();
  await page.locator('.o-toast').getByRole('link', { name: 'Connect Amp' }).waitFor();
  assert.equal(await page.getByRole('textbox', { name: 'Comment' }).inputValue(), '');
  await page.getByRole('tab', { name: 'Agent' }).click();
  assert.equal(await field.inputValue(), 'Keep me');
  await page.getByRole('tab', { name: 'Agent' }).press('n');
  await page.getByRole('textbox', { name: 'New record' }).waitFor();
  await page.getByRole('button', { name: 'Message Amp' }).click();
  assert.equal(await field.inputValue(), 'Keep me');
  await field.fill('x'.repeat(20_001));
  await field.press('Enter');
  await page.getByRole('alert').getByText('up to 20,000 characters').waitFor();
  assert.equal(asked('say').length, 1);
});

test('a thread that comes later leaves the person on the tab they are on', chromiumTest, async t => {
  const { page, data, refresh } = await open(t);
  await page.goto(origin + '/task/T-1#agent');
  const field = page.getByRole('textbox', { name: 'Comment' });
  await field.fill('Half a thought');
  data.amp['u-1'] = thread(1);
  await refresh();
  await page.getByRole('tab', { name: 'Agent' }).waitFor();
  assert.equal(await field.inputValue(), 'Half a thought');
  assert.equal(await page.getByRole('tab', { name: 'Task' }).getAttribute('aria-selected'), 'true');
});

test('an answer no agent takes says so only when Amp refused it', chromiumTest, async t => {
  const question = { id: 'q-1', text: 'Go on?', choices: [{ label: 'Drop it', status: 'Canceled' }], author: 'Rae', executor: 'Amp', askedAt: new Date().toISOString() };
  const { page } = await open(t, { tasks: [{ status: 'Needs decision', question }, { status: 'Needs decision', question: { ...question, id: 'q-2', choices: [{ label: 'Go on' }] } }],
    amp: { 'u-1': thread(1), 'u-2': thread(2) }, runs: { answer: ({ record }) => record === 'u-1' ? { told: false } : { status: 409, error: 'This thread is archived in Amp' } } });
  await page.goto(origin + '/task/T-1');
  await page.getByRole('button', { name: 'Drop it' }).click();
  await page.getByText('Dropped').waitFor();
  await page.waitForTimeout(100);
  assert.match(await page.locator('.o-toast').innerText(), /^Dropped/);
  await page.goto(origin + '/task/T-2');
  await page.getByRole('button', { name: 'Go on' }).click();
  await page.getByText('Your answer is saved, but Amp did not get it. This thread is archived in Amp').waitFor();
});

test('without Amp the agents open as before, and the menu offers to connect it', chromiumTest, async t => {
  const { page, data, refresh } = await open(t, { amp: null });
  await page.goto(origin + '/task/T-1');
  assert.match(await page.getByRole('link', { name: 'Start in Amp' }).getAttribute('href'), /^https:\/\/ampcode\.com\/new\?/);
  await page.getByRole('button', { name: 'Choose an agent' }).click();
  assert.equal(await page.getByRole('menuitem', { name: 'Connect Amp to start it here' }).getAttribute('href'), 'https://cloud.test/account#amp');
  await page.keyboard.press('Escape');
  data.amp = {};
  await refresh();
  await page.getByRole('button', { name: 'Start in Amp' }).waitFor();
  await page.getByRole('button', { name: 'Choose an agent' }).click();
  await page.getByRole('menuitem', { name: 'Open Cursor' }).waitFor();
  assert.deepEqual(await page.getByRole('menuitem').allInnerTexts(), ['Amp', 'Claude Code', 'Open Claude Code', 'Open Codex', 'Open Cursor', 'Copy prompt for an agent']);
});
});
