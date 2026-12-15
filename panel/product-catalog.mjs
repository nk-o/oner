import { createHash } from 'node:crypto';
import { lstatSync } from 'node:fs';
import { join } from 'node:path';
import { createTeam, teamDir, workspaceNames } from '../skills/oneshot/team.mjs';
import { taskId } from '../skills/oneshot/team-tasks.mjs';
import { normalizeRemote } from '../skills/oneshot/workspace.mjs';
import { workspace } from './workspace.mjs';

export const pilot = 'visual-portfolio';
export const present = value => typeof value === 'string' && value.trim().length > 0;
const pilotName = 'Visual Portfolio';

function repositoryLink(title, role) {
  if (!/^[\w.-]+(?::\d+)?(?:\/[\w.+-]+)+$/.test(title) || title.split('/').some(part => part === '.' || part === '..')) return [];
  const url = `https://${title}`;
  return URL.canParse(url) ? [{ title, url, ...(present(role) && { role }) }] : [];
}

function teamProjects(root, name, summaries) {
  const switching = join(teamDir(root, name), 'switch.json');
  if (lstatSync(switching, { throwIfNoEntry: false })) throw new Error('Workspace is switching.');
  const team = createTeam(root, null, name);
  const config = team.config();
  if (config?.mode !== 'team') return [];
  const state = team.view();
  const entries = team.projects(state).filter(project => present(project.name));
  const scope = createHash('sha256').update(JSON.stringify([name, config.remote, config.connectionId])).digest('hex');
  const ids = new Map(entries.map(({ id }) => [id, `team:${scope}:${id}`]));
  const taskProjects = new Set(summaries ? [...state.values()].filter(row => taskId.test(row.id)).map(row => row.project) : []);
  const projects = entries.map(({ id, name: title, purpose, repos, uses }) => {
    const links = Object.entries(repos).flatMap(([key, { role }]) => repositoryLink(key, role));
    const related = uses.flatMap(key => ids.has(key) && key !== id ? [ids.get(key)] : []);
    // The workspace panel only returns open task summaries from the confirmed local copy.
    const tasks = taskProjects.has(id) ? workspace(id, name)?.tasks?.flatMap(({ goal, status }) =>
      present(goal) ? [{ title: goal, status }] : []) : undefined;
    return { id: ids.get(id), name: title, workspace: name,
      ...(present(purpose) && { description: purpose }), ...(links.length && { links }),
      ...(related.length && { related }), ...(tasks?.length && { tasks }) };
  });
  if (lstatSync(switching, { throwIfNoEntry: false }) || JSON.stringify(team.config()) !== JSON.stringify(config)) {
    throw new Error('Workspace changed during read.');
  }
  return projects.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}

export function productCatalog(root, imported, summaries) {
  let incomplete = false;
  let names;
  try {
    names = workspaceNames(root);
  } catch {
    names = [];
    incomplete = true;
  }
  const team = names.flatMap(name => {
    try {
      return teamProjects(root, name, summaries);
    } catch {
      incomplete = true;
      return [];
    }
  });
  const origin = present(imported?.origin) ? normalizeRemote(imported.origin).toLowerCase() : null;
  const byOrigin = origin ? team.filter(p => p.links?.some(link => link.title.toLowerCase() === origin)) : [];
  const name = present(imported?.name) ? imported.name.trim() : pilotName;
  const matches = byOrigin.length ? byOrigin : team.filter(p => p.name.trim().toLowerCase() === name.toLowerCase());
  const match = !incomplete && matches.length === 1 ? matches[0] : null;
  const projects = [{ id: 'personal', name: 'Personal' }, ...(!match ? [{ id: pilot, name: pilotName }] : []), ...team];
  return { projects, pilotProject: match?.id ?? pilot, incomplete };
}
