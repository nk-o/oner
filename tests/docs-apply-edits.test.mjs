import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../skills/docs/scripts/apply-edits.mjs', import.meta.url));
const article = '---\ntitle: Export a report\n---\n\n1. Open **Reports**.\n2. Click **Export CSV**.\n';

function apply(t, edits) {
  const dir = mkdtempSync(join(tmpdir(), 'oner-docs-apply-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, 'export.md'), article);
  writeFileSync(join(dir, 'edits.json'), JSON.stringify({ edits }));
  const result = spawnSync(process.execPath, [script, join(dir, 'edits.json'), join(dir, 'export.md')], { encoding: 'utf8' });
  return { ...result, text: readFileSync(join(dir, 'export.md'), 'utf8') };
}

test('every fragment is replaced and the rest of the file stays byte for byte', t => {
  const result = apply(t, [
    { oldText: 'Click **Export CSV**', newText: 'Select **Export**, then **CSV**' },
    { oldText: 'Open **Reports**', newText: 'Open **Reports** $& $1' },
  ]);
  assert.equal(result.status, 0);
  assert.equal(result.text, '---\ntitle: Export a report\n---\n\n1. Open **Reports** $& $1.\n2. Select **Export**, then **CSV**.\n');
});

test('one fragment that does not match exactly once leaves the file untouched', t => {
  const missing = apply(t, [
    { oldText: 'Click **Export CSV**', newText: 'Select **Export**' },
    { oldText: 'Click **Download**', newText: 'Select **Download**' },
  ]);
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /edit 2: oldText not found/);
  assert.equal(missing.text, article);

  const twice = apply(t, [{ oldText: '**', newText: '' }]);
  assert.equal(twice.status, 1);
  assert.match(twice.stderr, /edit 1: oldText occurs 4 times/);
  assert.equal(twice.text, article);
});
