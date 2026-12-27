import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { openToday } from './today.mjs';

const chromium = process.env.PLAYWRIGHT_CORE && createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE).chromium;
const home = mkdtempSync(join(tmpdir(), 'oner-project-history-'));
Object.assign(process.env, { HOME: home, ONER_WORKSPACE: join(home, 'workspace') });
after(() => rmSync(home, { recursive: true, force: true }));

async function desk(t, port) {
  const app = await openToday(t, chromium, port), { page, projects, garden } = app;
  await page.addInitScript(() => localStorage.setItem('oner:side', '260'));
  const button = name => page.getByRole('button', { name, exact: true });
  const menu = async (id, ...path) => {
    await page.locator(`.o-left :is([data-project="${id}"],[data-group="${id}"])`).click({ button: 'right' });
    for (const name of path) await page.getByRole('menuitem', { name, exact: true }).click();
  };
  const travel = async (direction = 'Undo') => {
    await button(direction).click();
    await button(direction === 'Undo' ? 'Redo' : 'Undo').waitFor();
  };
  return { ...app, button, menu, travel, saved: () => projects().projects.find(p => p.id === garden) };
}

test('Undo changes just the project fields saved together, preserving other edits and refusing a newer name', { skip: !chromium }, async t => {
  const { page, open, garden, button, saved, travel, write, lost } = await desk(t, 17831);
  await open('/project/' + garden);
  await button('Project settings').click();
  await page.getByRole('textbox', { name: 'Name', exact: true }).fill('Orchard');
  await button('Save changes').click();
  await button('Undo').waitFor();
  write({ action: 'project', operation: crypto.randomUUID(), id: garden, description: 'Fruit trees' });
  await lost();
  await button('Undo').click();
  await page.locator('.o-toast[role=alert] button', { hasText: 'Undo' }).waitFor();
  assert.equal(saved().name, 'Orchard');
  await travel();
  assert.deepEqual([saved().name, saved().description], ['Garden', 'Fruit trees']);
  await travel('Redo');
  assert.deepEqual([saved().name, saved().description], ['Orchard', 'Fruit trees']);
  write({ action: 'project', operation: crypto.randomUUID(), id: garden, name: 'From another tab' });
  await button('Undo').click();
  await page.locator('.o-toast[role=alert]').waitFor();
  assert.equal(saved().name, 'From another tab');
  assert.equal(await button('Redo').count(), 0);
});

test('a link, an explanation, a normalized repository and its role use one stack', { skip: !chromium }, async t => {
  const { page, open, garden, saved, button, until, write } = await desk(t, 17832);
  const { id } = write({ action: 'project', operation: crypto.randomUUID(), name: 'Seeds' });
  await open('/project/' + garden);
  await button('Linked projects').click();
  await button('Add a project it uses').click();
  const find = page.getByRole('searchbox', { name: 'Find a project' });
  await find.fill('Seeds');
  await find.press('Enter');
  const note = page.getByRole('textbox', { name: 'What Seeds is for here' });
  await note.fill('Order supplies');
  await note.press('Enter');
  await note.waitFor({ state: 'hidden' });
  await page.keyboard.press('Escape');
  await button('Add a repository').click();
  await page.getByRole('textbox', { name: 'Repository' }).fill('git@github.com:Acme/Garden.git');
  await button('Save').click();
  await button('Edit github.com/acme/garden').click();
  await page.getByRole('textbox', { name: 'What it holds' }).fill('Tools');
  await button('Save').click();
  await page.getByRole('link', { name: 'garden Tools' }).waitFor();
  const undo = () => page.keyboard.press('Control+z');
  await undo();
  await until(() => saved().links[0]?.role === undefined);
  await undo();
  await undo();
  await until(() => !saved().usesFor?.[id]);
  assert.deepEqual([saved().related, saved().links], [[id], []]);
  await undo();
  await until(() => !saved().related);
  for (let i = 0; i < 4; i++) await page.keyboard.press('Control+Shift+z');
  await until(() => saved().links[0]?.role === 'Tools');
  assert.deepEqual(saved().usesFor, { [id]: 'Order supplies' });
});

test('Redo restores More, the order and the same named group; a partial restoration retries without duplicating it', { skip: !chromium }, async t => {
  const { page, open, garden, saved, menu, travel, button, projects, write } = await desk(t, 17833);
  write({ action: 'order', order: { [garden]: 1, personal: 2 } });
  await open();
  await menu(garden, 'Move down');
  await travel();
  assert.equal(projects().order[garden], 1);
  await travel('Redo');
  assert.ok(projects().order[garden] > 2);
  await menu(garden, 'Keep under More');
  await travel();
  await travel('Redo');
  assert.equal(projects().order[garden], 'more');
  await travel();
  await menu(garden, 'Move to group', 'New group');
  const settings = page.getByRole('dialog', { name: 'Group settings' });
  await settings.getByLabel('Group name').fill('Plants');
  await settings.getByLabel('What these projects are for').fill('Grow flowers');
  await button('Save changes').click();
  await settings.getByRole('button', { name: 'Save changes', disabled: true }).waitFor();
  await page.keyboard.press('Escape');
  const group = () => projects().groups.find(g => g.name === 'Plants');
  const original = group(), ranks = projects().order;
  await travel();
  assert.equal(saved().group, undefined);
  await travel('Redo');
  assert.deepEqual([saved().group, group(), projects().order], [original.id, original, ranks]);
  await menu(original.id, 'Group settings');
  await button('Add a rule').click();
  await settings.getByLabel('Rule', { exact: true }).fill('Water first');
  await button('Save').click();
  await settings.getByText('Water first').waitFor();
  const rules = group().rules;
  await travel();
  assert.deepEqual(group().rules, {});
  await travel('Redo');
  await settings.getByText('Water first').waitFor();
  await button('Delete group').click();
  await button('Delete').click();
  await page.getByText('Group deleted', { exact: true }).waitFor();
  let refuse = true;
  await page.route('**/api/projects', route => {
    if (!refuse || !route.request().postDataJSON()?.rules) return route.fallback();
    refuse = false;
    return route.abort();
  });
  await button('Undo').click();
  await page.locator('.o-toast[role=alert]', { hasText: 'Only a part' }).waitFor();
  assert.deepEqual(group().rules, {});
  await travel();
  assert.deepEqual([group(), saved().group, projects().order], [{ ...original, rules }, original.id, ranks]);
  await travel('Redo');
  assert.equal(group(), undefined);
  await travel();
  write({ action: 'regroup', operation: crypto.randomUUID(), project: 'personal', group: original.id });
  await button('Redo').click();
  await page.locator('.o-toast[role=alert]').waitFor();
  assert.equal(group().id, original.id, 'Redo did not delete a group someone else put a project in');
});

test('a refused rank after a successful move leaves only the new membership to undo and redo', { skip: !chromium }, async t => {
  const { page, open, garden, saved, menu, travel, projects, write } = await desk(t, 17834);
  const { id } = write({ action: 'group', operation: crypto.randomUUID(), name: 'Nursery' });
  write({ action: 'order', order: { [garden]: 1, [id]: 2 } });
  const ranks = projects().order;
  await open();
  await page.route('**/api/projects', route => route.request().postDataJSON()?.action === 'order' ? route.abort() : route.fallback());
  await menu(garden, 'Move to group', 'Nursery');
  await page.locator('.o-toast[role=alert]', { hasText: 'Only a part' }).waitFor();
  assert.equal(saved().group, id);
  await travel();
  assert.equal(saved().group, undefined);
  await travel('Redo');
  assert.deepEqual([saved().group, projects().order], [id, ranks]);
});

test('a Cloud rule keeps its roles; a change to those roles in the workspace blocks Undo', { skip: !chromium }, async t => {
  const { page, open, button, travel } = await desk(t, 17835);
  const scope = 'b'.repeat(64), id = `team:${scope}:p-1234567890`;
  const data = { cloud: 'signed_in', me: 'Alex', projects: [{ id, name: 'Plots', scope, shared: true }], items: [], people: [], projectAliases: {},
    workspaces: { [scope]: { name: 'Farm', version: 'test', writer: 'Alex', people: ['Alex'], avatars: {} } } };
  const original = { text: 'Check soil', roles: ['gardener', 'owner'], mandatory: false, when: 'Before planting' };
  let rule = original;
  await page.route(url => url.pathname === '/api/projects', route => {
    const body = route.request().postDataJSON();
    if (!body) return route.fulfill({ json: data });
    rule = body.rules.soil;
    return route.fulfill({ json: { id } });
  });
  await page.route('**/api/workspace?*', route => route.fulfill({ json: { repos: [], tasks: [], rules: [{ key: 'soil', ...rule }] } }));
  await open('/?project=' + id);
  await page.getByRole('button', { name: /^Rules for agents ?1$/ }).click();
  await page.getByRole('button', { name: /Check soil/ }).click();
  await page.getByLabel('Rule', { exact: true }).fill('Test moisture');
  await button('Save').click();
  await travel();
  assert.deepEqual(rule, original);
  await travel('Redo');
  assert.deepEqual(rule, { ...original, text: 'Test moisture' });
  rule.roles = ['owner'];
  await button('Undo').click();
  await page.locator('.o-toast[role=alert]').waitFor();
  assert.deepEqual(rule.roles, ['owner']);
});
