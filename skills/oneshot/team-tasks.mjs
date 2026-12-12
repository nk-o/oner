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

export function canonicalTask(task) {
  return {
    id: task.id, project: task.project, repo: task.repo, outcome: task.outcome, tracker: task.tracker,
    goal: task.goal, executor: task.executor, next: task.next, disposition: task.disposition,
    result: task.result, depends: ordered(task.depends ?? []),
    ...Object.fromEntries(sections.map((section) => [section, Object.fromEntries(
      Object.entries(task[section] ?? {}).sort(([a], [b]) => a.localeCompare(b)),
    )])),
    ...(task.conflicts?.length ? { conflicts: task.conflicts } : {}),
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
  if (!sharedLink(task.tracker)) refuse('Use an HTTPS tracker link.');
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

export function taskSummary(task) {
  const lines = [
    `Team task ${task.id}: ${task.goal}`,
    `Tracker: ${task.tracker}`,
    `Disposition: ${task.disposition ?? 'queued'}`,
    `Executor: ${task.executor ?? 'unassigned'}`,
    `Next action: ${task.next ?? 'unset'}`,
    `Dependencies: ${task.depends.join(', ') || 'none'}`,
    `Result: ${task.result ?? 'none'}`,
  ];
  for (const [section, label] of [['requests', 'Open requests'], ['blockers', 'Blockers'], ['checks', 'Latest checks']]) {
    const entries = Object.entries(task[section]).filter(([, entry]) => section === 'checks' || entry.state === 'open');
    lines.push(`${label}: ${entries.length}`);
    for (const [key, entry] of entries.slice(-3)) lines.push(`- ${key}: ${entry.text.slice(0, 160)}`);
  }
  return lines;
}

export function taskCommand(team, [action, id, section, key, extra], flags, repo) {
  const fail = (message) => { throw team.refusal(message); };
  const usage = 'Usage: workspace.mjs task <list|show|refresh|add|set|entry> ...';
  const one = (name) => {
    const values = flags[name];
    if (values?.length > 1) fail(`Use --${name} once.`);
    return values?.[0];
  };
  if (!team.teamMode() || !repo) fail('Run in a registered product checkout with a connected team workspace.');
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
      if (id || Object.keys(flags).length) fail(usage);
      const rows = [...state.values()].filter(scope).sort((a, b) => a.id.localeCompare(b.id));
      return stale + (rows.map((item) => `${item.id}  ${item.disposition ?? 'queued'}  ${item.goal.slice(0, 120)}`).join('\n') || 'No team tasks in this repository.') + '\n';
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
      const identity = `t-${digest(`${new URL(tracker).host.toLowerCase()}\0${outcome.toLowerCase()}`).slice(0, 24)}`;
      const existing = state.get(identity);
      if (existing) return `Task ${find(existing).id} already exists.\n`;
      const created = canonicalTask({ id: identity, project: project.id, repo: team.repoKeyIn(project, repo),
        outcome, tracker, goal: one('goal'), disposition: 'queued' });
      return `Task ${identity}. ${team.queue({ op: 'create-task', project: created })}\n`;
    }
    case 'set': {
      if (section || Object.keys(flags).some((flag) => ![...fields, 'depends-on'].includes(flag))) fail(usage);
      find(task);
      const edits = fields.filter((name) => flags[name]).map((name) => submitted(task, [name], one(name) || null));
      if (flags['depends-on']) edits.push(submitted(task, ['depends'], ordered(flags['depends-on'].filter(Boolean))));
      if (!edits.length) fail('Give the task fields to update.');
      return `${team.queue(edits)}\n`;
    }
    case 'entry': {
      if (!sections.includes(section) || !keyPattern.test(key ?? '') || extra) fail('Usage: workspace.mjs task entry <id> <plan|requests|checks|decisions|blockers> <key> --text <summary> [--state open|done] [--parent <plan key>] [--depends-on <plan key>]...');
      if (Object.keys(flags).some((flag) => !['text', 'revise', 'state', ...(section === 'plan' ? ['parent', 'depends-on'] : [])].includes(flag))) fail(usage);
      find(task);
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
        return `${team.queue({ op: 'add-entry', project: id, path: [section, key], value })}\n`;
      }
      const updates = { text: revise, state: stateFlag, parent: parent === '' ? null : parent, depends: depends && ordered(depends.filter(Boolean)) };
      const edits = Object.entries(updates).filter(([, value]) => value !== undefined)
        .map(([field, value]) => submitted(task, [section, key, field], value));
      if (!edits.length) fail('Give --revise <summary>, --state open|done, or new plan relationships.');
      return `${team.queue(edits)}\n`;
    }
    default:
      return fail(usage);
  }
}
