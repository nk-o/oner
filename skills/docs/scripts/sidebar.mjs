#!/usr/bin/env node
// Prints a planned help-center tree as its sidebar first opens, and flags what overloads it.
//   node sidebar.mjs <run>/tree.json
// tree.json is described in references/structure.md. Findings go last, one per line as
// `<section> / <collection>: <rule> <message>`, and any finding exits 1.
import { readFileSync } from 'node:fs';

// Measured on published docs with a 900 px window: a sidebar of 81 rows was about three screens
// and still easy to scan, one of 115 rows took four.
const MAX_ROWS = 80;
// The same easy sidebar had 12 groups, the longest of 10 entries.
const MAX_TOP = 12;
const MAX_IN_COLLECTION = 10;
const MAX_WORDS = 4;

const [path] = process.argv.slice(2);
if (!path) {
  console.error('Usage: node sidebar.mjs <run>/tree.json');
  process.exit(2);
}
const tree = JSON.parse(readFileSync(path, 'utf8'));
if (!Array.isArray(tree.sections)) {
  console.error(`${path} has no sections`);
  process.exit(2);
}

const findings = [];
const places = new Map();
// A hyphenated word is one word, and the articles a, an and the cost a reader nothing.
const words = (text) => text.toLowerCase().split(/\s+/)
  .map((word) => word.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ''))
  .filter((word) => word && !['a', 'an', 'the'].includes(word));
// "Notification settings" repeats the collection "Notifications".
const key = (text) => ` ${words(text).map((word) => word.replace(/s$/, '')).join(' ')} `;
const label = (article) => article.nav_title || article.title || article.slug || '(no title)';
const articles = (collection) => collection.articles ?? [];
const children = (collection) => collection.collections ?? [];
const count = (collection) =>
  articles(collection).length + children(collection).reduce((sum, child) => sum + count(child), 0);

function check(collection, where) {
  const report = (rule, message) => findings.push(`${where}: ${rule} ${message}`);
  const total = count(collection);
  if (total < 2) report('small', `holds ${total} article${total === 1 ? '' : 's'}, join it to a neighbor`);
  const rows = articles(collection).length + children(collection).length;
  if (rows > MAX_IN_COLLECTION) report('long', `has ${rows} entries, keep it within ${MAX_IN_COLLECTION} or group them in subcollections`);

  const seen = new Set();
  for (const article of articles(collection)) {
    const entry = label(article);
    const plain = words(entry).join(' ');
    if (!article.title) report('title', `${entry} has no title`);
    if (words(entry).length > MAX_WORDS) report('label', `"${entry}" is ${words(entry).length} words, keep it within ${MAX_WORDS}`);
    if (key(entry).includes(key(collection.name))) report('repeat', `"${entry}" repeats the collection's name`);
    if (seen.has(plain)) report('same', `"${entry}" is there twice`);
    seen.add(plain);
    if (places.has(article.slug)) report('twice', `${article.slug} is also in ${places.get(article.slug)}`);
    else places.set(article.slug, where);
  }
  for (const child of children(collection)) check(child, `${where} / ${child.name}`);
}

for (const section of tree.sections) {
  const top = section.collections ?? [];
  const lines = top.flatMap((collection) => [
    `  ${collection.name}`,
    ...articles(collection).map((article) => `    ${label(article)}`),
    ...children(collection).map((child) => `    > ${child.name} (closed, ${count(child)})`),
  ]);
  const total = top.reduce((sum, collection) => sum + count(collection), 0);
  console.log(`${section.name}: ${total} articles, ${lines.length} rows`);
  console.log(lines.join('\n'), '\n');
  if (lines.length > MAX_ROWS) findings.push(`${section.name}: rows the sidebar opens with ${lines.length}, keep it within ${MAX_ROWS}`);
  if (top.length > MAX_TOP) findings.push(`${section.name}: top ${top.length} collections, keep it within ${MAX_TOP}`);
  for (const collection of top) check(collection, `${section.name} / ${collection.name}`);
}

for (const finding of findings) console.log(finding);
process.exit(findings.length > 0 ? 1 : 0);
