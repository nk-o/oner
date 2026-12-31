// Hands a task to the person's own agent: Oner opens it with the prompt filled in, and nothing runs until the person sends it there.
import { useContext, useRef, useSyncExternalStore, type MouseEvent } from 'react';
import { ChevronDown } from 'lucide-react';
import { closed, isDocument } from '../project-model.mjs';
import { Act, Line, LinkItem, More, Options } from './choose';
import { single, Tip } from './controls';
import { age, useDesk } from './desk';
import { CopyPrompt, useLinks } from './detail';
import { InSidebar, leftOf } from './flyout';
import { Glyph } from './glyphs';
import { Spin } from './list';
import { archived, kept, useProjects, type LastWork, type RecordItem } from './model';
import { useMedia } from './people';
import { Agent } from './rows';

type Key = 'amp' | 'claude' | 'codex' | 'cursor';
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

/** Without a task to hand over, or an agent that could read it here, there is nothing to choose from. */
function useStarters(item: RecordItem) {
  const {canEdit} = useDesk(), touch = useMedia('(hover: none)');
  if (!item.id || isDocument(item.kind) || closed(item) || archived(item) || item.question || item.working || item.lastWork?.saving || !canEdit(item)) return [];
  const all = {...starters, ...(touch && {claude: claudeOnPhone})};
  // A phone has no app to open for those that work on a computer. A record kept on this computer is out of reach for the ones that work elsewhere.
  return (Object.keys(all) as Key[]).filter(key => touch ? item.scope && !all[key].near : item.scope || all[key].near).map(key => ({key, ...all[key]}));
}

/** The session that stopped with a question, once somebody answered. It waits for its owner until an agent takes the task again. */
export const answered = (item: RecordItem) => !closed(item) && !archived(item) && !item.question && item.lastWork?.answer && !item.lastWork.saving ? item.lastWork : undefined;
export const agentOf = (executor: string) => executor.split(' · ')[0];

/** Opens the session that asked, as a button or a line of the menu. A link takes no words to a session that exists, so the person pastes them there. */
function Continue({item, work: {executor, link}, row}: {item: RecordItem; work: LastWork; row?: boolean}) {
  const {copy} = useDesk(), name = agentOf(executor), label = 'Continue in ' + name, icon = <Agent name={name} size={18}/>;
  const href = /^https?:/.test(link ?? '') ? link! : undefined;
  const run = () => void copy(`The question in ${item.id} is answered. Read it in Oner and go on.`, href ? `Copied what to tell ${name}. Paste it there.` : `Copied. Paste it in your ${name} session.`);
  if (row) return href ? <LinkItem href={href} target="_blank" run={run}><i className="o-ic">{icon}</i><span>{label}</span></LinkItem> : <Act icon={icon} label={label} run={run}/>;
  const press = (event: MouseEvent) => { single(event); run(); };
  return href ? <a className="o-chip" href={href} target="_blank" rel="noreferrer" onClick={press}>{label}</a> : <button type="button" className="o-chip" onClick={press}>{label}</button>;
}

export function Start({item}: {item: RecordItem}) {
  const {projectFor} = useProjects(), {copy, show, isMe} = useDesk(), links = useLinks(), list = useStarters(item);
  const place = 'start-repo:' + item.project, last = useKept('start'), before = useKept(place), line = useRef<HTMLButtonElement>(null), inside = useContext(InSidebar);
  if (!list.length) return null;
  const inAmp = new Map((projectFor(item.project)?.links ?? []).flatMap(({url, amp}) => { const name = /^https:\/\/(?:www\.)?github\.com\/([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/i.exec(url)?.[1]; return name ? [[name, amp] as const] : []; })), repos = [...inAmp.keys()];
  const agent = list.find(a => a.key === last) ?? list[0], prompt = links.prompt(item);
  const several = repos.length > 1, repo = several ? repos.find(r => r === before) : repos[0], asks = several && !repo, label = 'Start in ' + agent.name;
  const opens = (to: typeof agent, at = repo) => {
    const href = to.link(prompt, at, inAmp.get(at ?? '')), web = href.startsWith('https:');
    return {href, target: web ? '_blank' : undefined, run() {
      keep('start', to.key);
      if (at) keep(place, at);
      // A browser does not say that no app took the link.
      if (!web) show({text: `Opening ${to.name}. If it does not open, copy the prompt instead.`});
    }};
  };
  const {run, ...link} = opens(agent), left = answered(item), own = left && isMe(left.holder) ? left : undefined, bare = asks && !own;
  return <span className="o-start">
    {own ? <Continue item={item} work={own}/> : !asks && <Tip label={repo ?? label} disabled={!several}><a className="o-chip" {...link} rel="noreferrer" onClick={event => { single(event); run(); }}>{label}</a></Tip>}
    <Options label={own ? 'Choose an agent' : 'Start in'} position={inside ? leftOf(line) : {align: 'end'}} trigger={<button type="button" ref={line} className="o-act" data-asks={bare || undefined} aria-label={bare ? label : 'Choose an agent'}>
      <Glyph name="prompt" size={19}/>{bare && <span>{label}</span>}<ChevronDown size={16}/></button>}>
      {own && <><Continue item={item} work={own} row/><Line/></>}
      {list.map(a => {
        const icon = <Agent name={a.logo} size={18}/>;
        return asks ? <More key={a.key} icon={icon} label={a.name}>{repos.map(r => <LinkItem key={r} {...opens(a, r)}><span>{r}</span></LinkItem>)}</More> :
          <LinkItem key={a.key} {...opens(a)}><i className="o-ic">{icon}</i><span>{a.name}</span></LinkItem>;
      })}
      {several && repo && <><Line/><More icon="folder" label={repo}>{repos.map(r => <Act key={r} label={r} active={r === repo} run={() => keep(place, r)}/>)}</More></>}
      <Line/><Act icon="prompt" label="Copy prompt for an agent" run={() => copy(prompt, 'Prompt copied')}/>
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
