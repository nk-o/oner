// The person's own agent at work on a record: it works in Amp, started and read by Oner Cloud with a token of theirs or by Amp on this computer. Nothing of it is kept here.
import { useEffect, useLayoutEffect, useState, useSyncExternalStore } from 'react';
import { flushSync } from 'react-dom';
import { Square } from 'lucide-react';
import { single, Tip } from './controls';
import { useDesk } from './desk';
import { CommentText } from './detail';
import { useFollow } from './discussion';
import { Glyph } from './glyphs';
import { Spin } from './list';
import { messageTime } from './message-time.mjs';
import { isOpen, recordPath, useProjects, type Data, type RecordItem } from './model';
import { scroller } from './overview';
import { Agent } from './rows';
import { agentOf } from './start';
import { post, wake } from './store';

type Entry = {id: string; by: 'me' | 'agent' | 'other'; text: string; steps: number; at: string | null};
/** Why Amp did not do it. By `reason` only a new token helps, or the person looks at their threads first. */
export type Problem = {text: string; reason?: string};
type Talk = {url: string; executor?: string; state: 'starting' | 'working' | 'idle' | 'awaiting_approval' | 'error' | 'archived'; entries: Entry[]; cursor: string | null; more: boolean; problem?: Problem};
export type Runner = 'amp' | 'claude';
export const runners: Record<Runner, string> = {amp: 'Amp', claude: 'Claude Code'};
/** A start on its way, or one that failed. `before` is the thread the record had: once the snapshot names another one, this is over. */
type Launch = {agent: Runner; prompt: string; project?: string; before?: string; url?: string; problem?: Problem};
type Sent = {operation: string; text: string; id?: string};

// By account and record.
const launches = new Map<string, Launch>();
// By thread, which only its owner's snapshot names, so another account never sees them.
const talks = new Map<string, Talk>(), sent = new Map<string, Sent[]>();
let talking = false, readNow = () => {};
const heard = new Set<() => void>();
const tell = () => heard.forEach(hear => hear());
const useHeard = <T,>(read: () => T) => useSyncExternalStore(hear => { heard.add(hear); return () => { heard.delete(hear); }; }, read);
function put<T>(map: Map<string, T>, key: string, value?: T) {
  if (value === undefined) map.delete(key);
  else map.set(key, value);
  tell();
}
export const problemOf = (error: unknown): Problem => { const {message, reason} = error as Error & {reason?: string}; return {text: message, reason}; };

function useCall() {
  const {workspace} = useProjects();
  return (item: RecordItem, action: string, body: object) => post('/api/runs', {action, team: workspace(item.scope)?.version, record: item.uuid, ...body});
}

type Account = Pick<Data, 'amp' | 'workspace'>;
const launchKey = (item: RecordItem, {workspace}: Account) => workspace(item.scope)?.version + ' ' + item.uuid;
function launchOf(item: RecordItem, account: Account) {
  const launch = launches.get(launchKey(item, account)), {amp} = account;
  return launch && amp && launch.before === amp[item.uuid] ? launch : undefined;
}
/** The person's thread on a record, and a start that has not become one yet. A failed one takes no thread away. */
export function useRun(item: RecordItem) {
  const data = useProjects(), own = data.amp?.[item.uuid], launch = useHeard(() => launchOf(item, data));
  return {thread: launch && !launch.problem ? launch.url : own, launch};
}
export const isStarting = (item: RecordItem, account: Account) => { const launch = launchOf(item, account); return !!launch && !launch.problem; };

export function ConnectAmp() {
  const {cloudUrl} = useProjects();
  return <a href={(cloudUrl ?? '') + '/account#amp'} target="_blank" rel="noreferrer">Connect Amp</a>;
}

/** Starts an agent on a record, and `opens` its conversation at once where the record is on screen. Answers why it did not start. */
export function useLaunch() {
  const account = useProjects(), call = useCall();
  return async (item: RecordItem, {agent, prompt, project}: Pick<Launch, 'agent' | 'prompt' | 'project'>, opens = true) => {
    if (isStarting(item, account)) return;
    const launch: Launch = {agent, prompt, project, before: account.amp?.[item.uuid]}, key = launchKey(item, account);
    put(launches, key, launch);
    if (opens && isOpen(item)) {
      history.replaceState(history.state, '', location.pathname + location.search + '#agent');
      dispatchEvent(new Event('hashchange'));
    }
    try {
      const {url} = await call(item, 'start', {operation: crypto.randomUUID(), agent, prompt, project});
      put(launches, key, {...launch, url});
      void wake();
    } catch (error) {
      const problem = problemOf(error);
      put(launches, key, {...launch, problem});
      return problem;
    }
  };
}

/** What to tell of a start where its conversation is not on screen. */
export const outcome = (item: RecordItem, agent: Runner, problem?: Problem) => problem ? {text: problem.text, alert: true, connect: problem.reason === 'not_connected', href: talkPath(item)} : {text: runners[agent] + ' started', href: talkPath(item)};
export function useStartOne() {
  const launch = useLaunch(), {show} = useDesk();
  return async (item: RecordItem, how: Pick<Launch, 'agent' | 'prompt' | 'project'>) => {
    const problem = await launch(item, how);
    if (!talksTo(item)) show(outcome(item, how.agent, problem));
  };
}

/** Only a read of its thread tells that an agent failed. While one of this person works, Oner Cloud looks once a minute, whatever is on screen. */
export function useWatch() {
  const {amp, items, workspace} = useProjects(), at = items.find(item => item.working && amp?.[item.uuid] && item.working.holder === workspace(item.scope)?.writer);
  const team = at && workspace(at.scope)?.version;
  useEffect(() => {
    if (!team) return;
    const timer = setInterval(() => { if (!document.hidden) void post('/api/runs', {action: 'check', team}).then(() => wake(), () => {}); }, 60_000);
    return () => clearInterval(timer);
  }, [team]);
}

// The input at the bottom of the page writes to the agent while its conversation is on screen.
export const useTalking = () => useHeard(() => talking);
export const talksTo = (item: RecordItem) => talking && isOpen(item);

const busy = ({state}: Talk) => state === 'starting' || state === 'working';
/** Reads on while the conversation is on screen, from the last page it has. */
function useTalk(item: RecordItem, thread?: string) {
  const call = useCall();
  useEffect(() => {
    if (!thread) return;
    let timer = 0, reading = false, gone = false;
    async function read() {
      clearTimeout(timer);
      if (reading || gone || document.hidden) return;
      reading = true;
      const had = talks.get(thread!), cursor = had?.cursor ?? undefined;
      let rest = 10_000;
      try {
        const got: Talk = await call(item, 'talk', {cursor}), ids = new Set(got.entries.map(entry => entry.id));
        // Another thread took the record, or the agent took it up or left it: the record says so next.
        if (got.url !== thread || (had ? had.state !== got.state : !busy(got))) void wake();
        const entries = cursor && got.url === thread ? [...had!.entries.filter(entry => !ids.has(entry.id)), ...got.entries] : got.entries;
        const words = sent.get(got.url)?.filter(({id, text}) => !entries.some(e => e.id === id || e.by === 'me' && e.text === text && !had?.entries.some(old => old.id === e.id)));
        put(sent, got.url, words?.length ? words : undefined);
        put(talks, got.url, {...got, entries});
        rest = got.more ? 0 : busy(got) ? 3000 : rest;
      } catch (error) {
        put(talks, thread!, {url: thread!, state: 'idle', entries: [], cursor: null, more: false, ...had, problem: problemOf(error)});
      }
      reading = false;
      if (!gone) timer = window.setTimeout(read, rest);
    }
    readNow = () => void read();
    void read();
    document.addEventListener('visibilitychange', readNow);
    return () => {
      gone = true;
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', readNow);
      readNow = () => {};
    };
  }, [thread, item.uuid]);
  return useHeard(() => talks.get(thread ?? ''));
}

/** Amp shows these as buttons under what the agent said. */
const replies = /\s*<suggested-replies>(?:(?!<suggested-replies>)[^])*<\/suggested-replies>\s*$/;
type Line = {key: string; by: Entry['by'] | 'steps'; text: string; at?: string | null; steps: number; leads?: boolean};
/** What an agent did between two things it said is one line. The first words after somebody else's carry its name. */
function linesOf(entries: Entry[]) {
  const lines: Line[] = [];
  let theirs = true;
  for (const {id, by, text: all, steps, at} of entries) {
    const text = by === 'agent' ? all.replace(replies, '') : all;
    if (text) {
      lines.push({key: id, by, text, at, steps: 0, leads: by === 'agent' && theirs});
      theirs = by !== 'agent';
    }
    const last = lines.at(-1);
    if (steps && last?.by === 'steps') last.steps += steps;
    else if (steps) lines.push({key: id + ' steps', by: 'steps', text: '', steps});
  }
  return lines;
}

/** The agent of the thread. Another one may have taken the record since. */
const nameOf = (item: RecordItem, launch?: Launch, talk?: Talk) => launch && !launch.problem ? runners[launch.agent] : talk?.executor ??
  (Object.values(runners).includes(agentOf(item.executor ?? '')) ? item.executor! : runners.amp);

const shownAtOnce = 100;
export function AgentTalk({item}: {item: RecordItem}) {
  const {thread, launch} = useRun(item), talk = useTalk(item, thread), start = useStartOne(), {toast, show} = useDesk(), words = useHeard(() => sent.get(thread ?? ''));
  const [whole, open] = useState(false);
  useFollow('', () => {});
  useLayoutEffect(() => {
    talking = true;
    tell();
    return () => { talking = false; tell(); };
  }, []);
  // A message that told of this start has said it, and the next start is another one.
  useEffect(() => { if (launch && toast?.href === talkPath(item)) show(null); }, [launch]);
  const executor = nameOf(item, launch, talk), begins = launch && !(launch.problem && thread) && !talk?.entries.length, lines = linesOf(talk?.entries ?? []), cut = whole ? 0 : Math.max(0, lines.length - shownAtOnce);
  const inAmp = thread && <a href={thread} target="_blank" rel="noreferrer">Open in Amp</a>;
  const state = begins ? launch.problem ? undefined : 'Starting' : talk && !talk.problem && busy(talk) ? 'Working' : undefined;
  const says = talk?.state === 'awaiting_approval' ? 'The agent waits for your approval in Amp.' : talk?.state === 'archived' ? 'This thread is archived in Amp.' :
    talk?.state === 'error' ? 'The agent stopped on an error. Write to it to go on.' : undefined;
  return <article id="task-agent" role="tabpanel" aria-labelledby="agent-tab" tabIndex={0} className="o-thread o-run">
    <header><h1 title={item.title}>{item.title}</h1>
      {thread && <Tip label="Open in Amp"><a className="o-round" href={thread} target="_blank" rel="noreferrer" aria-label="Open in Amp"><Glyph name="tab" size={17}/></a></Tip>}</header>
    {!launch && !talk && <div className="skeleton" aria-busy="true"><span role="status" className="sr-only">Loading the conversation…</span>{[92, 84, 61].map(width => <i key={width} style={{width: width + '%'}}/>)}</div>}
    <div className="o-run-lines">
      {!!cut && <button type="button" className="o-more" onClick={event => {
        single(event);
        // What was being read stays where it is, and the keyboard in the conversation.
        const page = scroller(), first = event.currentTarget.nextElementSibling!, top = first.getBoundingClientRect().top;
        first.closest<HTMLElement>('.o-run')!.focus({preventScroll: true});
        flushSync(() => open(true));
        if (page) page.scrollTop += first.getBoundingClientRect().top - top;
      }}>Show earlier messages</button>}
      {begins && <div className="comment o-run-me"><CommentText text={launch.prompt} item={item}/></div>}
      {lines.slice(cut).map(({key, by, text, at, steps, leads}) => by === 'steps' ? <small key={key}>{steps} {steps === 1 ? 'step' : 'steps'}</small> :
        by === 'agent' ? <section key={key} className="comment">{leads && <header><Agent name={executor} size={15}/><b>{agentOf(executor)}</b>{at && <small>{messageTime(at)}</small>}</header>}<CommentText text={text} item={item}/></section> :
        <div key={key} className={'comment ' + (by === 'me' ? 'o-run-me' : 'o-run-other')}><span className="sr-only">{by === 'me' ? 'You' : 'Others'}</span><CommentText text={text} item={item}/></div>)}
      {words?.map(({operation, text}) => <div key={operation} className="comment o-run-me" data-busy=""><CommentText text={text} item={item}/></div>)}
      {state && <p className="o-live" role="status"><Spin/>{state}</p>}
      {launch?.problem && <div className="o-run-says" role="alert"><p>{launch.problem.text}</p>{launch.problem.reason === 'not_connected' && <ConnectAmp/>}
        {launch.problem.reason === 'unclear' && <a href="https://ampcode.com/threads" target="_blank" rel="noreferrer">Your threads in Amp</a>}
        <button type="button" className="o-chip" onClick={event => { single(event); void start(item, launch); }}>Try again</button></div>}
      {talk?.problem ? <div className="o-run-says" role="alert"><p>{talk.problem.text}</p>{talk.problem.reason === 'not_connected' ? <ConnectAmp/> : inAmp}</div> : says && <div className="o-run-says" role="status"><p>{says}</p>{inAmp}</div>}
    </div>
  </article>;
}

const longestText = 20_000;
/** What the input needs to write to the agent of a record instead of commenting on it. */
export function useAgentBox(item?: RecordItem) {
  const call = useCall(), data = useProjects(), {failed} = useDesk(), {thread, launch} = useRun(item ?? {uuid: ''} as RecordItem), talk = useHeard(() => talks.get(thread ?? '')), on = useTalking();
  const [stopping, stop] = useState(false);
  if (!on || !item || !thread && !launch) return;
  const executor = nameOf(item, launch, talk), name = agentOf(executor);
  return {name, account: data.workspace(item.scope)?.version, ready: !!thread, start: <span className="o-type" aria-hidden="true"><Agent name={executor} size={20}/></span>,
    async send(operation: string, text: string) {
      if (text.length > longestText) throw new Error(`Amp takes up to ${longestText.toLocaleString('en')} characters at once. This message has ${text.length.toLocaleString('en')}.`);
      const set = (change: (all: Sent[]) => Sent[]) => put(sent, thread!, change(sent.get(thread!) ?? []));
      // The person goes on here, so a start that failed is over.
      if (launch?.problem) put(launches, launchKey(item, data));
      set(all => [...all, {operation, text}]);
      requestAnimationFrame(() => { const page = scroller(); if (page) page.scrollTop = page.scrollHeight; });
      try {
        const {id} = await call(item, 'say', {url: thread, operation, text});
        set(all => all.map(one => one.operation === operation ? {...one, id} : one));
        readNow();
      } catch (error) { set(all => all.filter(one => one.operation !== operation)); throw error; }
    },
    stop: !data.ampHere && talk && (busy(talk) || talk.state === 'awaiting_approval') && <Tip label={'Stop ' + name}><button type="button" className="o-send o-stop" aria-label={'Stop ' + name} disabled={stopping} onClick={async event => {
      single(event);
      stop(true);
      try { await call(item, 'stop', {url: thread}); readNow(); await wake(); }
      catch (error) { failed(error); }
      stop(false);
    }}><Square size={12} fill="currentColor"/></button></Tip>};
}
export const talkPath = (item: RecordItem) => recordPath(item) + '#agent';
