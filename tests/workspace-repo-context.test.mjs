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
  const remote = join(home, 'team.git');
  git(home, 'init', '-q', '--bare', '-b', 'main', remote);
  const start = (cwd, host, fields) => lifecycle(cwd, host, 'SessionStart', fields);
  return { home, env, git, ws, lifecycle, start, checkout, remote };
}

function atlas(t) {
  const f = fixture(t);
  const group = join(f.home, 'group');
  const site = f.checkout(join(group, 'renamed site'), 'https://example.test/garden/atlas-site.git');
  const service = f.checkout(join(f.home, 'service-source'), 'git@EXAMPLE.test:Garden/Atlas-Service.git');
  const worktreeParent = join(group, 'packages');
  mkdirSync(worktreeParent);
  const worktree = join(worktreeParent, 'backend');
  f.git(service, 'worktree', 'add', '-qb', 'feature/report', worktree);
  f.ws(site, 'connect', f.remote);
  f.ws(site, 'access', 'team', '--origin', 'example.test/garden/atlas-site', '--origin', 'example.test/garden/atlas-service');
  const project = /p-[0-9a-f]{10}/.exec(f.ws(site, 'project', 'add', '--name', 'Atlas', '--purpose', 'Garden reports', '--role', 'site'))[0];
  f.ws(site, 'project', 'repo', project, '--repo', 'https://example.test/garden/atlas-service', '--role', 'service');
  f.ws(site, 'rule', 'add', project, '--text', 'Validate rendered forms', '--role', 'site', '--mandatory', '--decision', 'Agreed in planning');
  f.ws(site, 'rule', 'add', project, '--text', 'Check the report schema', '--role', 'service', '--mandatory', '--decision', 'Agreed in planning');
  f.ws(site, 'rule', 'add', project, '--text', 'Prefer short labels', '--role', 'site', '--decision', 'Agreed in planning');
  return { ...f, group, site, service, worktree, project };
}

test('group context recognizes renamed Git checkouts and worktrees without loading role rules', (t) => {
  const f = atlas(t);
  const before = f.git(f.remote, 'rev-parse', 'main');
  const seen = join(f.env.ONER_WORKSPACE, 'team', 'seen.json');
  const remembered = readFileSync(seen, 'utf8');
  const result = f.ws(f.group, 'context');
  assert.match(result, /^Team project Atlas \(p-[0-9a-f]{10}\)$/m);
  assert.match(result, /"packages\/backend" \(service\)/);
  assert.match(result, /"renamed site" \(site\)/);
  assert.match(result, /workspace\.mjs context/);
  assert.doesNotMatch(result, /Validate rendered forms|Check the report schema|Prefer short labels/);
  assert.equal(readFileSync(seen, 'utf8'), remembered);

  for (const host of ['claude', 'codex']) {
    assert.equal(f.start(f.group, host), result);
    const checkout = f.start(f.site, host);
    assert.match(checkout, /Validate rendered forms/);
    assert.doesNotMatch(checkout, /Prefer short labels|Check the report schema|Garden reports/);
  }
  assert.match(f.ws(f.site, 'context'), /Prefer short labels/);
  assert.equal(f.git(f.remote, 'rev-parse', 'main'), before);
});

test('mixed groups show separate project and unregistered checkout choices', (t) => {
  const f = atlas(t);
  const other = f.checkout(join(f.group, 'other'), 'https://example.test/garden/other.git');
  f.ws(other, 'access', 'team');
  const spruce = /p-[0-9a-f]{10}/.exec(f.ws(other, 'project', 'add', '--name', 'Spruce', '--purpose', 'Garden notifications'))[0];
  f.checkout(join(f.group, 'unregistered'), 'https://example.test/garden/unknown.git');
  const clone = join(f.home, 'team-edit');
  f.git(f.home, 'clone', '-q', f.remote, clone);
  const recordPath = join(clone, 'projects', `${spruce}.json`);
  const record = JSON.parse(readFileSync(recordPath, 'utf8'));
  record.repos['example.test/garden/atlas-service'] = { role: 'shared' };
  writeFileSync(recordPath, `${JSON.stringify(record, null, 2)}\n`);
  f.git(clone, 'commit', '-qam', 'Register a duplicate repository');
  f.git(clone, 'push', '-q');
  const result = f.ws(f.group, 'context');
  assert.match(result, /Choose a checkout for this task/);
  assert.match(result, /"other".*Spruce/);
  assert.match(result, /"renamed site".*Atlas/);
  assert.match(result, /"unregistered".*No team project/);
  const backend = result.split('\n').find((line) => line.includes('"packages/backend"'));
  assert.match(backend, /Atlas/);
  assert.match(backend, /Spruce/);
  assert.doesNotMatch(result, /Validate rendered forms/);
});

test('explicit roots include nested and separate checkouts without traversing the product', (t) => {
  const f = atlas(t);
  const nested = f.checkout(join(f.site, 'services', 'reports'), 'https://example.test/garden/atlas-service.git');
  const hostPath = f.worktree.replace(/^\/private(?=\/(?:var|tmp)\/)/, '');
  const result = f.ws(f.site, 'context', '--root', f.site, '--root', nested, '--root', hostPath, '--root', nested);
  assert.match(result, /^Team project Atlas \(p-[0-9a-f]{10}\)$/m);
  assert.equal(result.split('services/reports').length - 1, 1);
  assert.equal(result.split('packages/backend').length - 1, 1);
  assert.doesNotMatch(result, /Validate rendered forms/);
  assert.match(f.ws(nested, 'context'), /Check the report schema/);
  assert.doesNotMatch(f.ws(nested, 'context'), /Validate rendered forms/);
});

test('a checkout registered by its initial commit keeps its project without an origin', (t) => {
  const f = fixture(t);
  const group = join(f.home, 'group');
  const site = f.checkout(join(group, 'site'), 'https://example.test/garden/site.git');
  f.git(site, 'remote', 'remove', 'origin');
  f.ws(site, 'connect', f.remote);
  f.ws(site, 'access', 'team');
  f.ws(site, 'project', 'add', '--name', 'Atlas', '--purpose', 'Garden reports', '--role', 'site');
  const result = f.ws(group, 'context');
  assert.match(result, /^Team project Atlas /m);
  assert.match(result, /"site" \(site\)/);
});

test('slow originless repositories leave later checkout choices visible', (t) => {
  const f = atlas(t);
  for (const name of ['a-scratch', 'b-scratch']) {
    const checkout = f.checkout(join(f.group, name), 'https://example.test/garden/scratch.git');
    f.git(checkout, 'remote', 'remove', 'origin');
  }
  const bin = join(f.home, 'bin');
  const trace = join(f.home, 'git-calls');
  mkdirSync(bin);
  writeFileSync(join(bin, 'git'), `#!/bin/sh
printf '%s\\n' "$*" >> "$GIT_TRACE_FILE"
case "$*" in *"rev-list --max-parents=0 HEAD"*) sleep 1 ;; esac
exec "$REAL_GIT" "$@"
`, { mode: 0o755 });
  Object.assign(f.env, {
    REAL_GIT: execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim(),
    PATH: `${bin}:${f.env.PATH}`, GIT_TRACE_FILE: trace,
  });
  const result = f.ws(f.group, 'context');
  assert.match(result, /"renamed site" \(Project unchecked\)/);
  assert.match(result, /More checkouts may be available/);

  f.ws(f.site, 'connect', '--personal');
  writeFileSync(trace, '');
  assert.match(f.ws(f.group, 'context'), /"renamed site"/);
  assert.doesNotMatch(readFileSync(trace, 'utf8'), /rev-list|remote get-url/);
});

test('discovery ignores symlinks, dependencies, deeper directories and submodules', (t) => {
  const f = atlas(t);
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

test('offline discovery uses the last project membership without loading unrelated details', (t) => {
  const f = atlas(t);
  renameSync(f.remote, `${f.remote}.away`);
  const result = f.ws(f.group, 'context');
  assert.match(result, /Team project Atlas/);
  assert.match(result, /Team workspace offline: using the last copy/);
  assert.doesNotMatch(result, /Validate rendered forms|team\.git/);
});

test('session start shows a linked run and its mandatory rule once', (t) => {
  const f = atlas(t);
  const longRule = `${'Validate every input in the test forms. '.repeat(9)}Check the receipt after saving.`;
  f.ws(f.site, 'rule', 'add', f.project, '--text', longRule, '--role', 'site', '--mandatory', '--decision', 'Agreed in planning');
  assert.ok(f.ws(f.site, 'context').includes(longRule));
  f.git(f.site, 'switch', '-qc', 'feature/forms');
  const added = f.ws(f.site, 'task', 'add', '--outcome', 'DEMO-1', '--tracker',
    'https://tracker.example.test/work/demo', '--goal', 'Improve garden forms');
  const id = /t-[a-f0-9]{24}/.exec(added)[0];
  assert.ok(f.ws(f.site, 'context', '--task', id).includes(longRule));
  const run = (...args) => execFileSync(process.execPath, [runner, ...args], { cwd: f.site, env: f.env, encoding: 'utf8' });
  assert.match(run('open', '--lane', 'fix', '--slug', 'forms', '--team-task', id), /confirmed in team Git/);
  run('status', 'waiting');
  const sharedHead = f.git(f.remote, 'rev-parse', 'main');

  for (const host of ['claude', 'codex']) {
    assert.doesNotMatch(f.start(f.group, host), /Improve garden forms|Validate rendered forms/);
    const output = f.start(f.site, host);
    assert.ok(output.includes(`Team task ${id}: Improve garden forms`));
    assert.equal(output.split('Validate rendered forms').length - 1, 1);
    assert.equal(output.split(longRule).length - 1, 1);
    assert.match(output, /Status waiting/);
  }
  assert.equal(f.git(f.remote, 'rev-parse', 'main'), sharedHead);
  assert.match(run('next'), /^Next:/m);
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
  assert.doesNotMatch(output, /workspace\.mjs connect/);
  assert.match(f.start(site, 'claude'), /workspace\.mjs connect/);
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
  f.ws(site, 'connect', '--personal');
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

test('both hosts route a fresh workspace by published origins and apply only the checkout role', t => {
  const f = atlas(t);
  f.env.ONER_WORKSPACE = join(f.home, 'reader');
  f.ws(f.site, 'connect', f.remote, '--workspace', 'garden');
  for (const host of ['claude', 'codex']) {
    assert.match(f.start(f.group, host), /Team project Atlas[\s\S]*backend.*service/);
    const context = f.start(f.site, host);
    assert.match(context, /Rules only[\s\S]*Validate rendered forms/);
    assert.doesNotMatch(context, /Check the report schema/);
  }
});
