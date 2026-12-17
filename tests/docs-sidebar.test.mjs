import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../skills/docs/scripts/sidebar.mjs', import.meta.url));

function sidebar(t, collections) {
  const dir = mkdtempSync(join(tmpdir(), 'oner-docs-sidebar-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'tree.json');
  writeFileSync(file, JSON.stringify({ sections: [{ name: 'Docs', collections }] }));
  return spawnSync(process.execPath, [script, file], { encoding: 'utf8' });
}

const article = (slug, title, nav_title) => ({ slug, title, nav_title });
const many = (prefix, count) => Array.from({ length: count }, (_, i) => article(`${prefix}-${i}`, `${prefix} ${i}`));

test('a clean tree prints as the sidebar opens, with a family of articles closed', t => {
  const result = sidebar(t, [
    { name: 'Getting started', articles: [article('install', 'Install Acme on your site', 'Install'), article('installs', 'Installs')] },
    { name: 'Charts', articles: [article('charts', 'How charts work', 'Overview')], collections: [{ name: 'Types', articles: many('Bar', 10) }] },
  ]);
  assert.equal(result.stdout.trim(), [
    'Docs: 13 articles, 6 rows',
    '  Getting started',
    '    Install',
    '    Installs',
    '  Charts',
    '    Overview',
    '    > Types (closed, 10)',
  ].join('\n'));
  assert.equal(result.status, 0);
});

test('an overloaded tree names each thing in the way', t => {
  const result = sidebar(t, [
    { name: 'Export', articles: [article('a', 'Export settings'), article('b', 'Send a report to the whole team'), article('c', 'Dates'), article('d', 'Dates'), article('e', 'Two-factor sign-in'), article('f', 'Exports in CSV')] },
    { name: 'Support', articles: [article('a', 'Contact us')] },
    { name: 'Fields', articles: many('Part', 11) },
    ...Array.from({ length: 12 }, (_, i) => ({ name: `Group ${i}`, articles: many(`Item ${i}`, 6) })),
  ]);
  assert.deepEqual(result.stdout.split('\n').filter(line => line.startsWith('Docs') && !line.includes('articles,')), [
    'Docs: words 74 of 90 labels are longer than 2 words, keep it within one in five',
    'Docs: rows the sidebar opens with 105, keep it within 95',
    'Docs: top 15 collections, keep it within 14',
    'Docs / Export: repeat "Export settings" repeats the collection\'s name',
    'Docs / Export: label "Send a report to the whole team" is 5 words, keep it within 3',
    'Docs / Export: same "Dates" is there twice',
    'Docs / Export: repeat "Exports in CSV" repeats the collection\'s name',
    'Docs / Support: small holds 1 article, join it to a neighbor',
    'Docs / Support: twice a is also in Docs / Export',
    'Docs / Fields: long has 11 entries, keep it within 10 or group them in subcollections',
  ]);
  assert.equal(result.status, 1);
});
