import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';

// The Amp set is copied to Amp as it is, so a build token, a path into the old machinery, or a
// write outside the checkout would reach every thread unrendered.
test('the Amp skill set passes its own check', () => {
  const r = spawnSync(process.execPath, ['bin/amp-skills.mjs', 'check'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
});

// One slow reviewer stalled a whole run for 15 minutes; each one now has its own deadline.
test('external-review stops a reviewer that runs past its deadline', () => {
  const dir = mkdtempSync(join(tmpdir(), 'xr-'));
  const bin = join(dir, 'bin');
  const repo = join(dir, 'repo');
  mkdirSync(bin);
  mkdirSync(repo);
  writeFileSync(join(bin, 'grok'), '#!/bin/sh\n[ "$1" = models ] && exit 0\necho started; sleep 60\n', { mode: 0o755 });
  const git = (...a) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd: repo });
  git('init', '-q');
  writeFileSync(join(repo, 'f'), 'a\n');
  git('add', 'f');
  git('commit', '-qm', 'a');
  const base = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8' }).stdout.trim();
  writeFileSync(join(repo, 'f'), 'b\n');
  git('commit', '-qam', 'b');
  const started = Date.now();
  const r = spawnSync('bash', [resolve('amp/skills/external-review/ext-review.sh'), '--provider', 'grok', '--base', base, '--intent', 'test'], {
    cwd: repo,
    encoding: 'utf8',
    env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, EXT_REVIEW_TIMEOUT: '3' },
  });
  rmSync(dir, { recursive: true, force: true });
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stdout, /^grok\s+timeout\s+/m);
  assert.ok(Date.now() - started < 30000);
});
