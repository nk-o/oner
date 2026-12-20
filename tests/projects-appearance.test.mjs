import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';

const chromiumTest = {
  skip: !process.env.PLAYWRIGHT_CORE && 'Set PLAYWRIGHT_CORE to run Chromium',
};

async function projectsPage(t, data) {
  const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE);
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1280, height: 870 } });
  page.setDefaultTimeout(5000);
  await page.route('**/*', route => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/projects') return route.fulfill({ path: 'ui/index.html', contentType: 'text/html' });
    if (['/app.js','/app.css','/markdown.js','/geist.woff2'].includes(path)) return route.fulfill({ path: 'ui' + path });
    if (path === '/api/projects') return route.fulfill({ json: data });
    return route.abort();
  });
  return page;
}

const origin = 'http://127.0.0.1/projects';

test('Projects separates task artwork from status and keeps the editor on screen', chromiumTest, async t => {
  const items = ['In progress', 'To do', 'To do', 'Done', 'Canceled', 'Paused', 'Needs decision', 'Custom'].map((status, i) => ({
    id: 'Q-' + i, uuid: 'sample-' + i, project: 'personal', status, kind: 'task', bucket: 'work',
    title: ['Verify renewal', 'Preview receipt'][i] ?? 'Sample ' + i,
    description: 'Select this text', comments: [], plan: 'Now',
    priority: [{ value: 1, name: 'Urgent' }, { value: 2, name: 'High' }, { value: 3, name: 'Medium' }][i] ?? null,
  }));
  const page = await projectsPage(t, {
    items, projects: [{ id: 'personal', name: 'Studio' }], people: [], workspaces: {}, projectAliases: {},
  });
  await page.goto(origin);
  const rows = page.locator('main .row');
  await rows.first().waitFor();
  await page.evaluate(() => document.fonts.ready);
  assert.deepEqual(await rows.allInnerTexts(), ['Sample 6', 'Verify renewal\nUrgent']);
  const verify = rows.nth(1);
  assert.equal(await verify.locator('.badge').getAttribute('aria-label'), 'Check');
  assert.equal(await verify.locator('svg.status-icon').getAttribute('aria-label'), 'In progress');
  assert.equal((await verify.locator('svg.status-icon').boundingBox()).width, 21);
  assert.equal(await verify.locator('.status-icon path').first().getAttribute('fill'), '#287BFA');
  assert.equal((await verify.boundingBox()).width, 580);
  assert.equal((await page.locator('footer form').boundingBox()).height, 55);
  await page.locator('.more').click();
  assert.equal(await rows.count(), 6);
  assert.deepEqual(await rows.locator('svg.status-icon').evaluateAll(nodes => nodes.map(n => n.getAttribute('aria-label'))),
    ['Needs decision', 'In progress', 'To do', 'To do', 'Paused']);
  assert.equal(await rows.nth(2).locator('.status-icon path').first().getAttribute('fill'), '#F38A19');
  assert.equal(await rows.last().locator('.status-icon').getAttribute('aria-label'), 'Custom');
  await rows.first().focus();
  await page.keyboard.press('Tab');
  assert.match(await page.getByRole('tooltip').innerText(), /In progress/);
  await page.keyboard.press('Enter');
  const picker = page.getByRole('combobox', { name: 'Status' });
  await picker.click();
  await page.getByRole('option').first().waitFor();
  assert.deepEqual(await page.getByRole('option').allInnerTexts(),
    ['To do', 'In progress', 'In review', 'Paused', 'Needs decision', 'Done', 'Backlog', 'Canceled', 'Duplicate']);
  await page.keyboard.press('Escape');
  await page.setViewportSize({ width: 360, height: 760 });
  await page.reload();
  await page.locator('.ProseMirror').first().click();
  await page.keyboard.press('ControlOrMeta+a');
  const bar = page.getByRole('toolbar');
  const rect = await bar.boundingBox();
  assert.ok(rect.x >= 0 && rect.x + rect.width <= 360);
  assert.equal(await bar.locator('button svg').count(), 7);
  await page.keyboard.press('Alt+F10');
  await page.keyboard.press('Enter');
  await page.getByRole('menuitem', {name:'Paragraph'}).waitFor();
  await page.keyboard.press('Escape');
  assert.ok(await bar.isVisible());
  await page.goto(origin + '?project=personal&bucket=completed');
  await rows.first().waitFor();
  assert.deepEqual(await rows.locator('svg.status-icon').evaluateAll(nodes => nodes.map(n => n.getAttribute('aria-label'))), ['Done', 'Canceled']);
  await page.goto(origin + '?view=people');
  await page.getByRole('button', { name: 'Status', exact: true }).click();
  await page.getByRole('button', { name: 'To do', exact: true }).click();
  assert.equal(await rows.count(), 2);
  assert.match(await rows.filter({ hasText: 'Preview receipt' }).innerText(), /High/);
  assert.doesNotMatch(await rows.filter({ hasText: 'Sample 2' }).innerText(), /Medium/);
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto(origin + '?item=sample-2');
  const priority = page.locator('.metadata').getByRole('combobox', { name: 'Priority', exact: true });
  assert.match(await priority.innerText(), /Medium/);
  await priority.click();
  await page.getByRole('option').first().waitFor();
  assert.deepEqual(await page.getByRole('option').allInnerTexts(), ['None', 'Urgent', 'High', 'Medium', 'Low']);
});

test('work that waits on a person leads its project and keeps its own icon', chromiumTest, async t => {
  const items = ['In progress', 'In review', 'Done', 'Needs decision', 'Awaiting release'].map((status, i) => ({
    id: 'Q-' + i, uuid: 'sample-' + i, project: 'personal', status, kind: 'task', bucket: 'work',
    title: status + ' task', description: '', comments: [], plan: 'Now',
    priority: i === 4 ? { value: 2, name: 'High' } : i === 0 ? { value: 0, name: 'No priority' } : null,
  }));
  const page = await projectsPage(t, {
    items, projects: [{ id: 'personal', name: 'Studio' }], people: [], workspaces: {}, projectAliases: {},
  });
  await page.goto(origin);
  const rows = page.locator('main .row');
  await rows.first().waitFor();
  assert.deepEqual(await rows.allInnerTexts(), ['Needs decision task', 'In review task']);
  await page.goto(origin + '?project=personal');
  await rows.first().waitFor();
  assert.deepEqual(await page.locator('.group h2').allInnerTexts(), ['Needs decision\n1', 'In review\n1', 'Now\n2']);
  assert.deepEqual(await page.locator('.group').nth(2).locator('.row .name > span').allInnerTexts(), ['Awaiting release task', 'In progress task']);
  assert.equal(await page.locator('.status-icon').nth(1).getAttribute('aria-label'), 'In review');
  const icons = await page.locator('svg.status-icon').evaluateAll(nodes => nodes.map(node => node.querySelector('path').getAttribute('fill')));
  assert.equal(new Set(icons).size, 3);
  const unknown = rows.filter({ hasText: 'Awaiting release task' });
  assert.equal(await unknown.locator('.status-icon').getAttribute('aria-label'), 'Awaiting release');
  await unknown.click();
  assert.equal(await page.getByRole('combobox', { name: 'Status' }).innerText(), 'Awaiting release');
  await page.goto(origin + '?item=sample-1');
  const picker = page.getByRole('combobox', { name: 'Status' });
  await picker.waitFor();
  assert.equal(await page.getByRole('button', { name: 'Pause', exact: true }).count(), 0);
  await page.setViewportSize({ width: 360, height: 900 });
  await page.getByText('Details', { exact: true }).click();
  await picker.click();
  await page.getByRole('option', { name: 'Duplicate' }).waitFor();
  assert.ok(await page.locator('.menu .options').evaluate(list => list.scrollHeight <= list.clientHeight));
});

test('subtasks fold into their main task, which counts every level and lists the open ones', chromiumTest, async t => {
  const record = (id, title, extra = {}) => ({ id, uuid: 'u-' + id, title, project: 'personal', kind: 'task', bucket: 'work',
    status: 'To do', assignee: 'Rae', description: '', comments: [], plan: 'Now', ...extra });
  const items = [
    record('S-1', 'Main task'),
    record('S-2', 'Open part', { parentId: 'S-1' }),
    record('S-3', 'Finished part', { parentId: 'S-1', status: 'Done' }),
    record('S-4', 'Deeper part', { parentId: 'S-2' }),
    record('S-5', 'Decision part', { parentId: 'S-1', status: 'Needs decision' }),
    record('S-6', 'Unassigned part', { parentId: 'S-1', assignee: undefined }),
    record('S-7', 'Part for Sam', { parentId: 'S-1', assignee: 'Sam' }),
    record('S-8', 'Closed main', { status: 'Done' }),
    record('S-9', 'Left open', { parentId: 'S-8' }),
    record('S-10', 'Loop one', { parentId: 'S-11' }),
    record('S-11', 'Loop two', { parentId: 'S-10' }),
  ];
  const page = await projectsPage(t, {
    items, projects: [{ id: 'personal', name: 'Studio' }], people: ['Rae', 'Sam'], workspaces: {}, projectAliases: {},
  });
  await page.goto(origin + '?project=personal');
  await page.locator('main .row').first().waitFor();
  assert.deepEqual(await page.locator('main .row .name > span').allInnerTexts(),
    ['Decision part', 'Main task', 'Part for Sam', 'Left open', 'Loop one', 'Loop two']);
  assert.deepEqual(await page.locator('main .row .name small').allInnerTexts(),
    ['Part of Main task', 'Part of Main task', 'Part of Closed main', 'Part of Loop two', 'Part of Loop one']);
  const progress = page.getByRole('button', { name: '1 of 6 subtasks done' });
  assert.equal(await progress.innerText(), '1/6');
  await progress.click();
  const lines = page.locator('.subtasks .option');
  const names = () => lines.evaluateAll(links => links.map(link => link.querySelector('span').textContent));
  assert.deepEqual(await names(), ['Open part, To do', 'Deeper part, To do', 'Decision part, Needs decision',
    'Unassigned part, To do', 'Part for Sam, To do']);
  await page.getByRole('button', { name: '1 done' }).click();
  assert.equal((await names()).at(-1), 'Finished part, Done');
  await lines.first().click();
  await page.waitForURL(/item=u-S-2/);
  await page.goto(origin + '?project=personal');
  await page.locator('main div.row').click({ position: { x: 400, y: 20 } });
  await page.waitForURL(/item=u-S-1/);
});

test('a task page lists its open subtasks, adds more and picks its main task', chromiumTest, async t => {
  const record = (id, title, extra = {}) => ({ id, uuid: 'u-' + id, title, project: 'personal', kind: 'task', bucket: 'work',
    status: 'To do', description: '', comments: [], ...extra });
  const items = [
    record('S-1', 'Main task', { related: ['S-20'] }),
    ...[2, 3, 4, 5, 6, 7].map(n => record('S-' + n, 'Part ' + n, { parentId: 'S-1' })),
    record('S-8', 'Finished part', { parentId: 'S-1', status: 'Done' }),
    record('S-9', 'Deeper part', { parentId: 'S-2' }),
    record('S-10', 'Other task'),
    record('S-11', 'Closed task', { status: 'Done' }),
    record('S-20', 'Linked note'),
    { ...record('S-12', 'Elsewhere'), project: 'other' },
  ];
  const page = await projectsPage(t, {
    items, projects: [{ id: 'personal', name: 'Studio' }, { id: 'other', name: 'Other' }], people: [], workspaces: {}, projectAliases: {},
  });
  const writes = [];
  await page.route('**/api/projects', route => {
    if (route.request().method() !== 'POST') return route.fallback();
    const change = route.request().postDataJSON();
    writes.push(change);
    if (change.action === 'create') items.push(record('S-' + (items.length + 30), change.title, { uuid: change.uuid, parentId: change.parentId }));
    return route.fulfill({ json: { uuid: change.uuid } });
  });
  await page.goto(origin + '?item=u-S-1');
  const section = page.locator('.subtask-list');
  assert.equal(await section.locator('h2').innerText(), 'Subtasks\n1 of 8 done');
  const names = () => section.locator('.row .name > span').allInnerTexts();
  assert.deepEqual(await names(), ['Part 2', 'Part 3', 'Part 4', 'Part 5', 'Part 6']);
  await section.getByRole('button', { name: 'Show 1 more' }).click();
  await section.getByRole('button', { name: '1 done' }).click();
  assert.deepEqual(await names(), ['Part 2', 'Part 3', 'Part 4', 'Part 5', 'Part 6', 'Part 7', 'Finished part']);
  await page.getByText('Related · 1').click();
  assert.deepEqual(await page.locator('details:has(> summary:has-text("Related")) a').allInnerTexts(), ['S-20 · Linked note']);
  await section.getByRole('button', { name: 'Add subtask' }).click();
  const title = section.getByRole('textbox', { name: 'New subtask' });
  await title.fill('Write the tests');
  await title.press('Enter');
  await page.waitForFunction(() => !document.querySelector('.subtask-form input').value);
  assert.ok(await title.evaluate(input => input === document.activeElement));
  assert.deepEqual(writes.map(({ action, project, kind, title, parentId }) => ({ action, project, kind, title, parentId })),
    [{ action: 'create', project: 'personal', kind: 'task', title: 'Write the tests', parentId: 'S-1' }]);

  await page.goto(origin + '?item=u-S-2');
  assert.deepEqual(await page.locator('.crumbs > a').evaluateAll(links => links.map(a => a.lastChild.textContent)), ['Studio', 'Main task']);
  const main = page.getByRole('button', { name: 'Main task', exact: true });
  assert.match(await main.innerText(), /Main task/);
  await main.click();
  const options = await page.locator('.menu .option').allInnerTexts();
  assert.deepEqual(options.slice(0, 2), ['None', 'Main task']);
  for (const hidden of ['Part 2', 'Deeper part', 'Closed task', 'Elsewhere', 'Finished part']) assert.ok(!options.includes(hidden), hidden);
  await page.getByRole('textbox', { name: 'Search Main task' }).fill('other');
  assert.deepEqual(await page.locator('.menu .option').allInnerTexts(), ['Other task']);
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: 'Save details' }).click();
  await page.getByText('Saved on this device', { exact: true }).waitFor();
  const edit = writes.at(-1);
  assert.deepEqual([edit.action, edit.changes, edit.before], ['edit', { parentId: 'S-10' }, { parentId: 'S-1' }]);

  // The first subtask turns the empty state into a list without closing the form.
  await page.goto(origin + '?item=u-S-10');
  await page.getByRole('button', { name: 'Add a subtask' }).click();
  await page.getByRole('textbox', { name: 'New subtask' }).fill('First');
  await page.keyboard.press('Enter');
  await page.locator('.subtask-list .row', { hasText: 'First' }).waitFor();
  assert.ok(await page.getByRole('textbox', { name: 'New subtask' }).evaluate(input => input === document.activeElement));
});

test('a saved team status is the precondition of the next edit', chromiumTest, async t => {
  const scope = 'a'.repeat(64);
  const project = 'team:' + scope + ':p-aaaaaaaaaa';
  const data = {
    items: [{ id: 'Q-1', uuid: 'sample', project, scope, shared: true, title: 'Verify renewal',
      description: '', status: 'In progress', kind: 'task', bucket: 'work', comments: [] }],
    projects: [{ id: project, scope, shared: true, name: 'Studio' }], projectAliases: {}, people: [],
    workspaces: { [scope]: { name: 'Studio', version: 'test', writer: 'Alex', people: ['Alex'], avatars: {} } },
  };
  const page = await projectsPage(t, data);
  const edits = [];
  await page.route('**/api/projects', route => {
    if (route.request().method() !== 'POST') return route.fallback();
    const change = route.request().postDataJSON();
    edits.push([change.before.status, change.changes.status]);
    data.items[0].status = change.changes.status;
    return route.fulfill({ json: { uuid: 'sample', state: 'confirmed' } });
  });
  await page.goto(origin + '?item=sample&scope=' + scope);
  const picker = page.getByRole('combobox', { name: 'Status' });
  const save = page.getByRole('button', { name: 'Save details' });
  const select = async name => {
    await picker.click();
    await page.getByRole('option', { name }).click();
  };
  await select('Paused');
  await select('In progress');
  assert.equal(await save.count(), 0);
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  await page.getByText('Saved in Oner Cloud', { exact: true }).waitFor();
  await select('In progress');
  await save.click();
  await page.getByText('Saved in Oner Cloud', { exact: true }).waitFor();
  assert.deepEqual(edits, [['In progress', 'Paused'], ['Paused', 'In progress']]);
});

function workspaceLabelsFixture(multiple) {
  const first = 'a'.repeat(64);
  const second = 'b'.repeat(64);
  const project = (scope, workspace, name, key) => ({ id: 'team:' + scope + ':p-' + key.repeat(10), scope, shared: true, workspace, name });
  const primary = project(first, 'default', 'Studio', 'a');
  const projects = [primary, project(first, 'default', 'Library', 'c'), { id: 'personal', name: 'Personal' }];
  const workspace = (name, people) => ({ name, version: 'test', writer: 'Alex', people, avatars: {} });
  const workspaces = { [first]: workspace('default', ['Alex', 'Sam']) };
  if (multiple) {
    projects.push(project(second, 'Field', 'Studio ', 'b'));
    workspaces[second] = workspace('Field', ['Alex']);
  } else {
    projects.push({ id: 'local-library', name: 'Library' });
  }
  const items = [{ id: 'Q-1', uuid: 'sample', project: primary.id, scope: first, shared: true, title: 'Verify renewal',
    description: 'Review the receipt.', status: 'In progress', kind: 'task', bucket: 'work', assignee: 'Alex', comments: [] }];
  return { primary, data: { cloud: 'signed_in', projects, workspaces, items, people: ['Rae', 'Sam'], projectAliases: {} } };
}

test('Projects lists team and local projects on one page, and a team project shows its rules for agents', chromiumTest, async t => {
  const { primary, data } = workspaceLabelsFixture(false);
  Object.assign(data.workspaces[primary.scope], { members: [{ id: 'm-1', name: 'Alex' }, { id: 'm-2', name: 'Sam' }], memberId: 'm-1' });
  Object.assign(primary, { members: ['m-1', 'm-2'], description: 'Shared studio work',
    links: [{ title: 'github.com/acme/studio', url: 'https://github.com/acme/studio' }] });
  const page = await projectsPage(t, data);
  const asked = [];
  await page.route('**/api/workspace?*', route => {
    asked.push(new URL(route.request().url()).searchParams.get('project'));
    return route.fulfill({ json: { purpose: '', repos: [{ repo: 'github.com/acme/studio', role: '' }, { repo: 'git@github.com:acme/site.git', role: 'Website' }], tasks: [{ goal: 'Ship the page', repo: 'nk-o/oner', status: 'In progress' }],
      rules: [{ text: 'Ask first', mandatory: false }, { text: 'Run the tests', mandatory: true, roles: ['developer'], when: 'before a pull request' }] } });
  });
  const sections = () => page.locator('main section').evaluateAll(list => list.map(section => [
    section.querySelector('h2').firstChild.textContent,
    ...[...section.querySelectorAll('.list .row')].map(row => row.textContent),
  ]));
  // The Workspace page's old address opens this page.
  await page.goto(origin + '?view=workspace');
  await page.locator('main.directory section').first().waitFor();
  assert.equal(await page.title(), 'Projects · Oner');
  assert.deepEqual(await sections(), [
    ['default', 'SStudio', 'LLibrary'],
    ['On this computer', 'PPersonal', 'LLibrary'],
  ]);
  // Projects reuse a project's task lists: the same title, group headings with a count, and rows.
  assert.deepEqual(await page.locator('main section h2 small').allTextContents(), ['2', '2']);
  const [title, heading] = await Promise.all(['main h1', 'main .group h2'].map(s => page.locator(s).first().evaluate(e => getComputedStyle(e).fontSize)));
  assert.deepEqual([title, heading], ['28px', '18px']);
  await page.getByRole('button', { name: 'Settings and tools' }).click();
  await page.getByRole('menuitem').first().waitFor();
  assert.deepEqual(await page.getByRole('menuitem').allTextContents(), ['Settings', 'Show agent activity']);
  await page.keyboard.press('Escape');

  // A project opens in place from the old address too.
  await page.evaluate(() => { window.stayed = true; });
  await page.getByRole('link', { name: /^Studio/ }).click();
  await page.locator('.info .rule').first().waitFor();
  assert.equal(await page.evaluate(() => window.stayed), true);
  assert.equal(await page.getByRole('button', { name: 'Change access' }).count(), 1);
  assert.deepEqual(asked, [primary.id.split(':').at(-1)]);
  assert.deepEqual(await page.locator('.info .rule').allInnerTexts(),
    ['Required Run the tests\ndeveloper · before a pull request', 'Advice Ask first\nAll roles']);
  await page.getByText('In progress · nk-o/oner', { exact: true }).waitFor();
  // A repository the cloud cannot turn into a link still shows, once.
  assert.deepEqual(await page.locator('.info code').allTextContents(), ['git@github.com:acme/site.git']);

  for (const [cloud, action] of [['signed_out', 'Sign in'], ['expired', 'Sign in again']]) {
    const local = await projectsPage(t, { ...data, cloud, workspaces: {}, projects: data.projects.filter(p => !p.scope) });
    await local.goto(origin + '?view=projects');
    await local.locator('main section').first().waitFor();
    assert.equal(await local.getByRole('link', { name: action, exact: true }).getAttribute('href'), '/?view=settings&section=cloud');
    assert.deepEqual(await local.locator('main section h2').allTextContents(), ['Team projects', 'On this computer2']);
  }
});

test('Projects hides the only workspace name while keeping project and person search', chromiumTest, async t => {
  const { primary, data } = workspaceLabelsFixture(false);
  const page = await projectsPage(t, data);
  await page.goto(origin + '?item=sample&scope=' + primary.scope);
  const crumb = page.locator('.crumbs a');
  await crumb.waitFor();
  assert.equal(await crumb.locator('span').last().textContent(), 'Studio');
  assert.equal(await page.locator('#refresh').getAttribute('aria-label'), 'Refresh team projects');
  await page.getByText('Share with your team as Alex', { exact: true }).waitFor();

  await page.goto(origin + '?project=' + primary.id);
  await page.getByRole('button', { name: 'Add logo' }).click();
  await page.getByText('Shared with default', { exact: true }).waitFor();
  await page.keyboard.press('Escape');
  const picker = page.locator('footer').getByRole('button', { name: 'Project', exact: true });
  await picker.click();
  await page.getByRole('textbox', { name: 'Search Project' }).fill('default');
  const options = page.locator('.menu .option');
  assert.deepEqual(await options.locator('span:not([aria-hidden])').allTextContents(), ['Studio', 'Library · Team']);
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  await page.getByRole('searchbox', { name: 'Search projects' }).fill('default');
  const results = page.locator('#results .row');
  assert.equal(await results.count(), 4);
  assert.doesNotMatch((await results.allTextContents()).join(' '), /default/);

  await page.getByRole('searchbox', { name: 'Search projects' }).fill('Sam');
  assert.deepEqual(await results.locator('small').allTextContents(), ['Personal', 'Team']);

  await page.goto(origin + '?view=people');
  await page.getByRole('heading', { name: 'Team' }).waitFor();
  await page.getByRole('link', { name: 'Alex', exact: true }).click();
  await page.getByRole('heading', { name: 'Alex', exact: true }).waitFor();

});

test('Projects distinguishes matching projects and people across connected workspaces', chromiumTest, async t => {
  const { primary, data } = workspaceLabelsFixture(true);
  const page = await projectsPage(t, data);
  await page.goto(origin + '?item=sample&scope=' + primary.scope);
  const crumb = page.locator('.crumbs a');
  await crumb.waitFor();
  assert.equal(await crumb.locator('span').last().textContent(), 'Studio · default');
  await page.getByRole('button', { name: 'Refresh team projects' }).waitFor();
  await page.getByText('Share with default as Alex', { exact: true }).waitFor();

  await page.goto(origin + '?view=projects');
  const groups = page.locator('main section h2');
  await groups.first().waitFor();
  assert.deepEqual(await groups.evaluateAll(hs => hs.map(h => h.firstChild.textContent)), ['default', 'Field', 'On this computer']);
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  await page.getByRole('searchbox', { name: 'Search projects' }).fill('Alex');
  assert.deepEqual(await page.locator('#results section').filter({ has: page.getByRole('heading', { name: 'People' }) })
    .locator('.row small').allTextContents(), ['default', 'Field']);

  await page.goto(origin + '?person=Alex&scope=' + primary.scope);
  await page.getByRole('heading', { name: 'Alex default' }).waitFor();
  await page.goto(origin + '?view=people');
  await page.getByRole('heading', { name: 'Field', exact: true }).waitFor();
  await page.getByRole('heading', { name: 'default', exact: true }).waitFor();
});
