import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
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

function median(values) {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  const middle = sorted.length >> 1;
  if (!sorted.length) return null;
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function caseUse(result, entry) {
  const runs = entry?.arms?.with ?? [];
  const loaded = median(runs.map((run) => run.instructionChars));
  return {
    instructionChars: loaded === null || !Number.isFinite(result.startupChars) ? null : result.startupChars + loaded,
    inputTokens: median(runs.map((run) => run.inputTokens)),
    durationSeconds: median(runs.map((run) => run.durationSeconds)),
  };
}

function caseCost(entry) {
  return entry?.aggregates?.costUsd ?? sumMeasurements((entry?.arms?.with ?? []).map((run) => run.costUsd));
}

export function compareEvalResults(beforeResult, afterResult) {
  const index = (result) => new Map(result.cases.map((entry) => [entry.name, entry]));
  const prior = index(beforeResult);
  const current = index(afterResult);
  return [...new Set([...prior.keys(), ...current.keys()])].map((name) => {
    const before = prior.get(name)?.aggregates.score ?? null;
    const after = current.get(name)?.aggregates.score ?? null;
    const beforeCostUsd = caseCost(prior.get(name));
    const afterCostUsd = caseCost(current.get(name));
    return { name, before, after, difference: delta(before, after), beforeCostUsd, afterCostUsd,
      costDifferenceUsd: delta(beforeCostUsd, afterCostUsd),
      beforeUse: caseUse(beforeResult, prior.get(name)), afterUse: caseUse(afterResult, current.get(name)) };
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

export function startupChars(dir) {
  const context = join(dir, 'context');
  const rules = existsSync(context) ? readdirSync(context).map((name) => join(context, name)) : [join(dir, 'AGENTS.md')];
  const skills = join(dir, 'skills');
  const descriptions = readdirSync(skills).map((name) => {
    const [, head = ''] = /^---\n([\s\S]*?)\n---/.exec(readFileSync(join(skills, name, 'SKILL.md'), 'utf8')) ?? [];
    const policy = join(skills, name, 'agents', 'openai.yaml');
    if (/^disable-model-invocation: true$/m.test(head)
      || (existsSync(policy) && /allow_implicit_invocation: false/.test(readFileSync(policy, 'utf8')))) return 0;
    return /^description:(.*(?:\n .*)*)/m.exec(head)?.[1].replace(/^ *>-/, '').replace(/\s+/g, ' ').trim().length ?? 0;
  });
  return sumMeasurements([...rules.map((file) => readFileSync(file, 'utf8').length), ...descriptions]);
}

const INSTRUCTION = /\/(?:skills\/[^\s"']+|agents\/[\w-]+|oner\/session\/[\w-]+)\.(?:md|toml)\b|\/oneshot\/run\.mjs\b/;

export function instructionChars(trace) {
  const calls = new Map();
  let total = 0;
  for (const line of trace.split('\n')) {
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      // A killed run can end mid-line.
      continue;
    }
    for (const item of [].concat(entry.message?.content ?? [])) {
      if (item.type === 'tool_use') {
        // One Codex command that reads several files is several calls, id, id.1 and so on, with one result.
        const id = item.id.replace(/\.\d+$/, '');
        calls.set(id, (calls.get(id) ?? '') + JSON.stringify(item.input ?? {}));
      }
      const text = item.type === 'tool_result' ? item.content : item.text ?? item;
      if (entry.type !== 'user' || text === undefined) continue;
      const body = typeof text === 'string' ? text : [].concat(text).map((part) => part.text ?? '').join('');
      if (item.type === 'tool_result' ? INSTRUCTION.test(calls.get(item.tool_use_id) ?? '')
        : body.startsWith('Base directory for this skill:')) total += body.length;
    }
  }
  return total;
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

// The runner keeps each run's folder so its trace can be read. Only the trace outlives the eval.
function keepClaudeTrace(run, directory, keep) {
  if (!run.tracePath || !existsSync(run.tracePath)) return;
  const scaffold = dirname(dirname(run.tracePath));
  const destination = join(directory, 'trace.jsonl');
  mkdirSync(dirname(destination), { recursive: true });
  cpSync(run.tracePath, destination);
  if (!keep && /^e-\w+$/.test(basename(scaffold))) {
    // The runner locks part of the folder while the agent works.
    execFileSync('chmod', ['-R', 'u+rwX', scaffold]);
    rmSync(scaffold, { recursive: true, force: true });
  }
  run.tracePath = destination;
}

export function writeResult(output, result, agent = 'codex', { startup, keep = true } = {}) {
  result.agent ??= agent;
  if (startup !== undefined) result.startupChars = startup;
  for (const entry of result.cases ?? []) {
    if (agent === 'claude') {
      for (const [arm, runs] of Object.entries(entry.arms ?? {})) {
        for (const [index, run] of runs.entries()) {
          Object.assign(run, claudeUsage(run));
          keepClaudeTrace(run, join(output, entry.name ?? '', ...(arm === 'with' ? [] : [arm]), String(index + 1)), keep);
        }
      }
    }
    for (const run of Object.values(entry.arms ?? {}).flat()) {
      if (run.tracePath && existsSync(run.tracePath)) run.instructionChars = instructionChars(readFileSync(run.tracePath, 'utf8'));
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

// The Claude runner needs these whatever revision's rules the plugin carries.
export function writeRunnerHooks(dir, path) {
  const hookFile = join(dir, 'hooks', 'hooks.json');
  const config = JSON.parse(readFileSync(hookFile, 'utf8'));
  if (path) {
    (config.hooks.SessionStart ??= []).push({ hooks: [{ type: 'command',
      command: `printf 'export PATH="%s:$PATH"\\n' '${path}' >> "$CLAUDE_ENV_FILE"` }] });
  }
  // The runner grades no file that a link leads to outside the run's folder.
  (config.hooks.SessionEnd ??= []).push({ hooks: [{ type: 'command',
    command: 'if [ -L .eval-state ]; then state=$(readlink .eval-state) && rm .eval-state && cp -RL "$state" .eval-state; fi' }] });
  write(hookFile, JSON.stringify(config, null, 2) + '\n');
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
