#!/usr/bin/env node
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { chmodSync, closeSync, constants, copyFileSync, lstatSync, mkdirSync, mkdtempSync, openSync, readFileSync,
  readdirSync, readlinkSync, readSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { revision, writerKey } from '../panel/workspace.mjs';
import { normalizeRemote, projectKeys } from '../skills/oneshot/repo-context.mjs';
import { teamDir, workspaceNames } from '../panel/git-workspace/team.mjs';

const usage = 'Usage: node bin/migrate-projects.mjs --workspace DIR [--dry-run | --checkpoint DIR | --apply DIR | --verify DIR] [--panel-url URL]...';
const source = 'products';
const destination = 'projects/work';
const mediaName = /^[a-f0-9]{64}\.(?:png|jpg|webp|gif|mp4|webm|mov)$/;
const fail = message => { throw new MigrationError(message); };
class MigrationError extends Error {}
const stat = path => lstatSync(path, { throwIfNoEntry: false });
const sha = value => createHash('sha256').update(value).digest('hex');
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const buffer = Buffer.alloc(128 * 1024);
const own = { GIT_AUTHOR_NAME: 'oner', GIT_AUTHOR_EMAIL: 'oner@users.noreply.invalid',
  GIT_COMMITTER_NAME: 'oner', GIT_COMMITTER_EMAIL: 'oner@users.noreply.invalid' };

function directory(path) {
  const entry = stat(path);
  if (entry && !entry.isDirectory()) fail('Expected a regular directory. Check for symlinks.');
  return entry;
}

function read(path) {
  const entry = stat(path);
  if (!entry) return null;
  if (!entry.isFile()) fail('Expected a regular file. Check for symlinks.');
  return readFileSync(path, { flag: constants.O_RDONLY | constants.O_NOFOLLOW });
}

function json(raw, label) {
  if (raw === null) return null;
  try {
    const text = raw.toString('utf8');
    if (!raw.equals(Buffer.from(text))) fail(`${label} is not valid UTF-8.`);
    return JSON.parse(text);
  } catch (error) {
    if (error instanceof MigrationError) throw error;
    fail(`${label} is not valid JSON.`);
  }
}

function git(repo, args, { input, env, allowMissing = false, binary = false } = {}) {
  const environment = { ...process.env, GIT_TERMINAL_PROMPT: '0' };
  for (const key of ['GIT_DIR', 'GIT_COMMON_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_NAMESPACE', 'GIT_OBJECT_DIRECTORY', 'GIT_ALTERNATE_OBJECT_DIRECTORIES']) {
    delete environment[key];
  }
  const result = spawnSync('git', ['--no-optional-locks', '-C', repo, ...args], {
    encoding: binary ? null : 'utf8', env: { ...environment, ...env }, input, stdio: ['pipe', 'pipe', 'pipe'], timeout: 120_000, maxBuffer: 32 * 1024 * 1024,
  });
  if (allowMissing && result.status === 1) return null;
  if (result.status !== 0) fail(`Git ${args[0] === '-c' ? args[2] : args[0]} failed. Check the workspace repository and retry with the same checkpoint.`);
  return binary ? result.stdout : result.stdout.replace(/\n$/, '');
}

function inventory(root, algorithm) {
  if (!directory(root)) return null;
  const entries = [];
  function scan(path, name) {
    const entry = stat(path);
    if (entry?.isDirectory()) {
      if (!algorithm) entries.push({ name, mode: entry.mode & 0o777 });
      for (const child of readdirSync(path).sort()) scan(join(path, child), name ? `${name}/${child}` : child);
      return;
    }
    if (!entry?.isFile()) fail('Expected a regular file or directory in the project store.');
    const digest = createHash('sha256');
    const blob = algorithm && createHash(algorithm).update(`blob ${entry.size}\0`);
    const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    let size = 0;
    try {
      for (let length; (length = readSync(fd, buffer, 0, buffer.length, null)); size += length) {
        const chunk = buffer.subarray(0, length);
        digest.update(chunk);
        blob?.update(chunk);
      }
    } finally {
      closeSync(fd);
    }
    if (size !== entry.size) fail('A project file changed during the scan. Stop writers and retry.');
    const mode = algorithm ? (entry.mode & 0o100 ? '100755' : '100644') : entry.mode & 0o777;
    entries.push({ name, mode, digest: digest.digest('hex'), ...(blob && { blob: blob.digest('hex') }) });
  }
  scan(root, '');
  return algorithm && !entries.length ? null : entries;
}

function gitEntries(team, commit, path) {
  const tree = git(team.repo, ['ls-tree', '-r', '-z', commit, '--', path]);
  return tree.split('\0').filter(Boolean).map(line => {
    const [, mode, blob, name] = /^(\d+) \S+ (\w+)\t([\s\S]+)$/.exec(line);
    return { name: name.slice(path.length + 1), mode, blob };
  });
}

function checkTree(team, commit, path, entries) {
  const tree = gitEntries(team, commit, path);
  const files = new Map((entries ?? []).map(({ name, mode, blob }) => [name, `${mode}:${blob}`]));
  if (tree.length !== files.size || tree.some(({ name, mode, blob }) => files.get(name) !== `${mode}:${blob}`)) {
    fail('The team Git tree and the project store differ. Keep the worktree and inspect the checkpoint.');
  }
}

function remoteHead(team) {
  const result = git(team.repo, ['ls-remote', '--refs', 'origin', team.ref]);
  if (!result) return null;
  const [head, ref] = result.split('\t');
  if (ref !== team.ref) fail('The remote branch changed. Check the workspace and retry.');
  return head;
}

function inspectTeams(root, held = new Set()) {
  directory(join(root, 'teams'));
  return workspaceNames(root).flatMap(name => {
    const dir = teamDir(root, name);
    if (!directory(dir)) return [];
    if (stat(join(dir, 'switch.json')) || (!held.has(dir) && stat(join(dir, 'sync.lock')))) {
      fail('A team workspace is switching or syncing. Stop writers before cutover.');
    }
    const raw = read(join(dir, 'config.json'));
    const config = json(raw, 'Team config');
    if (config?.mode !== 'team') return [];
    const repo = join(dir, 'repo');
    if (!directory(repo) || !directory(join(repo, '.git')) || git(repo, ['rev-parse', '--show-toplevel']) !== repo) {
      fail('A configured team worktree is missing or is not the expected Git clone.');
    }
    if (typeof config.branch !== 'string' || typeof config.remote !== 'string') fail('A team connection is incomplete.');
    const ref = `refs/heads/${config.branch}`;
    const tracking = `refs/remotes/origin/${config.branch}`;
    git(repo, ['check-ref-format', ref]);
    const team = { name, dir, repo, config: sha(raw), remote: config.remote, ref, tracking,
      scope: projectKeys(name, config.remote)('').split(':')[1],
      previousWriter: `writer-${revision(name, config)}.json`, writer: `writer-${writerKey(name, config)}.json`, algorithm: git(repo, ['rev-parse', '--show-object-format']) };
    checkClone(team);
    return [team];
  });
}

function checkClone(team) {
  const { repo, remote, ref } = team;
  const matches = url => url === remote || (isAbsolute(remote) && url === pathToFileURL(remote).href);
  if (!matches(git(repo, ['remote', 'get-url', '--all', 'origin'])) ||
      !matches(git(repo, ['remote', 'get-url', '--push', '--all', 'origin']))) {
    fail('The configured team fetch or push address changed.');
  }
  if (git(repo, ['symbolic-ref', '--quiet', 'HEAD'], { allowMissing: true }) !== ref && head(team)) fail('A team worktree is on the wrong branch.');
  if (git(repo, ['status', '--porcelain', '--ignored', '--untracked-files=all'])) fail('A team worktree is not clean. Preserve its edits before migration.');
  if (['MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'rebase-apply', 'rebase-merge'].some(name => stat(join(repo, '.git', name)))) {
    fail('A team worktree has an unfinished Git operation.');
  }
}

function verifyPrivate(team) {
  if (isAbsolute(team.remote) || /^file:\/\//i.test(team.remote)) return;
  const remote = team.remote.replace(/^[^/@:]+@([^/:]+):(.+)$/, 'https://$1/$2');
  let url;
  try { url = new URL(remote); } catch { fail('Cannot confirm that a team Git destination is private.'); }
  if (!['https:', 'http:', 'ssh:'].includes(url.protocol)) fail('Cannot confirm that a team Git destination is private.');
  const anonymous = `${url.protocol === 'http:' ? 'http:' : 'https:'}//${url.protocol === 'ssh:' ? url.hostname : url.host}${url.pathname}`;
  try {
    execFileSync('git', ['-c', 'credential.helper=', '-c', 'core.askPass=', '-c', 'http.extraHeader=', 'ls-remote', anonymous], {
      cwd: dirname(team.dir), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 120_000,
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: '', SSH_ASKPASS: '', GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' },
    });
  } catch (error) {
    if (/could not read Username|Authentication failed|terminal prompts disabled|\b40[13]\b|access denied/i.test(error.stderr ?? '')) return;
  }
  fail('Cannot confirm that a team Git destination is private.');
}

function readWork(folder, readFile = read) {
  function document(name, label) {
    const raw = readFile(join(folder, name));
    const data = json(raw, label);
    if (raw && (!data || typeof data !== 'object' || Array.isArray(data))) fail(`Unexpected ${label.toLowerCase()} format.`);
    return data;
  }
  const catalog = document('catalog.json', 'Catalog');
  const pilot = document('visual-portfolio.json', 'Pilot import');
  const local = document('local.json', 'Local work');
  const shared = document('changes.json', 'Shared changes');
  if (catalog && (catalog.version !== 1 || !Array.isArray(catalog.projects) || catalog.projects.some(project => !Array.isArray(project?.items)))) {
    fail('Unexpected legacy catalog format.');
  }
  if (pilot && (pilot.version !== 1 || pilot.project?.id !== 'visual-portfolio' || !Array.isArray(pilot.items))) fail('Unexpected pilot import format.');
  for (const log of [local, shared]) {
    if (log && (log.version !== 1 || !Array.isArray(log.items) || !Array.isArray(log.edits))) fail('Unexpected work changes format.');
  }
  const records = [...(catalog?.projects.flatMap(project => project.items) ?? []), ...(pilot?.items ?? []),
    ...(local?.items ?? []), ...(shared?.items ?? [])];
  if ([...records, ...(local?.edits ?? []), ...(shared?.edits ?? [])].some(item => typeof item?.uuid !== 'string' || !item.uuid.trim())) {
    fail('A legacy record or edit is missing its stable identity.');
  }
  return { catalog, pilot, local, shared, ids: new Set(records.map(item => item.uuid)) };
}

function teamProjects(team, names, readFile = read) {
  const folder = join(team.repo, 'projects');
  names ??= directory(folder) ? readdirSync(folder) : [];
  return names.filter(name => /^p-[a-f0-9]{10}\.json$/.test(name)).map(name => {
    const record = json(readFile(join(folder, name)), 'Team project');
    return record?.id === basename(name, '.json') ? record : null;
  }).filter(record => typeof record?.name === 'string' && record.name.trim());
}

const textValue = value => typeof value === 'string' && value.trim().length > 0;

function readableRecord(item, attachments = item.attachments) {
  return [item.uuid, item.id, item.title, item.status].every(textValue) &&
    ['task', 'bug', 'idea', 'document', 'reference'].includes(item.kind) &&
    ['work', 'review', 'library', 'history'].includes(item.bucket) && typeof item.description === 'string' &&
    [item.creator, item.assignee, item.plan].every(value => value == null || typeof value === 'string') &&
    [item.labels, item.related, item.relatedProjects].every(value => value == null || Array.isArray(value) && value.every(textValue)) &&
    Array.isArray(item.comments) && item.comments.every(comment => typeof comment?.body === 'string') &&
    Array.isArray(attachments) && attachments.every(attachment => textValue(attachment?.url) ||
      (typeof attachment?.localFile === 'string' && mediaName.test(attachment.localFile)));
}

function pilotProject(pilot, teams) {
  if (!pilot) return undefined;
  const { origin, name } = pilot.project;
  const originKey = typeof origin === 'string' && origin.trim() ? normalizeRemote(origin).toLowerCase() : null;
  const title = typeof name === 'string' && name.trim() ? name.trim() : 'Visual Portfolio';
  const matches = teams.flatMap(team => team.projects.filter(project => originKey
    ? Object.keys(project.repos ?? {}).some(key => key.toLowerCase() === originKey)
    : project.name.trim().toLowerCase() === title.toLowerCase()).map(project => ({ team, project })));
  const match = matches[0];
  if (matches.length === 1 && match.team.name === 'default') return `team:${match.team.scope}:${match.project.id}`;
}

function draftTeam(edit, work, teams, defaultTeam, priorDefault) {
  const scope = /^team:([a-f0-9]{64}):p-[a-f0-9]{10}$/.exec(edit.sourceProject)?.[1];
  const owner = scope ? teams.find(team => team.scope === scope) ?? (scope === priorDefault?.scope ? priorDefault : null) :
    edit.sourceProject === undefined ? defaultTeam : null;
  if (owner?.sharedIds.has(edit.uuid)) return owner;
  if (!scope) return;
  const staged = owner && (owner === defaultTeam || owner === priorDefault) && work.catalog?.projects.some(project =>
    owner.projectIds.has(project.id) && project.items.some(item => item.uuid === edit.uuid));
  if (!staged) return { scope, sharedIds: new Set([edit.uuid]) };
}

function rewriteLinks(text, { itemScope, projectId, knownItem, mediaPath, panelOrigins }) {
  const links = /(?<=^|[\s"'(<={\[])\b(?:https?:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?)(?=\/)|(?<=^|[\s"'(<={\[])\/(?=(?:products|product-media)(?![\w-]))/gi;
  const spans = [];
  for (const match of text.matchAll(links)) {
    const at = match.index;
    const relative = match[0] === '/';
    const pathAt = relative ? at : at + match[0].length;
    const rest = text.slice(pathAt);
    const media = /^\/product-media\/([a-f0-9]{64}\.(?:png|jpg|webp|gif|mp4|webm|mov))(?=$|[?#\s"'<>\])}]|[,;:.!](?![\w./-]))/.exec(rest);
    if (media) spans.push([at, pathAt + media[0].length, mediaPath(media[1])]);
    const product = /^\/products(?=$|[?#\s"'<>\])}]|[,;:.!](?![\w./-]))/.exec(rest);
    if (!product) continue;
    const pathEnd = pathAt + product[0].length;
    const query = /^\?([^#\s"'<>\])},;]+)/.exec(rest.slice(product[0].length))?.[1] ?? '';
    const params = new URLSearchParams(query);
    const item = params.get('item');
    const project = params.get('project');
    const origin = !relative && URL.canParse(match[0]) ? new URL(match[0]) : null;
    const panelUrl = origin && panelOrigins.has(origin.protocol + origin.port);
    const panelQuery = [...params.keys()].every(key =>
      ['item', 'project', 'person', 'view', 'bucket', 'plan', 'agents', 'shared', 'scope'].includes(key));
    const markdown = text.slice(at - 2, at) === '](';
    const projectTarget = projectId(project);
    const knownView = ['projects', 'people'].includes(params.get('view'));
    const recordLink = item && (relative || knownItem(item));
    const projectLink = projectTarget && (relative || project.startsWith('team:'));
    if (!(panelUrl && panelQuery || recordLink || projectLink || relative && (markdown || project || params.has('person') || knownView))) continue;
    spans.push([at, pathEnd, '/projects']);
    const scope = item && !params.has('scope') && itemScope(item, params.get('shared') === '1');
    const itemArg = scope && /(?:^|&)item=[^&]+/.exec(query);
    if (itemArg) {
      const end = pathEnd + 1 + itemArg.index + itemArg[0].length;
      spans.push([end, end, `&scope=${scope}`]);
    }
    const projectArg = projectTarget && /(?:^|&)project=([^&]+)/.exec(query);
    if (projectArg) {
      const end = pathEnd + 1 + projectArg.index + projectArg[0].length;
      spans.push([end - projectArg[1].length, end, encodeURIComponent(projectTarget)]);
    }
  }
  return spans.sort(([a], [b]) => a - b);
}

function patch(text, spans, escape = value => value) {
  let at = 0;
  let output = '';
  for (const [start, end, value] of spans) {
    output += text.slice(at, start) + escape(value);
    at = end;
  }
  return output + text.slice(at);
}

function jsonLinks(text, data, rewrite, contexts, fields) {
  // Keep the original escape spelling and whitespace outside each replacement.
  const spans = [];
  const stack = [];
  const tokens = /"(?:\\.|[^"\\])*"|[{}\[\]]|-?\d+(?:\.\d+)?(?:e[+-]?\d+)?|true|false|null/gis;
  for (const { 0: spelling, index } of text.matchAll(tokens)) {
    if (spelling === '}' || spelling === ']') {
      stack.pop();
      continue;
    }
    const parent = stack.at(-1);
    if (parent?.object && parent.key === undefined) {
      parent.key = JSON.parse(spelling);
      continue;
    }
    const value = parent ? parent.value[parent.object ? parent.key : parent.next++] : data;
    if (parent?.object) parent.key = undefined;
    if (spelling === '{' || spelling === '[') {
      const field = fields.get(value);
      if (field) spans.push([index + 1, index + 1, `${JSON.stringify(field).slice(1, -1)},`]);
      stack.push({ value, object: spelling === '{', next: 0, draft: contexts.get(value) ?? parent?.draft });
      continue;
    }
    if (!spelling.startsWith('"')) continue;
    const replacements = rewrite(JSON.parse(spelling), parent?.draft);
    if (!replacements.length) continue;
    const offsets = [1];
    for (const part of spelling.slice(1, -1).matchAll(/\\u[a-f0-9]{4}|\\.|[^\\]/gi)) offsets.push(part.index + part[0].length + 1);
    spans.push([index, index + spelling.length, patch(spelling, replacements.map(([start, end, next]) =>
      [offsets[start], offsets[end], next]), next => JSON.stringify(next).slice(1, -1))]);
  }
  return patch(text, spans);
}

function changes(folder, entries, work, teams, panelOrigins, team, priorDefault) {
  const defaultTeam = teams.find(entry => entry.name === 'default');
  const pilot = !team && pilotProject(work.pilot, teams);
  const localMedia = new Set((entries ?? []).filter(entry => /^(?:media|visual-portfolio-media)\//.test(entry.name))
    .map(entry => entry.name.split('/')[1]));
  const oldTeamMediaScope = file => !localMedia.has(file) && defaultTeam?.fallbackMedia.has(file) ? defaultTeam.scope : undefined;
  function mediaPath(file) {
    if (team) return `/project-media/team/${file}`;
    const scope = oldTeamMediaScope(file);
    return scope ? `/project-media/team/${scope}/${file}` : `/project-media/personal/${file}`;
  }
  const output = new Map();
  for (const [name, data, records, edits] of [
    ['catalog.json', work.catalog, work.catalog?.projects.flatMap(project => project.items)],
    ['changes.json', work.shared, work.shared?.items],
    ['local.json', work.local, work.local?.items, work.local?.edits],
    ['visual-portfolio.json', work.pilot, work.pilot?.items],
  ]) {
    if (!data) continue;
    const text = read(join(folder, name)).toString('utf8');
    const rewrite = (value, draft) => rewriteLinks(value, {
      panelOrigins, mediaPath,
      itemScope: (id, shared) => {
        if (team) return;
        if (draft?.sharedIds.has(id)) return draft.scope;
        if ((shared || !work.ids.has(id)) && defaultTeam?.sharedIds.has(id)) return defaultTeam.scope;
      },
      projectId: id => team ? (id?.startsWith(`team:${team.scope}:`) ? id.split(':').at(-1) : undefined) :
        id === 'visual-portfolio' ? pilot : undefined,
      knownItem: id => work.ids.has(id) || !team && defaultTeam?.sharedIds.has(id),
    });
    const contexts = new Map();
    const fields = new Map();
    if (!team) {
      for (const edit of edits ?? []) {
        const owner = draftTeam(edit, work, teams, defaultTeam, priorDefault);
        if (Object.hasOwn(edit, 'scope') && edit.scope !== owner?.scope) fail('An existing local edit scope disagrees with the original workspace.');
        if (!owner) continue;
        contexts.set(edit, owner);
        if (!Object.hasOwn(edit, 'scope')) fields.set(edit, { scope: owner.scope });
      }
      for (const record of [...records, ...(edits ?? [])]) {
        for (const attachment of Array.isArray(record.attachments) ? record.attachments : []) {
          const scope = oldTeamMediaScope(attachment?.localFile);
          if (attachment && Object.hasOwn(attachment, 'mediaScope') && attachment.mediaScope !== scope) {
            fail('An existing attachment scope disagrees with the original media store.');
          }
          if (scope && !Object.hasOwn(attachment, 'mediaScope')) fields.set(attachment, { mediaScope: scope });
        }
      }
    }
    const next = jsonLinks(text, data, rewrite, contexts, fields);
    if (next !== text) output.set(name, Buffer.from(next));
  }
  if (!team) {
    const catalog = work.catalog && defaultTeam?.scope;
    for (const { previousWriter, writer } of teams) {
      const raw = read(join(folder, previousWriter));
      if (raw === null) continue;
      if (stat(join(folder, writer))) fail('The migrated writer file already exists in the source.');
      output.set(previousWriter, null);
      output.set(writer, raw);
    }
    if (catalog || pilot) {
      if (entries.some(entry => entry.name === 'imports.json')) fail('The legacy local store already contains imports.json.');
      output.set('imports.json', Buffer.from(JSON.stringify({ ...(catalog && { catalog }), ...(pilot && { pilotProject: pilot }) }, null, 2) + '\n'));
    }
  }
  return output;
}

function afterInventory(before, updates, algorithm) {
  const files = new Map((before ?? []).map(entry => [entry.name, entry]));
  for (const [name, raw] of updates) {
    if (raw === null) {
      files.delete(name);
      continue;
    }
    const blob = algorithm && createHash(algorithm).update(`blob ${raw.length}\0`).update(raw).digest('hex');
    files.set(name, { name, mode: files.get(name)?.mode ?? 0o600, digest: sha(raw), ...(blob && { blob }) });
  }
  return [...files.values()].sort((a, b) => a.name < b.name ? -1 : a.name === b.name ? 0 : 1);
}

const sorted = entries => entries?.sort((a, b) => a.name < b.name ? -1 : a.name === b.name ? 0 : 1) ?? null;
const head = team => git(team.repo, ['rev-parse', '--verify', '--quiet', 'HEAD'], { allowMissing: true });

function publishedWork(work, projects) {
  const projectIds = new Set(projects.flatMap(project => [project.id, ...(project.aliases ?? [])]));
  const moves = new Map(work.shared?.edits.filter(edit => edit.project).map(edit => [edit.uuid, edit.project]));
  const catalog = (work.catalog?.projects ?? []).filter(project => projectIds.has(project.id) && project.items.every(item => readableRecord(item)))
    .flatMap(project => [...new Map(project.items.map(item => [item.uuid, item])).values()].map(item => [item, project.id]));
  const shared = catalog.map(([item, project]) => [item.uuid, project]).concat((work.shared?.items ?? [])
    .filter(item => readableRecord(item, item.attachments === undefined ? [] : item.attachments)).map(item => [item.uuid, item.project]));
  const sharedIds = new Set(shared.filter(([id, project]) => projectIds.has(moves.get(id) ?? project)).map(([id]) => id));
  return { projectIds, catalog, sharedIds };
}

function disconnectedDefault(root) {
  const dir = teamDir(root, 'default');
  const repo = join(dir, 'repo');
  try {
    if (json(read(join(dir, 'config.json')), 'Team config')?.mode !== 'personal' ||
        !directory(repo) || !directory(join(repo, '.git')) || git(repo, ['rev-parse', '--show-toplevel']) !== repo) return;
    const remote = git(repo, ['remote', 'get-url', '--all', 'origin']);
    const branch = git(repo, ['symbolic-ref', '--short', 'HEAD']);
    if (!remote || remote.includes('\n') || !branch) return;
    const team = { repo };
    const base = head(team);
    if (!base || base !== git(repo, ['rev-parse', '--verify', '--quiet', 'refs/remotes/origin/' + branch], { allowMissing: true })) return;

    // Derive origin from the confirmed tree even when the disconnected checkout is dirty.
    const projects = gitEntries(team, base, 'projects');
    const legacy = gitEntries(team, base, source);
    const folder = legacy.length ? source : destination;
    const files = new Map(projects.map(entry => ['projects/' + entry.name, entry]));
    for (const entry of legacy) files.set(source + '/' + entry.name, entry);
    const readBlob = path => {
      const entry = files.get(relative(repo, path));
      if (!entry) return null;
      if (!['100644', '100755'].includes(entry.mode)) fail('An archived work file is not a regular Git blob.');
      return git(repo, ['cat-file', 'blob', entry.blob], { binary: true });
    };
    const records = readWork(join(repo, folder), readBlob);
    const { projectIds, sharedIds } = publishedWork(records, teamProjects(team, projects.map(entry => entry.name), readBlob));
    return { scope: projectKeys('default', remote)('').split(':')[1], projectIds, sharedIds };
  } catch {
    // An unconfirmed archived copy cannot disambiguate a private draft.
    return undefined;
  }
}

function plan(root, teams, panelOrigins) {
  const stores = teams.map(team => {
    const base = head(team);
    if (remoteHead(team) !== base || git(team.repo, ['rev-parse', '--verify', '--quiet', team.tracking], { allowMissing: true }) !== base) {
      fail('A team remote changed or its worktree is outdated. Sync before preparing the checkpoint.');
    }
    const folder = join(team.repo, source);
    const before = inventory(folder, team.algorithm);
    directory(join(team.repo, 'projects'));
    if (before && stat(join(team.repo, destination))) fail('A team project destination already exists. Verify it before moving any data.');
    if (base) checkTree(team, base, source, before);
    const existing = join(team.repo, destination);
    directory(existing);
    const work = readWork(before ? folder : existing);
    const files = new Set((before ?? (base ? gitEntries(team, base, destination) : [])).map(entry => entry.name));
    const projects = teamProjects(team);
    const { projectIds, catalog, sharedIds } = publishedWork(work, projects);
    const fallbackMedia = new Set(catalog.flatMap(([item]) => item.attachments.map(attachment => attachment.localFile))
      .filter(file => typeof file === 'string' && mediaName.test(file) && files.has(`media/${file}`)));
    return { ...team, base, folder, before: sorted(before), work, projects, projectIds, sharedIds, fallbackMedia };
  });
  const teamsByBranch = new Map();
  for (const team of stores) {
    const key = `${normalizeRemote(team.remote)}\0${team.ref}`;
    if (team.before && teamsByBranch.has(key)) fail('Two configured worktrees share a legacy team branch. Keep one connection during cutover.');
    if (team.before) teamsByBranch.set(key, team);
    team.updates = team.before ? changes(team.folder, team.before, team.work, stores, panelOrigins, team) : new Map();
    team.after = team.before && afterInventory(team.before, team.updates, team.algorithm);
  }
  directory(join(root, 'projects'));
  const folder = join(root, source);
  const before = sorted(inventory(folder));
  if (before && stat(join(root, destination))) fail('The local project destination already exists. Verify it before moving any data.');
  const priorDefault = before && !stores.some(team => team.name === 'default') ? disconnectedDefault(root) : undefined;
  const updates = before ? changes(folder, before, readWork(folder), stores, panelOrigins, undefined, priorDefault) : new Map();
  return { teams: stores, local: { folder, before, updates, after: before && afterInventory(before, updates) } };
}

function copyTree(from, target, entries, updates = new Map(), algorithm) {
  mkdirSync(target, { mode: 0o700 });
  for (const { name, mode, digest } of entries) {
    if (!name) continue;
    const path = join(target, name);
    if (!digest) {
      mkdirSync(path, { mode: 0o700 });
      continue;
    }
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    const update = updates.get(name);
    if (update) writeFileSync(path, update, { flag: 'wx', mode: 0o600 });
    else copyFileSync(join(from, name), path, constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE);
    chmodSync(path, algorithm ? Number.parseInt(mode, 8) & 0o777 : mode);
  }
  if (!algorithm) for (const { name, mode, digest } of entries.slice().reverse()) if (!digest) chmodSync(join(target, name), mode);
}

const writeJson = (file, value) => writeFileSync(file, JSON.stringify(value, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
const teamKey = ({ name, config, ref, scope, algorithm }) => ({ name, config, ref, scope, algorithm });
const teamBackup = (checkpoint, team) => join(checkpoint, 'team-' + team.name);

function saveCheckpoint(root, checkpoint, { local, teams }) {
  if (local.before) checkLocalFilesystem(root, dirname(checkpoint));
  if (stat(checkpoint)) fail('Checkpoint already exists. Use a new directory or resume the existing checkpoint.');
  const stage = mkdtempSync(join(dirname(checkpoint), '.oner-projects-'));
  try {
    if (local.before) {
      copyTree(local.folder, join(stage, 'local-before'), local.before);
      copyTree(local.folder, join(stage, 'local-next'), local.after, local.updates);
    }
    for (const team of teams.filter(team => team.before)) {
      const folder = teamBackup(stage, team);
      mkdirSync(folder, { mode: 0o700 });
      copyTree(team.folder, join(folder, 'before'), team.before, new Map(), team.algorithm);
      copyTree(team.folder, join(folder, 'next'), team.after, team.updates, team.algorithm);
    }
    const manifest = { version: 1, root, id: randomUUID(), at: new Date().toISOString(),
      local: { before: local.before, after: local.after },
      teams: teams.map(team => ({ ...teamKey(team), base: team.base, before: team.before, after: team.after })) };
    validateBackup(stage, manifest);
    if (!same(sorted(inventory(local.folder)), local.before) || teams.some(team => team.before &&
      !same(sorted(inventory(team.folder, team.algorithm)), team.before))) fail('A project source changed while saving the checkpoint.');
    if (stat(checkpoint)) fail('Checkpoint already exists. Use a new directory or resume the existing checkpoint.');
    writeJson(join(stage, 'manifest.json'), manifest);
    renameSync(stage, checkpoint);
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}

function validateBackup(checkpoint, manifest) {
  for (const saved of manifest.teams.filter(team => team.before)) {
    const folder = teamBackup(checkpoint, saved);
    directory(folder);
    for (const [kind, expected] of [['before', saved.before], ['next', saved.after]]) {
      if (!same(sorted(inventory(join(folder, kind), saved.algorithm)), expected)) fail('A team checkpoint copy is missing or changed.');
    }
  }
  if (!same(sorted(inventory(join(checkpoint, 'local-before'))), manifest.local.before)) fail('The local checkpoint copy is missing or changed.');
}

function checkpointManifest(root, checkpoint) {
  const entry = directory(checkpoint);
  if (!entry || entry.uid !== process.getuid() || (entry.mode & 0o077)) fail('Use a private checkpoint directory owned by this account.');
  const manifest = json(read(join(checkpoint, 'manifest.json')), 'Checkpoint');
  if (manifest?.version !== 1 || manifest.root !== root || !Array.isArray(manifest.teams) || !manifest.local ||
      !/^[a-f0-9-]{36}$/.test(manifest.id) || manifest.teams.some(team => !/^[a-z][a-z0-9-]{0,39}$/.test(team.name))) {
    fail('The checkpoint is incomplete or belongs to a different workspace.');
  }
  validateBackup(checkpoint, manifest);
  return manifest;
}

function checkLocalFilesystem(root, checkpoint) {
  const device = directory(checkpoint).dev;
  for (const path of [root, join(root, 'projects'), join(root, source)]) {
    if ((directory(path)?.dev ?? device) !== device) fail('Put the checkpoint beside the workspace on the same filesystem.');
  }
}

function localState(root, checkpoint, saved, verify = false) {
  directory(join(root, 'projects'));
  const before = sorted(inventory(join(root, source)));
  if (!saved.before) {
    if (before) fail('The local source changed after checkpoint.');
    return false;
  }
  const after = sorted(inventory(join(root, destination)));
  const retired = sorted(inventory(join(checkpoint, 'local-retired')));
  if (before ? !same(before, saved.before) || retired : !same(retired, saved.before)) fail('The local source changed after checkpoint.');
  if (after) {
    if (!same(after, saved.after)) fail('The local destination differs from the verified conversion.');
  } else {
    if (!before || !same(sorted(inventory(join(checkpoint, 'local-next'))), saved.after)) fail('The prepared local destination is missing or changed.');
  }
  if (verify && (before || !after)) fail('The local move is incomplete. Resume with --apply and this checkpoint.');
  return Boolean(after);
}

function createCandidate(team, saved, checkpoint, at) {
  const folder = teamBackup(checkpoint, team);
  const scratch = mkdtempSync(join(folder, '.git-index-'));
  try {
    const env = { GIT_INDEX_FILE: join(scratch, 'index') };
    git(team.repo, ['read-tree', saved.base], { env });
    const byName = new Map(saved.before.map(entry => [entry.name, entry.blob]));
    const zero = '0'.repeat(saved.base.length);
    const drop = saved.before.map(({ name }) => `0 ${zero}\t${source}/${name}\0`);
    const add = saved.after.map(({ name, mode, blob }) => {
      if (blob !== byName.get(name) && blob !== git(team.repo, ['hash-object', '-w', '--no-filters', '--', join(folder, 'next', name)])) {
        fail('The staged file differs from the verified conversion.');
      }
      return `${mode} ${blob}\t${destination}/${name}\0`;
    });
    git(team.repo, ['update-index', '-z', '--index-info'], { env, input: drop.concat(add).join('') });
    const tree = git(team.repo, ['write-tree'], { env });
    return git(team.repo, ['commit-tree', tree, '-p', saved.base, '--no-gpg-sign', '-m', 'Migrate shared work to Projects'],
      { env: { ...own, GIT_AUTHOR_DATE: at, GIT_COMMITTER_DATE: at } });
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

const candidateFile = (checkpoint, team) => join(teamBackup(checkpoint, team), 'candidate');

function candidateFor(checkpoint, team, saved) {
  if (!saved.before) return saved.base;
  const candidate = read(candidateFile(checkpoint, team))?.toString('utf8').trim();
  if (candidate && !new RegExp(`^[a-f0-9]{${saved.base.length}}$`).test(candidate)) fail('The team migration commit in the checkpoint is invalid.');
  return candidate;
}

function teamState(checkpoint, team, saved, verify = false) {
  const candidate = candidateFor(checkpoint, team, saved);
  const remote = remoteHead(team);
  const current = head(team);
  if (remote !== saved.base && remote !== candidate) fail('A team remote changed after checkpoint. Keep the checkpoint and reconcile the branch before retrying.');
  if (current !== saved.base && current !== candidate) fail('A team worktree changed after checkpoint. Keep its commits and reconcile before retrying.');
  if (saved.before && current === candidate && remote === saved.base) fail('A team remote returned to its original commit after publication.');
  directory(join(team.repo, 'projects'));
  const before = sorted(inventory(join(team.repo, source), team.algorithm));
  if (current === saved.base && !same(before, saved.before)) fail('A team source changed after checkpoint.');
  if (saved.before) {
    const after = sorted(inventory(join(team.repo, destination), team.algorithm));
    if (current === saved.base && after) fail('A team project destination appeared after checkpoint.');
    if (current !== saved.base && (before || !same(after, saved.after))) fail('The migrated team worktree differs from the verified conversion.');
  }
  if (verify && (current !== candidate || remote !== candidate ||
      git(team.repo, ['rev-parse', '--verify', '--quiet', team.tracking], { allowMissing: true }) !== candidate)) {
    fail('A team move is incomplete. Resume with --apply and this checkpoint.');
  }
  return { candidate, current, remote };
}

function checkCandidate(team, saved, candidate) {
  const ancestry = git(team.repo, ['rev-list', '--parents', '-1', candidate]);
  const outside = git(team.repo, ['diff', '--name-only', saved.base, candidate, '--', '.', `:(exclude)${source}/`, `:(exclude)${destination}/`]);
  if (ancestry !== `${candidate} ${saved.base}` || outside) fail('The team migration commit touches work outside the project store.');
  checkTree(team, candidate, source, null);
  checkTree(team, candidate, destination, saved.after);
}

function pushCandidate(checkpoint, team, base, candidate) {
  const normalHook = resolve(team.repo, git(team.repo, ['rev-parse', '--git-path', 'hooks/pre-push']));
  const hooks = mkdtempSync(join(teamBackup(checkpoint, team), '.push-'));
  try {
    // A normal push can recreate a deleted branch. Check the advertised ref that receive-pack will compare.
    writeFileSync(join(hooks, 'pre-push'), `#!/bin/sh
IFS=' ' read -r local_ref local_sha remote_ref remote_sha || exit 1
[ "$local_sha" = "$ONER_MIGRATION_CANDIDATE" ] && [ "$remote_ref" = "$ONER_MIGRATION_REF" ] && [ "$remote_sha" = "$ONER_MIGRATION_BASE" ] || exit 1
if IFS= read -r extra; then exit 1; fi
if [ -x "$ONER_MIGRATION_PRE_PUSH" ]; then
  printf '%s %s %s %s\\n' "$local_ref" "$local_sha" "$remote_ref" "$remote_sha" | "$ONER_MIGRATION_PRE_PUSH" "$@"
fi
`, { flag: 'wx', mode: 0o700 });
    git(team.repo, ['-c', `core.hooksPath=${hooks}`, 'push', '--no-follow-tags', '--recurse-submodules=no', 'origin', `${candidate}:${team.ref}`], {
      env: { ONER_MIGRATION_BASE: base, ONER_MIGRATION_CANDIDATE: candidate, ONER_MIGRATION_REF: team.ref, ONER_MIGRATION_PRE_PUSH: normalHook },
    });
  } finally {
    rmSync(hooks, { recursive: true, force: true });
  }
}

function lockTeams(teams, id, action) {
  const held = new Map();
  const prefix = `.projects-migration-${id}-`;
  const owner = name => {
    if (!name.startsWith(prefix)) return null;
    const match = /^(\d+)-[a-zA-Z0-9]+$/.exec(name.slice(prefix.length));
    return match && Number(match[1]);
  };
  const alive = pid => {
    try {
      process.kill(pid, 0);
      return true;
    } catch (error) {
      return error.code !== 'ESRCH';
    }
  };
  try {
    for (const { dir } of teams) {
      const path = join(dir, 'sync.lock');
      const existing = stat(path);
      if (existing) {
        const name = existing.isSymbolicLink() ? readlinkSync(path) : '';
        const pid = owner(name);
        if (!Number.isSafeInteger(pid) || pid <= 0) fail('A team sync is already running. Inspect its lock before resuming.');
        if (alive(pid)) fail('Another migration is already running.');
        const expired = `${path}.${randomUUID()}`;
        renameSync(path, expired);
        if (!stat(expired)?.isSymbolicLink() || readlinkSync(expired) !== name) {
          if (!stat(path)) renameSync(expired, path);
          fail('The workspace sync lock changed during recovery.');
        }
        rmSync(expired);
        rmSync(join(dir, name), { recursive: true, force: true });
      }
      for (const name of readdirSync(dir)) {
        const pid = owner(name);
        if (pid && !alive(pid)) rmSync(join(dir, name), { recursive: true, force: true });
      }
      // Publish the holder only after the sync protocol can read its owner.
      const holder = mkdtempSync(join(dir, prefix + process.pid + '-'));
      try {
        writeFileSync(join(holder, 'pid'), String(process.pid), { flag: 'wx', mode: 0o600 });
        symlinkSync(basename(holder), path, 'dir');
        held.set(dir, holder);
      } catch (error) {
        rmSync(holder, { recursive: true, force: true });
        throw error;
      }
    }
    return action(held);
  } finally {
    for (const [dir, holder] of held) {
      const path = join(dir, 'sync.lock');
      if (stat(path)?.isSymbolicLink() && readlinkSync(path) === basename(holder)) rmSync(path);
      rmSync(holder, { recursive: true, force: true });
    }
  }
}

function checkConnections(root, manifest, held) {
  const teams = inspectTeams(root, held);
  if (!same(teams.map(teamKey), manifest.teams.map(teamKey))) fail('Team connections changed after checkpoint.');
  return teams;
}

function verifyMigration(root, checkpoint, manifest, held) {
  const teams = checkConnections(root, manifest, held);
  teams.forEach((team, index) => {
    const saved = manifest.teams[index];
    const state = teamState(checkpoint, team, saved, true);
    if (saved.before) checkCandidate(team, saved, state.candidate);
  });
  localState(root, checkpoint, manifest.local, true);
}

function apply(root, checkpoint, manifest) {
  const toLock = manifest.teams.map(({ name }) => ({ dir: teamDir(root, name) }));
  for (const { dir } of toLock) if (!directory(dir)) fail('A team connection was removed after checkpoint.');
  lockTeams(toLock, manifest.id, held => {
    const local = manifest.local;
    if (local.before) checkLocalFilesystem(root, checkpoint);
    const localInstalled = localState(root, checkpoint, local);
    const teams = checkConnections(root, manifest, held);
    const checked = teams.map((team, index) => {
      const saved = manifest.teams[index];
      const initial = teamState(checkpoint, team, saved);
      if (!saved.before) return null;
      if (initial.remote === saved.base) verifyPrivate(team);
      const existing = initial.candidate && git(team.repo, ['rev-parse', '--verify', '--quiet', `${initial.candidate}^{commit}`], { allowMissing: true });
      const candidate = existing ?? createCandidate(team, saved, checkpoint, manifest.at);
      checkCandidate(team, saved, candidate);
      if (initial.candidate && initial.candidate !== candidate) fail('The team migration commit does not match the checkpoint.');
      if (!initial.candidate) {
        const target = candidateFile(checkpoint, team);
        const temp = `${target}.${randomUUID()}`;
        writeFileSync(temp, candidate + '\n', { flag: 'wx', mode: 0o600 });
        renameSync(temp, target);
      }
      return { team, saved, candidate };
    }).filter(Boolean);
    for (const { team, saved, candidate } of checked) {
      if (sha(read(join(team.dir, 'config.json')) ?? '') !== team.config || stat(join(team.dir, 'switch.json'))) fail('A team connection changed before push.');
      checkClone(team);
      const state = teamState(checkpoint, team, saved);
      if (state.remote === saved.base) pushCandidate(checkpoint, team, saved.base, candidate);
      if (remoteHead(team) !== candidate) fail('A team remote changed during delivery. Keep the checkpoint.');
      if (state.current !== candidate) git(team.repo, ['-c', 'core.hooksPath=/dev/null', 'merge', '--ff-only', '--no-autostash', candidate]);
      if (git(team.repo, ['rev-parse', '--verify', '--quiet', team.tracking], { allowMissing: true }) !== candidate) {
        git(team.repo, ['fetch', '--no-tags', '--no-recurse-submodules', '--refmap=', 'origin', `${team.ref}:${team.tracking}`]);
      }
      teamState(checkpoint, team, saved, true);
    }
    if (local.before) {
      if (localInstalled !== localState(root, checkpoint, local)) fail('The local project store changed during delivery.');
      if (!localInstalled) {
        mkdirSync(join(root, 'projects'), { recursive: true, mode: 0o700 });
        renameSync(join(checkpoint, 'local-next'), join(root, destination));
      }
      localState(root, checkpoint, local);
      if (stat(join(root, source))) renameSync(join(root, source), join(checkpoint, 'local-retired'));
    }
    verifyMigration(root, checkpoint, manifest, held);
  });
}

function main(args) {
  if (args.length === 1 && args[0] === '--help') return console.log(usage);
  const panelOption = args.indexOf('--panel-url');
  const panelOrigins = new Set();
  if (panelOption >= 0) {
    for (let index = panelOption; index < args.length; index += 2) {
      const value = args[index + 1];
      if (args[index] !== '--panel-url' || !URL.canParse(value)) fail(usage);
      const panel = new URL(value);
      if (!['http:', 'https:'].includes(panel.protocol) || !['localhost', '127.0.0.1'].includes(panel.hostname) ||
          panel.username || panel.password || panel.pathname !== '/' || panel.search || panel.hash) fail('Use a local panel URL.');
      panelOrigins.add(panel.protocol + panel.port);
    }
    args = args.slice(0, panelOption);
  } else panelOrigins.add('http:4719');
  const [flag, path, mode = '--dry-run', target] = args;
  if (panelOption >= 0 && mode !== '--dry-run' && mode !== '--checkpoint') fail(usage);
  if (flag !== '--workspace' || !path || path.startsWith('--') || args.length > 4 ||
      (mode === '--dry-run' ? target : !['--checkpoint', '--apply', '--verify'].includes(mode) || !target || target.startsWith('--'))) fail(usage);
  const absolute = resolve(path);
  const root = stat(absolute) ? realpathSync(absolute) : absolute;
  directory(root);
  if (mode === '--dry-run') {
    const work = plan(root, inspectTeams(root), panelOrigins);
    console.log(work.local.before || work.teams.some(team => team.before)
      ? 'Dry run verified the conversion plan. No files or Git refs were changed.'
      : 'Dry run found no legacy project work. No files or Git refs were changed.');
    return;
  }
  const checkpoint = join(realpathSync(dirname(resolve(target))), basename(resolve(target)));
  const inside = relative(root, checkpoint);
  if (inside === '' || (!inside.startsWith('../') && inside !== '..' && !isAbsolute(inside))) fail('The checkpoint must be outside the workspace.');
  if (!directory(root)) fail('The requested workspace directory does not exist.');
  if (mode === '--checkpoint') {
    saveCheckpoint(root, checkpoint, plan(root, inspectTeams(root), panelOrigins));
    console.log('Private checkpoint created and verified. Workspace files and Git refs are unchanged.');
  } else {
    const manifest = checkpointManifest(root, checkpoint);
    if (mode === '--apply') apply(root, checkpoint, manifest);
    else verifyMigration(root, checkpoint, manifest);
    console.log('Projects migration verified against the private checkpoint.');
  }
}

try {
  main(process.argv.slice(2));
} catch (error) {
  console.error(error instanceof MigrationError ? error.message : `Migration stopped (${error.code ?? 'unexpected error'}). Keep the checkpoint and inspect the workspace before retrying.`);
  process.exitCode = 1;
}
