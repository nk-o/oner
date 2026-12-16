import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import { refusalReason } from '../ui/project-model.mjs';

const chromiumTest = {
  skip: !process.env.PLAYWRIGHT_CORE && 'Set PLAYWRIGHT_CORE to run Chromium',
};
const first = 'a'.repeat(64);
const second = 'b'.repeat(64);
const scopes = { [first]: 'default', [second]: 'Field' };
const projectId = scope => 'team:' + scope + ':p-' + scope.slice(0, 10);
const home = 'http://127.0.0.1/projects';

function entry(state, body, result, scope = first) {
  const operation = body.operation ?? crypto.randomUUID();
  const full = { operation, uuid: 'record', project: projectId(scope), team: 'v1', writer: 'Alex', action: 'edit', ...body };
  return { scope, id: operation, team: full.team, operation, uuid: full.uuid, project: full.project, action: full.action, state, body: full, result };
}

async function panel(t, { submissions = [], workspaces = {}, damaged = [], connected = [first], size = [1280, 800] } = {}) {
  const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE);
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: size[0], height: size[1] } });
  page.setDefaultTimeout(5000);
  const state = { submissions, workspaces, damaged, posts: [], stopped: false, refusing: false };
  const data = {
    projects: [{ id: 'personal', name: 'Personal' }, ...connected.map(scope => ({ id: projectId(scope), name: 'Atlas ' + scopes[scope].length, scope, shared: true }))],
    items: connected.map(scope => ({ id: 'Q-1', uuid: 'record', project: projectId(scope), scope, shared: true, title: 'Verify renewal',
      description: 'Team text', status: 'To do', assignee: null, kind: 'task', bucket: 'work', plan: 'Now', comments: [] })),
    workspaces: Object.fromEntries(connected.map(scope => [scope, { name: scopes[scope], version: 'v1', writer: 'Alex', people: ['Alex', 'Sam'], avatars: {} }])),
    people: [], projectAliases: {}, me: 'Alex',
  };
  await page.route('**/*', route => {
    const path = new URL(route.request().url()).pathname;
    if (['/projects', '/'].includes(path)) return route.fulfill({ path: 'ui/index.html', contentType: 'text/html' });
    if (['/app.js', '/app.css', '/markdown.js', '/geist.woff2'].includes(path)) return route.fulfill({ path: 'ui' + path });
    if (path === '/api/projects') return route.fulfill({ json: data });
    if (path !== '/api/project-sync') return route.fulfill({ status: 500, json: { error: 'Unavailable' } });
    if (state.stopped) return route.abort();
    const body = route.request().postDataJSON();
    if (!body) return route.fulfill({ json: { imageRevision: '', workspaces: state.workspaces, submissions: state.submissions, damaged: state.damaged } });
    if (body.action !== 'refresh') state.posts.push(body);
    if (body.action === 'submit') {
      if (state.refusing) return route.fulfill({ status: 500, json: { error: 'Could not save.' } });
      const { replace, replacesOperation, ...change } = body.change;
      const saved = { ...entry('pending', change), id: replace ?? change.operation };
      state.submissions = [...state.submissions.filter(e => e.id !== saved.id), saved];
      return route.fulfill({ status: 202, json: saved });
    }
    const found = state.submissions.find(e => e.id === body.id);
    if (body.action === 'dismiss') state.submissions = state.submissions.filter(e => e !== found);
    if (body.action === 'retry') Object.assign(found, { state: 'pending', result: undefined });
    return route.fulfill({ json: found ?? {} });
  });
  const line = page.locator('.unsaved');
  return { page, state, data, line, list: page.locator('.unsaved-list') };
}

const comment = (text, result = { status: 409, reason: 'access', error: 'Workspace or access changed.' }) =>
  entry('blocked', { action: 'comment', text, id: crypto.randomUUID() }, result);
const drafts = page => page.evaluate(() => Object.entries(localStorage).filter(([key]) => key.includes(':draft:')).map(([, value]) => JSON.parse(value)));

test('a refusal stored without a reason still says what can help', () => {
  assert.equal(refusalReason({ status: 400, error: 'Invalid field.' }, { status: 'Planned' }), 'status');
  assert.equal(refusalReason({ status: 400, error: 'Choose an assignee from People.' }, { assignee: 'Jo' }), 'assignee');
  assert.equal(refusalReason({ status: 409, error: 'Workspace or access changed. Check the project before sharing.' }), 'access');
  assert.equal(refusalReason({ status: 400, error: 'This change may contain credentials.' }), 'invalid');
  assert.equal(refusalReason({ status: 409, error: 'The configured workspace branch is missing.' }), 'workspace');
  assert.equal(refusalReason({ status: 400, reason: 'file', error: 'Reworded.' }), 'file');
});

test('unsaved edits open over the page from one header line on every page', chromiumTest, async t => {
  const { page, state, line, list } = await panel(t, { submissions: [
    entry('blocked', { changes: { status: 'Planned' }, before: { status: 'To do' } }, { status: 400, error: 'Invalid field.' }),
    entry('blocked', { changes: { description: 'See the photo' }, before: { description: 'Team text' } }, { status: 400, reason: 'file', error: 'A file changed.' }),
    comment('Sent too early'),
  ] });
  await page.goto(home);
  const row = page.getByRole('link', { name: /Verify renewal/ });
  const place = await row.boundingBox();
  await page.getByRole('button', { name: '3 edits didn’t save' }).click();
  await list.waitFor();
  assert.deepEqual(await row.first().boundingBox(), place);
  const entries = list.getByRole('listitem');
  assert.match(await entries.nth(0).innerText(), /Verify renewal\s+Status “Planned” didn’t save\. Oner has no status with that name/);
  assert.deepEqual(await entries.evaluateAll(nodes => nodes.map(node => [...node.querySelectorAll('.remedies button')].map(b => b.innerText.trim()))),
    [['Choose status', 'Discard'], ['Edit again', 'Discard'], ['Retry', 'Discard']]);
  assert.doesNotMatch(await list.innerText(), /default/);
  await page.keyboard.press('Escape');
  await list.waitFor({ state: 'detached' });
  assert.equal(await line.evaluate(node => node === document.activeElement), true);
  for (const query of ['?item=record&scope=' + first, '?view=people', '?view=settings', '?view=workspace']) {
    await page.goto(home + query);
    await line.waitFor();
  }
  state.submissions = [];
  await page.getByRole('button', { name: 'All saved' }).waitFor();
  await line.waitFor({ state: 'detached' });
  await page.goto(home);
  await page.waitForResponse('**/api/project-sync');
  assert.equal(await line.count(), 0);
});

test('a phone shows only the icon and the number', chromiumTest, async t => {
  const { page, line } = await panel(t, { size: [320, 640], submissions: Array.from({ length: 12 }, (_, i) => comment('Note ' + i)) });
  await page.goto(home);
  await line.waitFor();
  assert.equal(await line.innerText(), '12');
  assert.equal(await page.evaluate(() => document.querySelector('.top').scrollWidth), 320);
});

test('a discarded edit can be taken back, then stays as a draft on its record', chromiumTest, async t => {
  const { page, state, line, list } = await panel(t, { submissions: [comment('Keep my words')] });
  await page.clock.install();
  await page.goto(home);
  await line.click();
  const discard = list.getByRole('button', { name: 'Discard' });
  await discard.press('Enter');
  const undo = list.getByRole('button', { name: 'Undo' });
  assert.equal(await undo.evaluate(node => node === document.activeElement), true);
  await undo.press('Enter');
  assert.equal(await discard.evaluate(node => node === document.activeElement), true);
  await page.clock.runFor(10_000);
  assert.deepEqual(state.posts, []);

  await discard.click();
  await page.clock.runFor(5_000);
  await page.goto(home);
  await line.click();
  assert.deepEqual([state.posts, await drafts(page)], [[], []], 'leaving early keeps the edit');

  state.stopped = true;
  await discard.click();
  await page.clock.runFor(7_000);
  await list.getByText('Could not discard it. The edit is still here.').waitFor();
  assert.equal(state.submissions.length, 1);

  state.stopped = false;
  await discard.click();
  await page.clock.runFor(7_000);
  await page.waitForFunction(() => !document.querySelector('.unsaved-list li'));
  assert.deepEqual(state.posts.map(post => post.action), ['dismiss']);
  await page.goto(home + '?item=record&scope=' + first);
  await page.getByText('Recover a draft').click();
  await page.locator('footer .recovery button').click();
  assert.equal(await page.getByRole('textbox', { name: 'Comment' }).inputValue(), 'Keep my words');
});

test('an edit that cannot be kept as a draft is not discarded', chromiumTest, async t => {
  const { page, state, line, list } = await panel(t, { submissions: [comment('No room for this')] });
  await page.clock.install();
  await page.goto(home);
  await line.click();
  await page.evaluate(() => { Storage.prototype.setItem = () => { throw new DOMException('Full', 'QuotaExceededError'); }; });
  await list.getByRole('button', { name: 'Discard' }).click();
  await page.clock.runFor(7_000);
  await list.getByText('Could not discard it. The edit is still here.').waitFor();
  assert.deepEqual(state.posts, []);
});

test('a chosen status resends the whole edit and keeps its original comparison', chromiumTest, async t => {
  const { page, state, line, list } = await panel(t, { submissions: [entry('blocked',
    { changes: { status: 'Planned', description: 'My text' }, before: { status: 'Backlog', description: 'Older team text' } },
    { status: 400, reason: 'status', error: 'Choose a status.' })] });
  await page.goto(home);
  await line.click();
  await list.getByRole('combobox', { name: 'Choose status' }).click();
  await page.getByRole('option', { name: 'In progress' }).click();
  await list.getByText('is waiting to send').waitFor();
  const [submit, dismiss] = state.posts;
  assert.deepEqual([submit.change.changes, submit.change.before], [
    { status: 'In progress', description: 'My text' }, { status: 'To do', description: 'Older team text' }]);
  assert.equal(dismiss.action, 'dismiss');
});

test('editing again reopens the text and keeps the draft it replaces', chromiumTest, async t => {
  const { page, state, line, list } = await panel(t, { submissions: [
    comment('Refused words', { status: 400, reason: 'invalid', error: 'This change may contain credentials. Remove them before sharing.' })] });
  await page.goto(home + '?item=record&scope=' + first);
  const input = page.getByRole('textbox', { name: 'Comment' });
  await input.fill('Words in progress');
  page.on('dialog', dialog => dialog.accept());
  await line.click();
  await Promise.all([page.waitForEvent('load'), list.getByRole('button', { name: 'Edit again' }).click()]);
  await page.waitForFunction(() => document.querySelector('footer textarea')?.value === 'Refused words');
  assert.deepEqual(state.submissions, []);
  assert.ok((await drafts(page)).some(draft => draft.privateCopy && draft.values.text === 'Words in progress'));
});

test('editing again keeps a copy when the reader stays on the page', chromiumTest, async t => {
  const { page, line, list } = await panel(t, { submissions: [
    entry('blocked', { changes: { description: 'Refused words' }, before: { description: 'Team text' } }, { status: 400, reason: 'invalid', error: 'This change may contain credentials.' })] });
  await page.goto(home + '?item=record&scope=' + first);
  await page.getByRole('textbox', { name: 'Comment' }).fill('Not sent yet');
  await line.click();
  const asked = page.waitForEvent('dialog');
  await list.getByRole('button', { name: 'Edit again' }).click();
  await (await asked).dismiss();
  await page.keyboard.press('Escape');
  await page.getByRole('textbox', { name: 'Title' }).fill('Another title');
  assert.ok((await drafts(page)).some(draft => draft.values.description === 'Refused words'));
});

test('a refused new record follows its project through a merge', chromiumTest, async t => {
  const old = 'team:' + first + ':p-0000000000';
  const { page, data, line, list } = await panel(t, { submissions: [
    entry('blocked', { action: 'create', uuid: 'new', project: old, kind: 'task', title: 'Number the pages' }, { status: 409, reason: 'access', error: 'Changed.' })] });
  data.projectAliases[old] = projectId(first);
  await page.clock.install();
  await page.goto(home);
  await line.click();
  await list.getByRole('button', { name: 'Retry' }).waitFor();
  await list.getByRole('button', { name: 'Discard' }).click();
  await page.clock.runFor(7_000);
  await page.waitForFunction(() => !document.querySelector('.unsaved-list li'));
  await page.goto(home + '?project=' + projectId(first));
  await page.getByText('Recover a draft').waitFor();
});

test('editing a refused move again starts from the team record, not from a private copy', chromiumTest, async t => {
  const [from, to] = [projectId(first), 'team:' + first + ':p-1111111111'];
  const { page, data, line, list } = await panel(t, { submissions: [
    entry('blocked', { changes: { project: to }, before: { project: 'team:' + first + ':p-2222222222' } }, { status: 409, reason: 'moved', error: 'Moved.' })] });
  data.projects.push({ id: to, name: 'Essays', scope: first, shared: true });
  Object.assign(data.items[0], { shared: false, teamCopy: true, teamProject: from, project: 'personal' });
  await page.goto(home);
  await line.click();
  await Promise.all([page.waitForURL(/shared=1/), list.getByRole('button', { name: 'Edit again' }).click()]);
  const [draft] = await drafts(page);
  assert.deepEqual([draft.values, draft.before], [{ project: to }, { project: from }]);
});

test('a refused logo of a merged project is chosen again on the project page', chromiumTest, async t => {
  const old = 'team:' + first + ':p-0000000000';
  const { page, data, line, list } = await panel(t, { submissions: [
    entry('blocked', { action: 'logo', uuid: 'logo', project: old }, { status: 409, reason: 'access', error: 'Changed.' })] });
  data.projectAliases[old] = projectId(first);
  await page.goto(home);
  await line.click();
  assert.deepEqual(await list.locator('.remedies > *').allInnerTexts(), ['Open project', 'Discard']);
});

test('edits the panel cannot take are named without calling the panel stopped', chromiumTest, async t => {
  const { page, state, line, list } = await panel(t);
  state.refusing = true;
  await page.goto(home + '?item=record&scope=' + first);
  await page.getByRole('textbox', { name: 'Comment' }).fill('Held here');
  await page.getByRole('button', { name: 'Comment' }).click();
  await page.getByRole('button', { name: 'Edits aren’t sending' }).click();
  assert.match(await list.innerText(), /1 edit is kept on this device[^]*Held here/);
  state.refusing = false;
  await page.waitForFunction(() => document.querySelector('.unsaved')?.getAttribute('aria-label') === 'Sending…');
  state.submissions = [];
  await line.waitFor({ state: 'detached' });
});

test('choosing the team version keeps the writer’s version as a draft', chromiumTest, async t => {
  const { page, state, line, list } = await panel(t, { submissions: [entry('conflict',
    { changes: { status: 'Done', description: 'My text' }, before: { status: 'Backlog', description: 'Older' } },
    { status: 409, error: 'Review the fields.', conflicts: { status: 'Paused', description: 'Team text' } })] });
  await page.goto(home);
  assert.equal(await line.getAttribute('aria-label'), '1 edit needs your choice');
  await line.click();
  await list.getByRole('group', { name: 'Status' }).getByRole('radio', { name: /Yours/ }).check();
  await page.keyboard.press('Escape');
  await line.click();
  assert.equal(await list.getByRole('radio', { name: /Yours/ }).first().isChecked(), true);
  await list.getByRole('group', { name: 'Description' }).getByRole('radio', { name: /Team/ }).check();
  await list.getByRole('button', { name: 'Save choices' }).click();
  await list.getByText('is waiting to send').waitFor();
  assert.deepEqual([state.posts[0].change.changes, state.posts[0].change.before], [{ status: 'Done' }, { status: 'Paused' }]);
  assert.ok((await drafts(page)).some(draft => draft.privateCopy && draft.values.description === 'My text'));
});

test('retry is offered only while the connection that sent the edit is still in use', chromiumTest, async t => {
  const { page, state, data, line, list } = await panel(t, { submissions: [comment('Sent too early')] });
  const buttons = () => list.locator('.remedies > *').allInnerTexts();
  const open = async () => { await page.goto(home); await line.click(); await list.waitFor(); };
  await open();
  assert.deepEqual(await buttons(), ['Retry', 'Discard']);
  data.workspaces[first].version = 'v2';
  await open();
  assert.deepEqual(await buttons(), ['Edit again', 'Discard']);
  data.workspaces[first].readOnly = true;
  await open();
  assert.deepEqual(await buttons(), ['Open Workspace', 'Discard']);
  Object.assign(data.workspaces[first], { version: 'v1', readOnly: false });
  data.items = [];
  await open();
  assert.deepEqual(await buttons(), ['Discard']);
  assert.match(await list.innerText(), /no longer in the workspace/);
  assert.equal(state.submissions.length, 1);
});

test('held edits and workspace problems are named once, with workspace names only when several are connected', chromiumTest, async t => {
  const waiting = scope => entry('pending', { action: 'comment', text: 'Later', id: 'c' }, undefined, scope);
  const { page, state, data, line, list } = await panel(t, { connected: [first, second], submissions: [waiting(first), waiting(second)] });
  for (const item of data.items) item.title = 'Verify every renewal notice before the first one goes out to the readers of the printed edition';
  await page.goto(home);
  await page.waitForResponse('**/api/project-sync');
  assert.equal(await line.count(), 0, 'an edit on its way needs no line');
  state.workspaces = { [first]: { state: 'offline', changedAt: 1 }, [second]: { state: 'offline', changedAt: 1 } };
  await page.getByRole('button', { name: 'Offline · 2 waiting' }).click();
  assert.match(await list.innerText(), /You’re offline/);
  const place = list.getByText('Field', { exact: true });
  assert.ok(await place.evaluate(node => {
    const { left, top } = node.getBoundingClientRect();
    return document.elementFromPoint(left + 2, top + 2) === node;
  }));
  state.workspaces = { [first]: { state: 'offline', changedAt: 2 }, [second]: { state: 'current', changedAt: 2 } };
  await page.getByRole('button', { name: 'Offline · 1 waiting' }).waitFor();
  state.workspaces = { [first]: { state: 'current', changedAt: 2 }, [second]: { state: 'blocked', changedAt: 2 } };
  await list.getByText('The Field workspace stopped syncing').waitFor();
  assert.equal(await line.getAttribute('aria-label'), 'Sync stopped');
  state.damaged = [second];
  await list.getByText('Some unsent edits can’t be read').waitFor();
  assert.equal(await line.getAttribute('aria-label'), 'Unreadable edits');
  state.damaged = [];
  state.workspaces = {};
  state.submissions = [waiting('c'.repeat(64))];
  await list.getByText('An edit has no connected workspace').waitFor();
  state.stopped = true;
  await list.getByText('Oner isn’t running').waitFor();
});
