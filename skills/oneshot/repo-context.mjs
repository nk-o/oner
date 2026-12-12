import { lstatSync, opendirSync, realpathSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';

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

  const checkouts = [];
  for (const path of [...paths].slice(0, roots?.length ?? MAX_CHECKOUTS)) {
    if (performance.now() >= deadline) break;
    const read = (...args) => {
      const remaining = Math.floor(deadline - performance.now());
      return remaining > 0 ? readGit(path, remaining, ...args) : null;
    };
    const [top, superproject] = (read('rev-parse', '--show-toplevel', '--show-superproject-working-tree') ?? '').split('\n');
    if (top !== path || superproject) continue;
    let repo = null;
    if (normalize) {
      const origin = read('remote', 'get-url', 'origin');
      // Match workspace.mjs repoKey for repositories registered by their initial commit.
      const first = origin ? null : read('rev-list', '--max-parents=0', 'HEAD')?.split('\n').sort()[0];
      repo = origin ? normalize(origin) : first ? `commit:${first}` : null;
    }
    checkouts.push({ path: relative(base, path) || '.', repo });
  }
  limited ||= performance.now() >= deadline;
  checkouts.sort((a, b) => a.path.localeCompare(b.path));
  return { checkouts, limited };
}
