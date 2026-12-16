import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { lstatSync, readFileSync, readdirSync, readlinkSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { onerHome } from '../skills/oneshot/oner-home.mjs';
import { changeAccess, createTeam, permissions, teamDir, TeamRefusal, workspaceNames } from '../skills/oneshot/team.mjs';
import { taskId, taskStatus } from '../skills/oneshot/team-tasks.mjs';
import { normalizeRemote, store } from '../skills/oneshot/workspace.mjs';

export function workspaceOverride() {
  if (process.env.ONER_WORKSPACE !== undefined || process.env.XDG_DATA_HOME) return store();
}

// The CLI migrates the default store. A panel read must leave both locations alone.
export function workspaceRoot() {
  const override = workspaceOverride();
  if (override) return override;
  const legacy = join(homedir(), '.local', 'share', 'oner', 'workspace');
  const current = join(onerHome(), 'workspace');
  if (!lstatSync(legacy, { throwIfNoEntry: false })) return current;
  if (!lstatSync(current, { throwIfNoEntry: false })) return legacy;
  if (realpathSync(legacy) !== realpathSync(current)) throw new Error('Conflicting workspace locations');
  return current;
}

function localRuns(root, byLog) {
  const dir = join(root, 'tasks');
  const runs = [];
  let incomplete = false;
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch (error) {
    return { runs, incomplete: error.code !== 'ENOENT' };
  }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    try {
      const { state, repo, branch, status, updated, attempts } = JSON.parse(readFileSync(join(dir, entry.name, 'task.json'), 'utf8'));
      if (state !== 'open') continue;
      const run = { repo: repository(repo), branch, status: status.split(':')[0], updated };
      runs.push(run);
      for (const attempt of attempts ?? []) {
        if (attempt.log) byLog.set(attempt.log, run);
      }
    } catch (error) {
      if (error.code !== 'ENOENT') incomplete = true;
    }
  }
  runs.sort((a, b) => String(b.updated ?? '').localeCompare(a.updated ?? ''));
  return { runs, incomplete };
}

function repository(key) {
  return /^[\w.-]+(?:\/[\w.-]+)+$/.test(key) ? key : 'Local repository';
}

// A failed sync can leave an attempt in the index, working tree or a local commit.
export function confirmedHead(root, branch, requireBranch = false) {
  if (statSync(join(root, 'sync.lock'), { throwIfNoEntry: false })) return false;
  const git = (...args) => execFileSync('git', ['--no-optional-locks', ...args], {
    cwd: join(root, 'repo'), encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'],
  }).trim();
  try {
    if (requireBranch && git('branch', '--show-current') !== branch) return false;
    const [head, remote] = git('rev-parse', 'HEAD', 'refs/remotes/origin/' + branch).split('\n');
    return head === remote && !git('status', '--porcelain') ? head : null;
  } catch {
    return false;
  }
}

export function confirmed(root, branch, requireBranch = false) {
  return Boolean(confirmedHead(root, branch, requireBranch));
}

export function fetchedHead(repo, { branch, remote }) {
  const git = (...args) => execFileSync('git', ['--no-optional-locks', ...args], {
    cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'],
  }).trim();
  try {
    const url = git('remote', 'get-url', '--all', 'origin');
    if (url !== remote && (!remote.startsWith('/') || url !== pathToFileURL(remote).href)) return null;
    return git('rev-parse', '--verify', 'refs/remotes/origin/' + branch);
  } catch {
    return null;
  }
}

function projectDetails(state, project, root, branch) {
  const repos = Object.entries(project.repos).map(([key, { role }]) => ({ repo: repository(key), role }));
  const roles = new Set(repos.map((r) => r.role));
  const rules = Object.values(project.rules).flatMap(({ text, mandatory, when, roles: scope }) => {
    const applies = scope?.filter((role) => roles.has(role));
    return scope && !applies.length ? [] : [{ text, mandatory, when, roles: applies }];
  });
  const keys = new Set(Object.keys(project.repos).map((key) => key.toLowerCase()));
  const tasks = [...state.values()].filter((t) => taskId.test(t.id) && t.project === project.id && keys.has(t.repo.toLowerCase()));
  return {
    purpose: project.purpose, repos, rules,
    tasks: !confirmed(root, branch) ? null : tasks.filter((t) => !t.lifecycle?.closed && !t.lifecycle?.archived).map((task) => ({
      repo: repository(task.repo), goal: task.goal, next: task.next, status: taskStatus(task).split(',')[0],
    })),
  };
}

function workspacePathWhileOffline(path) {
  const suffix = [];
  const visited = new Set();
  for (let entry = path; !visited.has(entry);) {
    visited.add(entry);
    try { return join(realpathSync(entry), ...suffix); } catch (error) {
      if (error.code !== 'ENOENT') return path;
    }
    const parent = dirname(entry);
    if (parent === entry) break;
    if (lstatSync(entry, { throwIfNoEntry: false })?.isSymbolicLink()) {
      entry = resolve(parent, readlinkSync(entry));
    } else {
      suffix.unshift(basename(entry));
      entry = parent;
    }
  }
  return path;
}

export function projectKeys(name, url) {
  const address = url.split(/[?#]/)[0];
  const path = address.replace(/^file:\/\//i, '');
  const remote = normalizeRemote(isAbsolute(path) ? workspacePathWhileOffline(path) : address);
  const scope = createHash('sha256').update(JSON.stringify([name, remote])).digest('hex');
  return id => `team:${scope}:${id}`;
}

function teamView(root, id, name, version, byLog) {
  const team = createTeam(root, null, name);
  const config = team.config();
  if (config?.mode !== 'team') return null;
  if (version && version !== revision(name, config)) throw new Error('Workspace changed during read.');
  const state = team.view();
  const result = projectView(team, teamDir(root, name), id, config, state);
  if (JSON.stringify(team.config()) !== JSON.stringify(config)) throw new Error('Workspace changed during read.');
  if (id === null) {
    const key = projectKeys(name, config.remote);
    for (const project of result.projects) {
      if (project.name.trim()) project.key = key(project.id);
    }
    if (byLog.size) {
      for (const task of state.values()) {
        if (!taskId.test(task.id) || task.lifecycle?.attempt?.state !== 'running') continue;
        const project = state.get(task.project);
        if (!project?.name?.trim() || !Object.hasOwn(project.repos, team.repoKeyIn(project, task.repo))) continue;
        try {
          const launch = team.launched(task.id);
          const run = byLog.get(launch?.run);
          if (run && launch.state === 'running' && launch.attempt === task.lifecycle.attempt.id && team.allowed(task.repo)) {
            run.project = key(task.project);
          }
        } catch {
          // A broken local launch or permission file must not hide the rest of the workspace.
          continue;
        }
      }
    }
  }
  return result;
}

function projectView(team, root, id, config, state) {
  const projects = team.projects(state);
  if (id !== null) {
    const project = projects.find((p) => p.id === id);
    return project ? projectDetails(state, project, root, config.branch) : null;
  }
  return {
    repository: repository(normalizeRemote(config.remote.split(/[?#]/)[0])),
    pending: team.pending().length,
    projects: projects.map(({ id, name, repos, conflicts }) => ({
      id, name, repositories: Object.keys(repos).length, conflicts: conflicts?.length ?? 0,
    })).sort((a, b) => a.name.localeCompare(b.name)),
  };
}

export function workspace(project = null, name = 'default', version) {
  const root = workspaceRoot();
  if (lstatSync(root, { throwIfNoEntry: false })?.isSymbolicLink()) realpathSync(root);
  if (project !== null) return teamView(root, project, name, version);
  const byLog = new Map();
  const result = { path: root.startsWith(homedir() + '/') ? '~' + root.slice(homedir().length) : root, ...localRuns(root, byLog) };
  try {
    result.connections = connections(root);
    result.team = name === '' ? null : teamView(root, null, name, undefined, byLog);
    if (result.team) result.version = result.connections.find(item => item.name === name)?.version;
  } catch {
    result.team = { error: true };
  }
  return result;
}

export function revision(name, config) {
  return createHash('sha256').update(JSON.stringify([name, config])).digest('hex');
}

export function writerKey(name, { remote, branch, connectionId }) {
  return revision(name, [remote, branch, connectionId]);
}

function connections(root) {
  return workspaceNames(root).map(name => {
    try {
      const team = createTeam(root, null, name);
      const config = team.config();
      return { name, version: revision(name, config), destination: config?.mode === 'team' ? team.destination : null };
    } catch {
      return { name, error: true };
    }
  });
}

export function connection(name = 'default') {
  const root = workspaceRoot();
  const team = createTeam(root, null, name);
  const config = team.config();
  const result = { name, version: revision(name, config), connections: connections(root), repository: null };
  if (config?.mode !== 'team') return result;
  return { ...result, repository: repository(normalizeRemote(config.remote.split(/[?#]/)[0])), pending: team.pending().length };
}

function gitAddress(url) {
  if (typeof url !== 'string' || url.length > 1024 || /[\s\\?#%]/.test(url)) return false;
  const match = /^(?:https:\/\/|ssh:\/\/(?:git@)?)([\w.-]+)(?::\d+)?\/(.+)$/.exec(url)
    ?? /^git@([\w.-]+):(.+)$/.exec(url);
  return match && match[1].split('.').every((part) => /^[a-z0-9][a-z0-9-]*$/i.test(part))
    && match[2].split('/').every((part) => /^[\w][\w.-]*$/.test(part));
}

export function changeConnection(body) {
  if (!body || (body.personal !== true && !gitAddress(body.url)) || (body.personal === true && body.url !== undefined)) {
    return { error: 'Enter an HTTPS or SSH Git address without passwords, tokens or query parameters.' };
  }
  const root = workspaceRoot();
  const name = body.name ?? 'default';
  if (typeof name !== 'string' || !/^[a-z][a-z0-9-]{0,39}$/.test(name)) return { error: 'Use a lowercase workspace name with letters, digits and hyphens.' };
  const team = createTeam(root, null, name);
  const version = body.create === true ? revision(name, null) : body.version;
  const stale = 'The connection changed. Reload before switching.';
  if (version !== connection(name).version) return { error: stale };
  let error;
  try {
    team.connect(body.personal ? '--personal' : body.url, () => {
      const current = connection(name);
      const folder = teamDir(root, name);
      const repo = join(folder, 'repo');
      if (version !== current.version) error = stale;
      else if (current.pending) error = 'Sync pending edits before switching workspaces.';
      else if (team.hasLocalEdits()) error = 'This workspace has unshared edits. Check repository access and sync before switching.';
      else if (team.activeLaunch()) {
        error = 'Retry unconfirmed task starts, then pause or finish active team tasks before switching workspaces.';
      } else if (statSync(repo, { throwIfNoEntry: false })) {
        const git = (...args) => execFileSync('git', ['--no-optional-locks', ...args], {
          cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'],
        }).trim();
        const refs = git('branch', '--show-current') ? [] : ['HEAD'];
        if (git('status', '--porcelain', '--ignored') || git('rev-list', '--max-count=1', ...refs, '--all', '--not', '--remotes=origin')) error = 'Share or back up local Git changes before switching workspaces.';
      }
      if (error) throw new Error(error);
    });
  } catch {
    return { error: error ?? 'Could not switch. Check that the repository is private, empty or an Oner workspace, Git has access and no sync is running.' };
  }
  return connection(name);
}

export function repositoryPermissions(body) {
  const root = workspaceRoot();
  try {
    const { lookup, origins, name, mode, version } = body;
    const snapshot = permissions(root, lookup);
    if (origins === undefined) return snapshot;
    const available = new Set(snapshot.repositories.map(row => row.origin));
    if (version !== snapshot.version || !Array.isArray(origins) || !origins.every(key => available.has(key)) ||
        !snapshot.workspaces.some(workspace => workspace.name === name)) {
      return { error: 'Permissions or projects changed. Reload and select the repositories again.' };
    }
    changeAccess(root, origins, mode, name, version, lookup);
    return permissions(root, lookup);
  } catch (error) {
    return { error: error instanceof TeamRefusal ? error.message : 'Could not verify access. Reload permissions.' };
  }
}
