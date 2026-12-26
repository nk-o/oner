// One record on its panel: its fields, text, discussion and question. A comment on it is written in the input below.
import { ArrowUp, ChevronRight, Ellipsis, GitPullRequest, X } from 'lucide-react';
import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { buckets, closed, composerDraftVersion, homeBucket, isDocument, kinds, priorities, priorityLevel, relatedItem } from '../project-model.mjs';
import { Picker, Pop, Summary } from './controls';
import { age, open, seers, useDesk, working } from './desk';
import { Article, Comment, CopyPrompt } from './detail';
import { useSections } from './documents';
import { DraftCopy, useDraft } from './forms';
import { Replies } from './list';
import { agents, archived, choices, current, isOpen, recordPath, useProjects, when, type RecordItem } from './model';
import { Agent, Art, External, Initial, ProjectPicker, ProjectRow } from './rows';
import { Status, statusOptions } from './status';
import { leave, readAgain, usePanel } from './store';

// Pull requests named anywhere on the record: its source, files, text and discussion.
const pulls = (item: RecordItem) => [...new Map([...[item.url, ...(item.attachments ?? []).map(a => a.url), item.description, ...item.comments.map(c => c.body)]
  .join('\n').matchAll(/https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)/g)].map(m => [m[0], m[1] + '#' + m[2]] as const))];
// An archived main task would take its open subtasks out of sight.
const {archive: _, ...openBuckets} = buckets;

function Fields({item}: {item: RecordItem}) {
  const {items, originals, projects, original, subtasks, parentOf} = useProjects();
  const {set: change, canEdit, canHide} = useDesk();
  const editable = canEdit(item), main = parentOf(item), sections = useSections(item.project), paper = isDocument(item.kind);
  const set = (key: string) => (value: string) => void change([item], key, value);
  const scoped = items.filter(i => i.scope === item.scope && current(i));
  // A main task comes from the same project and is never this record or one below it.
  const below = new Set(subtasks(item));
  const mains = scoped.filter(i => i.project === item.project && i !== item && i.id && !below.has(i) && !isDocument(i.kind));
  if (main && !mains.includes(main)) mains.push(main);
  const field = (name: string, node: ReactNode) => node && <div className="o-field"><small>{name}</small>{node}</div>;
  const pick = (label: string, key: 'kind' | 'plan' | 'groupTitle' | 'parentId' | 'executor' | 'bucket' | 'visibleTo', options: Record<string, string>, more = {}) => field(label, editable ?
    <Picker label={label} value={item[key] ?? ''} options={options} onChange={key === 'groupTitle' ? name => sections.file([item], name) : set(key)} {...more}/> : item[key] && <span>{options[item[key]] ?? item[key]}</span>);
  const text = (name: string, value?: ReactNode) => field(name, value && <span>{value}</span>);
  const links = new Map<string, {id: string; other?: RecordItem}>();
  for (const id of item.related ?? []) {
    const other = relatedItem(originals, id, item);
    links.set(other ? recordPath(other) : id, {id, other});
  }
  const connections = projects.filter(p => item.relatedProjects?.includes(p.id));
  return <div className="o-fields">
    {pick('Kind', 'kind', choices(kinds))}
    {pick('Plan', 'plan', {'': 'None', ...choices(scoped.flatMap(i => i.project === item.project && i.plan || []))}, {searchable: true, custom: true})}
    {paper && sections.editable && pick('Section', 'groupTitle', {'': 'No section', ...Object.fromEntries(sections.list.map(name => [name, name]))}, {searchable: true, custom: true})}
    {!paper && pick('Main task', 'parentId', {'': 'None', ...Object.fromEntries(mains.map(i => [i.id, i.title]))},
      {searchable: true, searchText: (id: string) => id, missing: item.parentId, icon: (id: string) => { const task = mains.find(i => i.id === id); return task && <Status value={task.status}/>; }})}
    {pick('Executor', 'executor', {'': 'None', ...choices(['Codex', 'Claude Code', 'Grok', ...scoped.flatMap(i => i.executor || [])])},
      {searchable: true, custom: true, icon: (name: string) => name && <Agent name={name} size={16}/>})}
    {pick('Filed in', 'bucket', item.openSubtasks ? openBuckets : buckets)}
    {canHide(item) && pick('Visible to', 'visibleTo', seers)}
    {text('Added', [item.createdAt && age(item.createdAt) + ' ago', item.creator && 'by ' + item.creator].filter(Boolean).join(' '))}
    {text('Updated', when(item.updatedAt))}{!(paper && sections.editable) && text(paper ? 'Section' : 'Topic', item.groupTitle)}{text('Area', item.area)}{text('Milestone', item.milestone)}
    {text('Labels', item.labels?.join(', '))}{text('Import note', item.reason)}
    {text('Source', item.url && <External url={item.url} title={item.id} item={item}/>)}
    {!!(links.size + connections.length) && <details><Summary>Related · {links.size + connections.length}</Summary>
      {connections.map(p => <ProjectRow project={p} key={p.id}/>)}
      {[...links].map(([href, {id, other}]) => <p key={href}>{other ? <a href={href}>{id} · {other.agentActivity && !agents ? 'Agent record' : other.title}</a> : id}</p>)}
    </details>}
    <CopyPrompt item={original ?? item}/>
  </div>;
}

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
    const article = document.querySelector('.o-panel article');
    article?.scrollTo({top: article.scrollHeight, behavior: 'smooth'});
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
        // Words that were not saved come back to the form, or wait under Recover a draft beside newer ones. A card
        // opened anew holds words this one does not see. The answer may be what was lost, so words changed since
        // are another comment.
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

// A team record in the list comes without its text and discussion; its title and fields show while those are read,
// and so does a comment just written.
function Unread({item}: {item: RecordItem}) {
  const failed = usePanel(state => state.unread);
  return <article tabIndex={-1} aria-busy={!failed}><h1>{item.title}</h1>{failed ?
    <><p role="alert">Could not load the text.</p><button type="button" className="o-chip" onClick={() => void readAgain()}>Retry</button></> :
    <div className="skeleton"><span role="status" className="sr-only">Loading text…</span>{[92,84,61].map(width => <i key={width} style={{width: width + '%'}}/>)}</div>}
    {!!item.comments.length && <div className="discussion">{item.comments.map(comment => <Comment key={comment.id} comment={comment} item={item}/>)}</div>}</article>;
}

// Text read earlier in this visit shows at once; this says when it could not be read anew.
function Stale() {
  return usePanel(state => state.unread) ? <p className="o-stale" role="alert">Could not check for newer text.<button type="button" className="o-chip" onClick={() => void readAgain()}>Retry</button></p> : null;
}

export function Card({item, children}: {item: RecordItem; children?: ReactNode}) {
  const {roster, original, projectFor, parentOf} = useProjects();
  const {patch, set: change, toNext, canEdit, backlog, isNext} = useDesk();
  const editable = canEdit(item), main = parentOf(item), paper = isDocument(item.kind);
  const set = (key: string) => (value: string) => void change([item], key, value);
  // These buttons leave the card once they did their work, so the keyboard moves on to the one that stays.
  const act = (event: MouseEvent<HTMLElement>, change: Promise<unknown>) => { void change; event.currentTarget.parentElement!.querySelector<HTMLElement>('[aria-label="More details"]')?.focus(); };
  const names = roster(item.scope), level = priorityLevel(item.priority);
  return <section className="o-task" aria-label={item.title}>
    <header><span className="o-id"><Art item={item} size={24}/><small>{item.id}{item.agentActivity && ' · Agent record'}{archived(item) && ' · Archived'}</small></span>
      {editable && (archived(item) ? <button type="button" className="o-chip" onClick={event => act(event, patch([item], {bucket: homeBucket(item.kind)}, 'Restored'))}>Restore</button> : !paper && <>
        {backlog(item) && !isNext(item) && !working(item) && <button type="button" className="o-chip" onClick={event => act(event, toNext([item]))}>Do next</button>}
        {!closed(item) && <button type="button" className="o-chip" onClick={event => act(event, patch([item], {status: 'Done'}, 'Done'))}>Mark done</button>}
      </>)}
      <Pop label="More details" trigger={<button type="button" className="o-act" aria-label="More details"><Ellipsis size={19}/></button>}><Fields item={item}/></Pop>
      <button type="button" className="o-act" aria-label="Close" onClick={() => leave(item)}><X size={19}/></button></header>
    <div className="o-props">{editable ? <>
      <ProjectPicker value={item.project} item={item} onChange={set('project')}/>
      <Picker label="Status" value={item.status} options={statusOptions(item.status)} separateAt="Backlog" icon={value => <Status value={value}/>} onChange={set('status')}/>
      <Picker label="Assignee" searchable value={item.assignee ?? ''} missing={item.assignee ? 'Outside team' : undefined} options={{'': item.assignee ? 'Nobody' : 'Assign', ...choices(names)}}
        icon={name => name && names.includes(name) && <Initial name={name} scope={item.scope}/>} onChange={set('assignee')}/>
      <Picker label="Priority" value={level ?? ''} options={{'': level ? 'None' : 'Priority', ...choices(priorities)}} onChange={set('priority')}/>
    </> : <>
      {[projectFor(item.project)?.name, !paper && item.status, item.assignee, level, 'Read only'].filter(fact => typeof fact === 'string').map(fact => <span key={fact} className="o-fact">{fact}</span>)}</>}
      {pulls(original ?? item).map(([url, title]) => <a key={url} className="o-fact" href={url} target="_blank" rel="noreferrer"><GitPullRequest size={14}/>{title}</a>)}
    </div>
    {main && <a className="o-part" href={recordPath(main)}><span>Part of {main.title}</span><ChevronRight size={14}/></a>}
    {item.shared && !item.whole ? <Unread item={item}/> : <Article item={item}/>}
    {item.shared && item.whole && <Stale/>}
    {children && <div className="o-over">{children}</div>}
    {item.question && open(item) && editable && <div className="o-foot o-talk"><p className="o-bubble">{item.question.text}</p><Replies item={item}/></div>}
    {item.readOnly && <div className="o-foot"><DraftCopy item={item} surface="composer" label="Unsaved comment"/></div>}
  </section>;
}
