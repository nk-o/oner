import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

test('replaying either comment after interruption never changes the other or adds a duplicate', t => {
  const project = 'personal';
  const uuid = '50000000-0000-4000-8000-000000000000';
  const root = mkdtempSync(join(tmpdir(), 'oner-agents-replay-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const paths = [''];
  for (const path of paths) {
    if (path.length < 3) paths.push(path + '1', path + '2');
    const run = (action, data) => JSON.parse(execFileSync(process.execPath, ['bin/oner.mjs', 'projects', action, '--stdin'], {
      env: { ...process.env, HOME: root, ONER_WORKSPACE: join(root, 'case-' + path) },
      input: JSON.stringify({ project, ...data }), encoding: 'utf8',
    }));
    run('create', { operation: uuid, title: 'Receipts' });
    for (const text of path) run('comment', { uuid, operation: uuid.slice(0, -1) + text, text });
    const { item } = run('read', { uuid });
    assert.deepEqual(item.comments.map(c => c.body), [...new Set(path)], 'comments ' + path);
  }
});
