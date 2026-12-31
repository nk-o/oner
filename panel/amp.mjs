// The person's own agents in Amp, through the Amp program on this computer and the sign-in it already has. The
// agents work in Amp's cloud and Oner Cloud keeps whose thread is on which record; the conversation is only read.
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { find, programEnv, searched } from './agent.mjs';

const modes = { amp: [], claude: ['--mode', 'claude-code'] };
const threadLink = /https:\/\/ampcode\.com\/threads\/(T-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})/;
const states = new Set(['working', 'idle', 'awaiting_approval', 'error']);
const patience = 45_000, longestText = 20_000;

// The words go in as input: as an argument, one that starts with a dash would be an option.
function amp(args, input = '') {
  return new Promise(resolve => {
    const program = find('amp');
    if (!program) return resolve({ code: 1, out: '', err: 'Amp is not installed on this computer.' });
    const child = spawn(program, args, { cwd: tmpdir(), env: programEnv() });
    let out = '', err = '', late = false;
    const timer = setTimeout(() => { late = true; child.kill(); }, patience);
    child.stdout.setEncoding('utf8').on('data', data => { out += data; });
    child.stderr.setEncoding('utf8').on('data', data => { err += data; });
    child.stdin.on('error', () => {});
    child.on('error', error => { clearTimeout(timer); resolve({ code: 1, out: '', err: error.message }); });
    child.on('close', code => { clearTimeout(timer); resolve({ code, out, err, late }); });
    child.stdin.end(input);
  });
}

let signedIn = false, looked = 0, looking = false;
async function look() {
  looking = true;
  await searched;
  const { code, out } = await amp(['account', 'list']);
  signedIn = code === 0 && /^\* /m.test(out);
  looked = Date.now();
  looking = false;
}
/** Whether Amp on this computer has an account. The page never waits for it: the next read knows. */
export function ampSignedIn() {
  if (!looking && Date.now() - looked > 60_000) void look();
  return signedIn;
}

const unclear = error => ({ status: 502, reason: 'unclear', error });
/** Only what Amp says before it does anything is a refusal. After any other end it may have done it: `what` says so. */
function failure({ err, late }, what) {
  if (/not logged in|amp login/i.test(err)) {
    looked = 0;
    return { status: 409, error: 'Sign in to Amp first: run amp login in a terminal.' };
  }
  const said = late ? '' : (err.trim().split('\n').at(-1)?.replace(/^Error: /, '').slice(0, 200) ?? '');
  return /no accessible amp project|not installed|archived/i.test(said) ? { status: 409, error: 'Amp refused: ' + said } : unclear(said ? `${what} It said: ${said}` : what);
}

/** What was said, and how many steps the agent took, as Oner Cloud tells it. */
function entryOf({ role, content, createdAt, protocolMessageID, messageId, meta }, owner) {
  const text = content.filter(block => block.type === 'text' && !block.hidden).map(block => block.text ?? '').join('\n\n').trim();
  const agent = role === 'assistant', steps = agent ? content.filter(block => block.type === 'tool_use').length : 0;
  if (!agent && role !== 'user' || !text && !steps) return [];
  const other = meta?.fromAutomation || meta?.fromExecutorThreadID || meta?.fromUserID && meta.fromUserID !== owner;
  return [{ id: protocolMessageID ?? String(messageId), by: agent ? 'agent' : other ? 'other' : 'me',
    text: text.length > longestText ? text.slice(0, longestText) + '…' : text, steps, at: createdAt ?? null }];
}

async function read(url) {
  const ran = await amp(['threads', 'export', threadLink.exec(url)[1]]);
  if (ran.code !== 0) return failure(ran, 'Amp did not answer.');
  try {
    const { messages, archived, meta, creatorUserID, agentMode } = JSON.parse(ran.out), { state } = meta?.lastKnownAgentState ?? {};
    return { url, executor: /claude-code/.test(agentMode) ? 'Claude Code' : 'Amp', state: archived ? 'archived' : states.has(state) ? state : 'starting', entries: messages.flatMap(message => entryOf(message, creatorUserID)), cursor: null, more: false };
  } catch {
    return { status: 502, error: 'Update Amp: Oner cannot read what this version says.' };
  }
}

// Amp takes the same words again as a second message, so those on their way or taken are not sent again.
const sent = new Map();
function say(url, operation, text) {
  if (!sent.has(operation)) sent.set(operation, tell(url, text).then(said => { if (said.error) sent.delete(operation); return said; }));
  return sent.get(operation);
}
async function tell(url, text) {
  const ran = await amp(['threads', 'continue', threadLink.exec(url)[1], '-ox'], text);
  if (ran.code !== 0) return failure(ran, 'Amp did not say whether it took the message. Look at the conversation before you send it again.');
  return {};
}

// Between the start of an agent and its name in Oner Cloud the app must not quit: nobody would know of the thread.
const starts = new Set();
/** Settles with what to tell the person of those that may have left an agent Oner does not know. */
export const startsUnderWay = () => starts.size ? Promise.all(starts).then(all => [...new Set(all.flatMap(({ reason, error }) => reason === 'unclear' ? [error] : []))].join('\n\n')) : undefined;

// A snapshot asked for before a start may arrive after it, so for a minute the thread is known from here, by account and record.
const begun = new Map();

const over = ({ state }) => state === 'error' || state === 'archived';
/** Does what the page asks. `cloud` asks Oner Cloud about the same record; `threads` and `working` are those of this person. */
export async function ampRun({ team, action, record, url, operation, agent = 'amp', project, prompt, text, answer }, cloud, { threads, working }) {
  const key = team + ' ' + record;
  // Nobody works there any more, so its record does not wait an hour for it.
  const watch = async (uuid, thread) => {
    let talk = await read(thread);
    if (over(talk)) {
      // While there is work to end, Oner Cloud tells its time. An agent that went on after it keeps its record, so look once more from there.
      const { asOf } = await cloud('over', { record: uuid, url: thread });
      if (asOf) talk = await read(thread);
      if (asOf && over(talk)) await cloud('over', { record: uuid, url: thread, asOf });
    }
    return talk;
  };
  const start = async () => {
    const held = await cloud('claim', { record, operation, agent, project });
    if (held.error || held.url) return held;
    const ran = await amp(['-ox', ...modes[agent], ...(project ? ['--project', project] : []), ...(held.hidden ? ['--visibility', 'private'] : [])], prompt);
    const started = threadLink.exec(ran.out)?.[0];
    if (!started) {
      await cloud('release', { record, operation });
      return failure(ran, 'Amp did not say whether the agent started. Look at your threads in Amp before you start it again.');
    }
    const name = () => cloud('attach', { record, operation, url: started });
    let named = await name();
    if (named.error && named.reason !== 'unclear') named = await name();
    if (named.error) return named.reason === 'unclear' ? named : unclear('The agent started, but Oner could not note its thread. Go on with it in Amp.');
    begun.set(key, started);
    setTimeout(() => { if (begun.get(key) === started) begun.delete(key); }, 60_000).unref();
    return { url: started };
  };
  if (action === 'start') {
    const started = start();
    starts.add(started);
    return started.finally(() => starts.delete(started));
  }
  if (action === 'answer') {
    const { tell, ...rest } = await cloud('answer', { record, answer });
    if (!tell) return rest;
    const said = await say(tell.url, answer, tell.text);
    return said.error ? said : { told: true };
  }
  if (action === 'check') {
    // Any 10 of more, so that those long at work never hide a failed one for good.
    for (const uuid of working.filter(uuid => threads[uuid]).sort(() => Math.random() - .5).slice(0, 10)) await watch(uuid, threads[uuid]);
    return {};
  }
  const own = begun.get(key) ?? threads[record];
  if (!own) return { status: 404, error: 'No agent of yours works on this in Amp.' };
  if (action === 'talk') return watch(record, own);
  if (action === 'say' && url === own) return say(own, operation, text);
  return { status: 409, error: action === 'say' ? 'Another agent has this task by now. Reload the page.' : 'Stop this agent in Amp.' };
}
