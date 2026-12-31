// The parts of a record: what to do with it, its text and discussion, and what waits above the input. page.tsx puts them on a page.
import { ArrowUp, ChevronRight } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { closed, composerDraftVersion, homeBucket, isDocument } from '../project-model.mjs';
import { atEnd, single, useHeight } from './controls';
import { open, useDesk, working } from './desk';
import { Article, Comment } from './detail';
import { Discussion, type View } from './discussion';
import { DraftCopy, useDraft } from './forms';
import { Glyph, type GlyphName } from './glyphs';
import { Replies } from './list';
import { archived, recordPath, useProjects, type RecordItem } from './model';
import { scroller } from './overview';
import { AgentTalk, ConnectAmp, problemOf, talkPath, type Problem, type useAgentBox } from './run';
import { readAgain, usePanel } from './store';

// The input on screen takes back words that were refused, also when another one stood in its place while they were on their way.
let shown: {place: string; by: object; free: () => boolean; back: (kept: {values: Record<string, string>} | null, problem: Problem) => void} | undefined;

/** Comments on a record, or writes to the person's agent on it. */
export function CommentBox({item, start, agent}: {item: RecordItem; start: ReactNode; agent?: ReturnType<typeof useAgentBox>}) {
  const {workspace, address, drafts} = useProjects();
  const {say, hold, show} = useDesk(), surface = agent ? 'agent' : 'composer';
  const {draft, store, recovery, changed} = useDraft(item, surface);
  const [error, setError] = useState<Problem>();
  const [posted, setPosted] = useState('');
  const text = draft?.values.text ?? '', team = workspace(item.scope), key = address(item, surface);
  const version = composerDraftVersion(item, team, draft?.values);
  const stale = changed || team?.version !== version;
  const self = useRef({}).current;
  useLayoutEffect(() => {
    const own = shown = {place: JSON.stringify(key), by: self, free: () => !text, back(kept, problem) { if (kept) store(kept); setError(problem); }};
    return () => { if (shown === own) shown = undefined; };
  });
  // The person's own comment lands at the end of the discussion; bring it into view.
  useEffect(() => {
    if (!posted || !item.comments.some(c => c.id === posted)) return;
    const page = scroller();
    if (isDocument(item.kind)) page?.scrollTo({top: page.scrollHeight, behavior: 'smooth'});
    else page?.dispatchEvent(new Event('comment-posted'));
    setPosted('');
  }, [posted, item.comments, item.kind]);
  return <>{recovery}
    {(error || text && stale) && <small className="o-ask" role="alert">{error?.text ?? 'The account changed. Copy your text and reload the page.'}{error?.reason === 'not_connected' && <> <ConnectAmp/></>}</small>}
    <form className="o-composer" onSubmit={async event => {
      event.preventDefault();
      if (!text.trim() || stale || agent && !agent.ready) return;
      setError(undefined);
      const {values} = draft!;
      if (!agent) setPosted(values.uuid);
      store(null);
      try { await hold<unknown>(key, values, () => agent ? agent.send(values.uuid, text.trim()) : say(item, values.uuid, text.trim())); }
      catch (error) {
        const kept = {values: {...values, tried: '1'}}, problem = problemOf(error), here = shown?.place === JSON.stringify(key) ? shown : undefined;
        const free = here ? here.free() : !drafts.read(key);
        try { if (!free) drafts.saveCopy(key, values.uuid, kept); else if (!here) drafts.save(key, kept); } catch {}
        // Beside other words, a reason names what it is about.
        if (here && (free || here.by === self)) here.back(free ? kept : null, problem);
        else show({text: `Your ${agent ? 'message was not sent' : 'comment was not saved'} and waits on its record. ` + problem.text, alert: true, connect: problem.reason === 'not_connected', href: agent ? talkPath(item) : recordPath(item)});
      }
    }}>{agent?.start ?? start}
      <textarea name="text" rows={1} aria-label={agent ? 'Message to ' + agent.name : 'Comment'} placeholder={agent ? `Message ${agent.name}…` : 'Write a comment…'} value={text} onFocus={atEnd}
        onChange={event => store(event.target.value ? {values: {text: event.target.value, uuid: !draft || draft.values.tried ? crypto.randomUUID() : draft.values.uuid, ...(version && {version})}} : null)}
        onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); event.currentTarget.form!.requestSubmit(); } if (event.key === 'Escape') event.currentTarget.blur(); }}/>
      {agent?.stop}<button type="submit" className="o-send" aria-label={agent ? 'Send message' : 'Send comment'} disabled={stale || !text.trim() || agent && !agent.ready}><ArrowUp size={19}/></button>
    </form></>;
}

function Unread() {
  const failed = usePanel(state => state.unread);
  return failed ? <><p role="alert">Could not load the text.</p><button type="button" className="o-chip" onClick={() => void readAgain()}>Retry</button></> :
    <div className="skeleton" aria-busy="true"><span role="status" className="sr-only">Loading text…</span>{[92,84,61].map(width => <i key={width} style={{width: width + '%'}}/>)}</div>;
}

function Stale() {
  return usePanel(state => state.unread) ? <p className="o-stale" role="alert">Could not check for newer text.<button type="button" className="o-chip" onClick={() => void readAgain()}>Retry</button></p> : null;
}

/** What a person does to a record most, one press away. These buttons leave once they did their work, so the keyboard moves on to the menu, which stays. */
export function Does({item}: {item: RecordItem}) {
  const {patch, toNext, canEdit, backlog, isNext} = useDesk();
  if (!canEdit(item)) return null;
  const button = (icon: GlyphName, label: string, run: () => Promise<unknown>) =>
    <button type="button" className="o-chip" aria-label={label} data-do={icon} onClick={event => {
      // Reopen comes where Mark done was, so the second press of a double one would take back what the first did.
      single(event);
      void run();
      event.currentTarget.parentElement!.querySelector<HTMLElement>('[aria-label="More actions"]')?.focus({preventScroll: true});
    }}><Glyph name={icon} size={17}/><span>{label}</span></button>;
  if (archived(item)) return button('restore', 'Restore', () => patch([item], {bucket: homeBucket(item.kind)}, 'Restored'));
  if (isDocument(item.kind)) return null;
  return <>{backlog(item) && !isNext(item) && !working(item) && button('up', 'Do next', () => toNext([item]))}
    {closed(item) ? button('reopen', 'Reopen', () => patch([item], {status: 'To do'}, 'Reopened')) : button('done', 'Mark done', () => patch([item], {status: 'Done'}, 'Done'))}</>;
}

/** What a record says beside its id when something about it is out of the ordinary. */
export const oddities = (item: RecordItem, editable: boolean) => [item.agentActivity && 'Agent record', archived(item) && 'Archived', !editable && 'Read only'].filter(Boolean).join(' · ');

/** The task a subtask belongs to, above its title. */
export function PartOf({item}: {item: RecordItem}) {
  const main = useProjects().parentOf(item);
  return main ? <a className="o-part" href={recordPath(main)}><span>Part of {main.title}</span><ChevronRight size={14}/></a> : null;
}

export function Text({item, view}: {item: RecordItem; view: View}) {
  const pending = item.shared && !item.whole, paper = isDocument(item.kind);
  return <>
    {pending ? view === 'task' && <article tabIndex={-1} {...!paper && {id: 'task-text', role: 'tabpanel', 'aria-labelledby': 'task-tab'}}>
      <h1>{item.title}</h1><Unread/>
      {paper && !!item.comments.length && <div className="discussion">{item.comments.map(comment => <Comment key={comment.id} comment={comment} item={item}/>)}</div>}
    </article> : <Article item={item} hidden={view !== 'task'}/>}
    {view === 'agent' && <AgentTalk item={item}/>}
    {view === 'discussion' && <Discussion item={item}>{pending && <Unread/>}</Discussion>}
    {item.shared && item.whole && <Stale/>}
  </>;
}

/** What waits above the input: a question from an agent with its answers. */
export function Waiting({item}: {item: RecordItem}) {
  const {canEdit} = useDesk(), asks = item.question && open(item) && canEdit(item);
  const footer = useRef<HTMLDivElement>(null);
  useHeight('--answers', footer, !!asks);
  return asks || item.readOnly ? <div ref={footer} className="o-under">
    {asks && <div className="o-foot o-talk"><p className="o-bubble">{item.question!.text}</p><Replies key={item.uuid} item={item}/></div>}
    {item.readOnly && <div className="o-foot"><DraftCopy item={item} surface="composer" label="Unsaved comment"/></div>}</div> : null;
}
