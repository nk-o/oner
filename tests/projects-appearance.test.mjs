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
    if (path === '/api/project-sync') return route.fulfill({ json: { workspaces: {}, submissions: [], damaged: [] } });
    return route.abort();
  });
  return page;
}

const origin = 'http://127.0.0.1/projects';

test('Projects separates task artwork from imported status and keeps the editor on screen', chromiumTest, async t => {
  const items = ['In Progress', 'Todo', 'To do', 'Completed', 'Cancelled', 'Snoozed', 'help', 'Custom'].map((status, i) => ({
    id: 'Q-' + i, uuid: 'sample-' + i, project: 'personal', status, kind: 'task', bucket: 'work',
    title: ['Verify renewal', 'Preview receipt'][i] ?? 'Sample ' + i,
    description: 'Select this text', comments: [], plan: 'Now',
  }));
  const page = await projectsPage(t, {
    items, projects: [{ id: 'personal', name: 'Studio' }], people: [], workspaces: {}, projectAliases: {},
  });
  await page.goto(origin);
  const rows = page.locator('main .row');
  await rows.first().waitFor();
  await page.evaluate(() => document.fonts.ready);
  assert.deepEqual(await rows.allInnerTexts(), ['Sample 6', 'Verify renewal']);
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
});

test('work that waits on a person leads its project and keeps its own icon', chromiumTest, async t => {
  const items = ['In progress', 'In review', 'Done', 'Needs decision', 'Awaiting release'].map((status, i) => ({
    id: 'Q-' + i, uuid: 'sample-' + i, project: 'personal', status, kind: 'task', bucket: 'work',
    title: status + ' task', description: '', comments: [], plan: 'Now',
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

test('a pending status edit keeps the imported precondition and submits only canonical labels', chromiumTest, async t => {
  const scope = 'a'.repeat(64);
  const project = 'team:' + scope + ':p-aaaaaaaaaa';
  const page = await projectsPage(t, {
    items: [{ id: 'Q-1', uuid: 'sample', project, scope, shared: true, title: 'Verify renewal',
      description: '', status: 'In Progress', kind: 'task', bucket: 'work', comments: [] }],
    projects: [{ id: project, scope, shared: true, name: 'Studio' }], projectAliases: {}, people: [],
    workspaces: { [scope]: { name: 'Studio', version: 'test', writer: 'Alex', people: ['Alex'], avatars: {} } },
  });
  const edits = [];
  await page.route('**/api/project-sync', route => {
    const change = route.request().postDataJSON()?.change;
    if (!change) return route.fallback();
    edits.push([change.before.status, change.changes.status]);
    return route.fulfill({ json: { body: change, id: change.operation, operation: change.operation,
      scope, state: 'pending', action: 'edit', uuid: 'sample' } });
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
  await page.getByText('Submitted', { exact: true }).waitFor();
  await select('In progress');
  await Promise.all([
    page.waitForResponse(response => response.url().endsWith('/api/project-sync') && response.request().postDataJSON()?.change),
    save.click(),
  ]);
  assert.deepEqual(edits, [['In Progress', 'Paused'], ['Paused', 'In progress']]);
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
  return { primary, data: { projects, workspaces, items, people: ['Rae', 'Sam'], projectAliases: {} } };
}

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
  await page.getByText('Shared with your team · Previous images stay in Git history.', { exact: true }).waitFor();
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

  delete data.workspaces[primary.scope].writer;
  await page.goto(origin + '?project=' + primary.id);
  await page.getByRole('textbox', { name: 'Quick input' }).fill('Review the receipt');
  await page.getByRole('button', { name: 'Create', exact: true }).click();
  await page.getByLabel('What name should your team see on your edits and comments?').waitFor();
});

test('Projects distinguishes matching projects and people across connected workspaces', chromiumTest, async t => {
  const { primary, data } = workspaceLabelsFixture(true);
  const page = await projectsPage(t, data);
  await page.goto(origin + '?item=sample&scope=' + primary.scope);
  const crumb = page.locator('.crumbs a');
  await crumb.waitFor();
  assert.equal(await crumb.locator('span').last().textContent(), 'Studio · default');
  await page.getByRole('button', { name: 'Refresh default' }).waitFor();
  await page.getByText('Share with default as Alex', { exact: true }).waitFor();

  await page.goto(origin + '?view=projects');
  const projects = page.locator('main .row');
  await projects.first().waitFor();
  assert.deepEqual(await projects.locator('small').allTextContents(), ['default', 'Field']);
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
