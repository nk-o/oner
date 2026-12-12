import { execFileSync } from 'node:child_process';
import { lstatSync, readFileSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { onerHome } from '../skills/oneshot/oner-home.mjs';
import { createTeam } from '../skills/oneshot/team.mjs';
import { taskId, taskStatus } from '../skills/oneshot/team-tasks.mjs';
import { normalizeRemote, store } from '../skills/oneshot/workspace.mjs';

// The CLI migrates the default store. A panel read must leave both locations alone.
function workspaceRoot() {
  if (process.env.ONER_WORKSPACE !== undefined || process.env.XDG_DATA_HOME) return store();
  const legacy = join(homedir(), '.local', 'share', 'oner', 'workspace');
  const current = join(onerHome(), 'workspace');
  if (!lstatSync(legacy, { throwIfNoEntry: false })) return current;
  if (!lstatSync(current, { throwIfNoEntry: false })) return legacy;
  if (realpathSync(legacy) !== realpathSync(current)) throw new Error('Conflicting workspace locations');
  return current;
}

function localRuns(root) {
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
      const { state, repo, branch, status, updated } = JSON.parse(readFileSync(join(dir, entry.name, 'task.json'), 'utf8'));
      if (state === 'open') runs.push({ repo: repository(repo), branch, status: status.split(':')[0], updated });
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
function confirmed(root, branch) {
  if (statSync(join(root, 'team', 'sync.lock'), { throwIfNoEntry: false })) return false;
  const git = (...args) => execFileSync('git', ['--no-optional-locks', ...args], {
    cwd: join(root, 'team', 'repo'), encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'],
  }).trim();
  try {
    const [head, remote] = git('rev-parse', 'HEAD', 'refs/remotes/origin/' + branch).split('\n');
    return head === remote && !git('status', '--porcelain');
  } catch {
    return false;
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

function teamView(root, id) {
  const team = createTeam(root);
  const config = team.config();
  if (config?.mode !== 'team') return null;
  const state = team.view();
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

export function workspace(project = null) {
  const root = workspaceRoot();
  if (lstatSync(root, { throwIfNoEntry: false })?.isSymbolicLink()) realpathSync(root);
  if (project !== null) return teamView(root, project);
  const result = { path: root.startsWith(homedir() + '/') ? '~' + root.slice(homedir().length) : root, ...localRuns(root) };
  try {
    result.team = teamView(root, null);
  } catch {
    result.team = { error: true };
  }
  return result;
}
