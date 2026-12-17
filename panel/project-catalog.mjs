import { lstatSync } from 'node:fs';
import { join } from 'node:path';
import { projectKeys } from '../skills/oneshot/repo-context.mjs';
import { createTeam, teamDir, workspaceNames } from '../skills/oneshot/team.mjs';
import { confirmedHead, fetchedHead, revision, workspace, writerKey } from './workspace.mjs';
import { present, workFolder } from './project-storage.mjs';

const scopedProject = /^team:([a-f0-9]{64}):p-[a-f0-9]{10}$/;
export const validScope = /^[a-f0-9]{64}$/;
export const projectScope = id => typeof id === 'string' ? scopedProject.exec(id)?.[1] : undefined;

function repositoryLink(title, role) {
  if (!/^[\w.-]+(?::\d+)?(?:\/[\w.+-]+)+$/.test(title) || title.split('/').some(part => part === '.' || part === '..')) return [];
  const url = `https://${title}`;
  return URL.canParse(url) ? [{ title, url, ...(present(role) && { role }) }] : [];
}

function teamConnection(root, name) {
  const dir = teamDir(root, name);
  const switching = join(dir, 'switch.json');
  if (lstatSync(switching, { throwIfNoEntry: false })) throw new Error('Workspace is switching.');
  const team = createTeam(root, null, name);
  const config = team.config();
  if (config?.mode !== 'team') return null;
  const scoped = projectKeys(name, config.remote);
  const scope = scoped('').split(':')[1];
  const version = revision(name, config);
  const current = () => !lstatSync(switching, { throwIfNoEntry: false }) && revision(name, team.config()) === version;
  const checkedHead = () => current() && confirmedHead(dir, config.branch, true);
  const repo = join(dir, 'repo');
  const syncing = () => Boolean(lstatSync(join(dir, 'sync.lock'), { throwIfNoEntry: false }));
  const readHead = () => current() && (syncing() ? fetchedHead(repo, config) : checkedHead());
  if (![dir, repo].every(path => lstatSync(path, { throwIfNoEntry: false })?.isDirectory())) {
    throw new Error('Workspace copy is unavailable.');
  }
  return { name, scope, version, writerKey: writerKey(name, config), scoped, team, repo, current, checkedHead, readHead, syncing, folder: workFolder(repo) };
}

export function teamConnections(root, warnings = []) {
  const connections = new Map();
  const unavailable = [];
  for (const name of workspaceNames(root)) {
    try {
      const connection = teamConnection(root, name);
      if (connection) connections.set(connection.scope, connection);
    } catch {
      unavailable.push(name);
    }
  }
  const label = name => connections.size + unavailable.length > 1 ? 'workspace ' + name : 'the team workspace';
  for (const connection of connections.values()) connection.label = label(connection.name);
  for (const name of unavailable) warnings.push(`Could not open ${label(name)}. Check the connection and reload.`);
  return connections;
}

export function teamProjects(connection, activity, head) {
  const { scoped, scope, name, version, team, current } = connection;
  const entries = team.projects(head || connection.syncing() ? team.publishedProjects(head) : team.view()).filter(project => present(project.name));
  const ids = new Map(entries.flatMap(({ id, aliases = [] }) => [id, ...aliases].map(key => [key, scoped(id)])));
  const projects = entries.map(({ id, name: title, purpose, repos, uses }) => {
    const links = Object.entries(repos).flatMap(([key, { role }]) => repositoryLink(key, role));
    const related = uses.flatMap(key => ids.has(key) && ids.get(id) !== ids.get(key) ? [ids.get(key)] : []);
    const writable = Object.keys(repos).some(team.allowed);
    return { id: scoped(id), name: title, workspace: name, scope, ...(writable && { shared: true }),
      ...(present(purpose) && { description: purpose }), ...(links.length && { links }),
      ...(related.length && { related }) };
  });
  if (!current()) throw new Error('Workspace changed during read.');
  projects.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  const aliases = [...ids].filter(([key, id]) => id !== scoped(key)).map(([key, id]) => [scoped(key), id]);
  const currentId = aliases.find(([id]) => id === activity)?.[1] ?? activity;
  const selected = projects.find(p => p.id === currentId);
  if (selected) {
    const tasks = workspace(selected.id.split(':').at(-1), name, version)?.tasks;
    if (tasks) selected.tasks = tasks.flatMap(({ goal, status }) => present(goal) ? [{ title: goal, status }] : []);
  }
  return { projects, ids, aliases };
}
