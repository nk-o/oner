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
  Object.assign(talk, { state: 'working', entries: [say('M-1', 'me', 'Study T-1'), say('M-2', 'agent', 'Reading it.', 2), say('M-3', 'agent', '', 3), say('M-4', 'other', 'CI passed')] });
  answer();
  await list.getByText('5 steps').waitFor();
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
  await page.getByText('1 of 2 started. Amp is busy').waitFor();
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
