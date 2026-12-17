import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const workspace = fileURLToPath(new URL('../skills/oneshot/workspace.mjs', import.meta.url));
import { stateFor } from './project-state-fixture.mjs';

const runner = fileURLToPath(new URL('../skills/oneshot/run.mjs', import.meta.url));
const hook = fileURLToPath(new URL('../skills/oneshot/hook.sh', import.meta.url));

function fixture(t) {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'oner-repo-context-')));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const env = {
    ...process.env, HOME: home, XDG_DATA_HOME: join(home, 'data'), ONER_WORKSPACE: join(home, 'workspace'),
    GIT_CONFIG_GLOBAL: join(home, '.gitconfig'), GIT_CONFIG_NOSYSTEM: '1',
  };
  writeFileSync(env.GIT_CONFIG_GLOBAL, '[user]\nname = Example Member\nemail = member@example.test\n');
  const git = (cwd, ...args) => execFileSync('git', args, { cwd, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const ws = (cwd, ...args) => execFileSync(process.execPath, [workspace, ...args], { cwd, env, encoding: 'utf8' });
  const lifecycle = (cwd, host, event, fields = {}) => {
    const result = spawnSync('bash', [hook, '--host', host], {
      env, encoding: 'utf8', input: JSON.stringify({ hook_event_name: event, cwd, ...fields }),
    });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout;
  };
  const checkout = (path, origin) => {
    mkdirSync(path, { recursive: true });
    git(path, 'init', '-qb', 'main');
    git(path, 'remote', 'add', 'origin', origin);
    git(path, 'commit', '-q', '--allow-empty', '-m', 'Initialize');
    return path;
  };
  const start = (cwd, host, fields) => lifecycle(cwd, host, 'SessionStart', fields);
  return { home, env, git, ws, lifecycle, start, checkout };
}

test('signed-out discovery makes no Git calls to name a checkout\'s repository', (t) => {
  const f = fixture(t);
  const group = join(f.home, 'group');
  f.checkout(join(group, 'site'), 'https://example.test/garden/site.git');
  for (const name of ['a-scratch', 'b-scratch']) {
    const checkout = f.checkout(join(group, name), 'https://example.test/garden/scratch.git');
    f.git(checkout, 'remote', 'remove', 'origin');
  }
  const bin = join(f.home, 'bin');
  const trace = join(f.home, 'git-calls');
  mkdirSync(bin);
  writeFileSync(join(bin, 'git'), `#!/bin/sh
printf '%s\\n' "$*" >> "$GIT_TRACE_FILE"
exec "$REAL_GIT" "$@"
`, { mode: 0o755 });
  Object.assign(f.env, {
    REAL_GIT: execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim(),
    PATH: `${bin}:${f.env.PATH}`, GIT_TRACE_FILE: trace,
  });
  writeFileSync(trace, '');
  assert.match(f.ws(group, 'context'), /"site"/);
  assert.doesNotMatch(readFileSync(trace, 'utf8'), /rev-list|remote get-url/);
});

test('discovery ignores symlinks, dependencies, deeper directories and submodules', (t) => {
  const f = fixture(t);
  f.group = join(f.home, 'group');
  f.site = f.checkout(join(f.group, 'renamed site'), 'https://example.test/garden/atlas-site.git');
  f.service = f.checkout(join(f.home, 'service-source'), 'git@EXAMPLE.test:Garden/Atlas-Service.git');
  symlinkSync(f.service, join(f.group, 'alias'));
  f.checkout(join(f.group, 'vendor', 'dependency'), 'https://example.test/garden/vendor.git');
  f.checkout(join(f.group, 'node_modules', 'dependency'), 'https://example.test/garden/dependency.git');
  f.checkout(join(f.group, 'one', 'two', 'three'), 'https://example.test/garden/too-deep.git');
  f.git(f.site, '-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', f.service, 'embedded');
  const submodule = join(f.site, 'embedded');
  symlinkSync(f.home, join(f.group, 'escape'));
  const automatic = f.ws(f.group, 'context');
  const explicit = f.ws(f.group, 'context', '--root', f.site, '--root', submodule, '--root', join(f.group, 'alias'),
    '--root', join(f.group, 'escape', 'service-source'));
  assert.doesNotMatch(automatic, /alias|vendor|node_modules|three|embedded|escape/);
  assert.match(explicit, /renamed site/);
  assert.doesNotMatch(explicit, /alias|embedded|escape|service-source/);
});

test('personal group context still gives checkout choices', (t) => {
  const f = fixture(t);
  const group = join(f.home, 'group');
  const site = f.checkout(join(group, 'site'), 'https://example.test/garden/site.git');
  f.checkout(join(group, 'service'), 'https://example.test/garden/service.git');
  const output = f.start(group, 'codex');
  assert.match(output, /Choose a checkout for this task/);
  assert.match(output, /"site"/);
  assert.match(output, /"service"/);
  assert.match(output, /run\.mjs next/);
  assert.equal(f.start(site, 'claude'), '');
});

test('a grouping session with two active checkouts does not continue either run', (t) => {
  const f = fixture(t);
  const group = join(f.home, 'group');
  for (const name of ['site', 'service']) {
    const checkout = f.checkout(join(group, name), `https://example.test/garden/${name}.git`);
    f.git(checkout, 'switch', '-qc', 'feature/report');
    execFileSync(process.execPath, [runner, 'open', '--lane', 'fix', '--slug', 'report', '--request', 'Fix the report totals'],
      { cwd: checkout, env: f.env, encoding: 'utf8' });
  }
  const transcript = join(f.home, 'worker.jsonl');
  writeFileSync(transcript, '<name>oneshot</name>\n');
  const fields = { transcript_path: transcript };
  assert.equal(f.lifecycle(group, 'codex', 'Stop', fields), '');
  const serviceLog = stateFor(join(group, 'service'), f.env);
  const siteState = stateFor(join(group, 'site'), f.env);
  symlinkSync(join(siteState, '001-report'), join(serviceLog, '000-shadow'));
  assert.equal(f.lifecycle(group, 'codex', 'Stop', fields), '');
  unlinkSync(join(serviceLog, '000-shadow'));
  const selected = f.lifecycle(join(group, 'site'), 'codex', 'Stop', fields);
  assert.match(JSON.parse(selected).reason, /report\/oneshot\.md is open/);
  const moved = join(f.home, 'unrelated-run');
  renameSync(serviceLog, moved);
  symlinkSync(moved, serviceLog);
  const shadow = join(siteState, '000-shadow');
  symlinkSync(join(moved, '001-report'), shadow);
  assert.match(f.lifecycle(group, 'codex', 'UserPromptSubmit', fields), /run\.mjs next --log .*\/001-report\/oneshot\.md/);
  const single = f.lifecycle(group, 'codex', 'Stop', fields);
  assert.match(JSON.parse(single).reason, /001-report\/oneshot\.md is open/);
  assert.match(JSON.parse(single).reason, /run\.mjs status waiting --log .*\/001-report\/oneshot\.md/);
  assert.equal(f.lifecycle(group, 'codex', 'Stop', fields), '');
  writeFileSync(join(group, 'site', 'report.txt'), 'Review the report totals.\n');
  const groupAlias = group.replace(/^\/private(?=\/(?:var|tmp)\/)/, '');
  const changed = f.lifecycle(groupAlias, 'codex', 'Stop', fields);
  assert.match(JSON.parse(changed).reason, /001-report\/oneshot\.md is open/);
  const siteLog = join(siteState, '001-report', 'oneshot.md');
  const command = /\x60([^\x60]*run\.mjs status waiting --log [^\x60]+)\x60/.exec(JSON.parse(changed).reason)[1];
  execFileSync('bash', ['-c', command], { cwd: group, env: f.env, encoding: 'utf8' });
  assert.match(readFileSync(siteLog, 'utf8'), /^Status\. waiting$/m);
  assert.match(readFileSync(join(moved, '001-report', 'oneshot.md'), 'utf8'), /^Status\. running$/m);
  writeFileSync(siteLog, readFileSync(siteLog, 'utf8').replace('Status. waiting', 'Status. done'));
  unlinkSync(serviceLog);
  renameSync(moved, serviceLog);
  assert.equal(f.lifecycle(group, 'codex', 'Stop', fields), '');
  const nextPrompt = f.lifecycle(group, 'codex', 'UserPromptSubmit', { ...fields, prompt: 'Continue the service report' });
  assert.ok(nextPrompt.includes(join(serviceLog, '001-report', 'oneshot.md')));
  assert.match(JSON.parse(f.lifecycle(group, 'codex', 'Stop', fields)).reason, /001-report\/oneshot\.md is open/);
});

test('a follow-up lists both open runs and identifies the previous selection', (t) => {
  const f = fixture(t);
  const group = join(f.home, 'group');
  const open = (name) => {
    const checkout = f.checkout(join(group, name), `https://example.test/garden/${name}.git`);
    f.git(checkout, 'switch', '-qc', 'feature/report');
    execFileSync(process.execPath, [runner, 'open', '--lane', 'fix', '--slug', 'report', '--request', 'Fix the report totals'],
      { cwd: checkout, env: f.env, encoding: 'utf8' });
  };
  const transcript = join(f.home, 'worker.jsonl');
  writeFileSync(transcript, '<name>oneshot</name>\n');
  const fields = { transcript_path: transcript };
  open('site');
  assert.match(JSON.parse(f.lifecycle(group, 'codex', 'Stop', fields)).reason, /001-report\/oneshot\.md is open/);
  open('service');
  const prompt = f.lifecycle(group, 'codex', 'UserPromptSubmit', { ...fields, prompt: 'Continue the site report' });
  assert.match(prompt, /Choose the checkout/);
  assert.match(prompt, /001-report\/oneshot\.md \(previous run\)/);
  assert.ok(prompt.includes(join(stateFor(join(group, 'service'), f.env), '001-report', 'oneshot.md')));
  assert.equal(f.lifecycle(group, 'codex', 'Stop', fields), '');
});

test('waiting series startup uses a read-only report pointer and keeps open asks', (t) => {
  const f = fixture(t);
  const site = f.checkout(join(f.home, 'garden site'), 'https://example.test/garden/site.git');
  const work = stateFor(site, f.env);
  const program = join(work, '001-forms');
  const record = join(program, 'program.json');
  mkdirSync(program, { recursive: true });
  const state = JSON.stringify({ status: 'waiting', stages: [{ id: 'forms', state: 'done' }] });
  writeFileSync(record, state);
  writeFileSync(join(work, 'requests.md'), 'Check the report labels\n');

  const startup = f.start(site, 'codex');
  assert.match(startup, /Check the report labels/);
  assert.match(startup, /series is open, waiting \(1 of 1 stages done\)/);
  assert.match(startup, /series\.mjs report --program .*001-forms/);
  assert.doesNotMatch(startup, /series\.mjs resume|ask the user/i);
  assert.doesNotMatch(f.lifecycle(site, 'codex', 'UserPromptSubmit'), /An oneshot series/);

  const coordinator = join(f.home, 'coordinator.jsonl');
  writeFileSync(coordinator, `<name>oneshot</name>\nseries program: ${record}\n`);
  const fields = { transcript_path: coordinator };
  assert.match(f.lifecycle(site, 'codex', 'UserPromptSubmit', fields), /series\.mjs next --program/);
  assert.equal(f.lifecycle(site, 'codex', 'Stop', fields), '');
  assert.equal(readFileSync(record, 'utf8'), state);
});

