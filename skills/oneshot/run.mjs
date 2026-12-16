#!/usr/bin/env node
// Open a oneshot run, track its steps and requests, and record decisions and status.
// Switch lanes, reopen steps, or read unread messages from the run's inbox.

import { execFileSync, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { createTeam } from './team.mjs';
import { workspacePath } from './oner-home.mjs';
import { hasTask, resumeBranch, save, store, taskId, tasks, repoKey, teamRepoKey } from './workspace.mjs';

const lanes = new URL('./lanes/', import.meta.url);
const usage = 'Usage: run.mjs <open|next|done|lane|reopen|inbox|request|decide|status> [arguments] [--log <path>]\n' +
  'Options: open [--inbox <absolute path>] [--team-task <id> [--executor <name>]], inbox [--attach <absolute path>] [--seen <count>] | inbox --check --log <root log>';
const itemPattern = /^- \[([ x])\] (.*)$/;
const skipPattern = /^(.*?)( skip: .*)?$/;

import { checkMigrationConflict, contains, projectState, relocatedPath, stateProject } from './project-state.mjs';
import { commit, runLocked } from './state-lock.mjs';

class Refusal extends Error {}

function requireArgs(valid) {
  if (!valid) throw new Refusal(usage);
}

function singleLine(value) {
  return Boolean(value?.trim()) && !value.startsWith('--') && !/[\r\n\0]/.test(value);
}

function requestText(value) {
  return Boolean(value?.trim()) && !value.startsWith('--') && !value.includes('\0');
}

function requestLines(text) {
  const [first, ...rest] = text.split(/\r\n|\r|\n/);
  return [`- [ ] ${first}`, ...rest.map((line) => `  ${line}`)];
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

function findLog(root, branch, includeDone = false) {
  if (branch === 'HEAD') return;
  const folder = projectState(root);
  let latestDone;
  const active = [];
  for (const name of readDirectory(folder).map((entry) => entry.name).sort()) {
    if (name.startsWith('.')) continue;
    const path = join(folder, name, 'oneshot.md');
    if (!statSync(path, { throwIfNoEntry: false })?.isFile()) continue;
    const lines = readFileSync(path, 'utf8').split('\n');
    if (!lines.includes(`Branch. ${branch}`)) continue;
    if (lines.includes('Status. running') || lines.includes('Status. waiting')) active.push(path);
    if (includeDone && /^\d{3}-/.test(name) && lines.includes('Status. done')) latestDone = path;
  }
  if (active.length > 1) throw new Refusal(`Several open logs for ${branch}. Pass --log with one of these paths:\n${active.join('\n')}`);
  return active[0] ?? latestDone;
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

function appendLines(lines, name, ...text) {
  const { start, end } = section(lines, name);
  let index = end;
  while (index > start + 1 && !lines[index - 1].trim() &&
    !(name === 'Requests' && lines[index - 1].startsWith('  '))) index--;
  const ending = lines[start].endsWith('\r') ? '\r' : '';
  lines.splice(index, 0, ...text.map((line) => line + ending));
}

function replaceLine(lines, index, text) {
  lines[index] = lines[index].endsWith('\r') ? text + '\r' : text;
}

function titleKey(title) {
  return title.trimEnd().replace(/\.$/, '').toLowerCase();
}

function nextStep(lines) {
  const item = items(lines, 'Lane').find(({ open }) => open);
  const count = items(lines, 'Requests').filter(({ open }) => open).length;
  const requests = count ? `Open requests: ${count}\n` : '';
  if (!item) return requests || 'All steps done.\n';
  const lane = lines.find((line) => line.startsWith('Lane. '))?.slice(6).replace(/\r$/, '');
  const step = laneSteps(lane).find(({ title }) => titleKey(title) === titleKey(item.title));
  if (!step) {
    return `Next: ${item.title}\nIts text is not in lanes/${lane}.md: read it in the skill that wrote this lane.\n${requests}`;
  }
  const text = step.text.endsWith('\n') ? step.text : step.text + '\n';
  return `Next: ${item.title} (${step.file})\n${text}${requests}`;
}

function openRun(root, branch, args) {
  let lane;
  let slug;
  let inbox;
  let teamTask;
  let executor;
  const requests = [];
  for (let index = 0; index < args.length; index += 2) {
    const [flag, value] = args.slice(index, index + 2);
    if (flag === '--request') {
      requireArgs(requestText(value));
      requests.push(...requestLines(value));
      continue;
    }
    requireArgs(singleLine(value));
    if (flag === '--lane' && lane === undefined) lane = value;
    else if (flag === '--slug' && slug === undefined) slug = value;
    else if (flag === '--team-task' && teamTask === undefined) teamTask = value;
    else if (flag === '--executor' && executor === undefined) executor = value;
    else if (flag === '--inbox' && inbox === undefined && isAbsolute(value)) inbox = relocatedPath(value);
    else requireArgs(false);
  }
  requireArgs(lane && slug && !/[\\/]/.test(slug) && (teamTask || executor === undefined));
  if (branch === 'HEAD') throw new Refusal('Cannot open a run with a detached HEAD.');
  const defaultName = defaultBranch();
  if (defaultName ? branch === defaultName : ['main', 'master'].includes(branch)) {
    throw new Refusal(`Cannot open a run on the default branch: ${branch}`);
  }
  const existing = findLog(root, branch);
  if (existing) throw new Refusal(`A run is already open: ${existing}`);
  const kept = workspace(() => {
    const repo = repoKey(root);
    return tasks().find((task) => ['running', 'waiting'].includes(task.status) && task.repo === repo && task.branch === branch);
  });
  if (kept) throw new Refusal(`A run for this branch is open in the local workspace: ${kept.id}. Run \`run.mjs next\` to restore it, then \`status stopped "<reason>"\` on it to start over.`);

  const team = teamBoundary(root, teamTask, Boolean(teamTask));
  const steps = laneSteps(lane);
  const base = git('rev-parse', 'HEAD');
  const folder = projectState(root, { create: true });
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
  const { attempt, summary } = teamTask ? claim(root, teamTask, executor, path) : {};
  const lines = [
    `# ${slug}`, '', `Lane. ${lane}`, `Branch. ${branch}`, `Base. ${base}`, 'Issue. pending', 'Status. running',
    ...(teamTask ? [`Team task. ${teamTask}`, `Team attempt. ${attempt}`] : []),
    ...(inbox ? [`Inbox. 0 ${inbox}`] : []), '',
    '## Requests', ...requests, '',
    '## Lane', ...steps.map(({ title }) => `- [ ] ${title}`), '',
    '## Gate', '', '## Assumptions', '', '## Checks', '', '## Review', '',
  ];
  // An archived run of the same branch, base, and folder keeps its history: this one gets its own id.
  if (workspace(() => hasTask(taskId(lines.join('\n'), repoKey(root), basename(directory))))) {
    lines.splice(3, 0, `Task. t${randomUUID().replaceAll('-', '').slice(0, 15)}`);
  }
  const output = nextStep(lines);
  mkdirSync(directory, { mode: 0o700 });
  writeAtomic(path, lines.join('\n'));
  saveCopy(path, root);
  if (teamTask) createTeam(store(), teamRepoKey(root)).bindRun(teamTask, attempt, path);
  return `${summary ?? team}${teamTask ? `Team task ${teamTask} runs as attempt ${attempt}, confirmed in team Git.\n` : ''}${path}\n${output}`;
}

const finishNotice = 'Finish: required work only.\n';
const finishHeader = 'Finish. requested';
const isFinish = (line) => line.trim().toLowerCase() === 'finish';

function recordedFinish(lines) {
  if (lines.some((line) => line.trimEnd() === finishHeader)) return true;
  // Older runs kept only the request. A continuation or a second separator can belong to prose.
  if (!lines.some((line) => /^Inbox\. [1-9]\d* /.test(line)) ||
      !lines.some((line) => /^## Requests\r?$/.test(line))) return false;
  return items(lines, 'Requests').some(({ index, open, title }) => {
    if (lines[index + 1]?.startsWith('  ')) return false;
    const parts = title.split(' — ');
    return parts.length === (open ? 1 : 2) && isFinish(parts[0]);
  });
}

function inboxMessages(path) {
  checkMigrationConflict(path);
  return readFileSync(path, 'utf8').split(/\r?\n/).filter((line) => line.trim());
}

// Delegates can be outside the checkout. Never advance the root's cursor or save its log.
function rootFinish(path) {
  path = realpathSync(path);
  if (!stateProject(path) || basename(path) !== 'oneshot.md') throw new Refusal('Expected a run log in Oner state.');
  checkMigrationConflict(path);
  const lines = readFileSync(path, 'utf8').split(/\r?\n/);
  if (recordedFinish(lines)) return true;
  const inbox = lines.find((line) => line.startsWith('Inbox. '))?.match(/^Inbox\. \d+ (.+)$/);
  if (!inbox) return null;
  return inboxMessages(relocatedPath(inbox[1])).some(isFinish);
}

function finishStatus(lines) {
  if (recordedFinish(lines)) return finishNotice;
  const series = lines.find((line) => line.startsWith('Series. '))?.match(/^Series\. (.+) stage \S+\r?$/);
  if (!series) return '';
  try {
    return rootFinish(relocatedPath(join(series[1], 'oneshot.md'))) ? finishNotice : '';
  } catch (error) {
    return `Cannot check coordinator finish. Skip optional work. ${error.message}\n`;
  }
}

function updateInbox(lines, seen, attach) {
  const index = lines.findIndex((line) => line.startsWith('Inbox. '));
  const match = /^Inbox\. (\d+) (.+)$/.exec(lines[index]?.replace(/\r$/, '') ?? '');
  if (attach !== undefined) {
    attach = relocatedPath(attach);
    const kept = match && relocatedPath(match[2]) === attach ? Number(match[1]) : 0;
    const header = `Inbox. ${kept} ${attach}`;
    if (index !== -1) {
      replaceLine(lines, index, header);
    } else {
      const status = lines.findIndex((line) => line.startsWith('Status. '));
      if (status === -1) throw new Refusal('Missing Status. line.');
      lines.splice(status + 1, 0, header + (lines[status].endsWith('\r') ? '\r' : ''));
    }
    return seen === undefined ? '' : updateInbox(lines, seen);
  }
  if (!match) return '';
  const [, stored, inbox] = match;
  const path = relocatedPath(inbox);
  const count = Number(stored);
  let messages = [];
  try {
    messages = inboxMessages(path);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  // A restart's brief carries the lines its worker never read, so --seen records them too.
  const read = seen === undefined ? Math.max(count, messages.length) : Math.max(count, Number(seen));
  const unread = messages.slice(count, read);
  const firstFinish = messages.findIndex(isFinish);
  const finished = recordedFinish(lines);
  if (!finished && firstFinish >= 0 && firstFinish < read) {
    lines.splice(index + 1, 0, finishHeader + (lines[index].endsWith('\r') ? '\r' : ''));
  }
  const asks = unread.filter((line, offset) => isFinish(line)
    ? !finished && count + offset === firstFinish
    : !/^(hold|cancel)$/i.test(line.trim()));
  if (asks.length && lines.some((line) => line.replace(/\r$/, '') === '## Requests')) {
    const recorded = new Set(items(lines, 'Requests').map(({ title }) => title));
    const fresh = asks.filter((line) => !recorded.has(line));
    if (fresh.length) appendLines(lines, 'Requests', ...fresh.map((line) => `- [ ] ${line}`));
  }
  replaceLine(lines, index, `Inbox. ${read} ${path}`);
  return seen === undefined ? unread.map((line) => `Inbox: ${line}\n`).join('') : '';
}

function updateRun(command, args, lines) {
  switch (command) {
    case 'next':
      return updateInbox(lines) + nextStep(lines);
    case 'done': {
      const [title, flag, reason] = args;
      const item = items(lines, 'Lane').find(({ open }) => open);
      if (!item || titleKey(item.title) !== titleKey(title)) {
        throw new Refusal(item ? `Finish the first open step: ${item.title}` : 'All steps are already done.');
      }
      replaceLine(lines, item.index, `- [x] ${item.title}${flag ? ` skip: ${reason}` : ''}`);
      return updateInbox(lines) + nextStep(lines);
    }
    case 'lane': {
      const [lane] = args;
      const steps = laneSteps(lane);
      const header = lines.findIndex((line) => line.startsWith('Lane. '));
      if (header === -1) throw new Refusal('Missing Lane. line.');
      const { start } = section(lines, 'Lane');
      const previous = items(lines, 'Lane');
      const completed = new Map();
      for (const item of previous) {
        if (item.open) continue;
        const [, title, skip = ''] = skipPattern.exec(item.title);
        completed.set(titleKey(title), skip);
      }
      const ending = lines[start].endsWith('\r') ? '\r' : '';
      const checklist = steps.map(({ title }) => {
        const skip = completed.get(titleKey(title));
        return (skip === undefined ? `- [ ] ${title}` : `- [x] ${title}${skip}`) + ending;
      });
      const first = previous[0]?.index ?? start + 1;
      for (const { index } of previous.reverse()) lines.splice(index, 1);
      lines.splice(first, 0, ...checklist);
      replaceLine(lines, header, `Lane. ${lane}`);
      return nextStep(lines);
    }
    case 'reopen': {
      const [title] = args;
      const steps = items(lines, 'Lane').map((item) => ({
        index: item.index,
        title: skipPattern.exec(item.title)[1],
      }));
      const first = steps.findIndex((step) => titleKey(step.title) === titleKey(title));
      if (first === -1) throw new Refusal(`Step not found: ${title}`);
      for (const step of steps.slice(first)) replaceLine(lines, step.index, `- [ ] ${step.title}`);
      return nextStep(lines);
    }
    case 'inbox':
      if (args[0] === '--attach') return updateInbox(lines, args[3], args[1]);
      return updateInbox(lines, args[1]);
    case 'request': {
      const [flag, number, outcome] = args;
      if (flag === '--tick') {
        const item = items(lines, 'Requests')[Number(number) - 1];
        if (!item?.open) throw new Refusal(`Request ${number} is not open.`);
        replaceLine(lines, item.index, `- [x] ${item.title} — ${outcome}`);
      } else {
        appendLines(lines, 'Requests', ...requestLines(flag));
      }
      break;
    }
    case 'decide':
      appendLines(lines, 'Assumptions', `decided: ${args[0]}`);
      break;
    case 'status': {
      const [status, reason] = args;
      if (status === 'done') {
        if (updateInbox(lines)) throw new Refusal('Read the new inbox lines before closing the run. Run `run.mjs inbox`.');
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
  requireArgs(['open', 'next', 'done', 'lane', 'reopen', 'inbox', 'request', 'decide', 'status'].includes(command));
  let override;
  if (command !== 'open') {
    // Path resolution normally migrates a legacy workspace and updates Git excludes.
    if (command === 'inbox' && args.includes('--check')) process.env.ONER_WORKSPACE = workspacePath({ readOnly: true });
    const index = args.indexOf('--log');
    if (index !== -1) {
      requireArgs(singleLine(args[index + 1]));
      override = relocatedPath(resolve(args[index + 1]));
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
        requireArgs((args.length === 1 && requestText(first)) ||
          (args.length === 3 && first === '--tick' && /^[1-9]\d*$/.test(second) && singleLine(third)));
        break;
      case 'lane':
      case 'reopen':
      case 'decide':
        requireArgs(args.length === 1 && singleLine(first));
        break;
      case 'inbox': {
        if (first === '--check') {
          requireArgs(args.length === 1 && override);
          const finish = rootFinish(override);
          if (finish === null) throw new Refusal('No inbox attached to the root log.');
          return finish ? finishNotice : 'No finish request.\n';
        }
        const seen = first === '--attach' ? args.slice(2) : args;
        if (first === '--attach') requireArgs(singleLine(second) && isAbsolute(second));
        requireArgs(!seen.length || (seen.length === 2 && seen[0] === '--seen' && /^\d+$/.test(seen[1]) &&
          Number.isSafeInteger(Number(seen[1]))));
        break;
      }
      case 'status':
        requireArgs((args.length === 1 && ['running', 'waiting', 'done', 'series'].includes(first)) ||
          (args.length === 2 && first === 'stopped' && singleLine(second)));
        break;
    }
  }

  const root = git('rev-parse', '--show-toplevel');
  const branch = git('rev-parse', '--abbrev-ref', 'HEAD');
  if (command === 'open') {
    if (process.env.ONER_OPEN_LOCKED === '1') return openRun(root, branch, args);
    const result = runLocked([fileURLToPath(import.meta.url), ...process.argv.slice(2)],
      [join(projectState(root), '.runs.lock')], undefined, { ...process.env, ONER_OPEN_LOCKED: '1' });
    if (result.stderr) process.stderr.write(result.stderr);
    if (result.status !== 0) {
      process.exitCode = result.status ?? 1;
      if (result.error) throw result.error;
    }
    return result.stdout ?? '';
  }

  const path = override ?? findLog(root, branch, true) ?? workspace(() => resumeBranch(root, branch)?.path);
  if (!path) throw new Refusal(`No open oneshot run for branch ${branch}.`);
  if (!contains(projectState(root), path)) {
    throw new Refusal(`Run log is outside this project's Oner state: ${path}. Import it with migrate.mjs first.`);
  }
  if (!statSync(path, { throwIfNoEntry: false })?.isFile()) throw new Refusal(`Run log not found: ${path}`);
  checkMigrationConflict(path);
  const before = readFileSync(path, 'utf8');
  const lines = before.split('\n');
  const teamTask = lines.find((line) => line.startsWith('Team task. '))?.slice('Team task. '.length);
  const attemptAt = lines.findIndex((line) => line.startsWith('Team attempt. '));
  const attempt = attemptAt === -1 ? undefined : lines[attemptAt].slice('Team attempt. '.length);
  const step = ['next', 'done'].includes(command);
  const completion = command === 'status' && args[0] === 'done';
  const held = {};
  let team = step || (teamTask && completion) ? teamBoundary(root, teamTask, Boolean(teamTask && completion), attempt, held) : '';
  if (teamTask && step && !attempt) {
    // A run linked before attempts existed starts its attempt at its next step.
    const { attempt: claimed, summary } = claim(root, teamTask, undefined, path);
    team = summary;
    lines.splice(lines.findIndex((line) => line.startsWith('Team task. ')) + 1, 0, `Team attempt. ${claimed}`);
    createTeam(store(), teamRepoKey(root)).bindRun(teamTask, claimed, path);
  } else if (held.attempt && held.attempt !== attempt) {
    const workspaceTeam = createTeam(store(), teamRepoKey(root));
    const local = workspaceTeam.launched(teamTask);
    const bound = local?.run && relocatedPath(local.run);
    if (bound && bound !== path && active(bound, local.at)) {
      throw new Refusal(`Attempt ${held.attempt} of team task ${teamTask} belongs to the run in ${bound}. Continue there; this run's attempt ${attempt} no longer holds the task.`);
    }
    holdsHandoff(root, workspaceTeam, teamTask);
    lines[attemptAt] = `Team attempt. ${held.attempt}`;
    workspaceTeam.bindRun(teamTask, held.attempt, path);
  }
  const output = updateRun(command, args, lines);
  const after = lines.join('\n');
  if (after !== before && !commit([{ file: path, raw: before, next: after }], [path + '.lock'])) {
    throw new Refusal('Another session updated the run. Read its current state and retry.');
  }
  saveCopy(path, root);
  return team + (step || command === 'inbox' ? finishStatus(lines) : '') + output;
}

// A run starts and moves between steps on the team's latest projects and rules. A changed
// mandatory rule or a field with two versions holds the run until someone settles it.
function teamBoundary(root, task, confirm = false, attempt = undefined, held = {}) {
  let result;
  try {
    const repo = teamRepoKey(root);
    result = createTeam(store(), repo).boundary(repo, { gate: true, task, confirm, attempt });
  } catch (error) {
    if (task) throw new Refusal(error.message);
    process.stderr.write(`The team workspace was not checked: ${error.message.trim()}\n`);
    return '';
  }
  if (result.blocked) throw new Refusal(result.text);
  held.attempt = result.attempt;
  return result.text ? `${result.text}\n` : '';
}

// Work on a team task starts only under an attempt team Git confirmed, and one task has one
// run on this computer.
// A bound run counts as active while its log says so. A missing log is a run another process
// is still opening only right after its claim; openRun writes the log within that minute.
const OPENING = 60_000;
const active = (log, since) => {
  if (!statSync(log, { throwIfNoEntry: false })?.isFile()) return Date.now() - Date.parse(since ?? 0) < OPENING;
  return /^Status\. (running|waiting)$/m.test(readFileSync(log, 'utf8'));
};

// A run starts from the work its attempt was handed, not from an older copy of the branch.
function holdsHandoff(root, team, task) {
  const handoff = team.handedTo(task);
  if (handoff && spawnSync('git', ['-C', root, 'merge-base', '--is-ancestor', handoff.commit, 'HEAD']).status !== 0) {
    throw new Refusal(`This checkout does not hold the handed-over commit ${handoff.commit}. Run \`git fetch origin ${handoff.branch}\` and switch to a branch at that commit, then retry.`);
  }
}

function claim(root, task, executor, path) {
  const repo = teamRepoKey(root);
  const team = createTeam(store(), repo);
  let started;
  try {
    started = team.start(repo, task, { executor, root, here: true, run: path });
  } catch (error) {
    throw new Refusal(error.message);
  }
  const other = started.already && started.run && relocatedPath(started.run);
  if (other && other !== path && active(other, started.at)) {
    throw new Refusal(statSync(other, { throwIfNoEntry: false })
      ? `Team task ${task} already runs on this computer in ${other}. Continue that run, or pause the task before opening another.`
      : `Another open of team task ${task} on this computer may still be writing ${other}. Retry in a minute.`);
  }
  // Only the attempt's first run starts from the handoff; later runs may have rewritten it.
  if (!started.run) holdsHandoff(root, team, task);
  const context = team.taskBoundary(team.view(), repo, task);
  if (context.blocked) throw new Refusal(context.text);
  return { attempt: started.attempt, summary: `${context.text}\n` };
}

function saveCopy(path, root) {
  const saved = workspace(() => save(path, { root }));
  if (saved?.outcome === 'conflict') {
    process.stderr.write(`This run changed in another checkout too. The local workspace keeps that version and set this copy aside (\`workspace.mjs show ${saved.id}\`). ` +
      `To continue from that version, move this run folder aside within the private workspace and run \`run.mjs next\`; to make this copy the current one, run \`workspace.mjs save --force --log ${path}\`.\n`);
  }
}

// The workspace keeps a copy for another checkout or client; a failure there never stops the run.
function workspace(action) {
  try {
    return action();
  } catch (error) {
    process.stderr.write(`The local workspace at ${store()} was not updated: ${error.message.trim()}\n`);
    return undefined;
  }
}

try {
  process.stdout.write(main(process.argv.slice(2)));
} catch (error) {
  console.error(error.message.trimEnd());
  process.exitCode = error instanceof Refusal ? 2 : 1;
}
