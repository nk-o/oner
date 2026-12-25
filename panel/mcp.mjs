// The local MCP server: agents on this computer read and write local projects in ~/.oner with the
// tool names and fields of Oner Cloud's MCP server, so a skill works the same in both modes.
// It speaks JSON-RPC over stdio, one message per line, and never touches the network.
import { randomUUID } from 'node:crypto';
import { isAbsolute } from 'node:path';
import { createInterface } from 'node:readline';
import { buckets, closed, isDocument, kinds, priorities, searchWords, statuses, titleFirst } from '../ui/project-model.mjs';
import { fileIn, openMedia, readUpload } from './project-media.mjs';
import { attachMedia, endWork, mediaFile, projects as local, startWork } from './projects.mjs';
import { answer, changeWork, isLive, renewWork, workTtlMs } from './work-sessions.mjs';

const versions = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const string = (description, extra = {}) => ({ type: 'string', description, ...extra });
const fields = {
  title: string('Title'), description: string('Markdown text'), kind: string('Kind', { enum: kinds }),
  bucket: string('Bucket', { enum: Object.keys(buckets) }), status: string('Status', { enum: statuses }),
  assignee: { type: ['string', 'null'], description: 'A name from people, or null' }, project: string('Project id, to move the record'),
  executor: { type: ['string', 'null'], description: 'Who does the work, as "Agent · Model", such as "Amp · Claude Opus 5.5"' }, plan: { type: ['string', 'null'] },
  priority: { type: ['string', 'null'], enum: [...priorities, null], description: "A level's name, or null for no priority" },
  parentId: { type: ['string', 'null'], description: 'The id of the main task in the same project, such as ON-12, or null for none' },
};
const operation = string('Optional. Send the same UUID again to retry a write that applies once');
const object = (properties, required = []) => ({ type: 'object', properties, required, additionalProperties: false });

const choices = { type: 'array', minItems: 1, maxItems: 6, items: object({ label: string('The answer'),
  status: string('The status the record takes when a person picks this answer', { enum: statuses }) }, ['label']) };
const outcomes = ['done', 'paused', 'stopped'];
// A web address, or a Markdown link for work that lives only on this computer.
const linked = /\w:\/\/\S|\]\([^)\s][^)]*\)/;

class Refusal extends Error {}
const refuse = message => { throw new Refusal(message); };
const summary = ({ id, uuid, title, status, kind, bucket, assignee, project }) => ({ id, uuid, title, status, kind, bucket, assignee, project });
const current = item => !item.agentActivity && item.bucket !== 'archive' && (!closed(item) || isDocument(item.kind));

function project(state, id) {
  return state.projects.find(p => p.id === id) ?? refuse(`No local project ${id}. Use list_projects.`);
}

function detail(state, id) {
  const { name, description, group: inside } = project(state, id);
  const group = state.groups.find(g => g.id === inside);
  return { id, name, purpose: description ?? null, group: group ? { id: group.id, name: group.name, purpose: group.description, rules: group.rules } : null, people: state.people, me: state.me,
    open: state.items.filter(item => item.project === id && current(item)).length };
}

function record(state, id) {
  const found = state.items.filter(item => item.uuid === id || item.id === id);
  if (found.length !== 1) refuse(found.length ? `${id} names several records. Use the uuid.` : `No local record ${id}.`);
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
        return { id, name, purpose: description ?? null, group: label ? { id: group, name: label } : null };
      }) };
    },
  },
  read_project: {
    summary: "Read a project with its people, open record count and group, whose purpose and rules hold for the project too",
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
    summary: 'Rename a project on this computer or change its purpose',
    input: object({ id: string('Project id'), operation, name: string('Name'), purpose: string('Purpose') }, ['id']),
    run: ({ id, operation: op = randomUUID(), name, purpose }) => {
      const state = local();
      const before = project(state, id);
      if (id === 'personal') refuse('Personal is built in and keeps its name.');
      return written(local({ action: 'project', operation: op, id, name: name ?? before.name, description: purpose ?? before.description ?? '',
        before: { name: before.name, description: before.description ?? '' } }));
    },
  },
  search_records: {
    summary: "List a project's records, or find records by words in their id, title or text",
    input: object({ project: string('Project id'), query: string('Words to find'), bucket: string('Bucket', { enum: Object.keys(buckets) }),
      all: string('Include completed, archived and agent records', { enum: ['true', 'false'] }) }),
    run: ({ project: id, query = '', bucket, all }) => {
      const state = local();
      if (id) project(state, id);
      const words = searchWords(query);
      const records = state.items.filter(item => (!id || item.project === id) && (!bucket || item.bucket === bucket) &&
        (all === 'true' || current(item)) &&
        words.every(word => [item.id, item.title, item.description].join(' ').toLowerCase().includes(word)));
      return { records: titleFirst(records, words).map(summary) };
    },
  },
  read_record: {
    summary: 'Read a record by its id (such as ON-4) or uuid, with comments and files. Open its images and other files with read_file',
    input: object({ id: string('Record id or uuid') }, ['id']),
    run: ({ id }) => record(local(), id),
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
      description: fields.description, kind: fields.kind, assignee: fields.assignee, executor: fields.executor, parentId: fields.parentId }, ['project', 'title']),
    run: ({ operation: uuid = randomUUID(), project: id, title, description = '', kind = 'task', assignee = null, executor = null, parentId = null }) => {
      if (executor !== null && !executor?.trim()) refuse('Give an executor, or leave it out.');
      written(local({ action: 'create', uuid, project: id, title, description, kind, parentId, assignee, executor }));
      return record(local(), uuid);
    },
  },
  edit_record: {
    summary: "Change fields of a record. `before` holds each changed field's current value; when one no longer matches, nothing changes and the current values come back",
    input: object({ id: string('Record id or uuid'), operation, before: object(fields), changes: object(fields) }, ['id', 'before', 'changes']),
    run: ({ id, operation: op = randomUUID(), before, changes }) => {
      const { uuid } = record(local(), id);
      written(local({ action: 'edit', operation: op, uuid, before, changes }));
      renewWork(uuid, client);
      return record(local(), uuid);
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
      return record(local(), uuid);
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
      return { ...answer(started), brief: { record: found, project: detail(state, found.project) } };
    },
  },
  report_work: {
    summary: 'Keep your work session live; call it at least every few minutes while you work. `answers` holds every answer people gave to questions on the record, oldest first',
    input: object({ session: string('The id start_work returned') }, ['session']),
    run: ({ session }) => {
      const work = changeWork(sessions => {
        const found = sessions.find(s => s.id === session) ?? refuse('No such work session.');
        // A silent session stays ended: Working must not come back for a session that died.
        if (!isLive(found)) refuse('This work session ended. Call start_work again.');
        found.seenAt = new Date().toISOString();
        return found;
      });
      const comments = local().items.find(item => item.uuid === work.record)?.comments ?? [];
      return { ...answer(work), answers: comments.filter(c => c.answerTo).map(c => ({
        question: comments.find(asked => asked.id === c.answerTo)?.body ?? '', text: c.body, author: c.author, at: c.createdAt })) };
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
      instructions: 'Oner local projects on this computer. A record\'s images and videos open with read_file; look at them before working on the record. Team projects are in Oner Cloud\'s MCP server.',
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
      return reply({ content: [{ type: 'text', text: JSON.stringify(data, null, 2) }, ...(image ? [{ type: 'image', ...image }] : [])] });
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
