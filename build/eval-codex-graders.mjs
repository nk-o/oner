import { readFileSync, realpathSync, statSync } from 'node:fs';
import { relative, resolve, sep } from 'node:path';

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

function callsFor(item) {
  if (item.type === 'command_execution') {
    const skills = [...item.command.matchAll(/(?:^|[\s"'=/])skills\/([\w-]+)\/SKILL\.md\b/g)];
    const reads = /(?:^|[\s;|&"'\/])(?:cat|sed|head|tail|less|bat|rg|awk|nl)\s/.test(item.command);
    return [
      { name: 'Bash', input: { command: item.command } },
      ...[...new Set(reads ? skills.map((match) => match[1]) : [])]
        .map((skill) => ({ name: 'Skill', input: { skill } })),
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

export function convertCodexTrace(events) {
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
      for (const [index, call] of callsFor(item).entries()) {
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

export function readEvalFile(work, path) {
  const file = resolve(work, path);
  try {
    const resolved = realpathSync(file);
    const rel = relative(realpathSync(work), resolved);
    if (!rel || rel === '..' || rel.startsWith('..' + sep) || rel.split(sep).includes('.git')) return null;
    return statSync(resolved).isFile() ? readFileSync(resolved, 'utf8') : null;
  } catch (error) {
    if (!['ENOENT', 'ENOTDIR', 'ELOOP'].includes(error.code)) throw error;
    return null;
  }
}

export function gradeCodex(graders, { calls, lastMessage, trace, created, work }) {
  return graders.map(({ name, type, body, weight = 1, ...options }) => {
    const result = (passed, explanation) => ({ name, passed, weight, explanation, scored: passed !== null });
    const target = (focus) => {
      if (focus?.source === 'file') return readEvalFile(work, focus.path);
      if (focus === 'trace') return trace;
      if (focus === 'files') return created.join('\n');
      return lastMessage;
    };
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
    if (type === 'tool_used' && ['Bash', 'Skill', 'Edit', 'Write', 'Agent'].includes(options.tool)) {
      const pattern = options.input_match === undefined ? null : new RegExp(options.input_match);
      const count = calls.filter(({ name, input }) => name === options.tool && (!pattern || pattern.test(JSON.stringify(input)))).length;
      return result(count >= (options.min ?? 1) && count <= (options.max ?? Infinity), `${count} matching calls`);
    }
    if (type === 'llm') {
      const files = new Set([...body.matchAll(/`([\w./-]+\.[\w-]+)(?::\d+)?`|\b((?:[\w.-]+\/)+[\w.-]+\.[\w-]+)/g)]
        .map((match) => match[1] ?? match[2]));
      if (options.focus?.source === 'file') files.add(options.focus.path);
      const evidence = Object.fromEntries([...files].map((path) => [path, readEvalFile(work, path)]));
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
