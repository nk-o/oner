#!/usr/bin/env node
// Builds the Before/After comparison a run's report shows, in the form the host renders.
// Usage: compare.mjs --host t3|codex|artifact|file --out <file> [--title <text>]
//          --pair <label> <before> <after> [--pair ...] [--video <label> <path> ...]
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const HOSTS = ['t3', 'codex', 'artifact', 'file'];
// The Codex app refuses an inline visualization over this size.
export const CODEX_LIMIT = 1_000_000;
const IMAGE = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif' };
const VIDEO = { '.mp4': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime' };
const SHRINK_STEPS = [[1600, 80], [1280, 72], [960, 64]];

export function parseArgs(argv) {
  const opts = { host: null, out: null, title: 'Before and after', pairs: [], videos: [] };
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    const take = (n) => {
      const values = argv.slice(i + 1, i + 1 + n);
      if (values.length < n || values.some((v) => v.startsWith('--'))) throw new Error(`${flag} takes ${n} value${n > 1 ? 's' : ''}`);
      i += n;
      return values;
    };
    if (flag === '--host') [opts.host] = take(1);
    else if (flag === '--out') [opts.out] = take(1);
    else if (flag === '--title') [opts.title] = take(1);
    else if (flag === '--pair') {
      const [label, before, after] = take(3);
      opts.pairs.push({ label, before: media(before, IMAGE), after: media(after, IMAGE) });
    } else if (flag === '--video') {
      const [label, path] = take(2);
      opts.videos.push({ label, path: media(path, VIDEO) });
    } else throw new Error(`unknown argument ${flag}`);
  }
  if (!HOSTS.includes(opts.host)) throw new Error(`--host must be one of ${HOSTS.join(', ')}`);
  if (!opts.out) throw new Error('--out is required');
  if (!opts.pairs.length && !opts.videos.length) throw new Error('give at least one --pair or --video');
  if (opts.host === 't3' && opts.videos.length) {
    throw new Error('T3 Code embeds a recording in the reply itself: write ![what it shows](/absolute/path.mp4) alone on a line');
  }
  return opts;
}

function media(path, kinds) {
  const abs = resolve(path);
  if (!kinds[extname(abs).toLowerCase()]) throw new Error(`${path}: use one of ${Object.keys(kinds).join(' ')}`);
  if (!statSync(abs, { throwIfNoEntry: false })?.isFile()) throw new Error(`${path}: no such file`);
  return abs;
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const dataUri = (path) => `data:${(IMAGE[extname(path).toLowerCase()] ?? VIDEO[extname(path).toLowerCase()])};base64,${readFileSync(path).toString('base64')}`;

export function build(opts, { shrink = shrinkWithSips } = {}) {
  if (opts.host === 't3') return wrap(opts, fragment(opts, (p) => p));
  if (opts.host !== 'codex') return wrap(opts, fragment(opts, dataUri));
  let html = fragment(opts, dataUri);
  if (Buffer.byteLength(html) <= CODEX_LIMIT) return html;
  const images = [...new Set(opts.pairs.flatMap((p) => [p.before, p.after]))];
  for (const [width, quality] of SHRINK_STEPS) {
    const smaller = shrink(images, width, quality);
    if (!smaller) break;
    try {
      html = fragment(opts, (p) => dataUri(smaller.get(p) ?? p));
    } finally {
      smaller.cleanup();
    }
    if (Buffer.byteLength(html) <= CODEX_LIMIT) return html;
  }
  throw new Error(`the comparison is ${Buffer.byteLength(html)} bytes, over the Codex limit of ${CODEX_LIMIT}: crop the captures to the part that changed, or drop a video`);
}

// Re-encodes images as JPEG no wider than `width`, with macOS sips. Returns null without sips.
function shrinkWithSips(images, width, quality) {
  const dir = mkdtempSync(join(tmpdir(), 'compare-'));
  const out = new Map();
  try {
    for (const [i, src] of images.entries()) {
      const dest = join(dir, `${i}.jpg`);
      const size = execFileSync('sips', ['-g', 'pixelWidth', src], { encoding: 'utf8' });
      const resample = Number(/pixelWidth: (\d+)/.exec(size)?.[1]) > width ? ['--resampleWidth', String(width)] : [];
      execFileSync('sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', String(quality), ...resample, src, '--out', dest], { stdio: 'ignore' });
      out.set(src, dest);
    }
  } catch {
    rmSync(dir, { recursive: true, force: true });
    return null;
  }
  return { get: (p) => out.get(p), cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

const CHEVRONS = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M9 6 3 12l6 6M15 6l6 6-6 6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';

function fragment(opts, src) {
  const id = `cmp-${randomUUID().slice(0, 8)}`;
  const pairs = opts.pairs.map((p) => `
<section class="cmp" data-mode="compare" aria-label="${esc(p.label)}: before and after">
  <div class="cmp-head">
    <span class="cmp-title">${esc(p.label)}</span>
    <div class="cmp-seg" role="group" aria-label="Show">
      <button type="button" data-show="before" aria-pressed="false">Before</button>
      <button type="button" data-show="compare" aria-pressed="true">Compare</button>
      <button type="button" data-show="after" aria-pressed="false">After</button>
    </div>
  </div>
  <div class="cmp-frame" style="--pos:50%">
    <div class="cmp-layer"><img src="${esc(src(p.before))}" alt="Before: ${esc(p.label)}" draggable="false"></div>
    <div class="cmp-layer cmp-after"><img src="${esc(src(p.after))}" alt="After: ${esc(p.label)}" draggable="false"></div>
    <span class="cmp-tag cmp-tag-before" aria-hidden="true">Before</span>
    <span class="cmp-tag cmp-tag-after" aria-hidden="true">After</span>
    <span class="cmp-line" aria-hidden="true"></span>
    <input class="cmp-range" type="range" min="0" max="100" step="1" value="50" aria-label="Divider, Before on the left, After on the right">
    <span class="cmp-knob" aria-hidden="true">${CHEVRONS}</span>
  </div>
</section>`).join('');
  const videos = opts.videos.map((v) => `
<section class="cmp-video">
  <div class="cmp-head"><span class="cmp-title">${esc(v.label)}</span></div>
  <video controls playsinline preload="metadata" src="${esc(src(v.path))}" aria-label="${esc(v.label)}"></video>
</section>`).join('');
  return `<div id="${id}" class="cmp-root${opts.host === 'codex' ? ' cmp-codex' : ''}">
<style>${CSS.replaceAll('#ROOT', `#${id}`)}</style>${pairs}${videos}
<script>(${behave.toString()})(${JSON.stringify(id)});</script>
</div>`;
}

// Runs in the page. Kept free of outer references so toString() carries all of it.
function behave(id) {
  const root = document.getElementById(id);
  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  for (const el of root.querySelectorAll('.cmp')) {
    const frame = el.querySelector('.cmp-frame');
    const range = el.querySelector('.cmp-range');
    const buttons = el.querySelectorAll('[data-show]');
    const tagBefore = el.querySelector('.cmp-tag-before');
    const tagAfter = el.querySelector('.cmp-tag-after');
    let split = 50;
    let timer = 0;
    const paint = (mode, pos, animate) => {
      clearTimeout(timer);
      el.classList.toggle('is-anim', animate && !reduce.matches);
      if (animate) timer = setTimeout(() => el.classList.remove('is-anim'), 320);
      el.dataset.mode = mode;
      frame.style.setProperty('--pos', `${pos}%`);
      range.value = String(pos);
      range.setAttribute('aria-valuetext', `${Math.round(pos)}% Before`);
      for (const b of buttons) b.setAttribute('aria-pressed', String(b.dataset.show === mode));
      tagBefore.classList.toggle('is-hidden', pos < 14);
      tagAfter.classList.toggle('is-hidden', pos > 86);
    };
    const drag = (pos) => {
      split = Math.round(Math.min(100, Math.max(0, pos)) * 10) / 10;
      paint('compare', split, false);
    };
    for (const b of buttons) {
      b.addEventListener('click', () => {
        const mode = b.dataset.show;
        if (el.dataset.mode !== mode) paint(mode, mode === 'before' ? 100 : mode === 'after' ? 0 : split, true);
      });
    }
    const at = (e) => {
      const r = frame.getBoundingClientRect();
      return ((e.clientX - r.left) / r.width) * 100;
    };
    frame.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      frame.setPointerCapture(e.pointerId);
      range.focus({ preventScroll: true });
      drag(at(e));
      e.preventDefault();
    });
    frame.addEventListener('pointermove', (e) => {
      if (frame.hasPointerCapture(e.pointerId)) drag(at(e));
    });
    range.addEventListener('input', () => drag(Number(range.value)));
  }
}

const CSS = `
#ROOT{--cmp-fg:var(--foreground,#18181b);--cmp-muted:var(--muted-foreground,#71717a);--cmp-line:var(--border,rgba(24,24,27,.12));--cmp-track:var(--muted,rgba(24,24,27,.06));--cmp-on:var(--card,var(--background,#fff));--cmp-ring:var(--ring,#2563eb);--cmp-ease:cubic-bezier(.2,.8,.2,1);display:grid;gap:28px;color:var(--cmp-fg);font:14px/1.45 var(--font-sans,ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif)}
#ROOT *{box-sizing:border-box}
#ROOT .cmp-head{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px 16px;margin-bottom:12px}
#ROOT.cmp-codex section:first-of-type .cmp-head{padding-right:96px}
#ROOT .cmp-title{font-size:13px;font-weight:500;min-width:0;overflow-wrap:anywhere}
#ROOT .cmp-seg{display:inline-flex;gap:2px;padding:3px;border-radius:999px;background:var(--cmp-track)}
#ROOT .cmp-seg button{appearance:none;border:0;margin:0;background:transparent;color:var(--cmp-muted);font:inherit;font-size:12px;font-weight:500;line-height:16px;padding:6px 14px;border-radius:999px;cursor:pointer;transition:background-color .15s,color .15s,box-shadow .15s}
#ROOT .cmp-seg button:hover{color:var(--cmp-fg)}
#ROOT .cmp-seg button[aria-pressed="true"]{background:var(--cmp-on);color:var(--cmp-fg);box-shadow:0 0 0 1px var(--cmp-line),0 1px 2px rgba(0,0,0,.08)}
#ROOT .cmp-seg button:focus-visible{outline:2px solid var(--cmp-ring);outline-offset:2px}
#ROOT .cmp-frame{position:relative;display:grid;overflow:hidden;border-radius:12px;box-shadow:0 0 0 1px var(--cmp-line);background:var(--cmp-track);cursor:ew-resize;touch-action:pan-y;user-select:none;-webkit-user-select:none}
#ROOT .cmp-layer{grid-area:1/1;align-self:start}
#ROOT .cmp-layer img{display:block;width:100%;height:auto;pointer-events:none;-webkit-user-drag:none}
#ROOT .cmp-after{clip-path:inset(0 0 0 var(--pos))}
#ROOT .cmp-tag{position:absolute;top:12px;padding:3px 8px;border-radius:999px;background:rgba(9,9,11,.5);color:#fff;font-size:11px;font-weight:500;line-height:16px;letter-spacing:.02em;-webkit-backdrop-filter:blur(8px);backdrop-filter:blur(8px);pointer-events:none;transition:opacity .2s}
#ROOT .cmp-tag-before{left:12px}
#ROOT .cmp-tag-after{right:12px}
#ROOT .cmp-tag.is-hidden{opacity:0}
#ROOT .cmp-line{position:absolute;top:0;bottom:0;left:var(--pos);width:2px;margin-left:-1px;background:#fff;box-shadow:0 0 0 .5px rgba(0,0,0,.2),0 0 10px rgba(0,0,0,.22);pointer-events:none;transition:opacity .2s}
#ROOT .cmp-knob{position:absolute;top:50%;left:clamp(22px,var(--pos),calc(100% - 22px));display:grid;place-items:center;width:36px;height:36px;margin:-18px 0 0 -18px;border-radius:50%;background:rgba(255,255,255,.94);color:#18181b;box-shadow:0 0 0 1px rgba(0,0,0,.06),0 2px 8px rgba(0,0,0,.22);-webkit-backdrop-filter:blur(8px);backdrop-filter:blur(8px);pointer-events:none;transition:opacity .2s,box-shadow .15s,transform .15s}
#ROOT .cmp-frame:hover .cmp-knob{transform:scale(1.06)}
#ROOT .cmp-range{position:absolute;inset:0;width:100%;height:100%;margin:0;opacity:0;pointer-events:none}
#ROOT .cmp-range:focus-visible~.cmp-knob{box-shadow:0 0 0 3px var(--cmp-ring),0 2px 8px rgba(0,0,0,.22)}
#ROOT .cmp:not([data-mode="compare"]) .cmp-line,#ROOT .cmp:not([data-mode="compare"]) .cmp-knob{opacity:0}
#ROOT .cmp.is-anim .cmp-after{transition:clip-path .28s var(--cmp-ease)}
#ROOT .cmp.is-anim .cmp-line,#ROOT .cmp.is-anim .cmp-knob{transition:left .28s var(--cmp-ease),opacity .2s}
#ROOT .cmp-video video{display:block;width:100%;height:auto;border-radius:12px;box-shadow:0 0 0 1px var(--cmp-line);background:#000}
@media (pointer:coarse){#ROOT .cmp-seg button{padding:10px 16px}#ROOT .cmp-knob{width:44px;height:44px;margin:-22px 0 0 -22px}}
@media (prefers-reduced-motion:reduce){#ROOT *{transition:none!important}}
`;

// A page host has no theme of its own to lend, so the page carries one, light and dark.
const PAGE = `
:root{color-scheme:light;--background:#fcfcfc;--foreground:#111;--muted:#f0f0f1;--muted-foreground:#6b6b72;--border:rgba(17,17,17,.1);--card:#fff;--ring:#2563eb}
@media (prefers-color-scheme:dark){:root:not([data-theme="light"]){color-scheme:dark;--background:#111113;--foreground:#ececee;--muted:#1f1f23;--muted-foreground:#9b9ba3;--border:rgba(255,255,255,.1);--card:#2a2a2f;--ring:#60a5fa}}
:root[data-theme="dark"]{color-scheme:dark;--background:#111113;--foreground:#ececee;--muted:#1f1f23;--muted-foreground:#9b9ba3;--border:rgba(255,255,255,.1);--card:#2a2a2f;--ring:#60a5fa}
body{margin:0;background:var(--background);color:var(--foreground)}
main{max-width:960px;margin:0 auto;padding-block:40px 56px;padding-inline:16px}
h1{margin:0 0 28px;font:600 20px/28px ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif}
`;

function wrap(opts, body) {
  if (opts.host === 't3' || opts.host === 'codex') return body;
  const page = `<title>${esc(opts.title)}</title>
<style>${PAGE}</style>
<main><h1>${esc(opts.title)}</h1>
${body}
</main>`;
  if (opts.host === 'artifact') return page;
  return `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
${page.replace('<main>', '</head>\n<body>\n<main>')}
</body>
</html>`;
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  const html = build(opts);
  const out = resolve(opts.out);
  writeFileSync(out, html);
  console.log(opts.host === 'codex' ? `visualize${JSON.stringify({ path: out })}` : out);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (err) {
    console.error(`compare: ${err.message}`);
    process.exit(1);
  }
}
