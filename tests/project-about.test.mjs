import assert from 'node:assert/strict';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { openToday } from './today.mjs';

// Playwright finds its browser under the real home, so it loads before HOME changes.
const chromium = process.env.PLAYWRIGHT_CORE && createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE).chromium;
const home = realpathSync(mkdtempSync(join(tmpdir(), 'oner-project-about-test-')));
Object.assign(process.env, { HOME: home, ONER_WORKSPACE: join(home, 'workspace') });
after(() => rmSync(home, { recursive: true, force: true }));

test('a person arranges projects by hand: a group with a page of its own, what they use, rules and repositories', {
  skip: !process.env.PLAYWRIGHT_CORE && 'Set PLAYWRIGHT_CORE to run Chromium',
}, async t => {
  const { page, open, add, until, write, projects, lost, slow, held } = await openToday(t, chromium, 10100 + process.pid % 160);
  const make = name => write({ action: 'project', operation: crypto.randomUUID(), name }).id;
  const ids = Object.fromEntries(['Gallery', 'Slider', 'Toolkit', 'Player'].map(name => [name, make(name)]));
  const task = (project, title) => write({ action: 'create', uuid: crypto.randomUUID(), project, kind: 'task', title });
  add('Plant tomatoes');
  task(ids.Gallery, 'Crop the photos');
  task(ids.Slider, 'Slow the slides');
  const saved = name => projects().projects.find(p => p.name === name);
  await page.addInitScript(() => localStorage.setItem('oner:side', '260'));
  await open();
  const nav = page.getByRole('navigation', { name: 'Projects' }), toast = page.locator('.o-toast');
  const side = page.getByRole('complementary', { name: 'Details' }), settings = page.getByRole('dialog', { name: 'Group settings' });
  const menu = async (name, ...path) => { await nav.getByRole('link', { name }).click({ button: 'right' }); for (const label of path) await page.getByRole('menuitem', { name: label, exact: true }).click(); };

  // A group starts from the same button as a project, asks for its name at once, and is filled from the menu of a project.
  await page.getByRole('button', { name: 'New project' }).click();
  await page.getByRole('button', { name: 'New group of projects' }).dblclick();
  await settings.getByRole('textbox', { name: 'Group name' }).waitFor();
  assert.equal(await page.evaluate(() => getSelection().toString()), 'New group');
  await page.keyboard.type('Plugins');
  await page.keyboard.press('Enter');
  await settings.getByRole('button', { name: 'Save changes', disabled: true }).waitFor();
  await settings.getByText('Only on this device').waitFor();
  await page.keyboard.press('Escape');
  for (const name of ['Gallery', 'Slider']) await menu(name, 'Move to group', 'Plugins');
  const inside = nav.getByRole('group', { name: 'Plugins' });
  await until(async () => (await inside.getByRole('link').allTextContents()).join() === 'GGallery,SSlider', 'both are in the group');

  // Its name opens the work of its projects and of no other, and the address opens it again.
  await nav.getByRole('link', { name: 'Plugins, 2 projects' }).click();
  await page.getByRole('link', { name: 'Backlog' }).click();
  const rows = async () => (await page.locator('.o-page .o-row a > span').allInnerTexts()).sort().join();
  await until(async () => await rows() === 'Crop the photos,Slow the slides', 'the work of the group');
  assert.match(new URL(page.url()).pathname, /^\/group\/plugins-[a-f0-9]{12}\/backlog$/);
  await page.reload();
  await until(async () => await rows() === 'Crop the photos,Slow the slides', 'the same after a reload');
  assert.equal(await page.title(), 'Plugins · Backlog · Oner');
  // A new task goes to one of its projects.
  await page.getByRole('textbox', { name: 'New record' }).fill('Name the layouts');
  await page.keyboard.press('Enter');
  await until(() => projects().items.some(i => i.title === 'Name the layouts' && [ids.Gallery, ids.Slider].includes(i.project)), 'the task is in the group');

  // A link says what the other project is for, and the other project says who uses it.
  const about = page.locator('.o-flyout');
  const details = async name => { await nav.getByRole('link', { name, exact: true }).click(); await side.locator('.o-ref', { hasText: name }).waitFor(); };
  const linked = () => side.getByRole('button', { name: 'Linked projects' }).click();
  const pick = async () => {
    await linked();
    await about.getByRole('button', { name: 'Add a project it uses' }).click();
    await about.getByRole('searchbox', { name: 'Find a project' }).fill('toolkit');
    await page.keyboard.press('Enter');
  };
  const note = about.getByRole('textbox', { name: 'What Toolkit is for here' });
  await details('Gallery');
  await pick();
  await note.fill('Build and tests');
  await toast.getByText('Linked to Toolkit').waitFor();
  // Undo of the link would take the note along, so it goes while the note is on its way, and comes back when that is refused.
  for (const act of [route => route.abort(), route => route.continue()]) {
    await toast.getByRole('button', { name: 'Undo' }).waitFor();
    await slow(act);
    await page.keyboard.press('Enter');
    await until(() => held.release, 'the note is on its way');
    assert.equal(await toast.getByRole('button', { name: 'Undo' }).count(), 0);
    held.release();
  }
  await until(() => saved('Gallery').usesFor?.[ids.Toolkit] === 'Build and tests', 'the note is saved');
  assert.equal(await nav.getByRole('button', { name: 'Shared tools' }).count(), 0, 'one of two is not shared');
  await about.getByRole('link', { name: 'Toolkit' }).click();
  await side.locator('.o-ref', { hasText: 'Toolkit' }).waitFor();
  await linked();
  await about.getByRole('heading', { name: 'Used by' }).waitFor();
  await about.getByRole('link', { name: 'Gallery' }).getByText('Build and tests').waitFor();
  await page.keyboard.press('Escape');

  // Nor does Undo show when the link is saved only after the person has been away and written the note.
  await details('Slider');
  await slow(route => route.continue());
  await pick();
  await until(() => held.release, 'the link is on its way');
  await page.keyboard.press('Escape');
  await details('Gallery');
  await details('Slider');
  await linked();
  await about.getByRole('button', { name: 'Edit the link to Toolkit' }).click();
  await note.fill('Move the slides');
  await page.keyboard.press('Enter');
  held.release();
  await until(() => saved('Slider').usesFor?.[ids.Toolkit] === 'Move the slides', 'the note is saved');
  assert.equal(await toast.getByRole('button', { name: 'Undo' }).count(), 0);
  await page.keyboard.press('Escape');
  // What most projects of a group use is one step from it.
  await inside.getByRole('button', { name: 'Shared tools' }).click();
  assert.deepEqual(await page.getByRole('dialog', { name: 'Shared tools of Plugins' }).getByRole('link').allTextContents(), ['TToolkit']);
  await page.keyboard.press('Escape');

  // Removed by mistake, a link comes back with its note, in a low window too, where the card reaches down to the message, and beside open notes, which move the message to the card.
  // A refused change says why and leaves what was there.
  await details('Gallery');
  const drop = async () => { await about.getByRole('button', { name: 'Edit the link to Toolkit' }).click(); await about.getByRole('button', { name: 'Remove' }).click(); };
  const notes = page.getByRole('button', { name: 'Notes', exact: true });
  await notes.click();
  for (const width of [1640, 1280]) {
    await page.setViewportSize({ width, height: 480 });
    if (width === 1280) await notes.click();
    await linked();
    await drop();
    await until(() => !saved('Gallery').related, 'the link is gone');
    await toast.getByRole('button', { name: 'Undo' }).click();
    await until(() => saved('Gallery').usesFor?.[ids.Toolkit] === 'Build and tests', 'the link is back with its note');
    if (width === 1640) await page.keyboard.press('Escape');
  }
  await lost();
  await drop();
  await toast.getByRole('alert').or(toast).first().waitFor();
  await about.getByRole('link', { name: 'Toolkit' }).waitFor();
  assert.deepEqual(saved('Gallery').related, [ids.Toolkit]);
  await page.setViewportSize({ width: 1280, height: 860 });

  await side.getByRole('button', { name: 'Rules for agents' }).click();
  await about.getByRole('button', { name: 'Add a rule' }).click();
  await about.getByRole('textbox', { name: 'Rule' }).fill('Check on a phone');
  // What is being written outlives a click beside the card, on a link too, and Escape. The search does not open over it.
  await page.keyboard.press('Escape');
  await page.keyboard.press('Control+k');
  assert.equal(await page.locator('.dialog').count(), 0);
  await side.getByRole('button', { name: 'Project settings' }).click();
  await nav.getByRole('link', { name: 'Slider' }).click();
  await toast.getByText('Unsaved changes in Gallery').waitFor();
  assert.equal(await about.getByRole('textbox', { name: 'Rule' }).inputValue(), 'Check on a phone');
  await about.getByRole('checkbox', { name: 'Required' }).check();
  // Refused, it says why beside the words and leaves the keyboard on Save. A window made low, as by the keyboard of a phone, keeps all of it in sight.
  await page.setViewportSize({ width: 1280, height: 260 });
  await lost();
  await about.getByRole('button', { name: 'Save' }).click();
  const refused = about.locator('form').getByRole('alert');
  await refused.waitFor();
  await until(() => refused.evaluate(e => { const { top, bottom } = e.getBoundingClientRect(), card = e.closest('.o-flyout').getBoundingClientRect(); return top >= card.top && bottom <= card.bottom; }), 'why it was refused is in sight');
  assert.equal(await about.getByRole('textbox', { name: 'Rule' }).inputValue(), 'Check on a phone');
  await until(() => page.evaluate(() => document.activeElement.textContent === 'Save'), 'the keyboard is still on Save');
  await page.keyboard.press('Enter');
  await about.getByRole('button', { name: 'Check on a phone' }).waitFor();
  await page.setViewportSize({ width: 1280, height: 860 });
  await side.getByRole('button', { name: 'Add a repository' }).click();
  const repository = about.getByRole('textbox', { name: 'Repository' });
  await repository.fill('gallery');
  await about.getByRole('button', { name: 'Save' }).click();
  await about.getByRole('alert').getByText('github.com/owner/name').waitFor();
  await repository.fill('git@github.com:Acme/Gallery.git');
  await about.getByRole('textbox', { name: 'What it holds' }).fill('Free plugin');
  await about.getByRole('button', { name: 'Save' }).click();
  const repo = side.getByRole('link', { name: 'gallery Free plugin' });
  assert.equal(await repo.getAttribute('href'), 'https://github.com/acme/gallery');
  // Added once more, it keeps what is said about it.
  await until(() => page.evaluate(() => document.activeElement.getAttribute('aria-label') === 'Add a repository'), 'the focus is on what adds the next one');
  await page.keyboard.press('Enter');
  await repository.fill('https://github.com/acme/gallery');
  await page.keyboard.press('Enter');
  await about.getByRole('alert').getByText('already has this repository').waitFor();
  await about.getByRole('button', { name: 'Cancel' }).click();
  const { rules, links } = saved('Gallery');
  assert.deepEqual([Object.values(rules), links], [[{ text: 'Check on a phone', mandatory: true }], [{ title: 'github.com/acme/gallery', url: 'https://github.com/acme/gallery', role: 'Free plugin' }]]);
  // Removed by mistake, each comes back as it was.
  await side.getByRole('button', { name: 'Edit github.com/acme/gallery' }).click();
  await about.getByRole('button', { name: 'Remove' }).click();
  await until(() => !saved('Gallery').links.length, 'the repository is gone');
  await toast.getByRole('button', { name: 'Undo' }).click();
  await repo.waitFor();
  await side.getByRole('button', { name: 'Rules for agents' }).click();
  await about.getByRole('button', { name: 'Check on a phone' }).click();
  await about.getByRole('button', { name: 'Remove' }).click();
  await until(() => !Object.keys(saved('Gallery').rules).length, 'the rule is gone');
  await toast.getByRole('button', { name: 'Undo' }).click();
  await about.getByRole('button', { name: 'Check on a phone' }).waitFor();
  assert.deepEqual([saved('Gallery').rules, saved('Gallery').links], [rules, links]);
  await page.keyboard.press('Escape');
  // The same repository in another project is a separate step. Each project keeps its own words.
  await side.getByRole('button', { name: 'Edit github.com/acme/gallery' }).click();
  await about.getByRole('button', { name: 'Remove' }).click();
  const again = async () => {
    await side.getByRole('button', { name: 'Add a repository' }).click();
    await repository.fill('github.com/acme/gallery');
    await about.getByRole('textbox', { name: 'What it holds' }).fill('Paid plugin');
    await page.keyboard.press('Enter');
  };
  await toast.getByText('Repository removed').waitFor();
  await details('Slider');
  await again();
  await until(() => saved('Slider').links?.length, 'the other project has it');
  const paid = [{ ...links[0], role: 'Paid plugin' }];
  const both = () => [saved('Gallery').links, saved('Slider').links];
  await toast.getByText('Repository added', { exact: true }).waitFor();
  await toast.getByRole('button', { name: 'Undo' }).click();
  await toast.getByRole('button', { name: 'Redo' }).waitFor();
  assert.deepEqual(both(), [[], []]);
  await page.keyboard.press('Control+z');
  await toast.getByText('Undone: Repository removed', { exact: true }).waitFor();
  assert.deepEqual(both(), [links, []]);
  await page.keyboard.press('Control+Shift+z');
  await page.keyboard.press('Control+Shift+z');
  await toast.getByText('Redone: Repository added', { exact: true }).waitFor();
  assert.deepEqual(both(), [[], paid]);
  await details('Gallery');
  await lost();
  await again();
  await refused.waitFor();
  assert.deepEqual(both(), [[], paid]);
  await page.keyboard.press('Enter');
  await toast.getByText('Repository added', { exact: true }).waitFor();
  assert.deepEqual(both(), [paid, paid]);
  write({ action: 'project', operation: crypto.randomUUID(), id: ids.Gallery, repos: { [links[0].title]: { role: 'Edited elsewhere' } } });
  await toast.getByRole('button', { name: 'Undo' }).click();
  await toast.getByText('The projects changed meanwhile.').waitFor();
  assert.deepEqual(both(), [[{ ...links[0], role: 'Edited elsewhere' }], paid]);

  await side.getByRole('button', { name: 'Project settings' }).click();
  await side.getByRole('textbox', { name: 'What it is for' }).fill('Photo layouts');
  // While it is being saved the keyboard is nowhere, and a letter typed on does nothing to the row under the pointer.
  const photos = page.locator('.o-page .o-row', { hasText: 'Crop the photos' });
  await photos.hover();
  await slow(route => route.continue());
  await side.getByRole('button', { name: 'Save changes' }).press('Enter');
  await until(() => held.release, 'it is on its way');
  await page.keyboard.press('d');
  assert.equal(await photos.count(), 1);
  held.release();
  await until(() => saved('Gallery').description === 'Photo layouts', 'it is saved');
  await side.getByText('Photo layouts').waitFor();

  // A note that does not fit is read whole at the first hover.
  const long = 'Builds the layouts, checks them in a browser and packs what goes to the store';
  write({ action: 'project', operation: crypto.randomUUID(), id: ids.Gallery, uses: { [ids.Toolkit]: long } });
  await page.reload();
  await details('Gallery');
  await linked();
  await about.getByRole('link', { name: 'Toolkit' }).hover();
  await page.locator('.tooltip', { hasText: long }).waitFor();
  await page.mouse.move(1200, 700);
  await page.keyboard.press('Escape');
  if (await about.isVisible()) await page.keyboard.press('Escape');

  // What a group says shows in the details of Personal too, which nobody can edit.
  const [{ id: group }] = projects().groups;
  write({ action: 'group', operation: crypto.randomUUID(), id: group, description: 'Tools for photographers', rules: { phone: { text: 'Hold it in one hand' } } });
  write({ action: 'regroup', operation: crypto.randomUUID(), project: 'personal', group });
  await page.reload();
  await details('Personal');
  await side.getByRole('button', { name: 'Rules for agents 1' }).click();
  await about.getByRole('heading', { name: 'From Plugins' }).waitFor();
  await about.getByText('Tools for photographers').waitFor();
  await about.getByText('Hold it in one hand').waitFor();
  assert.equal(await about.getByRole('button').count(), 0);
  await page.keyboard.press('Escape');
  await side.getByRole('button', { name: 'Project settings' }).click();
  await side.getByRole('button', { name: 'Add logo' }).waitFor();
  await side.getByText('Edits and new records stay on this device.').waitFor();
  assert.equal(await side.getByRole('textbox').count(), 0);
  assert.equal(await side.getByRole('button', { name: /Move to/ }).count(), 0);
  write({ action: 'regroup', operation: crypto.randomUUID(), project: 'personal', group: null });
  // In the rail an open group is its logos alone, and the menu of each leads to its page.
  await page.reload();
  await page.getByRole('separator', { name: 'Sidebar width' }).press('Home');
  await menu('Gallery', 'Open Plugins');
  await side.locator('.o-ref', { hasText: 'Plugins' }).waitFor();
  await page.getByRole('separator', { name: 'Sidebar width' }).press('End');

  // A group that is deleted while its page is open leaves the person on all projects.
  await menu('Plugins', 'Group settings');
  // A link beside the settings does not take words that are not saved along.
  await settings.getByRole('textbox', { name: 'Group name' }).fill('Add-ons');
  await nav.getByRole('link', { name: 'Slider' }).click();
  await toast.getByText('Unsaved changes in Plugins').waitFor();
  assert.equal(await page.getByRole('textbox', { name: 'Group name' }).inputValue(), 'Add-ons');
  await page.getByRole('button', { name: 'Cancel' }).click();
  await toast.waitFor({ state: 'hidden', timeout: 1500 });
  await nav.getByRole('link', { name: 'Plugins, 2 projects' }).click();
  await page.getByRole('button', { name: 'Show details' }).click();
  await side.getByRole('button', { name: 'Group settings' }).click();
  await side.getByRole('button', { name: 'Delete group' }).click();
  // Refused, it stays as it was, with the reason under the button that has the keyboard. Taken back, the keyboard goes to the one that asked.
  const has = name => until(() => page.evaluate(() => document.activeElement.textContent).then(text => text === name), 'the keyboard is on ' + name);
  await lost();
  await side.getByRole('button', { name: 'Delete', exact: true }).click();
  await side.locator('form').getByRole('alert').waitFor();
  await has('Delete');
  await side.getByRole('button', { name: 'Cancel' }).click();
  await has('Delete group');
  await page.keyboard.press('Enter');
  await side.getByRole('button', { name: 'Delete', exact: true }).press('Enter');
  await page.waitForURL(url => url.pathname === '/');
  assert.deepEqual(['Gallery', 'Slider'].map(name => saved(name).group), [undefined, undefined]);
});

test('Personal moves only to a writable team and a new project starts private in each team', {
  skip: !process.env.PLAYWRIGHT_CORE && 'Set PLAYWRIGHT_CORE to run Chromium',
}, async t => {
  const { page, open } = await openToday(t, chromium, 10100 + process.pid % 160);
  const team = (name, colleague) => ({ name, version: name + '-version', writer: 'Alex', memberId: 'a', avatars: {}, people: ['Alex', colleague],
    members: [{ id: 'a', name: 'Alex' }, { id: colleague, name: colleague }] });
  const scope = 'a'.repeat(64), read = { id: `team:${scope}:p-1234567890`, scope, shared: true, name: 'Guide', members: null };
  const workspaces = { [scope]: { ...team('Archive', 'Rae'), readOnly: true }, ['b'.repeat(64)]: team('Studio', 'Pat'), ['c'.repeat(64)]: team('Field', 'Kim') };
  const writes = [];
  await page.route(url => url.pathname === '/api/projects', route => {
    const body = route.request().postDataJSON();
    if (!body) return route.fulfill({ json: { cloud: 'signed_in', me: 'Alex', projects: [{ id: 'personal', name: 'Personal' }, read], workspaces, items: [], people: [], projectAliases: {} } });
    writes.push(body);
    return route.fulfill({ status: 409, json: { error: 'Try again later' } });
  });
  await page.route('**/api/workspace?*', route => route.fulfill({ json: { repos: [], tasks: [], rules: [{ key: 'review', text: 'Check the copy' }] } }));
  await page.addInitScript(() => localStorage.setItem('oner:side', '260'));
  const side = page.getByRole('complementary', { name: 'Details' });
  await open('/?project=' + read.id);
  await side.getByText('Archive · Read only').waitFor();
  await side.getByRole('button', { name: 'Rules for agents' }).click();
  await page.getByText('Check the copy').waitFor();
  assert.equal(await page.locator('.o-flyout button').count(), 0);
  assert.equal(await side.getByRole('button', { name: /Project settings|Add a repository/ }).count(), 0);

  await open('/project/personal');
  await side.getByRole('button', { name: 'Project settings' }).click();
  assert.deepEqual(await side.getByRole('button', { name: /Move to/ }).allTextContents(), ['Move to Studio', 'Move to Field']);
  await side.getByRole('button', { name: 'Move to Field' }).click();
  await side.getByText('Only you will see it in Field').waitFor();
  assert.equal(writes.length, 0);
  await side.getByRole('button', { name: 'Move', exact: true }).click();
  await side.getByRole('alert').getByText('Try again later').waitFor();
  assert.deepEqual(writes.map(w => [w.action, w.team, w.project]), [['move', 'Field-version', 'personal']]);

  const edge = page.getByRole('separator', { name: 'Sidebar width' });
  await edge.press('Home');
  await page.getByRole('button', { name: /\d more project/ }).click();
  await page.getByRole('button', { name: 'New project' }).click();
  const form = page.getByRole('dialog', { name: 'New project' });
  await form.getByLabel('New project name').fill('Photos');
  assert.ok(await form.getByLabel('Only me').isChecked());
  await form.getByText('People I choose').click();
  await form.getByText('Pat', { exact: true }).click();
  await form.getByRole('button', { name: 'Workspace' }).click();
  await page.getByRole('menu').getByText('Field', { exact: true }).click();
  assert.ok(await form.getByLabel('Only me').isChecked());
  await form.getByText('People I choose').click();
  await form.getByText('Kim', { exact: true }).click();
  await form.getByRole('button', { name: 'Create' }).click();
  await form.getByRole('alert').getByText('Try again later').waitFor();
  assert.deepEqual(writes.slice(1).map(w => [w.action, w.team, w.members, w.name]), [['project', 'Field-version', ['Kim'], 'Photos']]);
  // The name stays through a refusal, a press beside and a change of the list, until the person cancels or makes a group instead.
  await page.mouse.click(700, 300);
  await page.locator('.o-toast').getByText('Unsaved changes in the new project').waitFor();
  await edge.press('End');
  assert.equal(await form.getByLabel('New project name').inputValue(), 'Photos');
  const request = page.waitForRequest(r => r.method() === 'POST' && r.postDataJSON().action === 'group');
  await form.getByRole('button', { name: 'New group of projects' }).click();
  assert.equal((await request).postDataJSON().team, 'Field-version');
});

test('on a phone Undo, the settings of a group and its chevron are in reach', {
  skip: !process.env.PLAYWRIGHT_CORE && 'Set PLAYWRIGHT_CORE to run Chromium',
}, async t => {
  const { page, open, until, write, projects, nextWrite, slow, held } = await openToday(t, chromium, 10300 + process.pid % 160, { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  // Its details fill the screen, so what they say has to lie over them.
  const make = name => write({ action: 'project', operation: crypto.randomUUID(), name, description: 'Wooden frames for photos. '.repeat(40) }).id;
  const [frames, glue, ...clamps] = ['Frames', 'Glue', ...Array.from({ length: 9 }, (_, n) => 'Clamp ' + n)].map(make), name = 'Open source packages our plugins and themes are built on';
  write({ action: 'project', operation: crypto.randomUUID(), id: frames, uses: Object.fromEntries([glue, ...clamps].map(id => [id, 'Holds the corners'])) });
  write({ action: 'group', operation: crypto.randomUUID(), name, projects: [frames] });
  // Safari lays the keyboard over the window, and only the visible part gets lower.
  await page.addInitScript(() => {
    let keys = 0;
    const seen = Object.assign(new EventTarget(), { scale: 1, offsetTop: 0, type(height, on = seen, what = 'resize') { keys = height; on.dispatchEvent(new Event(what)); } });
    Object.defineProperty(seen, 'height', { get: () => document.documentElement.clientHeight - keys });
    Object.defineProperty(window, 'visualViewport', { value: seen });
  });
  const keyboard = height => page.evaluate(height => visualViewport.type(height), height);
  await open('/project/' + frames);
  const nav = page.getByRole('navigation', { name: 'Projects' }), about = page.getByRole('dialog', { name: 'Linked projects' });
  const side = page.getByRole('complementary', { name: 'Details' });
  // A list as long as the window ends above the message.
  await page.setViewportSize({ width: 390, height: 560 });
  await page.locator('.o-pill').tap();
  await side.getByRole('button', { name: 'Linked projects' }).tap();
  await about.getByRole('button', { name: 'Edit the link to Glue' }).tap();
  await about.getByRole('button', { name: 'Remove' }).tap();
  await about.getByRole('button', { name: 'Undo' }).tap();
  await until(() => projects().projects.find(p => p.id === frames).usesFor?.[glue] === 'Holds the corners', 'the link is back');
  // A card held for its words does not take the way to do it again away.
  await about.getByRole('button', { name: 'Edit the link to Glue' }).tap();
  await about.getByLabel('What Glue is for here').fill('Holds');
  await page.touchscreen.tap(24, 10);
  await page.waitForTimeout(100);
  assert.ok(await about.getByRole('button', { name: 'Redo' }).isVisible());
  await about.getByLabel('What Glue is for here').fill('Holds the corners');
  // What can be linked shows with the field that finds it, also at the end of a long card.
  await about.getByRole('button', { name: 'Add a project it uses' }).tap();
  const found = about.getByRole('button', { name: 'Personal' });
  await until(() => found.evaluate(e => { const { bottom } = e.getBoundingClientRect(); return bottom <= e.closest('.o-flyout').getBoundingClientRect().bottom; }), 'the projects found are in sight');
  const search = about.getByRole('searchbox');
  assert.equal(await search.evaluate(e => e === document.activeElement), false);
  await search.press('Escape');
  await page.keyboard.press('Escape');
  await about.waitFor({ state: 'hidden' });
  // Tapping above the sheet should not follow a link in the sidebar.
  await page.setViewportSize({ width: 390, height: 480 });
  const line = side.getByRole('button', { name: 'Linked projects' }), address = page.url();
  await line.tap();
  await about.waitFor();
  await page.waitForTimeout(600);
  await page.touchscreen.tap(24, 10);
  await about.waitFor({ state: 'hidden' });
  assert.equal(page.url(), address);
  // Compare the same swipe on a dirty card and on a clean list.
  const at = locator => locator.evaluate(e => { const { x, y, right, bottom } = e.getBoundingClientRect(); return { x, y, right, bottom }; });
  // Two quick taps at one place, and time for what they do.
  const twice = async (button, after = 600) => {
    await button.tap({ trial: true });
    const { x, y, right, bottom } = await at(button);
    for (const pause of [80, after]) {
      await page.touchscreen.tap((x + right) / 2, (y + bottom) / 2);
      await page.waitForTimeout(pause);
    }
  };
  const input = await page.context().newCDPSession(page);
  async function swipe(sheet) {
    const { y, bottom } = await at(sheet);
    for (let i = 0; i <= 10; i++) {
      await input.send('Input.dispatchTouchEvent', { type: i ? 'touchMove' : 'touchStart', touchPoints: [{ x: 190, y: y + 10 + (bottom - y - 30) * i / 10 }] });
    }
    await input.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  }
  await page.setViewportSize({ width: 390, height: 664 });
  await line.tap();
  await about.getByRole('button', { name: 'Edit the link to Glue' }).tap();
  const words = about.getByLabel('What Glue is for here');
  await words.fill('Holds');
  await page.touchscreen.tap(24, 10);
  await swipe(about);
  await until(async () => (await at(about)).bottom === 664, 'the unfinished card springs back');
  // The line being written stays in sight while the phone is turned.
  await words.focus();
  for (const [width, height] of [[844, 390], [390, 664]]) {
    await page.setViewportSize({ width, height });
    await keyboard(0);
    await until(async () => (await at(about)).right === width && await page.evaluate(() => document.documentElement.scrollWidth === innerWidth), 'the sheet follows the turn');
    const { y, bottom } = await at(words);
    assert.ok(y >= 0 && bottom <= height, 'the words are in the window at ' + width + ' px');
  }
  assert.equal(await words.inputValue(), 'Holds');
  // Only the cross gives one line up.
  await about.getByRole('button', { name: 'Close', exact: true }).tap();
  await about.waitFor({ state: 'hidden' });
  await line.tap();
  await about.getByRole('button', { name: 'Edit the link to Glue' }).tap();
  assert.equal(await words.inputValue(), 'Holds the corners');
  // While the line is being saved not even the cross does, and the refusal is read beside it.
  await words.fill('Holds the frame');
  await slow(route => route.fulfill({ status: 409, json: { error: 'The link has changed.' } }));
  await about.getByRole('button', { name: 'Save' }).tap();
  await until(() => held.release, 'the line is on its way');
  await about.getByRole('button', { name: 'Close', exact: true }).tap();
  held.release();
  await about.getByText('The link has changed.').waitFor();
  assert.equal(await words.inputValue(), 'Holds the frame');
  // A refusal of several lines leaves the cross free.
  await about.getByRole('button', { name: 'Remove' }).tap();
  await until(() => !projects().projects.find(p => p.id === frames).related.includes(glue), 'the link is gone');
  await nextWrite(route => route.fulfill({ status: 409, json: { error: 'The projects changed meanwhile. '.repeat(6) } }));
  await about.getByRole('button', { name: 'Undo' }).tap();
  const refusal = about.getByRole('alert');
  await refusal.waitFor();
  assert.ok((await at(refusal)).y >= 0 && (await at(refusal)).right <= (await at(about.locator('.o-caption button'))).x, 'the message is whole beside the cross');
  await refusal.getByRole('button', { name: 'Close' }).tap();
  await page.keyboard.press('Escape');

  // The settings are lower than what they take the place of, and the second tap of a double one does not fall beside them. A key pressed right after it works.
  const gear = side.getByRole('button', { name: 'Project settings' });
  await twice(gear, 0);
  await page.keyboard.press('Enter');
  await gear.waitFor();

  // The keyboard comes while the card still rises. The card reaches down behind it, and what is typed and Save end above it.
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await side.getByRole('button', { name: 'Add a repository' }).tap();
  await keyboard(300);
  const card = page.getByRole('dialog', { name: 'Add a repository' }), repository = card.getByLabel('Repository', { exact: true }), save = card.getByRole('button', { name: 'Save' });
  await until(async () => (await at(card)).bottom === 664 && (await at(save)).bottom <= 364, 'the card settled');
  assert.ok((await at(repository)).y >= 0 && (await at(repository)).bottom <= (await at(save)).y, 'the words and Save are in sight');
  // When Safari has moved the page to a field and back, that is all it says of the keyboard.
  await page.evaluate(() => visualViewport.type(340, window, 'scroll'));
  await until(async () => (await at(save)).bottom <= 324, 'Save is clear of the keyboard');
  // Its first keyboard moves the page at once, and until that is back the window is no taller than what is seen of it.
  await keyboard(0);
  await until(async () => (await at(save)).bottom > 364, 'the keyboard is gone');
  await page.evaluate(() => {
    let moved = true;
    Object.defineProperty(window, 'innerHeight', { configurable: true, get: () => moved ? visualViewport.height : document.documentElement.clientHeight });
    window.scrollTo = () => { if (moved) setTimeout(() => { moved = false; }, 50); };
    visualViewport.type(300);
    dispatchEvent(new Event('scroll'));
  });
  await until(async () => (await at(save)).bottom <= 364, 'Save is clear of the first keyboard');
  // On its side a phone has room for the line being typed only, and then not even for that.
  await page.setViewportSize({ width: 664, height: 331 });
  await keyboard(201);
  await until(() => repository.evaluate(e => { const { left, top, height } = e.getBoundingClientRect(); return [4, height - 4].every(y => document.elementFromPoint(left + 40, top + y) === e) && top + height <= visualViewport.height; }), 'the line is clear of Save and the keyboard');
  await page.setViewportSize({ width: 664, height: 290 });
  await keyboard(240);
  const turn = page.getByRole('dialog').getByText('Turn the phone upright to type');
  await turn.waitFor();
  assert.equal(await repository.evaluate(e => e === document.activeElement), false);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await open('/settings');
  await page.getByLabel('Your name').tap();
  await keyboard(240);
  await turn.waitFor();
  await page.setViewportSize({ width: 390, height: 664 });

  // A long list keeps the bottom edge as the height changes, without summoning the keyboard.
  write({ action: 'create', uuid: crypto.randomUUID(), project: frames, kind: 'task', title: 'Sand the corners', description: '' });
  await open('/project/' + frames + '/backlog');
  await page.getByRole('link', { name: 'Sand the corners' }).tap();
  await page.getByRole('button', { name: 'Show details' }).tap();
  const project = side.getByRole('button', { name: 'Project: Frames' }), menu = page.getByRole('dialog', { name: 'Project', exact: true }), undo = page.getByRole('button', { name: 'Undo' });
  await project.tap();
  await menu.waitFor();
  await until(async () => (await at(menu)).bottom === page.viewportSize().height, 'the list settled');
  assert.ok(await menu.evaluate(e => e.contains(document.activeElement) && !document.activeElement.matches('input')));
  for (let height = 680; height > 520; height -= 8) {
    await page.setViewportSize({ width: 390, height });
    await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
    const list = await at(menu);
    assert.ok(list.x === 0 && list.right === 390 && list.y >= 0 && list.bottom === height, height + ' px');
  }
  // A message leaves it free, so Undo of what was just changed stays in reach.
  await swipe(menu);
  await menu.waitFor({ state: 'hidden' });
  await until(() => project.evaluate(e => document.activeElement === e), 'the list returned focus');
  await page.setViewportSize({ width: 390, height: 844 });
  await side.locator('[data-field=priority]').tap();
  await page.getByRole('button', { name: 'High', pressed: false }).tap({ position: { x: 48, y: 20 } });
  await undo.waitFor();
  await project.tap();
  await until(async () => (await at(menu)).bottom === 844, 'the list settled over the sidebar');
  assert.ok((await at(undo)).y >= 0 && (await at(undo)).bottom <= (await at(menu.locator('.menu'))).y, 'the list begins under Undo');

  // Notes keep half a note, so it holds nobody back, and they do not lie over the page on coming back to it.
  await open('/project/' + frames);
  const sticker = page.getByRole('button', { name: 'Notes', exact: true }), notes = page.getByRole('dialog', { name: 'Notes' }), fresh = notes.getByLabel('New note');
  await sticker.tap();
  await fresh.fill('Buy cork');
  await until(async () => (await at(notes)).bottom === 844, 'the notes settled');
  await swipe(notes);
  await notes.waitFor({ state: 'hidden' });
  await sticker.tap();
  assert.equal(await fresh.inputValue(), 'Buy cork');
  // One that is whole is saved as it is left, by a swipe too.
  await fresh.press('Enter');
  await notes.getByLabel('Note', { exact: true }).fill('Buy cork and tape');
  await swipe(notes);
  await until(() => projects().notes.some(n => n.text === 'Buy cork and tape'), 'the note is saved');
  // With the phone on its side the note being changed has the room over the keyboard, not the field for a new one.
  await page.setViewportSize({ width: 667, height: 331 });
  await sticker.tap();
  await notes.getByLabel('Note', { exact: true }).tap();
  await keyboard(181);
  await until(() => page.evaluate(() => { const { left, top, height } = document.activeElement.getBoundingClientRect(); return top + height <= visualViewport.height && [4, height - 4].every(y => document.elementFromPoint(left + 40, top + y) === document.activeElement); }), 'the note is in sight');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await sticker.waitFor();
  assert.equal(await notes.count(), 0);

  // The buttons at both ends of the bar stand on one line, on a phone turned on its side too.
  const burger = page.getByRole('button', { name: 'Projects', exact: true }), details = page.getByRole('button', { name: 'Show details' });
  for (const [width, height] of [[750, 330], [390, 844]]) {
    await page.setViewportSize({ width, height });
    const [left, right] = [await at(burger), await at(details)];
    assert.deepEqual([left.y, left.bottom], [right.y, right.bottom], width + ' px');
  }
  // The list of projects opens under the finger, and the second tap of a double one follows no link in it. Nor does it reach the list from the cross of the search.
  await twice(burger);
  assert.equal(page.url(), address);
  await page.getByRole('button', { name: 'Search', exact: true }).tap();
  await twice(page.getByRole('button', { name: 'Close search' }));
  assert.equal(await page.locator('.o-left[data-open]').count(), 1);
  await nav.getByRole('button', { name: 'Unfold ' + name }).tap();
  await nav.getByRole('button', { name: 'Fold ' + name }).tap();
  await nav.getByRole('link', { name }).tap();
  await page.locator('.o-pill', { hasText: 'Open source' }).tap();
  await side.getByRole('button', { name: 'Group settings' }).tap();
  const settings = side.locator('.o-managing');
  assert.equal(await settings.getByLabel('Name').inputValue(), name);
  await until(async () => { const box = await settings.boundingBox(); return box?.x >= 0 && box.x + box.width <= 390 && box.y >= 0; }, 'the settings are on the screen');

  // A new group opens with its name selected, and the sheet still goes down by its upper edge.
  await open('/backlog');
  await burger.tap();
  await page.getByRole('button', { name: 'New project', exact: true }).tap();
  await page.getByRole('button', { name: 'New group of projects' }).tap();
  const made = page.getByRole('dialog', { name: 'Group settings' });
  await until(async () => (await at(made)).bottom === 844 && await made.getByLabel('Group name').evaluate(e => !e.selectionStart && e.selectionEnd), 'the name is selected');
  await swipe(made);
  await made.waitFor({ state: 'hidden' });
});

test('on a phone a quick tap, a turn, Back and a lost connection do only what was meant', {
  skip: !process.env.PLAYWRIGHT_CORE && 'Set PLAYWRIGHT_CORE to run Chromium',
}, async t => {
  const { page, open, until, write, projects, add, nextWrite, slow, held } = await openToday(t, chromium, 10300 + process.pid % 160, { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const { id: shed } = write({ action: 'project', operation: crypto.randomUUID(), name: 'Shed', description: 'Tools and seeds. '.repeat(60) }), seeds = add('Order seeds');
  const button = name => page.getByRole('button', { name, exact: true }), dialog = page.getByRole('dialog'), item = () => projects().items.find(i => i.uuid === seeds);
  const focused = locator => until(() => locator.evaluate(e => e === document.activeElement), 'the focus is on ' + locator);

  // A value picked two sheets deep closes both at once, and a quick tap elsewhere, while they still go down, picks no second one.
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await open('/backlog');
  const more = button('More for Order seeds');
  await more.tap();
  await page.getByRole('button', { name: /^Priority/ }).tap();
  await button('Low').tap({ trial: true });
  const { x, y } = await button('Low').boundingBox();
  // Past the time in which a tap at the same place counts as the second one of the last.
  await page.waitForTimeout(500);
  await button('High').tap();
  await page.waitForTimeout(100);
  await page.touchscreen.tap(x + 60, y + 20);
  await dialog.first().waitFor({ state: 'detached' });
  await until(() => item().priority, 'a value is saved');
  assert.equal(item().priority.name, 'High');
  // A task that moves takes the focus along.
  await more.tap();
  await page.getByRole('button', { name: /^Project/ }).tap();
  await button('Shed').tap();
  await until(() => item().project === shed, 'the task is in the other project');
  await focused(more);
  // The second tap on Close of a refusal is not for the task that lay under it.
  for (let n = 0; n < 5; n++) add('Dig bed ' + n);
  await page.setViewportSize({ width: 390, height: 480 });
  await open('/backlog');
  await nextWrite(route => route.fulfill({ status: 409, json: { error: 'Not saved' } }));
  await button('More for Dig bed 4').tap();
  await page.getByRole('button', { name: /^Priority/ }).tap();
  await button('Low').tap();
  const close = page.getByRole('alert').getByRole('button', { name: 'Close' });
  await close.tap({ trial: true });
  const over = await close.boundingBox(), point = [over.x + over.width / 2, over.y + over.height / 2];
  for (const pause of [80, 300]) {
    await page.touchscreen.tap(...point);
    await page.waitForTimeout(pause);
  }
  assert.equal(new URL(page.url()).pathname, '/backlog');
  assert.ok(await page.evaluate(point => document.elementFromPoint(...point).closest('.o-row'), point), 'a task lay under it');
  await page.setViewportSize({ width: 390, height: 844 });

  // Back leaves neither the search nor the list of projects over the page before.
  await page.getByRole('link', { name: 'Documents' }).tap();
  await button('Projects').tap();
  await button('Search').tap();
  await page.goBack();
  await dialog.waitFor({ state: 'detached' });
  assert.deepEqual([new URL(page.url()).pathname, await page.locator('.o-left[data-open]').count()], ['/backlog', 0]);

  // Half a note keeps the keyboard while the phone is turned, and a tap into a note puts the caret after its words.
  await button('Notes').tap();
  const fresh = page.getByRole('textbox', { name: 'New note' }), note = page.getByRole('textbox', { name: 'Note', exact: true }).first();
  await fresh.pressSequentially('Buy');
  await page.setViewportSize({ width: 844, height: 390 });
  await page.keyboard.type(' cork');
  await page.keyboard.press('Enter');
  await until(async () => await note.count() && await note.inputValue() === 'Buy cork', 'the note is whole');
  await note.tap();
  assert.equal(await note.evaluate(e => e.selectionStart), 8);
  // Notes and a menu closed on its side give the focus to the button that stands there now.
  await button('Close').tap();
  await focused(button('Notes'));
  await page.setViewportSize({ width: 390, height: 844 });
  const sort = page.getByRole('button', { name: /^Sort and group/ });
  await sort.tap();
  await page.setViewportSize({ width: 844, height: 390 });
  await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
  await page.keyboard.press('Escape');
  await focused(sort);

  // As a tablet is turned upright, the picture chosen for a logo stays, and words begun in the sidebar. With none there the keyboard stays on the page.
  await page.setViewportSize({ width: 1133, height: 744 });
  await open('/project/' + shed);
  await button('Project settings').tap();
  await button('Add logo').tap();
  const picture = page.locator('.image-editor canvas');
  await page.locator('.image-editor input').setInputFiles('desktop/icon.png');
  await picture.waitFor();
  await page.setViewportSize({ width: 744, height: 1133 });
  await page.locator('.o-burger').waitFor();
  await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
  assert.equal(await picture.count(), 1);
  const input = page.getByRole('textbox', { name: 'New record' }), repository = page.getByLabel('Repository', { exact: true });
  for (const [path, field] of [['/project/' + shed, repository], ['/backlog', input]]) {
    await page.setViewportSize({ width: 1133, height: 744 });
    await open(path);
    if (field === repository) await button('Add a repository').tap();
    await field.fill('half');
    await page.setViewportSize({ width: 744, height: 1133 });
    await button('Projects').waitFor();
    await page.keyboard.type('way');
    assert.equal(await field.inputValue(), 'halfway', path);
    await field.fill('');
  }
  await page.setViewportSize({ width: 390, height: 844 });

  // The list of what stops saving opens when asked, not as the connection is lost again while something is typed.
  const online = async cut => {
    await (cut ? page.route('**/api/**', route => route.abort()) : page.unroute('**/api/**'));
    await page.evaluate(() => dispatchEvent(new Event('online')));
  };
  const pill = page.locator('.unsaved');
  await online(true);
  await pill.tap();
  await dialog.waitFor();
  await online(false);
  await dialog.waitFor({ state: 'detached' });
  await input.tap();
  await page.keyboard.type('Buy');
  await online(true);
  await pill.waitFor();
  await page.keyboard.type(' glue');
  assert.equal(await input.inputValue(), 'Buy glue');
  await online(false);

  // What a sheet says moves nothing in it, so the second of two quick taps above it does not meet the cross.
  await open('/backlog');
  await button('Projects').tap();
  await button('New project').tap();
  const called = dialog.getByLabel('New project name'), cross = button('Close');
  await called.fill('Bakery');
  await cross.tap({ trial: true });
  const place = await cross.boundingBox();
  for (const pause of [80, 600]) {
    await page.touchscreen.tap(place.x + 19, place.y - 33);
    await page.waitForTimeout(pause);
  }
  await dialog.getByText('Unsaved changes in the new project').waitFor();
  assert.deepEqual([await cross.boundingBox(), await called.inputValue()], [place, 'Bakery']);
  // While the words are being saved the cross waits too, and the refusal is read beside them.
  const refuse = error => slow(route => route.fulfill({ status: 409, json: { error } }));
  await refuse('The name is taken.');
  await button('Create').tap();
  await until(() => held.release, 'the project is on its way');
  await cross.tap();
  held.release();
  await dialog.getByText('The name is taken.').waitFor();
  assert.equal(await called.inputValue(), 'Bakery');
  await cross.tap();

  // A refusal is read whole over Details as tall as the window. A long one leaves the name being typed over the keyboard free, and in a low window the projects.
  const refused = async (path, error) => {
    await open(path);
    await refuse(error);
    await more.tap();
    await page.getByRole('button', { name: /^Priority/ }).tap();
    await button('Low').tap();
    await until(() => held.release, 'the priority is on its way');
  };
  const whole = () => page.getByRole('alert').locator('span').evaluate(e => e.scrollHeight <= e.clientHeight);
  await refused('/project/' + shed + '/backlog', 'The task changed in another window. Load it and try again.');
  await button('Show details').tap();
  held.release();
  await dialog.getByRole('alert').waitFor();
  assert.ok(await whole());
  await refused('/backlog', 'The projects changed meanwhile. '.repeat(9));
  await button('Projects').tap();
  await button('New project').tap();
  await called.tap();
  await page.setViewportSize({ width: 390, height: 330 });
  held.release();
  await dialog.getByRole('alert').waitFor();
  assert.ok(await called.evaluate(e => { const { left, top, height } = e.getBoundingClientRect(); return [4, height - 4].every(y => document.elementFromPoint(left + 40, top + y) === e); }), 'the name is in sight');
  await dialog.locator('.o-caption button').tap();
  await page.setViewportSize({ width: 750, height: 330 });
  await page.getByRole('alert').waitFor();
  assert.ok(await page.locator('.o-left nav').evaluate(e => e.clientHeight) > 80);
  assert.ok(await whole(), 'the reason is whole');
  await page.setViewportSize({ width: 390, height: 844 });

  // The name saved by its button leaves the keyboard in Settings.
  await button('Settings and tools').tap();
  await page.getByRole('link', { name: 'Settings', exact: true }).tap();
  await dialog.getByLabel('Your name').fill('Sam Gardener');
  await dialog.getByRole('button', { name: 'Save', exact: true }).tap();
  await until(async () => !await dialog.getByRole('button', { name: 'Save', exact: true }).isEnabled().catch(() => false), 'the name is saved');
  assert.ok(await dialog.evaluate(e => e.contains(document.activeElement)));
});
