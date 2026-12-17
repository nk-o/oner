import { createHash } from 'node:crypto';
import { lstatSync, opendirSync, readlinkSync, realpathSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';

export function normalizeRemote(url) {
  const trim = (text) => text.replace(/\/+$/, '').replace(/\.git$/, '');
  const text = url.trim();
  const scp = /^[^/@:]+@([^/:]+):(.+)$/.exec(text);
  if (scp) return `${scp[1].toLowerCase()}/${trim(scp[2])}`;
  const web = /^[a-z+]+:\/\/(?:[^@/]+@)?([^/:]+(?::\d+)?)\/(.+)$/i.exec(text);
  if (web && !/^file:/i.test(text)) return `${web[1].toLowerCase()}/${trim(web[2])}`;
  let path = text.replace(/^file:\/\//i, '');
  try {
    path = realpathSync(path);
  } catch {}
  return `file:${trim(path)}`;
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

const dependency = (name) => name === 'node_modules' || name === 'vendor';
const MAX_ENTRIES = 512;
const MAX_CHECKOUTS = 24;
const DISCOVERY_MS = 850; // Leave most of the five-second hook window for the team fetch.
const stat = (path) => {
  try {
    return lstatSync(path);
  } catch {
    return null;
  }
};

function children(path, budget) {
  const out = [];
  let dir;
  try {
    dir = opendirSync(path);
    while (budget.entries > 0) {
      const entry = dir.readSync();
      if (!entry) break;
      budget.entries -= 1;
      if (entry.isDirectory() && !entry.name.startsWith('.') && !dependency(entry.name)) out.push(join(path, entry.name));
    }
  } catch {
    return out;
  } finally {
    dir?.closeSync();
  }
  return out.sort();
}

function gitMarker(path) {
  const dotGit = stat(join(path, '.git'));
  return dotGit?.isDirectory() || dotGit?.isFile();
}

export function repositoryRoots(cwd, roots, normalize, readGit) {
  const deadline = roots?.length ? Infinity : performance.now() + DISCOVERY_MS;
  const base = realpathSync(cwd);
  const paths = new Set();
  // Scan immediate children and one grouping level, with a shared budget for session startup.
  const budget = { entries: MAX_ENTRIES };
  let limited = false;
  if (roots?.length) {
    for (const input of roots) {
      const path = resolve(base, input);
      if (path.split(sep).some(dependency) || !stat(path)?.isDirectory()) continue;
      // macOS exposes temporary folders through these system aliases.
      const supplied = process.platform === 'darwin'
        ? path.replace(/^\/(?:tmp|var)(?=\/|$)/, (prefix) => realpathSync(prefix))
        : path;
      if (realpathSync(supplied) === supplied && gitMarker(supplied)) paths.add(supplied);
    }
  } else {
    const childrenOfBase = children(base, budget);
    const groups = [];
    for (const child of childrenOfBase) {
      if (gitMarker(child)) paths.add(child);
      else groups.push(child);
    }
    for (const group of groups) {
      if (!budget.entries) break;
      for (const child of children(group, budget)) {
        if (gitMarker(child)) paths.add(child);
      }
    }
    limited = !budget.entries || paths.size > MAX_CHECKOUTS;
  }

  let expired = false;
  const read = (path, ...args) => {
    const remaining = Math.floor(deadline - performance.now());
    if (remaining <= 0) {
      expired = true;
      return null;
    }
    const result = readGit(path, remaining, ...args);
    if (result === null && performance.now() >= deadline) expired = true;
    return result;
  };
  const valid = [];
  for (const path of [...paths].slice(0, roots?.length ?? MAX_CHECKOUTS)) {
    const [top, superproject] = (read(path, 'rev-parse', '--show-toplevel', '--show-superproject-working-tree') ?? '').split('\n');
    if (expired) break;
    if (top === path && !superproject) valid.push(path);
  }
  const checkouts = valid.map((root) => {
    const path = relative(base, root) || '.';
    if (!normalize || expired) return { path };
    const origin = read(root, 'remote', 'get-url', 'origin');
    if (origin) return { path, repo: normalize(origin) };
    if (!expired) {
      // Match workspace.mjs repoKey for repositories registered by their initial commit.
      const first = read(root, 'rev-list', '--max-parents=0', 'HEAD')?.split('\n').sort()[0];
      if (!expired) return { path, repo: first ? `commit:${first}` : null };
    }
    return { path };
  });
  limited ||= expired || performance.now() >= deadline;
  checkouts.sort((a, b) => a.path.localeCompare(b.path));
  return { checkouts, limited };
}
