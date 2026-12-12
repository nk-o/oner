import { homedir } from 'node:os';
import { createTeam } from '../skills/oneshot/team.mjs';
import { taskId, taskStatus } from '../skills/oneshot/team-tasks.mjs';
import { normalizeRemote, store, tasks } from '../skills/oneshot/workspace.mjs';

function repository(key) {
  return /^[\w.-]+(?:\/[\w.-]+)+$/.test(key) ? key : 'Local repository';
}

function projectDetails(state, project) {
  const repos = Object.entries(project.repos).map(([key, { role }]) => ({ repo: repository(key), role }));
  const roles = new Set(repos.map((r) => r.role));
  const rules = Object.values(project.rules).flatMap(({ text, mandatory, when, roles: scope }) => {
    const applies = scope?.filter((role) => roles.has(role));
    return scope && !applies.length ? [] : [{ text, mandatory, when, roles: applies }];
  });
  const keys = new Set(Object.keys(project.repos).map((key) => key.toLowerCase()));
  const open = [...state.values()].filter((t) => taskId.test(t.id) && t.project === project.id &&
    keys.has(t.repo.toLowerCase()) && !t.lifecycle?.closed && !t.lifecycle?.archived);
  return {
    purpose: project.purpose, repos, rules,
    tasks: open.map((task) => ({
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
    return project ? projectDetails(state, project) : null;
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
  const root = store();
  if (project !== null) return teamView(root, project);
  const result = { path: root.startsWith(homedir() + '/') ? '~' + root.slice(homedir().length) : root };
  try {
    result.runs = tasks().filter((t) => t.state === 'open')
      .sort((a, b) => String(b.updated).localeCompare(String(a.updated)))
      .map(({ repo, branch, status, updated }) => ({ repo: repository(repo), branch, status: status.split(':')[0], updated }));
  } catch {
    result.runs = null;
  }
  try {
    result.team = teamView(root, null);
  } catch {
    result.team = { error: true };
  }
  return result;
}
