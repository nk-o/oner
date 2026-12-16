#!/usr/bin/env node
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { basename, delimiter, dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { BuildError, validateConfig } from '../build/config.mjs';
import { compareEvalResults, comparisonTotals, copyEvalCases, evalEnvironment, startupChars, toolPath, writeEvalPlugin, writeQuickEvalHook, writeResult, writeRunnerHooks } from '../build/eval.mjs';
import { runCodexEval, writeCodexEvalHome } from '../build/eval-codex.mjs';

import { projectState } from '../skills/oneshot/project-state.mjs';
import { scratchPath } from '../skills/oneshot/oner-home.mjs';

const USAGE = `Usage: node bin/eval.mjs [--agent claude|codex] [--case <glob>] [--tag <tag> | --quick] [--runs <n>] [--concurrency <n>] [--baseline | --before <rev> | --against <result.json>] [--model <id>] [--keep] [-- <claude plugin eval options>]

Renders this checkout's skills, agents, and AGENTS.md for the selected agent.
Results go to the project's local Oner state and are never published. Evals use default settings
with every skill on. It exits 1
when a case scores below 1.

  --agent        Eval agent (default claude)
  --model <id>   Override the selected agent's model
  --case <glob>  Only the cases whose name matches, such as 'route-*'
  --tag <tag>    Only the cases with this tag
  --runs <n>     Runs per case (default 1)
  --concurrency <n>  Concurrent runs for Codex (default 4)
  --baseline     Also run every case without oner and report the difference
  --before <rev> Compare this checkout against a Git revision using the current cases.
                 Exit 1 if any case scores lower than in that revision.
  --against <result.json> Compare with a saved result instead of running before again.
  --quick        Run the quick-tagged cases. Claude stops at the first blocked call.
  --keep         Keep the temporary render and run directories

Each run spends usage on the selected agent's account.`;

const args = process.argv.slice(2);
if (args.includes('--help') || args.includes('-h')) {
  console.log(USAGE);
  process.exit(0);
}
const split = args.indexOf('--');
const own = split === -1 ? args : args.slice(0, split);
const passThrough = split === -1 ? [] : args.slice(split + 1);
const forwarded = [];
let runs = '1';
let concurrency;
let baseline = false;
let before;
let against;
let model;
let agent = 'claude';
let quick = false;
let keep = false;
for (let i = 0; i < own.length; i++) {
  const a = own[i];
  if (a === '--baseline') baseline = true;
  else if (a === '--before' && own[i + 1] && !own[i + 1].startsWith('-')) before = own[++i];
  else if (a === '--against' && own[i + 1] && !own[i + 1].startsWith('-')) against = own[++i];
  else if (a === '--agent' && own[i + 1]) agent = own[++i];
  else if (a === '--model' && own[i + 1] && !own[i + 1].startsWith('-')) model = own[++i];
  else if (a === '--quick') quick = true;
  else if (a === '--keep') keep = true;
  else if (a === '--runs' && own[i + 1]) runs = own[++i];
  else if (a === '--concurrency' && own[i + 1]) concurrency = own[++i];
  else if (a === '--case' && forwarded.includes('--case')) {
    console.error('eval: --case takes one glob, because claude plugin eval keeps only the last one');
    process.exit(2);
  } else if ((a === '--case' || a === '--tag') && own[i + 1]) forwarded.push(a, own[++i]);
  else {
    console.error(`eval: unknown argument ${a}\n\n${USAGE}`);
    process.exit(2);
  }
}
const conflict = before && against ? '--before and --against'
  : baseline && against ? '--against and --baseline'
  : baseline && before ? '--before and --baseline'
  : baseline && quick ? '--quick and --baseline'
  : quick && (forwarded.includes('--tag') || passThrough.some((arg) => /^--tag(?:=|$)/.test(arg))) ? '--quick and --tag'
  : null;
if (conflict) {
  console.error(`eval: ${conflict} cannot be combined\n\n${USAGE}`);
  process.exit(2);
}
if (!['claude', 'codex'].includes(agent) || !/^[1-9]\d*$/.test(runs) || !Number.isSafeInteger(Number(runs))) {
  console.error(`eval: expected --agent claude or codex and a positive integer for --runs\n\n${USAGE}`);
  process.exit(2);
}
if (concurrency !== undefined && (agent !== 'codex' || !/^[1-9]\d*$/.test(concurrency) || !Number.isSafeInteger(Number(concurrency)))) {
  console.error('eval: --concurrency takes a positive integer and is only available for Codex');
  process.exit(2);
}
if (agent === 'codex' && (baseline || passThrough.length)) {
  console.error('eval: --baseline and trailing plugin options are only available for Claude');
  process.exit(2);
}
const selector = (flag) => forwarded.includes(flag) ? forwarded[forwarded.lastIndexOf(flag) + 1] : undefined;
if (quick) {
  forwarded.push('--tag', 'quick');
  if (!passThrough.some((arg) => /^(?:-j(?:[=\d]|$)|--concurrency(?:=|$))/.test(arg))) {
    forwarded.push('-j', '4');
  }
}

const repo = realpathSync(join(dirname(fileURLToPath(import.meta.url)), '..'));
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const out = join(projectState(repo, { create: true }), 'evals', stamp);
const tools = [toolPath('git'), toolPath('node')].filter(Boolean);
const path = [...tools, process.env.PATH].filter(Boolean).join(delimiter);
// The sandbox cannot follow a version manager's link such as installs/node/26.
const sandboxPath = tools.map((dir) => realpathSync(dir)).join(delimiter);
// The plugin eval sandbox lets the agent read /tmp but not macOS's per-user $TMPDIR, and the
// agent reads the plugin's skill references by absolute path.
const tmp = mkdtempSync(join(scratchPath(), 'oner-eval-'));
const local = join(tmp, 'empty-local');
const plugin = join(tmp, 'oner');
const git = (...args) => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8' }).trim();
let worktree;

async function runEval(dir, output) {
  const resultOptions = [
    '--ablation', baseline ? 'with-without' : 'none',
    '--output-dir', output,
    '--report', join(output, 'report.html'),
    '--json', join(output, 'result.json'),
  ];
  const child = spawn('claude', [
    'plugin', 'eval', dir,
    '--scaffold', '--trust-plugin', '--no-publish',
    // Edit and Write reach only the run's folder, and Oner's state is outside it.
    '--allow-tools', 'Bash', 'Edit', 'Write', 'Edit(~/.oner/**)', 'Write(~/.oner/**)',
    '--runs', runs,
    '--keep-temp',
    ...forwarded,
    ...(model ? ['--model', model] : []),
    ...(before || against || quick ? [...passThrough, ...resultOptions] : [...resultOptions, ...passThrough]),
  ], { stdio: 'inherit', env: { ...evalEnvironment(), PATH: path } });
  let interrupted;
  const interrupt = (signal) => {
    interrupted = signal;
    child.kill(signal);
  };
  process.on('SIGINT', interrupt);
  process.on('SIGTERM', interrupt);
  try {
    const [status, signal] = await new Promise((resolve, reject) => {
      child.once('error', (err) => reject(new BuildError(`could not start claude: ${err.message}`)));
      child.once('close', (code, signal) => resolve([code, signal]));
    });
    const failure = interrupted || signal ? `claude interrupted by ${interrupted || signal}`
      : (before || against) && status > 1 ? `${basename(output)} eval exited ${status}` : null;
    const file = join(output, 'result.json');
    try {
      if (existsSync(file)) writeResult(output, JSON.parse(readFileSync(file, 'utf8')), 'claude', { startup: startupChars(dir), keep });
    } catch (error) {
      if (!failure) throw error;
    }
    if (failure) throw new BuildError(failure);
    return status;
  } finally {
    process.off('SIGINT', interrupt);
    process.off('SIGTERM', interrupt);
  }
}

function readResult(file) {
  const result = JSON.parse(readFileSync(file, 'utf8'));
  if (result.partial || !result.cases?.length || !result.cases.every((entry) =>
    (Number.isFinite(entry.aggregates?.score) || (result.agent === 'codex' && entry.aggregates?.score === null))
    && !entry.arms?.with?.some((run) => run.error))) {
    throw new BuildError(`eval did not finish successfully${result.partialReason ? `: ${result.partialReason}` : ''}. See ${file}`);
  }
  return result;
}

async function renderAndRun(source, dir, output) {
  const renderer = join(source, 'build', agent === 'codex' ? 'install.mjs' : 'eval.mjs');
  if (!existsSync(renderer)) {
    console.error(`eval: ${before} predates the eval runner (build/${agent === 'codex' ? 'install.mjs' : 'eval.mjs'} is missing)`);
    return 2;
  }
  const configModule = source === repo ? { validateConfig } : await import(pathToFileURL(join(source, 'build', 'config.mjs')));
  const config = configModule.validateConfig({}, source);
  const legacyState = !existsSync(join(source, 'skills', 'oneshot', 'project-state.mjs'));
  if (agent === 'codex') {
    const { renderTarget } = await import(pathToFileURL(renderer));
    const prepareHome = (home) => writeCodexEvalHome(source, config, home, { local, render: renderTarget });
    return runCodexEval({ casesDir: join(repo, 'evals'), prepareHome, tmp, output, path, runs: Number(runs),
      pattern: selector('--case'), tag: selector('--tag'), quick, model, legacyState, concurrency: Number(concurrency ?? 4) });
  }
  if (source === repo) {
    writeEvalPlugin(repo, config, dir, { local, quick });
  } else {
    const previous = await import(pathToFileURL(renderer));
    previous.writeEvalPlugin(source, config, dir, { local });
    rmSync(join(dir, 'evals'), { recursive: true, force: true });
    copyEvalCases(join(repo, 'evals'), join(dir, 'evals'), { quick, legacyState });
    if (quick) writeQuickEvalHook(dir, { legacyState });
  }
  writeRunnerHooks(dir, sandboxPath);
  return runEval(dir, output);
}

async function main() {
  if (agent === 'codex' && quick) console.log('eval: Codex runs quick-tagged cases in full; the Claude stop hook is unavailable.');
  if (!before && !against) {
    const status = await renderAndRun(repo, plugin, out);
    console.log(`eval: results in ${out}`);
    return status;
  }

  let beforeResult;
  if (against) {
    beforeResult = readResult(against);
  } else {
    const revision = git('rev-parse', '--verify', '--end-of-options', `${before}^{commit}`);
    const checkout = join(tmp, 'before-revision');
    git('worktree', 'add', '--detach', checkout, revision);
    worktree = checkout;
    const status = await renderAndRun(checkout, join(tmp, 'before'), join(out, 'before'));
    if (status > 1) return status;
    beforeResult = readResult(join(out, 'before', 'result.json'));
  }
  const status = await renderAndRun(repo, plugin, join(out, 'after'));
  if (status > 1) return status;
  const afterResult = readResult(join(out, 'after', 'result.json'));
  const rows = compareEvalResults(beforeResult, afterResult);
  const comparison = join(out, 'compare.json');
  writeFileSync(comparison, JSON.stringify(rows, null, 2) + '\n');
  console.log('Case\tScore before\tScore after\tScore change\tUSD before\tUSD after\tUSD change');
  const usd = (value) => value === null ? '—' : value.toFixed(6);
  for (const row of [...rows, comparisonTotals(beforeResult, afterResult)]) {
    console.log([row.name, row.before ?? '—', row.after ?? '—', row.difference ?? '—',
      usd(row.beforeCostUsd), usd(row.afterCostUsd), usd(row.costDifferenceUsd)].join('\t'));
  }
  console.log('\nMedian run\tInstruction characters\tInput tokens\tSeconds');
  const change = (from, to) => from === null || to === null ? '—'
    : `${Math.round(from)} → ${Math.round(to)} (${from ? `${to < from ? '' : '+'}${((to / from - 1) * 100).toFixed(1)}%` : 'n/a'})`;
  for (const { name, beforeUse, afterUse } of rows) {
    console.log([name, ...['instructionChars', 'inputTokens', 'durationSeconds'].map((key) => change(beforeUse[key], afterUse[key]))].join('\t'));
  }
  console.log(`eval: comparison in ${comparison}`);
  return Number(rows.some(({ difference }) => difference < 0));
}

try {
  process.exitCode = await main();
} catch (err) {
  console.error(`eval: ${err.message}`);
  process.exitCode = 1;
} finally {
  if (keep) console.log(`eval: temporary files kept at ${tmp}`);
  else {
    if (worktree) git('worktree', 'remove', '--force', worktree);
    rmSync(tmp, { recursive: true, force: true });
  }
}
