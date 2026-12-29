import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { before, test } from 'node:test';
import { launch } from './let-in.mjs';
import { cookie, enter, exec, getProjects, projectsDir, seed, sourceItem, until, url } from './panel.mjs';

before(async () => enter((await exec(['--open'])).out));

test('visual descriptions keep untouched Markdown, undo and local drafts across clients', {
  skip: !process.env.PLAYWRIGHT_CORE && 'Set PLAYWRIGHT_CORE to run Chromium',
}, async t => {
  const uuid = 'mixed-editor';
  const rest = [
    '', '## Notes', '', '- [x] Book tickets', '- [ ] Repérer le sentier', '  - [ ] 林の音',
    '', '3. Three', '4. Four', '', '| Trial | Rating |', '| :-- | --: |', '| A | **High** |',
    '', '~~~~ts', 'const literal = "**ok**";', '~~~~', '', '![Photo](https://example.test/no.jpg)',
    '', '<custom detail="preserve exactly">A & B</custom>', '',
  ].join('\r\n');
  const description = 'Read **this** [guide](/projects)\r\n' + rest;
  seed([{ ...sourceItem, uuid, description }]);
  const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE);
  const browser = await launch(chromium, cookie);
  t.after(() => browser.close());
  const page = await browser.newPage();
  const other = await browser.newPage();
  const external = [];
  for (const tab of [page, other]) {
    tab.setDefaultTimeout(5000);
    await tab.route('https://**', route => { external.push(route.request().url()); return route.abort(); });
    await tab.goto(url('/projects?item=' + uuid));
  }
  const body = page.getByRole('textbox', { name: 'Description' });
  await body.focus();
  await page.keyboard.press('Control+Home');
  await page.keyboard.type('First ');
  assert.equal(await body.locator('p').first().innerText(), 'First Read this guide');
  assert.equal(await body.locator('h2').innerText(), 'Notes');
  assert.equal(await body.locator('pre').innerText(), 'const literal = "**ok**";');
  assert.equal(await body.locator('ol').getAttribute('start'), '3');
  assert.equal(await body.locator('table td strong').innerText(), 'High');
  assert.equal(await body.locator('input:checked').count(), 1);
  assert.equal(await page.inputValue('[name=description]'), 'First ' + description);
  await page.reload();
  await body.waitFor();
  assert.equal(await page.inputValue('[name=description]'), 'First ' + description);
  assert.equal(await other.inputValue('[name=description]'), description);
  await page.getByRole('button', { name: 'Save changes' }).click();
  await page.waitForSelector('article [role=status]:text-is("Saved on this device")');
  await other.reload();
  const second = other.getByRole('textbox', { name: 'Description' });
  assert.equal(await second.locator('p').first().innerText(), 'First Read this guide');
  await second.getByRole('checkbox').nth(1).click();
  assert.equal(await other.inputValue('[name=description]'), 'First ' + description.replace('- [ ] Repérer','- [x] Repérer'));
  await other.keyboard.press('ControlOrMeta+z');
  assert.equal(await other.inputValue('[name=description]'), 'First ' + description);
  assert.deepEqual(external, []);
});

test('editor commands preserve focus and selection through links, tables, lists and undo', {
  skip: !process.env.PLAYWRIGHT_CORE && 'Set PLAYWRIGHT_CORE to run Chromium',
}, async t => {
  const uuid = 'editor-commands';
  seed([{ ...sourceItem, uuid, description: 'Notes' }]);
  const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE);
  const browser = await launch(chromium, cookie);
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 360, height: 720 }, hasTouch: true });
  page.setDefaultTimeout(5000);
  await page.goto(url('/projects?item=' + uuid));
  const body = page.getByRole('textbox', { name: 'Description' });
  const button = name => page.getByRole('button', { name, exact: true });
  const action = name => page.getByRole('dialog').getByRole('button', { name, exact: true });
  const source = () => page.inputValue('[name=description]');
  const select = async () => { await body.focus(); await page.keyboard.press('ControlOrMeta+a'); };
  await select();
  await page.keyboard.press('Alt+F10');
  assert.equal(await button('Block type').evaluate(el => el === document.activeElement), true);
  await page.keyboard.press('Escape');
  await page.getByRole('toolbar').waitFor({ state: 'hidden' });
  assert.equal(await body.evaluate(el => el === document.activeElement), true);
  await body.press('ArrowRight');
  await select();
  await page.keyboard.press('Alt+F10');
  await page.keyboard.press('Enter');
  await action('Task list').tap();
  await body.getByRole('checkbox').waitFor();
  assert.equal(await source(), '- [ ] Notes');
  await body.getByRole('checkbox').tap();
  assert.equal(await source(), '- [x] Notes');
  await body.press('ControlOrMeta+z');
  await body.press('ControlOrMeta+z');
  assert.equal(await source(), 'Notes');
  await select();
  await button('Link').tap();
  const link = page.getByRole('textbox', { name: 'Link address' });
  await link.fill('javascript:alert(1)');
  assert.equal(await button('Apply').isDisabled(), true);
  assert.equal(await source(), 'Notes');
  await link.fill('/projects');
  await button('Apply').tap();
  assert.equal(await source(), '[Notes](/projects)');
  await select();
  await body.press('ControlOrMeta+k');
  await button('Remove link').click();
  assert.equal(await source(), 'Notes');
  await body.locator('p').first().click();
  await page.getByRole('toolbar').waitFor({ state: 'hidden' });
  await button('Edit description').tap();
  await action('Insert table').tap();
  const editTable = async label => {
    await button('Table actions').tap();
    await action(label).tap();
  };
  await body.locator('th').first().waitFor();
  await page.waitForFunction(() => document.activeElement?.classList.contains('ProseMirror'));
  await page.keyboard.type('Date');
  assert.equal(await body.locator('th').first().innerText(), 'Date');
  await body.locator('td').first().tap();
  await editTable('Add row below');
  await editTable('Add column right');
  assert.equal(await body.locator('tr').count(), 4);
  assert.equal(await body.locator('th').count(), 4);
  await body.locator('td').nth(1).tap();
  await editTable('Delete column');
  await editTable('Delete row');
  assert.equal(await body.locator('tr').count(), 3);
  assert.equal(await body.locator('th').count(), 3);
  await button('Save changes').tap();
  await page.waitForSelector('article [role=status]:text-is("Saved on this device")');
  await page.reload();
  assert.equal(await body.locator('th').first().innerText(), 'Date');
  await body.locator('td').last().tap();
  await editTable('Delete table');
  assert.equal(await source(), 'Notes');
  await body.press('ControlOrMeta+z');
  assert.equal(await body.locator('th').first().innerText(), 'Date');
});

test('editor media handles a file once per paste or drop, retries, cancels and undoes', {
  skip: !process.env.PLAYWRIGHT_CORE && 'Set PLAYWRIGHT_CORE to run Chromium',
}, async t => {
  const uuid = 'editor-media';
  seed([{ ...sourceItem, uuid, description: 'Notes' }]);
  const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE);
  const browser = await launch(chromium, cookie);
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(url('/projects?item=' + uuid));
  const body = page.getByRole('textbox', { name: 'Description' });
  const src = () => page.inputValue('[name=description]');
  const image = 'R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
  const file = Buffer.from(image, 'base64');
  const path = '/project-media/personal/' + createHash('sha256').update(file).digest('hex') + '.gif';
  const transfer = kind => body.evaluate((node, { kind, image }) => {
    const data = new DataTransfer();
    data.items.add(new File([Uint8Array.from(atob(image), ch => ch.charCodeAt(0))], 'Lake.gif', { type: 'image/gif' }));
    data.setData('text/html', '<img src="https://example.test/also.gif">');
    data.setData('text/plain', 'Duplicate');
    const init = { bubbles: true, cancelable: true };
    const rect = node.getBoundingClientRect();
    node.dispatchEvent(kind === 'paste' ? new ClipboardEvent(kind, { ...init, clipboardData: data }) :
      new DragEvent(kind, { ...init, dataTransfer: data, clientX: rect.left + 2, clientY: rect.top + 10 }));
  }, { kind, image });
  await body.focus();
  await body.locator('p').first().click();
  await page.getByRole('toolbar').waitFor({ state: 'hidden' });
  await page.route('**/api/project-media?*', route => route.abort(), { times: 1 });
  await transfer('paste');
  await page.getByRole('button', { name: 'Retry upload' }).click();
  await body.locator('img[src]').waitFor();
  assert.equal(await src(), 'Notes![Lake.gif](' + path + ')');
  await body.press('ControlOrMeta+z');
  assert.equal(await src(), 'Notes');
  await transfer('drop');
  await body.locator('img[src]').waitFor();
  assert.equal(await src(), '![Lake.gif](' + path + ')Notes');
  await page.reload();
  await body.locator('img[src]').waitFor();
  assert.equal(await body.locator('img[src]').evaluate(img => img.naturalWidth), 1);
  await page.route('**/api/project-media?*', route => route.abort(), { times: 1 });
  await transfer('paste');
  await page.getByRole('button', { name: 'Retry upload' }).waitFor();
  await page.getByRole('button', { name: 'Cancel upload' }).click();
  // Canceled before the server has proved itself, a file is not sent at all.
  let answer;
  const held = new Promise(done => { answer = done; }), uploads = [];
  page.on('request', request => { if (request.method() === 'POST') uploads.push(request.url()); });
  await page.route('**/api/proof?*', async route => { await held; return route.continue(); });
  await transfer('paste');
  await page.getByRole('button', { name: 'Cancel upload' }).click();
  answer();
  await page.unroute('**/api/proof?*', { behavior: 'wait' });
  await page.waitForTimeout(100);
  assert.deepEqual(uploads, []);
  await page.getByRole('button', { name: 'Save changes' }).click();
  await page.waitForSelector('article [role=status]:text-is("Saved on this device")');
  assert.equal((await getProjects()).items.find(i => i.uuid === uuid).description, '![Lake.gif](' + path + ')Notes');
  assert.deepEqual(errors, []);
});

test('editor round-trips overlapping marks, literal block prefixes, nested lists and code in cells', {
  skip: !process.env.PLAYWRIGHT_CORE && 'Set PLAYWRIGHT_CORE to run Chromium',
}, async t => {
  const uuid = 'editor-round-trip';
  const lines = ['One two three', '', 'Next paragraph', 'snake_case_name [`file.ts`](https://example.test/a)',
    '1. [x] Done', '2. [ ] Next', '', '- First', '  | Command | Result |', '  | --- | --- |', '  | `ls \\| wc` | Output |',
    '  More text', '- Last'];
  seed([{ ...sourceItem, uuid, description: lines.join('\n') }]);
  const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE);
  const browser = await launch(chromium, cookie);
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 390, height: 800 } });
  page.setDefaultTimeout(5000);
  await page.goto(url('/projects?item=' + uuid));
  const body = page.getByRole('textbox', { name: 'Description' });
  await body.focus();
  await page.keyboard.press('Control+Home');
  for (const [key, count, reverse] of [['b', 7, false], ['i', 9, true]]) {
    if (reverse) await body.locator('p').first().click();
    for (let i = 0; i < count; i++) await page.keyboard.press(reverse ? 'Shift+ArrowLeft' : 'Shift+ArrowRight');
    await page.keyboard.press('ControlOrMeta+' + key);
  }
  await page.keyboard.press('Escape');
  await body.locator('p').nth(1).click();
  await page.keyboard.type('~~~');
  await body.locator('p').nth(3).click({ position: { x: 1, y: 8 } });
  await page.keyboard.type('Added ');
  await body.getByRole('checkbox').nth(1).click();
  await body.locator('td').last().click();
  await page.keyboard.type(' edited');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await page.waitForSelector('article [role=status]:text-is("Saved on this device")');
  await page.reload();
  const first = body.locator('p').first();
  assert.equal(await first.innerText(), 'One two three');
  assert.equal(await first.locator('strong').innerText(), 'One two');
  assert.equal(await first.locator('em').allTextContents().then(parts => parts.join('')), 'two three');
  assert.equal(await body.locator('p').nth(1).innerText(), '~~~');
  assert.equal(await body.locator('p').nth(2).innerText(), 'Next paragraph');
  assert.equal(await body.locator('p').nth(3).innerText(), 'Added snake_case_name file.ts');
  assert.equal(await body.locator('a code').innerText(), 'file.ts');
  assert.equal(await body.locator('ol[data-tasks]').getAttribute('start'), '1');
  assert.equal(await body.locator('input:checked').count(), 2);
  assert.equal(await body.locator('li table td code').innerText(), 'ls | wc');
  assert.equal(await body.locator('li table + p, li .table-scroll + p').innerText(), 'More text');
});

test('touch links, clipboard lines, imported embeds and retired assignees stay editable', {
  skip: !process.env.PLAYWRIGHT_CORE && 'Set PLAYWRIGHT_CORE to run Chromium',
}, async t => {
  const description = '3 * 4 * 5 and src/**/*.ts\n- a\n- b\n~~~js\nconst x = 1;\n~~~~\n~~~linear-image\n{"linear-image":"test"}\n~~~\nText\n[Guide](' + url('/projects?item=touch-target') +
    ')\nGET /api/projects returns work.\nOpen /projects.\n[Quarter](/projects?plan=Q3(final))';
  const uuid = 'editor-example';
  const comments = [{ author: 'Robin', body: 'GET /api/projects returns work. Open /projects.' }];
  seed([{ ...sourceItem, uuid, assignee: 'Former member', description, comments }]);
  writeFileSync(join(projectsDir(), 'roster.json'), JSON.stringify({ version: 1, people: ['Robin'], me: 'Robin' }));
  const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE);
  const browser = await launch(chromium, cookie);
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 390, height: 800 }, hasTouch: true });
  page.setDefaultTimeout(5000);
  await page.goto(url('/projects?item=' + uuid));
  const body = page.getByRole('textbox', { name: 'Description' });
  assert.equal((await body.innerText()).split('\n')[0], '3 * 4 * 5 and src/**/*.ts');
  assert.doesNotMatch(await body.innerText(), /linear-image/);
  assert.equal(await body.locator('p').filter({ hasText: 'GET /api/projects returns work.' }).locator('a').count(), 0);
  assert.equal(await body.getByRole('link', { name: '/projects', exact: true }).getAttribute('href'), '/projects');
  assert.equal(await body.getByRole('link', { name: 'Quarter', exact: true }).getAttribute('href'), '/projects?plan=Q3(final)');
  assert.equal(await page.locator('.comment').getByRole('link', { name: '/projects', exact: true }).count(), 1);
  const popup = page.waitForEvent('popup');
  await body.getByRole('link', { name: 'Guide', exact: true }).tap();
  const linked = await popup;
  assert.equal(linked.url(), url('/projects?item=touch-target'));
  await linked.close();
  await body.locator('.embedded').tap();
  const mediaText = await body.evaluate(node => {
    const clipboardData = new DataTransfer();
    node.dispatchEvent(new ClipboardEvent('copy', { bubbles: true, cancelable: true, clipboardData }));
    return clipboardData.getData('text/plain');
  });
  assert.equal(mediaText, '~~~linear-image\n{"linear-image":"test"}\n~~~');
  await body.focus();
  await page.keyboard.press('ControlOrMeta+a');
  const copied = await body.evaluate(node => {
    const clipboardData = new DataTransfer();
    node.dispatchEvent(new ClipboardEvent('copy', { bubbles: true, cancelable: true, clipboardData }));
    return clipboardData.getData('text/plain');
  });
  assert.equal(copied, description);
  await body.getByText('Text', { exact: true }).evaluate(node => {
    window.getSelection().collapse(node.firstChild, 0);
  });
  await page.keyboard.press('Backspace');
  assert.match(await body.innerText(), /Text/);
  assert.equal(await page.inputValue('[name=description]'), description);
  await page.keyboard.press('ControlOrMeta+z');
  await body.evaluate(node => window.getSelection().collapse(node.firstChild.firstChild, 0));
  await page.keyboard.type('New ');
  await page.getByRole('button', { name: 'Save changes' }).tap();
  await page.waitForSelector('article [role=status]:text-is("Saved on this device")');
  const current = async () => (await getProjects()).items.find(i => i.uuid === uuid);
  assert.equal((await current()).description, 'New ' + description);
  const blocks = '# Plan\n- Detail\n~~~json\n{"linear-image":"example"}\n~~~';
  await body.focus();
  await page.keyboard.press('ControlOrMeta+a');
  await body.evaluate((node, source) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData('text/plain', source);
    node.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData }));
  }, blocks);
  await page.keyboard.press('ControlOrMeta+a');
  await page.getByRole('button', { name: 'Bold', exact: true }).click();
  assert.equal(await page.inputValue('[name=description]'), '# **Plan**\n- **Detail**\n~~~json\n{"linear-image":"example"}\n~~~');
  assert.equal(await body.locator('.embedded').count(), 0);
  await page.getByRole('button', { name: 'Show details' }).tap();
  await page.getByRole('button', { name: 'Assignee: Outside team' }).tap();
  await page.getByRole('dialog').getByRole('button', { name: 'Nobody' }).tap();
  await until(async () => (await current()).assignee === null);
});
