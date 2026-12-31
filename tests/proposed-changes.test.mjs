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
  return {page, dialog, writes, items, closed, proposals, refresh: () => page.evaluate(() => dispatchEvent(new Event('focus')))};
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

test('Today lists what agents changed for me; Undo puts one back, unless the task moved on', async t => {
  for (const width of [1280, 390]) {
    const context = await browser.newContext({viewport: {width, height: 800}, reducedMotion: 'reduce'});
    t.after(() => context.close());
    context.setDefaultTimeout(5000);
    const writes = [], item = (n, status) => ({uuid: 'item-' + n, title: 'Task ' + n, id: 'P-' + n, project, scope, shared: true, whole: true, description: '', kind: 'task', status, bucket: 'work', comments: []});
    const items = [item(1, 'Done'), item(2, 'Duplicate'), item(3, 'Done'), item(4, 'Done')];
    let settled = items.map(({uuid, status}, n) => ({id: 'op:' + n, uuid, project, scope, changes: {status}, before: {status: 'To do'}, reason: 'Merged in https://github.com/acme/web/pull/2' + n,
      executor: 'Agent · GPT', author: 'Rae', createdAt: new Date().toISOString(), decider: n === 3 ? 'Ari' : 'Rae'}));
    await context.route('**/*', route => {
      const req = route.request(), {pathname} = new URL(req.url());
      if (isPage(pathname)) return route.fulfill({path: 'ui/index.html', contentType: 'text/html'});
      if (['/app.js','/app.css','/markdown.js','/geist.woff2'].includes(pathname)) return route.fulfill({path: 'ui' + pathname});
      if (pathname !== '/api/projects') return route.abort();
      if (req.method() === 'POST') {
        const body = req.postDataJSON(), [id] = body.undo ?? [], stale = id === 'op:2' ? [id] : [];
        writes.push(body);
        if (id && !stale.length) items.find(i => i.uuid === settled.find(p => p.id === id).uuid).status = 'To do';
        settled = settled.filter(p => p.id !== id);
        return route.fulfill({json: {stale, uuid: body.uuid}});
      }
      return route.fulfill({json: {projects: [{id: project, name: 'Paperlane', scope, shared: true}], items, people: [], me: 'Rae', projectAliases: {}, cloud: 'signed_in', proposals: [], settled,
        workspaces: {[scope]: {version: 'demo', name: 'Shop', writer: 'Rae', people: ['Rae','Ari'], avatars: {}}}}});
    });
    const page = await context.newPage();
    await page.goto('http://127.0.0.1' + shop);
    await page.getByRole('button', {name: '3 changed by agents this week'}).click();
    const dialog = page.getByRole('dialog', {name: /changed by agents/i});
    await dialog.getByRole('heading', {name: 'Closed as duplicate'}).waitFor();
    assert.equal(await dialog.getByRole('button', {name: /Accept|Reject/}).count(), 0);
    if (process.env.SHOTS) await page.screenshot({path: `${process.env.SHOTS}/settled-${width}.png`});
    await dialog.getByRole('article', {name: 'Task 1'}).focus();
    await page.keyboard.press('Backspace');
    await dialog.getByRole('article', {name: 'Task 1'}).getByRole('button', {name: 'Undo'}).click();
    await page.getByText('Put back · Task 1').last().waitFor();
    await dialog.getByRole('heading', {name: '2 changed by agents this week'}).waitFor();
    await dialog.getByRole('article', {name: 'Task 3'}).getByRole('button', {name: 'Undo'}).click();
    await page.getByText('Changed meanwhile, so nothing was put back.').last().waitFor();
    assert.deepEqual(writes, [{action: 'decide', team: 'demo', undo: ['op:0']}, {action: 'decide', team: 'demo', undo: ['op:2']}]);
    assert.deepEqual(items.map(i => i.status), ['To do', 'Duplicate', 'Done', 'Done']);
    await page.keyboard.press('Escape');
    await dialog.waitFor({state: 'hidden'});
    if (process.env.SHOTS) await page.screenshot({path: `${process.env.SHOTS}/settled-line-${width}.png`});
    await page.getByRole('button', {name: '1 changed by agents this week'}).waitFor();
  }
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
  // So do those above it where a group has only one left, and nothing to accept together any more.
  const few = await review(t, undefined, 2, false, 390), one = few.dialog.getByRole('article', {name: 'Add a basket'}), {y: before} = await one.boundingBox();
  await few.dialog.getByRole('article', {name: 'Offer free shipping'}).getByText('Reject', {exact: true}).click();
  await few.dialog.getByRole('heading', {name: '2 changes to confirm'}).waitFor();
  assert.deepEqual([(await one.boundingBox()).y, await few.dialog.getByRole('button', {name: 'all'}).count()], [before, 0]);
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

test('on a phone a change being read stays in place while others come and go, and the list is never empty', async t => {
  const {page, dialog, items, closed, proposals, refresh} = await review(t, undefined, 9, false, 390);
  const list = page.locator('.o-decisions'), read = dialog.getByRole('article', {name: 'Add a page 5'});
  let place;
  const at = async (row = read) => (await row.boundingBox()).y, stays = async row => assert.ok(Math.abs(await at(row) - place) < 2);
  const left = n => dialog.getByRole('heading', {name: n + ' changes to confirm'}).waitFor();
  const inSight = () => list.evaluate(list => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => {
    const box = list.getBoundingClientRect();
    done([...list.querySelectorAll('article')].some(row => { const {top, bottom} = row.getBoundingClientRect(); return Math.min(bottom,box.bottom) - Math.max(top,box.top) > 40; }));
  }))));
  // A whole group that Undo brings back is where it was.
  const first = dialog.getByRole('article', {name: 'Add a basket'});
  place = await at(first);
  await dialog.getByText('Reject all').click();
  await dialog.getByRole('heading', {name: '1 change to confirm'}).waitFor();
  await dialog.getByRole('button', {name: 'Undo'}).click();
  await left(10);
  await stays(first);
  // Someone else decides one above the change being read. No finger lies on another here.
  await page.mouse.move(8, 8);
  await read.evaluate(e => e.scrollIntoView({block: 'center'}));
  place = await at();
  closed.add('check:0');
  await refresh();
  await left(9);
  await stays();
  // Another agent proposes one, so each change says who asks, and the line above them goes.
  await read.evaluate(e => e.scrollIntoView());
  assert.ok(await inSight());
  place = await at();
  proposals.push({...proposals[3], id: 'check:new', executor: 'Agent · Claude'});
  await refresh();
  await left(10);
  await stays();
  closed.add('check:new');
  await refresh();
  await left(9);
  // Another comes back, refused late.
  let answer;
  await page.route('**/api/projects', async route => {
    if (route.request().method() === 'POST') await new Promise(done => { answer = done; });
    return route.fallback();
  });
  items[1].refuse = true;
  await dialog.getByRole('article', {name: 'Offer free shipping'}).getByText('Accept', {exact: true}).click();
  await left(8);
  await read.evaluate(e => e.scrollIntoView({block: 'center'}));
  place = await at();
  answer();
  await left(9);
  await stays();
  await page.unroute('**/api/projects');
  // The one under the keyboard comes along as the phone turns.
  await read.focus();
  await page.keyboard.press('ArrowDown');
  await page.setViewportSize({width: 844, height: 390});
  assert.ok(await inSight());
  assert.ok(await list.evaluate(list => list.querySelector(':focus').getBoundingClientRect().bottom <= list.getBoundingClientRect().bottom));
  // The last ones are decided, all from the same place, and then the phone turns.
  await page.setViewportSize({width: 390, height: 500});
  await dialog.getByRole('article', {name: 'Add a page 6'}).evaluate(e => e.scrollIntoView());
  for (const n of [6,7,8,9]) {
    await dialog.getByRole('article', {name: 'Add a page ' + n}).getByText('Accept', {exact: true}).click();
    await left(14 - n);
    assert.ok(await inSight(), `after page ${n}`);
  }
  await page.setViewportSize({width: 500, height: 390});
  assert.ok(await inSight());
});

test('closed after the last change or task is back, a review gives the focus to the button that came back', async t => {
  const {page, dialog, items} = await review(t, undefined, 2, false, 390);
  await dialog.getByText('Accept all 2').press('Enter');
  await dialog.getByText('Reject', {exact: true}).press('Enter');
  await page.getByRole('button', {name: 'Undo'}).press('Enter');
  await dialog.getByRole('article', {name: 'Add a page 2'}).waitFor();
  await page.keyboard.press('Escape');
  await page.locator('.o-confirm:focus').waitFor();
  await page.getByText('Undone: ').waitFor();
  // Once the new tasks are sorted, the keyboard goes on to the changes that still wait.
  items.push({...items[0], uuid: 'item-new', id: 'P-9', title: 'Show the total', status: 'To do', bucket: 'review'});
  await page.reload();
  const press = name => page.getByRole('button', {name}).press('Enter');
  for (const name of ['1 new to sort', 'Keep', 'Undo']) await press(name);
  await page.getByRole('button', {name: 'Keep'}).waitFor();
  await page.keyboard.press('Escape');
  await page.locator('.o-fresh:not(.o-confirm):focus').waitFor();
  for (const name of ['1 new to sort', 'Keep', 'Back to the backlog']) await press(name);
  await page.locator('.o-confirm:focus').waitFor();
  // As the window gets wide, the button of a list keeps the keyboard, also where what is picked leads on to a text.
  await page.locator('.o-type').focus();
  await page.setViewportSize({width: 900, height: 720});
  await page.locator('.o-type[aria-haspopup=menu]:focus').waitFor();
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
  // One that is known only after the review was closed is left to the message: the next review may be of another project.
  await page.goto('http://127.0.0.1' + shop + '/backlog');
  closed.add('check:1');
  let answer;
  await page.route('**/api/projects', async route => {
    if (route.request().method() === 'POST') await new Promise(done => { answer = done; });
    return route.fallback();
  });
  await page.locator('.o-confirm').click();
  await dialog.getByRole('article', {name: 'Offer free shipping'}).getByText('Reject', {exact: true}).click();
  await dialog.getByText('1 change to confirm').waitFor();
  await page.keyboard.press('Escape');
  await page.locator('.o-confirm').click();
  await dialog.waitFor();
  answer();
  await dialog.getByText('1 change skipped.').waitFor();
  assert.deepEqual(await dialog.getByRole('article').evaluateAll(rows => rows.map(row => row.ariaLabel)), ['Add a page 2']);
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
