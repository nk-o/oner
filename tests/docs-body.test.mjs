import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../skills/docs/scripts/body.mjs', import.meta.url));

test('an article kept as a file links and shows images relative to its own folder', t => {
  const run = mkdtempSync(join(tmpdir(), 'oner-docs-body-'));
  t.after(() => rmSync(run, { recursive: true, force: true }));
  for (const dir of ['articles', 'edits', 'live']) mkdirSync(join(run, dir));
  const live = (slug, data) => writeFileSync(join(run, 'live', `${slug}.json`), JSON.stringify(data));
  live('roles', { file: 'docs/account/roles.md' });
  live('export', { file: 'docs/reports/export.md' });
  live('index', { file: 'docs/index.md' });
  live('sso', { file: 'docs/Account Setup/sso.md' });
  live('status', { file: 'docs/status.md', path: 'https://status.example.com' });
  writeFileSync(join(run, 'images.json'), JSON.stringify({ 'menu.webp': 'docs/images/menu.webp', 'logo.webp': '/img/logo.webp' }));
  writeFileSync(join(run, 'articles', 'export.md'), '---\ntitle: Export\n---\nSee [Roles](article:roles#admin) and [Status](article:status).\n\n![Menu](media/menu.webp)\n![Logo](media/logo.webp)\n');
  writeFileSync(join(run, 'edits', 'index.json'), JSON.stringify({ id: 'docs/index.md', edits: [{ oldText: 'a', newText: '[Roles](article:roles) [SSO](article:sso) ![Menu](media/menu.webp)' }] }));

  const result = spawnSync(process.execPath, [script, run], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(
    readFileSync(join(run, 'upload', 'export.md'), 'utf8'),
    'See [Roles](../account/roles.md#admin) and [Status](https://status.example.com).\n\n![Menu](../images/menu.webp)\n![Logo](/img/logo.webp)',
  );
  assert.equal(JSON.parse(readFileSync(join(run, 'upload', 'index.edits.json'), 'utf8')).edits[0].newText, '[Roles](account/roles.md) [SSO](Account%20Setup/sso.md) ![Menu](images/menu.webp)');
});
