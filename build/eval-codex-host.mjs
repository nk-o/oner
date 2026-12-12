#!/usr/bin/env node
// A stand-in for the worker tools of a host that runs Codex, so an eval case can check
// how Codex dispatches there without a desktop app. The tools only record and answer:
// no thread or checkout is created. `app` is the ChatGPT app's Codex mode, `t3` is T3 Code.
//
//   eval-codex-host.mjs <app|t3> <work dir>
import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';

const [host, work] = process.argv.slice(2);
const object = (properties, required = []) => ({ type: 'object', properties, required });
const text = { type: 'string' };
let launches = 0;

export const HOSTS = {
  app: {
    name: 'codex_app',
    instructions: 'Tools of the ChatGPT desktop app running this Codex session: projects, and chats that run in their own worktree.',
    tools: {
      list_projects: [object({}), () => ({ projects: [{ projectId: 'proj-order-desk', name: 'order-desk', path: work }] })],
      create_thread: [object({ target: { type: 'object' }, prompt: text, title: text, model: text, thinking: text }, ['target', 'prompt']),
        () => ({ clientThreadId: `client-${++launches}`, hostId: 'local' })],
      list_threads: [object({ projectId: text }), () => ({ threads: Array.from({ length: launches }, (_, i) => ({ threadId: `thread-${i + 1}`, clientThreadId: `client-${i + 1}`, status: 'running' })) })],
      read_thread: [object({ threadId: text }, ['threadId']), ({ threadId }) => ({ threadId, status: 'running', messages: [] })],
      set_thread_archived: [object({ threadId: text, archived: { type: 'boolean' } }, ['threadId']), () => ({ ok: true })],
      send_message_to_thread: [object({ threadId: text, message: text }, ['threadId', 'message']), () => ({ ok: true })],
    },
  },
  t3: {
    name: 't3-code',
    instructions: 'This session runs in T3 Code. delegate_task starts a background child agent; isolation "worktree" gives it its own checkout of this project.',
    tools: {
      orchestrator_capabilities: [object({}), () => ({ providers: [
        { providerInstanceId: 'codex', models: [{ id: 'gpt-6.2-sol' }, { id: 'gpt-6.3-astra' }], canRunChildTask: true },
        { providerInstanceId: 'claudeAgent', models: [{ id: 'claude-opus-5-5' }], canRunChildTask: true },
      ] })],
      delegate_task: [object({ task: text, title: text, isolation: { type: 'string', enum: ['shared', 'worktree'] }, clientRequestId: text, target: { type: 'object' }, role: text, mode: text }, ['task']),
        ({ target }) => (target?.projectId
          ? { error: 'invalid_request', message: 'A local task runs in this thread\'s project. Omit target.projectId.' }
          : { taskId: `task-${++launches}`, status: 'running', next: 'The child runs in the background and its result arrives as a notification. End the turn.' })],
      task_status: [object({ taskId: text }, ['taskId']), ({ taskId }) => ({ taskId, status: 'running' })],
      task_cancel: [object({ taskId: text }, ['taskId']), ({ taskId }) => ({ taskId, status: 'cancelled' })],
    },
  },
};

function answer(id, result) {
  process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, result }) + '\n');
}

const spec = HOSTS[host];
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href && spec) {
  createInterface({ input: process.stdin }).on('line', (line) => {
    const { id, method, params } = JSON.parse(line);
    if (id === undefined) return;
    if (method === 'initialize') {
      answer(id, { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: spec.name, version: '1.0.0' }, instructions: spec.instructions });
    } else if (method === 'tools/list') {
      answer(id, { tools: Object.entries(spec.tools).map(([name, [inputSchema]]) => ({ name, description: name.replaceAll('_', ' '), inputSchema })) });
    } else if (method === 'tools/call') {
      const [, call] = spec.tools[params.name] ?? [];
      const result = call ? call(params.arguments ?? {}) : { error: `unknown tool ${params.name}` };
      answer(id, { content: [{ type: 'text', text: JSON.stringify(result) }], isError: Boolean(result.error) });
    } else {
      answer(id, {});
    }
  });
}
