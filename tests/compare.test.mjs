import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, before, test } from 'node:test';
import { deflateSync } from 'node:zlib';
import { CODEX_LIMIT, build, codexReference, parseArgs } from '../skills/oneshot/compare.mjs';

const SCRIPT = fileURLToPath(new URL('../skills/oneshot/compare.mjs', import.meta.url));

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
  assert.throws(() => build(opts, { shrink: () => null }), /neither sips nor ImageMagick/);
});

test('the Codex CLI prints the reference Codex renders, even when run through a symlink', () => {
  const out = join(dir, 'cli.html');
  const link = join(dir, 'link.mjs');
  symlinkSync(SCRIPT, link);
  const printed = execFileSync('node', [link, '--host', 'codex', '--out', out, '--pair', 'Card', red, blue], { encoding: 'utf8' }).trim();
  assert.equal(printed, `\u{E200}visualize\u{E202}{"path":${JSON.stringify(out)}}\u{E201}`);
  assert.equal(printed, codexReference(out));
  assert.ok(existsSync(out));
});

test('a new screen with no Before goes in as a single shot', () => {
  for (const host of ['t3', 'codex']) {
    const html = build(args(host, '--shot', 'New panel', red));
    assert.equal(html.match(/<img /g)?.length, 1, host);
    assert.ok(!html.includes('role="switch"'), host);
  }
});

test('T3 gets a capture path as written, since its inliner reads the attribute literally', () => {
  const sub = join(dir, "R&D's <shots>");
  mkdirSync(sub);
  const odd = join(sub, 'after.png');
  writeFileSync(odd, png(10, 10, [0, 0, 0]));
  assert.ok(build(args('t3', '--shot', 'New', odd)).includes(`src="${odd}"`));
});

test('a Codex recording over the limit is sent to a file page, not to an image encoder', () => {
  const mp4 = join(dir, 'big.mp4');
  writeFileSync(mp4, Buffer.alloc(CODEX_LIMIT));
  assert.throws(() => build(args('codex', '--video', 'Flow', mp4), { shrink: () => null }), /--host file page/);
});

test('T3 refuses a capture path with a double quote, which it cannot inline', () => {
  const odd = join(dir, 'a"b.png');
  writeFileSync(odd, png(10, 10, [0, 0, 0]));
  assert.throws(() => args('t3', '--pair', 'Card', odd, blue), /double quote/);
});

test('a label is escaped, so it cannot break out of the markup', () => {
  const html = build(args('t3', '--pair', '<img src=x onerror=alert(1)>', red, blue));
  assert.ok(!html.includes('<img src=x'));
});

test('the switch keeps its principles in a real browser', { skip: !playwright && reason }, async () => {
  const browser = await playwright.chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 728, height: 900 } });
    await page.setContent(build(args('file', '--pair', 'One', red, blue, '--pair', 'Two', tall, red)));
    const one = page.locator('.cmp').nth(0);
    const two = page.locator('.cmp').nth(1);
    const shown = (el) => el.locator('.cmp-frame img').evaluateAll((imgs) => imgs.filter((i) => getComputedStyle(i).visibility === 'visible').map((i) => i.className));
    const sw = (el) => el.getByRole('switch');

    assert.deepEqual(await shown(one), ['cmp-after'], 'After shows first');
    assert.equal(await sw(one).isChecked(), true, 'the switch starts on');
    const labels = (el) => el.locator('.cmp-switch > span:not(.cmp-track)').evaluateAll((s) => s.map((x) => getComputedStyle(x).color));
    const [offLabel, onLabel] = await labels(one);
    assert.notEqual(offLabel, onLabel, 'the label of the side shown stands out');
    assert.equal(onLabel, await one.evaluate((el) => getComputedStyle(el).color));

    await one.locator('.cmp-switch').click();
    assert.deepEqual(await shown(one), ['cmp-before'], 'one click shows Before');
    await one.locator('.cmp-switch').click();
    assert.deepEqual(await shown(one), ['cmp-after'], 'a second click in the same place shows After again');
    assert.deepEqual(await shown(two), ['cmp-after'], 'pairs do not share state');

    await sw(one).focus();
    await page.keyboard.press('Space');
    assert.deepEqual(await shown(one), ['cmp-before'], 'Space flips it from the keyboard');

    const durations = await one.locator('.cmp-frame img').evaluateAll((imgs) => imgs.map((i) => getComputedStyle(i).transitionDuration));
    assert.deepEqual(durations, ['0s', '0s'], 'the images swap with no transition');

    const height = () => two.locator('.cmp-frame').evaluate((f) => f.getBoundingClientRect().height);
    const tallHeight = await height();
    await two.locator('.cmp-switch').click();
    assert.equal(await height(), tallHeight, 'the frame keeps the taller height, so nothing below it moves');
    assert.deepEqual(await shown(two), ['cmp-before']);

    await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'));
    await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
    const [track, page_] = await one.locator('.cmp-track').evaluate((t) => {
      const bg = getComputedStyle(document.body).backgroundColor;
      const ctx = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d');
      const lum = (...fills) => {
        for (const fill of fills) {
          ctx.fillStyle = fill;
          ctx.fillRect(0, 0, 1, 1);
        }
        const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
        return (r + g + b) / 3;
      };
      return [lum(bg, getComputedStyle(t).backgroundColor), lum(bg)];
    });
    assert.ok(track - page_ > 25, `the off switch stands out on a dark page under a light system (${track} vs ${page_})`);
  } finally {
    await browser.close();
  }
});
