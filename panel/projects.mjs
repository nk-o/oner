import { randomUUID } from 'node:crypto';
import { constants, lstatSync } from 'node:fs';
import { open } from 'node:fs/promises';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { isDeepStrictEqual } from 'node:util';
import { buckets, closed, homeBucket, isDocument, isMedia, kinds, priorities, priorityLevel, priorityOf, repositoryName, statuses } from '../ui/project-model.mjs';
import { changeDesk, readDesk } from './desk.mjs';
import { archiveMark, archiveState, fileRecords, storedBucket } from './project-archive.mjs';
import { changeImage, imageAction, privateImages, privateLogo } from './project-images.mjs';
import { mediaTypes, saveProjectMedia, typeOf } from './project-media.mjs';
import { catalogItems, imported, pilot, present, read, readChanges, readRoster, saveLocal, submissionDigest, workFolder } from './project-storage.mjs';
import { workspaceRoot } from './workspace.mjs';
import { closeWork, liveWork, openWork } from './work-sessions.mjs';

export const requestId = value => typeof value === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value);
const conflict = { status: 409, error: 'Changed in another tab. Copy your draft and reload to compare.' };
const changed = { status: 409, error: 'This changed meanwhile. Reload and try again.' };
const missing = { status: 404, reason: 'missing', error: 'Item unavailable. Reload the page.' };

const fields = {
  project: present,
  title: present,
  description: value => typeof value === 'string',
  kind: value => kinds.includes(value),
  bucket: value => typeof value === 'string' && Object.hasOwn(buckets, value),
  status: value => statuses.includes(value),
  assignee: value => value === null || present(value),
  executor: value => value === null || present(value),
  plan: value => value === null || present(value),
  groupTitle: value => value === null || named(value),
  priority: value => value === null || priorities.includes(value),
  parentId: value => value === null || present(value),
};

// A main task is a record of the same project, never the record itself or one below it. Ancestors
// are followed by id alone, so a task moved to another project does not hide a loop.
function invalidParent(items, parentId, project, child) {
  if (parentId === null || parentId === undefined) return;
  const local = items.filter(row => !row.scope);
  let parent = local.find(row => row.id === parentId && row.project === project);
  if (!parent) return { status: 400, reason: 'invalid', error: 'Choose a main task from the same project.' };
  for (const seen = new Set(); parent && !seen.has(parent); parent = parent.parentId && local.find(row => row.id === parent.parentId)) {
    if (parent === child) return { status: 400, reason: 'invalid', error: 'Choose a main task that is not this task or one below it.' };
    seen.add(parent);
  }
}

const isQuestion = question => Array.isArray(question?.choices) && question.choices.length > 0 && question.choices.length <= 6 &&
  question.choices.every(c => present(c?.label) && c.label.length <= 200 && (c.status === undefined || statuses.includes(c.status))) &&
  new Set(question.choices.map(c => c.label.trim())).size === question.choices.length;

// The question a record waits on: its newest one, until a comment answers it or the record closes.
function openQuestion(item) {
  const asked = item.comments.findLast(c => c.question);
  if (!asked || closed(item) || item.comments.some(c => c.answerTo === asked.id)) return null;
  return { id: asked.id, text: asked.body, choices: asked.question.choices, author: asked.author, executor: asked.executor ?? null, askedAt: asked.createdAt };
}

function invalidEditField(key, value) {
  if (Object.hasOwn(fields, key) && fields[key](value)) return;
  return key === 'status' ? { status: 400, reason: 'status', error: `Choose a status: ${statuses.join(', ')}.` }
    : { status: 400, reason: 'invalid', error: 'Invalid field.' };
}

// Without a roster any name goes.
function invalidAssignee(name, roster) {
  if (name === null || present(name) && (!roster || roster.people.includes(name))) return;
  return { status: 400, reason: 'assignee', error: 'Choose an assignee from People.' };
}

function apply(body, items, local, available, roster) {
  const { action, uuid, project, title, kind, description = '', parentId = null, assignee = null, executor = null } = body, groupTitle = body.groupTitle?.trim?.() ?? body.groupTitle ?? null;
  const item = items.find(row => row.uuid === uuid);
  const updatedAt = new Date().toISOString();
  if (action === 'create' && requestId(uuid) && present(title) && typeof description === 'string' && kinds.includes(kind) && available.has(project)) {
    const problem = !item && (invalidParent(items, parentId, project) ?? invalidEditField('executor', executor) ?? invalidEditField('groupTitle', groupTitle) ?? invalidAssignee(assignee, roster));
    if (problem) return problem;
    if (item) {
      const original = local.items.find(row => row.uuid === uuid);
      const matches = original && original.project === project && original.title === title && original.kind === kind && original.description === description
        && (original.parentId ?? null) === parentId;
      return matches ? { uuid } : conflict;
    }
    if (groupTitle !== null && isDocument(kind)) keepSections(project, groupTitle, items, local);
    local.items.push({
      uuid, project, id: 'ON-' + (local.items.length + 1),
      title, kind, description,
      bucket: homeBucket(kind), status: 'To do', creator: roster?.me ?? 'Me',
      assignee, executor, plan: null, priority: null, ...(parentId !== null && { parentId }), ...(groupTitle !== null && { groupTitle }), comments: [], createdAt: updatedAt, updatedAt,
    });
    return { uuid };
  }
  if (!item) return missing;
  let edit = local.edits.find(row => row.uuid === uuid);
  const patch = {};
  if (action === 'comment' && requestId(body.id) && present(body.text)) {
    const comments = edit?.comments ?? [];
    const saved = comments.find(c => c.id === body.id);
    if (saved) return saved.body === body.text ? { uuid } : conflict;
    const { question, answerTo, choice } = body;
    if (question !== undefined && (!isQuestion(question) || body.agentActivity || answerTo !== undefined)) {
      return { status: 400, reason: 'invalid', error: 'Give a visible question 1 to 6 choices, each with its own label.' };
    }
    const asked = answerTo === undefined ? undefined : item.comments.find(c => c.id === answerTo && c.question);
    const picked = asked?.question.choices.find(c => c.label === choice);
    if (answerTo !== undefined && !asked || choice !== undefined && !picked) {
      return { status: 400, reason: 'invalid', error: 'Answer a question on this record with one of its choices or your own text.' };
    }
    // A page left open cannot settle a newer question it does not show.
    if (asked && (item.comments.some(c => c.answerTo === answerTo) || item.comments.findLast(c => c.question) !== asked)) {
      return { status: 409, reason: 'answered', error: 'This question was already answered or replaced.' };
    }
    if (picked?.status && !closed(item)) patch.status = picked.status;
    patch.comments = [...comments, { id: body.id, author: roster?.me ?? 'Me', ...(present(body.client) && { client: body.client }),
      ...(present(body.client) && present(body.executor) && { executor: body.executor }),
      ...(body.agentActivity === true && { agentActivity: true }), ...(question && { question }), ...(asked && { answerTo }),
      body: body.text, createdAt: updatedAt }];
  } else if (action === 'attach' && present(body.title) && isMedia(body.localFile)) {
    // Not `attachments`: an older app lays an edit over its record, and the list would replace the record's own.
    patch.attached = [...(edit?.attached ?? []), { title: body.title, localFile: body.localFile }];
  } else if (action === 'edit' && body.changes && body.before && Object.keys(body.changes).length) {
    const conflicts = {};
    for (const [key, given] of Object.entries(body.changes)) {
      const problem = invalidEditField(key, given), value = key === 'groupTitle' ? given?.trim?.() ?? null : given;
      if (problem) return problem;
      if (key === 'project' && !available.has(value)) return { status: 400, reason: 'invalid', error: 'Invalid field.' };
      const stored = key === 'priority' ? priorityLevel(item.priority) : item[key] ?? null;
      if (value === stored) continue;
      if (key === 'assignee') {
        const problem = invalidAssignee(value, roster);
        if (problem) return problem;
      }
      if (key === 'parentId') {
        const problem = invalidParent(items, value, body.changes.project ?? item.project, item);
        if (problem) return problem;
      }
      if (key === 'bucket' && value === 'archive' && item.openSubtasks) {
        return { status: 400, reason: 'invalid', error: 'Finish its open subtasks before archiving this record.' };
      }
      if (stored !== body.before[key]) conflicts[key] = stored;
      else patch[key] = key === 'priority' ? priorityOf(value) : value;
    }
    if (Object.keys(conflicts).length) return body.operation ? { ...conflict, conflicts } : conflict;
  } else {
    return { status: 400, reason: 'invalid', error: 'Check the title or comment and try again.' };
  }
  if (!Object.keys(patch).length) return { uuid };
  if (patch.status && item.archivedAt) {
    patch.bucket ??= closed(patch) && item.bucket === 'archive' ? 'archive' : homeBucket(item.kind);
  }
  if (!edit) {
    edit = { uuid, comments: [] };
    local.edits.push(edit);
  }
  const mark = archiveMark(item, patch, updatedAt);
  if (mark) local.archive[uuid] = mark;
  else delete local.archive[uuid];
  if ('groupTitle' in patch && !patch.project && isDocument(item.kind) && (patch.bucket ?? item.bucket) !== 'archive') keepSections(item.project, patch.groupTitle, items, local);
  // Its place was among the documents it leaves, so it stands first where it comes.
  if ('groupTitle' in patch || 'project' in patch) delete edit.place;
  // Filing a document in a section does not change it, so its date stays.
  Object.assign(edit, patch, { updatedAt: isDocument(item.kind) && Object.keys(patch).join() === 'groupTitle' ? item.updatedAt : updatedAt }, patch.bucket && { bucket: storedBucket(patch.bucket) });
  return { uuid };
}

function readLocal(root, warnings, local) {
  let roster, imports, source = { items: [] };
  try {
    roster = readRoster(root);
  } catch {
    warnings.push('Could not load the People roster. Check the file and reload.');
  }
  try {
    imports = JSON.parse(read(join(root, 'imports.json')));
  } catch {
    warnings.push('Could not read the imported project locations. Check the file and reload.');
  }
  try {
    source = imported(root);
  } catch {
    warnings.push('Could not load the project import. Check the files and reload.');
  }
  const projects = [{ id: 'personal', name: 'Personal' }, ...(local.projects ?? []).map(({ id, name, description, rules, repos }) => ({ id, name, description, ...(rules && { rules }),
    ...(repos && { links: Object.entries(repos).map(([title, { role }]) => ({ title, url: 'https://' + title, ...(role && { role }) })) }) }))];
  if (local.people || local.me) {
    const me = local.me ?? roster?.me ?? 'Me';
    roster = { me, people: [...new Set([...(local.people ?? roster?.people ?? []), me])] };
  }
  // Imported records are never rewritten, so they are read under the names their people have by now.
  const called = name => local.names && Object.hasOwn(local.names, name) ? local.names[name] : name;
  const current = item => ({ ...item, creator: called(item.creator), assignee: called(item.assignee), comments: item.comments.map(c => ({ ...c, author: called(c.author) })) });
  const items = new Map();
  // An import or catalog staged for a team workspace was a copy of team data, which Oner Cloud holds now.
  if (!imports?.pilotProject) for (const item of source.items) items.set(item.uuid, current(item));
  if (!imports?.catalog) {
    try {
      for (const { relatedProjects, ...item } of catalogItems(root, warnings)) {
        if (!items.has(item.uuid)) items.set(item.uuid, { ...current(item), ...(relatedProjects && { relatedProjects: [] }) });
      }
    } catch {
      warnings.push('Could not load the local catalog. Check the import and reload.');
    }
  }
  const filed = local.items.some(item => item.project === pilot) || local.edits.some(edit => edit.project === pilot);
  const project = { id: pilot, name: source.project?.name || 'Visual Portfolio' };
  const shown = !imports?.pilotProject && source.items.length;
  if (!shown && !filed) project.logo = privateLogo(root, pilot, warnings);
  if (shown || filed || project.logo?.src) projects.push(project);
  return { projects, items, roster };
}

export const localProject = id => typeof id === 'string' && /^l-[a-f0-9]{12}$/.test(id);
const named = value => present(value) && value.trim().length <= 200;
const described = value => typeof value === 'string' && value.length <= 5000;
const isRule = rule => rule && present(rule.text) && rule.text.length <= 10_000;

// A group keeps projects of this computer together: `local.groups`, each naming its projects. Its
// description and rules hold for every one of them.
function organizeGroup({ id, operation, name, description, rules, projects = [], remove, before }, local, available) {
  const groups = local.groups ??= [];
  if (name !== undefined && !named(name) || description !== undefined && !described(description) ||
      rules !== undefined && !Object.values(rules ?? [null]).every(rule => rule === null || isRule(rule))) {
    return { status: 400, reason: 'invalid', error: 'Give the group a name up to 200 characters.' };
  }
  if (id === undefined) {
    const created = 'g-' + operation.replaceAll('-', '');
    // A retry changes nothing: a project may have left the group since.
    if (groups.some(g => g.id === created)) return { id: created };
    if (!name || !Array.isArray(projects) || !projects.every(p => available.has(p))) return missing;
    for (const group of groups) group.projects = group.projects.filter(p => !projects.includes(p));
    groups.push({ id: created, name: name.trim(), description: description ?? '', rules: {}, projects, createdAt: new Date().toISOString() });
    return { id: created };
  }
  const group = groups.find(g => g.id === id);
  if (remove && before !== undefined && (!group || !Array.isArray(before?.projects) || before.name !== group.name ||
      before.description !== group.description || !isDeepStrictEqual(before.rules, group.rules) ||
      !isDeepStrictEqual(new Set(before.projects), new Set(group.projects)))) return changed;
  if (!group) return missing;
  if (remove) local.groups = groups.filter(g => g !== group);
  else Object.assign(group, name !== undefined && { name: name.trim() }, description !== undefined && { description },
    rules && { rules: Object.fromEntries(Object.entries({ ...group.rules, ...rules }).filter(([, rule]) => rule)) });
  return { id };
}

function regroup({ project, group: id }, local, available) {
  const groups = local.groups ?? [], group = groups.find(g => g.id === id);
  if (!available.has(project) || id !== null && !group) return missing;
  for (const other of groups) other.projects = other.projects.filter(p => p !== project);
  group?.projects.push(project);
  return { id: project };
}

// Adds, changes or, with null, removes entries of a project, each by its name.
const merged = (old, given) => Object.fromEntries(Object.entries({ ...old, ...given }).filter(([, value]) => value !== null));

// What a project uses, its rules for agents and its repositories, one entry at a time.
function amend(project, { uses = {}, rules = {}, repos = {} }, available) {
  const invalid = error => ({ status: 400, reason: 'invalid', error });
  if (Object.entries(uses).some(([id, note]) => note !== null && (id === project.id || !available.has(id) || typeof note !== 'string' || note.length > 200))) {
    return invalid('Choose another project of this computer, and say what it is for in up to 200 characters.');
  }
  if (!Object.values(rules).every(rule => rule === null || isRule(rule))) return invalid('Give the rule some text.');
  const named = Object.entries(repos).map(([name, repo]) => [repo === null ? name : repositoryName(name), repo && { role: String(repo.role ?? project.repos?.[repositoryName(name)]?.role ?? '').trim().slice(0, 100) }]);
  if (named.some(([name]) => !name)) return invalid('Give a repository such as github.com/owner/name.');
  if (Object.keys(uses).length) project.uses = merged(project.uses, uses);
  if (Object.keys(rules).length) project.rules = merged(project.rules, rules);
  if (named.length) project.repos = merged(project.repos, Object.fromEntries(named));
  return { id: project.id };
}

// All a rule says, to compare two: a field left out says the same as an empty one.
const said = rule => rule && JSON.stringify([rule.text, rule.when ?? '', rule.roles ?? [], rule.mandatory ?? false, rule.decision ?? '']);

// The limits of Oner Cloud, so a project with the rule can move there.
const upTo = (value, max) => value === undefined || typeof value === 'string' && value.length <= max;
const isWholeRule = rule => isRule(rule) && upTo(rule.when, 1000) && upTo(rule.decision, 200) && (rule.mandatory === undefined || typeof rule.mandatory === 'boolean') &&
  (rule.roles === undefined || Array.isArray(rule.roles) && rule.roles.length <= 50 && rule.roles.every(role => typeof role === 'string' && role.length <= 100));

// One rule, changed only while it says what `before` does. A change sent again never undoes what came after it.
function changeRule(body, local, available) {
  const { operation, project: id, name, before = null, rule } = body, project = local.projects?.find(p => p.id === id);
  if (!project || !available.has(id)) return missing;
  if (typeof name !== 'string' || !name || name.length > 100) return { status: 400, reason: 'invalid', error: 'Give the rule a name up to 100 characters.' };
  if (rule !== null && !isWholeRule(rule)) {
    return { status: 400, reason: 'invalid', error: 'Give `rule` as { text, when?, roles?, mandatory?, decision? }, with text up to 10,000 characters, when up to 1,000, decision up to 200 and up to 50 roles, or null to remove it.' };
  }
  const now = Object.hasOwn(project.rules ?? {}, name) ? project.rules[name] : null;
  const digest = submissionDigest(body), applied = local.receipts?.[operation];
  if (applied && applied !== digest) return { status: 409, error: 'Operation already used for a different change.' };
  const same = said(now) === said(rule);
  if (applied && same) return { id, name };
  const refused = error => ({ status: 409, error, ...(now && { conflicts: now }) });
  if (applied) return refused(`This change was saved before, and rule ${name} was changed or removed since.`);
  if (!now && (!rule || before)) return refused(`This project has no rule ${name} now. A rule of its group changes in the app.`);
  if (!same && said(now) !== said(before)) return refused(`Rule ${name} says something else than your before. If your change still holds, send the current rule as before.`);
  project.rules = merged(project.rules, { [name]: rule });
  // Also when the rule said so already, or this change sent again would undo a later one.
  local.receipts = { ...local.receipts, [operation]: digest };
  return { id, name };
}

// The sections a project's documents stand in: those the person keeps in `local.sections`, in their order and
// also empty, then those only a document names, the latest changed first.
function sectionsOf(project, items, local) {
  const named = items.filter(item => item.project === project && isDocument(item.kind) && item.bucket !== 'archive' && item.groupTitle)
    .sort((a, b) => (Date.parse(b.updatedAt) || 0) - (Date.parse(a.updatedAt) || 0)).map(item => item.groupTitle);
  return [...new Set([...(local.sections?.[project] ?? []), ...named])];
}

// From the first document someone files on, the sections stay as they stand, also once one is empty.
function keepSections(project, name, items, local) {
  (local.sections ??= {})[project] = [...new Set([...sectionsOf(project, items, local), ...(name ? [name] : [])])];
}

function positionsOf(items) {
  return Object.fromEntries(items.map(({ uuid, groupTitle, place }) => [uuid, { groupTitle: groupTitle ?? null, place: place ?? null }]));
}

// `sections` is the whole list anew, and `renamed` says where the documents of each one left out go, null for none.
function organizeSections({ project: id, sections, renamed, before }, items, local, importedItems) {
  const moves = new Map(Object.entries(renamed ?? {})), current = sectionsOf(id, items, local);
  const affected = items.filter(item => item.project === id && isDocument(item.kind) && moves.has(item.groupTitle));
  if (before !== undefined && !isDeepStrictEqual(before, { sections: current, documents: positionsOf(affected) })) return changed;
  // A name an import brought is taken as it is.
  if (!Array.isArray(sections) || sections.length > 100 || !sections.every(name => current.includes(name) || named(name) && name === name.trim()) || new Set(sections).size < sections.length ||
      [...moves].some(([from, to]) => sections.includes(from) || to !== null && !sections.includes(to))) {
    return { status: 400, reason: 'invalid', error: 'Give each section its own name, up to 200 characters.' };
  }
  // One added or renamed meanwhile would lose its place, or come back under its old name.
  const left = current.filter(name => !sections.includes(name) && !moves.has(name));
  if (left.length) return { status: 409, error: `The sections changed meanwhile. Include ${left.join(', ')} and try again` };
  (local.sections ??= {})[id] = sections;
  for (const item of affected) {
    const edit = arranged(item, local, importedItems), to = moves.get(item.groupTitle);
    edit.groupTitle = to;
    // Under a new name they stay as they stand; among those of another section their places say nothing.
    if (to === null || current.includes(to) || [...moves.values()].filter(other => other === to).length > 1) delete edit.place;
  }
  return { id, sections };
}

// The edit of a document that is only put elsewhere: the document itself does not change, so its date stays.
function arranged(item, local, importedItems) {
  let edit = local.edits.find(row => row.uuid === item.uuid && !row.scope);
  if (!edit) {
    edit = { uuid: item.uuid, comments: [], updatedAt: item.updatedAt, ...(importedItems.has(item.uuid) && { sourceProject: importedItems.get(item.uuid).project }) };
    local.edits.push(edit);
  }
  return edit;
}

// `places` says by a document's id or uuid where it stands in its section, the lowest first; null stands before them all.
function organizeDocuments({ project: id, places, before }, items, local, importedItems) {
  const papers = items.filter(item => item.project === id && isDocument(item.kind));
  const wanted = Object.entries(places ?? {}).map(([key, place]) => ({ key, place, item: papers.find(i => i.uuid === key) ?? papers.find(i => i.id === key) }));
  const wrong = wanted.find(({ item, place }) => !item || place !== null && !Number.isFinite(place));
  if (wrong && !wrong.item && before !== undefined) return changed;
  if (wrong || !wanted.length) return { status: 400, reason: 'invalid', error: wrong && !wrong.item ? `No document ${wrong.key} in this project.` : 'Give documents their places as numbers.' };
  if (before !== undefined && !isDeepStrictEqual(before, positionsOf(wanted.map(({ item }) => item)))) return changed;
  for (const { item, place } of wanted) arranged(item, local, importedItems).place = place;
  return { id, places };
}

// The person takes another name, also on their records, comments and in People, so no second person stays
// behind. A name People already has becomes theirs.
function rename(local, roster, name, old = roster?.me ?? 'Me') {
  const as = value => value === old ? name : value;
  if (name === old) return;
  for (const row of [...local.items, ...local.edits.filter(edit => !edit.scope)]) {
    for (const key of ['creator', 'assignee']) if (row[key] === old) row[key] = name;
    for (const comment of row.comments ?? []) comment.author = as(comment.author);
  }
  local.names = { ...Object.fromEntries(Object.entries(local.names ?? {}).map(([was, now]) => [was, as(now)])), [old]: name };
  const people = local.people ?? roster?.people;
  if (people) local.people = [...new Set(people.map(as))];
  local.me = name;
}

// Projects and people of local mode. Each change names an operation, so a retry applies once.
function organize(body, local, roster, available) {
  const { action, operation } = body;
  if (!requestId(operation)) return { status: 400, reason: 'invalid', error: 'Invalid submitted change.' };
  if (action === 'group') return organizeGroup(body, local, available);
  if (action === 'regroup') return regroup(body, local, available);
  if (action === 'rule') return changeRule(body, local, available);
  if (action === 'project') {
    const { id } = body, project = id === undefined ? undefined : (local.projects ?? []).find(p => p.id === id);
    if (id !== undefined && !project) return missing;
    if (body.uses || body.rules || body.repos) {
      const result = project ? amend(project, body, available) : { status: 400, reason: 'invalid', error: 'Create the project first.' };
      if (result.error || body.name === undefined && body.description === undefined) return result;
    }
    const { name = project?.name, description = project?.description ?? '' } = body;
    if (!named(name) || !described(description)) {
      return { status: 400, reason: 'invalid', error: 'Give the project a name up to 200 characters.' };
    }
    local.projects ??= [];
    if (id === undefined) {
      const created = 'l-' + operation.replaceAll('-', '').slice(0, 12);
      const existing = local.projects.find(p => p.id === created);
      if (existing) return existing.name === name.trim() ? { id: created } : changed;
      local.projects.push({ id: created, name: name.trim(), description, createdAt: new Date().toISOString() });
      return { id: created };
    }
    if (body.before && (body.before.name !== project.name || (body.before.description ?? '') !== (project.description ?? ''))) return changed;
    Object.assign(project, { name: name.trim(), description });
    return { id };
  }
  if (action === 'person') {
    const name = body.name?.trim();
    if (!named(name)) return { status: 400, reason: 'invalid', error: 'Give the person a name up to 200 characters.' };
    const people = new Set(local.people ?? roster?.people ?? []);
    if (body.remove) people.delete(name);
    else people.add(name);
    local.people = [...people].sort((a, b) => a.localeCompare(b));
    return { name };
  }
  if (action === 'me') {
    const name = body.name?.trim();
    if (!named(name)) return { status: 400, reason: 'invalid', error: 'Give your name up to 200 characters.' };
    rename(local, roster, name);
    return { name };
  }
}

// Signed in, the person is their Oner Cloud account, so this computer takes its name, unless another person here has
// it. `account` in local.json is the name it followed last. Before the first time, `was`, the account's name at the
// sign-in, still means the same person: a rename used to leave the old name behind.
export function followAccount(name, was) {
  const root = workFolder(workspaceRoot()), { raw, changes: local } = readChanges(root);
  if (local.account === name && local.me === name) return;
  const { roster } = readLocal(root, [], local), me = roster?.me ?? 'Me';
  const apart = me !== name && !!roster?.people.includes(name);
  if (apart && local.account === name) return;
  if (!apart) {
    const first = local.account === undefined && was !== undefined && !Object.hasOwn(local.names ?? {}, was);
    rename(local, roster, name, me);
    if (first) rename(local, roster, name, was);
    local.me = name;
  }
  local.account = name;
  saveLocal(root, raw, local);
}

// Retries when another process wrote first, so an unrelated write does not refuse this one.
export function projects(body) {
  for (let tries = 0; tries < 5; tries++) {
    const result = readOrChange(body);
    if (result) return result;
  }
  return conflict;
}

// Personal projects and records, kept on this computer. Edits a former Git team workspace
// left for its records are not shown: Oner Cloud holds team records now. Nothing when another
// process changed local.json meanwhile. `more` changes of the same record are saved together with `body`.
function readOrChange(body, also, more = []) {
  const root = workFolder(workspaceRoot());
  const warnings = [];
  const { raw, changes: local } = readChanges(root);
  // A project moved to Oner Cloud is read there; its records stay in local.json as a backup.
  const moved = local.moved ?? {};
  const gone = new Set(Object.values(moved).flatMap(entry => entry.records));
  const { projects: all, items: importedItems, roster } = readLocal(root, warnings, local);
  const groups = local.groups ?? [];
  const kept = all.filter(p => p.id === 'personal' || !moved[p.id]), shown = new Set(kept.map(p => p.id));
  const projects = kept.map(p => {
    const group = groups.find(g => g.projects.includes(p.id)), uses = Object.entries(local.projects?.find(one => one.id === p.id)?.uses ?? {}).filter(([id]) => shown.has(id));
    return { ...p, ...(group && { group: group.id }), ...(uses.length && { related: uses.map(([id]) => id), usesFor: Object.fromEntries(uses.filter(([, note]) => note)) }) };
  });
  if (imageAction(body?.action)) {
    if (body.scope !== undefined || !requestId(body.operation) || !requestId(body.uuid) ||
        !(body.group === undefined ? projects : groups).some(p => p.id === (body.group ?? body.project)) ||
        body.action === 'avatar' && body.project !== 'personal') return changed;
    return changeImage(root, body, body.group ?? body.project);
  }
  const avatar = !body && privateImages(root, projects, warnings);
  const available = new Set(projects.map(p => p.id));
  const personal = [...importedItems.values(), ...local.items];
  const edits = new Map(local.edits.filter(edit => !edit.scope).map(edit => [edit.uuid, edit]));
  const merge = item => {
    const edit = edits.get(item.uuid);
    const project = available.has(edit?.project) ? edit.project : available.has(item.project) ? item.project : 'personal';
    if (!edit) return { ...item, project };
    const updatedAt = Date.parse(item.updatedAt) > Date.parse(edit.updatedAt) ? item.updatedAt : edit.updatedAt;
    const { sourceProject, scope, attached, ...changes } = edit;
    return { ...item, ...changes, ...archiveState(item, edit, local.archive[item.uuid]), project, updatedAt,
      statusType: edit.status ? null : item.statusType, comments: [...item.comments, ...edit.comments],
      ...(attached && { attachments: [...(item.attachments ?? []), ...attached] }) };
  };
  const items = fileRecords(personal.filter(item => !gone.has(item.uuid)).map(merge));
  const aliases = Object.fromEntries(Object.entries(moved).filter(([id]) => id !== 'personal').map(([id, entry]) => [id, entry.project]));
  if (!body) {
    const me = roster?.me ?? 'Me';
    const work = liveWork(me);
    const desk = readDesk(warnings);
    const open = new Set(items.filter(item => !closed(item) && item.bucket !== 'archive').map(item => item.uuid));
    return { projects: projects.map(p => ({ ...p, sections: sectionsOf(p.id, items, local) })), groups: groups.map(({ id, name, description, rules }) => ({ id, name, description, rules, logo: privateLogo(root, id, warnings) })),
      order: desk.order, aliases, avatar, people: roster?.people ?? [], me,
      items: items.map(item => ({ ...item, ...(isDocument(item.kind) && { place: item.place ?? null }), working: work.get(item.uuid) ?? null, question: openQuestion(item) })),
      next: desk.next.filter(uuid => open.has(uuid)).map(uuid => ({ uuid })), notes: desk.notes, warning: warnings.join(' ') || undefined };
  }
  if (body.scope !== undefined) return changed;
  if (body.action === 'note' && requestId(body.id)) return changeDesk(body);
  if (body.action === 'order') {
    const known = Object.entries(body.order ?? {}).filter(([id]) => available.has(id) || groups.some(g => g.id === id));
    return changeDesk({ action: 'order', order: Object.fromEntries(known) });
  }
  if (body.action === 'next') return items.some(item => item.uuid === body.uuid) ? changeDesk(body) : missing;
  if (body.action === 'sections' || body.action === 'documents') {
    const result = available.has(body.project) ? (body.action === 'sections' ? organizeSections : organizeDocuments)(body, items, local, importedItems) : missing;
    return result.error || saveLocal(root, raw, local) ? result : undefined;
  }
  if (['project', 'rule', 'group', 'regroup', 'person', 'me'].includes(body.action)) {
    const result = organize(body, local, roster, available);
    if (result.error) return result;
    return saveLocal(root, raw, local) ? result : undefined;
  }
  if (Object.hasOwn(body, 'operation')) {
    if (!requestId(body.operation) || !present(body.uuid) || !['create', 'edit', 'comment', 'attach'].includes(body.action)) {
      return { status: 400, error: 'Invalid submitted change.' };
    }
    const digest = submissionDigest(body);
    const receipts = local.receipts ??= {};
    if (typeof receipts !== 'object' || Array.isArray(receipts)) return conflict;
    if (Object.hasOwn(receipts, body.operation)) {
      return receipts[body.operation] === digest ? { uuid: body.uuid } : { status: 409, error: 'Operation already used for a different change.' };
    }
    receipts[body.operation] = digest;
  }
  const localChanges = { ...local, edits: local.edits.filter(edit => !edit.scope) };
  let result;
  for (const change of [body, ...more]) {
    result = apply(change, items, localChanges, available, roster);
    if (result.error) return result;
  }
  if (localChanges.sections) local.sections = localChanges.sections;
  const edit = localChanges.edits.find(row => row.uuid === body.uuid);
  if (edit && !edits.has(body.uuid)) {
    if (importedItems.has(body.uuid)) edit.sourceProject = importedItems.get(body.uuid).project;
    local.edits.push(edit);
  }
  return saveLocal(root, raw, local, also) ? result : undefined;
}

// An agent takes a record. Its session is saved together with the status and the executor, so of two
// agents that start at once one gets it, and a retry leaves the record as it is by then.
export function startWork(start) {
  for (let tries = 0; tries < 5; tries++) {
    const { change, ...opened } = openWork(start);
    if (!change) return opened;
    const item = projects().items.find(row => row.uuid === start.record);
    if (!item) return missing;
    // A document has no progress to show.
    const changes = { executor: start.executor, ...(!isDocument(item.kind) && { status: 'In progress', ...(item.archivedAt && { bucket: 'work' }) }) };
    const before = { executor: item.executor ?? null, status: item.status, bucket: item.bucket };
    const result = readOrChange({ action: 'edit', uuid: item.uuid, before, changes }, [change]);
    if (result && !result.error) return opened;
    if (result && result.status !== 409) return result;
  }
  return changed;
}

// An agent finishes its work on a record. What came of it, the status and the end of the session are
// saved together, so a retry finds the text it wrote. A status set meanwhile stays, and so does the
// one left by a session that took the record while this one was silent.
export function endWork({ id, client, outcome, result, question }) {
  for (let tries = 0; tries < 5; tries++) {
    const { session, taken, change } = closeWork(id, outcome);
    if (!session) return { error: 'No such work session.' };
    const item = projects().items.find(row => row.uuid === session.record);
    if (!item) return missing;
    if (!change) {
      const saved = item.comments.filter(c => c.createdAt >= session.startedAt).map(c => c.body);
      return [result, question?.text].every(text => text === undefined || saved.includes(text)) ? { session, status: item.status }
        : { error: 'This work session had already ended, so nothing was written. Call start_work again, then end_work.' };
    }
    const comment = { action: 'comment', uuid: item.uuid, client, executor: session.executor };
    const changes = [
      ...(result === undefined ? [] : [{ ...comment, id: randomUUID(), text: result, agentActivity: outcome !== 'done' }]),
      ...(question ? [{ ...comment, id: randomUUID(), text: question.text, question: { choices: question.choices } }] : []),
    ];
    const status = question ? 'Needs decision' : outcome === 'done' ? 'Done' : 'Paused';
    const moves = question ? !closed(item) : outcome === 'done' ? !closed(item) && item.status !== 'In review' : item.status === 'In progress';
    if (moves && !taken && !isDocument(item.kind)) changes.push({ action: 'edit', uuid: item.uuid, before: { status: item.status }, changes: { status } });
    const [first, ...more] = changes;
    const saved = readOrChange(first, [change], more);
    if (saved && !saved.error) return { session, status: projects().items.find(row => row.uuid === item.uuid).status };
    if (saved && saved.status !== 409) return saved;
  }
  return changed;
}

// Hides a project's records once Oner Cloud holds them. A retry adds the records it moved.
export function markMoved(project, team, records) {
  const root = workFolder(workspaceRoot());
  const { raw, changes } = readChanges(root);
  changes.moved ??= {};
  const known = changes.moved[project]?.records ?? [];
  changes.moved[project] = { project: team, records: [...new Set([...known, ...records])], movedAt: new Date().toISOString() };
  return saveLocal(root, raw, changes);
}

// The team project that the last finished move of a project went to.
export const movedTo = project => readChanges(workFolder(workspaceRoot())).changes.moved?.[project]?.project;

// The move id kept for a key (cloud, member and local project), so a repeated move by the same account goes on.
export const moveId = key => readChanges(workFolder(workspaceRoot())).changes.moveIds?.[key];
// A move of the same project in another tab may have replaced `was` first; both then go on with its id.
export function renewMoveId(key, was) {
  const root = workFolder(workspaceRoot());
  const { raw, changes } = readChanges(root), kept = changes.moveIds?.[key];
  if (kept !== was) return kept;
  const id = randomUUID();
  changes.moveIds = { ...changes.moveIds, [key]: id };
  if (saveLocal(root, raw, changes)) return id;
}

export function uploadProjectMedia({ uuid, project }, type, bytes) {
  if (!present(uuid) || !present(project)) return { status: 400, error: 'Choose a record and destination for the file.' };
  if (!projects().items.some(row => row.uuid === uuid && row.project === project)) return missing;
  return saveProjectMedia(workFolder(workspaceRoot()), type, bytes);
}

// An agent's image or video: stored, then listed on its record under the name people see.
export function attachMedia({ uuid, project, operation, name, bytes }) {
  const type = typeOf(name);
  const saved = uploadProjectMedia({ uuid, project }, type, bytes);
  if (saved.status === 415) return { ...saved, error: 'Give a PNG, JPEG, WebP, GIF, MP4, WebM or MOV whose name ends with its extension.' };
  if (saved.error) return saved;
  const result = projects({ action: 'attach', operation, uuid, title: name, localFile: saved.href.split('/').at(-1) });
  return result.error ? result : { name, url: saved.href, contentType: type, size: bytes.length };
}

// The folder that holds a personal media file, if any.
function mediaFolder(name) {
  if (!isMedia(name)) return;
  const root = workFolder(workspaceRoot());
  const isDirectory = path => lstatSync(path, { throwIfNoEntry: false })?.isDirectory();
  return [join(root, pilot + '-media'), join(root, 'media')].find(dir =>
    isDirectory(dir) && lstatSync(join(dir, name), { throwIfNoEntry: false })?.isFile());
}

export function mediaFile(name) {
  const dir = mediaFolder(name);
  return dir && join(dir, name);
}

export async function mediaBytes(name) {
  const dir = mediaFolder(name);
  if (!dir) return null;
  const file = await open(join(dir, name), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try { return await file.readFile(); } finally { await file.close(); }
}

export async function media(name, range, res) {
  const dir = mediaFolder(name);
  if (!dir) return false;
  const file = await open(join(dir, name), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = await file.stat();
    if (!stat.isFile() || !stat.size) return false;
    const { size } = stat;
    const match = /^bytes=(?:(\d+)-(\d*)|-(\d+))$/.exec(range);
    const suffix = match?.[3];
    const start = suffix ? Math.max(0, size - Number(suffix)) : Number(match?.[1] ?? 0);
    const end = !suffix && match?.[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
    if (start > end) {
      res.writeHead(416, { 'Content-Range': 'bytes */' + size }).end();
      return true;
    }
    res.writeHead(match ? 206 : 200, {
      'Content-Type': mediaTypes[name.split('.')[1]], 'Content-Length': end - start + 1, 'Accept-Ranges': 'bytes',
      'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Cross-Origin-Resource-Policy': 'same-origin',
      ...(match && { 'Content-Range': 'bytes ' + start + '-' + end + '/' + size }),
    });
    await pipeline(file.createReadStream({ start, end }), res);
    return true;
  } finally {
    await file.close();
  }
}
