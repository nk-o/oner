#!/usr/bin/env node
// Applies an edits file to an article kept as a file, all fragments or none, so an update changes
// only the text its edits name.
//   node apply-edits.mjs <edits.json> <article file>
// <edits.json> is upload/<slug>.edits.json, or edits/<slug>.json when it links and shows nothing
// to fill. Each oldText must occur exactly once in the text the earlier edits left, or at least once
// with `"replaceAll": true`. Exits 1 without writing when any edit does not apply.
import { readFileSync, writeFileSync } from 'node:fs';

const [editsPath, file] = process.argv.slice(2);
if (!editsPath || !file) {
  console.error('Usage: node apply-edits.mjs <edits.json> <article file>');
  process.exit(2);
}
const { edits } = JSON.parse(readFileSync(editsPath, 'utf8'));
let text = readFileSync(file, 'utf8');
const problems = [];
edits.forEach(({ oldText, newText, replaceAll }, index) => {
  const count = typeof oldText === 'string' && oldText ? text.split(oldText).length - 1 : 0;
  if (typeof newText !== 'string') problems.push(`edit ${index + 1}: no newText`);
  else if (count === 0) problems.push(`edit ${index + 1}: oldText not found`);
  else if (count > 1 && !replaceAll) problems.push(`edit ${index + 1}: oldText occurs ${count} times, make it longer`);
  else text = replaceAll ? text.replaceAll(oldText, () => newText) : text.replace(oldText, () => newText);
});
if (problems.length) {
  console.error(`${file}: nothing written\n${problems.join('\n')}`);
  process.exit(1);
}
writeFileSync(file, text);
console.log(`${edits.length} edits applied to ${file}`);
