#!/usr/bin/env node
// Open, read, and update a oneshot run with open, next, done, request, decide, and status.

import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';

const lanes = new URL('./lanes/', import.meta.url);
const usage = 'Usage: run.mjs <open|next|done|request|decide|status> [arguments] [--log <path>]';
const itemPattern = /^- \[([ x])\] (.*)$/;

class Refusal extends Error {}

function requireArgs(valid) {
  if (!valid) throw new Refusal(usage);
}

function singleLine(value) {
  return Boolean(value?.trim()) && !value.startsWith('--') && !/[\r\n\0]/.test(value);
}

function git(...args) {
  return execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trimEnd();
}

function defaultBranch() {
  try {
    return git('symbolic-ref', '--quiet', 'refs/remotes/origin/HEAD').slice('refs/remotes/origin/'.length);
  } catch (error) {
    if (error.status !== 1 && error.status !== 128) throw error;
    return null;
  }
}

function readDirectory(path) {
  try {
    return readdirSync(path, { withFileTypes: true });
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return [];
  }
}

function findLog(root, branch) {
  if (branch === 'HEAD') return;
  const folder = join(root, '.oner');
  for (const name of readDirectory(folder).map((entry) => entry.name).sort()) {
    if (name.startsWith('.')) continue;
    const path = join(folder, name, 'oneshot.md');
    if (!statSync(path, { throwIfNoEntry: false })?.isFile()) continue;
    const lines = readFileSync(path, 'utf8').split('\n');
    if (lines.includes(`Branch. ${branch}`) && (lines.includes('Status. running') || lines.includes('Status. waiting'))) {
      return path;
    }
  }
}

function writeAtomic(path, text) {
  const temp = join(dirname(path), `.oneshot-${randomUUID()}.tmp`);
  try {
    const mode = statSync(path, { throwIfNoEntry: false })?.mode;
    writeFileSync(temp, text, { flag: 'wx', mode });
    renameSync(temp, path);
  } finally {
    rmSync(temp, { force: true });
  }
}

function readLane(lane) {
  const file = `${lane}.md`;
  const lines = readFileSync(new URL(file, lanes), 'utf8').split(/(?<=\n)/);
  const steps = [];
  let step;
  for (const line of lines) {
    if (line.startsWith('Then [')) {
      step = undefined;
    } else {
      const match = /^(\d+\.|-) \*\*(.+?)\.?\*\*/.exec(line);
      if (match) {
        step = { title: match[2], file, text: '' };
        steps.push(step);
      }
    }
    if (step) step.text += line;
  }
  return { steps, hasTail: lines.some((line) => line.trimEnd() === 'Then [`tail.md`](tail.md).') };
}

function laneSteps(lane) {
  const valid = readDirectory(lanes).some((entry) => entry.isFile() && entry.name === `${lane}.md`);
  if (!valid || lane === 'tail') throw new Refusal(`Unknown lane: ${lane}`);
  const { steps, hasTail } = readLane(lane);
  if (lane === 'series') return [readLane('feature').steps[0], ...steps.slice(1)];
  return hasTail ? [...steps, ...readLane('tail').steps] : steps;
}

function section(lines, name) {
  const start = lines.findIndex((line) => line.replace(/\r$/, '') === `## ${name}`);
  if (start === -1) throw new Refusal(`Missing section: ${name}`);
  const next = lines.findIndex((line, index) => index > start && line.startsWith('## '));
  return { start, end: next === -1 ? lines.length : next };
}

function items(lines, name) {
  const { start, end } = section(lines, name);
  return lines.slice(start + 1, end).flatMap((line, offset) => {
    const match = itemPattern.exec(line.replace(/\r$/, ''));
    return match ? [{ index: start + 1 + offset, open: match[1] === ' ', title: match[2] }] : [];
  });
}

function appendLine(lines, name, text) {
  const { start, end } = section(lines, name);
  let index = end;
  while (index > start + 1 && !lines[index - 1].trim()) index--;
  const ending = lines[start].endsWith('\r') ? '\r' : '';
  lines.splice(index, 0, text + ending);
}

function replaceLine(lines, index, text) {
  lines[index] = lines[index].endsWith('\r') ? text + '\r' : text;
}

function titleKey(title) {
  return title.trimEnd().replace(/\.$/, '').toLowerCase();
}

function nextStep(lines) {
  const item = items(lines, 'Lane').find(({ open }) => open);
  if (!item) return 'All steps done.\n';
  const lane = lines.find((line) => line.startsWith('Lane. '))?.slice(6).replace(/\r$/, '');
  const step = laneSteps(lane).find(({ title }) => titleKey(title) === titleKey(item.title));
  if (!step) throw new Refusal(`Step not found in lane ${lane}: ${item.title}`);
  const count = items(lines, 'Requests').filter(({ open }) => open).length;
  const text = step.text.endsWith('\n') ? step.text : step.text + '\n';
  return `Next: ${item.title} (${step.file})\n${text}${count ? `Open requests: ${count}\n` : ''}`;
}

function openRun(root, branch, args) {
  let lane;
  let slug;
  const requests = [];
  for (let index = 0; index < args.length; index += 2) {
    const [flag, value] = args.slice(index, index + 2);
    requireArgs(singleLine(value));
    if (flag === '--lane' && lane === undefined) lane = value;
    else if (flag === '--slug' && slug === undefined) slug = value;
    else if (flag === '--request') requests.push(value);
    else requireArgs(false);
  }
  requireArgs(lane && slug && !/[\\/]/.test(slug));
  if (branch === 'HEAD') throw new Refusal('Cannot open a run with a detached HEAD.');
  const defaultName = defaultBranch();
  if (defaultName ? branch === defaultName : ['main', 'master'].includes(branch)) {
    throw new Refusal(`Cannot open a run on the default branch: ${branch}`);
  }
  const existing = findLog(root, branch);
  if (existing) throw new Refusal(`A run is already open: ${relative(root, existing)}`);

  const steps = laneSteps(lane);
  const base = git('rev-parse', 'HEAD');
  const folder = join(root, '.oner');
  let number = 0;
  for (const parent of [folder, join(root, 'specs')]) {
    for (const entry of readDirectory(parent)) {
      const match = /^(\d{3})-/.exec(entry.name);
      if (entry.isDirectory() && match) number = Math.max(number, Number(match[1]));
    }
  }
  if (number === 999) throw new Refusal('No three-digit run numbers are available.');
  const directory = join(folder, `${String(number + 1).padStart(3, '0')}-${slug}`);
  const path = join(directory, 'oneshot.md');
  const lines = [
    `# ${slug}`, '', `Lane. ${lane}`, `Branch. ${branch}`, `Base. ${base}`, 'Issue. pending', 'Status. running', '',
    '## Requests', ...requests.map((text) => `- [ ] ${text}`), '',
    '## Lane', ...steps.map(({ title }) => `- [ ] ${title}`), '',
    '## Gate', '', '## Assumptions', '', '## Checks', '', '## Review', '',
  ];
  const output = nextStep(lines);
  const ignorePath = join(root, '.gitignore');
  const ignore = statSync(ignorePath, { throwIfNoEntry: false }) ? readFileSync(ignorePath, 'utf8') : '';
  if (!ignore.split(/\r?\n/).includes('.oner/')) {
    const newline = ignore.includes('\r\n') ? '\r\n' : '\n';
    const separator = ignore && !ignore.endsWith('\n') ? newline : '';
    writeAtomic(ignorePath, ignore + separator + '.oner/' + newline);
  }
  mkdirSync(folder, { recursive: true });
  mkdirSync(directory);
  writeAtomic(path, lines.join('\n'));
  return `${relative(root, path)}\n${output}`;
}

function updateRun(command, args, lines) {
  switch (command) {
    case 'done': {
      const [title, flag, reason] = args;
      const item = items(lines, 'Lane').find(({ open }) => open);
      if (!item || titleKey(item.title) !== titleKey(title)) {
        throw new Refusal(item ? `Finish the first open step: ${item.title}` : 'All steps are already done.');
      }
      replaceLine(lines, item.index, `- [x] ${item.title}${flag ? ` skip: ${reason}` : ''}`);
      return nextStep(lines);
    }
    case 'request': {
      const [flag, number, outcome] = args;
      if (flag === '--tick') {
        const item = items(lines, 'Requests')[Number(number) - 1];
        if (!item?.open) throw new Refusal(`Request ${number} is not open.`);
        replaceLine(lines, item.index, `- [x] ${item.title} — ${outcome}`);
      } else {
        appendLine(lines, 'Requests', `- [ ] ${flag}`);
      }
      break;
    }
    case 'decide':
      appendLine(lines, 'Assumptions', `decided: ${args[0]}`);
      break;
    case 'status': {
      const [status, reason] = args;
      if (status === 'done') {
        const open = [...items(lines, 'Lane'), ...items(lines, 'Requests')].filter((item) => item.open);
        if (open.length) {
          throw new Refusal(`Cannot mark the run done while lines are open:\n${open.map((item) => lines[item.index]).join('\n')}`);
        }
      }
      const index = lines.findIndex((line) => line.startsWith('Status. '));
      if (index === -1) throw new Refusal('Missing Status. line.');
      replaceLine(lines, index, `Status. ${status}${reason ? `: ${reason}` : ''}`);
      break;
    }
  }
  return '';
}

function main([command, ...args]) {
  requireArgs(['open', 'next', 'done', 'request', 'decide', 'status'].includes(command));
  let override;
  if (command !== 'open') {
    const index = args.indexOf('--log');
    if (index !== -1) {
      requireArgs(singleLine(args[index + 1]));
      override = resolve(args[index + 1]);
      args.splice(index, 2);
    }
    const [first, second, third] = args;
    switch (command) {
      case 'next':
        requireArgs(!args.length);
        break;
      case 'done':
        requireArgs(singleLine(first) && (args.length === 1 ||
          (args.length === 3 && second === '--skip' && singleLine(third))));
        break;
      case 'request':
        requireArgs((args.length === 1 && singleLine(first)) ||
          (args.length === 3 && first === '--tick' && /^[1-9]\d*$/.test(second) && singleLine(third)));
        break;
      case 'decide':
        requireArgs(args.length === 1 && singleLine(first));
        break;
      case 'status':
        requireArgs((args.length === 1 && ['running', 'waiting', 'done'].includes(first)) ||
          (args.length === 2 && first === 'stopped' && singleLine(second)));
        break;
    }
  }

  const root = git('rev-parse', '--show-toplevel');
  const branch = git('rev-parse', '--abbrev-ref', 'HEAD');
  if (command === 'open') return openRun(root, branch, args);

  const path = override ?? findLog(root, branch);
  if (!path) throw new Refusal(`No open oneshot run for branch ${branch}.`);
  if (!statSync(path, { throwIfNoEntry: false })?.isFile()) throw new Refusal(`Run log not found: ${path}`);
  const lines = readFileSync(path, 'utf8').split('\n');
  if (command === 'next') return nextStep(lines);
  const output = updateRun(command, args, lines);
  writeAtomic(path, lines.join('\n'));
  return output;
}

try {
  process.stdout.write(main(process.argv.slice(2)));
} catch (error) {
  console.error(error.message.trimEnd());
  process.exitCode = error instanceof Refusal ? 2 : 1;
}
