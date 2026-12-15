import { build } from 'esbuild';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';

const result = await build({
  entryPoints: ['controls.jsx'], bundle: true, format: 'esm', minify: true,
  supported: { 'template-literal': false }, metafile: true, outfile: '../product-controls.js', legalComments: 'inline',
});
const packages = new Set();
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
