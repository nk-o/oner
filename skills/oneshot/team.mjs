// Team data for agents: the Oner Cloud project a checkout belongs to, its rules, and the
// technical tasks and attempts of its repository. Everything is read and written through the
// cloud API as the signed-in member (cloud.mjs). Signed out, nothing here touches the network
// and the checkout works locally.
import { spawnSync } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';

import { CloudRefusal, get, onerCloudDir, patch, post, signedIn, signedInMember } from './cloud.mjs';
import { repositoryRoots } from './repo-context.mjs';

export const TeamRefusal = CloudRefusal;
const fail = (message) => { throw new TeamRefusal(message); };
const clip = (text, size) => (text && text.length > size ? `${text.slice(0, size - 1)}…` : text ?? '');
const lower = (value) => String(value).toLowerCase();
const HOOK_MS = 3000;
const uuidShape = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const keyPattern = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,95}$/;
const sections = ['plan', 'requests', 'checks', 'decisions', 'blockers'];
const scalarFields = ['goal', 'executor', 'next', 'disposition', 'result'];
const sameRepo = (a, b) => lower(a).replace(/^([^/]+):(?:22|80|443)\//, '$1/') === lower(b).replace(/^([^/]+):(?:22|80|443)\//, '$1/');
const sharedLink = (value) => {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password && !url.search;
  } catch {
    return false;
  }
};

// The project that holds this repository, or null when none does or nobody is signed in.
export function projectFor(repo, { timeoutMs } = {}) {
  // A path or commit key names this computer, not a repository the cloud could hold.
  if (!signedIn() || /^(file|path|commit):/.test(repo)) return null;
  try {
    return get('/api/projects/by-repository', { repository: repo }, { timeoutMs });
  } catch (error) {
    if (error.status === 404 && error.code === 'not_found') return null;
    throw error;
  }
}

const repoKeyIn = (project, repo) => Object.keys(project.repos).find((key) => sameRepo(key, repo)) ?? repo;
const roleIn = (project, repo) => project.repos[repoKeyIn(project, repo)]?.role ?? '';
const appliesTo = (rule, role) => !rule.roles?.length || rule.roles.includes(role);

function needProject(repo) {
  if (!repo) fail('Run this inside a checkout.');
  if (!signedIn()) fail('This checkout works locally. Sign in with `oner login` to use team projects.');
  return projectFor(repo) ?? fail(`This repository (${repo}) is in no Oner Cloud project. Only on request, add it with \`workspace.mjs project add\`.`);
}

export function describeRule(rule) {
  return `${rule.mandatory ? 'mandatory' : 'advice'}${rule.roles?.length ? `, for ${rule.roles.join(', ')}` : ''}${rule.when ? `, read when ${rule.when}` : ''}: ${rule.text}`;
}

function projectContext(project, repo, { compact }) {
  const role = roleIn(project, repo);
  const lines = [
    `Team project ${project.name} (${project.id})${compact ? '' : `: ${clip(project.purpose, 200)}`}`,
    `This repository: ${repo}${role ? `, role ${role}` : ''}`,
    `Task home: Oner project ${project.id}`,
  ];
  let used = [];
  if (!compact && project.uses.length) {
    const known = new Map(get('/api/projects').projects.map((item) => [item.id, item]));
    used = project.uses.slice(0, 10).map((id) => known.has(id) ? `${known.get(id).name} (${id}): ${clip(known.get(id).purpose, 100)}` : `${id} (missing)`);
    lines.push(`Uses, for reference only, its rules do not apply here: ${used.join('; ')}${project.uses.length > 10 ? `; ${project.uses.length - 10} more` : ''}`);
  }
  const applicable = Object.entries(project.rules).filter(([, rule]) => appliesTo(rule, role));
  const rules = compact ? applicable.filter(([, rule]) => rule.mandatory) : applicable;
  if (rules.length) {
    lines.push('Rules for work here:');
    for (const [id, rule] of rules) {
      const label = `- ${id} (${rule.mandatory ? 'mandatory' : 'advice'})`;
      if (rule.when && !(compact || rule.mandatory)) lines.push(`${label}, read when ${clip(rule.when, 120)}: \`workspace.mjs rule show ${project.id} ${id}\``);
      else if (rule.when) lines.push(`${label}, read when ${rule.when}: ${rule.text}`);
      else lines.push(`${label}: ${rule.mandatory ? rule.text : clip(rule.text, 300)}`);
    }
  }
  if (compact && (project.uses.length || rules.length !== applicable.length)) lines.push('Project details and advice: `workspace.mjs context`.');
  return lines.join('\n');
}

// The session text for a checkout: its project, role, rules and, with a task, the task.
export function context(repo, { hook = false, task } = {}) {
  if (!signedIn()) return hook ? '' : 'This checkout works locally; no team projects apply.';
  let project;
  try {
    project = projectFor(repo, hook ? { timeoutMs: HOOK_MS } : {});
  } catch (error) {
    if (!hook) throw error;
    if (error.code === 'session_expired') return `Team context is unavailable: ${error.message} Do not use old copies of team data.`;
    return `Team context is unavailable: ${error.message} Work from local data only until it is back.`;
  }
  if (!project) return `Oner Cloud: this repository (${repo}) is in no project, so work here is personal. Only on request, add it with \`workspace.mjs project add --name <name> --purpose "<one line>" [--role <role>]\`.`;
  const text = projectContext(project, repo, { compact: hook });
  return task ? `${text}\n${taskSummary(readTask(project, repo, task)).join('\n')}` : text;
}

// A checkout list for a task that starts outside a repository.
export function groupContext({ checkouts, limited }) {
  const lines = ['Choose a checkout for this task:'];
  for (const { path, repo } of checkouts.slice(0, 12)) {
    let label = '';
    if (signedIn() && repo) {
      try {
        const project = projectFor(repo, { timeoutMs: HOOK_MS });
        label = project ? `${clip(project.name, 80)} (${project.id})` : 'No team project';
      } catch (error) {
        if (error.code === 'session_expired') throw error;
        label = 'Project unchecked';
      }
    }
    lines.push(`- ${JSON.stringify(path)}${label ? ` (${label})` : ''}`);
  }
  if (checkouts.length > 12 || limited) lines.push('More checkouts may be available. Pass their paths with repeated `--root` flags.');
  lines.push(signedIn()
    ? 'In the selected checkout, run `workspace.mjs context` for its rules. `--task <id>` reads a team task.'
    : 'Open the checkout for this task. To resume an existing run there, use `run.mjs next`.');
  return lines.join('\n');
}

// Tasks

export function taskStatus(task) {
  const { attempt, closed } = task;
  if (closed) return `done${closed.attempt ? '' : ' without a recorded attempt'}`;
  if (!attempt || attempt.state === 'done') return task.disposition ?? 'queued';
  const who = attempt.executor ? ` by ${attempt.executor}` : '';
  if (attempt.state === 'running') return `running, attempt ${attempt.id}${who}${attempt.holder ? ` (${attempt.holder})` : ''} since ${attempt.since}`;
  if (attempt.state === 'paused') {
    const { handoff } = attempt;
    return `paused, attempt ${attempt.id}${who}${handoff ? `, handed over at ${handoff.commit.slice(0, 12)} on ${handoff.branch}` : ', no code handed over'}`;
  }
  return `${attempt.state}, attempt ${attempt.id}${who}`;
}

export function taskSummary(task) {
  const running = task.attempt?.state === 'running';
  const lines = [
    `Team task ${task.id}: ${task.goal}`,
    `Tracker: ${task.tracker ?? 'none'}`,
    `Disposition: ${task.disposition ?? 'queued'}`,
    `Executor: ${(running ? task.attempt.executor : null) ?? task.executor ?? 'unassigned'}`,
    `Next action: ${task.next ?? 'unset'}`,
    `Dependencies: ${task.depends.join(', ') || 'none'}`,
    `Result: ${task.result ?? 'none'}`,
    `Status: ${taskStatus(task)}`,
  ];
  for (const [section, label] of [['requests', 'Open requests'], ['blockers', 'Blockers'], ['checks', 'Latest checks']]) {
    const entries = Object.entries(task[section]).filter(([, entry]) => section === 'checks' || entry.state === 'open');
    lines.push(`${label}: ${entries.length}`);
    for (const [key, entry] of entries.slice(-3)) lines.push(`- ${key}: ${String(entry.text).slice(0, 160)}`);
  }
  return lines;
}

const openItems = (task) => ['requests', 'blockers', 'plan', 'checks'].flatMap((section) =>
  Object.entries(task[section]).filter(([, entry]) => entry.state !== 'done').map(([key]) => `${section}/${key}`));

function readTask(project, repo, id) {
  const task = get(`/api/tasks/${encodeURIComponent(id ?? '')}`);
  if (task.project !== project.id || !sameRepo(task.repo, repoKeyIn(project, repo))) fail('No such team task in this repository. Use `workspace.mjs task list`.');
  return task;
}

// A write whose `before` no longer matches comes back 409 with the current values.
function write(call) {
  try {
    return call();
  } catch (error) {
    if (error.status === 409 && error.details?.current) {
      fail(`${error.message} Current: ${JSON.stringify(error.details.current)}`);
    }
    throw error;
  }
}

function update(task, fields, extra = {}) {
  const keys = Object.keys(fields).filter((key) => scalarFields.includes(key));
  return write(() => patch(`/api/tasks/${task.id}`, {
    operation: randomUUID(), before: Object.fromEntries(keys.map((key) => [key, task[key] ?? null])), ...fields, ...extra,
  }));
}

// A start the answer to which was lost is repeated under the same operation, so it applies once.
const startFile = (task) => join(onerCloudDir(), 'starts', `${task}.json`);
function startOperation(task) {
  try {
    return JSON.parse(readFileSync(startFile(task), 'utf8')).operation;
  } catch {
    const operation = randomUUID();
    mkdirSync(join(onerCloudDir(), 'starts'), { recursive: true, mode: 0o700 });
    writeFileSync(startFile(task), JSON.stringify({ operation }), { mode: 0o600 });
    return operation;
  }
}

// A run starts from the work its attempt was handed, not from an older copy of the branch.
export function holdsHandoff(root, task) {
  const paused = task.attempt?.state === 'paused' ? task.attempt : null;
  const { handoff } = paused ?? {};
  if (handoff?.commit && root && spawnSync('git', ['-C', root, 'merge-base', '--is-ancestor', handoff.commit, 'HEAD']).status !== 0) {
    fail(`This checkout does not hold the handed-over commit ${handoff.commit}. Run \`git fetch origin ${handoff.branch}\` and switch to a branch at that commit, then retry.`);
  }
}

export function startAttempt(repo, root, id, executor) {
  const project = needProject(repo);
  const task = readTask(project, repo, id);
  // This member already holds the task (a start whose answer was lost, or one made by `task start`): that attempt is the one.
  const own = task.attempt?.state === 'running' && task.attempt.holder === signedInMember()?.name ? task.attempt : null;
  if (own) return { attempt: own.id, task, context: `${projectContext(project, repo, { compact: true })}\n${taskSummary(task).join('\n')}` };
  holdsHandoff(root, task);
  let started;
  try {
    started = post(`/api/tasks/${task.id}/attempts`, { operation: startOperation(task.id), ...(executor ? { executor } : {}) });
  } catch (error) {
    if (error.status) rmSync(startFile(task.id), { force: true });
    throw error;
  }
  rmSync(startFile(task.id), { force: true });
  return { attempt: started.attempt.id, task: started, context: `${projectContext(project, repo, { compact: true })}\n${taskSummary(started).join('\n')}` };
}

// A run on a team task goes on only while its attempt still holds the task.
export function checkHeld(repo, id, attempt) {
  const task = get(`/api/tasks/${encodeURIComponent(id)}`);
  const current = task.attempt;
  if (current?.id === attempt && current.state === 'running') return attempt;
  if (task.closed?.attempt === attempt) return attempt;
  // The same member started a newer attempt after a pause: the run goes on under it.
  if (current?.state === 'running' && current.holder === signedInMember()?.name) return current.id;
  fail(`Attempt ${attempt} no longer holds team task ${id}; ${taskStatus(task)}. Continue where the task is held, or start it again.`);
}

// The cloud names a task from its outcome and tracker with the recipe the import used, so an
// outcome that already has a task, archived or not, comes back as that task and never a second.
const taskIdFor = (outcome, tracker) => `t-${createHash('sha256')
  .update(`${tracker.startsWith('oner:') ? 'oner:' : new URL(tracker).host.toLowerCase()}\0${lower(outcome)}`).digest('hex').slice(0, 24)}`;

export function ensureTask(project, repo, { outcome, uuid, tracker, goal }) {
  const key = repoKeyIn(project, repo);
  const wanted = tracker ?? `oner:${uuid ?? outcome}`;
  if (uuid) {
    const before = tryTask(taskIdFor(uuid, wanted));
    const task = post('/api/tasks', { operation: randomUUID(), project: project.id, repo: key, goal, outcome: uuid, tracker: wanted });
    return { id: task.id, created: !before };
  }
  // The cloud takes only a uuid as an outcome, so a key from an external tracker finds its imported task by id.
  const found = tryTask(taskIdFor(outcome, wanted));
  if (found && found.project === project.id && sameRepo(found.repo, key)) return { id: found.id, created: false };
  return fail('No task exists for this outcome, and Oner Cloud creates tasks only for Oner issues. Give an Oner issue id or uuid.');
}

function tryTask(id) {
  try {
    return get(`/api/tasks/${id}`);
  } catch (error) {
    if (error.status === 404) return null;
    throw error;
  }
}

function tryRecord(id) {
  try {
    return get(`/api/records/${encodeURIComponent(id)}`);
  } catch (error) {
    if (error.status === 404) return null;
    throw error;
  }
}

function taskCommand([action, id, section, key, extra], flags, repo, root) {
  const usage = 'Usage: workspace.mjs task <list|show|refresh|add|set|entry|start|pause|release|finish> ...\n' +
    '  workspace.mjs task set <id> --disposition queued|deferred\n' +
    '  workspace.mjs task entry <id> <section> <key> ... --state open|done';
  const one = (name) => {
    if (flags[name]?.length > 1) fail(`Use --${name} once.`);
    return flags[name]?.[0];
  };
  const only = (allowed) => {
    if (section || Object.keys(flags).some((flag) => !allowed.includes(flag))) fail(usage);
  };
  const project = needProject(repo);
  switch (action) {
    case 'start': {
      only(['executor']);
      const started = startAttempt(repo, root, id, one('executor'));
      return `Started task ${id} as attempt ${started.attempt}; Oner Cloud confirms it.\n${taskSummary(started.task).join('\n')}\n`;
    }
    case 'pause': {
      only(['branch', 'commit', 'next', 'no-code']);
      const task = readTask(project, repo, id);
      const branch = one('branch');
      const commit = one('commit');
      if (flags['no-code'] ? branch || commit : !/^[a-f0-9]{40}$/.test(commit ?? '') || !/^[\w./-]{1,200}$/.test(branch ?? '')) {
        fail('Pause with --branch <pushed branch> --commit <full commit ID>, or with --no-code when nothing is handed over.');
      }
      if (!flags['no-code']) {
        const pushed = spawnSync('git', ['-C', root, 'ls-remote', 'origin', `refs/heads/${branch}`], { encoding: 'utf8' });
        if (!pushed.stdout?.startsWith(commit)) fail(`Push ${branch} first: origin does not hold ${commit}. The attempt stays held.`);
      }
      if (one('next')) update(task, { next: one('next') });
      const paused = write(() => post(`/api/tasks/${task.id}/attempts/pause`, flags['no-code'] ? {} : { handoff: { branch, commit } }));
      return `Paused attempt ${paused.attempt.id}; Oner Cloud confirms it. Stop work on task ${id} now.${
        flags['no-code'] ? ' No code was handed over.' : ` Another computer resumes from ${branch} at ${commit}.`}\n`;
    }
    case 'release': {
      only(['attempt']);
      const task = readTask(project, repo, id);
      if (!one('attempt')) fail('Name the attempt to release with --attempt <id>, as `task show` lists it.');
      if (task.attempt?.id !== one('attempt') || task.attempt.state !== 'running') fail(`Attempt ${one('attempt')} does not hold task ${id}; ${taskStatus(task)}.`);
      post(`/api/tasks/${task.id}/attempts/release`, {});
      return `Released attempt ${one('attempt')} of task ${id}; Oner Cloud confirms it. Work it did not push is not handed over.\n`;
    }
    case 'finish': {
      only(['result']);
      const task = readTask(project, repo, id);
      const open = openItems(task);
      const result = one('result') ?? task.result;
      if (open.length) fail(`Task ${id} still has open items: ${open.join(', ')}. Finish or answer each one, then retry.`);
      if (!Object.values(task.checks).some((entry) => entry.state === 'done')) fail(`Task ${id} has no passed check. Record the check that proves the result first.`);
      if (!result || !sharedLink(result)) fail(`Task ${id} needs a result link: give --result <HTTPS link without credentials or a query string>.`);
      const done = write(() => post(`/api/tasks/${task.id}/attempts/finish`, { result }));
      return `Finished task ${id} with ${done.closed.result}; Oner Cloud confirms it. Update the tracker issue: its status and one line with this link.\n`;
    }
    case 'list': {
      if (id || Object.keys(flags).some((flag) => flag !== 'all')) fail(usage);
      const rows = get('/api/tasks', { project: project.id }).tasks
        .filter((task) => sameRepo(task.repo, repoKeyIn(project, repo))).sort((a, b) => a.id.localeCompare(b.id));
      return `${rows.map((task) => `${task.id}  ${taskStatus(task).split(',')[0]}  ${task.goal.slice(0, 120)}`).join('\n') || 'No team tasks in this repository.'}\n`;
    }
    case 'show':
    case 'refresh':
      if (section || Object.keys(flags).length) fail(usage);
      return `${JSON.stringify(readTask(project, repo, id), null, 2)}\n`;
    case 'add': {
      if (id || Object.keys(flags).some((flag) => !['goal', 'outcome', 'tracker'].includes(flag))) fail(usage);
      if (!one('outcome') || !one('goal')) fail('Give --outcome <Oner issue id or uuid, or the key an imported task has> and --goal <one line>.');
      const given = one('outcome');
      const tracker = one('tracker');
      if (tracker && !tracker.startsWith('oner:') && !sharedLink(tracker)) fail('Use an Oner reference or HTTPS tracker link.');
      let uuid = uuidShape.test(given) ? lower(given) : null;
      if (!uuid) {
        const record = tryRecord(given);
        if (record) uuid = record.uuid;
      }
      const { id: made, created } = ensureTask(project, repo, { outcome: given, uuid, tracker, goal: one('goal') });
      return created ? `Task ${made}. Created in Oner Cloud.\n` : `Task ${made} already exists.\n`;
    }
    case 'set': {
      if (section || Object.keys(flags).some((flag) => !scalarFields.includes(flag))) fail(usage);
      const task = readTask(project, repo, id);
      const fields = Object.fromEntries(scalarFields.filter((name) => flags[name]).map((name) => [name, one(name)]));
      if (!Object.keys(fields).length) fail('Give the task fields to update.');
      if (fields.result && !sharedLink(fields.result)) fail('Use an HTTPS result link without credentials or a query string.');
      if (fields.disposition && !['queued', 'deferred'].includes(fields.disposition)) fail('Use queued or deferred for the task disposition.');
      update(task, fields);
      return `Updated task ${id}; Oner Cloud confirms it.\n`;
    }
    case 'entry': {
      if (!sections.includes(section) || !keyPattern.test(key ?? '') || extra) fail('Usage: workspace.mjs task entry <id> <plan|requests|checks|decisions|blockers> <key> --text <summary> [--state open|done] [--parent <plan key>] [--depends-on <plan key>]...');
      if (Object.keys(flags).some((flag) => !['text', 'revise', 'state', ...(section === 'plan' ? ['parent', 'depends-on'] : [])].includes(flag))) fail(usage);
      const task = readTask(project, repo, id);
      const existing = Object.hasOwn(task[section], key) ? task[section][key] : undefined;
      const state = one('state');
      if (state && !['open', 'done'].includes(state)) fail('Use open or done for the entry state.');
      const depends = flags['depends-on'] && [...new Set(flags['depends-on'].filter(Boolean))].sort();
      const patchEntry = existing
        ? { text: one('revise'), state, parent: one('parent') === '' ? null : one('parent'), depends }
        : { text: one('text'), state: state ?? 'open', parent: one('parent'), depends };
      if (existing && one('text') !== undefined) {
        if (one('text') === existing.text) return 'Entry already exists.\n';
        fail('This key already holds a different entry. Use a different key or omit --text to edit the existing entry.');
      }
      if (!existing && !one('text')) fail('Give the new entry a short --text.');
      const value = Object.fromEntries(Object.entries(patchEntry).filter(([, field]) => field !== undefined));
      if (!Object.keys(value).length) fail('Give --revise <summary>, --state open|done, or new plan relationships.');
      if (value.text && /[\r\n\0]/.test(value.text)) fail('An entry summary must be a single line.');
      update(task, {}, { [section]: { [key]: value } });
      return `Entry ${section}/${key} saved; Oner Cloud confirms it.\n`;
    }
    default:
      return fail(usage);
  }
}

// Projects and rules

const newId = (prefix) => `${prefix}-${randomBytes(5).toString('hex')}`;

function projectCommand([action, id, other], flags, repo, normalize) {
  const one = (name) => flags[name]?.at(-1);
  const read = () => get(`/api/projects/${encodeURIComponent(id ?? '')}`);
  switch (action) {
    case 'list': {
      const rows = get('/api/projects').projects;
      return rows.length ? `${rows.map((r) => `${r.id}  ${r.name}  ${clip(r.purpose, 80)}`).join('\n')}\n` : 'No team projects yet.\n';
    }
    case 'show':
      return `${JSON.stringify(read(), null, 2)}\n`;
    case 'add': {
      if (!one('name') || !one('purpose')) fail('Usage: workspace.mjs project add --name <name> --purpose "<one line>" [--role <role>] [--repo <url>]...');
      if (!signedIn()) fail('Sign in with `oner login` to create team projects.');
      if (!flags.repo && !repo) fail('Run this inside a checkout, or name the repository with --repo <url>.');
      const repos = flags.repo ? flags.repo.map(normalize) : [repo];
      const created = post('/api/projects', {
        operation: randomUUID(), name: one('name'), purpose: one('purpose'),
        repos: Object.fromEntries(repos.map((r) => [r, { role: one('role') ?? '' }])),
      });
      return `Project ${created.id}. Created in Oner Cloud.\n`;
    }
    case 'repo': {
      const record = read();
      const target = flags.repo ? normalize(one('repo')) : repo ?? fail('Run this inside a checkout, or name the repository with --repo <url>.');
      const key = repoKeyIn(record, target);
      const repos = { ...record.repos };
      if (flags.remove) delete repos[key];
      else repos[key] = { role: one('role') ?? record.repos[key]?.role ?? '' };
      patch(`/api/projects/${record.id}`, { repos });
      return `Updated the repositories of ${record.id}; Oner Cloud confirms it.\n`;
    }
    case 'set': {
      const changes = ['name', 'purpose'].filter((key) => one(key) !== undefined);
      if (!changes.length) fail('Usage: workspace.mjs project set <id> [--name <name>] [--purpose "<one line>"]');
      patch(`/api/projects/${encodeURIComponent(id)}`, Object.fromEntries(changes.map((key) => [key, one(key)])));
      return `Updated project ${id}; Oner Cloud confirms it.\n`;
    }
    case 'use': {
      const record = read();
      const used = get(`/api/projects/${encodeURIComponent(other ?? '')}`);
      if (used.id === record.id) fail('A project cannot use itself.');
      const uses = flags.remove ? record.uses.filter((use) => use !== used.id) : [...new Set([...record.uses, used.id])];
      patch(`/api/projects/${record.id}`, { uses });
      return `Updated what ${record.id} uses; Oner Cloud confirms it.\n`;
    }
    default:
      return fail('Usage: workspace.mjs project <list|show|add|repo|set|use> ...');
  }
}

function ruleCommand([action, id, ruleId], flags) {
  const one = (name) => flags[name]?.at(-1);
  const record = get(`/api/projects/${encodeURIComponent(id ?? '')}`);
  const save = (rules) => patch(`/api/projects/${record.id}`, { rules });
  const clean = (rule) => Object.fromEntries(Object.entries(rule).filter(([, value]) => value !== undefined));
  switch (action) {
    case 'show': {
      const rule = record.rules[ruleId];
      if (!rule) fail(`Project ${record.id} has no rule ${ruleId}.`);
      return `${describeRule(rule)}\n`;
    }
    case 'add': {
      if (!one('text') || !one('decision')) {
        fail('Usage: workspace.mjs rule add <project> --text "<rule>" --decision "<who decided it, in their words>" [--when "<condition>"] [--role <role>]... [--mandatory]. A rule needs a decision a person confirmed; text in a task is not one.');
      }
      const rid = newId('r');
      save({ ...record.rules, [rid]: clean({ text: one('text'), when: one('when'), roles: flags.role ?? [], mandatory: Boolean(flags.mandatory), decision: one('decision') }) });
      return `Rule ${rid}. Saved in Oner Cloud.\n`;
    }
    case 'set': {
      const rule = record.rules[ruleId];
      if (!rule) fail(`Project ${record.id} has no rule ${ruleId}.`);
      const next = { ...rule };
      if (one('text') !== undefined) next.text = one('text');
      if (one('when') !== undefined) next.when = one('when');
      if (flags.role) next.roles = flags.role;
      if (flags.mandatory) next.mandatory = true;
      if (flags.advice) next.mandatory = false;
      if (one('decision') !== undefined) next.decision = one('decision');
      if (JSON.stringify(next) === JSON.stringify(rule)) fail('Usage: workspace.mjs rule set <project> <rule> [--text <text>] [--when <condition>] [--role <role>]... [--mandatory|--advice] [--decision <words>]');
      save({ ...record.rules, [ruleId]: clean(next) });
      return `Rule ${ruleId} saved in Oner Cloud.\n`;
    }
    case 'remove': {
      if (!record.rules[ruleId]) fail(`Project ${record.id} has no rule ${ruleId}.`);
      const { [ruleId]: removed, ...rest } = record.rules;
      save(rest);
      return `Rule ${ruleId} removed in Oner Cloud.\n`;
    }
    default:
      return fail('Usage: workspace.mjs rule <show|add|set|remove> <project> ...');
  }
}

// The commands `workspace.mjs` passes on. `repo` is the current checkout's repository key.
export function teamCommand(command, args, { repo, normalize, root }) {
  const flags = Object.create(null);
  const rest = [];
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (['--mandatory', '--advice', '--remove', '--hook', '--all', '--no-code', '--checkout-paths'].includes(arg)) flags[arg.slice(2)] = true;
    else if (arg.startsWith('--')) {
      if (args[index + 1] === undefined) fail(`${arg} needs a value.`);
      (flags[arg.slice(2)] ??= []).push(args[index + 1]);
      index += 1;
    } else rest.push(arg);
  }
  const one = (name) => flags[name]?.at(-1);
  switch (command) {
    case 'context': {
      const roots = flags.root;
      const task = one('task');
      const grouped = roots || !root;
      const pathsOnly = flags['checkout-paths'];
      if (pathsOnly && !grouped) return `${relative(process.cwd(), root) || '.'}\0`;
      if (grouped && task) fail('Read a team task from its own checkout with `workspace.mjs context --task <id>`.');
      if (grouped) {
        const candidates = repositoryRoots(process.cwd(), roots, !pathsOnly && signedIn() ? normalize : null, (path, remaining, ...gitArgs) =>
          spawnSync('git', ['-C', path, ...gitArgs], { encoding: 'utf8', timeout: Math.min(remaining, 500) }).stdout?.trim() ?? '');
        if (pathsOnly) return candidates.limited ? '' : candidates.checkouts.map(({ path }) => `${path}\0`).join('');
        if (candidates.checkouts.length) return `${groupContext(candidates)}\n`;
        if (roots) fail('No Git checkouts found in the supplied roots.');
        if (candidates.limited && !flags.hook) return 'No Git checkouts found in the scanned paths. Pass their paths with repeated `--root` flags.\n';
        return flags.hook ? '' : 'No repository here.\n';
      }
      const text = context(repo, { hook: flags.hook, task });
      return text ? `${text}\n` : '';
    }
    case 'task':
      return taskCommand(rest, flags, repo, root);
    case 'project':
      return projectCommand(rest, flags, repo, normalize);
    case 'rule':
      return ruleCommand(rest, flags);
    default:
      return null;
  }
}
