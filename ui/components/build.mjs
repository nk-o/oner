import { build } from 'esbuild';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { compile } from 'tailwindcss';

const sources = readdirSync('.').filter(file => /\.tsx$/.test(file)).sort();
const candidates = sources.flatMap(file => [...readFileSync(file, 'utf8').matchAll(/className="([^"]+)"/g)].flatMap(match => match[1].split(' ')));
const compiler = await compile('@theme { --spacing: 0.25rem; } @tailwind utilities;');
const css = ['style.css', 'settings.css'].map(file => readFileSync(file, 'utf8')).join('\n');
writeFileSync('../app.css', compiler.build(candidates) + css);

const result = await build({
  entryPoints: ['app.tsx', 'markdown.js'], bundle: true, format: 'esm', minify: true,
  external: ['./markdown.js'], supported: { 'template-literal': false },
  metafile: true, outdir: '..', legalComments: 'inline',
});
const packages = new Set(['node_modules/tailwindcss']);
for (const path of Object.keys(result.metafile.inputs)) {
  const match = path.match(/^node_modules\/(?:@[^/]+\/)?[^/]+/);
  if (match) packages.add(match[0]);
}
const notices = new Map();
for (const dir of [...packages].sort()) {
  const file = readdirSync(dir).find(f => /^license(\.\w+)?$/i.test(f));
  if (!file) { console.log('Check license for', dir); continue; }
  const license = readFileSync(dir + '/' + file, 'utf8').replaceAll('\r\n', '\n').trim();
  if (!notices.has(license)) notices.set(license, []);
  notices.get(license).push(dir.slice('node_modules/'.length));
}
writeFileSync('NOTICES.txt', [...notices].map(([text, names]) => names.join(', ') + '\n\n' + text + '\n').join('\n'));
