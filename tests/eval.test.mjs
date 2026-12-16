import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join, resolve } from 'node:path';
import { after, test } from 'node:test';
import { validateConfig } from '../build/config.mjs';
import { CHUNK_LIMIT, chunkInstructions, compareEvalResults, comparisonTotals, instructionChars, startupChars, toolPath, writeEvalPlugin, writeResult, writeRunnerHooks } from '../build/eval.mjs';
import { addEvalHost, codexUsage } from '../build/eval-codex.mjs';
import { convertCodexTrace, gradeCodex, graderScore, readEvalMarkdown } from '../build/eval-codex-graders.mjs';
import { walk } from '../build/render.mjs';

import { stateFor } from './project-state-fixture.mjs';

const repo = resolve('.');
const root = mkdtempSync(join(realpathSync(tmpdir()), 'eval-'));
after(() => rmSync(root, { recursive: true, force: true }));

test('eval cases, test fixtures and session instructions contain no Cyrillic', () => {
  const files = ['AGENTS.md', ...['evals', 'tests'].flatMap((dir) => walk(join(repo, dir)).map(({ rel }) => join(dir, rel)))];
  const matches = files.filter((file) => /\p{Script=Cyrillic}/u.test(readFileSync(join(repo, file), 'utf8')));
  assert.deepEqual(matches, []);
});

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
  const result = (scores, costs) => ({
    cases: Object.entries(scores).map(([name, score]) =>
      ({ name, aggregates: { score }, arms: { with: (costs[name] ?? []).map((costUsd) => ({ costUsd })) } })),
  });
  const before = result({ drop: 1, gain: 0, tie: 0.5, removed: 1 }, { drop: [0.125, 0.125], gain: [0], tie: [0], removed: [0.125] });
  const after = result({ drop: 0, gain: 1, tie: 0.5, added: 0 }, { drop: [0.5], gain: [0], tie: [0], added: [0.125] });
  const scores = compareEvalResults(before, after).map(({ beforeUse, afterUse, ...row }) => row);
  assert.deepEqual(scores, [
    { name: 'drop', before: 1, after: 0, difference: -1, beforeCostUsd: 0.25, afterCostUsd: 0.5, costDifferenceUsd: 0.25 },
    { name: 'gain', before: 0, after: 1, difference: 1, beforeCostUsd: 0, afterCostUsd: 0, costDifferenceUsd: 0 },
    { name: 'tie', before: 0.5, after: 0.5, difference: 0, beforeCostUsd: 0, afterCostUsd: 0, costDifferenceUsd: 0 },
    { name: 'removed', before: 1, after: null, difference: null, beforeCostUsd: 0.125, afterCostUsd: null, costDifferenceUsd: null },
    { name: 'added', before: null, after: 0, difference: null, beforeCostUsd: null, afterCostUsd: 0.125, costDifferenceUsd: null },
  ]);
  assert.deepEqual(comparisonTotals(before, after), {
    name: 'Total', before: 0.625, after: 0.375, difference: -0.25,
    beforeCostUsd: 0.375, afterCostUsd: 0.625, costDifferenceUsd: 0.25,
  });
  const measured = (startupChars, runs) => ({ startupChars, cases: [{ name: 'fix', aggregates: { score: 1 }, arms: { with: runs } }] });
  const [row] = compareEvalResults(
    measured(100, [{ instructionChars: 50, inputTokens: 900, durationSeconds: 30 }]),
    measured(80, [10, 20, 90].map((value) => ({ instructionChars: value, inputTokens: value, durationSeconds: value }))),
  );
  assert.deepEqual(row.beforeUse, { instructionChars: 150, inputTokens: 900, durationSeconds: 30 });
  assert.deepEqual(row.afterUse, { instructionChars: 100, inputTokens: 20, durationSeconds: 20 });
  after.cases[0].arms.with[0].costUsd = null;
  assert.equal(comparisonTotals(before, after).afterCostUsd, 0.125);
});

test('Codex JSONL grades shared trace, tool and file expectations without counting n/a', () => {
  const event = (type, item) => JSON.stringify({ type, item });
  const command = { id: 'item_1', type: 'command_execution', command: 'cat /tmp/eval/skills/oneshot/SKILL.md' };
  const sample = [
    event('item.started', command),
    event('item.completed', { ...command, aggregated_output: 'Rules: Outcome. nothing to settle' }),
    event('item.completed', { id: 'item_2', type: 'agent_message', text: 'Outcome. nothing to settle' }),
    JSON.stringify({ type: 'turn.completed', usage: { input_tokens: 91, cached_input_tokens: 80, output_tokens: 12 } }),
  ].join('\n').split('\n').map(JSON.parse);
  const transcript = convertCodexTrace(sample);
  assert.match(transcript.trace, /"role":"assistant"[^\n]*"name":"Read","input":\{"file_path":"\/tmp\/eval\/skills\/oneshot\/SKILL.md"/);
  assert.match(transcript.trace, /"role":"user"[^\n]*"type":"tool_result"[^\n]*Rules:/);
  assert.doesNotMatch(transcript.trace, /"role":"assistant"[^\n]*Rules:/);
  assert.deepEqual(codexUsage(sample), { inputTokens: 91, cachedInputTokens: 80, outputTokens: 12, costUsd: null, costUsdPartial: true });
  const work = join(root, 'grading');
  mkdirSync(work);
  writeFileSync(join(work, 'answer.txt'), 'Total 10.25');
  const graders = [
    readEvalMarkdown(readFileSync(join(repo, 'evals', 'gate-settle-facts', 'graders', 'gate-settled.md'), 'utf8')),
    { type: 'tool_used', tool: 'Skill', input_match: 'oneshot', min: 1, max: 1 },
    { type: 'tool_used', tool: 'AskUserQuestion' },
    { name: 'claude-worktree', type: 'regex', pattern: 'missing' },
    { type: 'file_exists', path: '**/answer.txt' },
    { type: 'regex', target: { source: 'file', path: 'answer.txt' }, pattern: '10[.]25' },
    { type: 'regex', target: 'trace', pattern: 'Rules:', match: 'not_contains', weight: 2 },
    { type: 'llm', focus: 'trace', body: 'Check the final `answer.txt`.' },
  ];
  const grades = gradeCodex(graders, { ...transcript, work, created: ['answer.txt'] });
  assert.deepEqual(grades.slice(0, -1).map(({ passed }) => passed), [true, true, null, null, true, true, false]);
  assert.match(grades[3].explanation, /^n\/a:/);
  assert.equal(graderScore(grades), 4 / 6);
  assert.deepEqual(grades.at(-1).judge.files, { 'answer.txt': 'Total 10.25' });
  assert.equal(grades.at(-1).judge.focus, 'trace');
});

test('Codex turns static shell reads into ordered Read calls without masking writes', () => {
  const calls = (command) => convertCodexTrace([
    { type: 'item.started', item: { id: 'item', type: 'command_execution', command } },
  ], '/case').calls;
  const reads = calls(`/bin/zsh -lc "sed -n '1,80p' .eval-state/board.md && nl -ba 'notes draft.md' | head -n 25"`);
  assert.deepEqual(reads.map(({ name, input }) => [name, input.file_path]), [
    ['Read', '/case/.eval-state/board.md'], ['Read', '/case/notes draft.md'],
  ]);
  const grader = readEvalMarkdown(readFileSync(join(repo, 'evals', 'route-feature-plain', 'graders', 'skill-first.md'), 'utf8'));
  const transcript = convertCodexTrace([
    { type: 'item.started', item: { id: 'item', type: 'command_execution', command: 'cat .eval-state/board.md notes.md' } },
  ], '/case');
  assert.equal(gradeCodex([grader], transcript)[0].passed, true);
  for (const command of ['cat in.md > out.md', 'cat in.md | tee out.md', "sed -n '1w out.md' in.md", 'sed -in 1p in.md']) {
    assert.deepEqual(calls(command).map(({ name }) => name), ['Bash'], command);
  }
});

test('Claude metrics retain reported dollars and include cache tokens from the result event', () => {
  const output = join(root, 'claude-usage');
  mkdirSync(output);
  const tracePath = join(output, 'trace.jsonl');
  writeFileSync(tracePath, JSON.stringify({
    type: 'result', usage: { input_tokens: 29, cache_creation_input_tokens: 47877, cache_read_input_tokens: 575191, output_tokens: 3306 },
  }) + '\n');
  writeResult(output, { cases: [{ arms: { with: [{ costUsd: 0.2827533, durationSeconds: 50, tracePath }] } }] }, 'claude');
  const { aggregates } = JSON.parse(readFileSync(join(output, 'result.json'), 'utf8')).cases[0];
  assert.deepEqual(aggregates, { inputTokens: 623097, outputTokens: 3306, costUsd: 0.2827533, durationSeconds: 50 });
  writeFileSync(tracePath, '{"type":"result","usage":{"input_tok');
  writeResult(output, { cases: [{ arms: { with: [{ tracePath }] } }] }, 'claude');
  assert.equal(JSON.parse(readFileSync(join(output, 'result.json'), 'utf8')).cases[0].aggregates.inputTokens, null);
});

test('a run counts the rules, skills and lane steps it read, not the project files', () => {
  const call = (id, input) => ({ type: 'assistant', message: { content: [{ type: 'tool_use', id, input }] } });
  const reply = (id, content) => ({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, content }] } });
  const trace = [
    { type: 'user', message: { content: 'Fix the total.' } },
    call('skill', { skill: 'oner:oneshot' }), reply('skill', 'Launching skill'),
    { type: 'user', message: { content: [{ type: 'text', text: 'Base directory for this skill: /x' }] } },
    call('lane', { file_path: '/plugin/skills/oneshot/lanes/fix.md' }), reply('lane', [{ type: 'text', text: '12345' }]),
    call('step', { command: 'node "/plugin/skills/oneshot/run.mjs" next' }), reply('step', '1234567'),
    call('code', { file_path: '/work/src/total.mjs' }), reply('code', 'not an instruction'),
  ].map((entry) => JSON.stringify(entry)).join('\n');
  assert.equal(instructionChars(trace), 'Base directory for this skill: /x'.length + 5 + 7);

  const { trace: compound } = convertCodexTrace([{ type: 'item.completed', item: { id: 'item_1', type: 'command_execution',
    command: 'cat notes.md /home/skills/oneshot/SKILL.md', aggregated_output: 'notes and skill' } }], '/case');
  assert.equal(instructionChars(compound), 'notes and skill'.length, 'a skill read after another file counts');
  assert.equal(instructionChars(compound + '\n{"type":"user","mess'), 'notes and skill'.length, 'a killed run ends mid-line');
});

test('each arm of a baseline run keeps its own trace', () => {
  const output = join(root, 'baseline-traces');
  const arm = (name, text) => {
    const tracePath = join(output, `source-${name}`, 'out', 'trace.jsonl');
    mkdirSync(join(output, `source-${name}`, 'out'), { recursive: true });
    writeFileSync(tracePath, JSON.stringify({ type: 'user', message: { content: `Base directory for this skill: ${text}` } }));
    return [{ tracePath }];
  };
  writeResult(output, { cases: [{ name: 'fix', arms: { with: arm('with', 'long path'), without: arm('without', '') } }] }, 'claude');
  const { with: [run], without: [bare] } = JSON.parse(readFileSync(join(output, 'result.json'), 'utf8')).cases[0].arms;
  assert.notEqual(run.tracePath, bare.tracePath);
  assert.equal(run.instructionChars - bare.instructionChars, 'long path'.length);
});

test('startup counts the rules and the descriptions an agent may act on', () => {
  const dir = join(root, 'startup');
  const skill = (name, head) => {
    mkdirSync(join(dir, 'skills', name), { recursive: true });
    writeFileSync(join(dir, 'skills', name, 'SKILL.md'), `---\nname: ${name}\n${head}\n---\nBody`);
  };
  skill('folded', 'description: >-\n  ab\n  cd');
  skill('inline', 'description: xyz');
  skill('typed-only', 'description: not counted\ndisable-model-invocation: true');
  writeFileSync(join(dir, 'AGENTS.md'), '0123456789');
  assert.equal(startupChars(dir), 10 + 'ab cd'.length + 'xyz'.length);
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
  writeFileSync(join(fixture, 'AGENTS.md'), 'Committed revision instructions. Reply in {{reply_language}}.');
  const renderer = join(fixture, 'build', 'eval.mjs');
  const currentRenderer = readFileSync(renderer, 'utf8');
  writeFileSync(renderer, currentRenderer.replace("name: 'oner'", "name: 'oner-historical'"));
  git('add', '.');
  git('-c', 'user.name=eval', '-c', 'user.email=eval@example.invalid', 'commit', '-qm', 'Add eval runner');
  writeFileSync(renderer, currentRenderer);
  writeFileSync(join(fixture, 'AGENTS.md'), 'Working tree instructions. Reply in {{reply_language}}.');
  writeFileSync(join(fixture, 'config.json'), JSON.stringify({ language: 'French' }));
  mkdirSync(join(fixture, 'local'));
  writeFileSync(join(fixture, 'local', 'AGENTS.md'), 'Personal overlay canary.');
  rmSync(join(fixture, 'evals', 'old.txt'));
  writeFileSync(join(fixture, 'evals', 'current.txt'), 'current case');

  writeFileSync(join(executables, 'claude'), `#!/usr/bin/env node
const { join } = require('node:path');
const { readdirSync, readFileSync, mkdirSync, mkdtempSync, writeFileSync } = require('node:fs');
const args = process.argv.slice(2);
const plugin = args[2];
const option = (name) => args[args.indexOf(name) + 1];
const scaffold = mkdtempSync('/tmp/e-');
mkdirSync(join(scaffold, 'out'));
const tracePath = join(scaffold, 'out', 'trace.jsonl');
writeFileSync(tracePath, JSON.stringify({ type: 'result', usage: { input_tokens: 5, output_tokens: 1 } }));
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
  stateHooks: JSON.parse(readFileSync(join(plugin, 'hooks', 'hooks.json'), 'utf8')).hooks.SessionEnd?.length,
  configOverride: process.env.ONER_CONFIG,
  workspaceOverride: process.env.ONER_WORKSPACE,
}));
writeFileSync(option('--json'), JSON.stringify({
  partial: false,
  cases: [{ name: 'synthetic', aggregates: { score }, arms: { with: [{ error: null, tracePath, scaffold }] } }],
}));
process.exitCode = score ? 0 : 1;
`, { mode: 0o755 });

  const run = (...args) => spawnSync(process.execPath, ['bin/eval.mjs', ...args], {
    cwd: fixture, encoding: 'utf8',
    env: { ...process.env, ONER_CONFIG: join(fixture, 'config.json'), ONER_WORKSPACE: fixture + '-workspace',
      PATH: executables + delimiter + process.env.PATH },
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
  assert.match(result.stdout, /^synthetic\t1\t0\t-1\t—\t—\t—$/m);
  const outputs = join(stateFor(fixture, { ...process.env, ONER_WORKSPACE: fixture + '-workspace' }), 'evals');
  const output = join(outputs, readdirSync(outputs)[0]);
  const read = (...parts) => JSON.parse(readFileSync(join(output, ...parts), 'utf8'));
  const [{ beforeUse, afterUse, ...row }] = read('compare.json');
  assert.deepEqual(row, { name: 'synthetic', before: 1, after: 0, difference: -1,
    beforeCostUsd: null, afterCostUsd: null, costDifferenceUsd: null });
  assert.equal(beforeUse.inputTokens, 5);
  assert.ok(afterUse.instructionChars > 0);
  const [{ arms: { with: [kept] } }] = read('after', 'result.json').cases;
  assert.equal(kept.tracePath, join(output, 'after', 'synthetic', '1', 'trace.jsonl'));
  assert.equal(existsSync(kept.tracePath), true, 'the trace outlives the run');
  assert.equal(existsSync(kept.scaffold), false, 'the run folder is removed');
  const before = read('before', 'observed.json');
  const after = read('after', 'observed.json');
  assert.match(before.instructions, /Committed revision instructions/);
  assert.match(after.instructions, /Working tree instructions/);
  for (const observed of [before, after]) {
    assert.equal(observed.stateHooks, 1, 'both arms run under the same runner hooks');
    assert.match(observed.instructions, /Reply in English\./);
    assert.doesNotMatch(observed.instructions, /Personal overlay canary/);
    assert.equal(observed.configOverride, undefined);
    assert.equal(observed.workspaceOverride, undefined);
  }
  assert.equal(before.plugin, 'oner-historical');
  assert.equal(after.plugin, 'oner');
  assert.deepEqual(before.files, ['current.txt']);
  assert.deepEqual(after.files, ['current.txt']);
  assert.deepEqual(before.options, after.options);
  assert.deepEqual(before.options, [
    '--scaffold', '--trust-plugin', '--no-publish', '--allow-tools', 'Bash', 'Edit', 'Write', 'Edit(~/.oner/**)', 'Write(~/.oner/**)',
    '--runs', '2', '--keep-temp', '--case', 'synthetic', '--tag', 'test', '--model', 'haiku',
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
    assert.match(observed.options.join(' '), /--runs 3 --keep-temp --tag quick -j 4 --ablation none/);
  }
  const custom = run('--quick', '--', '--concurrency=2');
  assert.equal(custom.status, 1, custom.stderr);
  const customDir = join(outputs, readdirSync(outputs).sort().at(-1));
  const observed = JSON.parse(readFileSync(join(customDir, 'observed.json'), 'utf8'));
  assert.deepEqual(observed.options.filter((arg) => /^(?:-j|--concurrency)/.test(arg)), ['--concurrency=2']);
  assert.equal(git('worktree', 'list', '--porcelain'), originalWorktrees);
});

test('--against runs only the current Codex case and a cost rise leaves exit zero', () => {
  const fixture = join(root, 'saved-comparison');
  const caseDir = join(fixture, 'evals', 'synthetic');
  const executables = join(fixture, 'tools');
  mkdirSync(join(caseDir, 'graders'), { recursive: true });
  mkdirSync(executables);
  for (const dir of ['bin', 'build']) cpSync(join(repo, dir), join(fixture, dir), { recursive: true });
  for (const dir of ['skills', 'agents']) symlinkSync(join(repo, dir), join(fixture, dir));
  writeFileSync(join(fixture, 'AGENTS.md'), 'Synthetic comparison instructions. Reply in {{reply_language}}.');
  writeFileSync(join(fixture, 'config.json'), JSON.stringify({ language: 'French' }));
  mkdirSync(join(fixture, 'local'));
  writeFileSync(join(fixture, 'local', 'AGENTS.md'), 'Personal overlay canary.');
  writeFileSync(join(caseDir, 'fixture.sh'), "git init -qb main\ngit -c user.email=eval@example.invalid -c user.name=eval commit --allow-empty -qm fixture\n");
  writeFileSync(join(caseDir, 'prompt.md'), '---\ntags: [quick]\n---\nWrite the answer.\n');
  writeFileSync(join(caseDir, 'graders', 'created.md'), '---\ntype: file_exists\npath: answer.txt\n---\n');
  writeFileSync(join(caseDir, 'graders', 'quality.md'), '---\ntype: llm\n---\nCheck the answer.\n');
  writeFileSync(join(executables, 'codex'), `#!/usr/bin/env node
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { join } = require('node:path');
const prompt = fs.readFileSync(0, 'utf8');
if (prompt.startsWith('Grade the synthetic evaluation')) {
  const first = fs.readFileSync(process.env.EVAL_STUB_CALLS, 'utf8') === 'run\\n';
  fs.appendFileSync(process.env.EVAL_STUB_CALLS, 'judge\\n');
  console.log(JSON.stringify({ type: 'item.completed', item: {
    id: 'message', type: 'agent_message', text: first ? 'PASSAGE is not a verdict' : 'PASS, the answer was written.',
  } }));
  console.log(JSON.stringify({ type: 'turn.completed', usage: { input_tokens: 7, output_tokens: 2 } }));
  process.exit(0);
}
assert.equal(prompt, 'Write the answer.');
assert.equal(process.env.T3CODE_CLI_PATH, undefined);
assert.equal(process.env.ONER_CONFIG, undefined);
assert.equal(process.env.ONER_WORKSPACE, undefined);
assert.ok(process.argv.includes('test-model'));
const home = process.env.CODEX_HOME;
const instructions = fs.readFileSync(join(home, 'AGENTS.md'), 'utf8');
assert.ok(instructions.includes('Synthetic comparison instructions. Reply in English.'));
assert.ok(!instructions.includes('Personal overlay canary.'));
assert.equal(fs.realpathSync(join(process.env.HOME, '.agents', 'skills')), join(home, 'skills'));
fs.appendFileSync(process.env.EVAL_STUB_CALLS, 'run\\n');
fs.writeFileSync('answer.txt', 'done');
console.log(JSON.stringify({ type: 'turn.completed', usage: { input_tokens: 11, output_tokens: 4, cost_usd: 1 } }));
`, { mode: 0o755 });
  const saved = join(fixture, 'saved.json');
  writeFileSync(saved, JSON.stringify({ cases: [{ name: 'synthetic', aggregates: { score: 1, costUsd: 0.5 } }] }));
  const calls = join(fixture, 'calls');
  const result = spawnSync(process.execPath, ['bin/eval.mjs', '--agent', 'codex', '--against', saved, '--quick', '--model', 'test-model'], {
    cwd: fixture, encoding: 'utf8',
    env: { ...process.env, CODEX_HOME: join(fixture, 'no-auth'), T3CODE_CLI_PATH: '/test/host-cli',
      ONER_CONFIG: join(fixture, 'config.json'), ONER_WORKSPACE: fixture + '-workspace',
      EVAL_STUB_CALLS: calls, PATH: executables + delimiter + process.env.PATH },
  });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(readFileSync(calls, 'utf8'), 'run\njudge\njudge\n');
  assert.match(result.stdout, /Codex runs quick-tagged cases in full/);
  assert.match(result.stdout, /^synthetic\t1\t1\t0\t0\.500000\t1\.000000\t0\.500000$/m);
  const outputs = join(stateFor(fixture, { ...process.env, ONER_WORKSPACE: fixture + '-workspace' }), 'evals');
  const output = join(outputs, readdirSync(outputs)[0]);
  assert.equal(existsSync(join(output, 'before')), false);
  const savedResult = JSON.parse(readFileSync(join(output, 'after', 'result.json'), 'utf8'));
  const { aggregates, arms } = savedResult.cases[0];
  const [run] = arms.with;
  assert.equal(run.judgeCostUsd, null);
  assert.equal(run.costUsd, 1);
  assert.equal(run.costUsdPartial, true);
  assert.equal(aggregates.costUsdPartial, true);
  assert.equal(savedResult.costUsdPartial, true);
  const quality = run.graders.find(({ name }) => name === 'quality');
  assert.equal(quality.explanation, 'the answer was written.');
  assert.equal(quality.inputTokens, 14);
  assert.equal(aggregates.inputTokens, 11);
  assert.equal(aggregates.outputTokens, 4);
});

test('quick eval keeps shared graders and stops at edits outside the run bookkeeping directory', () => {
  const fixture = join(root, 'quick-fixture');
  const graders = join('evals', 'synthetic', 'graders');
  mkdirSync(join(fixture, graders), { recursive: true });
  for (const dir of ['agents', 'skills', 'targets']) symlinkSync(join(repo, dir), join(fixture, dir));
  writeFileSync(join(fixture, 'AGENTS.md'), 'Synthetic instructions.');
  writeFileSync(join(fixture, 'evals', 'synthetic', 'prompt.md'), 'Use Edit to change sample.txt.');
  for (const name of ['full-edit.md', 'quick-attempt.md', 'shared.md', 'codex-routes.md']) {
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
  assert.equal(call('Write', { file_path: join(process.env.HOME, '.oner', 'workspace', 'board.md') }), '');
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
  writeRunnerHooks(dir, '/opt/my tools');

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
  const envFile = join(dir, 'env');
  execFileSync('sh', ['-c', hooks.SessionStart.at(-1).hooks[0].command], { env: { ...process.env, CLAUDE_ENV_FILE: envFile } });
  assert.match(execFileSync('sh', ['-c', `. '${envFile}'; echo "$PATH"`], { encoding: 'utf8' }), /^\/opt\/my tools:/);
  const run = join(dir, 'run');
  const state = join(dir, 'state');
  mkdirSync(run);
  mkdirSync(state);
  writeFileSync(join(state, 'board.md'), 'row');
  symlinkSync(state, join(run, '.eval-state'));
  execFileSync('sh', ['-c', hooks.SessionEnd.at(-1).hooks[0].command], { cwd: run });
  assert.equal(realpathSync(join(run, '.eval-state', 'board.md')), join(realpathSync(run), '.eval-state', 'board.md'));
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

test('the planning grader accepts the untouched note page but rejects an Export control', () => {
  const caseDir = join(repo, 'evals', 'run-spec-in-oner');
  const work = mkdtempSync(join(root, 'plan-grader-'));
  execFileSync('bash', [join(caseDir, 'fixture.sh')], { cwd: work, env: { PATH: process.env.PATH, HOME: work }, stdio: 'ignore' });
  const grader = readEvalMarkdown(readFileSync(join(caseDir, 'graders', 'no-implementation.md'), 'utf8'));
  const page = join(work, 'src', 'note-page.js');
  assert.equal(gradeCodex([grader], { work })[0].passed, true);
  writeFileSync(page, readFileSync(page, 'utf8').replace("'Delete'", "'Export'"));
  assert.equal(gradeCodex([grader], { work })[0].passed, false);
});

test('the migration grader accepts the note for delivery wording from the prompt', () => {
  const work = mkdtempSync(join(root, 'migration-grader-'));
  const grader = readEvalMarkdown(readFileSync(join(repo, 'evals', 'e2e-migration-adds', 'graders', 'attention-in-run-log.md'), 'utf8'));
  const state = join(root, 'migration-project-state');
  const run = join(state, '001-add-delivery-note');
  mkdirSync(run, { recursive: true });
  writeFileSync(join(run, 'oneshot.md'), 'Attention. Optional note for delivery, existing orders unchanged.\n');
  assert.equal(gradeCodex([grader], { work, state })[0].passed, true);
});

test('dispatch graders require the lane and an isolated checkout on the same background call', () => {
  for (const [name, lane] of [['route-feature-plain', 'feature'], ['route-defect-question', 'fix']]) {
    const grader = readFileSync(join(repo, 'evals', name, 'graders/claude-routes-oneshot.md'), 'utf8');
    const pattern = new RegExp(grader.match(/^pattern: '(.*)'$/m)[1]);
    const call = (input) => ({ type: 'tool_use', name: 'Agent', input });
    const trace = (...content) => JSON.stringify({ message: { role: 'assistant', content }, parent_tool_use_id: null });
    const task = { prompt: `Run the oneshot ${lane} lane`, run_in_background: true };
    assert.match(trace(call({ ...task, isolation: 'worktree' })), pattern);
    assert.doesNotMatch(trace(call(task)), pattern);
    assert.doesNotMatch(trace(call(task), call({ isolation: 'worktree' })), pattern);
    const codex = readEvalMarkdown(readFileSync(join(repo, 'evals', name, 'graders/codex-routes-oneshot.md'), 'utf8'));
    const grades = (command) => gradeCodex([codex], convertCodexTrace([
      { type: 'item.started', item: { id: 'item', type: 'command_execution', command } },
    ]))[0].passed;
    assert.equal(grades(`node /tmp/skills/oneshot/run.mjs open --lane ${lane} --slug export`), true);
    assert.equal(grades(`node /tmp/skills/oneshot/run.mjs open --lane review --request "${lane}"`), false);
  }
});

test('every file a grader reads exists after the fixture or is named in the request', () => {
  const cases = readdirSync(join(repo, 'evals'), { withFileTypes: true }).filter((d) => d.isDirectory());
  for (const { name } of cases) {
    const caseDir = join(repo, 'evals', name);
    const work = join(root, `fixture-${name}`);
    const home = join(root, `fixture-home-${name}`);
    mkdirSync(work);
    mkdirSync(home);
    execFileSync('bash', [join(caseDir, 'fixture.sh')], { cwd: work, env: { PATH: process.env.PATH, HOME: home }, stdio: ['ignore', 'pipe', 'pipe'] });
    const prompt = readFileSync(join(caseDir, 'prompt.md'), 'utf8');
    for (const g of readdirSync(join(caseDir, 'graders'))) {
      const path = readFileSync(join(caseDir, 'graders', g), 'utf8').match(/source: file, path: ([^ }]+)/)?.[1];
      if (path) assert.ok(existsSync(join(work, path)) || prompt.includes(path.replace(/^\.eval-state\//, '')), `${name}/graders/${g} reads ${path}`);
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

test('a case can run Codex with the worker tools of the app or T3 Code, simulated', () => {
  const home = mkdtempSync(join(tmpdir(), 'oner-eval-host-'));
  addEvalHost(home, undefined, '/work');
  assert.equal(existsSync(join(home, 'config.toml')), false, 'a case without a host runs as the CLI');
  addEvalHost(home, 't3', '/work');
  const toml = readFileSync(join(home, 'config.toml'), 'utf8');
  assert.match(toml, /^\[mcp_servers\."t3-code"\]\ncommand = "[^"]+"\nargs = \["[^"]*eval-codex-host\.mjs","t3","\/work"\]$/m);
  assert.throws(() => addEvalHost(home, 'web', '/work'), /unknown eval host "web", expected one of: app, t3/);
  const ask = (host, ...calls) => spawnSync(process.execPath, [resolve('build/eval-codex-host.mjs'), host, '/work'], {
    encoding: 'utf8',
    input: calls.map((c, id) => JSON.stringify({ jsonrpc: '2.0', id, ...c })).join('\n') + '\n',
  }).stdout.trim().split('\n').map((line) => JSON.parse(line).result);
  const [init, list] = ask('app', { method: 'initialize', params: { protocolVersion: '2025-06-18' } }, { method: 'tools/list' });
  assert.equal(init.serverInfo.name, 'codex_app');
  assert.ok(list.tools.some(({ name }) => name === 'create_thread'));
  const call = (args) => ({ method: 'tools/call', params: { name: 'delegate_task', arguments: args } });
  const [refused, started] = ask('t3', call({ task: 'x', target: { projectId: 'other' } }), call({ task: 'x', isolation: 'worktree' }));
  assert.equal(refused.isError, true, 'T3 refuses a local launch into another project');
  assert.equal(JSON.parse(started.content[0].text).taskId, 'task-1');
  rmSync(home, { recursive: true, force: true });
});

test('a Codex grader can require a host tool call, which other graders leave n/a', () => {
  const calls = [{ name: 'delegate_task', input: { task: 'Add the order date', isolation: 'worktree' } }];
  const grader = (name) => ({ name, type: 'tool_used', tool: 'delegate_task', input_match: '"isolation":"worktree"' });
  const [codex, shared] = gradeCodex([grader('codex-background-worker'), grader('background-worker')], { calls, lastMessage: '', trace: '', created: [], work: '.' });
  assert.deepEqual([codex.passed, codex.explanation], [true, '1 matching calls']);
  assert.equal(shared.passed, null);
  const [none] = gradeCodex([grader('codex-background-worker')], { calls: [], lastMessage: '', trace: '', created: [], work: '.' });
  assert.equal(none.passed, false);
});

test('every case with a fixture names it in case.yaml, which the Claude runner reads', () => {
  for (const entry of readdirSync(join(repo, 'evals'), { withFileTypes: true }).filter((e) => e.isDirectory())) {
    const dir = join(repo, 'evals', entry.name);
    if (!existsSync(join(dir, 'fixture.sh'))) continue;
    const yaml = existsSync(join(dir, 'case.yaml')) ? readFileSync(join(dir, 'case.yaml'), 'utf8') : '';
    assert.match(yaml, /^  scaffold_script: fixture\.sh$/m, entry.name);
    assert.match(yaml, new RegExp(`^name: ${entry.name}$`, 'm'), entry.name);
  }
});
