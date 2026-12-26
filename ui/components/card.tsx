// The parts of a record: what to do with it, its text and discussion, and what waits above the input. page.tsx puts them on a page.
import { ArrowUp, ChevronRight } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { closed, composerDraftVersion, homeBucket, isDocument } from '../project-model.mjs';
import { single } from './controls';
import { open, useDesk, working } from './desk';
import { Article, Comment } from './detail';
import { DraftCopy, useDraft } from './forms';
import { Glyph, type GlyphName } from './glyphs';
import { Replies } from './list';
import { archived, isOpen, recordPath, useProjects, type RecordItem } from './model';
import { scroller } from './overview';
import { readAgain, usePanel } from './store';

export function CommentBox({item, start}: {item: RecordItem; start: ReactNode}) {
  const {workspace, address, drafts} = useProjects();
  const {say, hold, show} = useDesk();
  const {draft, store, recovery, changed} = useDraft(item, 'composer');
  const [error, setError] = useState('');
  const [posted, setPosted] = useState('');
  const box = useRef<HTMLFormElement>(null);
  const text = draft?.values.text ?? '', team = workspace(item.scope);
  const version = composerDraftVersion(item, team, draft?.values);
  const stale = changed || team?.version !== version;
  const typed = useRef(text);
  typed.current = text;
  // The person's own comment lands at the end of the discussion; bring it into view.
  useEffect(() => {
    if (!posted || !item.comments.some(c => c.id === posted)) return;
    const page = scroller();
    page?.scrollTo({top: page.scrollHeight, behavior: 'smooth'});
    setPosted('');
  }, [posted, item.comments]);
  return <>{recovery}
    {(error || text && stale) && <small className="o-ask" role="alert">{error || 'The account changed. Copy your text and reload the page.'}</small>}
    <form ref={box} className="o-composer" onSubmit={async event => {
      event.preventDefault();
      if (!text.trim() || stale) return;
      setError('');
      const {values} = draft!, key = address(item, 'composer');
      setPosted(values.uuid);
      store(null);
      try { await hold(key, values, () => say(item, values.uuid, text.trim())); }
      catch (error) {
        const kept = {values: {...values, tried: '1'}};
        if (box.current ? !typed.current : !isOpen(item) && !drafts.read(key)) store(kept);
        else try { drafts.saveCopy(key, values.uuid, kept); } catch {}
        if (box.current) setError((error as Error).message);
        else show({text: 'Your comment was not saved and waits on its record. ' + (error as Error).message, alert: true, href: recordPath(item)});
      }
    }}>{start}
      <textarea name="text" rows={1} aria-label="Comment" placeholder="Write a comment…" value={text}
        onChange={event => store(event.target.value ? {values: {text: event.target.value, uuid: !draft || draft.values.tried ? crypto.randomUUID() : draft.values.uuid, ...(version && {version})}} : null)}
        onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); event.currentTarget.form!.requestSubmit(); } if (event.key === 'Escape') event.currentTarget.blur(); }}/>
      <button type="submit" className="o-send" aria-label="Send comment" disabled={stale || !text.trim()}><ArrowUp size={19}/></button>
    </form></>;
}

function Unread({item}: {item: RecordItem}) {
  const failed = usePanel(state => state.unread);
  return <article tabIndex={-1} aria-busy={!failed}><h1>{item.title}</h1>{failed ?
    <><p role="alert">Could not load the text.</p><button type="button" className="o-chip" onClick={() => void readAgain()}>Retry</button></> :
    <div className="skeleton"><span role="status" className="sr-only">Loading text…</span>{[92,84,61].map(width => <i key={width} style={{width: width + '%'}}/>)}</div>}
    {!!item.comments.length && <div className="discussion">{item.comments.map(comment => <Comment key={comment.id} comment={comment} item={item}/>)}</div>}</article>;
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

export const Text = ({item}: {item: RecordItem}) => <>{item.shared && !item.whole ? <Unread item={item}/> : <Article item={item}/>}
  {item.shared && item.whole && <Stale/>}</>;

/** What waits above the input: a message, or a question from an agent with its answers. */
export function Waiting({item, children}: {item: RecordItem; children?: ReactNode}) {
  const {canEdit} = useDesk(), asks = item.question && open(item) && canEdit(item);
  const footer = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const box = footer.current;
    if (!box || !asks) return;
    // Save changes sticks above the answers even when they wrap over several lines.
    const task = box.parentElement!, watch = new ResizeObserver(() => task.style.setProperty('--answers', box.offsetHeight + 'px'));
    watch.observe(box);
    return () => { watch.disconnect(); task.style.removeProperty('--answers'); };
  }, [asks]);
  return children || asks || item.readOnly ? <div ref={footer} className="o-under">
    {children && <div className="o-over">{children}</div>}
    {asks && <div className="o-foot o-talk"><p className="o-bubble">{item.question!.text}</p><Replies item={item}/></div>}
    {item.readOnly && <div className="o-foot"><DraftCopy item={item} surface="composer" label="Unsaved comment"/></div>}</div> : null;
}
