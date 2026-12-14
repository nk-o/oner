import { cpSync, existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { basename, delimiter, dirname, join } from 'node:path';
import { renderTarget } from './install.mjs';
import { TARGETS } from './targets.mjs';

// Claude Code moves a hook's output past about 10k characters into a file the
// eval sandbox will not let the agent read, so the instructions go in smaller pieces.
export const CHUNK_LIMIT = 8000;

export function evalEnvironment() {
  const env = { ...process.env };
  for (const key of ['ONER_CONFIG', 'ONER_WORKSPACE', 'XDG_DATA_HOME']) delete env[key];
  return env;
}

export function sumMeasurements(values) {
  const finite = values.filter(Number.isFinite);
  return finite.length ? finite.reduce((total, value) => total + value, 0) : null;
}

function delta(before, after) {
  return before === null || after === null ? null : after - before;
}

function caseCost(entry) {
  return entry?.aggregates?.costUsd ?? sumMeasurements((entry?.arms?.with ?? []).map((run) => run.costUsd));
}

export function compareEvalResults(before, after) {
  const index = (result) => new Map(result.cases.map((entry) => [entry.name, entry]));
  const prior = index(before);
  const current = index(after);
  return [...new Set([...prior.keys(), ...current.keys()])].map((name) => {
    const before = prior.get(name)?.aggregates.score ?? null;
    const after = current.get(name)?.aggregates.score ?? null;
    const beforeCostUsd = caseCost(prior.get(name));
    const afterCostUsd = caseCost(current.get(name));
    return { name, before, after, difference: delta(before, after), beforeCostUsd, afterCostUsd,
      costDifferenceUsd: delta(beforeCostUsd, afterCostUsd) };
  });
}

export function comparisonTotals(beforeResult, afterResult) {
  const score = (result) => {
    const scores = result.cases.map(({ aggregates }) => aggregates.score).filter(Number.isFinite);
    return scores.length ? sumMeasurements(scores) / scores.length : null;
  };
  const cost = (result) => sumMeasurements(result.cases.map(caseCost));
  const before = score(beforeResult);
  const after = score(afterResult);
  const beforeCostUsd = cost(beforeResult);
  const afterCostUsd = cost(afterResult);
  return { name: 'Total', before, after, difference: delta(before, after), beforeCostUsd, afterCostUsd,
    costDifferenceUsd: delta(beforeCostUsd, afterCostUsd) };
}

function claudeUsage(run) {
  if (!run.tracePath || !existsSync(run.tracePath)) return { inputTokens: null, outputTokens: null };
  const lines = readFileSync(run.tracePath, 'utf8').trimEnd().split('\n');
  for (const line of lines.reverse()) {
    if (!line.includes('"result"')) continue;
    const { type, usage } = JSON.parse(line);
    if (type !== 'result') continue;
    return {
      inputTokens: usage?.input_tokens == null ? null
        : usage.input_tokens + (usage.cache_creation_input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0),
      outputTokens: usage?.output_tokens ?? null,
    };
  }
  return { inputTokens: null, outputTokens: null };
}

export function writeResult(output, result, agent = 'codex') {
  result.agent ??= agent;
  for (const entry of result.cases ?? []) {
    if (agent === 'claude') {
      for (const runs of Object.values(entry.arms ?? {})) {
        for (const run of runs) Object.assign(run, claudeUsage(run));
      }
    }
    const runs = entry.arms?.with ?? [];
    for (const key of ['inputTokens', 'outputTokens', 'costUsd', 'durationSeconds']) {
      (entry.aggregates ??= {})[key] = sumMeasurements(runs.map((run) => run[key]));
    }
    if (agent === 'codex') entry.aggregates.costUsdPartial = runs.some(({ costUsdPartial }) => costUsdPartial);
  }
  if (agent === 'codex') {
    result.costUsd = sumMeasurements(result.cases.map(({ aggregates }) => aggregates.costUsd));
    result.costUsdPartial = result.cases.some(({ aggregates }) => aggregates.costUsdPartial);
  }
  write(join(output, 'result.json'), JSON.stringify(result, null, 2) + '\n');
}

export function chunkInstructions(text, limit = CHUNK_LIMIT) {
  const chunks = [];
  let cur = '';
  const push = (piece) => {
    if (cur && cur.length + piece.length > limit) {
      chunks.push(cur);
      cur = '';
    }
    cur += piece;
  };
  for (const section of text.split(/(?=^## )/m)) {
    if (section.length <= limit) {
      push(section);
      continue;
    }
    for (const para of section.split(/(?<=\n\n)/)) {
      for (let i = 0; i < para.length; i += limit) push(para.slice(i, i + limit));
    }
  }
  if (cur) chunks.push(cur);
  return chunks;
}

export function writeEvalPlugin(repo, config, dir, { local, quick = false } = {}) {
  const hooks = runHooks(repo);
  const all = { ...config, disabledSkills: [] };
  for (const [rel, { data, mode }] of renderTarget(repo, all, 'claude', dir, { absolute: true, local })) {
    if (rel === 'CLAUDE.md') {
      const chunks = chunkInstructions(data.toString('utf8'));
      const context = chunks.map((chunk, i) => {
        const name = `${String(i + 1).padStart(2, '0')}.md`;
        // Hook outputs reach the session in completion order, not config order.
        write(join(dir, 'context', name), `Part ${i + 1} of ${chunks.length} of the session rules. Read the parts in number order as one document.\n\n${chunk}`);
        return { hooks: [{ type: 'command', command: `cat "\${CLAUDE_PLUGIN_ROOT}/context/${name}"` }] };
      });
      hooks.SessionStart = [...context, ...(hooks.SessionStart ?? [])];
      continue;
    }
    write(join(dir, rel), data, mode);
  }
  write(join(dir, 'hooks', 'hooks.json'), JSON.stringify({ hooks }, null, 2) + '\n');
  write(join(dir, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'oner', version: '0.0.0-eval' }, null, 2) + '\n');
  copyEvalCases(join(repo, 'evals'), join(dir, 'evals'), { quick });
  if (quick) writeQuickEvalHook(dir);
}

export function copyEvalCases(source, destination, { quick = false, legacyState = false } = {}) {
  const excluded = quick ? 'full-' : 'quick-';
  cpSync(source, destination, {
    recursive: true,
    filter: (path) => {
      if (basename(dirname(path)) !== 'graders' || !path.endsWith('.md')) return true;
      const name = basename(path);
      return !name.startsWith(excluded) && !/^(?:(?:quick|full)-)?codex-/.test(name);
    },
  });
  const fixtureState = join(destination, 'project-state.sh');
  if (legacyState && existsSync(fixtureState)) {
    const script = readFileSync(fixtureState, 'utf8');
    write(fixtureState, 'ONER_EVAL_LEGACY_STATE=1\n' + script);
  }
}

export function writeQuickEvalHook(dir, { legacyState = false } = {}) {
  const edits = ['Edit', 'MultiEdit', 'Write'];
  const blocked = [...edits, 'NotebookEdit', 'Agent', 'Task'];
  const hookFile = join(dir, 'hooks', 'hooks.json');
  const config = JSON.parse(readFileSync(hookFile, 'utf8'));
  (config.hooks.PreToolUse ??= []).push({
    matcher: blocked.join('|'),
    hooks: [{ type: 'command', command: 'node "${CLAUDE_PLUGIN_ROOT}/hooks/quick.cjs"' }],
  });
  write(hookFile, JSON.stringify(config, null, 2) + '\n');
  write(join(dir, 'hooks', 'quick.cjs'), `const { readFileSync } = require('node:fs');
const { resolve, sep } = require('node:path');
const { homedir } = require('node:os');
const { tool_name, tool_input } = JSON.parse(readFileSync(0, 'utf8'));
if (!${JSON.stringify(blocked)}.includes(tool_name)) process.exit(0);
const path = tool_input?.file_path;
if (${JSON.stringify(edits)}.includes(tool_name) &&
    typeof path === 'string' && resolve(path).startsWith(resolve(${legacyState ? 'process.cwd()' : 'homedir()'}, '.oner') + sep)) process.exit(0);
const reason = 'Quick eval stopped at ' + tool_name;
console.log(JSON.stringify({
  continue: false,
  stopReason: reason,
  hookSpecificOutput: {
    hookEventName: 'PreToolUse',
    permissionDecision: 'deny',
    permissionDecisionReason: reason,
  },
}));
`);
}

// Only the oneshot lifecycle hook shapes a run. The template's other hooks act on
// the machine outside it: the build, the update check, the dev-server gate.
function runHooks(repo) {
  const template = JSON.parse(readFileSync(join(repo, TARGETS.claude.settings.template), 'utf8'));
  const out = {};
  for (const [event, entries] of Object.entries(template.hooks)) {
    const kept = entries
      .filter((e) => e.hooks.some((h) => h.command.includes('/oneshot/hook.sh')))
      .map((e) => ({ ...e, hooks: e.hooks.map((h) => ({ ...h, command: h.command.replace('{{skills_dir}}', '${CLAUDE_PLUGIN_ROOT}/skills') })) }));
    if (kept.length) out[event] = kept;
  }
  return out;
}

// The eval child inherits PATH. macOS's /usr/bin/git goes through xcrun, whose
// cache write the sandbox denies, and a version manager's shim needs the real
// HOME, so the first binary that is neither goes first.
export function toolPath(name, path = process.env.PATH ?? '') {
  for (const entry of path.split(delimiter)) {
    const bin = join(entry, name);
    if (!entry || !existsSync(bin)) continue;
    const real = realpathSync(bin);
    if (real === '/usr/bin/git' || /\/shims?\//.test(real) || real.endsWith('/mise')) continue;
    return entry;
  }
  return null;
}

function write(path, data, mode) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, data, mode ? { mode } : undefined);
}
