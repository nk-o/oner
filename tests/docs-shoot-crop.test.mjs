import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../skills/docs/scripts/shoot.mjs', import.meta.url));

test('a crop without a framing flag is refused before anything is drawn', () => {
  const result = spawnSync(process.execPath, [script, '--crop', 'raw.png', '--page-width', '1440', '--box', '0,0,800,600', '--out', 'out.webp'], { encoding: 'utf8' });
  assert.equal(result.status, 2);
  assert.match(result.stderr, /--crop needs a framing flag\. --even 32 for anything on a page/);
});
