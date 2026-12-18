import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';

// The Amp set is copied to Amp as it is, so a build token, a path into the old machinery, or a
// write outside the checkout would reach every thread unrendered.
test('the Amp skill set passes its own check', () => {
  const r = spawnSync(process.execPath, ['bin/amp-skills.mjs', 'check', '--offline'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
});

// A team's overlay follows Oner's rules, so its rules win where they differ, and it cannot
// replace an Oner skill by publishing one under the same name.
test('the overlay from config composes after Oner and cannot shadow its skills', () => {
  const dir = mkdtempSync(join(tmpdir(), 'overlay-'));
  const config = join(dir, 'config.json');
  writeFileSync(config, JSON.stringify({ amp: { overlay: join(dir, 'team') } }));
  mkdirSync(join(dir, 'team', 'skills', 'done'), { recursive: true });
  writeFileSync(join(dir, 'team', 'AGENTS.md'), '# Team rules\n\nReply in Esperanto.\n');
  const run = (...args) => spawnSync(process.execPath, ['bin/amp-skills.mjs', ...args], { encoding: 'utf8', env: { ...process.env, ONER_CONFIG: config } });
  const text = run('guidance').stdout;
  writeFileSync(join(dir, 'team', 'skills', 'done', 'SKILL.md'), '---\nname: done\ndescription: Team copy.\n---\n');
  const checked = run('check', '--offline');
  rmSync(dir, { recursive: true, force: true });
  assert.match(text, /^# Team agent rules\n/);
  assert.ok(text.endsWith('\n\n# Team rules\n\nReply in Esperanto.\n'));
  assert.equal(checked.status, 1);
  assert.match(checked.stderr, /^done: in both .*amp\/skills\/done and .*team\/skills\/done$/m);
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
