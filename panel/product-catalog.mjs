import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstatSync } from 'node:fs';
import { join } from 'node:path';
import { createTeam, teamDir, workspaceNames } from '../skills/oneshot/team.mjs';
import { normalizeRemote } from '../skills/oneshot/workspace.mjs';
import { confirmed, revision, workspace } from './workspace.mjs';

export const pilot = 'visual-portfolio';
export const present = value => typeof value === 'string' && value.trim().length > 0;
const pilotName = 'Visual Portfolio';

function repositoryLink(title, role) {
  if (!/^[\w.-]+(?::\d+)?(?:\/[\w.+-]+)+$/.test(title) || title.split('/').some(part => part === '.' || part === '..')) return [];
  const url = `https://${title}`;
  return URL.canParse(url) ? [{ title, url, ...(present(role) && { role }) }] : [];
}

export function trackedProductFile(folder, path) {
  const entry = execFileSync('git', ['--no-optional-locks', 'ls-tree', 'HEAD', '--', path], {
    cwd: folder, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'],
  });
  return /^100(?:644|755) blob /.test(entry);
}

function sharedFolder(dir, branch) {
  const repo = join(dir, 'repo');
  const folder = join(repo, 'products');
  if (![dir, repo, folder].every(path => lstatSync(path, { throwIfNoEntry: false })?.isDirectory())) return null;
  if (!lstatSync(join(folder, 'catalog.json'), { throwIfNoEntry: false })?.isFile()) return null;
  return confirmed(dir, branch, true) && trackedProductFile(folder, 'catalog.json') ? folder : false;
}

function teamProjects(root, name) {
  const dir = teamDir(root, name);
  const switching = join(dir, 'switch.json');
  if (lstatSync(switching, { throwIfNoEntry: false })) throw new Error('Workspace is switching.');
  const team = createTeam(root, null, name);
  const config = team.config();
  if (config?.mode !== 'team') return null;
  const state = team.view();
  const entries = team.projects(state).filter(project => present(project.name));
  const remote = normalizeRemote(config.remote.split(/[?#]/)[0]);
  const scope = createHash('sha256').update(JSON.stringify([name, remote])).digest('hex');
  const scoped = id => `team:${scope}:${id}`;
  const ids = new Map(entries.flatMap(({ id, aliases = [] }) => [id, ...aliases].map(key => [key, scoped(id)])));
  const projects = entries.map(({ id, name: title, purpose, repos, uses }) => {
    const links = Object.entries(repos).flatMap(([key, { role }]) => repositoryLink(key, role));
    const related = uses.flatMap(key => ids.has(key) && key !== id ? [ids.get(key)] : []);
    return { id: ids.get(id), name: title, workspace: name,
      ...(present(purpose) && { description: purpose }), ...(links.length && { links }),
      ...(related.length && { related }) };
  });
  const shared = name === 'default' ? sharedFolder(dir, config.branch) : null;
  if (lstatSync(switching, { throwIfNoEntry: false }) || JSON.stringify(team.config()) !== JSON.stringify(config)) {
    throw new Error('Workspace changed during read.');
  }
  projects.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  const aliases = [...ids].filter(([key, id]) => id !== scoped(key)).map(([key, id]) => [scoped(key), id]);
  return { projects, ids, aliases, shared, version: revision(name, config) };
}

export function productCatalog(root, imported, activity) {
  let incomplete = false;
  let names;
  try {
    names = workspaceNames(root);
  } catch {
    names = [];
    incomplete = true;
  }
  let defaultProjects = new Map(), shared;
  const projectAliases = new Map();
  const versions = new Map();
  const team = names.flatMap(name => {
    try {
      const catalog = teamProjects(root, name);
      if (!catalog) return [];
      versions.set(name, catalog.version);
      if (name === 'default') {
        defaultProjects = catalog.ids;
        shared = catalog.shared;
      }
      for (const [key, id] of catalog.aliases) projectAliases.set(key, id);
      return catalog.projects;
    } catch {
      incomplete = true;
      return [];
    }
  });
  const origin = present(imported?.origin) ? normalizeRemote(imported.origin).toLowerCase() : null;
  const byOrigin = origin ? team.filter(p => p.links?.some(link => link.title.toLowerCase() === origin)) : [];
  const name = present(imported?.name) ? imported.name.trim() : pilotName;
  const matches = origin ? byOrigin : team.filter(p => p.name.trim().toLowerCase() === name.toLowerCase());
  const match = !incomplete && matches.length === 1 && matches[0].workspace === 'default' ? matches[0] : null;
  const projects = [{ id: 'personal', name: 'Personal' }, ...(!match ? [{ id: pilot, name: pilotName }] : []), ...team];
  const pilotProject = match?.id ?? pilot;
  const target = activity === pilot ? pilotProject : projectAliases.get(activity) ?? activity;
  const selected = team.find(p => p.id === target);
  if (selected) {
    try {
      const tasks = workspace(selected.id.split(':').at(-1), selected.workspace, versions.get(selected.workspace))?.tasks;
      if (tasks) selected.tasks = tasks.flatMap(({ goal, status }) => present(goal) ? [{ title: goal, status }] : []);
    } catch {
      incomplete = true;
    }
  }
  return { projects, defaultProjects, projectAliases, pilotProject, incomplete, shared };
}
