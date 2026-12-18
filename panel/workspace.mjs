import { lstatSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

export const onerHome = () => join(homedir(), '.oner');

export function workspaceOverride() {
  if (process.env.ONER_WORKSPACE !== undefined) return resolve(process.env.ONER_WORKSPACE);
  if (process.env.XDG_DATA_HOME) return resolve(process.env.XDG_DATA_HOME, 'oner', 'workspace');
}

// Earlier versions kept the workspace in ~/.local/share/oner. It is read where it is, never moved.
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

// Where personal data lives, as the Workspace page shows it.
export function workspace() {
  const root = workspaceRoot();
  return { path: root.startsWith(homedir() + '/') ? '~' + root.slice(homedir().length) : root };
}
