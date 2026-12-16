import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { compactPattern } from '../ui/components/settings-model.mjs';

test('compact limits accept a blank default or a whole number in the configured range', () => {
  for (const value of ['25', '99999', '1000001', '250000.5', '25e4']) assert.equal(compactPattern.test(value), false, value);
  for (const value of ['', '100000', '250000', '1000000']) assert.equal(compactPattern.test(value), true, value);
});

const chromiumTest = { skip: !process.env.PLAYWRIGHT_CORE && 'Set PLAYWRIGHT_CORE to run Chromium' };

async function settingsPage(t, view = 'settings') {
  const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE);
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  await page.route('**/*', route => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/') return route.fulfill({ path: 'ui/index.html', contentType: 'text/html' });
    if (['/app.js', '/app.css', '/geist.woff2'].includes(path)) return route.fulfill({ path: 'ui' + path });
    if (path === '/api/state') return route.fulfill({ json: {
      home: '/home/demo', repo: '/work/oner', configPath: '/home/demo/.oner/config.json', version: {},
      language: 'English', parallel: 'auto', oneshotRelease: 'pr', targets: [], effort: [], reviewers: [],
      browser: false, attribution: false, telemetry: false, guard: true, reviewBots: [], executors: [], assignments: [], autoCompact: null,
      skills: [
        { name: 'brainstorm', description: 'Explore a question', disabled: false },
        { name: 'spec', description: 'Write acceptance criteria', disabled: false },
        { name: 'docs', description: 'Update the guide', disabled: false },
      ],
    } });
    if (path === '/api/panel') return route.fulfill({ json: {} });
    return route.abort();
  });
  return { page, open: () => page.goto('http://127.0.0.1/?view=' + view) };
}

test('saving an invalid compact threshold never posts the previous valid number', chromiumTest, async t => {
  const { page, open } = await settingsPage(t);
  const posts = [];
  let release;
  const hold = new Promise(resolve => { release = resolve; });
  await page.route('**/api/config', async route => {
    posts.push(route.request().postDataJSON());
    await hold;
    await route.fulfill({ status: 400, json: { error: 'Try again' } });
  });
  await open();
  const tokens = page.getByLabel('Compact the conversation at this many tokens');
  const canLeave = () => page.evaluate(() => window.dispatchEvent(new Event('beforeunload', { cancelable: true })));
  await tokens.waitFor();
  assert.equal(await canLeave(), true);
  for (const value of ['25', '250000', '25']) {
    await tokens.fill(value);
    assert.equal(await page.locator('#bar').evaluate(el => el.inert), false);
    assert.equal(await canLeave(), false);
  }
  await page.click('#save');
  assert.deepEqual(posts, []);
  assert.equal(await tokens.evaluate(el => !el.validity.valid && document.activeElement === el), true);
  assert.equal(await tokens.inputValue(), '25');
  await tokens.fill('300000');
  await page.click('#save');
  assert.equal(await page.locator('#settings').evaluate(el => el.inert), true);
  assert.equal(await page.isDisabled('#discard'), true);
  release();
  await page.waitForSelector('#result.error');
  assert.equal(await canLeave(), false);
  assert.equal(await tokens.inputValue(), '300000');
  assert.deepEqual(posts, [{ autoCompact: 300000 }]);
  assert.equal(await page.locator('#settings').evaluate(el => el.inert), false);
  assert.equal(await page.isEnabled('#discard'), true);
  await tokens.fill('');
  assert.equal(await canLeave(), true);
  assert.equal(await page.locator('#bar').evaluate(el => el.inert), true);
});

test('a local skill save keeps changes typed during the build and resolves disk conflicts explicitly', chromiumTest, async t => {
  const { page, open } = await settingsPage(t, 'skills');
  const path = 'skills/demo/SKILL.md';
  const saves = [];
  let release;
  const hold = new Promise(resolve => { release = resolve; });
  await page.route('**/api/local', route => route.fulfill({ json: {
    skills: [{ name: 'demo', files: [{ name: 'SKILL.md', path, editable: true }] }], deleted: [], agents: false,
  } }));
  await page.route('**/api/local/file?*', route => route.fulfill({ json: { path, text: 'Original', hash: 'start' } }));
  await page.route('**/api/local/versions?*', route => route.fulfill({ json: [{ at: 1000, id: '1000' }] }));
  await page.route('**/api/local/version?*', route => route.fulfill({ json: { text: 'Original' } }));
  await page.route('**/api/local/save', async route => {
    saves.push(route.request().postDataJSON());
    await hold;
    if (saves.length === 2) return route.fulfill({ status: 409, json: { error: 'Conflict', disk: 'On disk', hash: 'disk' } });
    await route.fulfill({ json: { changed: true, hash: 'saved', lines: [] } });
  });
  await open();
  await page.click('[data-key="skills/demo/SKILL.md"]');
  const editor = page.locator('#editor-text');
  await editor.fill('First edit');
  await editor.press('Control+s');
  await editor.fill('Second edit');
  await editor.press('Control+s');
  release();
  await page.waitForSelector('.editor-pane [role=status]');
  assert.equal(await editor.inputValue(), 'Second edit');
  assert.equal(saves.length, 1);
  await page.click('#editor-save');
  assert.equal(await page.getByLabel('Version on disk').inputValue(), 'On disk');
  await page.getByRole('button', { name: 'Keep my text' }).click();
  await page.click('#editor-save');
  await page.waitForSelector('.editor-pane [role=status]');
  assert.deepEqual(saves, [
    { path, text: 'First edit', baseHash: 'start' },
    { path, text: 'Second edit', baseHash: 'saved' },
    { path, text: 'Second edit', baseHash: 'disk' },
  ]);
  await page.click('.versions summary');
  await page.getByRole('button', { name: 'Load', exact: true }).click();
  await page.waitForSelector('.editor-pane [role=status]:has-text("Loaded an older version")');
  assert.equal(await editor.inputValue(), 'Original');
  assert.equal(await page.isEnabled('#editor-save'), true);
  assert.equal(saves.length, 3);
});

test('filtering skills keeps the group count and a keyboard change edits only the chosen skill', chromiumTest, async t => {
  const { page, open } = await settingsPage(t);
  await page.route('**/api/config', route => route.fulfill({ status: 400, json: { error: 'Try again' } }));
  await open();
  await page.click('[data-section=skills]');
  await page.locator('#g-Plan').press('Space');
  assert.equal(await page.textContent('#skills-count'), '1 of 3 on');
  await page.fill('#filter', 'acceptance criteria');
  assert.equal(await page.isVisible('#s-brainstorm'), false);
  await page.locator('#s-spec').press('Space');
  assert.equal(await page.textContent('#skills-count'), '2 of 3 on');
  assert.equal(await page.isChecked('#g-Plan'), false);
  const post = page.waitForRequest('**/api/config');
  await page.click('#save');
  assert.deepEqual((await post).postDataJSON(), { disabledSkills: ['brainstorm'] });
  await page.click('#discard');
  assert.equal(await page.isChecked('#g-Plan'), true);
  assert.equal(await page.textContent('#skills-count'), '3 of 3 on');
});

test('adding a workspace keeps the selected name through settings navigation and a delayed connection', chromiumTest, async t => {
  const { page, open } = await settingsPage(t, 'settings&section=team&name=studio');
  let finish;
  const connected = new Promise(resolve => { finish = resolve; });
  await page.route('**/api/connection?*', async route => {
    const name = new URL(route.request().url()).searchParams.get('name');
    if (route.request().method() === 'POST') await connected;
    await route.fulfill({ json: { name, version: name, repository: 'example.test/' + name,
      connections: [{ name: 'studio' }, { name: 'new-team' }] } });
  });
  await page.route('**/api/permissions', route => route.fulfill({ json: { workspaces: [], repositories: [] } }));
  await open();
  await page.click('#connection-name');
  await page.getByRole('option', { name: 'Add workspace…' }).click();
  await page.fill('#workspace-name', 'new-team');
  await page.fill('#team-url', 'https://example.test/new-team');
  const switchSection = async () => {
    await page.click('#settings-nav [data-section=general]');
    await page.click('#settings-nav [data-section=team]');
  };
  await switchSection();
  assert.equal(new URL(page.url()).searchParams.get('name'), 'studio');
  await page.click('#connect');
  await page.waitForSelector('#connection-message:has-text("Switching workspace")');
  await switchSection();
  finish();
  await page.waitForSelector('#connection-message:has-text("Workspace updated")');
  assert.equal(new URL(page.url()).searchParams.get('name'), 'new-team');
  assert.match(await page.textContent('#connection-name'), /^new-team ·/);
});
