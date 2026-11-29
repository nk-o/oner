import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { deflateSync } from 'node:zlib';
import { CODEX_LIMIT, build, parseArgs } from '../skills/oneshot/compare.mjs';

function loadPlaywright() {
  const require = createRequire(import.meta.url);
  if (process.env.PLAYWRIGHT_CORE) return require(process.env.PLAYWRIGHT_CORE);
  for (const id of ['playwright-core', 'playwright']) {
    try {
      return require(id);
    } catch {}
  }
  return null;
}

const playwright = loadPlaywright();
const reason = 'no playwright-core: set PLAYWRIGHT_CORE to its path to run these';

function png(width, height, [r, g, b], noise = false) {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (buf) => {
    let c = 0xffffffff;
    for (const byte of buf) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type), data]);
    const sum = Buffer.alloc(4);
    sum.writeUInt32BE(crc(body));
    return Buffer.concat([len, body, sum]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const row = Buffer.alloc(1 + width * 3);
  const rows = [];
  for (let y = 0; y < height; y++) {
    const line = Buffer.from(row);
    for (let x = 0; x < width; x++) {
      const n = noise ? Math.floor(Math.random() * 256) : 0;
      line[1 + x * 3] = noise ? n : r;
      line[2 + x * 3] = noise ? (n * 7) & 255 : g;
      line[3 + x * 3] = noise ? (n * 13) & 255 : b;
    }
    rows.push(line);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(Buffer.concat(rows))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

let dir;
let red;
let blue;
let tall;
before(() => {
  dir = mkdtempSync(join(tmpdir(), 'compare-test-'));
  red = join(dir, 'red.png');
  blue = join(dir, 'blue.png');
  tall = join(dir, 'tall.png');
  writeFileSync(red, png(400, 200, [220, 40, 40]));
  writeFileSync(blue, png(400, 200, [40, 40, 220]));
  writeFileSync(tall, png(400, 300, [40, 160, 40]));
});
after(() => rmSync(dir, { recursive: true, force: true }));

const args = (host, ...rest) => parseArgs(['--host', host, '--out', join(dir, `${host}.html`), ...rest]);

test('T3 gets a fragment that names the images by absolute path, for the host to inline', () => {
  const html = build(args('t3', '--pair', 'Card', red, blue));
  assert.ok(html.includes(`src="${red}"`) && html.includes(`src="${blue}"`));
  assert.ok(!html.includes('data:image'));
  assert.doesNotMatch(html, /<html|<body|<head|<!doctype/i);
});

test('T3 refuses a video, because the reply embeds it', () => {
  const mp4 = join(dir, 'flow.mp4');
  writeFileSync(mp4, Buffer.from('not really a video'));
  assert.throws(() => args('t3', '--video', 'Flow', mp4), /reply itself/);
});

test('Codex and the page hosts carry the images inline, since they cannot read the disk', () => {
  for (const host of ['codex', 'artifact', 'file']) {
    const html = build(args(host, '--pair', 'Card', red, blue));
    assert.equal(html.match(/src="data:image\/png;base64,/g)?.length, 2, host);
  }
  assert.match(build(args('file', '--pair', 'Card', red, blue)), /^<!doctype html>/);
  assert.doesNotMatch(build(args('artifact', '--pair', 'Card', red, blue)), /<html|<body|<head/);
});

test('Codex output over the size limit is re-encoded smaller, or refused with the fix', () => {
  const noisyA = join(dir, 'noisy-a.png');
  const noisyB = join(dir, 'noisy-b.png');
  writeFileSync(noisyA, png(500, 500, [0, 0, 0], true));
  writeFileSync(noisyB, png(500, 500, [0, 0, 0], true));
  const opts = args('codex', '--pair', 'Noisy', noisyA, noisyB);
  const small = join(dir, 'small.jpg');
  writeFileSync(small, Buffer.alloc(1000));
  const html = build(opts, { shrink: (images) => ({ get: () => small, cleanup() {} }) });
  assert.ok(Buffer.byteLength(html) <= CODEX_LIMIT);
  assert.equal(html.match(/data:image\/jpeg;base64,/g)?.length, 2);
  assert.throws(() => build(opts, { shrink: () => null }), /over the Codex limit/);
});

test('a label is escaped, so it cannot break out of the markup', () => {
  const html = build(args('t3', '--pair', '<img src=x onerror=alert(1)>', red, blue));
  assert.ok(!html.includes('<img src=x'));
});

test('the widget keeps its principles in a real browser', { skip: !playwright && reason }, async () => {
  const browser = await playwright.chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 728, height: 900 } });
    await page.setContent(build(args('file', '--pair', 'One', red, blue, '--pair', 'Two', red, tall)));
    const one = page.locator('.cmp').nth(0);
    const two = page.locator('.cmp').nth(1);
    const pos = (el) => el.locator('.cmp-frame').evaluate((f) => f.style.getPropertyValue('--pos'));
    const mode = (el) => el.getAttribute('data-mode');
    const toggle = (el) => el.locator('.cmp-toggle');
    const afterShowsAt = (el, x) => el.locator('.cmp-frame').evaluate((f, x) => {
      const r = f.getBoundingClientRect();
      return document.elementsFromPoint(r.left + r.width * x, r.top + 10).some((n) => n.classList.contains('cmp-after'));
    }, x);
    await page.emulateMedia({ reducedMotion: 'reduce' });

    assert.equal(await pos(one), '50%');
    assert.equal(await mode(one), 'compare');

    await toggle(one).click();
    assert.equal(await pos(one), '0%', 'the first click shows the whole After');
    assert.ok(await afterShowsAt(one, 0.02));
    await toggle(one).click();
    assert.equal(await pos(one), '100%', 'a second click in the same place shows the whole Before');
    assert.ok(!(await afterShowsAt(one, 0.98)));
    await toggle(one).click();
    assert.equal(await pos(one), '0%', 'and a third flips back');
    assert.equal(await toggle(one).getAttribute('aria-label'), 'Show Before');
    assert.equal(await pos(two), '50%', 'pairs do not share state');

    const box = await one.locator('.cmp-frame').boundingBox();
    await page.mouse.move(box.x + box.width * 0.25, box.y + 20);
    await page.mouse.down();
    assert.equal(await mode(one), 'compare', 'a drag returns to the divider');
    assert.equal(await pos(one), '25%');
    assert.ok(!(await afterShowsAt(one, 0.2)) && (await afterShowsAt(one, 0.3)), 'Before left of the divider, After right of it');
    await page.mouse.move(box.x + box.width + 80, box.y + 20);
    assert.equal(await pos(one), '100%', 'the drag survives leaving the frame and stops at the edge');
    await page.mouse.move(box.x + box.width * 0.4, box.y + 20);
    await page.mouse.up();
    assert.equal(await pos(one), '40%');
    assert.ok(!(await one.locator('.cmp-range').evaluate((r) => r.matches(':focus-visible'))), 'a mouse drag shows no keyboard focus ring');

    await one.locator('.cmp-range').focus();
    await page.keyboard.press('ArrowLeft');
    assert.equal(await pos(one), '39%', 'an arrow moves one percent');
    await page.keyboard.press('End');
    assert.equal(await pos(one), '100%');
    await page.keyboard.press('Home');
    assert.equal(await pos(one), '0%');
    await toggle(one).click();
    await one.locator('.cmp-range').focus();
    await page.keyboard.press('ArrowRight');
    assert.equal(await mode(one), 'compare', 'a key on the divider returns to it');

    await page.setViewportSize({ width: 360, height: 900 });
    const narrow = await one.locator('.cmp-frame').boundingBox();
    await page.mouse.move(narrow.x + narrow.width * 0.18, narrow.y + 20);
    await page.mouse.down();
    await page.mouse.up();
    assert.ok(await one.locator('.cmp-tag-before').evaluate((t) => t.classList.contains('is-hidden')), 'the divider never cuts through a tag on a narrow frame');
    assert.ok(!(await one.locator('.cmp-tag-after').evaluate((t) => t.classList.contains('is-hidden'))));
    await page.setViewportSize({ width: 728, height: 900 });

    const heights = await two.locator('.cmp-layer img').evaluateAll((imgs) => imgs.map((i) => i.getBoundingClientRect().height));
    const frame = await two.locator('.cmp-frame').boundingBox();
    assert.equal(Math.round(frame.height), Math.round(Math.max(...heights)), 'the frame takes the taller image');
    assert.ok(heights[1] > heights[0]);

    await toggle(one).click();
    assert.ok(!(await one.evaluate((el) => el.classList.contains('is-anim'))), 'reduced motion does not animate');
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await toggle(one).click();
    assert.ok(await one.evaluate((el) => el.classList.contains('is-anim')), 'a switch animates');
    await one.locator('.cmp-range').focus();
    await page.keyboard.press('ArrowLeft');
    assert.ok(!(await one.evaluate((el) => el.classList.contains('is-anim'))), 'a key on the divider does not');
  } finally {
    await browser.close();
  }
});
