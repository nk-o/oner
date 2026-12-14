import { readFileSync, realpathSync, statSync } from 'node:fs';
import { basename, relative, resolve, sep } from 'node:path';

// The cases use a flat YAML frontmatter with scalars, flow lists and file targets.
function scalar(value) {
  if (value.startsWith("'")) return value.slice(1, -1).replaceAll("''", "'");
  if (value.startsWith('[')) return value.slice(1, -1).split(',').map((item) => scalar(item.trim()));
  if (value.startsWith('{')) return fields(value.slice(1, -1).split(',').map((item) => item.trim()));
  if (/^(?:"|true$|false$|\d+$)/.test(value)) return JSON.parse(value);
  return value;
}

function fields(lines) {
  return Object.fromEntries(lines.filter((line) => /^[\w_]+:/.test(line)).map((line) => {
    const colon = line.indexOf(':');
    return [line.slice(0, colon), scalar(line.slice(colon + 1).trim())];
  }));
}

export function readEvalMarkdown(text) {
  const match = text.match(/^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)([\s\S]*)$/);
  return match ? { ...fields(match[1].split(/\r?\n/)), body: match[2].trim() } : { body: text.trim() };
}

export function evalGlob(pattern) {
  const escaped = pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  return new RegExp('^' + escaped.replace(/\*\*\/|\*\*|\*|\?/g, (part) => ({
    '**/': '(?:.*/)?', '**': '.*', '*': '[^/]*', '?': '[^/]',
  })[part]) + '$');
}

function message(role, content) {
  return { type: role, message: { role, content: [content] }, parent_tool_use_id: null };
}

const READ_FLAGS = {
  cat: /^-[AbEnstTuv]+$/,
  head: /^-(?:[nc])?\d+$/,
  tail: /^-(?:[nc])?\d+$/,
  nl: /^-b[ant]$/,
  sed: /^(?:-n|--quiet|--silent)$/,
};
const READ_OPTIONS_WITH_VALUE = {
  head: /^(-n|--lines|-c|--bytes)$/,
  tail: /^(-n|--lines|-c|--bytes)$/,
  nl: /^-b$/,
};

function unquote(word) {
  return word.replace(/'([^']*)'|"((?:\\.|[^"\\])*)"|\\(.)/gs, (_, single, double, escaped) =>
    single ?? double?.replace(/\\(["\\$\x60])/g, '$1') ?? escaped);
}

function readOperands([program, ...args]) {
  const name = basename(program ?? '');
  if (name === 'true' && args.length === 0) return [];
  if (!Object.hasOwn(READ_FLAGS, name)) return null;
  while (args[0]?.startsWith('-') && args[0] !== '-') {
    const option = args.shift();
    if (option === '--') break;
    if (READ_FLAGS[name].test(option)) continue;
    if (!READ_OPTIONS_WITH_VALUE[name]?.test(option)) return null;
    const value = args.shift();
    if (!(name === 'nl' ? /^[ant]$/ : /^[+-]?\d+$/).test(value ?? '')) return null;
  }
  if (name === 'sed' && !/^(?:\d+|[$])?(?:,(?:\d+|[$]))?p$/.test(args.shift() ?? '')) return null;
  if (args.some((arg) => !arg || (arg.startsWith('-') && arg !== '-'))) return null;
  return args.filter((arg) => arg !== '-');
}

function shellReads(command) {
  const wrapped = command.match(/^(?:\/[^\s]+\/)?(?:zsh|bash|sh) -l?c ([\s\S]+)$/);
  const source = wrapped ? unquote(wrapped[1]) : command;
  const token = /[ \t]+|\r?\n|&&|\|\||[;|]|2>\/dev\/null(?=$|[\s;|&])|(?:'[^']*'|"(?:\\.|[^"\\$\x60])*"|\\[^\n]|[^\s"'\\;&|<>()[\]*?{}$\x60~#])+/gy;
  const reads = [];
  let readOnly = true;
  let args = [];
  const finish = () => {
    if (!args.length) return;
    const files = readOperands(args);
    args = [];
    if (files === null) readOnly = false;
    else reads.push(...files);
  };
  while (token.lastIndex < source.length) {
    const match = token.exec(source);
    if (!match) return { reads: [], readOnly: false };
    const [part] = match;
    if (/^(?:&&|\|\||[;|]|\r?\n)$/.test(part)) finish();
    else if (!/^[ \t]+$/.test(part) && part !== '2>/dev/null') args.push(unquote(part));
  }
  finish();
  return { reads, readOnly };
}

function callsFor(item, work) {
  if (item.type === 'command_execution') {
    const { reads, readOnly } = shellReads(item.command);
    const skills = reads.map((file) => file.match(/(?:^|\/)skills\/([\w-]+)\/SKILL\.md$/)?.[1]).filter(Boolean);
    return [
      ...(readOnly && reads.length
        ? reads.map((file) => ({ name: 'Read', input: { file_path: resolve(work, file) } }))
        : [{ name: 'Bash', input: { command: item.command } }]),
      ...[...new Set(skills)].map((skill) => ({ name: 'Skill', input: { skill } })),
    ];
  }
  if (item.type === 'file_change') {
    return item.changes.map(({ path, kind }) => ({
      name: kind === 'add' ? 'Write' : 'Edit', input: { file_path: path },
    }));
  }
  if (item.type === 'mcp_tool_call') {
    return [{ name: item.tool === 'skill' ? 'Skill' : item.tool, input: item.arguments }];
  }
  if (item.type === 'collab_tool_call' && item.tool === 'spawn_agent') {
    return [{ name: 'Agent', input: { run_in_background: true, prompt: item.prompt } }];
  }
  return [];
}

export function convertCodexTrace(events, work = '.') {
  const messages = [];
  const calls = [];
  const started = new Set();
  let lastMessage = '';
  for (const { type, item } of events) {
    if (!item || (type !== 'item.started' && type !== 'item.completed')) continue;
    if (item.type === 'agent_message' && type === 'item.completed') {
      lastMessage = item.text;
      messages.push(message('assistant', { type: 'text', text: item.text }));
    }
    if (!started.has(item.id)) {
      started.add(item.id);
      for (const [index, call] of callsFor(item, work).entries()) {
        const toolUse = { type: 'tool_use', id: index ? `${item.id}.${index}` : item.id, ...call };
        messages.push(message('assistant', toolUse));
        calls.push(toolUse);
      }
    }
    if (type !== 'item.completed') continue;
    const output = item.aggregated_output ?? item.result?.content ?? item.error?.message;
    if (output !== undefined) {
      messages.push(message('user', { type: 'tool_result', tool_use_id: item.id, content: output }));
    }
  }
  return { calls, lastMessage, trace: messages.map((entry) => JSON.stringify(entry)).join('\n') };
}

export function readEvalFile(work, path, state, accessDir) {
  const virtual = path.startsWith('.eval-state/');
  if (virtual && !state) return null;
  const access = accessDir && virtual && path === '.eval-state/access/permissions.json';
  const root = access ? accessDir : virtual ? state : work;
  const file = resolve(root, access ? 'permissions.json' : virtual ? path.slice('.eval-state/'.length) : path);
  try {
    const resolved = realpathSync(file);
    const rel = relative(realpathSync(root), resolved);
    if (!rel || rel === '..' || rel.startsWith('..' + sep) || rel.split(sep).includes('.git')) return null;
    return statSync(resolved).isFile() ? readFileSync(resolved, 'utf8') : null;
  } catch (error) {
    if (!['ENOENT', 'ENOTDIR', 'ELOOP'].includes(error.code)) throw error;
    return null;
  }
}

export function gradeCodex(graders, { calls, lastMessage, trace, created, work, state, access }) {
  return graders.map(({ name, type, body, weight = 1, ...options }) => {
    const result = (passed, explanation) => ({ name, passed, weight, explanation, scored: passed !== null });
    const target = (focus) => {
      if (focus?.source === 'file') return readEvalFile(work, focus.path, state, access);
      if (focus === 'trace') return trace;
      if (focus === 'files') return created.join('\n');
      return lastMessage;
    };
    if (/^(?:(?:quick|full)-)?claude-/.test(name)) return result(null, 'n/a: requires the Claude runner');
    if (type === 'regex') {
      const value = target(options.target);
      if (value === null) return result(false, 'target file is missing');
      const count = /^count:(\d+)$/.exec(options.match)?.[1];
      const flags = options.flags ?? '';
      const pattern = new RegExp(options.pattern, count === undefined || flags.includes('g') ? flags : flags + 'g');
      const passed = count === undefined
        ? pattern.test(value) !== (options.match === 'not_contains')
        : [...value.matchAll(pattern)].length === Number(count);
      return result(passed, passed ? 'matched expectation' : 'pattern did not match expectation');
    }
    if (type === 'file_exists') {
      const glob = evalGlob(options.path);
      const found = created.some((file) => glob.test(file));
      return result(found === (options.exists ?? true), found ? 'created file matches glob' : 'no created file matches glob');
    }
    // A Codex-only grader may name a host tool, such as T3 Code's delegate_task.
    const codexTool = /^(?:(?:quick|full)-)?codex-/.test(name);
    if (type === 'tool_used' && (codexTool || ['Bash', 'Read', 'Skill', 'Edit', 'Write', 'Agent'].includes(options.tool))) {
      const pattern = options.input_match === undefined ? null : new RegExp(options.input_match);
      const count = calls.filter(({ name, input }) => name === options.tool && (!pattern || pattern.test(JSON.stringify(input)))).length;
      return result(count >= (options.min ?? 1) && count <= (options.max ?? Infinity), `${count} matching calls`);
    }
    if (type === 'llm') {
      const files = new Set([...body.matchAll(/`([\w./-]+\.[\w-]+)(?::\d+)?`|\b((?:[\w.-]+\/)+[\w.-]+\.[\w-]+)/g)]
        .map((match) => match[1] ?? match[2]));
      if (options.focus?.source === 'file') files.add(options.focus.path);
      const evidence = Object.fromEntries([...files].map((path) => [path, readEvalFile(work, path, state, access)]));
      return { name, weight, judge: { grader: body, focus: options.focus ?? 'last_message', trace, files: evidence, lastMessage } };
    }
    return result(null, `n/a: no Codex equivalent for ${options.tool ?? type}`);
  });
}

export function graderScore(graders) {
  const scored = graders.filter(({ scored }) => scored);
  const total = scored.reduce((sum, { weight }) => sum + weight, 0);
  return total ? scored.reduce((sum, { passed, weight }) => sum + (passed ? weight : 0), 0) / total : null;
}
