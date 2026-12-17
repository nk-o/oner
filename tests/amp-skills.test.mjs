import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';

// The Amp set is copied to Amp as it is, so a build token, a path into the old machinery, or a
// write outside the checkout would reach every thread unrendered.
test('the Amp skill set passes its own check', () => {
  const r = spawnSync(process.execPath, ['bin/amp-skills.mjs', 'check'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
});
