// Hands a task to the person's own agent: Oner opens it with the prompt filled in, and nothing runs until the person sends it there.
import { Fragment, useContext, useRef, useSyncExternalStore, type MouseEvent } from 'react';
import { ChevronDown } from 'lucide-react';
import { closed, isDocument } from '../project-model.mjs';
import { Act, Line, LinkItem, More, Options } from './choose';
import { single, Tip } from './controls';
import { age, useDesk } from './desk';
import { CopyPrompt, useLinks } from './detail';
import { InSidebar, leftOf } from './flyout';
import { Glyph } from './glyphs';
import { Spin } from './list';
import { archived, isOpen, kept, useProjects, type Data, type LastWork, type RecordItem } from './model';
import { useMedia } from './people';
import { Agent } from './rows';
import { isStarting, runners, talkPath, talksTo, useLaunch, useRun, type Problem, type Runner } from './run';
import { snapshot } from './store';

type Key = 'amp' | 'claude' | 'codex' | 'cursor';
type Starter = {key: Key; name: string; logo: string; run?: undefined; link: (prompt: string, repo?: string, amp?: string) => string} | {key: Runner | 'claude-amp'; name: string; logo: string; run: Runner};
/** `link` takes the prompt, `owner/name` on GitHub and the project the team named for it in Amp. Amp leaves out one this person cannot use and Cursor takes words alone, so both read the repository in the prompt. A `near` agent works on the computer it is opened on. */
const starters: Record<Key, {name: string; logo: string; near?: boolean; link: (prompt: string, repo?: string, amp?: string) => string}> = {
  amp: {name: 'Amp', logo: 'Amp', link: (prompt, repo, project) => 'https://ampcode.com/new' + query({project, prompt: told(prompt, repo)})},
  claude: {name: 'Claude Code', logo: 'Claude Code · Claude', near: true, link: (q, repo) => 'claude-cli://open' + query({repo, q})},
  codex: {name: 'Codex', logo: 'Codex · GPT', near: true, link: (prompt, repo) => 'codex://new' + query({originUrl: repo && `https://github.com/${repo}.git`, prompt})},
  cursor: {name: 'Cursor', logo: 'Cursor', near: true, link: (prompt, repo) => 'https://cursor.com/link/prompt' + query({text: told(prompt, repo)})},
};
const claudeOnPhone = {...starters.claude, near: false, link: (q: string, repo?: string) => 'https://claude.ai/code/new' + query({repo, q})};
const told = (prompt: string, repo?: string) => repo ? `${prompt}\nRepository: https://github.com/${repo}` : prompt;
// URLSearchParams writes a space as a plus, which these apps do not promise to read.
const query = (values: Record<string, string | undefined>) => '?' + Object.entries(values).flatMap(([key, value]) => value ? key + '=' + encodeURIComponent(value) : []).join('&');

const listeners = new Set<() => void>();
const listen = (listener: () => void) => {
  listeners.add(listener);
  addEventListener('storage', listener);
  return () => { listeners.delete(listener); removeEventListener('storage', listener); };
};
const keep = (key: string, value: string) => { kept(key, value); listeners.forEach(listener => listener()); };
const useKept = (key: string) => useSyncExternalStore(listen, () => kept(key));

const idle = (item: RecordItem, account: Pick<Data, 'amp' | 'workspace'>) =>
  !!item.id && !isDocument(item.kind) && !closed(item) && !archived(item) && !item.question && !item.working && !item.lastWork?.saving && !isStarting(item, account);
function useIdle() {
  const {canEdit} = useDesk(), account = useProjects();
  return (item: RecordItem) => idle(item, account) && canEdit(item);
}

/** Once Amp is connected, Oner starts Amp and Claude Code there itself, and the others still open on the computer. */
const inOner: Starter[] = [{key: 'amp', name: runners.amp, logo: 'Amp', run: 'amp'}, {key: 'claude-amp', name: runners.claude, logo: 'Claude Code · Claude', run: 'claude'}];

/** Without a task to hand over, or an agent that could read it here, there is nothing to choose from. */
function useStarters(item: RecordItem): Starter[] {
  const {amp} = useProjects(), free = useIdle(), touch = useMedia('(hover: none)');
  useRun(item);
  if (!free(item)) return [];
  const all = {...starters, ...(touch && {claude: claudeOnPhone})}, runs = amp && item.scope;
  // A phone has no app to open for those that work on a computer. A record kept on this computer is out of reach for the ones that work elsewhere.
  const opened = (Object.keys(all) as Key[]).filter(key => (touch ? item.scope && !all[key].near : item.scope || all[key].near) && !(runs && key === 'amp')).map(key => ({key, ...all[key]}));
  return runs ? [...inOner, ...opened] : opened;
}

/** The repositories of a record's project with the project each has in Amp, and the one the person picked among several. */
function useRepos() {
  const {projectFor} = useProjects();
  return (item: RecordItem, from = projectFor) => {
    const inAmp = new Map((from(item.project)?.links ?? []).flatMap(({url, amp}) => { const name = /^https:\/\/(?:www\.)?github\.com\/([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/i.exec(url)?.[1]; return name ? [[name, amp] as const] : []; }));
    const repos = [...inAmp.keys()], place = 'start-repo:' + item.project, before = kept(place);
    return {inAmp, repos, place, repo: repos.length > 1 ? repos.find(r => r === before) : repos[0]};
  };
}

/** Starts those of the records that need no question first, each with an agent of its own. Nothing while Amp is not connected. */
export function useStartAll(list: RecordItem[]) {
  const {amp} = useProjects(), {show} = useDesk(), free = useIdle(), where = useRepos(), links = useLinks(), start = useLaunch();
  const [ready = [], asks = []] = amp ? [true, false].map(set => list.filter(item => item.scope && free(item) && set === !!(where(item).repo || !where(item).repos.length))) : [];
  if (!ready.length) return;
  const agent: Runner = kept('start') === 'claude-amp' ? 'claude' : 'amp', name = runners[agent], label = 'Start in ' + name;
  return {label, async run() {
    // The menu of an open task starts it in sight, as its button does.
    const [one] = ready, alone = list.length === 1;
    if (!alone || !isOpen(one)) show({text: ready.length > 1 ? `Starting ${ready.length} tasks in ${name}…` : `Starting ${name}…`});
    const refused = new Map<string, {ids: string[]; reason?: string}>(), left = asks.map(item => item.id), changed: string[] = [];
    let done = 0;
    for (const item of ready) {
      // The person may have started this one, or done with it, while those before it were on their way.
      const now = snapshot(), own = now?.items.find(i => i.uuid === item.uuid && i.scope === item.scope);
      if (!now || !own || !idle(own, now) || now.amp?.[item.uuid] !== amp![item.uuid]) { changed.push(item.id); continue; }
      const {repo, repos, inAmp} = where(own, now.projectFor);
      if (!repo && repos.length) { left.push(item.id); continue; }
      // The page stays as it is: the person may be writing on this very task by now, or to the agent it has.
      const problem: Problem | undefined = item !== one && talksTo(own) ? {text: 'Not started while its conversation is open'} :
        await start(own, {agent, prompt: told(links.prompt(own), repo), project: inAmp.get(repo ?? '')}, alone);
      if (problem) refused.set(problem.text, {reason: problem.reason, ids: [...refused.get(problem.text)?.ids ?? [], item.id]});
      else done++;
    }
    const connect = [...refused.values()].some(({reason}) => reason === 'not_connected');
    if (alone && !left.length && !changed.length) return isOpen(one) ? undefined : show(refused.size ? {alert: true, text: [...refused.keys()][0], connect, href: talkPath(one)} : {text: name + ' started', href: talkPath(one)});
    show({alert: !!refused.size || !!left.length || !!changed.length, connect, text: [`${done} of ${ready.length + asks.length} started in ${name}`, ...[...refused].map(([text, {ids}]) => ids.join(', ') + ': ' + text),
      changed.length && changed.join(', ') + ' changed meanwhile', left.length && left.join(', ') + (left.length > 1 ? ' need' : ' needs') + ' a repository. Start from the task to choose it'].filter(Boolean).join('. ')});
  }};
}

/** The session that stopped with a question, once somebody answered. It waits for its owner until an agent takes the task again. */
export const answered = (item: RecordItem) => !closed(item) && !archived(item) && !item.question && item.lastWork?.answer && !item.lastWork.saving ? item.lastWork : undefined;
export const agentOf = (executor: string) => executor.split(' · ')[0];

/** Opens the session that asked, as a button or a line of the menu. A link takes no words to a session that exists, so the person pastes them there. */
function Continue({item, work: {executor, link}, row}: {item: RecordItem; work: LastWork; row?: boolean}) {
  const {copy} = useDesk(), {thread} = useRun(item), name = agentOf(executor), label = 'Continue in ' + name, icon = <Agent name={name} size={18}/>;
  // The person writes to a thread of theirs in Amp from the record itself.
  const here = !!thread && !!link?.startsWith(thread), href = here ? talkPath(item) : /^https?:/.test(link ?? '') ? link! : undefined, target = here ? undefined : '_blank';
  const run = () => here ? undefined : void copy(`The question in ${item.id} is answered. Read it in Oner and go on.`, href ? `Copied what to tell ${name}. Paste it there.` : `Copied. Paste it in your ${name} session.`);
  if (row) return href ? <LinkItem href={href} target={target} run={run}><i className="o-ic">{icon}</i><span>{label}</span></LinkItem> : <Act icon={icon} label={label} run={run}/>;
  const press = (event: MouseEvent) => { single(event); run(); };
  return href ? <a className="o-chip" href={href} target={target} rel="noreferrer" onClick={press}>{label}</a> : <button type="button" className="o-chip" onClick={press}>{label}</button>;
}

export function Start({item}: {item: RecordItem}) {
  const {amp, cloudUrl} = useProjects(), {copy, show, isMe} = useDesk(), links = useLinks(), list = useStarters(item), launch = useLaunch();
  const {inAmp, repos, place, repo} = useRepos()(item), last = useKept('start'), line = useRef<HTMLButtonElement>(null), inside = useContext(InSidebar);
  useKept(place);
  if (!list.length) return null;
  const agent = list.find(a => a.key === last) ?? list[0], prompt = links.prompt(item), runs = !!list[0].run;
  const several = repos.length > 1, asks = several && !repo, says = (a: Starter) => (runs && !a.run ? 'Open ' : 'Start in ') + a.name, label = says(agent);
  const pick = (to: Starter, at = repo) => { keep('start', to.key); if (at) keep(place, at); };
  async function start(to: Starter & {run: Runner}, at = repo) {
    pick(to, at);
    const problem = await launch(item, {agent: to.run, prompt: told(prompt, at), project: inAmp.get(at ?? '')});
    // An open record shows the conversation, or why there is none.
    if (!isOpen(item)) show(problem ? {text: problem.text, alert: true, connect: problem.reason === 'not_connected', href: talkPath(item)} : {text: to.name + ' started', href: talkPath(item)});
  }
  const opens = (to: Starter & {run?: undefined}, at = repo) => {
    const href = to.link(prompt, at, inAmp.get(at ?? '')), web = href.startsWith('https:');
    return {href, target: web ? '_blank' : undefined, run() {
      pick(to, at);
      // A browser does not say that no app took the link.
      if (!web) show({text: `Opening ${to.name}. If it does not open, copy the prompt instead.`});
    }};
  };
  const left = answered(item), own = left && isMe(left.holder) ? left : undefined, bare = asks && !own;
  const lead = () => {
    if (agent.run) return <button type="button" className="o-chip" onClick={event => { single(event); void start(agent); }}>{label}</button>;
    const {run, ...link} = opens(agent);
    return <a className="o-chip" {...link} rel="noreferrer" onClick={event => { single(event); run(); }}>{label}</a>;
  };
  return <span className="o-start">
    {own ? <Continue item={item} work={own}/> : !asks && <Tip label={repo ?? label} disabled={!several}>{lead()}</Tip>}
    <Options label={own ? 'Choose an agent' : 'Start in'} position={inside ? leftOf(line) : {align: 'end'}} trigger={<button type="button" ref={line} className="o-act" data-asks={bare || undefined} aria-label={bare ? label : 'Choose an agent'}>
      <Glyph name="prompt" size={19}/>{bare && <span>{label}</span>}<ChevronDown size={16}/></button>}>
      {own && <><Continue item={item} work={own} row/><Line/></>}
      {list.map((a, i) => {
        const icon = <Agent name={a.logo} size={18}/>, name = runs && !a.run ? says(a) : a.name;
        const row = asks ? <More icon={icon} label={name}>{repos.map(r => a.run ? <Act key={r} label={r} run={() => void start(a, r)}/> : <LinkItem key={r} {...opens(a, r)}><span>{r}</span></LinkItem>)}</More> :
          a.run ? <Act icon={icon} label={name} run={() => void start(a)}/> : <LinkItem {...opens(a)}><i className="o-ic">{icon}</i><span>{name}</span></LinkItem>;
        return <Fragment key={a.key}>{runs && !a.run && list[i - 1]?.run && <Line/>}{row}</Fragment>;
      })}
      {several && repo && <><Line/><More icon="folder" label={repo}>{repos.map(r => <Act key={r} label={r} active={r === repo} run={() => keep(place, r)}/>)}</More></>}
      <Line/>{amp === null && item.scope && <LinkItem href={(cloudUrl ?? '') + '/account#amp'} target="_blank"><i className="o-ic"><Agent name="Amp" size={18}/></i><span>Connect Amp to start it here</span></LinkItem>}
      <Act icon="prompt" label="Copy prompt for an agent" run={() => copy(prompt, 'Prompt copied')}/>
    </Options></span>;
}

/** Whose agent works on a record. Only its owner can go on with it. */
export function useWhose() {
  const {isMe} = useDesk();
  return ({executor, holder}: {executor: string; holder: string}) => (isMe(holder) ? 'Your ' : holder + '’s ') + agentOf(executor);
}
export function AtWork({item}: {item: RecordItem}) {
  const whose = useWhose(), {working} = item;
  return working ? <span className="o-live o-at-work" title={working.executor}><Spin/><span>{whose(working)} is working</span><small>{age(working.since)}</small></span> : null;
}

/** What stands on the page of a record for agents: the way to start one, or else the prompt. */
export const Handover = ({item}: {item: RecordItem}) => useStarters(item).length ? <Start item={item}/> : <CopyPrompt item={item}/>;
