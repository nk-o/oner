import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { after, before, describe, test } from 'node:test';
import { isPage } from '../ui/project-model.mjs';

const scope = 'a'.repeat(64), project = `team:${scope}:p-000000000001`, shop = '/project/paperlane-000000000001';
let browser;
async function review(t, path = shop + '/backlog', count = 2, mixed = false, width = 1280) {
  const context = await browser.newContext({viewport: {width, height: 720}, reducedMotion: 'reduce'});
  t.after(() => context.close());
  context.setDefaultTimeout(5000);
  const writes = [], closed = new Set(), items = [], proposals = [];
  for (let n = 0; n < count + 1; n++) {
    const uuid = 'item-' + n, title = ['Add a basket', 'Offer free shipping'][n] ?? 'Add a page ' + n;
    items.push({uuid, title, id: `P-${n+1}`, project, scope, shared: true, whole: true, description: '', kind: 'task', status: 'To do', bucket: 'work', comments: []});
    proposals.push({id: `check:${n}`, uuid, project, scope, reason: 'See the [notes](https://example.org/notes).' + (n === 2 && count > 2 ? ' The page is there.'.repeat(90) : ''), news: n === 1 ? 'Tested with a second shop.' : undefined,
      executor: 'Agent · GPT', author: 'Rae', createdAt: new Date().toISOString(), decider: n < count ? 'Rae' : 'Ari',
      ...(n < count ? {changes: {status: 'Done'}, before: {status: 'To do'}} : {changes: {parentId: 'P-1'}, before: {parentId: null}})});
  }
  if (mixed) proposals.splice(1, 0, proposals.pop());
  await context.route('**/*', route => {
    const req = route.request(), {pathname} = new URL(req.url());
    if (isPage(pathname)) return route.fulfill({path: 'ui/index.html', contentType: 'text/html'});
    if (['/app.js','/app.css','/markdown.js','/geist.woff2'].includes(pathname)) return route.fulfill({path: 'ui' + pathname});
    if (pathname !== '/api/projects') return route.abort();
    if (req.method() === 'POST') {
      const body = req.postDataJSON(), stale = [];
      writes.push(body);
      if (body.action === 'edit') Object.assign(items.find(i => i.uuid === body.uuid),body.changes);
      for (const id of body.reject ?? []) {
        if (items.find(i => i.uuid === proposals.find(p => p.id === id).uuid).refuse) return route.fulfill({status: 503, json: {error: 'Try again later.'}});
        if (closed.has(id)) stale.push(id);
        closed.add(id);
      }
      for (const id of body.reopen ?? []) closed.delete(id);
      for (const id of body.accept ?? []) {
        const p = proposals.find(p => p.id === id), item = items.find(i => i.uuid === p.uuid);
        if (item.refuse) return route.fulfill({status: 409, json: {error: 'Try again later.'}});
        if (p.before.status && item.status !== p.before.status) stale.push(id);
        else Object.assign(item,p.changes);
        closed.add(id);
      }
      return route.fulfill({json: {stale, uuid: body.uuid}});
    }
    return route.fulfill({json: {projects: [{id: project, name: 'Paperlane', scope, shared: true}], items, people: [], me: 'Rae', projectAliases: {}, cloud: 'signed_in',
      proposals: proposals.filter(p => !closed.has(p.id)), workspaces: {[scope]: {version: 'demo', name: 'Shop', writer: 'Rae', people: ['Rae','Ari'], avatars: {}}}}});
  });
  const page = await context.newPage();
  await page.goto('http://127.0.0.1' + path);
  const link = page.getByRole('button', {name: /changes to confirm/});
  if (path === shop) assert.equal(await link.innerText(), '2 changes to confirm in Paperlane');
  await link.click();
  const dialog = page.getByRole('dialog', {name: width > 760 ? 'Review changes' : 'to confirm'});
  await dialog.waitFor();
  return {page, dialog, writes, items, closed};
}

describe('changes to confirm', {concurrency: 3, skip: !process.env.PLAYWRIGHT_CORE && 'Set PLAYWRIGHT_CORE to run Chromium'}, () => {
before(async () => { browser = await createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE).chromium.launch(); });
after(() => browser.close());

test('Backlog lists all changes; accepting a group and undoing it edits only those tasks', async t => {
  const {page, dialog, writes, items} = await review(t);
  await dialog.getByText('Put under Add a basket').waitFor();
  await dialog.getByText('New since you said no').waitFor();
  assert.equal(await dialog.getByRole('link', {name: 'notes'}).first().getAttribute('href'), 'https://example.org/notes');
  await dialog.getByText('Accept all 2').click();
  await dialog.getByText('1 change to confirm').waitFor();
  await dialog.getByText('Undo', {exact: true}).click();
  await dialog.getByText('Redo', {exact: true}).waitFor();
  assert.deepEqual(writes[0], {action: 'decide', team: 'demo', accept: ['check:0','check:1']});
  assert.deepEqual(writes.slice(1).map(w => [w.uuid,w.before.status,w.changes.status]).sort(), [['item-0','Done','To do'],['item-1','Done','To do']]);
  assert.ok(items.every(i => i.status === 'To do'));
  await dialog.getByRole('link', {name: 'Add a page 2'}).click();
  await page.locator('.o-task').waitFor();
  assert.equal(await dialog.count(), 0);
});

test('Today shows only my decisions; arrows, rejection, Undo, acceptance and Escape', async t => {
  const {page, dialog, writes} = await review(t, shop);
  assert.equal(await dialog.getByRole('article').count(), 2);
  await page.keyboard.press('ArrowDown');
  assert.equal(await page.locator('article:focus').getAttribute('aria-label'), 'Offer free shipping');
  await page.keyboard.press('Backspace');
  await dialog.getByText('Undo', {exact: true}).click();
  await dialog.getByText('Redo', {exact: true}).waitFor();
  await dialog.getByRole('link', {name: 'Offer free shipping'}).waitFor();
  assert.deepEqual(writes.map(w => [w.reject,w.reopen]), [[['check:1'],undefined],[undefined,['check:1']]]);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await dialog.getByText('1 change to confirm').waitFor();
  await page.keyboard.press('Escape');
  await dialog.waitFor({state: 'hidden'});
  await page.getByText('1 change to confirm in Paperlane').waitFor();
  assert.deepEqual(writes[2].accept, ['check:0']);
});

test('a group is rejected and brought back together; Backspace on a link rejects nothing', async t => {
  const {page, dialog, writes, items} = await review(t);
  await dialog.getByRole('link', {name: 'Add a basket'}).focus();
  await page.keyboard.press('Backspace');
  await dialog.getByText('Reject all').click();
  await dialog.getByText('1 change to confirm').waitFor();
  await dialog.getByText('Undo', {exact: true}).click();
  await dialog.getByText('Redo', {exact: true}).waitFor();
  await dialog.getByText('Accept all 2').waitFor();
  assert.deepEqual(writes.map(w => [w.reject,w.reopen]), [[['check:0','check:1'],undefined],[undefined,['check:0','check:1']]]);
  assert.ok(items.every(i => i.status === 'To do'));
});

test('a stale change stays to dismiss and is not part of Undo', async t => {
  const {dialog, writes, items} = await review(t, '/backlog');
  items[1].status = 'In progress';
  await dialog.getByText('Accept all 2').click();
  await dialog.getByText('Changed meanwhile, so nothing was saved').waitFor();
  await dialog.getByText('Undo', {exact: true}).click();
  await dialog.getByText('Redo', {exact: true}).waitFor();
  assert.deepEqual(writes.slice(1).map(w => w.uuid), ['item-0']);
  assert.equal(items[1].status, 'In progress');
  await dialog.getByText('Dismiss').click();
  await dialog.getByText('Accept', {exact: true}).click();
  await dialog.getByText('All decided').waitFor();
  await dialog.waitFor({state: 'hidden'});
});

test('groups keep their places and a double press decides once', async t => {
  const {page, dialog, writes} = await review(t, undefined, 2, true);
  const heads = () => dialog.locator('h2 > span:first-child').allInnerTexts();
  assert.deepEqual(await heads(), ['Close as done','Put under Add a basket']);
  const box = await dialog.getByRole('article', {name: 'Add a basket'}).getByText('Accept', {exact: true}).boundingBox();
  await page.mouse.dblclick(box.x + 20, box.y + 12);
  await dialog.getByText('2 changes to confirm').waitFor();
  await page.waitForTimeout(600);
  assert.deepEqual(writes.map(w => w.accept), [['check:0']]);
  assert.equal(await page.locator('article:focus').getAttribute('aria-label'), 'Offer free shipping');
  assert.deepEqual(await heads(), ['Close as done','Put under Add a basket']);
});

test('on a phone the changes are a sheet that keeps its place as they are decided and as the phone turns', async t => {
  const {page, dialog, writes, items} = await review(t, undefined, 9, false, 390);
  const edges = async () => { const {y, height} = await dialog.boundingBox(); return [Math.round(y),Math.round(y + height)]; }, high = await edges();
  assert.ok(high[0] < 45 && high[1] === 720, String(high));
  const box = await dialog.getByRole('article', {name: 'Add a basket'}).getByText('Accept', {exact: true}).boundingBox();
  await page.mouse.dblclick(box.x + 20, box.y + 12);
  await dialog.getByRole('heading', {name: '9 changes to confirm'}).waitFor();
  await page.waitForTimeout(600);
  assert.deepEqual(writes.map(w => w.accept), [['check:0']]);
  assert.deepEqual(await edges(), high);
  // A change passed by stays where it is as the one below it is decided, at the end of the list too, so another press does not decide it.
  for (const [title, above] of [['Add a page 5', 'Add a page 4'], ['Add a page 9', 'Add a page 8']]) {
    const row = dialog.getByRole('article', {name: title}), accept = row.getByText('Accept', {exact: true});
    await row.evaluate(e => e.scrollIntoView());
    const {x, y} = await accept.boundingBox();
    await accept.click();
    await row.waitFor({state: 'detached'});
    const under = await page.evaluate(([x, y]) => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done(document.elementFromPoint(x, y).closest('article')?.ariaLabel)))), [x + 20, y + 12]);
    assert.notEqual(under, above);
  }
  // Nor does anything scroll for the next one, which may not fit.
  await page.setViewportSize({width: 844, height: 390});
  const list = page.locator('.o-decisions'), reject = dialog.getByRole('article', {name: 'Offer free shipping'}).getByText('Reject', {exact: true});
  await reject.evaluate(e => e.scrollIntoView({block: 'end'}));
  const top = await list.evaluate(e => e.scrollTop);
  await reject.click();
  await dialog.getByRole('heading', {name: '6 changes to confirm'}).waitFor();
  assert.deepEqual([await list.evaluate(e => e.scrollTop), (await edges())[1]], [top, 390]);
  await dialog.getByRole('button', {name: 'Close', exact: true}).click();
  await page.locator('.o-confirm:focus').getByText('6 changes to confirm').waitFor();
  // Nothing is left to confirm among those that someone else has changed meanwhile.
  await page.setViewportSize({width: 390, height: 720});
  await page.locator('.o-confirm').click();
  for (const item of items) item.status = 'In progress';
  await dialog.getByText('Accept all 6').click();
  const lost = page.getByRole('dialog', {name: 'Changed meanwhile'});
  await lost.waitFor();
  assert.equal(await lost.getByRole('button', {name: 'Dismiss'}).count(), 6);
});

test('once the new tasks are sorted, the keyboard goes on to the changes that still wait', async t => {
  const {page, items} = await review(t);
  items.push({...items[0], uuid: 'item-new', id: 'P-9', title: 'Show the total', bucket: 'review'});
  await page.reload();
  for (const name of ['1 new to sort', 'Keep', 'Back to the backlog']) await page.getByRole('button', {name}).press('Enter');
  await page.locator('.o-confirm:focus').waitFor();
});

test('rejecting what someone else decided first says so and offers no Undo', async t => {
  const {page, dialog, closed} = await review(t, shop);
  closed.add('check:0');
  await dialog.getByRole('article', {name: 'Add a basket'}).getByText('Reject', {exact: true}).click();
  await dialog.getByText('1 change skipped.').waitFor();
  await dialog.getByText('Changed meanwhile, so nothing was saved').waitFor();
  assert.equal(await dialog.getByText('Undo', {exact: true}).count(), 0);
  await page.keyboard.press('Escape');
  await page.locator('.o-left').getByRole('img', {name: '1 waiting on you'}).waitFor();
});

test('a large group splits at 25; a refused batch comes back and is not undone', async t => {
  const {dialog, writes, items} = await review(t, '/backlog', 26);
  items[25].refuse = true;
  await dialog.getByText('Accept all 26').click();
  await dialog.getByText('Try again later.').waitFor();
  await dialog.getByText('Add a page 25', {exact: true}).waitFor();
  assert.deepEqual(writes.map(w => w.accept.length), [25,1]);
  await dialog.getByText('Undo', {exact: true}).click();
  await dialog.getByText('Redo', {exact: true}).waitFor();
  assert.equal(writes.length, 27);
  assert.ok(items.every(i => i.status === 'To do'));
  const rejected = await review(t, '/backlog', 26);
  rejected.items[25].refuse = true;
  await rejected.dialog.getByText('Reject all').click();
  await rejected.dialog.getByText('Try again later.').waitFor();
  await rejected.dialog.getByText('Add a page 25', {exact: true}).waitFor();
  assert.equal(rejected.closed.size, 25);
  await rejected.dialog.getByText('Undo', {exact: true}).click();
  await rejected.dialog.getByText('Undone: 25 changes rejected').waitFor();
  await rejected.dialog.getByText('Accept all 26').waitFor();
  await rejected.dialog.getByText('Redo', {exact: true}).waitFor();
  assert.equal(rejected.closed.size, 0);
  await rejected.dialog.getByRole('article', {name: 'Add a page 20'}).evaluate(row => row.scrollIntoView({block: 'center'}));
  await rejected.page.keyboard.press('ArrowDown');
  assert.match(await rejected.page.locator('article:focus').getAttribute('aria-label'), /page 1[5-9]/);
});
});
