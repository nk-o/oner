// The local MCP server: agents on this computer read and write local projects in ~/.oner with the
// tool names and fields of Oner Cloud's MCP server, so a skill works the same in both modes.
// It speaks JSON-RPC over stdio, one message per line, and never touches the network.
import { randomUUID } from 'node:crypto';
import { isAbsolute } from 'node:path';
import { createInterface } from 'node:readline';
import { buckets, closed, isDocument, kinds, priorities, priorityLevel, repositoryName, searchWords, statuses, titleFirst } from '../ui/project-model.mjs';
import { bestMatches } from './find-work.mjs';
import { fileIn, openMedia, readUpload } from './project-media.mjs';
import { attachMedia, endWork, mediaFile, projects as local, ruleOf, startWork } from './projects.mjs';
import { answer, renewWork, reportWork, workTtlMs } from './work-sessions.mjs';

const versions = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const string = (description, extra = {}) => ({ type: 'string', description, ...extra });
const fields = {
  title: string('Title'), description: string('Markdown text'), kind: string('Kind', { enum: kinds }),
  bucket: string('Bucket', { enum: Object.keys(buckets) }), status: string('Status', { enum: statuses }),
  assignee: { type: ['string', 'null'], description: 'A name from people, or null' }, project: string('Project id, to move the record'),
  executor: { type: ['string', 'null'], description: 'Who does the work, as "Agent · Model", such as "Amp · Claude Opus 5.5"' }, plan: { type: ['string', 'null'] },
  groupTitle: { type: ['string', 'null'], description: "The section of the project's documents a document stands in, one of read_project's sections or a new name; null for none" },
  priority: { type: ['string', 'null'], enum: [...priorities, null], description: "A level's name, or null for no priority" },
  parentId: { type: ['string', 'null'], description: 'The id of the main task in the same project, such as ON-12, or null for none' },
};
const operation = string('Optional. Send the same UUID again to retry a write that applies once');
const object = (properties, required = []) => ({ type: 'object', properties, required, additionalProperties: false });

const ruleInput = { ...object({ text: string('What to do'), when: string('When it applies'), roles: { type: 'array', items: { type: 'string' } }, mandatory: { type: 'boolean' }, decision: string('Who decided it') }, ['text']), type: ['object', 'null'] };
const choices = { type: 'array', minItems: 1, maxItems: 6, items: object({ label: string('The answer'),
  status: string('The status the record takes when a person picks this answer', { enum: statuses }) }, ['label']) };
const outcomes = ['done', 'paused', 'stopped'];
// A web address, or a Markdown link for work that lives only on this computer.
const linked = /\w:\/\/\S|\]\([^)\s][^)]*\)/;

class Refusal extends Error {}
const refuse = message => { throw new Refusal(message); };

// What an agent gets costs it context, so a list has short lines, a write answers with a receipt, and
// fields that say nothing are left out: null, and an empty list or object.
const isEmpty = value => value === null || value === undefined || typeof value === 'object' && !Object.keys(value).length;
const clean = value => Array.isArray(value) ? value.map(clean) : typeof value === 'object' && value !== null ? cleanFields(value) : value;
const cleanFields = fields => Object.fromEntries(Object.entries(fields).map(([key, value]) => [key, clean(value)]).filter(([, value]) => !isEmpty(value)));
// An answer's own lists stay when empty: no matches is an answer too.
const withoutEmpty = answer => Object.fromEntries(Object.entries(answer).filter(([, value]) => value !== null && value !== undefined).map(([key, value]) => [key, clean(value)]));

const line = ({ id, title, kind, status, project, assignee, priority, parentId, groupTitle, place, working, question, updatedAt }) => ({ id, title, kind, status, project, assignee,
  priority: priorityLevel(priority), parentId, groupTitle: isDocument(kind) ? groupTitle : null, place, working: working?.executor, question: question?.text.slice(0, 200), updatedAt: updatedAt?.slice(0, 10) });
const receipt = ({ id, uuid, title, status, updatedAt }) => ({ id, uuid, title, status, updatedAt });

// The newest comments whose text fits; a long record's older ones come with `all`.
const commentBudget = 20_000;
function forAgent(item, all = false) {
  let left = commentBudget;
  const from = item.comments.findLastIndex(({ body }) => (left -= body.length) < 0);
  // The newest one always comes, however long it is.
  const comments = all ? item.comments : item.comments.slice(Math.max(0, Math.min(from + 1, item.comments.length - 1)));
  const earlier = item.comments.length - comments.length;
  return cleanFields({ ...item, priority: priorityLevel(item.priority), comments: comments.map(({ client: _, ...comment }) => comment),
    ...(earlier > 0 && { earlierComments: `${earlier} older comments left out; read_record with all: "true" gives them` }) });
}

const current = item => !item.agentActivity && item.bucket !== 'archive' && (!closed(item) || isDocument(item.kind));

function project(state, id) {
  return state.projects.find(p => p.id === id) ?? refuse(`No local project ${id}. Use list_projects.`);
}

function detail(state, id) {
  const { name, description, group: inside, related, usesFor, rules, sections, links = [] } = project(state, id);
  const group = state.groups.find(g => g.id === inside);
  return cleanFields({ id, name, purpose: description ?? null, repos: Object.fromEntries(links.map(({ title, role = '' }) => [title, { role }])), uses: related, usesFor, rules, sections,
    group: group ? { id: group.id, name: group.name, purpose: group.description, rules: group.rules } : null, people: state.people, me: state.me,
    open: state.items.filter(item => item.project === id && current(item)).length });
}

// What find_work gives of a project's rules, in characters. The mandatory ones come first while they
// fit, and `moreRules` tells of those left out.
const rulesBudget = 8_000;
function withRules({ id, name, rules = {}, group }) {
  const all = [rules, group?.rules ?? {}].flatMap(from => Object.entries(from).map(([key, rule]) => ({ from, key, rule })));
  let left = rulesBudget - (group?.purpose?.length ?? 0);
  const shown = all.toSorted((a, b) => Number(b.rule.mandatory ?? false) - Number(a.rule.mandatory ?? false)).filter(({ key, rule }) => {
    const size = JSON.stringify([key, rule]).length;
    if (size > left) return false;
    left -= size;
    return true;
  });
  const rest = all.filter(one => !shown.includes(one)), mandatory = rest.filter(({ rule }) => rule.mandatory).length;
  const of = from => Object.fromEntries(shown.filter(one => one.from === from).map(({ key, rule }) => [key, rule]));
  return cleanFields({ id, name, rules: of(rules), group: group && { ...group, rules: group.rules && of(group.rules) },
    moreRules: rest.length ? `${rest.length} of ${all.length} rules left out${mandatory ? `, ${mandatory} of them mandatory` : ''}; read_project with id: "${id}" gives them all` : null });
}

// The limits of Oner Cloud, so a project with the rule can move there.
const isText = (value, max) => value === undefined || typeof value === 'string' && value.length <= max;
const isRuleInput = rule => typeof rule?.text === 'string' && rule.text.trim() && isText(rule.text, 10_000) && isText(rule.when, 1000) && isText(rule.decision, 200) &&
  (rule.mandatory === undefined || typeof rule.mandatory === 'boolean') && (rule.roles === undefined || Array.isArray(rule.roles) && rule.roles.every(role => isText(role, 100)));

// All a rule says, to compare two: a field left out says the same as an empty one.
const said = rule => rule && JSON.stringify([rule.text, rule.when ?? '', rule.roles ?? [], rule.mandatory ?? false, rule.decision ?? '']);

function record(state, id) {
  const found = state.items.filter(item => item.uuid === id || item.id === id);
  if (found.length !== 1) refuse(found.length ? `${id} names several records. Use a uuid: ${found.map(item => `${item.uuid} (${item.title})`).join(', ')}.` : `No local record ${id}.`);
  return found[0];
}

// A write's answer from projects(): a refusal becomes the tool's error.
function written(result) {
  if (result.error) refuse(result.conflicts ? `${result.error} Current: ${JSON.stringify(result.conflicts)}` : result.error);
  return result;
}

// The agent client named at initialize, so its writes renew only its own work sessions.
let client = null;

const tools = {
  list_projects: {
    summary: "List the projects on this computer",
    input: object({}),
    run: () => {
      const state = local();
      return { projects: state.projects.map(({ id, name, description, group }) => {
        const { name: label } = state.groups.find(g => g.id === group) ?? {};
        return { id, name, purpose: description, group: label };
      }) };
    },
  },
  read_project: {
    summary: "Read a project with its people, open record count, repositories, rules, the projects it uses, sections of documents and group, whose purpose and rules hold for the project too",
    input: object({ id: string('Project id') }, ['id']),
    run: ({ id }) => detail(local(), id),
  },
  create_project: {
    summary: 'Create a project on this computer',
    input: object({ operation, name: string('Name'), purpose: string('What the project is for') }, ['name']),
    run: ({ operation: op = randomUUID(), name, purpose = '' }) =>
      written(local({ action: 'project', operation: op, name, description: purpose ?? '' })),
  },
  edit_project: {
    summary: 'Change a project on this computer: its name, purpose, and the projects it uses. `uses` replaces the whole old list; `usesFor` changes only the notes it names, and an empty one removes its note',
    input: object({ id: string('Project id'), operation, name: string('Name'), purpose: string('Purpose'), uses: { type: 'array', items: { type: 'string' }, description: 'Ids of the projects it uses' },
      usesFor: { type: 'object', additionalProperties: { type: 'string' }, description: 'What it uses each of them for, by the id in uses, in a few words people read too' } }, ['id']),
    run: ({ id, operation: op = randomUUID(), name, purpose, uses, usesFor = {} }) => {
      const state = local();
      const before = project(state, id);
      if (id === 'personal') refuse('Personal is built in and keeps its name.');
      const linked = before.related ?? [], kept = uses ?? linked, stray = Object.keys(usesFor).find(other => !kept.includes(other));
      if (stray) refuse(`usesFor: ${stray} is not in uses.`);
      const links = { ...Object.fromEntries([...linked.filter(other => !kept.includes(other)).map(other => [other, null]), ...kept.filter(other => !linked.includes(other)).map(other => [other, ''])]), ...usesFor };
      const said = name !== undefined || purpose !== undefined;
      if (!said && !Object.keys(links).length) return { id };
      return written(local({ action: 'project', operation: op, id, ...(Object.keys(links).length && { uses: links }), ...(said && { name: name ?? before.name, description: purpose ?? before.description ?? '',
        before: { name: before.name, description: before.description ?? '' } }) }));
    },
  },
  edit_rule: {
    summary: "Add, change or remove one rule of a project; the others stay as they are. To add one, give `rule`. To change or remove one, also give its `name` and, as `before`, what it says now: when that no longer matches, nothing changes and the current rule comes back. A rule of the project's group changes in the app",
    input: object({ id: string("The project's id"), operation, name: string("The rule's key in `rules`; a new rule gets one when you leave it out", { minLength: 1, maxLength: 100 }),
      before: { ...ruleInput, description: 'The whole rule as you read it; leave it out for a new one' },
      rule: { ...ruleInput, description: 'The whole rule as it should be, where a field left out is gone; null removes it. `when` says when it applies, and `decision` who decided it, in their words, and the date' } }, ['id', 'rule']),
    run: ({ id, operation: op = randomUUID(), name, before = null, rule }) => {
      const state = local(), kept = project(state, id);
      if (id === 'personal') refuse('Personal is built in and has no rules.');
      if (rule !== null && !isRuleInput(rule)) refuse('Give `rule` as { text, when?, roles?, mandatory?, decision? }, with text up to 10,000 characters, when up to 1,000 and decision up to 200, or null to remove it.');
      if (name === undefined && (before || !rule)) refuse('Say in name which rule to change or remove.');
      // From the operation, so a retry adds the rule once.
      const key = name ?? 'r-' + op.replaceAll('-', '').slice(0, 10).toLowerCase(), now = ruleOf(kept, key);
      // A retry, or someone made the same change. A rule of the group would still hold, though.
      const shared = !rule && !now && Object.hasOwn(state.groups.find(g => g.id === kept.group)?.rules ?? {}, key);
      if (said(now) === said(rule) && !shared) return { id, name: key };
      if (shared || said(now) !== said(before)) refuse(now ? `Rule ${key} says something else than your before. If your change still holds, send the current rule as before. Current: ${JSON.stringify(now)}` : `This project has no rule ${key} now. A rule of its group changes in the app.`);
      written(local({ action: 'project', operation: op, id, rules: { [key]: rule }, before: { rules: { [key]: now } } }));
      return { id, name: key };
    },
  },
  edit_sections: {
    summary: "Add, order, rename or delete the sections of a project's documents. `sections` is the whole list in its new order, and `renamed` says what became of each one it leaves out. To move a document, change its groupTitle with edit_record",
    input: object({ id: string('Project id'), sections: { type: 'array', items: { type: 'string' }, maxItems: 100 },
      renamed: { type: 'object', additionalProperties: { type: ['string', 'null'] }, description: 'By the old name: the section its documents go to, or null to leave them in none' } }, ['id', 'sections']),
    run: ({ id, sections, renamed }) => {
      project(local(), id);
      return written(local({ action: 'sections', project: id, sections, renamed }));
    },
  },
  order_documents: {
    summary: 'Order the documents of a project within their sections. search_records shows where each one stands as `place`. To move a document to another section, change its groupTitle with edit_record first',
    input: object({ id: string('Project id'), places: { type: 'object', additionalProperties: { type: ['number', 'null'] },
      description: "By a document's id or uuid: its place in its section, the lowest first, such as 0, 1, 2 for all of them. null stands before every placed one, the latest changed first. Documents you leave out keep theirs" } }, ['id', 'places']),
    run: ({ id, places }) => {
      project(local(), id);
      return written(local({ action: 'documents', project: id, places }));
    },
  },
  find_work: {
    summary: 'Find the record a request is about. Call it once before you start work a person asked for in a chat, so work Oner already tracks does not stay open there. `open` holds the closest open records and `done` those finished in the last 30 days, the closest first; they only share words with yours, so judge by title and `about`. When one is the same work, take it with start_work; when none is, go on without a record. `project` holds the rules to follow either way, its own and those of its group',
    input: object({ about: string('What the work is, in ten to thirty words: the screen, feature or error by name, in English and in the language the records are written in'),
      repository: string('Where the work happens, such as github.com/owner/name. One no project has searches them all'), project: string("A project's id, to search it alone") }, ['about']),
    run: ({ about, repository, project: asked }) => {
      if (!about?.trim()) refuse('Say what the work is about.');
      const state = local(), name = repository && repositoryName(repository);
      const owner = asked ? project(state, asked) : name && state.projects.find(p => p.links?.some(link => link.title === name)), id = owner?.id;
      const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
      const items = state.items.filter(item => (!id || item.project === id) && !item.agentActivity);
      const lines = (found, limit) => bestMatches(about, found, limit).map(({ id: ref, title, kind, status, project: home, working, description }) => ({
        id: ref, title, kind, status, project: id ? null : home, working: working?.executor, about: (description ?? '').replace(/\s+/g, ' ').trim().slice(0, 200) }));
      return { project: owner ? withRules(detail(state, id)) : null, open: lines(items.filter(item => !closed(item) && item.bucket !== 'archive'), 6),
        // Most finished work is archived within days, and is still finished work.
        done: lines(items.filter(item => item.status === 'Done' && item.closedAt > since), 3) };
    },
  },
  search_records: {
    summary: "List a project's records, or find records with every one of the words in their id, title or text. A page of short lines: read_record opens one, and `next` is there when more follow. To check whether a request already has a record, use find_work",
    input: object({ project: string('Project id'), query: string('Words to find'), bucket: string('Bucket', { enum: Object.keys(buckets) }),
      all: string('Include completed, archived and agent records', { enum: ['true', 'false'] }),
      limit: { type: 'integer', minimum: 1, maximum: 200, description: 'Lines per page, 50 when left out' },
      offset: { type: 'integer', minimum: 0, description: '`next` of the page before' } }),
    run: ({ project: id, query = '', bucket, all, limit = 50, offset = 0 }) => {
      if (!Number.isInteger(limit) || limit < 1 || limit > 200) refuse('Give a limit from 1 to 200.');
      if (!Number.isInteger(offset) || offset < 0) refuse('Give the offset `next` named.');
      const state = local();
      if (id) project(state, id);
      const words = searchWords(query);
      const records = state.items.filter(item => (!id || item.project === id) && (!bucket || item.bucket === bucket) &&
        (all === 'true' || current(item)) &&
        words.every(word => [item.id, item.title, item.description].join(' ').toLowerCase().includes(word)));
      const page = titleFirst(records, words).slice(offset, offset + limit).map(line);
      return { records: id ? page.map(row => ({ ...row, project: null })) : page, next: records.length > offset + limit ? offset + limit : null };
    },
  },
  read_record: {
    summary: 'Read a record by its id (such as ON-4) or uuid, with comments and files. A field it leaves out is empty: null in `before` of edit_record. Open its images and other files with read_file',
    input: object({ id: string('Record id or uuid'), all: string('Every comment of a long record, not only the newest', { enum: ['true', 'false'] }) }, ['id']),
    run: ({ id, all }) => forAgent(record(local(), id), all === 'true'),
  },
  read_file: {
    summary: 'Open a file of a record: an image, screenshot or video. An image up to 3.75 MB comes back as an image to look at, and every file with its path on this computer',
    input: object({ file: string("The file's address from read_record: an attachment's localFile, or a link in the description or a comment, such as /project-media/personal/…") }, ['file']),
    run: ({ file }) => {
      const path = mediaFile(fileIn(String(file).trim()));
      return path ? openMedia(path) : refuse("No such file on this computer. A file of a team project opens with read_file of Oner Cloud's MCP server.");
    },
  },
  attach_file: {
    summary: "Attach an image or a video on this computer, up to 50 MiB, to a record. The result's url can go into a description or a comment as ![name](url) for an image",
    input: object({ id: string('Record id or uuid'), operation, name: string('With its extension, such as shot.png'),
      path: string('The absolute path of the file'), data: string("The file's bytes in base64, when it is not on this computer") }, ['id', 'name']),
    run: ({ id, operation: op = randomUUID(), name, path, data }) => {
      if (!path === !data || path && !isAbsolute(path)) refuse('Give an absolute path or data.');
      const { bytes, error } = path ? readUpload(path) : { bytes: Buffer.from(data, 'base64') };
      if (error) refuse(error);
      const { uuid, project } = record(local(), id);
      const attached = written(attachMedia({ uuid, project, operation: op, name: String(name).trim(), bytes }));
      renewWork(uuid, client);
      return attached;
    },
  },
  read_me: {
    summary: 'The person this computer writes as; assign a record to them with their name',
    input: object({}),
    run: () => ({ name: local().me }),
  },
  create_record: {
    summary: "Create a record in a local project",
    input: object({ operation: string('Becomes the record uuid; optional'), project: string('Project id'), title: fields.title,
      description: fields.description, kind: fields.kind, assignee: fields.assignee, executor: fields.executor, parentId: fields.parentId, groupTitle: fields.groupTitle }, ['project', 'title']),
    run: ({ operation: uuid = randomUUID(), project: id, title, description = '', kind = 'task', assignee = null, executor = null, parentId = null, groupTitle = null }) => {
      if (executor !== null && !executor?.trim()) refuse('Give an executor, or leave it out.');
      written(local({ action: 'create', uuid, project: id, title, description, kind, parentId, assignee, executor, groupTitle }));
      return receipt(record(local(), uuid));
    },
  },
  edit_record: {
    summary: "Change fields of a record. `before` holds each changed field's current value; when one no longer matches, nothing changes and the current values come back",
    input: object({ id: string('Record id or uuid'), operation, before: object(fields), changes: object(fields) }, ['id', 'before', 'changes']),
    run: ({ id, operation: op = randomUUID(), before, changes }) => {
      const { uuid } = record(local(), id);
      written(local({ action: 'edit', operation: op, uuid, before, changes }));
      renewWork(uuid, client);
      return receipt(record(local(), uuid));
    },
  },
  comment_record: {
    summary: 'Add a comment to a record. To ask a person something, give `question` with ready answers: the record then waits at the top of their Today until they answer, and report_work or read_record returns the answer. With agentActivity true it is a note for agents: the app hides it from people, and read_record returns it to the next agent. A comment a person asked you to write, a question, or a result stays visible',
    input: object({ id: string('Record id or uuid'), operation, text: string('Markdown text'), agentActivity: { type: 'boolean' },
      executor: string('Who writes, as "Agent · Model", such as "Amp · Claude Opus 5.5"; required from an agent'),
      question: { ...object({ choices }, ['choices']),
        description: 'Makes the comment a question; a person picks a choice or writes their own' },
      answerTo: string('The id of the question this comment answers'),
      choice: string('The label of the picked choice, whose status the record then takes') }, ['id', 'text']),
    run: ({ id, operation: op = randomUUID(), text, agentActivity, executor, question, answerTo, choice }) => {
      if (client && !executor?.trim()) refuse('Give an executor, such as "Amp · Claude Opus 5.5".');
      const { uuid } = record(local(), id);
      written(local({ action: 'comment', operation: op, uuid, id: op, text, client, agentActivity, executor: client && executor.trim(), question, answerTo, choice }));
      renewWork(uuid, client);
      return { id: op };
    },
  },
  start_work: {
    summary: `Take a record to work on now. It sets the status to In progress and the executor, so neither needs an edit, and is refused while another session works on the record. Oner shows Working until you call end_work, or until ${workTtlMs / 60_000} minutes pass without report_work or a write of yours to the record. The brief holds the record and its project as read_record and read_project give them: the goal, earlier decisions, answers and notes, and the rules to follow`,
    input: object({ id: string('Record id or uuid'), operation: string('Becomes the session id; a retry returns the same session'),
      executor: fields.executor, link: string('The session doing the work, such as the thread URL; the same one may start again over its own live session') }, ['id', 'executor']),
    run: ({ id, operation: op = randomUUID(), executor, link = null }) => {
      if (!executor?.trim()) refuse('Give an executor, such as "Amp · Claude Opus 5.5".');
      const { uuid, id: recordId } = record(local(), id);
      const session = 'w-' + op.replaceAll('-', '').toLowerCase();
      const { held, session: started } = written(startWork({ id: session, record: uuid, recordId, client, executor: executor.trim(), link }));
      if (held) refuse(`${held.executor} is working on this record. Take another one, or try again after ${answer(held).expiresAt} if that session goes silent.`);
      if (started.record !== uuid) refuse('This operation id belongs to another work session.');
      const state = local(), found = record(state, uuid);
      return { ...answer(started), brief: { record: forAgent(found), project: detail(state, found.project) } };
    },
  },
  report_work: {
    summary: 'Keep your work session live. Call it before a step that may take an hour or more, and to see answers; your writes to the record keep the session live too, and after a longer silence this call continues it unless another session took the record. `answers` holds every answer people gave to questions on the record, oldest first. One with `executor` was written by that agent, not by the author themselves',
    input: object({ session: string('The id start_work returned') }, ['session']),
    run: ({ session }) => {
      const { work, missing } = reportWork(session);
      if (missing) refuse('No such work session.');
      if (!work) refuse('This work session ended, or another one took the record. Call start_work again.');
      const comments = local().items.find(item => item.uuid === work.record)?.comments ?? [];
      return { ...answer(work), answers: comments.filter(c => c.answerTo).map(c => ({
        question: comments.find(asked => asked.id === c.answerTo)?.body ?? '', text: c.body, author: c.author, executor: c.executor ?? c.client ?? null, at: c.createdAt })) };
    },
  },
  list_next: {
    summary: 'The local records this person put in Next, first to do first, as uuids for read_record',
    input: object({}),
    run: () => ({ next: local().next.map(({ uuid }) => uuid) }),
  },
  end_work: {
    summary: 'Finish your work on a record: write what came of it, or ask a person what the work waits on, set the status and end the session, all at once. `done` shows the result to people and sets Done; `paused` and `stopped` leave the record open, keep the result as a note for the next agent and set Paused; a question sets Needs decision. In review and a closed status you set before stay',
    input: object({ session: string('The id start_work returned'),
      outcome: string('done when left out, or paused with a question', { enum: outcomes }),
      result: string('Markdown text with a link to the pull request, release or thread. With done, what people get now; otherwise what is done and what comes next. Required without a question'),
      question: { ...object({ text: string('Markdown text'), choices }, ['text', 'choices']), description: 'What a person has to decide or do before the work can go on' } }, ['session']),
    run: ({ session, question, outcome = question ? 'paused' : 'done', result }) => {
      if (result === undefined && !question) refuse('Say how the work ended: `result`, text with a link to the pull request, release or thread, or `question`, such as { "text": "Ship it?", "choices": [{ "label": "Yes", "status": "Paused" }] }.');
      if (result !== undefined && !linked.test(result)) refuse('Add a link to the pull request, release or thread to the result.');
      if (!outcomes.includes(outcome)) refuse(`Give an outcome of ${outcomes.join(', ')}.`);
      if (question && outcome === 'done') refuse('Work that waits on a question is paused.');
      const ended = written(endWork({ id: session, client, outcome, result: result?.trim(),
        question: question && { ...question, text: String(question.text ?? '').trim() } }));
      return { ...answer(ended.session), status: ended.status };
    },
  },
};

export function handle(message) {
  const { id, method, params } = message;
  const reply = result => ({ jsonrpc: '2.0', id, result });
  const error = (code, text) => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message: text } });
  if (method === 'initialize') {
    client = typeof params?.clientInfo?.name === 'string' ? params.clientInfo.name : null;
    const asked = params?.protocolVersion;
    return reply({
      protocolVersion: versions.includes(asked) ? asked : versions[0],
      capabilities: { tools: {} },
      serverInfo: { name: 'oner-local', version: '1' },
      instructions: 'Oner local projects on this computer. Before you start work a person asked for in a chat, call find_work once: when a record of that work is already here, take it with start_work and close it with end_work; when there is none, go on without one. Follow the rules its answer gives for the project in both cases. A record\'s images and videos open with read_file; look at them before working on the record. Team projects are in Oner Cloud\'s MCP server.',
    });
  }
  if (method === 'ping') return reply({});
  if (method === 'tools/list') {
    return reply({ tools: Object.entries(tools).map(([name, tool]) => ({ name, description: tool.summary, inputSchema: tool.input })) });
  }
  if (method === 'tools/call') {
    const tool = Object.hasOwn(tools, params?.name) ? tools[params.name] : null;
    if (!tool) return error(-32602, `Unknown tool ${params?.name}`);
    try {
      // An image goes as its own block, which a client shows to the model; base64 in text it would only read.
      const { image, ...data } = tool.run(params.arguments ?? {});
      return reply({ content: [{ type: 'text', text: JSON.stringify(withoutEmpty(data)) }, ...(image ? [{ type: 'image', ...image }] : [])] });
    } catch (err) {
      if (!(err instanceof Refusal)) throw err;
      return reply({ isError: true, content: [{ type: 'text', text: err.message }] });
    }
  }
  return error(-32601, `Unknown method ${method}`);
}

export function serveStdio(input = process.stdin, output = process.stdout) {
  const lines = createInterface({ input });
  lines.on('line', line => {
    if (!line.trim()) return;
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      return output.write(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }) + '\n');
    }
    // A message with no id is a notification and gets no answer.
    if (message?.id === undefined) return;
    let answer;
    try {
      answer = handle(message);
    } catch (err) {
      answer = { jsonrpc: '2.0', id: message.id, error: { code: -32603, message: `Could not open local projects: ${err.message}` } };
    }
    output.write(JSON.stringify(answer) + '\n');
  });
  return new Promise(resolve => lines.once('close', resolve));
}
