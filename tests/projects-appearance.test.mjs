import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';

test('Projects separates task artwork from imported status and keeps the editor on screen', {
  skip: !process.env.PLAYWRIGHT_CORE && 'Set PLAYWRIGHT_CORE to run Chromium',
}, async t => {
  const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE);
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1280, height: 870 } });
  page.setDefaultTimeout(5000);
  const items = ['In Progress', 'Todo', 'To do', 'Completed', 'Cancelled', 'Snoozed', 'help', 'Custom'].map((status, i) => ({
    id: 'Q-' + i, uuid: 'sample-' + i, project: 'personal', status, kind: 'task', bucket: 'work',
    title: ['Verify renewal', 'Preview receipt'][i] ?? 'Sample ' + i,
    description: 'Select this text', comments: [], plan: 'Now',
  }));
  await page.route('**/*', route => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/projects') return route.fulfill({ path: 'ui/index.html', contentType: 'text/html' });
    if (['/app.js','/app.css','/markdown.js','/geist.woff2'].includes(path)) return route.fulfill({ path: 'ui' + path });
    if (path === '/api/projects') return route.fulfill({ json: {
      items, projects: [{ id: 'personal', name: 'Studio' }], people: [], workspaces: {}, projectAliases: {},
    } });
    if (path === '/api/project-sync') return route.fulfill({ json: { workspaces: {}, submissions: [], damaged: [] } });
    return route.abort();
  });
  const origin = 'http://127.0.0.1/projects';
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
  assert.deepEqual(await page.getByRole('option').allInnerTexts(),
    ['To do', 'In progress', 'Paused', 'Needs decision', 'Done', 'Backlog', 'Canceled', 'Duplicate']);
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
