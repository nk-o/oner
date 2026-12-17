import { createHash } from 'node:crypto';

export const taskId = /^t-[a-f0-9]{24}$/;
const keyPattern = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,95}$/;
const sections = ['plan', 'requests', 'checks', 'decisions', 'blockers'];
const fields = ['goal', 'executor', 'next', 'disposition', 'result'];
const states = ['open', 'done'];
const dispositions = ['queued', 'deferred'];
const ordered = (values) => [...new Set(values)].sort();
const digest = (value) => createHash('sha256').update(value).digest('hex');
export const entryHash = (value) => digest(JSON.stringify(value));
const attemptId = /^a-[a-f0-9]{24}$/;
const attemptStates = ['running', 'paused', 'released', 'done'];
const MAX_HISTORY = 20;
export const lifecycleOps = new Set(['claim', 'pause', 'release', 'finish', 'archive', 'reopen']);

function canonicalAttempt(attempt) {
  return {
    id: attempt.id, state: attempt.state, since: attempt.since,
    ...(attempt.until ? { until: attempt.until } : {}),
    ...(attempt.executor ? { executor: attempt.executor } : {}),
    ...(attempt.client ? { client: attempt.client } : {}),
    ...(attempt.from ? { from: attempt.from } : {}),
    ...(attempt.handoff ? { handoff: { branch: attempt.handoff.branch, commit: attempt.handoff.commit } } : {}),
  };
}

// Who works on a task now, who did before, and whether it is finished or archived. Stored in
// its own file beside the task, so a client that predates attempts never rewrites it.
export function canonicalLifecycle(lifecycle) {
  return {
    ...(lifecycle.attempt ? { attempt: canonicalAttempt(lifecycle.attempt) } : {}),
    history: (lifecycle.history ?? []).slice(-MAX_HISTORY).map(canonicalAttempt),
    ...(lifecycle.closed ? { closed: { at: lifecycle.closed.at, result: lifecycle.closed.result, attempt: lifecycle.closed.attempt ?? null } } : {}),
    ...(lifecycle.archived ? { archived: lifecycle.archived } : {}),
  };
}

export function canonicalTask(task) {
  return {
    id: task.id, project: task.project, repo: task.repo, outcome: task.outcome, tracker: task.tracker,
    goal: task.goal, executor: task.executor, next: task.next, disposition: task.disposition,
    result: task.result, depends: ordered(task.depends ?? []),
    ...Object.fromEntries(sections.map((section) => [section, Object.fromEntries(
      Object.entries(task[section] ?? {}).sort(([a], [b]) => a.localeCompare(b)),
    )])),
    ...(task.conflicts?.length ? { conflicts: task.conflicts } : {}),
    ...(task.lifecycle ? { lifecycle: canonicalLifecycle(task.lifecycle) } : {}),
  };
}

function sharedLink(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password && !url.search;
  } catch {
    return false;
  }
}

function containsCycle(graph, start, links) {
  const seen = new Set();
  const waiting = [...links(graph[start])];
  while (waiting.length) {
    const key = waiting.pop();
    if (key === start) return true;
    if (seen.has(key) || !Object.hasOwn(graph, key)) continue;
    seen.add(key);
    waiting.push(...links(graph[key]));
  }
  return false;
}

export function validateTask(task, state, checkText, refuse) {
  if (!keyPattern.test(task.outcome)) refuse('Use a stable tracker outcome ID.');
  if (task.tracker !== `oner:${task.outcome}` && !sharedLink(task.tracker)) refuse('Use an Oner reference or HTTPS tracker link.');
  if (typeof task.goal !== 'string' || !task.goal.trim()) refuse('Give the task a goal.');
  if (task.disposition && !dispositions.includes(task.disposition)) refuse('Use queued or deferred for the task disposition.');
  if (task.result && !sharedLink(task.result)) refuse('Use an HTTPS result link without credentials or a query string.');
  const summary = (label, text) => {
    if (typeof text === 'string' && /[\r\n\0]/.test(text)) refuse(`${label} must be a single line.`);
    checkText(label, text);
  };
  for (const field of ['outcome', 'tracker', ...fields]) summary(`Task ${field}`, task[field]);
  const allTasks = Object.fromEntries(state);
  for (const id of task.depends) {
    if (!taskId.test(id) || !state.has(id)) refuse(`Missing task dependency ${id}.`);
  }
  if (containsCycle(allTasks, task.id, (item) => item?.depends ?? [])) refuse('Task dependencies must be acyclic.');
  const lifecycle = task.lifecycle;
  for (const attempt of [lifecycle?.attempt, ...(lifecycle?.history ?? [])].filter(Boolean)) {
    if (!attemptId.test(attempt.id) || !attemptStates.includes(attempt.state)) refuse('Invalid task attempt.');
    summary('Attempt executor', attempt.executor);
    summary('Attempt client', attempt.client);
    if (attempt.handoff && (!/^[a-f0-9]{40}$/.test(attempt.handoff.commit) || !/^[\w./-]{1,200}$/.test(attempt.handoff.branch))) {
      refuse('A handoff names a pushed branch and a full commit ID.');
    }
  }
  if (lifecycle?.closed && !sharedLink(lifecycle.closed.result)) refuse('Use an HTTPS result link without credentials or a query string.');
  for (const section of sections) {
    const entries = task[section];
    for (const [key, entry] of Object.entries(entries)) {
      summary(`Task ${section} key`, key);
      if (!keyPattern.test(key)) refuse(`Invalid ${section} key.`);
      if (typeof entry?.text !== 'string' || !entry.text.trim()) refuse(`Give the ${section} entry a summary.`);
      if (!states.includes(entry?.state)) refuse(`Use open or done for the ${section} entry state.`);
      if (!entry || typeof entry !== 'object') continue;
      summary(`Task ${section} entry`, entry.text);
      if (section !== 'plan') continue;
      for (const other of [entry.parent, ...(entry.depends ?? [])].filter(Boolean)) {
        if (!Object.hasOwn(entries, other)) refuse(`Missing plan entry ${other}.`);
      }
      if (containsCycle(entries, key, (item) => [item.parent, ...(item.depends ?? [])].filter(Boolean))) {
        refuse('Plan parents and dependencies must be acyclic.');
      }
    }
  }
}

export function taskStatus(task) {
  const { attempt, closed, archived } = task.lifecycle ?? {};
  if (closed) return `${archived ? 'archived' : 'done'}${closed.attempt ? '' : ' without a recorded attempt'}`;
  if (!attempt || attempt.state === 'done') return task.disposition ?? 'queued';
  const who = attempt.executor ? ` by ${attempt.executor}` : '';
  if (attempt.state === 'running') return `running, attempt ${attempt.id}${who} since ${attempt.since}`;
  if (attempt.state === 'paused') {
    return `paused, attempt ${attempt.id}${who}${attempt.handoff ? `, handed over at ${attempt.handoff.commit.slice(0, 12)} on ${attempt.handoff.branch}` : ', no code handed over'}`;
  }
  return `released, attempt ${attempt.id}${who} stopped without a handoff`;
}

const openItems = (task) => ['requests', 'blockers', 'plan', 'checks'].flatMap((section) =>
  Object.entries(task[section]).filter(([, entry]) => entry.state !== 'done').map(([key]) => `${section}/${key}`));

// Apply an attempt or completion operation to one task. Returns the outcome and, when it
// changes something, the new lifecycle and task fields. Refusals change nothing.
export function applyLifecycle(task, op, at) {
  const lifecycle = structuredClone(task.lifecycle ?? { history: [] });
  const current = lifecycle.attempt;
  const describe = current ? `attempt ${current.id} is ${current.state}` : 'no attempt holds it';
  const lost = (id) => ({ outcome: `refused: Attempt ${id} no longer holds task ${task.id}; ${describe}.` });
  const retire = () => {
    if (current) lifecycle.history = [...lifecycle.history, { ...current, until: current.until ?? at }];
  };
  const changed = (fields = {}) => ({ outcome: 'applied', lifecycle, fields });
  switch (op.op) {
    case 'claim': {
      if (current?.id === op.attempt.id) return current.state === 'running' ? { outcome: 'unchanged' } : lost(op.attempt.id);
      if (lifecycle.closed) return { outcome: `refused: Task ${task.id} is finished. Reopen it with \`workspace.mjs task reopen ${task.id}\` before starting it again.` };
      if (current?.state === 'running') {
        return { outcome: `refused: Attempt ${current.id}${current.executor ? ` by ${current.executor}` : ''} has held task ${task.id} since ${current.since}. Only one attempt works on a task.` };
      }
      if ((current?.id ?? null) !== (op.from ?? null)) {
        return { outcome: `refused: Task ${task.id} changed after it was read; ${describe}. Read it again before starting.` };
      }
      if (current?.state === 'paused' && current.handoff && op.verified !== current.handoff.commit) {
        return { outcome: `refused: Attempt ${current.id} handed over ${current.handoff.commit} on ${current.handoff.branch}, which this computer has not reached yet.` };
      }
      retire();
      lifecycle.attempt = { ...op.attempt, state: 'running', since: at, ...(current ? { from: current.id } : {}) };
      return changed();
    }
    case 'pause': {
      if (current?.id !== op.attempt) return lost(op.attempt);
      // A retry after a lost answer finds its pause already there, whatever it now asks for.
      if (current.state === 'paused') return { outcome: 'unchanged' };
      if (current.state !== 'running') return lost(op.attempt);
      lifecycle.attempt = { ...current, state: 'paused', until: at, ...(op.handoff ? { handoff: op.handoff } : {}) };
      return changed(op.next ? { next: op.next } : {});
    }
    case 'release': {
      if (current?.id !== op.attempt) return lost(op.attempt);
      if (current.state === 'released') return { outcome: 'unchanged' };
      if (current.state !== 'running') return lost(op.attempt);
      lifecycle.attempt = { ...current, state: 'released', until: at };
      return changed();
    }
    case 'finish': {
      if (lifecycle.closed) {
        return lifecycle.closed.attempt === (op.attempt ?? null) ? { outcome: 'unchanged' } : { outcome: `refused: Task ${task.id} is already finished.` };
      }
      if (op.attempt && (current?.id !== op.attempt || current.state !== 'running')) return lost(op.attempt);
      if (!op.attempt && (current || lifecycle.history.length)) {
        return { outcome: `refused: Task ${task.id} has attempts; finish it from the attempt that holds it.` };
      }
      const open = openItems(task);
      if (open.length) return { outcome: `refused: Task ${task.id} still has open items: ${open.join(', ')}. Finish or answer each one, then retry.` };
      if (!Object.values(task.checks).some((entry) => entry.state === 'done')) {
        return { outcome: `refused: Task ${task.id} has no passed check. Record the check that proves the result first.` };
      }
      const result = op.result ?? task.result;
      if (!result) return { outcome: `refused: Task ${task.id} has no result link. Give --result <HTTPS link>.` };
      if (current) lifecycle.attempt = { ...current, state: 'done', until: at };
      lifecycle.closed = { at, result, attempt: op.attempt ?? null };
      return changed({ result });
    }
    case 'archive':
      if (!lifecycle.closed) return { outcome: `refused: Task ${task.id} is not finished; only a finished task is archived.` };
      if (lifecycle.archived) return { outcome: 'unchanged' };
      lifecycle.archived = at;
      return changed();
    case 'reopen':
      if (!lifecycle.closed) return { outcome: 'unchanged' };
      retire();
      delete lifecycle.attempt;
      delete lifecycle.closed;
      delete lifecycle.archived;
      return changed();
    default:
      return { outcome: 'refused: Unknown task operation.' };
  }
}

export function taskSummary(task) {
  const active = task.lifecycle?.attempt;
  const executor = active?.state === 'running' ? active.executor ?? task.executor : task.executor;
  const lines = [
    `Team task ${task.id}: ${task.goal}`,
    `Tracker: ${task.tracker}`,
    `Disposition: ${task.disposition ?? 'queued'}`,
    `Executor: ${executor ?? 'unassigned'}`,
    `Next action: ${task.next ?? 'unset'}`,
    `Dependencies: ${task.depends.join(', ') || 'none'}`,
    `Result: ${task.result ?? 'none'}`,
    `Status: ${taskStatus(task)}`,
  ];
  for (const [section, label] of [['requests', 'Open requests'], ['blockers', 'Blockers'], ['checks', 'Latest checks']]) {
    const entries = Object.entries(task[section]).filter(([, entry]) => section === 'checks' || entry.state === 'open');
    lines.push(`${label}: ${entries.length}`);
    for (const [key, entry] of entries.slice(-3)) lines.push(`- ${key}: ${entry.text.slice(0, 160)}`);
  }
  return lines;
}

// Work the executor does under its attempt: a stale attempt's edits of these are refused.
const executorSections = ['plan', 'checks', 'blockers'];
const executorFields = ['next', 'result'];

export function addTask(team, state, repo, project, { outcome, tracker, goal }) {
  const home = tracker.startsWith('oner:') ? 'oner:' : new URL(tracker).host.toLowerCase();
  const id = `t-${digest(`${home}\0${outcome.toLowerCase()}`).slice(0, 24)}`;
  const existing = state.get(id);
  if (existing) {
    if (existing.project !== project.id || existing.repo.toLowerCase() !== repo.toLowerCase()) {
      throw team.refusal('This tracker outcome is already registered in another repository.');
    }
    return { id };
  }
  const created = canonicalTask({ id, project: project.id, repo: team.repoKeyIn(project, repo),
    outcome, tracker, goal, disposition: 'queued' });
  return { id, message: team.queue({ op: 'create-task', project: created }) };
}

export function taskCommand(team, [action, id, section, key, extra], flags, repo, root) {
  const fail = (message) => { throw team.refusal(message); };
  const usage = 'Usage: workspace.mjs task <list|show|refresh|add|set|entry|start|pause|release|finish|archive|reopen> ...\n' +
    `  workspace.mjs task set <id> --disposition ${dispositions.join('|')}\n` +
    `  workspace.mjs task entry <id> <section> <key> ... --state ${states.join('|')}`;
  const one = (name) => {
    const values = flags[name];
    if (values?.length > 1) fail(`Use --${name} once.`);
    return values?.[0];
  };
  if (!team.teamMode() || !repo) fail('Run in a registered product checkout with a connected team workspace.');
  const only = (allowed) => {
    if (section || Object.keys(flags).some((flag) => !allowed.includes(flag))) fail(usage);
  };
  const local = team.launched(id ?? '');
  // An attempt this computer held and lost still tags its edits, so team Git refuses them.
  const held = ['running', 'lost'].includes(local?.state) ? local.attempt : undefined;
  switch (action) {
    case 'start': {
      only(['executor', 'client']);
      const started = team.start(repo, id, { executor: one('executor'), client: one('client'), root });
      return started.already
        ? `Attempt ${started.attempt} already holds task ${id} on this computer. Continue it; do not start a second run.\n`
        : `Started task ${id} as attempt ${started.attempt}; team Git confirms it.\n${taskSummary(started.task).join('\n')}\n`;
    }
    case 'pause': {
      only(['branch', 'commit', 'next', 'no-code']);
      const { attempt, handoff, asked, earlier: repeated, next } = team.pause(repo, id, { root, branch: one('branch'), commit: one('commit'), noCode: Boolean(flags['no-code']), next: one('next') });
      const earlier = repeated || JSON.stringify(asked ?? null) !== JSON.stringify(handoff ?? null)
        ? ` Team Git already held this pause from an earlier try, so it hands over what that try named and keeps the next action "${next ?? 'unset'}"; to hand over newer work, start the task again and pause it.` : '';
      return `Paused attempt ${attempt}; team Git confirms it. Stop work on task ${id} now.${
        handoff ? ` Another computer resumes from ${handoff.branch} at ${handoff.commit}.` : ' No code was handed over.'}${earlier}\n`;
    }
    case 'release': {
      only(['attempt']);
      if (!one('attempt')) fail('Name the attempt to release with --attempt <id>, as `task show` lists it.');
      team.release(repo, id, one('attempt'));
      return `Released attempt ${one('attempt')} of task ${id}; team Git confirms it. Its later edits are refused. Work it did not push is not handed over.\n`;
    }
    case 'finish': {
      only(['result', 'no-attempt']);
      const finished = team.finish(repo, id, { result: one('result'), noAttempt: Boolean(flags['no-attempt']) });
      return `Finished task ${id} with ${finished.lifecycle.closed.result}; team Git confirms it. Update the tracker issue: its status and one line with this link.\n`;
    }
    case 'archive':
    case 'reopen':
      only([]);
      team.archive(repo, id, action === 'reopen');
      return action === 'reopen'
        ? `Reopened task ${id}; team Git confirms it. Finished entries stay finished; a new start is needed to work on it.\n`
        : `Archived task ${id}; team Git confirms it. \`task list --all\` shows it and \`task reopen ${id}\` brings it back.\n`;
    default:
  }
  const result = team.sync({ push: false });
  if (result.busy) fail('Another team sync is running on this computer. Retry this command when it finishes.');
  const state = team.view();
  const project = team.taskProject(state, repo);
  const scope = (task) => taskId.test(task.id) && task.project === project.id && task.repo.toLowerCase() === repo.toLowerCase();
  const find = (task) => {
    if (!task || !scope(task)) fail('No such team task in this repository. Use `workspace.mjs task list`.');
    return task;
  };
  const submitted = (task, path, value) => ({
    op: 'set', project: task.id, path, base: path.reduce((object, field) => object?.[field], task) ?? null, value,
    resolves: (task.conflicts ?? []).filter((c) => path.every((field, index) => field === c.keys[index]))
      .map((c) => JSON.stringify(c.versions)),
  });
  const stale = result.online && !result.error ? '' : 'Team workspace could not refresh Git. Showing the last local copy.\n';
  const task = state.get(id);
  switch (action) {
    case 'list': {
      if (id || Object.keys(flags).some((flag) => flag !== 'all')) fail(usage);
      const rows = [...state.values()].filter((item) => scope(item) && (flags.all || !item.lifecycle?.archived)).sort((a, b) => a.id.localeCompare(b.id));
      return stale + (rows.map((item) => `${item.id}  ${taskStatus(item).split(',')[0]}  ${item.goal.slice(0, 120)}`).join('\n') || 'No team tasks in this repository.') + '\n';
    }
    case 'show':
    case 'refresh': {
      if (section || Object.keys(flags).length) fail(usage);
      const item = find(task);
      if (action === 'refresh') {
        if (stale) fail('Could not confirm the latest task in team Git. Retry the refresh before continuing.');
        const notes = team.taskSyncNotes(id);
        if (notes.length) fail(notes.join('\n'));
        const boundary = team.taskBoundary(state, repo, id, { peek: true });
        if (boundary.blocked) fail(boundary.text);
      }
      return stale + JSON.stringify(item, null, 2) + '\n';
    }
    case 'add': {
      if (id || Object.keys(flags).some((flag) => !['goal', 'outcome', 'tracker'].includes(flag))) fail(usage);
      const outcome = one('outcome');
      const tracker = one('tracker');
      if (!outcome || !tracker || !keyPattern.test(outcome) || !sharedLink(tracker)) fail('Give --outcome <stable tracker ID>, --tracker <HTTPS link> and --goal <one line>.');
      const { id: identity, message } = addTask(team, state, repo, project, { outcome, tracker, goal: one('goal') });
      return message ? `Task ${identity}. ${message}\n` : `Task ${identity} already exists.\n`;
    }
    case 'set': {
      if (section || Object.keys(flags).some((flag) => ![...fields, 'depends-on'].includes(flag))) fail(usage);
      find(task);
      const edits = fields.filter((name) => flags[name]).map((name) => ({ ...submitted(task, [name], one(name) || null),
        ...(held && executorFields.includes(name) ? { attempt: held } : {}) }));
      if (flags['depends-on']) edits.push(submitted(task, ['depends'], ordered(flags['depends-on'].filter(Boolean))));
      if (!edits.length) fail('Give the task fields to update.');
      return `${team.queue(edits)}\n`;
    }
    case 'entry': {
      if (!sections.includes(section) || !keyPattern.test(key ?? '') || extra) fail('Usage: workspace.mjs task entry <id> <plan|requests|checks|decisions|blockers> <key> --text <summary> [--state open|done] [--parent <plan key>] [--depends-on <plan key>]...');
      if (Object.keys(flags).some((flag) => !['text', 'revise', 'state', ...(section === 'plan' ? ['parent', 'depends-on'] : [])].includes(flag))) fail(usage);
      find(task);
      const fenced = held && executorSections.includes(section);
      const existing = Object.hasOwn(task[section], key) ? task[section][key] : undefined;
      const text = one('text');
      const revise = one('revise');
      const stateFlag = one('state');
      const parent = one('parent');
      const depends = flags['depends-on'];
      if (!existing || text !== undefined) {
        if (!text || revise !== undefined) fail('Give the new entry a short --text.');
        const value = { text, state: stateFlag ?? 'open', ...(parent ? { parent } : {}),
          ...(depends ? { depends: ordered(depends.filter(Boolean)) } : {}) };
        if (existing) {
          if (existing.initial === entryHash(value)) return 'Entry already exists.\n';
          fail('This key already holds a different entry. Use a different key or omit --text to edit the existing entry.');
        }
        return `${team.queue({ op: 'add-entry', project: id, path: [section, key], value, ...(fenced ? { attempt: held } : {}) })}\n`;
      }
      const updates = { text: revise, state: stateFlag, parent: parent === '' ? null : parent, depends: depends && ordered(depends.filter(Boolean)) };
      const edits = Object.entries(updates).filter(([, value]) => value !== undefined)
        .map(([field, value]) => ({ ...submitted(task, [section, key, field], value), ...(fenced ? { attempt: held } : {}) }));
      if (!edits.length) fail('Give --revise <summary>, --state open|done, or new plan relationships.');
      return `${team.queue(edits)}\n`;
    }
    default:
      return fail(usage);
  }
}
