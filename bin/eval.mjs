#!/usr/bin/env node
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { BuildError, loadConfig } from '../build/config.mjs';
import { compareEvalResults, toolPath, writeEvalPlugin } from '../build/eval.mjs';

const USAGE = `Usage: node bin/eval.mjs [--case <glob>] [--tag <tag>] [--runs <n>] [--baseline | --before <rev>] [--keep] [-- <claude plugin eval options>]

Renders this checkout's skills, agents, and AGENTS.md into a temporary Claude Code
plugin and runs \`claude plugin eval\` on evals/. Results and the HTML report go to
.oner/evals/<timestamp>/ and are never published. The settings and local/ come
from this checkout, else from the primary checkout, and every skill is on. It exits 1
when a case scores below 1.

  --case <glob>  Only the cases whose name matches, such as 'route-*'
  --tag <tag>    Only the cases with this tag
  --runs <n>     Runs per case (default 1)
  --baseline     Also run every case without oner and report the difference
  --before <rev> Compare this checkout against a Git revision using the current cases.
                 Exit 1 if any case scores lower than in that revision.
  --keep         Keep the temporary plugin and the run directories

Every run spends the Claude Code account's usage.`;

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
let baseline = false;
let before;
let keep = false;
for (let i = 0; i < own.length; i++) {
  const a = own[i];
  if (a === '--baseline') baseline = true;
  else if (a === '--before' && own[i + 1] && !own[i + 1].startsWith('-')) before = own[++i];
  else if (a === '--keep') keep = true;
  else if (a === '--runs' && own[i + 1]) runs = own[++i];
  else if ((a === '--case' || a === '--tag') && own[i + 1]) forwarded.push(a, own[++i]);
  else {
    console.error(`eval: unknown argument ${a}\n\n${USAGE}`);
    process.exit(2);
  }
}
if (before && baseline) {
  console.error(`eval: --before and --baseline cannot be combined\n\n${USAGE}`);
  process.exit(2);
}

const repo = realpathSync(join(dirname(fileURLToPath(import.meta.url)), '..'));
const primary = spawnSync('git', ['-C', repo, 'worktree', 'list', '--porcelain'], { encoding: 'utf8' })
  .stdout?.match(/^worktree (.+)$/m)?.[1];
const configRepo = existsSync(join(repo, 'config.json')) || !primary ? repo : primary;

const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const out = join(repo, '.oner', 'evals', stamp);
const path = [toolPath('git'), toolPath('node'), process.env.PATH].filter(Boolean).join(delimiter);
const tmp = mkdtempSync(join(tmpdir(), 'oner-eval-'));
const local = join(configRepo, 'local');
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
    '--allow-tools', 'Bash', 'Edit', 'Write',
    '--runs', runs,
    ...(keep ? ['--keep-temp'] : []),
    ...forwarded,
    ...(before ? [...passThrough, ...resultOptions] : [...resultOptions, ...passThrough]),
  ], { stdio: 'inherit', env: { ...process.env, PATH: path } });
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
    if (interrupted || signal) throw new BuildError(`claude interrupted by ${interrupted || signal}`);
    return status;
  } finally {
    process.off('SIGINT', interrupt);
    process.off('SIGTERM', interrupt);
  }
}

function readResult(arm, status) {
  if (status > 1) throw new BuildError(`${arm} eval exited ${status}`);
  const file = join(out, arm, 'result.json');
  const result = JSON.parse(readFileSync(file, 'utf8'));
  if (result.partial || !result.cases?.every((entry) =>
    Number.isFinite(entry.aggregates?.score) && entry.arms?.with?.every((run) => !run.error))) {
    throw new BuildError(`${arm} eval did not finish successfully${result.partialReason ? `: ${result.partialReason}` : ''}. See ${file}`);
  }
  return result;
}

async function main() {
  if (!before) {
    writeEvalPlugin(repo, loadConfig(configRepo), plugin, { local });
    const status = await runEval(plugin, out);
    console.log(`eval: results in ${out}`);
    return status;
  }

  const revision = git('rev-parse', '--verify', '--end-of-options', `${before}^{commit}`);
  const checkout = join(tmp, 'before-revision');
  git('worktree', 'add', '--detach', checkout, revision);
  worktree = checkout;
  const evalModule = join(worktree, 'build', 'eval.mjs');
  if (!existsSync(evalModule)) {
    console.error(`eval: ${before} predates the eval runner (build/eval.mjs is missing)`);
    return 2;
  }
  const previous = await import(pathToFileURL(evalModule));
  const previousConfig = await import(pathToFileURL(join(worktree, 'build', 'config.mjs')));
  const beforePlugin = join(tmp, 'before');
  previous.writeEvalPlugin(worktree, previousConfig.loadConfig(configRepo), beforePlugin, { local });
  rmSync(join(beforePlugin, 'evals'), { recursive: true, force: true });
  cpSync(join(repo, 'evals'), join(beforePlugin, 'evals'), { recursive: true });
  writeEvalPlugin(repo, loadConfig(configRepo), plugin, { local });

  const beforeResult = readResult('before', await runEval(beforePlugin, join(out, 'before')));
  const afterResult = readResult('after', await runEval(plugin, join(out, 'after')));
  const rows = compareEvalResults(beforeResult, afterResult);
  const comparison = join(out, 'compare.json');
  writeFileSync(comparison, JSON.stringify(rows, null, 2) + '\n');
  console.log('Case\tBefore\tAfter\tDifference');
  for (const { name, before, after, difference } of rows) {
    console.log([name, before ?? '—', after ?? '—', difference ?? '—'].join('\t'));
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
