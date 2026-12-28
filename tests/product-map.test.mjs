import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { after, before, describe, test } from 'node:test';
import { isPage } from '../ui/project-model.mjs';

const scope = 'a'.repeat(64), project = `team:${scope}:p-000000000001`, url = 'http://127.0.0.1/project/paperlane-000000000001';
let browser;
async function shop(t, path, {old, readOnly, broken, changes, others = [], width = 1280, ...more} = {}) {
  const context = await browser.newContext({viewport: {width, height: 800}, hasTouch: width < 760, isMobile: width < 760, reducedMotion: 'reduce'});
  t.after(() => context.close());
  context.setDefaultTimeout(4000);
  const map = [
    {id: 'pages', name: 'Pages', zone: 'Storefront', icon: 'layout', place: 1},
    {id: 'gallery', name: 'Gallery', parent: 'pages', uses: {cart: 'Add to cart'}},
    {id: 'carousel', name: 'Image carousel', what: 'Swipe between product photos.', parent: 'gallery'},
    {id: 'video', name: 'Video slides', note: 'Pro', parent: 'gallery'},
    {id: 'cart', name: 'Cart', what: 'Filling in and paying for an order.', zone: 'Selling', place: 2},
    {id: 'checkout', name: 'Checkout', parent: 'cart'},
    {id: 'stock', name: 'Stock', what: 'Keeps the inventory.', zone: 'Operations', place: 3},
    {id: 'reports', name: 'Reports', what: 'Отчеты.', zone: 'Operations', place: 4},
    {id: 'returns', name: 'Returns', note: 'Pay in the shop only', parent: 'cart'},
  ].map(p => ({parent: null, what: '', course: null, keep: [], ...p}));
  const items = ['Save a basket', 'Preview a banner', 'Export inventory', 'Other work', 'Name a basket', 'Count a basket'].map((title,n) => ({title, uuid: `item-${n}`, id: `P-${n+1}`,
    scope, project, shared: true, whole: true, description: '', status: 'To do', bucket: 'work', comments: [], kind: 'task', ...(n < 2 && {plan: 'Spring'}), ...(n > 3 && {parentId: 'P-1'}),
    ...(!old && {parts: [['cart'],['gallery','cart'],['stock'],['missing'],['cart'],['stock']][n]})}));
  const writes = [], reads = [];
  await context.route('**/*', route => {
    const req = route.request(), {pathname, searchParams} = new URL(req.url());
    if (isPage(pathname)) return route.fulfill({path: 'ui/index.html', contentType: 'text/html'});
    if (['/app.js','/app.css','/markdown.js','/geist.woff2'].includes(pathname)) return route.fulfill({path: 'ui' + pathname});
    if (pathname !== '/api/projects') return route.abort();
    if (req.method() === 'POST') {
      const body = req.postDataJSON();
      writes.push(body);
      if (body.changes?.parts?.[0] === 'checkout') return route.fulfill({status: 409, json: {error: 'Placement changed elsewhere.'}});
      if (body.action === 'map') for (const [id,values] of Object.entries(body.parts)) {
        const part = map.find(p => p.id === id);
        if (Object.entries(body.before[id]).some(([key,value]) => part[key] !== value)) return route.fulfill({status: 409, json: {error: 'The map changed meanwhile. Try again'}});
        Object.assign(part,values);
      }
      if (body.action === 'edit') Object.assign(items.find(i => i.uuid === body.uuid),body.changes);
      return route.fulfill({json: {id: project, uuid: body.uuid}});
    }
    if (searchParams.has('record')) return route.fulfill({json: {item: items.find(i => [i.id,i.uuid].includes(searchParams.get('record')))}});
    const requested = searchParams.get('map');
    reads.push(requested);
    if (requested && broken) return route.fulfill({status: 503, json: {error: 'Busy'}});
    const p = {id: project, name: 'Paperlane', scope, shared: true, readOnly, ...more, ...(!old && {mapped: map.length, ...(requested === project && {map, changes})})};
    return route.fulfill({json: {projects: [p, ...others], items, people: [], me: 'Rae', projectAliases: {}, cloud: 'signed_in',
      workspaces: {[scope]: {version: 'demo', name: 'Shop', writer: 'Rae', people: ['Rae'], avatars: {}}}}});
  });
  const page = await context.newPage();
  await page.goto(url + path);
  await page.locator('.o-tabs').waitFor();
  return {page, writes, reads, map, items};
}

describe('product', {concurrency: 4, skip: !process.env.PLAYWRIGHT_CORE && 'Set PLAYWRIGHT_CORE to run Chromium'}, () => {
before(async () => { browser = await createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE).chromium.launch(); });
after(() => browser.close());

test('a level has its own address, also with the keyboard, Escape and browser Back', async t => {
  const {page, reads} = await shop(t, '');
  await page.getByRole('link', {name: 'Product'}).click();
  await page.locator('[data-node=pages] .b-press').dblclick();
  await page.locator('.l-frame h1').waitFor();
  assert.match(page.url(), /part=pages/);
  await page.locator('[data-node=gallery] .m-name').press('Enter');
  await page.locator('.l-feat').first().waitFor();
  assert.match(page.url(), /part=gallery/);
  await page.reload();
  assert.equal(await page.locator('.l-frame h1').innerText(), 'Gallery');
  await page.keyboard.press('Escape');
  await page.waitForURL(/part=pages/);
  await page.locator('[data-node=gallery] .m-name:focus').press('Enter');
  await page.waitForURL(/part=gallery/);
  await page.locator('.l-frame h1:focus').waitFor();
  await page.goBack();
  await page.waitForURL(/part=pages/);
  await page.goBack();
  await page.waitForURL(/part=gallery/);
  await page.getByRole('button', {name: 'Up a level'}).dblclick();
  await page.waitForURL(/part=pages/);
  await page.waitForTimeout(600);
  await page.locator('.l-path').getByText('Paperlane').click();
  await page.locator('.b-board').waitFor();
  assert.deepEqual(reads.slice(0,2), [null,project]);
  await page.getByRole('link', {name: 'Today'}).click();
  await page.goto(new URL('/', url).href);
  await page.locator('.o-tabs').waitFor();
  const asked = reads.length;
  await page.getByRole('link', {name: 'Backlog'}).click();
  await page.locator('.o-page .o-row').first().waitFor();
  assert.deepEqual(reads.slice(asked), [null]);
});

test('a map that does not come leaves tasks and the backlog in reach', async t => {
  const {page, reads} = await shop(t, '/backlog', {broken: true});
  await page.locator('.o-page .o-row a').filter({hasText: 'Save a basket'}).click();
  await page.locator('.o-record h1, .o-record [aria-label=Title]').filter({hasText: 'Save a basket'}).first().waitFor();
  assert.ok(reads.includes(project));
  assert.equal(await page.locator('.o-beside').getByText('Part', {exact: true}).count(), 0);
  await page.goto(url + '/product');
  await page.getByText('Could not load the map').waitFor();
  await Promise.all([page.waitForRequest(r => r.url().includes('map=')), page.getByRole('button', {name: 'Retry'}).click()]);
});

test('a task shows what it touches; a plan shows its tasks and only what they are about', async t => {
  const {page} = await shop(t, '/product');
  const lit = () => page.locator('.b-card[data-on]').evaluateAll(list => list.map(e => e.dataset.node));
  assert.equal(await page.locator('[data-node=cart] .b-sum').innerText(), '1');
  await page.locator('[data-node=pages] .b-press').click();
  await page.locator('.o-beside').getByRole('button', {name: 'Preview a banner'}).click();
  assert.deepEqual(await lit(), ['pages','cart']);
  await page.locator('.b-board > svg > path.used').waitFor({state: 'attached'});
  await page.getByRole('link', {name: 'Open task'}).waitFor();
  await page.keyboard.press('Escape');
  assert.deepEqual(await lit(), []);
  await page.getByRole('button', {name: 'Open Pages'}).first().waitFor();
  await page.keyboard.press('Escape');
  await page.getByRole('button', {name: /Spring/}).click();
  assert.deepEqual(await lit(), ['pages','cart']);
  assert.deepEqual((await page.locator('.o-beside .o-tie').allInnerTexts()).sort(), ['Preview a banner','Save a basket']);
  await page.locator('.s-back:focus').press('Enter');
  await page.locator('.o-beside [title=Spring]:focus').waitFor();
});

test('a held card keeps its links in words through scrolling, and a line in them goes on to the next card', async t => {
  const {page, map} = await shop(t, '/product');
  map.push(...['Mail', 'Search', 'Themes'].map(name => ({id: name.toLowerCase(), name, parent: null, what: '', zone: 'Operations', keep: [], uses: {cart: name + ' reads orders'}})));
  map.find(p => p.id === 'cart').uses = {stock: 'What is left', reports: 'Totals'};
  map.find(p => p.id === 'reports').uses = {cart: 'Sales'};
  map.find(p => p.id === 'checkout').uses = {stock: 'What was sold'};
  await page.reload();
  const press = id => page.locator(`[data-node=${id}] .b-press`), near = kind => page.locator(`.b-card[data-near=${kind}]`).evaluateAll(list => list.map(e => e.dataset.node).sort()), lines = () => page.locator('.b-board > svg > path').count();
  // What a card shows may not move the others from under the pointer.
  const tall = () => page.locator('.o-page').evaluate(e => e.scrollHeight), rest = await tall();
  await press('cart').hover();
  await page.locator('[data-held=peek]').waitFor();
  assert.equal(await tall(), rest);
  assert.equal(await page.locator('[data-node=reports] .b-what').innerText(), 'Sales\nTotals');
  await page.mouse.move(2, 400);
  await page.locator('.b-board:not([data-held])').waitFor();
  await press('cart').click();
  assert.equal(await tall(), rest);
  await page.setViewportSize({width: 1280, height: 420});
  await page.locator('.o-page').evaluate(e => e.scrollTo(0, e.scrollHeight));
  await page.mouse.move(2, 400);
  await page.waitForTimeout(150);
  assert.deepEqual([await near('used'), await near('uses'), await lines()], [['mail','pages','reports','search','themes'], ['stock'], 7]);
  const side = page.locator('.o-beside .b-ends');
  assert.deepEqual(await side.allInnerTexts().then(list => list.map(text => text.split('\n').map(line => line.trim()).filter(Boolean))), [['Used by','5','Pages','Add to cart','Reports','Sales','Mail','Mail reads orders','Search','Search reads orders','Themes','Themes reads orders'], ['Uses','2','Stock','What is left','What was sold','Reports','Totals']]);
  await side.getByRole('button', {name: 'Stock'}).click();
  await page.locator('[data-node=stock][data-me]').waitFor();
  assert.deepEqual(await near('used'), ['cart']);
  await page.keyboard.press('Escape');
  await page.locator('.b-board:not([data-held])').waitFor();
  await press('pages').click();
  await page.setViewportSize({width: 1280, height: 1400});
  const board = await page.locator('.b-board').boundingBox();
  await page.mouse.click(board.x - 10, board.y + 200);
  await page.locator('.b-board:not([data-held=pin])').waitFor();
  // Opened from a held card, a part has the keyboard on its title.
  await press('cart').click();
  await press('cart').press('Enter');
  await page.locator('.l-frame h1:focus').waitFor();
  await page.goBack();
  await page.locator('.b-board').waitFor();
  // Where nothing stands beside the map, the words go under it, and on a phone into the card.
  await press('cart').press('Enter');
  await page.getByRole('button', {name: 'Hide details'}).click();
  await page.locator('.b-below').getByText('What is left').waitFor();
  await page.setViewportSize({width: 390, height: 800});
  await page.locator('[data-node=cart] .b-inside').getByRole('button', {name: 'Stock'}).press('Enter');
  await page.locator('[data-node=stock] .b-press:focus').waitFor();
  await page.setViewportSize({width: 1280, height: 800});
  // The words on a neighbour change with the first press, and the second still opens it.
  await press('cart').dblclick();
  await page.waitForURL(/part=cart/);
});

test('all products stand on one map with what each uses; one without a map stands there only for its links', async t => {
  const other = (n, name, more) => ({id: `team:${scope}:p-00000000000${n}`, name, scope, shared: true, mapped: 0, ...more});
  const {page, reads} = await shop(t, '', {others: [other(2, 'Skylark', {mapped: 4, related: [project], usesFor: {[project]: 'Its order page'}}), other(3, 'Icons', {related: []}), other(4, 'Diary', {}), other(5, 'Lantern', {mapped: 2, related: [`team:${scope}:p-000000000003`]})]});
  await page.goto('http://127.0.0.1/');
  await page.getByRole('link', {name: 'Products'}).waitFor();
  const asked = reads.length;
  await page.getByRole('link', {name: 'Products'}).click();
  await page.waitForURL(/\/product\?view=map$/);
  assert.deepEqual((await page.locator('.b-card b').allInnerTexts()).sort(), ['Icons','Lantern','Paperlane','Skylark']);
  await page.locator('.b-card', {hasText: 'Paperlane'}).locator('.b-press').click();
  await page.locator('.o-beside').getByText('Its order page').waitFor();
  assert.equal(await page.locator('.b-card[data-near=used] b').innerText(), 'Skylark');
  assert.ok(reads.slice(asked).every(id => !id));
  await page.locator('.o-beside').getByRole('link', {name: 'Open Paperlane'}).click();
  await page.waitForURL(/paperlane.*\/product/);
  await page.locator('[data-node=cart]').waitFor();
  await page.getByRole('button', {name: 'Up a level'}).press('Enter');
  await page.waitForURL(/\/product\?view=map$/);
  await page.locator('.b-card', {hasText: 'Paperlane'}).locator('button:focus').waitFor();
  await page.reload();
  await page.locator('.b-card', {hasText: 'Lantern'}).waitFor();
  const old = await shop(t, '', {old: true});
  await old.page.goto('http://127.0.0.1/product');
  await old.page.locator('.o-tabs [aria-current]', {hasText: 'Today'}).waitFor();
  assert.equal(await old.page.getByRole('link', {name: 'Products'}).count(), 0);
});

test('growth counts a change once for each top part and says what stands out; without changes there is none', async t => {
  const day = ago => new Date(Date.now() - ago * 864e5).toISOString().slice(0, 10);
  const changes = [...Array(6).fill({at: day(6), parts: ['gallery','carousel','stock']}), ...Array(5).fill({at: day(7), parts: ['pages','checkout']}), {at: day(83), parts: ['cart']}, {at: day(84), parts: ['reports']}, {at: day(1), parts: ['gone']}];
  const other = `team:${scope}:p-000000000002`, {page, map, items} = await shop(t, '/product', {changes, weeks: [1,0,0,0,0,0,0,0,0,0,5,7], fresh: 2, others: [{id: other, name: 'Skylark', scope, shared: true, mapped: 4}]});
  // A main task of another product hides none of this one's.
  items.push({...items[3], title: 'Bigger shop', uuid: 'item-9', id: 'S-1', project: other, parts: []});
  items[2].parentId = 'S-1';
  map.find(p => p.id === 'carousel').since = day(2);
  await page.reload();
  await page.getByRole('button', {name: 'Growth'}).click();
  const rows = () => page.locator('a.g-row').evaluateAll(list => list.map(e => [e.querySelector('b').innerText, e.querySelector('[role=img]').ariaLabel, ...[...e.querySelectorAll('small')].map(s => s.textContent)]));
  assert.deepEqual(await rows(), [
    ['Pages', '11 changes in 12 weeks, 6 this week', '11 changes in 4 weeks', '1 new', '1 planned'], ['Stock', '6 changes in 12 weeks, 6 this week', '6 changes in 4 weeks', '', '2 planned'],
    ['Cart', '6 changes in 12 weeks, 0 this week', '5 changes in 4 weeks', '', '1 planned'], ['Reports', '0 changes in 12 weeks, 0 this week', '', '', '']]);
  assert.deepEqual((await page.locator('.g-notes > *').allInnerTexts()).map(text => text.split('\n')[0]), ['Pages takes the most work', 'Pages and Stock change together']);
  assert.match(await page.locator('.g-notes > *').first().innerText(), /11 of the 12 changes in the last 4 weeks/);
  await page.locator('.g-notes a', {hasText: 'change together'}).click();
  await page.waitForURL(/part=stock/);
  // Back, the keyboard goes on from what was pressed: the sentence or the row, though both lead to one part.
  await page.goBack();
  await page.locator('.g-notes a:focus', {hasText: 'change together'}).waitFor();
  await page.locator('a.g-row[data-node=stock]').press('Enter');
  await page.waitForURL(/part=stock/);
  await page.goBack();
  await page.locator('a.g-row[data-node=stock]:focus').waitFor();
  const news = page.locator('.o-beside a', {hasText: 'Image carousel'});
  await news.press('Enter');
  await page.waitForURL(/part=carousel/);
  await page.goBack();
  await page.locator('.o-beside a:focus', {hasText: 'Image carousel'}).waitFor();
  // An address that names a part opens the part, whichever view was left last.
  await page.goto(url + '/product?part=cart');
  await page.locator('.l-frame h1', {hasText: 'Cart'}).waitFor();
  await page.goto(url + '/product?view=growth');
  await page.getByRole('button', {name: 'Up a level'}).click();
  await page.waitForURL(/\/product\?view=growth$/);
  assert.deepEqual(await rows(), [['Paperlane', '13 changes in 12 weeks, 7 this week', '12 changes in 4 weeks', '2 new', '4 planned']]);
  assert.match(await page.locator('.g-still').innerText(), /Skylark/);
  // The view left last is there again, over all products too.
  await page.getByRole('link', {name: 'Backlog'}).click();
  await page.getByRole('link', {name: 'Products'}).click();
  await page.locator('a.g-row', {hasText: 'Paperlane'}).click();
  await page.waitForURL(/\/product\?view=growth$/);
  // Back leaves Growth for the map it was opened from.
  await page.goto(url.replace(/project.*/, 'product?view=map'));
  await page.locator('.b-board').waitFor();
  await page.goto(url.replace(/project.*/, 'product'));
  await page.locator('.b-board').waitFor();
  await page.getByRole('button', {name: 'Growth'}).click();
  await page.locator('a.g-row').first().waitFor();
  await page.goBack();
  await page.locator('.b-board').waitFor();
  // A held part may go inside another while it is looked at.
  await page.goto(url + '/product?view=map');
  await page.locator('[data-node=stock] .b-press').click();
  await page.getByRole('heading', {name: 'Changes'}).waitFor();
  map.find(p => p.id === 'stock').parent = 'cart';
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await page.locator('[data-node=stock]').waitFor({state: 'detached'});
  await page.getByRole('heading', {name: 'Most depends on'}).or(page.getByRole('heading', {name: 'Plans'})).first().waitFor();
  const {page: old} = await shop(t, '/product?view=growth');
  await old.locator('.b-board').waitFor();
  assert.equal(await old.getByRole('button', {name: 'Growth'}).count(), 0);
  assert.equal(new URL(old.url()).search, '?view=map');
});

test('on a phone a pressed card stays under the finger, and a task picked in it opens from its own line', async t => {
  const {page} = await shop(t, '/product', {width: 390}), {width} = await page.locator('[data-node=pages]').boundingBox();
  await page.setViewportSize({width: 390, height: 420});
  await page.locator('[data-node=cart] .b-press').tap();
  await page.locator('[data-node=cart] .b-inside').waitFor();
  // Later than the second press of a double one.
  await page.waitForTimeout(600);
  const stock = page.locator('[data-node=stock]');
  await stock.evaluate(e => { e.closest('.o-page').scrollTop += e.getBoundingClientRect().top - 200; });
  const {y} = await stock.boundingBox();
  await stock.locator('.b-press').tap();
  await stock.locator('.b-inside').waitFor();
  assert.ok(Math.abs((await stock.boundingBox()).y - y) < 2);
  await page.setViewportSize({width: 390, height: 800});
  await page.locator('.o-page').evaluate(e => { e.scrollTop = 0; });
  // The arrow is not to be seen yet, so a tap on its place holds the card as any other.
  await page.locator('[data-node=pages]').tap({position: {x: width - 18, y: 20}});
  await page.locator('[data-node=pages] .b-inside').waitFor();
  await page.locator('.m-task').filter({hasText: 'Preview'}).click();
  await page.getByRole('link', {name: 'Open Preview a banner'}).click();
  await page.locator('.o-record :is(h1,[aria-label=Title])').filter({hasText: 'Preview a banner'}).first().waitFor();
  // The way up finds the card it came from under others that now stand in one column.
  await page.goto(url + '/product?part=reports');
  await page.getByRole('button', {name: 'Up a level'}).press('Enter');
  await page.locator('[data-node=reports] .b-press:focus').waitFor();
  // Back finds the place, though the columns are known only once the board has measured itself.
  await page.setViewportSize({width: 390, height: 420});
  const scroll = () => page.locator('.o-page').evaluate(e => e.scrollTop);
  await page.locator('.o-page').evaluate(e => { e.scrollTop = 1e4; });
  const left = await scroll();
  assert.ok(left > 100);
  await page.getByRole('button', {name: 'Features'}).click();
  await page.locator('.x-center').waitFor();
  await page.goBack();
  await page.locator('.b-board').waitFor();
  assert.equal(await scroll(), left);
  // The words of a held card are folded on the way back, and the card itself is in sight.
  await page.locator('[data-node=cart] .b-press').tap();
  await page.locator('[data-node=cart] .b-inside').waitFor();
  await page.locator('.b-inside').evaluate(e => { e.closest('.o-page').scrollTop += e.getBoundingClientRect().bottom - 130; });
  await page.getByRole('button', {name: 'Show details'}).click();
  await page.getByRole('button', {name: 'Open Cart'}).last().click();
  await page.locator('.l-frame h1', {hasText: 'Cart'}).waitFor();
  await page.goBack();
  await page.locator('.b-board').waitFor();
  const {y: top, height} = await page.locator('[data-node=cart]').boundingBox();
  assert.ok(top + height > 100 && top < 420, `${top}`);
});

test('on a phone a part is corrected over its details, and a new name is not lost by accident', async t => {
  const {page, writes, items} = await shop(t, '/product?part=gallery', {width: 390});
  await page.getByRole('button', {name: 'Show details'}).click();
  const form = page.getByRole('dialog', {name: 'Gallery'});
  await page.getByRole('button', {name: 'Edit part'}).click();
  await form.getByRole('button', {name: 'Rename'}).click();
  await page.keyboard.type(' of photos');
  await page.keyboard.press('Escape');
  await form.getByText('Unsaved changes in Paperlane').waitFor();
  // A press beside with a mouse leaves the keyboard in the words, on a touch screen too.
  await page.mouse.click(8, 8);
  await page.keyboard.type(' and films');
  assert.equal(await form.getByRole('textbox').inputValue(), 'Gallery of photos and films');
  // A tap beside puts the keyboard away, and what is typed after it does not reach the page below.
  await page.touchscreen.tap(8, 8);
  await page.keyboard.type('new');
  assert.equal(await page.locator('.o-dock textarea').inputValue(), '');
  await form.getByRole('button', {name: 'Close', exact: true}).click();
  // Opened by a key, the card starts on its first line.
  await page.locator('[aria-label="Edit part"]:focus').press('Enter');
  await form.locator('button:focus').getByText('Rename').waitFor();
  await form.getByRole('button', {name: 'Edit description'}).click();
  await page.keyboard.type('Swipe them.');
  await form.getByRole('button', {name: 'Save'}).click();
  await form.waitFor({state: 'hidden'});
  assert.deepEqual(writes.map(w => w.parts), [{gallery: {what: 'Swipe them.'}}]);
  await page.locator('.o-beside [data-field=course]').click();
  await page.getByRole('dialog', {name: 'Course'}).getByRole('button', {name: 'Develop'}).click();
  await page.locator('.o-beside [data-field=course]').getByText('Develop').waitFor();
  assert.equal(await page.locator('.o-sheet[data-open]').count(), 1);
  // A form that opens over the keyboard of another has its line in sight at once.
  await page.setViewportSize({width: 667, height: 131});
  await page.getByRole('button', {name: 'Add a rule'}).click();
  await page.waitForFunction(() => { const e = document.activeElement, {left, top} = e.getBoundingClientRect(); return e.ariaLabel === 'Must stay true' && [10,27].every(y => document.elementFromPoint(left + 24, top + y) === e); });
  await page.keyboard.press('Escape');
  await page.setViewportSize({width: 390, height: 800});
  // Two quick taps on the facing edges of two fields are two taps.
  await page.getByRole('button', {name: 'Add a rule'}).click();
  const rule = page.getByRole('dialog', {name: 'Add a rule'}), at = name => rule.getByRole('textbox', {name}).boundingBox();
  await rule.getByRole('textbox', {name: 'Why'}).tap({trial: true});
  const text = await at('Must stay true'), why = await at('Why');
  await page.touchscreen.tap(text.x + 60, text.y + text.height - 1);
  await page.touchscreen.tap(why.x + 60, why.y + 1);
  await page.keyboard.type('Readers expect it.');
  assert.equal(await rule.getByRole('textbox', {name: 'Why'}).inputValue(), 'Readers expect it.');
  // On its side, over a keyboard, the last of several lines is in sight before the next letter, and the cross stays.
  await rule.getByRole('textbox', {name: 'Must stay true'}).fill('A photo opens where it was pressed. '.repeat(8));
  await page.setViewportSize({width: 667, height: 131});
  await page.waitForFunction(() => { const {top, bottom} = document.activeElement.getBoundingClientRect(); return bottom <= innerHeight && top < 60; });
  assert.ok((await rule.getByRole('button', {name: 'Close', exact: true}).boundingBox()).y < 60);
  // So is another line that is being changed as the keyboard grows.
  await rule.getByRole('textbox', {name: 'Must stay true'}).evaluate(e => { e.setSelectionRange(240, 240); e.scrollTop = 0; });
  await page.setViewportSize({width: 667, height: 111});
  await page.waitForFunction(() => {
    const {selectionEnd} = document.activeElement, {left, right, top, bottom} = document.activeElement.getBoundingClientRect(), at = (x, y) => document.caretPositionFromPoint(x, y).offset;
    return at(left + 12, top + 14) <= selectionEnd && selectionEnd <= at(right - 12, Math.min(bottom, innerHeight) - 14);
  });
  // Where the window has room for them, details stay in the sheet only as long as words hold them there.
  await page.setViewportSize({width: 1440, height: 800});
  await rule.getByRole('button', {name: 'Cancel'}).click();
  await page.locator('.o-beside[data-docked] :focus').getByText('Add a rule').waitFor();
  assert.equal(await page.locator('.o-sheet').count(), 0);
  // Without words they do so at once, and the keyboard stays on its line, also when that gets another value.
  await page.setViewportSize({width: 600, height: 800});
  await page.getByRole('button', {name: 'Show details'}).click();
  await page.locator('.o-sheet [data-field=course]').focus();
  await page.setViewportSize({width: 1440, height: 800});
  await page.locator('.o-beside[data-docked] [data-field=course]:focus').waitFor();
  await page.setViewportSize({width: 600, height: 800});
  await page.getByRole('button', {name: 'Show details'}).click();
  await page.locator('.o-sheet [data-field=course]').press('Enter');
  await page.setViewportSize({width: 1440, height: 800});
  await page.getByRole('button', {name: 'Keep as is'}).click();
  await page.locator('.o-beside[data-docked] [data-field=course]:focus').getByText('Keep as is').waitFor();
  // So it does where they lie over the page and the phone is turned upright.
  await page.setViewportSize({width: 844, height: 390});
  await page.getByRole('button', {name: 'Show details'}).click();
  await page.locator('.o-beside [data-field=course]').focus();
  await page.setViewportSize({width: 390, height: 844});
  await page.locator('.o-beside [data-field=course][aria-haspopup=dialog]:focus').waitFor();
  // Two tasks of one name are two lines.
  items[1].title = items[0].title;
  await page.setViewportSize({width: 600, height: 800});
  await page.goto(url + '/product?part=cart');
  await page.getByRole('button', {name: 'Show details'}).click();
  await page.locator('.o-sheet a', {hasText: 'Save a basket'}).last().focus();
  await page.setViewportSize({width: 1440, height: 800});
  assert.match(await page.locator('.o-beside[data-docked] a:focus').getAttribute('href'), /P-2/);
});

test('features answer five ways and take a reader straight to the explanation', async t => {
  const {page} = await shop(t, '/product?view=features');
  const field = page.getByRole('searchbox');
  for (const [query,answer] of [['unlisted','No, nothing like this'],['αναφορές','Nothing found. The map is in another language'],['αναφορές σε CSV','Nothing found. The map is in another language'],['404','No, nothing like this'],['zz','No, nothing like this'],['video filter','Nothing exactly like this, but close'],['basket','Not yet, but it is planned'],['other work','Not yet, but it is planned'],['vid sli','Yes, with a limit'],['paying','Yes, with a limit'],['im car','Yes, it can'],['swiped photo','Yes, it can'],['galleries','Yes, it can'],['reporting','Yes, it can'],['can it do reports','Yes, it can'],['inventory','Yes, it can'],['banned','No, nothing like this'],['отчёты','Yes, it can'],['is there a way to export the inventory','Not yet, but it is planned'],['is it possible to have reports','Yes, it can'],['cards','No, nothing like this'],['files','No, nothing like this'],['отчётность','No, nothing like this'],['swiped photo','Yes, it can']]) {
    await field.fill(query);
    assert.equal(await page.locator('.c-found b').innerText(), answer);
  }
  await page.locator('.c-found button').first().click();
  await page.getByText('Swipe between product photos.').waitFor();
  assert.match(page.url(), /part=carousel/);
  await page.reload();
  await page.locator('.c-about').waitFor();
  await page.goBack();
  assert.equal(await field.inputValue(), 'swiped photo');
  await page.locator('.c-found button:focus').getByText('Image carousel').waitFor();
  await field.fill('video');
  await page.locator('.c-found button').first().click();
  await page.locator('li > [data-on]').getByText('Video slides').waitFor();
  await page.goBack();
  await field.fill('the');
  await page.locator('.c-tiles').waitFor();
});

test('the backlog follows the map, separating secondary work and keeping the part for new tasks', async t => {
  const {page} = await shop(t, '/backlog');
  const headings = page.locator('.o-page .o-section h2 a');
  await headings.first().waitFor();
  assert.deepEqual(await headings.allTextContents(), ['Pages','Cart','Stock','No part']);
  const count = async name => [await page.locator('.o-page .o-section', {has: page.locator('h2 a', {hasText: name})}).locator('.o-row').count(), Number(await page.locator(`.o-beside [title=${name}] small`).innerText())];
  assert.deepEqual([await count('Cart'), await count('Stock')], [[1,1],[2,2]]);
  const phone = await shop(t, '/backlog', {width: 390});
  await phone.page.getByRole('button', {name: 'Tasks, 5'}).waitFor();
  assert.equal(await phone.page.locator('.o-page .o-row').count(), 5);
  // The list comes anew for a part, and the keyboard goes on from the chip that names it.
  const order = phone.page.locator('.o-view');
  await order.press('Enter');
  await phone.page.locator('.option').filter({hasText: 'Part'}).last().press('Enter');
  await phone.page.locator('.o-choose .option').filter({hasText: 'Cart'}).press('Enter');
  await phone.page.locator('.o-unpart:focus').filter({hasText: 'Cart'}).press('Enter');
  await phone.page.locator('.o-view:focus').waitFor();
  await page.locator('.o-beside [title=Cart]').click();
  await page.getByText('Also touches Cart').waitFor();
  assert.match(page.url(), /part=cart/);
  assert.equal(await page.locator('.o-page .o-row').count(), 2);
  await page.getByText('Backlog · Cart').waitFor();
  await page.locator('.o-beside [title=Reports]').click();
  await page.getByText('No tasks in Reports').waitFor();
  await page.getByRole('button', {name: 'Group by: Part'}).click();
  await page.getByRole('menuitemradio', {name: 'Status'}).click();
  await page.reload();
  await page.getByRole('button', {name: 'Group by: Status'}).waitFor();
});

test('a placement changes at once, Undo sends the old list and a refusal rolls back', async t => {
  const {page, writes} = await shop(t, '/backlog');
  await page.locator('.o-page .o-row a').filter({hasText: 'Preview a banner'}).first().click();
  const field = page.locator('.o-beside [data-field=parts]');
  await field.click();
  await page.getByRole('menuitemradio', {name: 'Stock'}).click();
  await page.locator('.o-toast').getByText('Undo', {exact:true}).click();
  await page.waitForFunction(() => document.querySelector('[data-field=parts]')?.textContent.includes('Gallery'));
  await page.locator('.o-toast').getByText('Redo', {exact:true}).waitFor();
  assert.deepEqual(writes.map(w => [w.before.parts,w.changes.parts]), [[['gallery','cart'],['stock','cart']],[['stock','cart'],['gallery','cart']]]);
  await field.click();
  await page.locator('.o-seek').waitFor();
  assert.deepEqual(await page.locator('.o-choose .option').allInnerTexts(), ['Pages','Gallery','Cart','Stock','Reports','No part']);
  await page.locator('.o-seek').fill('check');
  await page.keyboard.press('Enter');
  await page.locator('.o-toast').getByText(/elsewhere/).waitFor();
  assert.match(await field.innerText(), /Gallery/);
});

test('a course correction and its Undo guard the field that changed; a lost level goes up', async t => {
  const {page, writes, map} = await shop(t, '/product?part=gallery');
  await page.locator('[data-field=course]').click();
  await page.getByRole('menuitemradio', {name: 'Develop'}).click();
  await page.locator('.o-toast').getByText('Undo', {exact:true}).click();
  await page.locator('.o-toast').getByText('Redo', {exact:true}).waitFor();
  assert.deepEqual(writes.map(w => w.before), [{gallery:{course:null}},{gallery:{course:'develop'}}]);
  await page.getByRole('button', {name: 'Edit part'}).click();
  await page.getByRole('button', {name: 'Rename'}).click();
  await page.getByRole('textbox', {name: 'Name'}).fill('Photos');
  map[1].name = 'Pictures';
  await page.getByRole('button', {name: 'Save'}).click();
  await page.getByText('The map changed meanwhile. Try again').waitFor();
  await page.locator('.l-frame h1', {hasText: 'Pictures'}).waitFor();
  await page.getByRole('button', {name: 'Save'}).click();
  await page.locator('.l-frame h1', {hasText: 'Photos'}).waitFor();
  map.splice(1,3);
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await page.waitForURL(/part=pages/);
});

test('read-only maps have no correction controls; an older snapshot falls back to Today', async t => {
  const {page} = await shop(t, '/product?part=pages', {readOnly: true});
  await page.locator('.l-frame').waitFor();
  assert.equal(await page.locator('[data-field=course], [aria-label="Edit part"]').count(), 0);
  const old = await shop(t, '/product', {old: true});
  assert.equal(await old.page.locator('.o-tabs [aria-current]').innerText(), 'Today');
  await old.page.getByRole('link', {name: 'Backlog'}).click();
  await old.page.locator('.o-page .o-row').first().waitFor();
  assert.equal(await old.page.getByText(/^(Product|Part|Parts)$/).count(), 0);
  assert.ok(old.reads.every(id => !id));
});
});
