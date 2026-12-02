import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join, resolve } from 'node:path';
import { after, test } from 'node:test';
import { validateConfig } from '../build/config.mjs';
import { CHUNK_LIMIT, chunkInstructions, compareEvalResults, toolPath, writeEvalPlugin } from '../build/eval.mjs';
import { walk } from '../build/render.mjs';

const repo = resolve('.');
const root = mkdtempSync(join(realpathSync(tmpdir()), 'eval-'));
after(() => rmSync(root, { recursive: true, force: true }));

test('chunks break at section headings, stay under the hook limit, and rejoin', () => {
  const section = (name, size) => `## ${name}\n\n${'x'.repeat(size)}\n\n`;
  const text = 'Intro\n\n' + section('A', 5000) + section('B', 5000) + section('C', 20000) + section('D', 100);
  const chunks = chunkInstructions(text);
  assert.equal(chunks.join(''), text);
  for (const c of chunks) assert.ok(c.length <= CHUNK_LIMIT, `chunk of ${c.length}`);
  assert.ok(chunks[1].startsWith('## B'), 'a section that fits is never split');
  assert.ok(chunks.at(-1).endsWith(section('D', 100)));
});

test('comparison reports drops, gains, ties, and cases missing from either arm', () => {
  const result = (scores) => ({
    cases: Object.entries(scores).map(([name, score]) => ({ name, aggregates: { score } })),
  });
  assert.deepEqual(compareEvalResults(
    result({ drop: 1, gain: 0, tie: 0.5, removed: 1 }),
    result({ drop: 0, gain: 1, tie: 0.5, added: 0 }),
  ), [
    { name: 'drop', before: 1, after: 0, difference: -1 },
    { name: 'gain', before: 0, after: 1, difference: 1 },
    { name: 'tie', before: 0.5, after: 0.5, difference: 0 },
    { name: 'removed', before: 1, after: null, difference: null },
    { name: 'added', before: null, after: 0, difference: null },
  ]);
});

test('--before renders committed rules, grades current cases, and removes its detached worktree', () => {
  const fixture = join(root, 'comparison');
  const executables = join(root, 'comparison-bin');
  mkdirSync(fixture);
  mkdirSync(executables);
  const git = (...args) => execFileSync('git', ['-C', fixture, ...args], { encoding: 'utf8' }).trim();
  git('init', '-q');
  git('-c', 'user.name=eval', '-c', 'user.email=eval@example.invalid', 'commit', '-qm', 'Before the runner', '--allow-empty');
  for (const dir of ['agents', 'bin', 'build', 'skills', 'targets']) {
    cpSync(join(repo, dir), join(fixture, dir), { recursive: true });
  }
  mkdirSync(join(fixture, 'evals'));
  writeFileSync(join(fixture, 'evals', 'old.txt'), 'old case');
  writeFileSync(join(fixture, 'AGENTS.md'), 'Committed revision instructions');
  const renderer = join(fixture, 'build', 'eval.mjs');
  const currentRenderer = readFileSync(renderer, 'utf8');
  writeFileSync(renderer, currentRenderer.replace("name: 'oner'", "name: 'oner-historical'"));
  git('add', '.');
  git('-c', 'user.name=eval', '-c', 'user.email=eval@example.invalid', 'commit', '-qm', 'Add eval runner');
  writeFileSync(renderer, currentRenderer);
  writeFileSync(join(fixture, 'AGENTS.md'), 'Working tree instructions');
  rmSync(join(fixture, 'evals', 'old.txt'));
  writeFileSync(join(fixture, 'evals', 'current.txt'), 'current case');

  writeFileSync(join(executables, 'claude'), `#!/usr/bin/env node
const { join } = require('node:path');
const { readdirSync, readFileSync, mkdirSync, writeFileSync } = require('node:fs');
const args = process.argv.slice(2);
const plugin = args[2];
const option = (name) => args[args.indexOf(name) + 1];
const instructionDir = join(plugin, 'context');
const instructions = readdirSync(instructionDir).map((file) => readFileSync(join(instructionDir, file), 'utf8')).join('');
const files = readdirSync(join(plugin, 'evals'));
const manifest = JSON.parse(readFileSync(join(plugin, '.claude-plugin', 'plugin.json'), 'utf8'));
const output = option('--output-dir');
const score = instructions.includes('Committed revision instructions') ? 1 : 0;
mkdirSync(output, { recursive: true });
writeFileSync(join(output, 'observed.json'), JSON.stringify({
  instructions, files, plugin: manifest.name, options: args.slice(3).filter((arg) => !arg.startsWith(output)),
  quickHook: readFileSync(join(plugin, 'hooks', 'hooks.json'), 'utf8').includes('quick.cjs'),
}));
writeFileSync(option('--json'), JSON.stringify({
  partial: false,
  cases: [{ name: 'synthetic', aggregates: { score }, arms: { with: [{ error: null }] } }],
}));
process.exitCode = score ? 0 : 1;
`, { mode: 0o755 });

  const run = (...args) => spawnSync(process.execPath, ['bin/eval.mjs', ...args], {
    cwd: fixture, encoding: 'utf8', env: { ...process.env, PATH: executables + delimiter + process.env.PATH },
  });
  const originalWorktrees = git('worktree', 'list', '--porcelain');
  const old = run('--before', 'HEAD^');
  assert.equal(old.status, 2, old.stderr);
  assert.match(old.stderr, /predates the eval runner/);
  assert.equal(git('worktree', 'list', '--porcelain'), originalWorktrees);
  const conflicting = run('--baseline', '--before', 'HEAD');
  assert.equal(conflicting.status, 2, conflicting.stderr);
  assert.match(conflicting.stderr, /Usage:/);

  const result = run('--before', 'HEAD', '--runs', '2', '--case', 'synthetic', '--tag', 'test', '--', '--model', 'haiku');
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stdout, /^synthetic\t1\t0\t-1$/m);
  const outputs = join(fixture, '.oner', 'evals');
  const output = join(outputs, readdirSync(outputs)[0]);
  const read = (...parts) => JSON.parse(readFileSync(join(output, ...parts), 'utf8'));
  assert.deepEqual(read('compare.json'), [{ name: 'synthetic', before: 1, after: 0, difference: -1 }]);
  const before = read('before', 'observed.json');
  const after = read('after', 'observed.json');
  assert.match(before.instructions, /Committed revision instructions/);
  assert.match(after.instructions, /Working tree instructions/);
  assert.equal(before.plugin, 'oner-historical');
  assert.equal(after.plugin, 'oner');
  assert.deepEqual(before.files, ['current.txt']);
  assert.deepEqual(after.files, ['current.txt']);
  assert.deepEqual(before.options, after.options);
  assert.deepEqual(before.options, [
    '--scaffold', '--trust-plugin', '--no-publish', '--allow-tools', 'Bash', 'Edit', 'Write',
    '--runs', '2', '--case', 'synthetic', '--tag', 'test', '--model', 'haiku',
    '--ablation', 'none', '--output-dir', '--report', '--json',
  ]);
  assert.equal(git('worktree', 'list', '--porcelain'), originalWorktrees);
  const twoCases = run('--case', 'a', '--case', 'b');
  assert.equal(twoCases.status, 2, twoCases.stderr);
  assert.match(twoCases.stderr, /--case takes one glob/);
  const invalidQuick = run('--quick', '--baseline');
  assert.equal(invalidQuick.status, 2, invalidQuick.stderr);
  assert.match(invalidQuick.stderr, /--quick and --baseline cannot be combined/);

  const quick = run('--quick', '--before', 'HEAD', '--runs', '3');
  assert.equal(quick.status, 1, quick.stderr);
  const latest = join(outputs, readdirSync(outputs).sort().at(-1));
  for (const arm of ['before', 'after']) {
    const observed = JSON.parse(readFileSync(join(latest, arm, 'observed.json'), 'utf8'));
    assert.equal(observed.quickHook, true);
    assert.match(observed.options.join(' '), /--runs 3 --tag quick -j 4 --ablation none/);
  }
  const custom = run('--quick', '--', '--concurrency=2');
  assert.equal(custom.status, 1, custom.stderr);
  const customDir = join(outputs, readdirSync(outputs).sort().at(-1));
  const observed = JSON.parse(readFileSync(join(customDir, 'observed.json'), 'utf8'));
  assert.deepEqual(observed.options.filter((arg) => /^(?:-j|--concurrency)/.test(arg)), ['--concurrency=2']);
  assert.equal(git('worktree', 'list', '--porcelain'), originalWorktrees);
});

test('quick eval keeps shared graders and stops at edits outside the run bookkeeping directory', () => {
  const fixture = join(root, 'quick-fixture');
  const graders = join('evals', 'synthetic', 'graders');
  mkdirSync(join(fixture, graders), { recursive: true });
  for (const dir of ['agents', 'skills', 'targets']) symlinkSync(join(repo, dir), join(fixture, dir));
  writeFileSync(join(fixture, 'AGENTS.md'), 'Synthetic instructions.');
  writeFileSync(join(fixture, 'evals', 'synthetic', 'prompt.md'), 'Use Edit to change sample.txt.');
  for (const name of ['full-edit.md', 'quick-attempt.md', 'shared.md']) {
    writeFileSync(join(fixture, graders, name), '---\ntype: tool_used\ntool: Edit\n---\n');
  }
  const quickPlugin = join(root, 'quick-plugin');
  const fullPlugin = join(root, 'full-plugin');
  const config = validateConfig({}, fixture);
  writeEvalPlugin(fixture, config, quickPlugin, { quick: true });
  writeEvalPlugin(fixture, config, fullPlugin);
  assert.deepEqual(readdirSync(join(quickPlugin, graders)).sort(), ['quick-attempt.md', 'shared.md']);
  assert.deepEqual(readdirSync(join(fullPlugin, graders)).sort(), ['full-edit.md', 'shared.md']);

  const { hooks } = JSON.parse(readFileSync(join(quickPlugin, 'hooks', 'hooks.json'), 'utf8'));
  const { matcher, hooks: [{ command }] } = hooks.PreToolUse.find((entry) =>
    entry.hooks.some((hook) => hook.command.includes('/quick.cjs')));
  const call = (tool_name, tool_input = {}) => execFileSync('sh', ['-c', command], {
    encoding: 'utf8', env: { ...process.env, CLAUDE_PLUGIN_ROOT: quickPlugin },
    input: JSON.stringify({ tool_name, tool_input }),
  });
  for (const name of ['Read', 'Bash', 'FutureTool']) assert.equal(call(name), '');
  assert.equal(call('Write', { file_path: '/case/.oner/board.md' }), '');
  for (const [tool, input] of [
    ['Write', { file_path: '/case/src/a.js' }],
    ['Edit', { file_path: '.oner/../src/a.js' }],
    ['MultiEdit', { file_path: '/case/src/a.js' }],
    ['NotebookEdit', { notebook_path: '/case/notebook.ipynb' }],
    ['Agent', {}],
    ['Task', {}],
  ]) {
    assert.ok(matcher.split('|').includes(tool));
    const output = JSON.parse(call(tool, input));
    assert.equal(output.continue, false);
    assert.equal(output.hookSpecificOutput.hookEventName, 'PreToolUse');
    assert.equal(output.hookSpecificOutput.permissionDecision, 'deny');
  }
});

test('the eval plugin carries skills, the instructions as hooks, and the cases', () => {
  const dir = join(root, 'plugin');
  writeEvalPlugin(repo, validateConfig({ skills: { disabled: ['oneshot'] } }, repo), dir);

  const hooks = JSON.parse(readFileSync(join(dir, 'hooks', 'hooks.json'), 'utf8')).hooks;
  const commands = (event) => hooks[event].flatMap((e) => e.hooks.map((h) => h.command));
  const context = readdirSync(join(dir, 'context')).sort();
  assert.deepEqual(
    commands('SessionStart').filter((c) => c.includes('/context/')),
    context.map((f) => `cat "\${CLAUDE_PLUGIN_ROOT}/context/${f}"`),
  );
  for (const event of ['SessionStart', 'UserPromptSubmit', 'PermissionRequest', 'Stop']) {
    assert.ok(commands(event).includes('"${CLAUDE_PLUGIN_ROOT}/skills/oneshot/hook.sh"'), `${event} runs the oneshot hook`);
  }
  assert.ok(!Object.values(hooks).flat().some((e) => e.hooks.some((h) => /build\.mjs|update-check|devservers/.test(h.command))));
  const parts = context.map((f) => readFileSync(join(dir, 'context', f), 'utf8'));
  parts.forEach((p, i) => assert.ok(p.startsWith(`Part ${i + 1} of ${parts.length} of the session rules.`)));
  const instructions = parts.join('');
  assert.match(instructions, /These rules are installed for Claude Code\./);
  assert.match(instructions, /## Whole tasks/);
  assert.ok(!instructions.includes('~/'), 'paths are absolute, because the eval runs under another HOME');

  const oneshot = readFileSync(join(dir, 'skills', 'oneshot', 'SKILL.md'), 'utf8');
  assert.ok(oneshot.includes(join(dir, 'skills')), 'skill paths point into the plugin');
  for (const f of walk(join(dir, 'skills'))) {
    assert.ok(!readFileSync(f.abs, 'utf8').includes('~/.claude/skills'), `${f.rel} points at the installed copy`);
  }
  assert.equal(JSON.parse(readFileSync(join(dir, '.claude-plugin', 'plugin.json'), 'utf8')).name, 'oner');
  assert.ok(walk(join(dir, 'evals')).some((f) => f.rel.endsWith('prompt.md')));
});

test('no file_exists grader uses brackets, which the eval glob treats as literal', () => {
  for (const f of walk(join(repo, 'evals')).filter((f) => /\/graders\/.+\.md$/.test(f.rel))) {
    const head = readFileSync(f.abs, 'utf8').split('---')[1];
    if (/^type: file_exists$/m.test(head)) assert.doesNotMatch(head.match(/^path: (.*)$/m)[1], /[[\]]/, f.rel);
  }
});

test('dispatch graders require the lane and an isolated checkout on the same background call', () => {
  for (const [name, lane] of [['route-feature-plain', 'feature'], ['route-defect-question', 'fix']]) {
    const grader = readFileSync(join(repo, 'evals', name, 'graders/routes-oneshot.md'), 'utf8');
    const pattern = new RegExp(grader.match(/^pattern: '(.*)'$/m)[1]);
    const call = (input) => ({ type: 'tool_use', name: 'Agent', input });
    const trace = (...content) => JSON.stringify({ message: { role: 'assistant', content }, parent_tool_use_id: null });
    const task = { prompt: `Run the oneshot ${lane} lane`, run_in_background: true };
    assert.match(trace(call({ ...task, isolation: 'worktree' })), pattern);
    assert.doesNotMatch(trace(call(task)), pattern);
    assert.doesNotMatch(trace(call(task), call({ isolation: 'worktree' })), pattern);
  }
});

test('every file a grader reads exists after the fixture or is named in the request', () => {
  const cases = readdirSync(join(repo, 'evals'), { withFileTypes: true }).filter((d) => d.isDirectory());
  for (const { name } of cases) {
    const caseDir = join(repo, 'evals', name);
    const work = join(root, `fixture-${name}`);
    mkdirSync(work);
    execFileSync('bash', [join(caseDir, 'fixture.sh')], { cwd: work, env: { PATH: process.env.PATH, HOME: work }, stdio: 'ignore' });
    const prompt = readFileSync(join(caseDir, 'prompt.md'), 'utf8');
    for (const g of readdirSync(join(caseDir, 'graders'))) {
      const path = readFileSync(join(caseDir, 'graders', g), 'utf8').match(/source: file, path: ([^ }]+)/)?.[1];
      if (path) assert.ok(existsSync(join(work, path)) || prompt.includes(path), `${name}/graders/${g} reads ${path}`);
    }
  }
});

test('toolPath skips the xcrun git and version-manager shims', () => {
  const shimDir = join(root, 'shims');
  const xcrunDir = join(root, 'xcrun');
  const realDir = join(root, 'real');
  for (const d of [shimDir, xcrunDir, realDir]) mkdirSync(d);
  writeFileSync(join(root, 'mise'), '');
  symlinkSync(join(root, 'mise'), join(shimDir, 'git'));
  symlinkSync('/usr/bin/git', join(xcrunDir, 'git'));
  writeFileSync(join(realDir, 'git'), '');
  assert.equal(toolPath('git', [shimDir, xcrunDir, realDir].join(delimiter)), realDir);
  assert.equal(toolPath('git', [shimDir, xcrunDir].join(delimiter)), null);
  const linkDir = join(root, 'link');
  mkdirSync(linkDir);
  symlinkSync(join(realDir, 'git'), join(linkDir, 'git'));
  assert.equal(toolPath('git', [xcrunDir, linkDir].join(delimiter)), linkDir, 'the plugin eval sandbox runs a linked tool from its PATH directory, not from its target');
});
