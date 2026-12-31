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
  const { page, open, garden, saved, menu, travel, button, projects, until, write } = await desk(t, 17833);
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
  // The page shows the rule before it is saved.
  await until(() => Object.keys(group().rules).length);
  const rules = group().rules;
  await travel();
  assert.deepEqual(group().rules, {});
  await travel('Redo');
  await settings.getByText('Water first').waitFor();
  await button('Delete group').click();
  await button('Delete').click();
  await page.getByText('Group deleted', { exact: true }).waitFor();
  let refuse = true, lost = true, guard;
  await page.route('**/api/projects', route => {
    const body = route.request().postDataJSON();
    if (body?.remove) guard = body.before;
    if (lost && body?.action === 'group' && !body.id) {
      lost = false;
      write(body);
      return route.abort();
    }
    if (!refuse || !body?.rules) return route.fallback();
    refuse = false;
    return route.abort();
  });
  await button('Undo').click();
  const retry = page.locator('.o-toast[role=alert] button', { hasText: 'Undo' });
  await retry.click();
  await retry.waitFor();
  assert.deepEqual(group().rules, {});
  await travel();
  assert.deepEqual([group(), saved().group, projects().order], [{ ...original, rules }, original.id, ranks]);
  await menu(original.id, 'Group settings');
  const purpose = settings.getByLabel('What these projects are for');
  await purpose.fill('Not saved yet');
  await button('Redo').click();
  await page.getByText('Save or cancel your changes first.').waitFor();
  assert.equal(await purpose.inputValue(), 'Not saved yet');
  assert.equal(group().description, 'Grow flowers');
  await settings.getByRole('button', { name: 'Cancel' }).click();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Control+Shift+z');
  await button('Undo').waitFor();
  assert.equal(group(), undefined);
  assert.deepEqual(guard, { name: original.name, description: original.description, rules, projects: [garden] });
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

test('Undo of More returns to the saved rank, not the rejected move that was on screen', { skip: !chromium }, async t => {
  const { page, garden, open, menu, slow, held, until, travel, projects, write } = await desk(t, 17836);
  const { id } = write({ action: 'project', operation: crypto.randomUUID(), name: 'Beds' });
  write({ action: 'order', order: { [garden]: 1, [id]: 2 } });
  await open();
  await slow(route => route.abort());
  await menu(garden, 'Move down');
  await until(() => held.release);
  await menu(garden, 'Keep under More');
  held.release();
  await until(() => projects().order[garden] === 'more');
  await page.getByText('Kept under More', { exact: true }).waitFor();
  await travel();
  assert.equal(projects().order[garden], 1);
});

test('an explanation sent during a failed link creates the whole link and Undo removes it', { skip: !chromium }, async t => {
  const { page, garden, open, slow, held, until, saved, button, write } = await desk(t, 17837);
  const { id } = write({ action: 'project', operation: crypto.randomUUID(), name: 'Tools' });
  await slow(route => route.abort());
  await open('/project/' + garden);
  await button('Linked projects').click();
  await button('Add a project it uses').click();
  await page.locator('.o-find input').fill('Tools');
  await page.keyboard.press('Enter');
  await until(() => held.release);
  assert.equal(saved().related, undefined);
  const note = page.locator('.o-write-link input');
  await note.fill('Check tools');
  await note.press('Enter');
  held.release();
  await until(() => saved().usesFor?.[id] === 'Check tools');
  await note.waitFor({ state: 'hidden' });
  await page.keyboard.press('Escape');
  await page.keyboard.press('Control+z');
  await button('Redo').waitFor();
  assert.equal(saved().related, undefined);
});

test('an SSH host and a repository name ending in .git survive adding, editing, removal and replay', { skip: !chromium }, async t => {
  const { page, garden, open, saved, travel, button } = await desk(t, 17838);
  await open('/project/' + garden);
  for (const [raw, key] of [['git@intranet:acme/widget.git', 'intranet/acme/widget'], ['github.com/Acme/Widget.git.git', 'github.com/acme/widget.git']]) {
    await button('Add a repository').click();
    await page.getByLabel('Repository', { exact: true }).fill(raw);
    await button('Save').click();
    await travel();
    assert.deepEqual(saved().links, []);
    await travel('Redo');
    await button('Edit ' + key).click();
    await page.getByLabel('What it holds').fill('Tools');
    await button('Save').click();
    await button('Edit ' + key).click();
    await button('Remove').click();
    await travel();
    assert.deepEqual(saved().links.map(r => [r.title, r.role]), [[key, 'Tools']]);
    await travel('Redo');
  }
});

test('a combined save separates access from Undo, and a failed Cloud refresh cannot leave editable stale guidance', { skip: !chromium }, async t => {
  const { page, open, button, travel } = await desk(t, 17839);
  const scope = 'a'.repeat(64), id = `team:${scope}:p-1234567890`, repo = 'github.com/acme/tools';
  const link = { title: repo, url: 'https://' + repo, role: 'Current role' };
  const project = { id, name: 'Orchard', scope, shared: true, members: null, links: [link] };
  const team = { name: 'Farm', version: 'test', writer: 'Alex', people: ['Alex'], avatars: {}, memberId: 'alex', members: [{ id: 'alex', name: 'Alex' }] };
  const data = { cloud: 'signed_in', me: 'Alex', projects: [project], items: [], people: [], projectAliases: {}, workspaces: { [scope]: team } };
  let access = 0, changed = false, fail = true;
  await page.route(url => url.pathname === '/api/projects', route => {
    const body = route.request().postDataJSON();
    if (!body) return route.fulfill({ json: data });
    if (body.action === 'access') { access++; project.members = ['alex']; }
    if (body.name) project.name = body.name;
    if (body.repos) { changed = true; link.role = body.repos[repo].role; }
    return route.fulfill({ json: { id } });
  });
  await page.route('**/api/workspace?*', route => {
    if (changed && fail) { fail = false; return route.abort(); }
    return route.fulfill({ json: { repos: [{ repo, role: changed ? link.role : 'Stale role' }], tasks: [], rules: [{ key: 'check', text: 'Check tools' }] } });
  });
  await open('/?project=' + id);
  await page.getByRole('button', { name: /^Rules for agents ?1$/ }).waitFor();
  await button('Project settings').click();
  await page.getByRole('textbox', { name: 'Name', exact: true }).fill('Forest');
  await page.getByText('Only me', { exact: true }).click();
  await button('Save changes').click();
  await page.locator('.o-toast', { hasText: /Project name changed.*Access changed/ }).waitFor();
  await travel();
  assert.deepEqual([project.name, project.members, access], ['Orchard', ['alex'], 1]);
  await page.getByText('Undone: Project name changed', { exact: true }).waitFor();
  await button('Edit ' + repo).click();
  await page.getByLabel('What it holds').fill('New role');
  await button('Save').click();
  await page.getByText('Could not read the rules for agents.', { exact: false }).waitFor();
  assert.equal(await page.getByRole('button', { name: /Rules for agents|Edit github.com/ }).count(), 0);
  await travel();
  assert.equal(link.role, 'Current role');
  await button('Edit ' + repo).waitFor();
});

test('a repository of a team names its project in Amp, and each change of it can be undone', { skip: !chromium }, async t => {
  const { page, garden, open, button, travel } = await desk(t, 17843);
  const scope = 'a'.repeat(64), id = `team:${scope}:p-1234567890`, repo = 'github.com/acme/tools', field = page.getByLabel('Project in Amp');
  const project = { id, name: 'Orchard', scope, shared: true, members: null, links: [{ title: repo, url: 'https://' + repo, role: 'Tools' }] };
  const team = { name: 'Farm', version: 'test', writer: 'Alex', people: ['Alex'], avatars: {}, memberId: 'alex', members: [{ id: 'alex', name: 'Alex' }] };
  const said = () => project.links.map(({ role, amp }) => [role, amp]), sent = [], late = [];
  await page.route(url => url.pathname === '/api/projects', route => {
    const body = route.request().postDataJSON();
    if (!body) return route.fulfill({ json: { cloud: 'signed_in', me: 'Alex', projects: [project], items: [], people: [], projectAliases: {}, workspaces: { [scope]: team } } });
    for (const [title, value] of Object.entries(body.repos)) {
      sent.push(value);
      project.links = value ? [{ title, url: 'https://' + title, ...project.links[0], ...value }] : [];
    }
    return route.fulfill({ json: { id } });
  });
  await page.route('**/api/workspace?*', route => route.fulfill({ json: { repos: [...project.links.map(({ title, role, amp }) => ({ repo: title, role, amp })), ...late], tasks: [], rules: [] } }));
  await open('/?project=' + id);
  await button('Edit ' + repo).click();
  await field.fill(' orchard/tools ');
  await button('Save').click();
  await travel();
  assert.deepEqual(said(), [['Tools', '']]);
  await travel('Redo');
  assert.deepEqual(said(), [['Tools', 'orchard/tools']]);
  // What it holds changes alone, so a name given meanwhile by somebody else stays.
  await button('Edit ' + repo).click();
  assert.equal(await field.inputValue(), 'orchard/tools');
  await page.getByLabel('What it holds').fill('All tools');
  await button('Save').click();
  await travel();
  assert.deepEqual(sent.slice(-2), [{ role: 'All tools' }, { role: 'Tools' }]);
  await button('Edit ' + repo).click();
  await button('Remove').click();
  await travel();
  assert.deepEqual(said(), [['Tools', 'orchard/tools']]);
  // Somebody else changes one line while the form is open, and only the other one is saved.
  const role = page.getByLabel('What it holds'), theirs = change => { Object.assign(project.links[0], change); return page.evaluate(() => dispatchEvent(new Event('focus'))); };
  await button('Edit ' + repo).click();
  await theirs({ role: 'Spades' });
  await field.fill('orchard/spades');
  await button('Save').click();
  await role.waitFor({ state: 'detached' });
  assert.deepEqual([sent.at(-1), said()], [{ amp: 'orchard/spades' }, [['Spades', 'orchard/spades']]]);
  await button('Edit ' + repo).click();
  await theirs({ amp: 'orchard/hoes' });
  await role.fill('Hoes');
  await button('Save').click();
  await role.waitFor({ state: 'detached' });
  assert.deepEqual([sent.at(-1), said()], [{ role: 'Hoes' }, [['Hoes', 'orchard/hoes']]]);
  // Undo of an addition takes nothing away that somebody else gave it since.
  await button('Edit ' + repo).click();
  await button('Remove').click();
  await button('Undo').waitFor();
  await button('Add a repository').click();
  const address = page.getByLabel('Repository', { exact: true });
  await address.fill(repo);
  await button('Save').click();
  await address.waitFor({ state: 'detached' });
  await page.getByText('Repository added', { exact: true }).waitFor();
  await theirs({ amp: 'orchard/seeds' });
  await button('Undo').click();
  await page.getByText('The projects changed meanwhile.').waitFor();
  assert.deepEqual(said().map(([, amp]) => amp), ['orchard/seeds']);
  // Start knows no other hosts, so what was typed for Amp stays out until the address is one of GitHub again.
  await button('Add a repository').click();
  await field.fill('orchard/x');
  await address.fill('gitlab.com/acme/seeds');
  assert.deepEqual([await field.isDisabled(), await field.inputValue()], [true, '']);
  await address.fill('www.github.com/acme/seeds');
  assert.equal(await field.inputValue(), 'orchard/x');
  await address.fill('gitlab.com/acme/seeds');
  await button('Save').click();
  await address.waitFor({ state: 'detached' });
  assert.deepEqual(sent.at(-1), {});
  // The details may know a repository before the list does, and one without a name in Amp.
  late.push({ repo: 'github.com/acme/late', role: '' });
  await open('/?project=' + id);
  await button('Edit github.com/acme/late').click();
  assert.equal(await field.inputValue(), '');
  // A task of this computer goes to no agent elsewhere.
  await page.unrouteAll();
  await open('/project/' + garden);
  await button('Add a repository').click();
  await address.waitFor();
  assert.equal(await field.count(), 0);
});
