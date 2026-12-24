import { ChevronDown } from 'lucide-react';
import { Status } from './status';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { closed, contentLink, isDocument, mediaPath } from '../project-model.mjs';
import { bareLink } from './link';
import { Description } from './editor';
import { useDesk } from './desk';
import { DraftCopy, Edit } from './forms';
import { agents, clean, Context, placePath, recordPath, useProjects, when, type Project, type RecordItem } from './model';
import { Agent, External, Initial, ItemRow } from './rows';
import { desktop } from './settings-desktop';

function TextBlock({text,item}: {text:string; item:RecordItem}) {
  return <div className="prose">{clean(text).split('\n').map((line,i) => {
    const heading = /^#{1,6}\s+/.exec(line);
    const Tag = heading ? 'h3' : 'p';
    const content = line.slice(heading?.[0].length || 0);
    const parts: ReactNode[] = [];
    let at = 0;
    for (const m of content.matchAll(/!?\[([^\]\n]*)\]\(((?:https?:\/\/|\/project-media\/|\/files\/|\/project\/|\/(?:local\/)?(?:task|doc)\/)[^)\s]+|\/projects(?:[?#](?:[^\s()]|\([^)]*\))+)?)\)|https?:\/\/[^\s<>]+|(?<![\w~/-])(?:\/project-media\/[^\s<>]+|\/projects(?:[?#][^\s<>]+)?(?![\w/-]|\.[\w/-]))|\*\*([^*]+)\*\*|\x60([^\x60]+)\x60/g)) {
      parts.push(content.slice(at,m.index));
      if (m[3]) parts.push(<strong key={at}>{m[3]}</strong>);
      else if (m[4]) parts.push(<code key={at}>{m[4]}</code>);
      else {
        const raw = m[2] || bareLink(m[0]);
        const href = contentLink(raw,item);
        const image = m[0].startsWith('!') && href?.startsWith('/project-media/') && /\.(png|jpg|webp|gif)(?:[?#]|$)/.test(href);
        parts.push(!href ? m[0] : image ? <img key={at} src={href} alt={m[1]} loading="lazy"/> :
          <a key={at} href={href} target="_blank" rel="noreferrer">{m[1] || href}</a>);
        if (!m[2] && href) parts.push(m[0].slice(raw.length));
      }
      at = m.index + m[0].length;
    }
    return <Tag key={i}>{parts}{content.slice(at)}</Tag>;
  })}</div>;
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
  const links = useLinks();
  const [copied,setCopied] = useState(false);
  const [manual,setManual] = useState('');
  return <div className="copy">
    <button type="button" onClick={async () => {
      const text = links.prompt(item);
      try { await navigator.clipboard.writeText(text); setCopied(true); setManual(''); }
      catch { setManual(text); }
    }}>Copy prompt</button>
    {manual ? <label>Select and copy the prompt<textarea aria-label="Copy manually" readOnly value={manual}
      autoFocus onFocus={event => event.currentTarget.select()}/></label> : copied && <span role="status">Copied</span>}
  </div>;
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

export function Comment({comment,item}: {comment: RecordItem['comments'][number]; item: RecordItem}) {
  // An agent writes under the person's name; its logo and model show who wrote it, the person for whom.
  const agent = comment.client && (comment.executor || comment.client);
  return <section className="comment">
    <div className="line">{agent ? <><span className="model-face"><Agent name={agent} size={15}/></span>
      <span className="who">{agent}<small>for {comment.author}</small></span></> :
      <><Initial name={comment.author} scope={item.scope}/><span>{comment.author}</span></>}
      <small>{when(comment.createdAt)}</small>{comment.agentActivity && <span className="note-tag">Note</span>}</div>
    <TextBlock text={comment.body} item={item}/>
  </section>;
}

function AddSubtask({item,first}: {item: RecordItem; first: boolean}) {
  const {put,hold,show} = useDesk();
  const {address,drafts,workspace} = useProjects();
  const [open,setOpen] = useState(false);
  const [title,setTitle] = useState('');
  const [error,setError] = useState('');
  // Titles that were not saved: the field offers them again one by one, each under the id it was sent with.
  const [lost,setLost] = useState<{uuid:string; title:string}[]>([]);
  const form = useRef<HTMLFormElement>(null);
  // Once the card is gone, the words wait in the input at the bottom.
  const key = address(undefined,'composer');
  const words = ({uuid,title}: {uuid:string; title:string}) => ({text:title,uuid,mode:'task',projectId:item.project,version:workspace(item.scope)?.version ?? ''});
  const keep = (sent: {uuid:string; title:string}) => { try { drafts.saveCopy(key,sent.uuid,{values:{...words(sent),tried:'1'}}); } catch {} };
  const left = useRef(() => {});
  left.current = () => lost.forEach(keep);
  useEffect(() => () => left.current(),[]);
  if (!open) return <button type="button" className="add-subtask" disabled={!item.id} onClick={() => setOpen(true)}>
    <span aria-hidden="true">+</span>{first ? 'Add a subtask' : 'Add subtask'}</button>;
  return <form ref={form} className="subtask-form" onSubmit={async event => {
    event.preventDefault();
    if (!title.trim()) return;
    const sent = lost.find(l => l.title === title.trim()) ?? {uuid:crypto.randomUUID(),title:title.trim()};
    const rest = lost.filter(l => l !== sent);
    setLost(rest);
    setTitle(rest[0]?.title ?? '');
    try { await hold(key,words(sent),() => put({...sent,project:item.project,kind:'task',parentId:item.id})); }
    catch (problem) {
      const {message} = problem as Error;
      setLost(list => [...list,sent]);
      setTitle(typed => typed || sent.title);
      setError(message);
      if (form.current) return;
      keep(sent);
      show({text:'“' + sent.title + '” was not saved. ' + message,alert:true});
    }
  }}>
    <Status value="To do"/>
    <input autoFocus aria-label="New subtask" placeholder="Subtask title, Enter to add another" value={title}
      onChange={event => setTitle(event.target.value)} onKeyDown={event => { if (event.key === 'Escape') { setOpen(false); setTitle(''); setLost([]); } }}/>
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
      {editable && <AddSubtask item={item} first={!children.length}/>}
      {!!done.length && <button type="button" className="fold" aria-expanded={finished} onClick={() => setFinished(!finished)}>
        {done.length} done<ChevronDown size={14}/></button>}
      {finished && <div className="list">{done.map(i => <ItemRow key={i.uuid} item={i} folded/>)}</div>}
    </Context.Provider>
  </section>;
}

export function Article({item}: {item: RecordItem}) {
  const {original} = useProjects();
  const discussion = useRef<HTMLDivElement>(null);
  const follow = useRef(location.hash === '#discussion');
  // Notes open in place: a new address would rebuild the page and lose the reader's place.
  const [notes, setNotes] = useState(false);
  const comments = notes && original ? original.comments : item.comments;
  const ready = () => {
    if (follow.current && !document.querySelector('article .recovery[data-dirty]')) discussion.current?.scrollIntoView();
  };
  return <article tabIndex={-1} onScroll={event => {
    if (discussion.current) follow.current = discussion.current.getBoundingClientRect().top < event.currentTarget.getBoundingClientRect().bottom;
  }}>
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
    <h2>Discussion{!agents && original?.comments.some(c => c.agentActivity) &&
      <button type="button" className="more" aria-expanded={notes} onClick={() => setNotes(!notes)}>
        {notes ? 'Hide agent notes' : 'Show agent notes'}</button>}</h2>
    <div className="discussion" id="discussion" ref={discussion}>{comments.map((comment,i) => <Comment key={i} comment={comment} item={item}/>)}</div>
  </article>;
}
