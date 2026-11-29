#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HOSTS = ['t3', 'codex', 'claude', 'artifact', 'file'];
// The Codex app refuses an inline visualization over this size. Claude's show_widget documents
// no limit, so it takes the same one.
export const INLINE_LIMIT = 1_000_000;
const IMAGE = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif' };
const VIDEO = { '.mp4': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime' };
const SHRINK_STEPS = [[1600, 80], [1280, 72], [960, 64]];
// Codex renders the reference only between these private-use characters.
export const codexReference = (path) => `\u{E200}visualize\u{E202}${JSON.stringify({ path })}\u{E201}`;

export function parseArgs(argv) {
  const opts = { host: null, out: null, title: 'Before and after', pairs: [], shots: [], videos: [] };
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
    } else if (flag === '--shot') {
      const [label, path] = take(2);
      opts.shots.push({ label, path: media(path, IMAGE) });
    } else if (flag === '--video') {
      const [label, path] = take(2);
      opts.videos.push({ label, path: media(path, VIDEO) });
    } else throw new Error(`unknown argument ${flag}`);
  }
  if (!HOSTS.includes(opts.host)) throw new Error(`--host must be one of ${HOSTS.join(', ')}`);
  if (!opts.out) throw new Error('--out is required');
  if (!opts.pairs.length && !opts.shots.length && !opts.videos.length) throw new Error('give at least one --pair, --shot, or --video');
  if (opts.host === 't3' && opts.videos.length) {
    throw new Error('T3 Code embeds a recording in the reply itself: write ![what it shows](/absolute/path.mp4) alone on a line');
  }
  const quoted = opts.host === 't3' && [...opts.pairs.flatMap((p) => [p.before, p.after]), ...opts.shots.map((p) => p.path)].find((p) => p.includes('"'));
  if (quoted) throw new Error(`${quoted}: T3 Code reads the path as written, so rename a capture with a double quote in its path`);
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

export function build(opts, { shrink = shrinkImages } = {}) {
  if (opts.host === 't3') return wrap(opts, fragment(opts, (p) => p));
  if (opts.host !== 'codex' && opts.host !== 'claude') return wrap(opts, fragment(opts, dataUri));
  let html = fragment(opts, dataUri);
  if (Buffer.byteLength(html) <= INLINE_LIMIT) return html;
  const over = () => `the comparison is ${Buffer.byteLength(html)} bytes, over the inline limit of ${INLINE_LIMIT}`;
  const images = [...new Set([...opts.pairs.flatMap((p) => [p.before, p.after]), ...opts.shots.map((p) => p.path)])];
  const recording = 'put a recording on a --host file page instead';
  if (!images.length) throw new Error(`${over()}: ${recording}`);
  for (const [width, quality] of SHRINK_STEPS) {
    const smaller = shrink(images, width, quality);
    if (!smaller) throw new Error(`${over()}, and neither sips nor ImageMagick is installed to re-encode the captures: install ImageMagick, or crop the captures to the part that changed${opts.videos.length ? `, and ${recording}` : ''}`);
    try {
      html = fragment(opts, (p) => dataUri(smaller.get(p) ?? p));
    } finally {
      smaller.cleanup();
    }
    if (Buffer.byteLength(html) <= INLINE_LIMIT) return html;
  }
  throw new Error(`${over()}: crop the captures to the part that changed${opts.videos.length ? `, and ${recording}` : ''}`);
}

const ENCODERS = [
  ['sips', ['-h'], (src, dest, width, quality) => ['-s', 'format', 'jpeg', '-s', 'formatOptions', String(quality), '--resampleWidth', String(width), src, '--out', dest]],
  ['magick', ['-version'], (src, dest, width, quality) => [`${src}[0]`, '-resize', `${width}x>`, '-quality', String(quality), dest]],
  ['convert', ['-version'], (src, dest, width, quality) => [`${src}[0]`, '-resize', `${width}x>`, '-quality', String(quality), dest]],
];

function shrinkImages(images, width, quality) {
  const found = ENCODERS.find(([cmd, probe]) => {
    try {
      execFileSync(cmd, probe, { stdio: 'ignore' });
      return true;
    } catch {
      return false;
    }
  });
  if (!found) return null;
  const [cmd, , argsFor] = found;
  const dir = mkdtempSync(join(tmpdir(), 'compare-'));
  const out = new Map();
  try {
    for (const [i, src] of images.entries()) {
      const dest = join(dir, `${i}.jpg`);
      const narrower = cmd === 'sips' ? Math.min(width, Number(/pixelWidth: (\d+)/.exec(execFileSync('sips', ['-g', 'pixelWidth', src], { encoding: 'utf8' }))?.[1]) || width) : width;
      execFileSync(cmd, argsFor(src, dest, narrower, quality), { stdio: 'ignore' });
      out.set(src, dest);
    }
  } catch (err) {
    rmSync(dir, { recursive: true, force: true });
    throw err;
  }
  return { get: (p) => out.get(p), cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

function fragment(opts, src) {
  const id = `cmp-${randomUUID().slice(0, 8)}`;
  const pairs = opts.pairs.map((p) => `
<section class="cmp" aria-label="${esc(p.label)}: before and after">
  <div class="cmp-head">
    <span class="cmp-title">${esc(p.label)}</span>
    <label class="cmp-switch"><span>Before</span><input type="checkbox" role="switch" checked aria-label="After"><span class="cmp-track" aria-hidden="true"></span><span>After</span></label>
  </div>
  <div class="cmp-frame">
    <img class="cmp-before" src="${src(p.before)}" alt="Before: ${esc(p.label)}">
    <img class="cmp-after" src="${src(p.after)}" alt="After: ${esc(p.label)}">
  </div>
</section>`).join('');
  const shots = opts.shots.map((p) => `
<section class="cmp-shot">
  <div class="cmp-head"><span class="cmp-title">${esc(p.label)}</span></div>
  <div class="cmp-box"><img src="${src(p.path)}" alt="${esc(p.label)}"></div>
</section>`).join('');
  const videos = opts.videos.map((v) => `
<section class="cmp-video">
  <div class="cmp-head"><span class="cmp-title">${esc(v.label)}</span></div>
  <video controls playsinline preload="metadata" src="${src(v.path)}" aria-label="${esc(v.label)}"></video>
</section>`).join('');
  return `<div id="${id}" class="cmp-root${opts.host === 'codex' ? ' cmp-codex' : ''}">
<style>${CSS.replaceAll('#ROOT', `#${id}`)}</style>${pairs}${shots}${videos}
</div>`;
}

const CSS = `
#ROOT{color-scheme:light dark;--cmp-fg:var(--foreground,light-dark(#18181b,#ececee));--cmp-muted:var(--muted-foreground,light-dark(#71717a,#a1a1aa));--cmp-line:var(--border,light-dark(rgba(24,24,27,.12),rgba(255,255,255,.12)));--cmp-track:var(--muted,light-dark(rgba(24,24,27,.06),rgba(255,255,255,.06)));--cmp-off:light-dark(rgba(24,24,27,.2),rgba(255,255,255,.24));--cmp-on:#0a84ff;--cmp-ring:var(--ring,#0a84ff);display:grid;gap:28px;color:var(--cmp-fg);font:14px/1.45 var(--font-sans,ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif)}
#ROOT *{box-sizing:border-box}
#ROOT .cmp-head{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px 16px;margin-bottom:12px}
#ROOT.cmp-codex section:first-of-type .cmp-head{padding-right:96px}
#ROOT .cmp-title{font-size:13px;font-weight:500;min-width:0;overflow-wrap:anywhere}
#ROOT .cmp-switch{position:relative;display:inline-flex;align-items:center;gap:10px;color:var(--cmp-muted);font-size:12px;font-weight:500;line-height:16px;cursor:pointer;user-select:none;-webkit-user-select:none}
#ROOT .cmp-switch input{position:absolute;width:1px;height:1px;margin:0;opacity:0;pointer-events:none}
#ROOT .cmp-track{position:relative;flex:none;width:36px;height:20px;border-radius:999px;background:var(--cmp-off);transition:background-color .15s}
#ROOT .cmp-track::after{content:"";position:absolute;top:2px;left:2px;width:16px;height:16px;border-radius:50%;background:#fff;box-shadow:0 1px 2px rgba(0,0,0,.25);transition:transform .15s}
#ROOT .cmp-switch input:checked+.cmp-track{background:var(--cmp-on)}
#ROOT .cmp-switch input:checked+.cmp-track::after{transform:translateX(16px)}
#ROOT .cmp-switch input:focus-visible+.cmp-track{outline:2px solid var(--cmp-ring);outline-offset:2px}
#ROOT .cmp-switch:has(input:not(:checked)) span:first-child,#ROOT .cmp-switch:has(input:checked) span:last-child{color:var(--cmp-fg)}
#ROOT .cmp-frame,#ROOT .cmp-box{position:relative;overflow:hidden;border-radius:12px;box-shadow:0 0 0 1px var(--cmp-line);background:var(--cmp-track)}
#ROOT .cmp-frame{display:grid}
#ROOT .cmp-frame img{grid-area:1/1;align-self:start}
#ROOT .cmp-frame img,#ROOT .cmp-box img{display:block;width:100%;height:auto}
#ROOT .cmp:has(.cmp-switch input:checked) .cmp-before,#ROOT .cmp:has(.cmp-switch input:not(:checked)) .cmp-after{visibility:hidden}
#ROOT .cmp-video video{display:block;width:100%;height:auto;border-radius:12px;box-shadow:0 0 0 1px var(--cmp-line);background:#000}
@media (pointer:coarse){#ROOT .cmp-switch{padding-block:12px}}
@media (prefers-reduced-motion:reduce){#ROOT *,#ROOT *::after{transition:none!important}}
`;

const PAGE = `
:root{color-scheme:light;--background:#fcfcfc;--foreground:#111;--muted:#f0f0f1;--muted-foreground:#6b6b72;--border:rgba(17,17,17,.1);--card:#fff;--ring:#2563eb}
@media (prefers-color-scheme:dark){:root:not([data-theme="light"]){color-scheme:dark;--background:#111113;--foreground:#ececee;--muted:#1f1f23;--muted-foreground:#9b9ba3;--border:rgba(255,255,255,.1);--card:#2a2a2f;--ring:#60a5fa}}
:root[data-theme="dark"]{color-scheme:dark;--background:#111113;--foreground:#ececee;--muted:#1f1f23;--muted-foreground:#9b9ba3;--border:rgba(255,255,255,.1);--card:#2a2a2f;--ring:#60a5fa}
body{margin:0;background:var(--background);color:var(--foreground)}
main{max-width:960px;margin:0 auto;padding-block:40px 56px;padding-inline:16px}
h1{margin:0 0 28px;font:600 20px/28px ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif}
`;

function wrap(opts, body) {
  if (['t3', 'codex', 'claude'].includes(opts.host)) return body;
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
  console.log(opts.host === 'codex' ? codexReference(out) : out);
}

const real = (path) => {
  try {
    return realpathSync(path);
  } catch {
    return null;
  }
};

if (process.argv[1] && real(process.argv[1]) === real(fileURLToPath(import.meta.url))) {
  try {
    main();
  } catch (err) {
    console.error(`compare: ${err.message}`);
    process.exit(1);
  }
}
