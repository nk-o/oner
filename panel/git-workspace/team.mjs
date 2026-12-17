// The team workspace: projects, their repositories and roles, the projects each one uses, and
// the rules that apply to work on them, shared by a team through one private Git repository.
// Without `workspace.mjs connect <url>` nothing here touches the network.
//
// Every edit is an operation saved locally first, each in its own file, then replayed on a fresh
// copy of the shared repository and pushed with a normal push. A rejected or unanswered push
// replays again later, and an operation whose result is already there changes nothing. Two
// edits of the same field from different versions keep both versions in the record, and only
// work on that project waits until someone picks one.
import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

import { projectKeys, repositoryRoots } from '../../skills/oneshot/repo-context.mjs';
import { applyLifecycle, canonicalTask, entryHash, lifecycleOps, taskCommand, taskId, taskStatus, taskSummary, validateTask } from './team-tasks.mjs';

export class TeamRefusal extends Error {}

const FORMAT = 1;
const MAX_TEXT = 2000;
const MAX_RECORD = 32 * 1024;
// A command waits this long on the network; a step and a session start wait less, then go on
// with the last copy.
const GIT_TIMEOUT = 30_000;
const STEP_TIMEOUT = 10_000;
const HOOK_TIMEOUT = 3_000;
// Commits carry no member's name or email: the repository is shared, its history too.
const AUTHOR = { GIT_AUTHOR_NAME: 'oner', GIT_AUTHOR_EMAIL: 'oner@users.noreply.invalid', GIT_COMMITTER_NAME: 'oner', GIT_COMMITTER_EMAIL: 'oner@users.noreply.invalid' };
// A holder still alive keeps the lock this long, past the longest sync.
const LOCK_STALE = 15 * 60_000;

const sha = (data) => createHash('sha256').update(data).digest('hex');
const clip = (text, size) => (text.length > size ? `${text.slice(0, size - 1)}…` : text);
const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

function readText(path) {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return null;
  }
}

function readJson(path, fallback) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return fallback;
    throw error;
  }
}

function writeJson(path, value) {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const temp = `${path}.${process.pid}.${randomUUID()}.tmp`;
  writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  renameSync(temp, path);
}

// The team's Git runs without a terminal, so a missing credential fails instead of waiting on a prompt.
function git(cwd, args, { env = {}, allowFail = false, timeout = GIT_TIMEOUT, input, raw = false } = {}) {
  try {
    const output = execFileSync('git', cwd ? ['-C', cwd, ...args] : args, {
      encoding: 'utf8', stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'], timeout, input,
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0', ...env },
    });
    return raw ? output : output.trim();
  } catch (error) {
    if (allowFail) return null;
    const lines = `${error.stderr ?? ''}`.trim().split('\n').filter(Boolean);
    const detail = (lines.find((line) => /^(fatal|error): /.test(line)) ?? lines[0])?.replace(/^(fatal|error): /, '') ??
      (error.signal ? 'no answer in time' : error.message);
    const failure = new Error(detail);
    failure.code = error.code;
    failure.stderr = `${error.stderr ?? ''}`;
    throw failure;
  }
}

export function teamDir(store, name) {
  if (typeof name !== 'string' || !/^[a-z][a-z0-9-]{0,39}$/.test(name)) throw new TeamRefusal('Use a lowercase workspace name with letters, digits and hyphens.');
  return name === 'default' ? join(store, 'team') : join(store, 'teams', name);
}

function lock(path) {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  try {
    mkdirSync(path);
    writeFileSync(join(path, 'pid'), `${process.pid}`);
    return true;
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    const age = Date.now() - (statSync(path, { throwIfNoEntry: false })?.mtimeMs ?? 0);
    const owner = readText(join(path, 'pid'));
    let alive = true;
    try {
      process.kill(Number(owner), 0);
    } catch (failure) {
      alive = failure.code === 'EPERM' || (owner === null && age < 1000);
    }
    if (alive && age < LOCK_STALE) return false;
    // Take the dead holder's lock aside in one rename; when another process already took it
    // over, the lock moved aside is that process's, so put it back and wait.
    const aside = `${path}.${randomUUID()}`;
    try {
      renameSync(path, aside);
    } catch {
      return false;
    }
    if (readText(join(aside, 'pid')) !== owner) {
      try {
        renameSync(aside, path);
      } catch {}
      return false;
    }
    rmSync(aside, { recursive: true, force: true });
    return lock(path);
  }
}

function unlock(path) {
  if (readText(join(path, 'pid')) === `${process.pid}`) rmSync(path, { recursive: true, force: true });
}

const publishedCopies = new Map();
const registry = store => join(store, 'access', 'permissions.json');
const accessId = key => sha(key.toLowerCase());
// Existing connections use the remote hash until their first switch or disconnect.
const destinationId = config => config.connectionId ? sha(JSON.stringify([config.remote, config.connectionId])) : sha(config.remote);

function accessFor(store, repo, entries = readJson(registry(store), {})) {
  if (!repo) return null;
  const lookup = key => entries[accessId(key)]?.grant ?? readJson(join(store, 'access', accessId(key) + '.json'), null);
  const exact = lookup(repo);
  if (exact) return exact;
  // An old organization exclusion still protects private checkouts.
  const parts = repo.split('/');
  const legacy = parts.length === 3 && lookup(parts.slice(0, 2).join('/') + '/*');
  return legacy?.mode === 'personal' ? legacy : null;
}

const displayRemote = url => url.replace(/(:\/\/)[^/]*@/, '$1').split(/[?#]/)[0];

function exactOrigin(key) {
  return typeof key === 'string' && /^[\w.-]+(?::\d+)?(?:\/(?:[\w.+-]|%[a-fA-F0-9]{2})+)+$/.test(key) &&
    key.split('/').every(part => part !== '.' && part !== '..');
}

export function workspaceNames(store) {
  const dir = join(store, 'teams');
  return ['default', ...(statSync(dir, { throwIfNoEntry: false }) ? readdirSync(dir).filter(n => n !== 'default' && /^[a-z][a-z0-9-]{0,39}$/.test(n)).sort() : [])];
}

function connectionFor(store, name) {
  const config = readJson(join(teamDir(store, name), 'config.json'), null);
  return config?.mode === 'team' ? config : null;
}

function publishedWorkspaces(store) {
  const workspaces = [];
  for (const name of workspaceNames(store)) {
    const team = createTeam(store, null, name);
    const config = team.config();
    if (config?.mode !== 'team') continue;
    const projects = [...team.publishedProjects().values()];
    const keys = new Set(projects.flatMap(project => Object.keys(project.repos).map(key => key.toLowerCase())));
    workspaces.push({ name, destination: team.destination, projects, keys });
    if (!same(config, team.config())) throw new TeamRefusal('Connection changed. Reload permissions.');
  }
  return workspaces;
}

function statusFor(store, key, entries, published) {
  const grant = accessFor(store, key, entries);
  if (grant?.mode === 'personal') return { mode: 'personal' };
  if (grant?.name) {
    const config = connectionFor(store, grant.name);
    if (config && destinationId(config) === grant.destination) return { mode: grant.mode, name: grant.name, destination: displayRemote(config.remote) };
  }
  if (!exactOrigin(key)) return { mode: 'unclassified' };
  const matches = (published ?? publishedWorkspaces(store)).filter(workspace => workspace.keys.has(key.toLowerCase()));
  if (matches.length === 1) {
    const { name, destination } = matches[0];
    return { mode: 'rules', name, destination };
  }
  if (matches.length > 1) return { mode: 'unclassified', choices: matches.map(match => match.name) };
  return { mode: 'unclassified' };
}

const chooseWorkspace = (choices, mode = 'rules') => `Choose a workspace for this repository (${choices.join(', ')}) with workspace.mjs access ${mode} --workspace <name>.`;

export function permissions(store, lookup) {
  const entries = readJson(registry(store), {});
  const origins = new Set(Object.values(entries).map(entry => entry.key).filter(exactOrigin));
  if (lookup) {
    if (!exactOrigin(lookup)) throw new TeamRefusal('Enter an exact origin such as example.test/studio/shop.');
    origins.add(lookup);
  }
  const connections = [];
  const workspaces = [];
  for (const name of workspaceNames(store)) {
    const team = createTeam(store, null, name);
    const config = team.config();
    if (config?.mode !== 'team') continue;
    connections.push(config);
    let state;
    try {
      state = team.view();
    } catch (error) {
      if (!(error instanceof SyntaxError || error instanceof TypeError)) throw error;
      state = team.publishedProjects();
    }
    const projects = team.projects(state).map(({ name, repos }) => {
      const keys = Object.keys(repos).filter(exactOrigin);
      for (const key of keys) origins.add(key);
      return { name, origins: keys };
    });
    workspaces.push({ name, destination: team.destination, projects, waiting: team.localEditCount() });
    if (!same(config, team.config())) throw new TeamRefusal('Connection changed. Reload permissions.');
  }
  const published = publishedWorkspaces(store);
  const repositories = [...origins].map(origin => ({ origin, ...statusFor(store, origin, entries, published) }));
  return { workspaces, repositories, version: sha(JSON.stringify([connections, workspaces, repositories, entries])) };
}

const checkoutKey = key => exactOrigin(key) || /^commit:(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(key);

export function changeAccess(store, keys, mode, name, version, lookup) {
  if (!keys.length || !keys.every(checkoutKey) || !['personal', 'team', 'rules'].includes(mode)) throw new TeamRefusal('Choose repositories and a permission.');
  const before = readJson(registry(store), {});
  const config = mode === 'personal' ? null : connectionFor(store, name);
  if (!config && mode !== 'personal') throw new TeamRefusal('Connect this workspace first.');
  const grant = config ? { mode, name, destination: destinationId(config) } : { mode };
  const stale = () => { throw new TeamRefusal('Permissions or projects changed. Reload and select the repositories again.'); };
  if (version !== undefined && version !== permissions(store, lookup).version) stale();
  const next = { ...before };
  for (const key of keys) {
    const id = accessId(key);
    const previous = before[id]?.grant ?? readJson(join(store, 'access', id + '.json'), null);
    if (!same(previous, grant)) next[id] = { key, grant, revision: randomUUID() };
  }
  if (same(before, next)) return;
  const paths = [join(store, 'access.lock'), ...workspaceNames(store).flatMap(n => ['sync.lock', 'edit.lock'].map(file => join(teamDir(store, n), file)))];
  const held = [];
  try {
    for (const path of paths) {
      if (!lock(path)) throw new TeamRefusal('Workspace busy. Retry when syncing finishes.');
      held.push(path);
    }
    if (!same(before, readJson(registry(store), {})) || (config && !same(config, connectionFor(store, name)))) stale();
    if (version !== undefined && version !== permissions(store, lookup).version) stale();
    writeJson(registry(store), next);
  } finally {
    for (const path of held.reverse()) unlock(path);
  }
}

function accessCommand(store, repo, action = 'status', name, origins) {
  if (action === 'list') {
    const rows = publishedWorkspaces(store).map(({ name, destination, projects }) =>
      [`${name} (${destination})`, ...projects.map(project =>
        `  ${project.id}  ${project.name}  ${Object.keys(project.repos).filter(exactOrigin).join(', ')}`)].join('\n'));
    return rows.length ? rows.join('\n') + '\n' : 'No connected workspaces.\n';
  }
  const keys = origins ? [...new Set(origins)] : [repo];
  if (!keys[0]) throw new TeamRefusal('Run access in a checkout or specify --origin host/owner/repository.');
  if (!keys.every(origins ? exactOrigin : checkoutKey)) throw new TeamRefusal('Use exact --origin host/owner/repository values.');
  if (!name && ['team', 'rules'].includes(action)) {
    const names = workspaceNames(store).filter(n => connectionFor(store, n));
    if (names.length > 1) throw new TeamRefusal(chooseWorkspace(names, action));
    name = names[0] ?? 'default';
  }
  if (action !== 'status') changeAccess(store, keys, action, name);
  const entries = readJson(registry(store), {});
  const published = keys.length > 1 ? publishedWorkspaces(store) : undefined;
  return keys.map(key => {
    const { mode, name, destination, choices } = statusFor(store, key, entries, published);
    if (choices) return `${key}: ${chooseWorkspace(choices)}\n`;
    return `${key}: ${mode} ${name ? name + ' (' + destination + ')' : '(local only)'}\n`;
  }).join('');
}

export function createTeam(store, repo, name) {
  const route = !name && repo ? statusFor(store, repo) : null;
  name ??= route?.name ?? 'default';
  const dir = teamDir(store, name);
  const configFile = join(dir, 'config.json');
  const clone = join(dir, 'repo');
  const pendingDir = join(dir, 'pending');
  const seenFile = join(dir, 'seen.json');
  const lockDir = join(dir, 'sync.lock');

  const edits = join(dir, 'edit.lock');
  const journal = join(dir, 'switch.json');
  const backup = join(dir, 'repo.previous');

  // The atomic config rename commits a switch. Until then the previous clone wins,
  // including when the process stopped between the two directory renames.
  function recoverSwitch() {
    const change = readJson(journal, null);
    if (!change) return;
    if (readJson(configFile, null)?.chosen === change.chosen) {
      try {
        rmSync(backup, { recursive: true, force: true });
      } catch {
        // A read-only file in an old clone must not hide the committed connection.
        renameSync(backup, `${backup}.${randomUUID()}`);
      }
    } else if (!change.previous || statSync(backup, { throwIfNoEntry: false })) {
      rmSync(clone, { recursive: true, force: true });
      if (change.previous) renameSync(backup, clone);
    }
    rmSync(journal);
  }

  function config() {
    if (statSync(journal, { throwIfNoEntry: false })) {
      if (!lock(lockDir)) throw new TeamRefusal('The team connection is changing. Retry in a moment.');
      try {
        recoverSwitch();
      } finally {
        unlock(lockDir);
      }
    }
    return readJson(configFile, null);
  }
  const initial = config();
  const destination = initial?.remote;
  const approval = destination && destinationId(initial);
  function matchesDestination(url) {
    return url === destination || (isAbsolute(destination) && url === pathToFileURL(destination).href);
  }
  function allowed(key) {
    const grant = accessFor(store, key);
    return grant?.mode === 'team' && grant.name === name && destination && grant.destination === approval;
  }
  function canRead() {
    const grant = statusFor(store, repo);
    const current = config();
    return current?.mode === 'team' && destinationId(current) === approval &&
      grant.name === name;
  }
  function teamMode() {
    const current = config();
    return current?.mode === 'team' && destinationId(current) === approval && allowed(repo);
  }
  function permitted(op) {
    return op.team === destination && op.sources?.length && op.sources.every(allowed);
  }

  // ---- privacy ----

  const email = /(?<![\w.+-])[\w.+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}\b/;
  const forbidden = [
    [/(^|[\s"'(=:])(\/Users\/|\/home\/|\/private\/|\/var\/folders\/|\/tmp\/|~\/|[A-Za-z]:\\)/, 'a local path'],
    [email, 'an email address'],
    [/(ghp_|gho_|github_pat_|glpat-|xox[abpr]-|AKIA[0-9A-Z]{12}|sk-[A-Za-z0-9_-]{16}|-----BEGIN)/, 'a secret'],
  ];

  function checkText(label, text, limit = MAX_TEXT, previous) {
    if (typeof text !== 'string') return;
    if (text.length > limit) throw new TeamRefusal(`${label} is longer than ${limit} characters; keep the shared record short and link the rest.`);
    if (homedir().length > 1 && new RegExp(`${homedir().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w.-])`).test(text)) throw new TeamRefusal(`${label} holds a local path, which stays on this computer.`);
    for (const [pattern, what] of forbidden) {
      if (!pattern.test(text)) continue;
      if (pattern === email && previous) {
        const addresses = new RegExp(email, 'g');
        const contacts = new Set(previous.match(addresses));
        if (text.match(addresses).every(address => contacts.has(address))) continue;
      }
      throw new TeamRefusal(`${label} holds ${what}, which the team repository must not carry.`);
    }
  }

  function checkProjectText(label, text, limit = 2 * 1024 * 1024, previous) {
    checkText(label, text, limit, previous);
    if (typeof text === 'string' && /(?:\b(?:password|passwd|secret|api[_-]?key|(?:access[_-]?)?token)\b["']?\s*[:=]\s*["']?[^\s"']+|\bbearer\s+[\w.-]+|:\/\/[^\s/]+@)/i.test(text)) {
      throw new TeamRefusal(`${label} may contain credentials. Remove them before sharing.`);
    }
  }

  function checkRepo(repo) {
    if (/^(file|path):/.test(repo)) throw new TeamRefusal(`${repo} is a local path. Give the repository's shared URL with --repo.`);
    checkText('The repository', repo);
  }

  // Every check a record fails, so an edit is judged by what it adds, not by what was there.
  function violations(record, state) {
    const found = [];
    const check = (fn) => {
      try {
        fn();
      } catch (error) {
        if (!(error instanceof TeamRefusal)) throw error;
        found.push(error.message);
      }
    };
    if (taskId.test(record.id)) {
      validateTask(record, state, (label, text) => check(() => checkText(label, text)), (message) => found.push(message));
      for (const conflict of record.conflicts ?? []) {
        for (const version of conflict.versions) {
          check(() => checkText('A task conflict', typeof version === 'string' ? version : JSON.stringify(version)));
        }
      }
      if (Buffer.byteLength(JSON.stringify(record)) > MAX_RECORD) found.push(`Task ${record.id} is over ${MAX_RECORD} bytes.`);
      return found;
    }
    for (const key of ['name', 'purpose']) check(() => checkText(`The project ${key}`, record[key]));
    for (const repo of Object.keys(record.repos)) check(() => checkRepo(repo));
    for (const [repo, entry] of Object.entries(record.repos)) check(() => checkText(`The role of ${repo}`, entry.role));
    for (const [id, rule] of Object.entries(record.rules)) {
      for (const key of ['text', 'when', 'decision']) check(() => checkText(`Rule ${id} ${key}`, rule[key]));
      for (const role of rule.roles ?? []) check(() => checkText(`Rule ${id} role`, role));
    }
    if (JSON.stringify(record).length > MAX_RECORD) found.push(`Project ${record.id} is over ${MAX_RECORD} bytes.`);
    return found;
  }

  // ---- records ----

  // One field order, so a record written twice is the same bytes and a replay commits nothing.
  function canonical(record) {
    if (taskId.test(record.id)) return canonicalTask(record);
    const rules = Object.fromEntries(Object.entries(record.rules ?? {}).sort(([a], [b]) => a.localeCompare(b)).map(([id, rule]) => [id, {
      text: rule.text ?? '', ...(rule.when ? { when: rule.when } : {}), ...(rule.roles?.length ? { roles: [...rule.roles].sort() } : {}),
      mandatory: Boolean(rule.mandatory), ...(rule.decision ? { decision: rule.decision } : {}),
    }]));
    return {
      id: record.id,
      name: record.name ?? '',
      purpose: record.purpose ?? '',
      repos: Object.fromEntries(Object.entries(record.repos ?? {}).sort(([a], [b]) => a.localeCompare(b)).map(([repo, entry]) => [repo, { role: entry?.role ?? '' }])),
      uses: [...new Set(record.uses ?? [])].sort(),
      rules,
      ...(record.aliases?.length ? { aliases: [...new Set(record.aliases)].sort() } : {}),
      ...(record.conflicts?.length ? { conflicts: record.conflicts } : {}),
    };
  }

  // Two records are exact duplicates when everything but their identity matches.
  const dupKey = (record) => {
    const { id, aliases, conflicts, ...rest } = canonical(record);
    return JSON.stringify({ ...rest, name: rest.name.trim().toLowerCase() });
  };

  const projects = (state) => [...state.values()].filter((record) => !taskId.test(record.id));

  function load(root) {
    const state = new Map();
    for (const folder of ['projects', 'tasks']) {
      const dir = join(root, folder);
      if (!statSync(dir, { throwIfNoEntry: false })?.isDirectory()) continue;
      for (const name of readdirSync(dir).filter((name) => name.endsWith('.json'))) {
        const record = readJson(join(dir, name), null);
        const valid = folder === 'tasks' ? taskId.test(record?.id) : /^p-[a-f0-9]{10}$/.test(record?.id);
        if (!valid || name !== `${record.id}.json`) continue;
        const lifecycle = folder === 'tasks' ? readJson(join(root, 'attempts', name), null) : null;
        state.set(record.id, canonical(lifecycle ? { ...record, lifecycle } : record));
      }
    }
    return state;
  }

  const resolveId = (state, id) => {
    if (state.has(id)) return id;
    for (const record of state.values()) if (record.aliases?.includes(id)) return record.id;
    return null;
  };

  const getPath = (record, path) => path.reduce((value, key) => (value == null ? undefined : value[key]), record);
  function setPath(record, path, value) {
    let target = record;
    for (const key of path.slice(0, -1)) target = target[key] ??= {};
    if (value === null || value === undefined) delete target[path.at(-1)];
    else target[path.at(-1)] = value;
  }

  // Apply one operation to the state. Returns applied, unchanged, merged, conflict, or missing.
  function apply(state, op, at) {
    if (op.op === 'create-task') {
      const existing = state.get(op.project.id);
      if (existing) {
        if (existing.repo.toLowerCase() !== op.project.repo.toLowerCase()) {
          return 'refused: This tracker outcome is already registered in another repository.';
        }
        return 'unchanged';
      }
      const [project, other] = projectsFor(state, op.project.repo);
      if (!project || other) return 'refused: The repository does not belong to exactly one team project.';
      state.set(op.project.id, canonical({ ...op.project, project: project.id }));
      return 'applied';
    }
    if (op.op === 'create') {
      if (resolveId(state, op.project.id)) return 'unchanged';
      const twin = projects(state).find((record) => dupKey(record) === dupKey(op.project));
      if (twin) {
        twin.aliases = [...(twin.aliases ?? []), op.project.id];
        return 'merged';
      }
      state.set(op.project.id, canonical(op.project));
      return 'applied';
    }
    const id = resolveId(state, op.project);
    if (!id) return 'missing';
    const record = state.get(id);
    if (lifecycleOps.has(op.op)) {
      if (!taskId.test(id)) return 'refused: Only a team task has attempts.';
      const { outcome, lifecycle, fields } = applyLifecycle(record, op, at);
      if (outcome === 'applied') state.set(id, canonical({ ...record, ...fields, lifecycle }));
      return outcome;
    }
    // An edit made inside an attempt counts only while that attempt holds the task.
    if (op.attempt && taskId.test(id)) {
      const current = record.lifecycle?.attempt;
      if (current?.id !== op.attempt || current.state !== 'running') {
        return `refused: Attempt ${op.attempt} no longer holds task ${id}; ${current ? `attempt ${current.id} is ${current.state}` : 'no attempt holds it'}.`;
      }
    }
    if (taskId.test(id) && record.lifecycle?.closed) {
      return `refused: Task ${id} is finished. Reopen it with \`workspace.mjs task reopen ${id}\` before editing it.`;
    }
    if (op.op === 'link' || op.op === 'unlink') {
      const has = record.uses.includes(op.uses);
      if ((op.op === 'link') === has) return 'unchanged';
      record.uses = op.op === 'link' ? [...record.uses, op.uses] : record.uses.filter((use) => use !== op.uses);
      state.set(id, canonical(record));
      return 'applied';
    }
    const current = getPath(record, op.path);
    if (op.op === 'add-entry') {
      const initial = entryHash(op.value);
      if (!Object.hasOwn(record[op.path[0]], op.path[1])) {
        setPath(record, op.path, { ...op.value, initial });
        state.set(id, canonical(record));
        return 'applied';
      }
      if (current.initial === initial) return 'unchanged';
      const fields = [...new Set([...Object.keys(current), ...Object.keys(op.value)])]
        .filter((field) => field !== 'initial' && !same(current[field], op.value[field]));
      for (const field of fields) {
        disagree(state, state.get(id), [...op.path, field], current[field], op.value[field], at);
      }
      return fields.length ? 'conflict' : 'unchanged';
    }
    const covered = (record.conflicts ?? []).filter((conflict) => under(conflict.keys, op.path));
    // A choice settles the versions its author saw, never a disagreement that came later.
    if (op.resolves && covered.length && covered.every((conflict) => op.resolves.includes(signature(conflict)))) {
      setPath(record, op.path, op.value);
      record.conflicts = record.conflicts.filter((conflict) => !covered.includes(conflict));
      state.set(id, canonical(record));
      return 'applied';
    }
    if (same(current, op.value)) return 'unchanged';
    if (taskId.test(id) && covered.length) return disagree(state, record, op.path, current, op.value, at);
    // A field of an entry another computer removed: the removal and the edit disagree.
    if (op.path.length > 2 && getPath(record, op.path.slice(0, -1)) == null) {
      return disagree(state, record, op.path.slice(0, -1), null, op.whole ?? { [op.path.at(-1)]: op.value }, at);
    }
    if (same(current, op.base)) {
      setPath(record, op.path, op.value);
      record.conflicts = (record.conflicts ?? []).filter((conflict) => !same(conflict.keys, op.path));
      state.set(id, canonical(record));
      return 'applied';
    }
    return disagree(state, record, op.path, current, op.value, at);
  }

  function disagree(state, record, keys, current, value, at) {
    const conflicts = record.conflicts ?? [];
    const open = conflicts.find((conflict) => same(conflict.keys, keys));
    if (open) {
      if (!open.versions.some((version) => same(version, value))) open.versions.push(value ?? null);
    } else {
      conflicts.push({ path: keys.join('.'), keys, versions: [current ?? null, value ?? null], since: at });
    }
    record.conflicts = conflicts;
    state.set(record.id, canonical(record));
    return 'conflict';
  }

  // Merge exact duplicates under the older-sorting ID, keep the other as an alias, and point
  // every link at the record that holds it. A link to nothing stays, shown as missing.
  function repair(state) {
    const byKey = new Map();
    for (const id of projects(state).map(({ id }) => id).sort()) {
      const record = state.get(id);
      const key = dupKey(record);
      const keep = byKey.get(key);
      if (!keep) {
        byKey.set(key, record);
        continue;
      }
      keep.aliases = [...(keep.aliases ?? []), id, ...(record.aliases ?? [])];
      keep.conflicts = [...(keep.conflicts ?? []), ...(record.conflicts ?? [])];
      state.delete(id);
      state.set(keep.id, canonical(keep));
    }
    for (const [id, record] of state) {
      if (taskId.test(id)) {
        const owners = projectsFor(state, record.repo);
        const project = owners.length === 1 ? owners[0].id : resolveId(state, record.project) ?? record.project;
        if (project !== record.project) state.set(id, canonicalTask({ ...record, project }));
        continue;
      }
      const uses = record.uses.map((use) => resolveId(state, use) ?? use).filter((use) => use !== id);
      if (!same(uses, record.uses)) state.set(id, canonical({ ...record, uses }));
    }
  }

  function problems(state) {
    const owners = new Map();
    for (const record of projects(state)) {
      for (const repo of Object.keys(record.repos)) owners.set(repo.toLowerCase(), [...(owners.get(repo.toLowerCase()) ?? []), record.id]);
    }
    return {
      shared: [...owners].filter(([, ids]) => ids.length > 1).map(([repo, ids]) => ({ repo, ids })),
      missing: projects(state).flatMap((record) => record.uses.filter((use) => !resolveId(state, use)).map((use) => ({ from: record.id, to: use }))),
    };
  }

  // ---- pending operations ----

  function localEdits() {
    let names = [];
    try {
      names = readdirSync(pendingDir).filter((name) => name.endsWith('.json'));
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    return names.map((name) => readJson(join(pendingDir, name), null)).filter((op) => op && op.team === destination);
  }

  function pending() {
    return localEdits().filter(permitted)
      .sort((a, b) => a.at.localeCompare(b.at) || (a.seq ?? 0) - (b.seq ?? 0) || a.id.localeCompare(b.id));
  }

  // Apply local operations in order. An operation that would leave its record failing the
  // checks is undone and set aside; a record that already failed them, written elsewhere,
  // blocks nobody's edits. An operation the team history already names was delivered.
  function replay(state, ops, delivered = new Set()) {
    const outcomes = {};
    for (const op of ops) {
      if (delivered.has(op.id)) {
        outcomes[op.id] = 'delivered';
        continue;
      }
      const before = new Map([...state].map(([id, record]) => [id, structuredClone(record)]));
      const outcome = apply(state, op, op.at);
      const id = resolveId(state, typeof op.project === 'object' ? op.project.id : op.project);
      const old = id && before.has(id) ? violations(before.get(id), before) : [];
      const problem = id ? violations(state.get(id), state).find((message) => {
        const previous = old.indexOf(message);
        if (previous === -1) return true;
        old.splice(previous, 1);
        return false;
      }) : null;
      if (problem) {
        state.clear();
        for (const [key, record] of before) state.set(key, record);
        outcomes[op.id] = `refused: ${problem}`;
        continue;
      }
      outcomes[op.id] = outcome;
    }
    return outcomes;
  }

  // Operations the team history already holds, named in its commit messages.
  function delivered() {
    const branch = config()?.branch;
    if (!branch || !hasRemoteBranch()) return new Set();
    const history = git(clone, ['log', '-n', '500', '--format=%B', `origin/${branch}`], { allowFail: true }) ?? '';
    return new Set([...history.matchAll(/^Ops: (.*)$/gm)].flatMap((match) => match[1].split(' ')));
  }

  // During a push the checkout can already contain an edit that the remote will refuse.
  function publishedProjects(revision = hasRemoteBranch()) {
    const state = new Map();
    if (!revision) return state;
    const cached = publishedCopies.get(clone);
    if (cached?.revision === revision) return structuredClone(cached.state);
    const paths = git(clone, ['ls-tree', '-r', '--name-only', revision, '--', 'projects']).split('\n');
    for (const path of paths) {
      if (!/^projects\/p-[a-f0-9]{10}\.json$/.test(path)) continue;
      const readProject = ref => {
        const blob = git(clone, ['show', ref + ':' + path], { allowFail: true });
        if (blob === null) return null;
        try {
          const record = JSON.parse(blob);
          if (path === `projects/${record?.id}.json`) return canonical(record);
        } catch (error) {
          if (!(error instanceof SyntaxError || error instanceof TypeError)) throw error;
        }
      };
      let project = readProject(revision);
      if (!project) {
        process.stderr.write(`Cannot read ${path} in workspace ${name}. Checking local history.\n`);
        // Stop at a deletion so a reused filename cannot bring back a removed project.
        const history = git(clone, ['log', '--first-parent', '--format=%H', revision, '--', path]);
        for (const previous of history.split('\n').slice(1)) {
          project = readProject(previous);
          if (project !== undefined) break;
        }
      }
      if (project) state.set(project.id, project);
    }
    repair(state);
    publishedCopies.set(clone, { revision, state: structuredClone(state) });
    return state;
  }

  function view() {
    const current = config();
    if (destination && (current?.mode !== 'team' || destinationId(current) !== approval)) throw new TeamRefusal('Workspace changed. Retry with the current connection.');
    const readOnly = repo && !teamMode();
    const state = readOnly ? publishedProjects() : load(clone);
    if (!readOnly) replay(state, pending(), delivered());
    repair(state);
    return state;
  }

  // ---- the shared repository ----

  function writeState(state) {
    for (const folder of ['projects', 'tasks']) {
      const dir = join(clone, folder);
      const records = [...state.values()].filter(({ id }) => taskId.test(id) === (folder === 'tasks'));
      if (!records.length && !statSync(dir, { throwIfNoEntry: false })?.isDirectory()) continue;
      mkdirSync(dir, { recursive: true });
      const keep = new Set();
      for (const { lifecycle, ...record } of records) {
        const name = `${record.id}.json`;
        keep.add(name);
        const text = `${JSON.stringify(record, null, 2)}\n`;
        const file = join(dir, name);
        if (readText(file) !== text) writeFileSync(file, text);
        // A client that predates attempts reads and rewrites only the task file, so the
        // attempt record lives beside it and survives that client's syncs.
        if (!lifecycle) continue;
        mkdirSync(join(clone, 'attempts'), { recursive: true });
        const life = join(clone, 'attempts', name);
        const lifeText = `${JSON.stringify(lifecycle, null, 2)}\n`;
        if (readText(life) !== lifeText) writeFileSync(life, lifeText);
      }
      for (const name of readdirSync(dir)) if (name.endsWith('.json') && !keep.has(name)) rmSync(join(dir, name));
    }
    const marker = join(clone, 'oner.json');
    if (state.size && !readJson(marker, null)) writeFileSync(marker, `${JSON.stringify({ format: FORMAT }, null, 2)}\n`);
  }

  const remoteBranch = () => config().branch;
  const hasRemoteBranch = () => git(clone, ['rev-parse', '--verify', '--quiet', `refs/remotes/origin/${remoteBranch()}`], { allowFail: true });
  const projectChanges = 'projects/work/changes.json';

  function canRestoreProjects(branch, published) {
    const tip = hasRemoteBranch();
    const head = git(clone, ['rev-parse', '--verify', 'HEAD'], { allowFail: true });
    if (head && git(clone, ['branch', '--show-current']) !== branch) return false;
    if (head && head !== tip && head !== published &&
        (!tip || git(clone, ['merge-base', '--is-ancestor', head, tip], { allowFail: true }) === null)) return false;
    const changes = git(clone, ['status', '--porcelain', '-z', '--no-renames', '--untracked-files=all', '--ignored'], { raw: true });
    if (!changes) return true;
    if (!tip || !head) return false;
    // An interrupted checkout may leave confirmed files on disk before advancing the index and HEAD.
    return changes.split('\0').slice(0, -1).every(change => {
      if (!/^(?:[ MAD]{2}|\?\?) /.test(change)) return false;
      const path = change.slice(3);
      const blob = ref => git(clone, ['rev-parse', '--verify', ref + ':' + path], { allowFail: true });
      const expected = blob(tip);
      const original = blob(head);
      if (expected === original) return false;
      const index = blob('');
      if (index !== expected && index !== original) return false;
      const file = lstatSync(join(clone, path), { throwIfNoEntry: false });
      return expected ? file?.isFile() && git(clone, ['hash-object', '--', path]) === expected : !file;
    });
  }

  function projectCommit(head, changes, media = [], image) {
    const index = join(dir, 'project-write.index');
    const env = { ...AUTHOR, GIT_INDEX_FILE: index };
    const run = (...args) => git(clone, args, { env });
    const clear = () => {
      rmSync(index, { force: true });
      rmSync(index + '.lock', { force: true });
    };
    clear();
    try {
      run('read-tree', head);
      const input = JSON.stringify(changes, null, 2) + '\n';
      const blob = git(clone, ['hash-object', '-w', '--stdin'], { env, input });
      run('update-index', '--add', '--cacheinfo', '100644,' + blob + ',' + projectChanges);
      if (image) {
        if (!/^image-[a-f0-9]{64}$/.test(image.slot)) throw new TeamRefusal('Invalid project image.');
        const path = 'projects/work/' + image.slot + '.png';
        if (image.bytes) {
          const blob = git(clone, ['hash-object', '-w', '--stdin'], { env, input: image.bytes });
          run('update-index', '--add', '--cacheinfo', '100644,' + blob + ',' + path);
        } else run('update-index', '--force-remove', '--', path);
      }
      for (const { name, bytes } of media) {
        if (!/^[a-f0-9]{64}\.(?:png|jpg|webp|gif|mp4|webm|mov)$/.test(name)) {
          throw new TeamRefusal('Invalid project media name.');
        }
        const path = 'projects/work/media/' + name;
        const directory = run('ls-tree', head, '--', 'projects/work/media');
        if (directory && !directory.startsWith('040000 tree ')) throw new TeamRefusal('The team media folder is invalid.');
        const existing = run('ls-tree', head, '--', path);
        const blob = git(clone, ['hash-object', '-w', '--stdin'], { env, input: bytes });
        if (!existing) run('update-index', '--add', '--cacheinfo', '100644,' + blob + ',' + path);
        else if (![100644, 100755].some(mode => existing === `${mode} blob ${blob}\t${path}`)) {
          throw new TeamRefusal('This file conflicts with existing team media. The original was kept.');
        }
      }
      const tree = run('write-tree');
      if (tree === run('rev-parse', head + '^{tree}')) return head;
      return run('commit-tree', tree, '-p', head, '-m', 'Update shared project work');
    } finally {
      clear();
    }
  }

  function restoreTeamCopy(branch) {
    if (hasRemoteBranch()) {
      git(clone, ['checkout', '--quiet', '-f', '-B', branch, `origin/${branch}`]);
    } else {
      // An empty team repository: start the branch from nothing, dropping a commit an
      // earlier push never delivered, since its edits are still pending.
      git(clone, ['symbolic-ref', 'HEAD', `refs/heads/${branch}`]);
      git(clone, ['update-ref', '-d', `refs/heads/${branch}`], { allowFail: true });
      git(clone, ['read-tree', '--empty']);
    }
    git(clone, ['clean', '-fdxq']);
  }

  // Bring the local copy to the team's latest version, replay local edits on it, and push.
  // Returns { online, pushed, outcomes, error, busy }.
  // `extra` operations are pushed in this sync or not at all: they never wait in the queue.
  function sync({ timeout = GIT_TIMEOUT, push = true, extra = [], updateWork, readConnection = false } = {}) {
    const canSync = () => readConnection ? !push && !updateWork && initial?.mode === 'team' && same(config(), initial) : canRead();
    if (!canSync()) return { online: false, personal: true };
    if (!lock(lockDir)) return { online: false, busy: true };
    let unconfirmed = false;
    try {
      if (!canSync()) return { online: false, personal: true };
      if (!matchesDestination(git(clone, ['remote', 'get-url', '--all', 'origin']))) {
        throw new TeamRefusal('The workspace fetch address changed. Reconnect before syncing.');
      }
      const branch = remoteBranch();
      if ((updateWork || readConnection) && !canRestoreProjects(branch)) {
        return { online: true, blocked: true, result: { status: 409, error: 'The workspace copy has local Git changes. Review them before syncing.' } };
      }
      if (updateWork) {
        if (!teamMode() || !same(config(), initial)) throw new TeamRefusal('Workspace approval changed.');
        if (!isLocal(destination)) {
          const privacy = readableByAnyone(destination);
          if (privacy.public) throw new TeamRefusal('The workspace is publicly readable. Changes stayed local.');
          if (privacy.unknown) return { online: false };
        }
      }
      let verifyTransfer = false;
      for (let attempt = 0; attempt < 5; attempt += 1) {
        const published = updateWork || readConnection ? hasRemoteBranch() : null;
        try {
          if (readConnection) {
            const ref = `refs/heads/${branch}`;
            const [tip] = git(clone, ['ls-remote', '--refs', 'origin', ref], { timeout }).split(/\s/);
            if (!tip && published) return { online: true, blocked: true, result: { status: 409, error: 'The configured workspace branch is missing.' } };
            if (!tip || tip === published && tip === git(clone, ['rev-parse', 'HEAD'], { allowFail: true })) return { online: true };
            git(clone, ['fetch', '--quiet', '--no-tags', 'origin', `+${ref}:refs/remotes/origin/${branch}`], { timeout });
          } else {
            git(clone, ['fetch', '--quiet', '--prune', 'origin'], { timeout });
          }
        } catch (error) {
          return { online: false, error: error.message };
        }
        if (updateWork && published && !hasRemoteBranch()) {
          return { online: true, blocked: true, result: { status: 409, error: 'The configured workspace branch is missing.' } };
        }
        if ((updateWork || readConnection) && !canRestoreProjects(branch, published)) {
          return { online: true, blocked: true, result: { status: 409, error: 'The workspace copy has local Git changes. Review them before syncing.' } };
        }
        restoreTeamCopy(branch);
        unconfirmed = false;
        if (!teamMode()) return { online: true, pushed: false, outcomes: {} };
        if (!push) {
          const done = delivered();
          for (const op of pending()) if (done.has(op.id)) rmSync(join(pendingDir, `${op.id}.json`), { force: true });
          return { online: true, pushed: false, outcomes: {} };
        }
        const state = load(clone);
        const queued = updateWork ? [] : pending();
        const ops = [...queued, ...extra];
        if (updateWork) {
          // A panel save must never flush the agent queue or rewrite the imported catalog.
          const head = hasRemoteBranch();
          const update = updateWork(projects(state), head);
          const { result } = update;
          if (!update.next) return { online: true, result };
          if (verifyTransfer) throw new TeamRefusal('The file transfer timed out. Check the connection and retry this change.');
          const next = projectCommit(head, update.next, update.media, update.image);
          if (next === head) return { online: true, result };
          if (!teamMode() || !(update.sources ?? []).every(allowed) || !same(config(), initial)) {
            throw new TeamRefusal('Workspace approval changed. Changes stayed local.');
          }
          if (!matchesDestination(git(clone, ['remote', 'get-url', '--push', '--all', 'origin']))) {
            return { online: false };
          }
          try {
            const ref = `refs/heads/${branch}`;
            git(clone, ['push', '--quiet', `--force-with-lease=${ref}:${head}`, 'origin', `${next}:${ref}`], { timeout });
          } catch (error) {
            if (/rejected|non-fast-forward|fetch first|stale info|cannot lock ref/i.test(error.stderr ?? error.message)) continue;
            if (error.code === 'ETIMEDOUT' && (update.image || git(clone, ['diff', '--name-only', head, next, '--', 'projects/work/media']))) {
              // The remote may have received the commit before the timeout. Check its receipt on a fresh fetch.
              verifyTransfer = true;
              continue;
            }
            return { online: false, error: error.message };
          }
          if (canRestoreProjects(branch)) restoreTeamCopy(branch);
          return { online: true, result };
        }
        const outcomes = replay(state, ops, delivered());
        repair(state);
        unconfirmed = true;
        writeState(state);
        git(clone, ['add', '-A']);
        const applied = ops.filter((op) => !/^(delivered|unchanged|refused)/.test(outcomes[op.id])).map((op) => op.id);
        const message = `Update team workspace${applied.length ? `\n\nOps: ${applied.join(' ')}` : ''}`;
        const changed = git(clone, ['status', '--porcelain']);
        if (changed) {
          git(clone, ['commit', '--quiet', '-m', message], { env: AUTHOR });
          // Git config can send pushes elsewhere than reads; the privacy check covered the reads.
          if (!teamMode() || !ops.every(permitted)) throw new TeamRefusal('Workspace approval changed. Changes stayed local.');
          const target = git(clone, ['remote', 'get-url', '--push', '--all', 'origin']);
          if (!matchesDestination(target)) {
            return { online: false, error: `pushes to the team repository would go to ${displayRemote(target)}, which connect did not check` };
          }
          try {
            git(clone, ['push', '--quiet', 'origin', `HEAD:refs/heads/${branch}`], { timeout });
          } catch (error) {
            if (/rejected|non-fast-forward|fetch first|stale info|cannot lock ref/i.test(error.stderr ?? error.message)) continue;
            return { online: false, error: error.message };
          }
        }
        unconfirmed = false;
        acknowledgeEdits(state, queued.filter(op => outcomes[op.id] === 'applied'), true);
        for (const op of queued) {
          if (outcomes[op.id].startsWith('refused')) writeJson(join(dir, 'refused', `${op.id}.json`), { ...op, reason: outcomes[op.id] });
          rmSync(join(pendingDir, `${op.id}.json`), { force: true });
        }
        return { online: true, pushed: Boolean(changed), outcomes };
      }
      return { online: true, error: 'the team repository kept changing during this sync; the edits stay local and retry at the next step' };
    } finally {
      try {
        // Readers see the confirmed copy plus permitted pending edits, even after a failed push.
        if (unconfirmed) restoreTeamCopy(remoteBranch());
      } finally {
        unlock(lockDir);
      }
    }
  }

  // ---- edits ----

  function record(state, id) {
    const found = resolveId(state, id);
    if (!found || taskId.test(found)) throw new TeamRefusal(`No project ${id} in the team workspace. \`workspace.mjs project list\` names them.`);
    return state.get(found);
  }

  // Save one command's edits together: all are checked before any is kept, then one sync.
  function queue(input, targets = []) {
    const connection = config();
    if (!teamMode()) throw new TeamRefusal('This computer works locally. Connect a private team repository first with `workspace.mjs connect <url>`.');
    const sources = [...new Set([repo, ...targets])];
    if (!sources.every(allowed)) throw new TeamRefusal('Each repository needs local approval for this workspace.');
    const at = new Date().toISOString();
    const ops = (Array.isArray(input) ? input : [input]).map((op, seq) => ({ id: randomUUID(), at, seq, team: destination, sources, ...op }));
    const check = view();
    for (const full of ops) {
      // Setting a field that holds two versions is the choice between the versions shown.
      if (full.op === 'set' && !taskId.test(full.project)) {
        const covered = (check.get(resolveId(check, full.project))?.conflicts ?? []).filter((c) => under(c.keys, full.path));
        if (covered.length) full.resolves = covered.map(signature);
      }
      const outcome = replay(check, [full])[full.id];
      if (outcome === 'missing') throw new TeamRefusal('The team record no longer exists.');
      if (outcome.startsWith('refused')) throw new TeamRefusal(outcome.slice('refused: '.length));
    }
    if (!lock(edits)) throw new TeamRefusal('Another workspace edit is in progress. Retry in a moment.');
    try {
      if (!same(connection, config()) || !sources.every(allowed)) throw new TeamRefusal('The team connection changed. Check the workspace and retry.');
      for (const full of ops) writeJson(join(pendingDir, `${full.id}.json`), full);
    } finally {
      unlock(edits);
    }
    acknowledgeEdits(check, ops, false);
    const result = sync();
    const late = ops.map((op) => result.outcomes?.[op.id]).find((outcome) => outcome?.startsWith('refused'));
    if (late) {
      if (ops.some((op) => taskId.test(op.project?.id ?? op.project))) throw new TeamRefusal(late.slice('refused: '.length));
      return `Not shared: ${late.slice('refused: '.length)}`;
    }
    if (ops.some((op) => taskId.test(op.project?.id ?? op.project) && result.outcomes?.[op.id] === 'conflict')) {
      return 'Shared with a conflict. Read both versions with `workspace.mjs task show <id>`.';
    }
    return result.online && !result.error
      ? 'Saved and shared with the team.'
      : `Saved on this computer; it reaches the team at the next sync${result.error ? ` (${result.error})` : ''}.`;
  }

  // ---- connecting ----

  const isLocal = (url) => /^file:/i.test(url) || isAbsolute(url) || url.startsWith('.');

  // What an anonymous reader would use. Credentials, helpers, and the user's Git config stay out.
  function anonymousUrl(url) {
    if (/^git:\/\//i.test(url)) return url;
    const scp = /^[^/@:]+@([^/:]+):(.+)$/.exec(url);
    if (scp) return `https://${scp[1]}/${scp[2]}`;
    const web = /^(?:ssh|https?):\/\/(?:[^@/]+@)?([^/:]+)(?::(\d+))?\/(.+)$/i.exec(url);
    if (!web) return null;
    const port = /^http/i.test(url) && web[2] ? `:${web[2]}` : '';
    return `${/^http:/i.test(url) ? 'http' : 'https'}://${web[1]}${port}/${web[3]}`;
  }

  function readableByAnyone(url) {
    const anonymous = anonymousUrl(url);
    if (!anonymous) return { unknown: `Could not tell how to read ${url}.` };
    try {
      execFileSync('git', ['-c', 'credential.helper=', '-c', 'core.askPass=', 'ls-remote', anonymous], {
        stdio: ['ignore', 'pipe', 'pipe'], timeout: GIT_TIMEOUT, encoding: 'utf8',
        env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: '', SSH_ASKPASS: '', GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' },
      });
      return { public: true };
    } catch (error) {
      const text = `${error.stderr ?? ''}`;
      if (/could not read Username|Authentication failed|terminal prompts disabled|\b40[13]\b|access denied/i.test(text)) return { public: false };
      return { unknown: text.trim().split('\n').at(-1) || error.message };
    }
  }

  function connect(target, beforeSwitch, full = false) {
    // The full transfer builds a separate clone. Only its final swap holds the sync lock.
    if (full) return replaceConnection(target, beforeSwitch, true);
    return withSyncLock(() => replaceConnection(target, beforeSwitch, false));
  }

  function withSyncLock(action) {
    if (!lock(lockDir)) throw new TeamRefusal('A sync is running. Retry after it finishes.');
    try {
      recoverSwitch();
      return action();
    } finally {
      unlock(lockDir);
    }
  }

  function download() {
    if (!canRead()) throw new TeamRefusal('This checkout has no team workspace to download.');
    connect(destination, () => {
      if (!canRead()) throw new TeamRefusal('Workspace approval changed. The previous copy is intact.');
    }, true);
    return 'Downloaded the team workspace. Local edits are still on this computer.';
  }

  function switchConnection(next, temp, beforeSwitch) {
    if (!lock(edits)) throw new TeamRefusal('Another workspace edit is in progress.');
    try {
      beforeSwitch?.();
      if (temp) {
        if (statSync(backup, { throwIfNoEntry: false })) throw new TeamRefusal('A previous workspace backup needs attention.');
        const previous = Boolean(statSync(clone, { throwIfNoEntry: false }));
        writeJson(journal, { chosen: next.chosen, previous });
        if (previous) renameSync(clone, backup);
        renameSync(temp, clone);
      }
      writeJson(configFile, next);
    } catch (error) {
      recoverSwitch();
      throw error;
    } finally {
      unlock(edits);
    }
    // A failed cleanup is retried on the next read.
    try { recoverSwitch(); } catch {}
  }

  function activeLaunch() {
    const launch = join(dir, 'launch');
    if (!statSync(launch, { throwIfNoEntry: false })) return false;
    return readdirSync(launch).some((name) => {
      const file = join(launch, name);
      if (name.endsWith('.json')) return readJson(file, null)?.state !== 'lost';
      if (!name.endsWith('.lock')) return false;
      if (!lock(file)) return true;
      unlock(file);
      return false;
    });
  }

  function replaceConnection(target, beforeSwitch, full) {
    const now = new Date().toISOString();
    if (target === '--personal') {
      switchConnection({ mode: 'personal', chosen: now }, null, beforeSwitch);
      return `Disconnected workspace ${name}. Other connections are unchanged.`;
    }
    const url = isLocal(target) && !/^file:/i.test(target) ? resolve(target) : target;
    if (!isLocal(url)) {
      const probe = readableByAnyone(url);
      if (probe.public) throw new TeamRefusal(`${target} can be read without signing in. The team repository must be private; nothing was connected.`);
      if (probe.unknown) throw new TeamRefusal(`Could not confirm that ${target} is private: ${probe.unknown}. Nothing was connected; try again online.`);
    }
    let heads;
    try {
      heads = git(null, ['ls-remote', '--symref', url, 'HEAD', 'refs/heads/*']);
    } catch (error) {
      throw new TeamRefusal(`Could not read ${target} with this computer's Git credentials: ${error.message}`);
    }
    const head = /^ref: refs\/heads\/(\S+)\s+HEAD$/m.exec(heads)?.[1];
    const branches = [...heads.matchAll(/\srefs\/heads\/(\S+)$/gm)].map((match) => match[1]);
    const branch = full && initial?.remote === url ? initial.branch :
      head ?? (branches.includes('main') ? 'main' : branches[0]) ?? 'main';
    let count;
    const temp = `${clone}.${randomUUID().slice(0, 8)}`;
    try {
      // A manual transfer can take minutes even at normal throughput. Bound HTTP stalls instead.
      const transfer = full ? { timeout: 0, env: { GIT_HTTP_LOW_SPEED_LIMIT: '1', GIT_HTTP_LOW_SPEED_TIME: '30' } } : undefined;
      git(null, ['clone', '--quiet', '--no-checkout', url, temp], transfer);
      // Catch up on small team edits made while media was downloading.
      if (full && branches.length) git(temp, ['fetch', '--quiet', '--prune', 'origin'], transfer);
      if (branches.length) {
        git(temp, ['checkout', '--quiet', '-B', branch, `origin/${branch}`], transfer);
        if (readJson(join(temp, 'oner.json'), null)?.format !== FORMAT) {
          throw new TeamRefusal(`${target} already holds other files and no oner.json, so it is not a team workspace. Use an empty private repository.`);
        }
      }
      const state = load(temp);
      repair(state);
      count = projects(state).length;
      const install = () => {
        const previous = config();
        if (full) {
          if (!same(previous, initial)) throw new TeamRefusal('Workspace changed during download. The active copy is intact.');
          const active = previous?.remote === url && hasRemoteBranch();
          if (active && git(temp, ['merge-base', '--is-ancestor', active, 'HEAD'], { allowFail: true }) === null) {
            throw new TeamRefusal('Workspace updated during download. Retry the full transfer.');
          }
        }
        const connectionId = previous?.remote === url ? previous.connectionId : randomUUID();
        switchConnection({ mode: 'team', remote: url, branch, chosen: now, connectionId }, temp, beforeSwitch);
      };
      if (full) withSyncLock(install);
      else install();
    } finally {
      rmSync(temp, { recursive: true, force: true });
    }

    return `Connected to the team repository${branches.length ? `, ${count} project${count === 1 ? '' : 's'} so far` : ', which is empty; the first project you add starts it'}. ` +
      `Workspace ${name}. Matching projects supply rules automatically. Use workspace.mjs access to check this repository.`;
  }

  // ---- what an agent reads ----

  function projectsFor(state, repo) {
    if (!repo) return [];
    const key = repo.toLowerCase();
    return projects(state).sort((a, b) => a.id.localeCompare(b.id))
      .filter((record) => Object.keys(record.repos).some((r) => r.toLowerCase() === key));
  }
  const projectFor = (state, repo) => projectsFor(state, repo)[0] ?? null;
  // The key a project already holds for a repository, whatever the case of this spelling.
  const repoKeyIn = (record, repo) => Object.keys(record.repos).find((r) => r.toLowerCase() === repo.toLowerCase()) ?? repo;

  const roleIn = (record, repo) => Object.entries(record.repos).find(([r]) => r.toLowerCase() === repo.toLowerCase())?.[1].role ?? '';
  const appliesTo = (rule, role) => !rule.roles?.length || rule.roles.includes(role);
  const ruleHash = (rule) => sha(JSON.stringify(rule)).slice(0, 16);

  function mandatoryFor(record, role) {
    return Object.fromEntries(Object.entries(record.rules).filter(([, rule]) => rule.mandatory && appliesTo(rule, role)).map(([id, rule]) => [id, rule]));
  }

  // Mandatory rules that changed since this computer last acknowledged them for the project.
  // What this computer has seen of a project, per role, since each repository of a project
  // reads its own rules.
  const seenKey = (record, role) => teamMode() ? `${record.id}#${role}` : `rules:${approval}:${record.id}#${role}`;

  // The author has read the exact version they wrote. Readers see it only after publication.
  function acknowledgeEdits(check, ops, published) {
    const changes = ops.filter(op => op.op === 'set' && op.path[0] === 'rules');
    if (!changes.length) return;
    const seen = readJson(seenFile, {});
    for (const full of changes) {
      const project = resolveId(check, full.project);
      const rule = check.get(project)?.rules[full.path[1]];
      if (published && !same(rule, full.whole ?? full.value)) continue;
      const prefix = published ? `rules:${approval}:${project}#` : `${project}#`;
      for (const [key, entry] of Object.entries(seen.projects ?? {})) {
        if (!key.startsWith(prefix) || !entry.rules) continue;
        if (rule?.mandatory && appliesTo(rule, key.slice(prefix.length))) entry.rules[full.path[1]] = { hash: ruleHash(rule), rule };
        else delete entry.rules[full.path[1]];
      }
    }
    writeJson(seenFile, seen);
  }

  function ruleChanges(record, role) {
    const seen = readJson(seenFile, {}).projects?.[seenKey(record, role)];
    if (!seen) return [];
    const changes = [];
    const now = mandatoryFor(record, role);
    for (const [id, rule] of Object.entries(now)) {
      const before = seen.rules?.[id];
      if (!before) changes.push({ id, before: null, after: rule });
      else if (before.hash !== ruleHash(rule)) changes.push({ id, before: before.rule, after: rule });
    }
    for (const [id, before] of Object.entries(seen.rules ?? {})) {
      if (!now[id]) changes.push({ id, before: before.rule, after: null });
    }
    return changes;
  }

  function acknowledge(record, role, contextText) {
    const seen = readJson(seenFile, {});
    seen.projects ??= {};
    const rules = Object.fromEntries(Object.entries(mandatoryFor(record, role)).map(([id, rule]) => [id, { hash: ruleHash(rule), rule }]));
    const key = seenKey(record, role);
    seen.projects[key] = { ...(seen.projects[key] ?? {}), rules, ...(contextText === undefined ? {} : { context: contextText }) };
    writeJson(seenFile, seen);
  }

  function remember(key, contextText) {
    const seen = readJson(seenFile, {});
    seen.projects ??= {};
    seen.projects[key] = { ...(seen.projects[key] ?? {}), context: contextText };
    writeJson(seenFile, seen);
  }

  const describeRule = (rule) => `${rule.mandatory ? 'mandatory' : 'advice'}${rule.roles?.length ? `, for ${rule.roles.join(', ')}` : ''}${rule.when ? `, read when ${rule.when}` : ''}: ${rule.text}`;

  function context(state, repo, { compact = false, fullMandatory = false } = {}) {
    const owners = projectsFor(state, repo);
    if (owners.length > 1) {
      return {
        text: `Team workspace: this repository (${repo}) is in ${owners.length} projects: ${owners.map((o) => `${o.name} (${o.id})`).join(', ')}. ` +
          `Work here waits until the user says which one it belongs to; remove it from the others with \`workspace.mjs project repo <id> --repo ${repo} --remove\`.`,
        ambiguous: true,
      };
    }
    const record = owners[0];
    if (!record) {
      if (!teamMode()) return { text: 'Rules only. No project rules match this repository.' };
      return { text: `Team workspace: this repository (${repo}) is in no team project yet. Only on request, add it with \`workspace.mjs project add --name <name> --purpose "<one line>" [--role <role>]\`, or to a project with \`workspace.mjs project repo <id> [--role <role>]\`.` };
    }
    const role = roleIn(record, repo);
    const lines = [`Team project ${record.name} (${record.id})${compact ? '' : `: ${clip(record.purpose, 200)}`}`, `This repository: ${repo}${role ? `, role ${role}` : ''}`];
    const readOnly = !teamMode();
    lines.push(readOnly ? 'Rules only. Keep tasks and edits local.' : `Task home: Oner project ${projectKeys(name, destination)(record.id)}`);
    const uses = record.uses.slice(0, 10).map((id) => {
      const used = state.get(resolveId(state, id));
      return used ? `${used.name} (${used.id}): ${clip(used.purpose, 100)}` : `${id} (missing)`;
    });
    if (!compact && uses.length) lines.push(`Uses, for reference only, its rules do not apply here: ${uses.join('; ')}${record.uses.length > 10 ? `; ${record.uses.length - 10} more` : ''}`);
    const users = projects(state).filter((other) => other.uses.includes(record.id)).map((other) => other.id).sort();
    if (!compact && users.length) lines.push(`Used by ${users.length} project${users.length === 1 ? '' : 's'}: ${users.slice(0, 5).join(', ')}${users.length > 5 ? ', …' : ''}`);
    const applicable = Object.entries(record.rules).filter(([, rule]) => appliesTo(rule, role));
    const full = fullMandatory || compact;
    const required = full ? applicable.filter(([, rule]) => rule.mandatory) : [];
    const rules = compact ? required : full ? [...required, ...applicable.filter(([, rule]) => !rule.mandatory)] : applicable;
    const limit = readOnly ? rules.length : Math.max(20, required.length);
    if (rules.length) {
      lines.push('Rules for work here:');
      for (const [id, rule] of rules.slice(0, limit)) {
        const label = `- ${id} (${rule.mandatory ? 'mandatory' : 'advice'})`;
        const whole = readOnly || (full && rule.mandatory);
        if (readOnly && rule.when) {
          lines.push(`${label}, read when ${rule.when}: ${rule.text}`);
        } else if (rule.when) {
          lines.push(`${label}, read when ${whole ? rule.when : clip(rule.when, 120)}: \`workspace.mjs rule show ${record.id} ${id}\``);
        } else {
          lines.push(`${label}: ${whole ? rule.text : clip(rule.text, 300)}`);
        }
      }
      if (rules.length > limit) lines.push(`- ${rules.length - limit} more: \`workspace.mjs project show ${record.id}\``);
    }
    if (compact && (uses.length || users.length || rules.length !== applicable.length)) lines.push('Project details and advice: `workspace.mjs context`.');
    for (const conflict of record.conflicts ?? []) {
      lines.push(`Conflict in ${conflict.path}: ${conflict.versions.map((version) => JSON.stringify(version)).map((v) => clip(v, 120)).join(' versus ')}. Work on this project waits until the user picks one, set with \`workspace.mjs ${settle(record.id, conflict.keys)}\`.`);
    }
    return { text: lines.join('\n'), record, role };
  }

  function groupContext({ checkouts, limited }, checking) {
    const states = new Map();
    const results = [];
    const rows = checkouts.map(({ path, repo }) => {
      const grant = statusFor(store, repo);
      if (!grant.name) return { path, repo, owners: [], choices: grant.choices };
      const team = createTeam(store, repo, grant.name);
      if (!team.canRead()) return { path, repo, owners: [] };
      const scope = grant.name + '/' + grant.mode;
      if (!states.has(scope)) {
        results.push(team.sync({ timeout: HOOK_TIMEOUT, push: false }));
        states.set(scope, team.view());
      }
      return { path, repo, owners: projectsFor(states.get(scope), repo) };
    });
    const shared = states.size > 0;
    const result = results.find(item => !item.online || item.error);
    const first = rows[0]?.owners[0];
    const project = !limited && states.size === 1 && first && rows.every(({ owners }) => owners.length === 1 && owners[0].id === first.id) ? first : null;
    const lines = [project ? `Team project ${project.name} (${project.id})` : 'Choose a checkout for this task:'];
    for (const { path, repo, owners, choices } of rows.slice(0, 12)) {
      const labels = owners.slice(0, 3).map((owner) => {
        const role = clip(roleIn(owner, repo), 60);
        return project ? role : `${clip(owner.name, 80)} (${owner.id})${role ? `, ${role}` : ''}`;
      }).filter(Boolean);
      if (owners.length > 3) labels.push(`${owners.length - 3} more projects`);
      const unknown = choices ? chooseWorkspace(choices) : repo === undefined ? 'Project unchecked' : 'No team project';
      const label = labels.length ? labels.join('; ') : checking && !project ? unknown : '';
      lines.push(`- ${JSON.stringify(path)}${label ? ` (${label})` : ''}`);
    }
    if (rows.length > 12 || limited) lines.push('More checkouts may be available. Pass their paths with repeated `--root` flags.');
    if (result && !result.online && !result.busy) lines.push('Team workspace offline: using the last copy.');
    else if (result?.error) lines.push('Team workspace: the last sync reported an error. Read it with `workspace.mjs sync`.');
    lines.push(shared
      ? 'In the selected checkout, run `workspace.mjs context` for its rules. Only team access allows `--task <id>`.'
      : 'Open the checkout for this task. To resume an existing run there, use `run.mjs next`.');
    return lines.join('\n');
  }

  function taskSyncNotes(id) {
    const matches = (op) => op.project === id || op.project?.id === id;
    const out = [];
    if (pending().some(matches)) out.push(`Team task ${id} has unshared edits. Run \`workspace.mjs sync\` when Git is available.`);
    const refusedDir = join(dir, 'refused');
    if (!statSync(refusedDir, { throwIfNoEntry: false })?.isDirectory()) return out;
    for (const name of readdirSync(refusedDir).filter((file) => file.endsWith('.json'))) {
      const file = join(refusedDir, name);
      const op = readJson(file, null);
      if (op && op.team === config().remote && matches(op)) {
        out.push(`Team task ${id} has an edit that could not be shared: ${op.reason.replace(/^refused: /, '')} Review it, redo what still matters, then remove the local record at ${file}.`);
        break;
      }
    }
    return out;
  }

  function notes() {
    const waiting = pending().length;
    const out = waiting ? [`${waiting} team edit${waiting === 1 ? '' : 's'} saved on this computer and not yet shared; they retry at the next sync.`] : [];
    let refused = [];
    try {
      refused = readdirSync(join(dir, 'refused')).filter((name) => name.endsWith('.json'));
    } catch {}
    if (refused.length) {
      const first = readJson(join(dir, 'refused', refused[0]), {});
      out.push(`${refused.length} team edit${refused.length === 1 ? ' was' : 's were'} not shared, the first because ${first.reason?.replace(/^refused: /, '') ?? 'it failed a check'}. ` +
        `Tell the user, redo what still matters, then delete the files in ${join(dir, 'refused')}.`);
    }
    return out;
  }

  function taskProject(state, repo) {
    const owners = projectsFor(state, repo);
    if (owners.length !== 1) throw new TeamRefusal('Team tasks need a repository registered in exactly one project.');
    return owners[0];
  }

  function scopedTask(state, repo, id) {
    const project = taskProject(state, repo);
    const task = state.get(id);
    if (!taskId.test(id) || task?.project !== project.id || task.repo.toLowerCase() !== repo.toLowerCase()) {
      throw new TeamRefusal('No such team task in this repository. Use `workspace.mjs task list`.');
    }
    return { project, task };
  }

  function taskSeenFile(repo, id) {
    return join(dir, 'task-seen', `${sha(JSON.stringify([config().remote, repo.toLowerCase(), id]))}.json`);
  }

  function taskBoundary(state, repo, id, { gate = false, revision, peek = false, showRules = true } = {}) {
    const { project, task } = scopedTask(state, repo, id);
    const file = taskSeenFile(repo, id);
    const seen = readJson(file, null);
    const role = roleIn(project, repo);
    const rules = mandatoryFor(project, role);
    const currentRevision = sha(JSON.stringify(rules)).slice(0, 16);
    const lines = taskSummary(task);
    const plan = Object.fromEntries(['plan', 'requests', 'checks', 'decisions', 'blockers'].flatMap((section) =>
      Object.entries(task[section]).map(([key, value]) => [`${section}/${key}`, sha(JSON.stringify(value))])));
    const out = [];
    if (showRules && !seen && revision === undefined) {
      for (const [key, rule] of Object.entries(project.rules).filter(([, rule]) => appliesTo(rule, role)).slice(0, 20)) {
        out.push(rule.when ? `Rule ${key}: read when ${rule.when} with \`workspace.mjs rule show ${project.id} ${key}\`.` : describeRule(rule));
      }
    }
    const conflict = [
      ...(project.conflicts ?? []).map((item) => `Project conflict in ${item.path}: ${item.versions.map((value) => JSON.stringify(value)).join(' versus ')}.`),
      ...(task.conflicts ?? []).map((item) => `Task conflict in ${item.path}: ${item.versions.map((value) => JSON.stringify(value)).join(' versus ')}.`),
    ];
    const changed = seen ? [...new Set([...Object.keys(seen.rules), ...Object.keys(rules)])]
      .filter((key) => !same(seen.rules[key], rules[key])) : [];
    for (const key of changed) {
      out.push(`Mandatory rule ${key} changed for task ${id}:`);
      if (seen.rules[key]) out.push(`- ${describeRule(seen.rules[key])}`);
      if (rules[key]) out.push(`+ ${describeRule(rules[key])}`);
    }
    if (changed.length) out.push(`Review this task against the change, then run \`workspace.mjs rules --ack --task ${id} --revision ${currentRevision}\`.`);
    const blocked = conflict.length > 0 || changed.length > 0;
    if (revision !== undefined) {
      if (conflict.length || revision !== currentRevision || !seen) {
        throw new TeamRefusal(['Rules could not be acknowledged. Read the current task context first.', ...conflict, ...out].join('\n'));
      }
      writeJson(file, seen ? { ...seen, rules } : { rules, lines, plan });
      return { text: `Acknowledged mandatory rules for task ${id}.`, blocked: false };
    }
    let display = lines;
    if (gate && seen && !blocked) {
      const differences = [
        ...lines.filter((line) => !seen.lines.includes(line)).map((line) => `+ ${line}`),
        ...seen.lines.filter((line) => !lines.includes(line)).map((line) => `- ${line}`),
        ...[...new Set([...Object.keys(seen.plan), ...Object.keys(plan)])]
          .filter((key) => seen.plan[key] !== plan[key]).map((key) => `${plan[key] ? '+' : '-'} ${key}`),
      ];
      display = differences.length ? [`Team task ${id} changed. Read the updated record with \`workspace.mjs task show ${id}\`.`, ...differences.slice(0, 20)] : [];
    }
    if (!blocked && !peek) writeJson(file, { rules, lines, plan });
    return { text: [...display, ...conflict, ...out].join('\n'), blocked };
  }

  // ---- attempts ----
  //
  // One attempt works on a task at a time. A start, pause, release, or finish is pushed with a
  // normal push on top of the version just read, then read back from team Git; only that read
  // confirms it. An answer that does not come leaves nothing queued to land later, and a retry
  // reuses the attempt ID this computer saved before pushing, so a push that arrived is found.

  const launchFile = (id) => join(dir, 'launch', `${sha(JSON.stringify([config().remote, id])).slice(0, 24)}.json`);
  const launched = (id) => readJson(launchFile(id), null);
  const forget = (id) => rmSync(launchFile(id), { force: true });
  // A lost attempt stays recorded, so this computer's later edits of the task carry it and are refused.
  const lose = (id) => {
    const local = launched(id);
    if (local) writeJson(launchFile(id), { ...local, state: 'lost' });
  };
  const unreachable = (result) => (result.busy ? 'another team sync is running on this computer' : result.error ?? 'offline');

  function share(id, fields, holds) {
    const op = { id: randomUUID(), at: new Date().toISOString(), seq: 0, team: destination, sources: [repo], project: id, ...fields };
    const early = replay(view(), [op])[op.id];
    if (early === 'missing') throw new TeamRefusal('The team task no longer exists.');
    if (early.startsWith('refused')) throw new TeamRefusal(early.slice('refused: '.length));
    const result = sync({ extra: [op] });
    const outcome = result.outcomes?.[op.id];
    if (outcome?.startsWith('refused')) throw new TeamRefusal(outcome.slice('refused: '.length));
    const readback = result.pushed ? sync({ push: false }) : result;
    if (readback.busy || !readback.online || readback.error) return { confirmed: false, error: unreachable(readback) };
    const task = load(clone).get(id);
    return { confirmed: Boolean(task && holds(task)), task, error: 'team Git does not show the change' };
  }

  function fresh(repo, id, what) {
    const result = sync({ push: false });
    if (result.busy || !result.online || result.error) {
      throw new TeamRefusal(`Could not read team Git (${unreachable(result)}). ${what} needs team Git to confirm it, so nothing changed. Retry when Git is available.`);
    }
    return scopedTask(view(), repo, id).task;
  }

  // The handed-over commit is on the product's shared remote, not only in a checkout.
  function reaches(root, { branch, commit }) {
    try {
      git(root, ['fetch', '--quiet', '--no-tags', 'origin', `refs/heads/${branch}`]);
      git(root, ['merge-base', '--is-ancestor', commit, 'FETCH_HEAD']);
      return null;
    } catch (error) {
      return error.message;
    }
  }

  const holding = (attempt, state) => (task) => task.lifecycle?.attempt?.id === attempt && task.lifecycle.attempt.state === state;

  function start(repo, id, { executor, client, root, here = false, run } = {}) {
    if (!teamMode()) throw new TeamRefusal('Connect to the team workspace before starting a team task.');
    const guard = `${launchFile(id)}.lock`;
    if (!lock(guard)) throw new TeamRefusal(`Another start of task ${id} is running on this computer. Wait for it to end, then retry.`);
    try {
      const task = fresh(repo, id, 'A start');
      const current = task.lifecycle?.attempt;
      let local = launched(id);
      if (local && (local.attempt !== current?.id ? local.state !== 'claiming' : current.state !== 'running')) {
        forget(id);
        local = null;
      }
      if (local?.state === 'running') return { attempt: local.attempt, task, run: local.run, at: local.at, already: true };
      let verified;
      if (current?.state === 'paused' && current.handoff && local?.attempt !== current.id) {
        if (!root) throw new TeamRefusal('Run the start inside a checkout of the task repository, so it can reach the handed-over work.');
        const missing = reaches(root, current.handoff);
        if (missing) {
          throw new TeamRefusal(`This computer cannot reach commit ${current.handoff.commit} on ${current.handoff.branch} (${missing}). Nothing started. Ask whoever paused attempt ${current.id} to push it.`);
        }
        // A run starts from the handed-over work, not from an older copy of its branch.
        if (here && git(root, ['merge-base', '--is-ancestor', current.handoff.commit, 'HEAD'], { allowFail: true }) === null) {
          throw new TeamRefusal(`This checkout does not hold the handed-over commit ${current.handoff.commit}. Nothing started. ` +
            `Run \`git fetch origin ${current.handoff.branch}\` and switch to a branch at that commit, then retry.`);
        }
        verified = current.handoff.commit;
      }
      const attempt = local?.attempt ?? `a-${randomUUID().replace(/-/g, '').slice(0, 24)}`;
      writeJson(launchFile(id), { task: id, attempt, state: 'claiming', at: new Date().toISOString() });
      let shared;
      try {
        shared = share(id, { op: 'claim', attempt: { id: attempt, ...(executor ? { executor } : {}), ...(client ? { client } : {}) },
          from: current?.id ?? null, ...(verified ? { verified } : {}) }, holding(attempt, 'running'));
      } catch (error) {
        forget(id);
        throw error;
      }
      if (!shared.confirmed) {
        throw new TeamRefusal(`Team Git did not confirm the start (${shared.error}). Do not work on task ${id} yet. ` +
          `Retry \`workspace.mjs task start ${id}\`: it reuses attempt ${attempt} and finds it if the start arrived.`);
      }
      writeJson(launchFile(id), { task: id, attempt, state: 'running', at: new Date().toISOString(), ...(run ? { run } : {}) });
      return { attempt, task: shared.task };
    } finally {
      unlock(guard);
    }
  }

  // The commit the attempt now holding the task was handed, when it took over a pause.
  function handedTo(id) {
    const lifecycle = view().get(id)?.lifecycle;
    const from = lifecycle?.attempt?.from;
    return from ? lifecycle.history.find((attempt) => attempt.id === from)?.handoff : undefined;
  }

  // A run on this computer works under the attempt; one task never has two runs here.
  function bindRun(id, attempt, run) {
    const local = launched(id);
    if (local?.attempt === attempt && local.state === 'running') writeJson(launchFile(id), { ...local, run });
  }

  function owned(id, what) {
    const local = launched(id);
    if (local?.state !== 'running') {
      throw new TeamRefusal(`This computer holds no attempt on task ${id}. Only the computer whose attempt holds the task can ${what} it.`);
    }
    return local.attempt;
  }

  function settled(id, shared, attempt, what) {
    if (!shared.confirmed) {
      throw new TeamRefusal(`Team Git did not confirm the ${what} (${shared.error}). Attempt ${attempt} still holds task ${id}. Retry the same command.`);
    }
    forget(id);
    return shared.task;
  }

  function pause(repo, id, { root, branch, commit, noCode = false, next } = {}) {
    const attempt = owned(id, 'pause');
    const current = fresh(repo, id, 'A pause');
    // A retry after a lost answer reports the pause team Git already holds.
    if (current.lifecycle?.attempt?.id === attempt && current.lifecycle.attempt.state === 'paused') {
      forget(id);
      return { attempt, handoff: current.lifecycle.attempt.handoff, earlier: true, next: current.next };
    }
    let handoff;
    if (!noCode) {
      if (!root) throw new TeamRefusal('Run the pause inside the checkout that holds the work, or pass --no-code when nothing was written.');
      // .gitignore is left out: opening a run adds the run folder to it.
      if (!commit && git(root, ['status', '--porcelain', '--', '.', ':(exclude).gitignore'])) {
        throw new TeamRefusal(`Commit and push the work in this checkout first; a pause hands over only pushed commits. Attempt ${attempt} still holds task ${id}.`);
      }
      handoff = { branch: branch ?? git(root, ['rev-parse', '--abbrev-ref', 'HEAD']), commit: git(root, ['rev-parse', '--verify', `${commit ?? 'HEAD'}^{commit}`]) };
      const missing = reaches(root, handoff);
      if (missing) {
        throw new TeamRefusal(`Push ${handoff.branch} first: the shared remote does not hold ${handoff.commit} (${missing}). Attempt ${attempt} still holds task ${id}.`);
      }
    }
    if (next) checkText('The next action', next);
    let shared;
    try {
      shared = share(id, { op: 'pause', attempt, ...(handoff ? { handoff } : {}), ...(next ? { next } : {}) }, holding(attempt, 'paused'));
    } catch (error) {
      if (/no longer holds/.test(error.message)) lose(id);
      throw error;
    }
    const task = settled(id, shared, attempt, 'pause');
    return { attempt, handoff: task.lifecycle.attempt.handoff, asked: handoff };
  }

  function release(repo, id, attempt) {
    fresh(repo, id, 'A release');
    const shared = share(id, { op: 'release', attempt }, holding(attempt, 'released'));
    if (!shared.confirmed) throw new TeamRefusal(`Team Git did not confirm the release (${shared.error}). Retry the same command.`);
    if (launched(id)?.attempt === attempt) lose(id);
  }

  function finish(repo, id, { result, noAttempt = false } = {}) {
    const attempt = noAttempt ? null : owned(id, 'finish');
    fresh(repo, id, 'Finishing a task');
    let shared;
    try {
      shared = share(id, { op: 'finish', attempt, ...(result ? { result } : {}) }, (task) => task.lifecycle?.closed?.attempt === attempt);
    } catch (error) {
      if (attempt && /no longer holds/.test(error.message)) lose(id);
      throw error;
    }
    if (!attempt) {
      if (!shared.confirmed) throw new TeamRefusal(`Team Git did not confirm the finish (${shared.error}). Retry the same command.`);
      return shared.task;
    }
    return settled(id, shared, attempt, 'finish');
  }

  function archive(repo, id, reopen = false) {
    fresh(repo, id, reopen ? 'Reopening a task' : 'Archiving a task');
    const shared = share(id, { op: reopen ? 'reopen' : 'archive' }, (task) => (reopen ? !task.lifecycle?.closed : Boolean(task.lifecycle?.archived)));
    if (!shared.confirmed) throw new TeamRefusal(`Team Git did not confirm it (${shared.error}). Retry the same command.`);
    return shared.task;
  }

  // At session start, a run's start, and each step: refresh, then report what the agent must
  // see. Personal mode returns at once without touching the network.
  function boundary(repo, { gate = false, task, confirm = false, attempt, hook = false } = {}) {
    if (!teamMode() && task) throw new TeamRefusal('Connect to the team workspace before reading this task.');
    if (route?.choices) return { text: chooseWorkspace(route.choices), blocked: true };
    if (!canRead()) return { text: '', blocked: false };
    const result = sync(gate ? { timeout: STEP_TIMEOUT, push: teamMode() && pending().length > 0 } : { timeout: HOOK_TIMEOUT, push: false });
    if (!canRead()) throw new TeamRefusal('Access changed. Check permissions before continuing.');
    const state = view();
    const { text, record, role, ambiguous } = context(state, repo);
    const display = !gate && record
      ? context(state, repo, { compact: hook, fullMandatory: true }).text
      : text;
    const out = [];
    if (!result.online && !result.busy && !result.personal) out.push(`Team workspace offline${result.error ? ` (${result.error})` : ''}: using the last copy.`);
    else if (result.error) out.push(`Team workspace: ${result.error}.`);
    if (task) {
      if (confirm && (!result.online || result.error)) throw new TeamRefusal('Could not confirm the latest task in team Git. Retry online.');
      let held = attempt;
      if (attempt) {
        const current = state.get(task)?.lifecycle?.attempt;
        const local = launched(task);
        // A later attempt this computer started on the same task carries the run on.
        if (current?.state === 'running' && current.id !== attempt && local?.state === 'running' && local.attempt === current.id) held = current.id;
        // The run that finished the task still records its own completion.
        else if (confirm && current?.id === attempt && current.state === 'done') held = attempt;
        else if (current?.id !== attempt || current.state !== 'running') {
          if (local?.attempt === attempt) lose(task);
          throw new TeamRefusal(`Attempt ${attempt} no longer holds team task ${task}: ${taskStatus(state.get(task) ?? {})}. ` +
            'Stop work on this run and keep what it changed; `workspace.mjs task show` names who holds the task now.');
        }
      }
      const active = taskBoundary(state, repo, task, { gate, peek: confirm && !attempt, showRules: gate });
      const unshared = taskSyncNotes(task);
      if (confirm && unshared.length) throw new TeamRefusal(unshared.join('\n'));
      out.push(...unshared);
      return { ...active, attempt: held, text: [gate ? '' : display, active.text, ...out].filter(Boolean).join('\n') };
    }
    if (teamMode()) out.push(...notes());
    if (!record) return { text: [text, ...out].join('\n'), blocked: Boolean(ambiguous) };
    const history = readJson(seenFile, {});
    const key = seenKey(record, role);
    const previous = history.projects?.[`${record.id}#${role}`];
    if (!history.projects?.[key] && previous && !localEdits().some(op => op.project === record.id && op.path?.[0] === 'rules')) {
      history.projects[key] = previous;
      writeJson(seenFile, history);
    }
    const seen = history.projects?.[key];
    if (!seen?.rules) acknowledge(record, role, text);
    const changes = ruleChanges(record, role);
    const conflicts = record.conflicts ?? [];
    const blocked = changes.length > 0 || conflicts.length > 0;
    for (const change of changes) {
      if (!change.after) {
        out.push(`Mandatory rule ${change.id} of ${record.name} no longer applies:\n- ${describeRule(change.before)}`);
        continue;
      }
      out.push(change.before
        ? `Mandatory rule ${change.id} of ${record.name} changed:\n- ${describeRule(change.before)}\n+ ${describeRule(change.after)}`
        : `Mandatory rule ${change.id} of ${record.name} is new:\n+ ${describeRule(change.after)}`);
    }
    if (changes.length) out.push(`Review the current step against it before the next action, then run \`workspace.mjs rules --ack\`.`);
    let shown = display;
    if (gate && seen?.context && seen.context !== text && !blocked) {
      const before = new Set(seen.context.split('\n'));
      const after = new Set(text.split('\n'));
      const delta = [...[...after].filter((line) => !before.has(line)).map((line) => `+ ${line}`), ...[...before].filter((line) => !after.has(line)).map((line) => `- ${line}`)];
      shown = `Team records changed since the last step:\n${delta.slice(0, 20).join('\n')}`;
    } else if (gate && seen?.context === text && !blocked) {
      shown = '';
    }
    if (!blocked) remember(seenKey(record, role), text);
    return { text: [shown, ...out].filter(Boolean).join('\n'), blocked, conflicts: conflicts.length, changes: changes.length };
  }

  function ackRules(repo, task, revision) {
    if (task) {
      if (!revision) throw new TeamRefusal('Give --revision from the mandatory rule change shown for this task.');
      const result = sync({ push: false });
      if (!result.online || result.error) throw new TeamRefusal('Could not read the latest team rules. Retry online.');
      return taskBoundary(view(), repo, task, { revision }).text;
    }
    const state = view();
    const { text, record, role } = context(state, repo);
    if (!record) throw new TeamRefusal('This repository is in no team project.');
    acknowledge(record, role, text);
    return `Acknowledged the mandatory rules of ${record.name} for this computer.`;
  }

  // The one-time offer of a team repository, shown at the first session start.
  function offer() {
    if (config() || workspaceNames(store).some(n => connectionFor(store, n))) return '';
    writeJson(configFile, { mode: 'personal', offered: new Date().toISOString() });
    return 'Oner keeps runs on this computer and works offline. Tell the user once, in one sentence, that a team can share projects and rules through a private Git repository with `workspace.mjs connect <url>`, and that nothing personal is published. Do not repeat it.';
  }

  return {
    publishedProjects, choices: route?.choices, config, destination: destination && displayRemote(destination), teamMode, canRead, localEditCount: () => localEdits().length, connect, download, activeLaunch, hasLocalEdits: () => localEdits().length > 0, sync, view, pending, queue, record, context, groupContext, boundary, ackRules, offer, problems,
    projects, taskProject, taskBoundary, taskSyncNotes, refusal: (message) => new TeamRefusal(message),
    start, bindRun, launched, pause, release, finish, archive, handedTo,
    newId: (prefix) => `${prefix}-${randomUUID().replace(/-/g, '').slice(0, 10)}`,
    checkProjectText, checkRepo, canonical, allowed, describeRule, projectFor, roleIn, repoKeyIn,
  };
}

// The commands `workspace.mjs` passes on. `repo` is the current checkout's repository key.
export function teamCommand(store, command, args, { repo, normalize, root }) {
  const flags = Object.create(null);
  const rest = [];
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === '--full' && ['connect', 'sync'].includes(command)) flags.full = true;
    else if (['--mandatory', '--advice', '--remove', '--ack', '--hook', '--personal', '--all', '--no-code', '--no-attempt', '--checkout-paths'].includes(arg)) flags[arg.slice(2)] = true;
    else if (arg.startsWith('--')) {
      if (args[index + 1] === undefined) throw new TeamRefusal(`${arg} needs a value.`);
      (flags[arg.slice(2)] ??= []).push(args[index + 1]);
      index += 1;
    } else rest.push(arg);
  }
  const one = (name) => flags[name]?.at(-1);
  const here = () => {
    if (!repo) throw new TeamRefusal('Run this inside a checkout, or name the repository with --repo <url>.');
    return repo;
  };
  const repoArg = () => (one('repo') ? normalize(one('repo')) : here());
  const name = one('workspace') ?? 'default';
  if (flags.workspace && !['access', 'connect'].includes(command)) throw new TeamRefusal('The checkout selects the workspace. Check it with workspace.mjs access.');
  if (command === 'access') {
    if (rest.length > 1 || (rest[0] === 'list' && flags.origin) || Object.entries(flags).some(([key, values]) =>
      key !== 'origin' && (!(key === 'workspace' && ['team', 'rules'].includes(rest[0])) || values.length !== 1 || !values[0]))) {
      throw new TeamRefusal('Use access [list|status|personal|rules|team] with repeated --origin host/owner/repository or in a checkout.');
    }
    return accessCommand(store, repo, rest[0], one('workspace'), flags.origin);
  }
  const team = createTeam(store, repo, command === 'connect' ? name : undefined);
  const needsTeam = ['task', 'rule', 'project'].includes(command) || (command === 'context' && one('task') && root && !flags.root);
  if ((needsTeam && !team.teamMode()) || (command === 'rules' && !(flags.task ? team.teamMode() : team.canRead()))) {
    if (repo) team.checkRepo(repo);
    throw new TeamRefusal('This checkout works locally. Use workspace.mjs access team --workspace <name> only on request.');
  }
  switch (command) {
    case 'connect':
      if (rest.length !== (flags.personal ? 0 : 1) || (flags.personal && flags.full)) throw new TeamRefusal('Usage: workspace.mjs connect <private Git URL> [--full] | connect --personal');
      return `${team.connect(rest[0] ?? '--personal', undefined, flags.full)}\n`;
    case 'sync': {
      if (flags.full) return team.download() + '\n';
      const result = team.sync();
      if (result.personal) return 'This checkout works locally; there is nothing to sync.\n';
      if (result.busy) return 'Another sync on this computer is running; the edits wait for it.\n';
      if (!result.online) return `Offline: ${result.error}. ${team.pending().length} edit(s) wait on this computer.\n`;
      if (result.error) return `${result.error}\n`;
      const outcomes = Object.values(result.outcomes);
      const conflicts = outcomes.filter((o) => o === 'conflict').length;
      const refused = outcomes.filter((o) => o.startsWith('refused'));
      return `${result.pushed ? 'Shared' : 'Up to date'}${conflicts ? `, ${conflicts} edit(s) kept beside a different version` : ''}.\n${
        refused.map((o) => `Set aside, not shared: ${o.slice('refused: '.length)}\n`).join('')}`;
    }
    case 'context': {
      const roots = flags.root;
      const task = one('task');
      const grouped = roots || !root;
      const pathsOnly = flags['checkout-paths'];
      if (pathsOnly && !grouped) return `${relative(process.cwd(), root) || '.'}\0`;
      if (grouped && task) throw new TeamRefusal('Read a team task from its own checkout with `workspace.mjs context --task <id>`.');
      if (grouped) {
        const key = !pathsOnly && (team.config()?.mode === 'team' || statSync(join(store, 'teams'), { throwIfNoEntry: false })) ? normalize : null;
        const candidates = repositoryRoots(process.cwd(), roots, key, (path, remaining, ...args) =>
          git(path, args, { allowFail: true, timeout: Math.min(remaining, 500) }));
        if (pathsOnly) {
          return candidates.limited ? '' : candidates.checkouts.map(({ path }) => `${path}\0`).join('');
        }
        if (candidates.checkouts.length) {
          return `${team.groupContext(candidates, Boolean(key))}\n`;
        }
        if (roots) throw new TeamRefusal('No Git checkouts found in the supplied roots.');
        if (candidates.limited && !flags.hook) return 'No Git checkouts found in the scanned paths. Pass their paths with repeated `--root` flags.\n';
        if (flags.hook || team.teamMode()) return '';
      }
      if (team.choices) return chooseWorkspace(team.choices) + '\n';
      const offer = accessFor(store, repo) ? '' : team.offer();
      if (offer) return `${offer}\n`;
      if (!team.canRead()) return flags.hook ? '' : 'This checkout works locally; no team projects apply.\n';
      const { text } = team.boundary(repo, { task, hook: flags.hook });
      return text ? `${text}\n` : '';
    }
    case 'rules':
      if (!flags.ack) throw new TeamRefusal('Usage: workspace.mjs rules --ack');
      return `${team.ackRules(here(), one('task'), one('revision'))}\n`;
    case 'task':
      return taskCommand(team, rest, flags, repo, root);
    case 'project': {
      const [action, id, other] = rest;
      if (team.teamMode()) team.sync();
      const state = team.view();
      switch (action) {
        case 'list': {
          const rows = team.projects(state).sort((a, b) => a.name.localeCompare(b.name));
          return rows.length ? `${rows.map((r) => `${r.id}  ${r.name}  ${clip(r.purpose, 80)}`).join('\n')}\n` : 'No team projects yet.\n';
        }
        case 'show': {
          const record = team.record(state, id ?? '');
          const { shared, missing } = team.problems(state);
          const notes = [
            ...shared.filter((s) => s.ids.includes(record.id)).map((s) => `Repository ${s.repo} is also in ${s.ids.filter((x) => x !== record.id).join(', ')}.`),
            ...missing.filter((m) => m.from === record.id).map((m) => `It uses ${m.to}, which no project holds.`),
          ];
          return `${JSON.stringify(record, null, 2)}\n${notes.join('\n')}${notes.length ? '\n' : ''}`;
        }
        case 'add': {
          if (!one('name') || !one('purpose')) throw new TeamRefusal('Usage: workspace.mjs project add --name <name> --purpose "<one line>" [--role <role>] [--repo <url>]...');
          const repos = flags.repo ? flags.repo.map(normalize) : [here()];
          for (const r of repos) {
            team.checkRepo(r);
            const owner = team.projectFor(state, r);
            if (owner) throw new TeamRefusal(`${r} is already in project ${owner.name} (${owner.id}).`);
          }
          const project = team.canonical({
            id: team.newId('p'), name: one('name'), purpose: one('purpose'),
            repos: Object.fromEntries(repos.map((r) => [r, { role: one('role') ?? '' }])), uses: [], rules: {},
          });
          if (!repos.every(team.allowed)) throw new TeamRefusal('Each repository needs local approval for this workspace.');
          return `Project ${project.id}. ${team.queue({ op: 'create', project }, repos)}\n`;
        }
        case 'repo': {
          const record = team.record(state, id ?? '');
          const r = team.repoKeyIn(record, repoArg());
          team.checkRepo(r);
          const owner = team.projectFor(state, r);
          if (!flags.remove && owner && owner.id !== record.id) throw new TeamRefusal(`${r} is already in project ${owner.name} (${owner.id}). Remove it there first.`);
          const base = record.repos[r] ?? null;
          const value = flags.remove ? null : { role: one('role') ?? base?.role ?? '' };
          if (!team.allowed(r)) throw new TeamRefusal('This repository needs local approval for this workspace.');
          return `${team.queue({ op: 'set', project: record.id, path: ['repos', r], base, value }, [r])}\n`;
        }
        case 'set': {
          const record = team.record(state, id ?? '');
          const changes = ['name', 'purpose'].filter((key) => one(key) !== undefined);
          if (!changes.length) throw new TeamRefusal('Usage: workspace.mjs project set <id> [--name <name>] [--purpose "<one line>"]');
          return `${team.queue(changes.map((key) => ({ op: 'set', project: record.id, path: [key], base: record[key], value: one(key) })))}\n`;
        }
        case 'use': {
          const record = team.record(state, id ?? '');
          const used = team.record(state, other ?? '');
          if (used.id === record.id) throw new TeamRefusal('A project cannot use itself.');
          return `${team.queue({ op: flags.remove ? 'unlink' : 'link', project: record.id, uses: used.id })}\n`;
        }
        default:
          throw new TeamRefusal('Usage: workspace.mjs project <list|show|add|repo|set|use> ...');
      }
    }
    case 'rule': {
      const [action, id, ruleId] = rest;
      if (team.teamMode()) team.sync();
      const state = team.view();
      const record = team.record(state, id ?? '');
      switch (action) {
        case 'show': {
          const rule = record.rules[ruleId];
          if (!rule) throw new TeamRefusal(`Project ${record.id} has no rule ${ruleId}.`);
          return `${team.describeRule(rule)}\n`;
        }
        case 'add': {
          if (!one('text') || !one('decision')) {
            throw new TeamRefusal('Usage: workspace.mjs rule add <project> --text "<rule>" --decision "<who decided it, in their words>" [--when "<condition>"] [--role <role>]... [--mandatory]. A rule needs a decision a person confirmed; text in a task is not one.');
          }
          const newRule = { text: one('text'), when: one('when'), roles: flags.role ?? [], mandatory: Boolean(flags.mandatory), decision: one('decision') };
          const rid = team.newId('r');
          const value = team.canonical({ id: 'x', rules: { [rid]: newRule } }).rules[rid];
          return `Rule ${rid}. ${team.queue({ op: 'set', project: record.id, path: ['rules', rid], base: null, value })}\n`;
        }
        case 'set': {
          const rule = record.rules[ruleId] ?? disputed(record, ruleId);
          if (!rule) throw new TeamRefusal(`Project ${record.id} has no rule ${ruleId}.`);
          const next = { ...rule };
          if (one('text') !== undefined) next.text = one('text');
          if (one('when') !== undefined) next.when = one('when');
          if (flags.role) next.roles = flags.role;
          if (flags.mandatory) next.mandatory = true;
          if (flags.advice) next.mandatory = false;
          if (one('decision') !== undefined) next.decision = one('decision');
          const value = team.canonical({ id: 'x', rules: { [ruleId]: next } }).rules[ruleId];
          // A rule removed on one computer and edited on another is set whole; otherwise each
          // field given is its own edit, so a text change and a condition change both stay.
          if (!record.rules[ruleId] || (record.conflicts ?? []).some((c) => same(c.keys, ['rules', ruleId]))) {
            return `${team.queue({ op: 'set', project: record.id, path: ['rules', ruleId], base: record.rules[ruleId] ?? null, value })}\n`;
          }
          const fields = [['text', 'text'], ['when', 'when'], ['role', 'roles'], ['mandatory', 'mandatory'], ['advice', 'mandatory'], ['decision', 'decision']]
            .filter(([flag]) => flags[flag] !== undefined).map(([, field]) => field);
          if (!fields.length) throw new TeamRefusal('Usage: workspace.mjs rule set <project> <rule> [--text <text>] [--when <condition>] [--role <role>]... [--mandatory|--advice] [--decision <words>]');
          return `${team.queue([...new Set(fields)].map((field) => ({ op: 'set', project: record.id, path: ['rules', ruleId, field], base: rule[field] ?? null, value: value[field] ?? null, whole: value })))}\n`;
        }
        case 'remove': {
          const rule = record.rules[ruleId];
          if (!rule && !disputed(record, ruleId)) throw new TeamRefusal(`Project ${record.id} has no rule ${ruleId}.`);
          return `${team.queue({ op: 'set', project: record.id, path: ['rules', ruleId], base: rule ?? null, value: null })}\n`;
        }
        default:
          throw new TeamRefusal('Usage: workspace.mjs rule <show|add|set|remove> <project> ...');
      }
    }
    default:
      return null;
  }
}

// A rule one member removed while another edited it exists only as a version in its conflict.
function disputed(record, ruleId) {
  const conflict = record.conflicts?.find((c) => under(c.keys, ['rules', ruleId]));
  if (!conflict) return null;
  const field = conflict.keys[2];
  const version = conflict.versions.find((v) => v !== null && v !== undefined);
  return field ? { text: '', [field]: version } : { text: '', ...version };
}

// Whether a conflict sits at these keys or inside them. Keys are compared whole, since a
// repository key holds dots.
function under(keys, prefix) {
  return Array.isArray(keys) && keys.length >= prefix.length && prefix.every((key, index) => keys[index] === key);
}

const signature = (conflict) => JSON.stringify(conflict.versions);

// The command that sets a field holding two versions.
function settle(project, keys) {
  const [head, rule, field] = keys;
  if (head === 'repos') return `project repo ${project} --repo ${rule} --role <role> (or --remove)`;
  if (head === 'rules') return field ? `rule set ${project} ${rule} --${field === 'roles' ? 'role' : field} <value>` : `rule set ${project} ${rule} --text <text> (or rule remove ${project} ${rule})`;
  return `project set ${project} --${head} <value>`;
}
