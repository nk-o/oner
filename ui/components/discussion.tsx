import { Fragment, useContext, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronDown, X } from 'lucide-react';
import { ShareToChat } from './chat-task';
import { Pop, single, Tip } from './controls';
import { Comment } from './detail';
import { Glyph } from './glyphs';
import { Icon } from './icons';
import { closeInTime } from './message-time.mjs';
import { clean, useProjects, when, type Comment as Entry, type RecordItem } from './model';
import { scroller } from './overview';
import { Agent, Initial } from './rows';
import { Phone } from './sheet';

// The tab belongs to this visit, not to another page. In particular, leave the history
// entry's record, the list behind it and the editor (including its undo stack) alone.
export function useTaskTabs(paper: boolean) {
  const [discussion, set] = useState(location.hash === '#discussion');
  const discussing = !paper && discussion, position = useRef(0);
  function select(on: boolean) {
    if (paper || on === discussing) return;
    history.replaceState(history.state, '', location.pathname + location.search + (on ? '#discussion' : ''));
    set(on);
  }
  useLayoutEffect(() => {
    const page = scroller();
    if (!page || paper) return;
    const read = () => set(location.hash === '#discussion');
    const posted = () => select(true);
    const remember = () => { position.current = page.scrollTop; };
    if (!discussing) {
      page.scrollTop = position.current;
      page.addEventListener('scroll', remember);
    }
    page.addEventListener('comment-posted', posted);
    addEventListener('hashchange', read);
    return () => {
      page.removeEventListener('scroll', remember);
      page.removeEventListener('comment-posted', posted);
      removeEventListener('hashchange', read);
    };
  }, [discussing, paper]);
  return {discussing, select};
}

export function TaskTabs({item, discussing, select}: {item: RecordItem} & ReturnType<typeof useTaskTabs>) {
  const count = item.comments.filter(c => !c.agentActivity).length;
  return <div className="o-task-tabs" role="tablist" aria-label="Task view" onKeyDown={event => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key) || event.altKey || event.metaKey || event.ctrlKey) return;
    event.preventDefault();
    const on = event.key === 'End' || event.key !== 'Home' && !discussing;
    document.getElementById(on ? 'discussion-tab' : 'task-tab')?.focus({preventScroll: true});
    select(on);
  }}>
    <button type="button" role="tab" id="task-tab" aria-controls="task-text" aria-selected={!discussing} tabIndex={discussing ? -1 : 0} onClick={() => select(false)}>Task</button>
    <button type="button" role="tab" id="discussion-tab" aria-controls="task-discussion" aria-selected={discussing} tabIndex={discussing ? 0 : -1} onClick={() => select(true)}>
      Discussion{(!item.shared || item.whole) && <span>{count}</span>}
    </button>
  </div>;
}

function matches(comment: Entry, query: string) {
  return !query || [comment.author, comment.executor, comment.client, clean(comment.body)].join(' ').toLowerCase().includes(query);
}

function Find({label, value, change, close, quiet}: {label: string; value: string; change: (value: string) => void; close: () => void; quiet?: boolean}) {
  return <div className="o-thread-find"><Icon name="search" size={17}/>
    <input type="search" autoFocus={!quiet} aria-label={label} placeholder={label} value={value} onChange={event => change(event.target.value)}
      onKeyDown={event => { if (event.key === 'Escape' && !event.nativeEvent.isComposing) { event.preventDefault(); event.stopPropagation(); close(); } }}/>
    <button type="button" aria-label="Close search" onClick={event => { single(event); close(); }}><X size={16}/></button></div>;
}

function Notes({notes, item, close}: {notes: Entry[]; item: RecordItem; close: () => void}) {
  const [query, set] = useState('');
  const found = notes.filter(note => matches(note, query.trim().toLowerCase()));
  return <><Find label="Search agent notes" value={query} change={set} close={close} quiet={useContext(Phone)}/>
    <div className="o-thread-notes" tabIndex={0}>
      {found.length ? found.map((note, i) => <Comment key={note.id ?? i} comment={note} item={item}/>) : <p role="status">No matching notes</p>}
    </div></>;
}

function NoteGroup({notes, item}: {notes: Entry[]; item: RecordItem}) {
  const owners = [...new Set(notes.map(note => note.author))];
  const models = [...new Set(notes.map(note => note.executor || note.client || 'Agent'))];
  return <Pop label="Agent notes" className="o-thread-pop" trigger={<button type="button" className="o-note-group">
    <span aria-hidden="true">{owners.slice(0, 3).map(name => <Initial key={name} name={name} scope={item.scope}/>)}
      {models.slice(0, 3).map(name => <Agent key={name} name={name} size={13}/>)}</span>
    {notes.length} agent {notes.length === 1 ? 'note' : 'notes'}<ChevronDown size={13}/>
  </button>}>{close => <Notes notes={notes} item={item} close={close}/>}</Pop>;
}

// Collapse only adjacent notes. Search shows each hit in full, including hits inside a stack.
function entries(comments: Entry[], query: string) {
  const rows: {key: string | number; date: string; comment: Entry; notes?: Entry[]}[] = [];
  for (const [i, comment] of comments.entries()) {
    if (!matches(comment, query)) continue;
    const date = when(comment.createdAt), last = rows.at(-1);
    const stacked = !query && comment.agentActivity;
    if (stacked && last?.notes && last.date === date) last.notes.push(comment);
    else rows.push({key: comment.id ?? i, date, comment, notes: stacked ? [comment] : undefined});
  }
  return rows;
}

function joins(previous: Entry | undefined, current: Entry) {
  return !!previous?.createdAt && !!current.createdAt && !previous.agentActivity && !current.agentActivity &&
    previous.author === current.author && (previous.client || '') === (current.client || '') &&
    (previous.executor || '') === (current.executor || '') && closeInTime(previous.createdAt, current.createdAt);
}

/** Stay at the latest through a late record, Markdown, media or a growing composer. Once
 * the person scrolls up, only coming back to the end or sending a comment follows again. */
function useFollow(query: string, clear: () => void) {
  useLayoutEffect(() => {
    const page = scroller()!;
    let follow = !query;
    const end = () => { if (follow) page.scrollTop = page.scrollHeight; };
    const read = () => { follow = !query && page.scrollHeight - page.scrollTop - page.clientHeight < 24; };
    const posted = () => { clear(); follow = true; end(); };
    if (query) page.scrollTop = 0;
    else end();
    const watch = new ResizeObserver(end);
    watch.observe(page);
    watch.observe(page.querySelector('.o-task')!);
    watch.observe(document.querySelector('.o-dock')!);
    page.addEventListener('scroll', read);
    page.addEventListener('comment-posted', posted);
    return () => {
      watch.disconnect();
      page.removeEventListener('scroll', read);
      page.removeEventListener('comment-posted', posted);
    };
  }, [query]);
}

export function Discussion({item, children}: {item: RecordItem; children: ReactNode}) {
  const {original} = useProjects();
  const [search, set] = useState<string>();
  const find = useRef<HTMLButtonElement>(null);
  const query = search?.trim().toLowerCase() ?? '';
  const rows = entries((original ?? item).comments, query), today = when(new Date().toISOString());
  useFollow(query, () => set(undefined));
  return <article id="task-discussion" role="tabpanel" aria-labelledby="discussion-tab" tabIndex={0} className="o-thread">
    <header><h1 title={item.title}>{item.title}</h1>
      {search === undefined && <ShareToChat item={item}/>}
      <Tip label="Search discussion"><button type="button" aria-label="Search discussion" ref={find} hidden={search !== undefined} onClick={event => { single(event); set(''); }}><Icon name="search"/></button></Tip>
      {search !== undefined && <Find label="Search discussion" value={search} change={set} close={() => { set(undefined); requestAnimationFrame(() => find.current?.focus({preventScroll: true})); }}/>}
    </header>
    {children}
    {!!rows.length && <div id="discussion" className="discussion">{rows.map(({key, date, comment, notes}, i) => <Fragment key={key}>
      {date && date !== rows[i - 1]?.date && <div className="o-thread-day">{date === today ? 'Today' : date}</div>}
      {notes ? <NoteGroup notes={notes} item={item}/> : <Comment comment={comment} item={item} joined={!query && joins(rows[i - 1]?.comment, comment)}/>}
    </Fragment>)}</div>}
    {!rows.length && !children && <p role="status" className="o-thread-empty"><Glyph name={query ? 'none' : 'comment'} size={26}/>{query ? 'No matching comments' : 'No comments yet'}</p>}
  </article>;
}
