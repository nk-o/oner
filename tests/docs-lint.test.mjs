import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../skills/docs/scripts/lint.mjs', import.meta.url));

function lint(t, type, body) {
  const dir = mkdtempSync(join(tmpdir(), 'oner-docs-lint-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'export.md');
  writeFileSync(file, `---\ntitle: Export a report\nid: a1\ntype: ${type}\nslug: export-report\ncollection: Reports\nsources: src/export.ts\n---\n${body}\n`);
  const { stdout } = spawnSync(process.execPath, [script, file], { encoding: 'utf8' });
  return stdout.replaceAll(`${file}:`, '').trim();
}

const parts = count => Array.from({ length: count }, (_, i) => `## Part ${i + 1}\n\nText.\n`).join('\n');

test('a guide holds twelve parts, a reference as many as it needs', t => {
  assert.equal(lint(t, 'guide', parts(12)), '');
  assert.match(lint(t, 'guide', parts(13)), /^57 length has 13 parts/);
  assert.equal(lint(t, 'reference', parts(13)), '');
  assert.equal(lint(t, 'guide', `<!-- lint-ignore length -->\n${parts(13)}`), '');
  assert.equal(lint(t, 'guide', `<!-- lint-ignore dash,length -->\n${parts(13)}`), '');
  assert.equal(lint(t, 'guide', `${parts(12)}\n\`\`\`md\n## In a sample\n\`\`\``), '');
});

test('a paragraph stays within 80 words, a table row does not count', t => {
  const words = count => Array(count).fill('word').join(' ');
  assert.equal(lint(t, 'how-to', words(80)), '');
  assert.match(lint(t, 'how-to', words(81)), /^9 paragraph is 81 words/);
  assert.match(lint(t, 'how-to', `${words(41)}\n${words(40)}`), /^9 paragraph is 81 words/);
  assert.match(lint(t, 'how-to', `**Format** ${words(80)}`), /^9 paragraph is 81 words/);
  assert.equal(lint(t, 'how-to', `${words(41)}\n\n${words(40)}`), '');
  assert.equal(lint(t, 'how-to', `| ${words(81)} |`), '');
  assert.equal(lint(t, 'how-to', `- ${words(41)}\n  ${words(41)}\n  ${words(40)}`), '');
});
