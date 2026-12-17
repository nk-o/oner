import { lstatSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { onerHome } from '../skills/oneshot/oner-home.mjs';
import { store } from '../skills/oneshot/workspace.mjs';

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
      if (state !== 'open') continue;
      runs.push({ repo: repository(repo), branch, status: status.split(':')[0], updated });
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

// The personal runs on this computer. Team projects come from Oner Cloud (cloud-projects.mjs).
export function workspace() {
  const root = workspaceRoot();
  if (lstatSync(root, { throwIfNoEntry: false })?.isSymbolicLink()) realpathSync(root);
  return { path: root.startsWith(homedir() + '/') ? '~' + root.slice(homedir().length) : root, ...localRuns(root) };
}
