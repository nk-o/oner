import { ChevronDown, Plus } from 'lucide-react';
import { Status } from './status';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { closed, contentLink, isDocument, mediaPath } from '../project-model.mjs';
import { ShareToChat } from './chat-task';
import { leave, stillMine, Tip, type Marks } from './controls';
import { Description } from './editor';
import { useDesk } from './desk';
import { DraftCopy, Edit } from './forms';
import { Glyph } from './glyphs';
import { agents, clean, Context, placePath, recordPath, useProjects, type Project, type RecordItem } from './model';
import { CommentFace, CommentTime, scroller } from './overview';
import { External, ItemRow, Private } from './rows';
import { loadMarkdown, markdownModule } from './store';
import { desktop } from './settings-desktop';

// A comment reads as it was written until the module that draws it is here, and when that cannot load.
export function CommentText({text,item}: {text:string; item:RecordItem}) {
  const host = useRef<HTMLDivElement>(null);
  const body = clean(text);
  const [ready,setReady] = useState(!!markdownModule);
  useEffect(() => { if (!ready) loadMarkdown().then(() => setReady(true),() => {}); },[ready]);
  useLayoutEffect(() => {
    if (ready) host.current!.replaceChildren(markdownModule!.reading(body,(href:string) => contentLink(href,item)));
  },[body,ready,item.scope]);
  return <div className="prose" ref={host}>{ready ? null : body}</div>;
}

/** Addresses that open elsewhere: team work on the web, where everyone in the team can open it, local work in the app that keeps it. */
export function useLinks() {
  const {cloudUrl} = useProjects();
  const to = (path: string, scope?: string) => scope && cloudUrl ? cloudUrl + path : desktop ? 'oner://open' + path : location.origin + path;
  const record = (item: RecordItem) => to(recordPath(item), item.scope);
  return {record, project: ({id, scope}: Project) => to(placePath({project: id, tab: 'today'}), scope),
    prompt: (item: RecordItem) => ['Study ' + item.id + (isDocument(item.kind) ? ' and summarize it.' : ' and start implementation.'), record(item), item.url].filter(Boolean).join('\n')};
}

export function CopyPrompt({item}: {item: RecordItem}) {
  const links = useLinks(), {copy} = useDesk();
  const label = 'Copy prompt for an agent';
  return <Tip label={label}><button type="button" className="o-round" aria-label={label} onClick={() => copy(links.prompt(item), 'Prompt copied')}><Glyph name="prompt" size={19}/></button></Tip>;
}

function Title({value,edit}: {value:string; edit:(value:string)=>void}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const node = ref.current!;
    const resize = () => { node.style.height = 'auto'; node.style.height = node.scrollHeight + 'px'; };
    const observer = new ResizeObserver(resize);
    observer.observe(node.parentElement!);
    resize();
    return () => observer.disconnect();
  },[value]);
  return <h1><textarea ref={ref} value={value} required rows={1} name="title" aria-label="Title"
    onChange={event => edit(event.target.value)} onKeyDown={event => {
      if (event.key === 'Enter' && !event.nativeEvent.isComposing && !event.ctrlKey && !event.metaKey) {
        event.preventDefault();
        document.querySelector<HTMLElement>('.body [contenteditable]')?.focus();
      }
    }}/></h1>;
}

export function Comment({comment, item, joined}: {comment: RecordItem['comments'][number]; item: RecordItem; joined?: boolean}) {
  const agent = comment.executor || comment.client;
  return <section className="comment" data-joined={joined || undefined}>
    <div className="line">{!joined && <CommentFace comment={comment} scope={item.scope}/>}
      <span className="who">
        {joined ? <span className="sr-only">{comment.author}{agent && ' · ' + agent}</span> : <><span>{comment.author}</span>{agent && <small>{agent}</small>}</>}
        <CommentTime date={comment.createdAt} joined={joined}/>
        {comment.agentActivity && <span className="note-tag">Note</span>}</span>
      {!comment.agentActivity && !isDocument(item.kind) && <span className="o-comment-actions"><ShareToChat item={item} comment={comment}/></span>}
    </div>
    <CommentText text={comment.body} item={item}/>
  </section>;
}

type Sent = {uuid:string; title:string; visibleTo:RecordItem['visibleTo']};
function AddSubtask({item}: {item: RecordItem}) {
  const {put,hold,show} = useDesk();
  const {address,drafts,workspace} = useProjects();
  // A title that was begun waits on its record.
  const begun = address(item,'subtask');
  // Words typed where only this person sees them stay private, also once the record is shown to everyone.
  const [{title,hidden},write] = useState<{title:string; hidden:boolean}>(() => {
    const {text = '',visibleTo = item.visibleTo} = drafts.read(begun)?.values ?? {};
    return {title:text,hidden:!!text && !!visibleTo};
  });
  const marked = useRef<Marks>(new Map());
  const [open,setOpen] = useState(!!title);
  const [error,setError] = useState('');
  // Titles that were not saved: the field offers them again one by one, each under the id it was sent with.
  const [lost,setLost] = useState<Sent[]>([]);
  const same = lost.find(l => l.title === title.trim());
  const visibleTo = item.visibleTo ?? (hidden ? 'me' : same?.visibleTo);
  const form = useRef<HTMLFormElement>(null);
  // Once the record is closed, the words wait in the input at the bottom.
  const key = address(undefined,'composer');
  const words = ({uuid,title,visibleTo}: Sent) => ({text:title,uuid,mode:'task',projectId:item.project,version:workspace(item.scope)?.version ?? '',visibleTo:visibleTo ?? ''});
  const keep = (sent: Sent) => { try { drafts.saveCopy(key,sent.uuid,{values:{...words(sent),tried:'1'}}); } catch {} };
  const left = useRef(() => {});
  left.current = () => lost.forEach(keep);
  useEffect(() => () => left.current(),[]);
  useEffect(() => { try { drafts.save(begun,title && !lost.some(l => l.title === title) ? {values:{text:title,...(visibleTo && {visibleTo})}} : null); } catch {} },[title,lost,visibleTo]);
  if (!open) return <button type="button" className="add-subtask" disabled={!item.id} onClick={() => setOpen(true)}>
    <Plus size={18}/>Add a subtask</button>;
  return <form ref={form} className="subtask-form" onSubmit={async event => {
    event.preventDefault();
    if (!title.trim()) return;
    const sent = {uuid:same?.uuid ?? crypto.randomUUID(),title:title.trim(),visibleTo};
    const rest = lost.filter(l => l !== same);
    setLost(rest);
    leave(marked.current,title,!!visibleTo);
    write({title:rest[0]?.title ?? '',hidden:!!rest[0]?.visibleTo});
    try { await hold(key,words(sent),() => put({...sent,project:item.project,kind:'task',parentId:item.id})); }
    catch (problem) {
      const {message} = problem as Error;
      setLost(list => [...list,sent]);
      write(typed => typed.title ? typed : {title:sent.title,hidden:!!sent.visibleTo});
      setError(message);
      if (form.current) return;
      keep(sent);
      show({text:'“' + sent.title + '” was not saved. ' + message,alert:true});
    }
  }}>
    <Status value="To do"/>
    <input autoFocus={!title} aria-label="New subtask" placeholder="Subtask title, Enter to add another" value={title}
      onChange={event => {
        // While it is typed, a title can match a refused one it only starts with.
        const mine = !!item.visibleTo || hidden;
        leave(marked.current,title,!!visibleTo);
        write({title:event.target.value,hidden:stillMine(marked.current,event,mine)});
      }} onKeyDown={event => { if (event.key === 'Escape') { setOpen(false); write({title:'',hidden:false}); setLost([]); } }}/>
    {visibleTo && <Private/>}
    <button type="submit" className="primary" disabled={!title.trim()}>Add</button>
    {!!lost.length && <p role="alert">{lost.map(l => '“' + l.title + '”').join(', ')} {lost.length > 1 ? 'were' : 'was'} not saved. {error}</p>}
  </form>;
}

// Open subtasks first and only a few of them, so a long breakdown does not push the discussion away.
function Subtasks({item}: {item: RecordItem}) {
  const ctx = useProjects();
  const [more,setMore] = useState(false);
  const [finished,setFinished] = useState(false);
  if (isDocument(item.kind)) return null;
  const children = ctx.items.filter(i => ctx.parentOf(i) === item);
  const editable = !item.readOnly;
  if (!children.length && !editable) return null;
  const all = ctx.subtasks(item);
  const open = children.filter(i => !closed(i)), done = children.filter(closed);
  const shown = more ? open : open.slice(0,5);
  // Rows here sit under their main task, so they do not repeat "Part of".
  const local = {...ctx, parentOf: () => undefined};
  // One root for both states, so the add form stays open when the first subtask arrives.
  return <section className={children.length ? 'subtask-list' : 'subtask-list empty'}>
    {!!children.length && <h2>Subtasks<small>{all.filter(closed).length} of {all.length} done</small></h2>}
    <Context.Provider value={local}>
      {!!children.length && <div className="list">{shown.map(i => <ItemRow key={i.uuid} item={i} folded/>)}</div>}
      {open.length > shown.length && <button type="button" className="fold" onClick={() => setMore(true)}>Show {open.length - shown.length} more</button>}
      {editable && <AddSubtask item={item}/>}
      {!!done.length && <button type="button" className="fold" aria-expanded={finished} onClick={() => setFinished(!finished)}>
        {done.length} done<ChevronDown size={14}/></button>}
      {finished && <div className="list">{done.map(i => <ItemRow key={i.uuid} item={i} folded/>)}</div>}
    </Context.Provider>
  </section>;
}

export function Article({item, hidden}: {item: RecordItem; hidden: boolean}) {
  const {original} = useProjects();
  const paper = isDocument(item.kind);
  const discussion = useRef<HTMLDivElement>(null);
  const follow = useRef(location.hash === '#discussion');
  // Notes open in place: a new address would rebuild the page and lose the reader's place.
  const [notes, setNotes] = useState(false);
  const comments = notes && original ? original.comments : item.comments;
  const ready = () => {
    if (follow.current && !document.querySelector('article .recovery[data-dirty]')) discussion.current?.scrollIntoView();
  };
  useEffect(() => {
    const page = scroller();
    if (!paper || !page) return;
    const scroll = () => { if (discussion.current) follow.current = discussion.current.getBoundingClientRect().top < page.getBoundingClientRect().bottom; };
    page.addEventListener('scroll', scroll);
    return () => page.removeEventListener('scroll', scroll);
  }, [paper]);
  // A closed dialog or menu gives the keyboard back to the first control inside what had it, here the title, unless the text itself is a stop.
  return <article tabIndex={0} hidden={hidden} {...!paper && {id: 'task-text', role: 'tabpanel', 'aria-labelledby': 'task-tab'}}>
    {item.readOnly ? <><DraftCopy item={item} surface="Save changes" label="Unsaved record text"/>
      <h1>{item.title}</h1><Description ready={ready} value={item.description} item={item}/></> :
      <Edit item={item} label="Save changes" fields={{title:item.title,description:item.description}}>{(values,edit,busy) => <>
        <Title value={values.title} edit={value => edit('title',value)}/>
        <Description ready={ready} busy={busy} item={item} value={values.description} onChange={value => edit('description',value)}/>
      </>}</Edit>}
    {!item.readOnly && <div className="editor-actions"/>}
    <Subtasks item={item}/>
    {!!item.attachments?.length && <h2>Materials</h2>}
    {item.attachments?.map(({localFile,url,title,mediaScope},i) => {
      const src = mediaPath(item,localFile,mediaScope);
      return <figure key={i}>
        {src && (/\.(mp4|mov|webm)$/.test(src) ? <video controls src={src} preload="metadata" aria-label={title}/> :
          <img src={src} loading="lazy" alt={title}/>)}
        <External url={url} title={title} item={item}/>
      </figure>;
    })}
    {paper && <><h2>Discussion{!agents && original?.comments.some(c => c.agentActivity) &&
      <button type="button" className="more" aria-expanded={notes} onClick={() => setNotes(!notes)}>
        {notes ? 'Hide agent notes' : 'Show agent notes'}</button>}</h2>
    <div className="discussion" id="discussion" ref={discussion}>{comments.map((comment,i) => <Comment key={i} comment={comment} item={item}/>)}</div></>}
  </article>;
}
