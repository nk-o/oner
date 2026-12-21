import { ChevronDown, ChevronRight } from 'lucide-react';
import { Status, statusOptions } from './status';
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { buckets, closed, contentLink, homeBucket, isDocument, kinds, mediaPath, priorities, priorityLevel, relatedItem } from '../project-model.mjs';
import { bareLink } from './link';
import { Picker, Summary } from './controls';
import { Description } from './editor';
import { DraftCopy, Edit } from './forms';
import { agents, archived, cap, choices, clean, completed, Context, current, path, recordPath, useProjects, when, type RecordItem } from './model';
import { Agent, External, Initial, ItemRow, Kind, Mark, ProjectPicker, ProjectRow } from './rows';

function TextBlock({text,item}: {text:string; item:RecordItem}) {
  return <div className="prose">{clean(text).split('\n').map((line,i) => {
    const heading = /^#{1,6}\s+/.exec(line);
    const Tag = heading ? 'h3' : 'p';
    const content = line.slice(heading?.[0].length || 0);
    const parts: ReactNode[] = [];
    let at = 0;
    for (const m of content.matchAll(/!?\[([^\]\n]*)\]\(((?:https?:\/\/|\/project-media\/)[^)\s]+|\/projects(?:[?#](?:[^\s()]|\([^)]*\))+)?)\)|https?:\/\/[^\s<>]+|(?<![\w~/-])(?:\/project-media\/[^\s<>]+|\/projects(?:[?#][^\s<>]+)?(?![\w/-]|\.[\w/-]))|\*\*([^*]+)\*\*|\x60([^\x60]+)\x60/g)) {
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

function CopyPrompt({item}: {item: RecordItem}) {
  const [copied,setCopied] = useState(false);
  const [manual,setManual] = useState('');
  return <div className="copy">
    <button type="button" onClick={async () => {
      const instruction = 'Study ' + item.id + (isDocument(item.kind) ? ' and summarize it.' : ' and start implementation.');
      const text = [instruction, new URL(recordPath(item),location.origin).href, item.url].filter(Boolean).join('\n');
      try { await navigator.clipboard.writeText(text); setCopied(true); setManual(''); }
      catch { setManual(text); }
    }}>Copy prompt</button>
    {manual ? <label>Select and copy the prompt<textarea aria-label="Copy manually" readOnly value={manual}
      autoFocus onFocus={event => event.currentTarget.select()}/></label> : copied && <span role="status">Copied</span>}
  </div>;
}

const labels = {status:'Status',assignee:'Assignee',executor:'Executor',project:'Project',bucket:'Filed in',kind:'Kind',plan:'Plan',priority:'Priority',parentId:'Main task'};
type Key = keyof typeof labels;
// An archived main task would take its open subtasks out of sight.
const {archive,...openBuckets} = buckets;

// Pull requests named anywhere on the record: its source, files, text and discussion.
const pulls = (item: RecordItem) => [...new Set([item.url, ...(item.attachments ?? []).map(a => a.url), item.description, ...item.comments.map(c => c.body)]
  .join('\n').matchAll(/https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)/g))].map(m => ({url: m[0], title: m[1] + '#' + m[2]}))
  .filter((pr,i,list) => list.findIndex(other => other.url === pr.url) === i);

export function Properties({item}: {item: RecordItem}) {
  const {roster,workspaceLabel,items,projects,projectFor,originals,original,subtasks,parentOf} = useProjects();
  const names = roster(item.scope);
  const scoped = items.filter(i => i.scope === item.scope && current(i));
  const executors = ['Codex','Claude Code','Grok',...scoped.flatMap(i => i.executor || [])];
  const plans = scoped.flatMap(i => i.project === item.project && i.plan || []);
  // A main task comes from the same project and is never this record or one below it.
  const below = new Set(subtasks(item));
  const main = parentOf(item);
  const mains: RecordItem[] = scoped.filter(i => i.project === item.project && i !== item && !below.has(i) && !closed(i) && !isDocument(i.kind));
  if (main && !mains.includes(main)) mains.push(main);
  const options = {
    status:statusOptions(item.status),assignee:{'':'Unassigned',...Object.fromEntries(names.map(name => [name,name]))},
    executor:{'':'None',...choices(executors)},bucket:item.openSubtasks ? openBuckets : buckets,kind:choices(kinds),plan:{'':'None',...choices(plans)},
    priority:{'':'None',...choices(priorities)},parentId:{'':'None',...Object.fromEntries(mains.map(i => [i.id,i.title]))},
  };
  const keys = Object.keys(labels) as Key[];
  const fields = Object.fromEntries(keys.map(key => [key,(key === 'priority' ? priorityLevel(item.priority) : item[key]) ?? '']));
  const teamName = workspaceLabel(item.scope);
  const extra: Record<string,ReactNode> = {Topic:item.groupTitle,Area:item.area,Milestone:item.milestone,Labels:item.labels?.join(', '),
    Creator:item.creator,Updated:when(item.updatedAt),'Import note':item.reason};
  if (item.assignee && !names.includes(item.assignee)) extra['Original assignee'] = item.assignee;
  if (item.url) extra.Source = <External url={item.url} title={item.id} item={item}/>;
  // The main task and subtasks have their own places, so Related keeps the rest.
  const links = new Map<string,{id:string; other?:RecordItem}>();
  for (const id of item.related ?? []) {
    const other = relatedItem(originals,id,item);
    links.set(other ? recordPath(other) : id,{id,other});
  }
  // Agents name their pull requests in hidden notes; the person still needs the links.
  const requests = pulls(original ?? item);
  const connections = projects.filter(p => item.relatedProjects?.includes(p.id));
  const field = (key: Key, node: ReactNode) => <div key={key} className="field"><small>{labels[key]}</small>{node}</div>;
  return <>
    <div className="identity"><Kind item={item} size={42}/><strong>{cap(item.kind)} · {item.id}</strong>
      <small>{item.readOnly ? [teamName, 'Read only'].filter(Boolean).join(' · ') :
        item.shared ? 'Shared with ' + (teamName ?? 'your team') : 'Edits stay on this device'}</small>
    </div>
    {item.readOnly ? <>
      <div className="quick"><CopyPrompt item={item}/></div>
      <DraftCopy item={item} surface="Save details" label="Unsaved details"/>
      <div className="sheet">{keys.map(key => field(key, key === 'project' ? projectFor(item.project)?.name :
        key === 'status' ? <span className="status"><Status value={item.status}/>{item.status}</span> :
        key === 'bucket' ? buckets[item.bucket as keyof typeof buckets] :
        key === 'kind' ? cap(item.kind) : key === 'priority' ? priorityLevel(item.priority) ?? 'None' : key === 'executor' && item.executor ? <span className="status"><Agent name={item.executor} size={16}/>{item.executor}</span> :
        key === 'parentId' ? main ? <a href={recordPath(main)}>{main.title}</a> : 'None' :
        item[key] || (key === 'assignee' ? 'Unassigned' : 'None')))}</div>
    </> : <Edit item={item} fields={fields} label="Save details">{(values,edit,dirty) => <>
      <div className="quick">
        {['In progress','Paused'].includes(values.status) && <button type="button" disabled={dirty}
          onClick={() => edit('status',values.status === 'Paused' ? 'In progress' : 'Paused',true)}>
          {values.status === 'Paused' ? 'Continue' : 'Pause'}
        </button>}
        {archived(item) && values.bucket === 'archive' && <button type="button" disabled={dirty}
          onClick={() => edit('bucket',homeBucket(item.kind),true)}>Restore</button>}
        <CopyPrompt item={item}/>
      </div>
      <div className="sheet">{keys.map(key => field(key, key === 'project' ?
        <ProjectPicker value={values.project} item={item} onChange={value => edit(key,value)}/> :
        <Picker label={labels[key]} value={values[key]} options={options[key]}
          separateAt={key === 'status' ? 'Backlog' : undefined}
          onChange={value => edit(key,value)}
          searchable={['assignee','executor','plan','parentId'].includes(key)} custom={['executor','plan'].includes(key)}
          searchText={key === 'parentId' ? id => id : undefined}
          missing={key === 'assignee' ? 'Outside team' : key === 'parentId' ? values.parentId : undefined}
          icon={key === 'assignee' ? name => name && names.includes(name) && <Initial name={name} scope={item.scope}/> :
            key === 'status' ? value => <Status value={value}/> :
            key === 'parentId' ? id => { const task = mains.find(i => i.id === id); return task && <Status value={task.status}/>; } :
            key === 'executor' ? value => value && <Agent name={value} size={16}/> : undefined}/>))}</div>
    </>}</Edit>}
    {Object.values(extra).some(Boolean) && <details><Summary>Source and details</Summary>
      {Object.entries(extra).map(([key,value]) => value && <div key={key} className="field"><small>{key}</small>{value}</div>)}
    </details>}
    {!!(links.size + connections.length) && <details><Summary>Related · {links.size + connections.length}</Summary>
      {connections.map(p => <ProjectRow project={p} key={p.id}/>)}
      {[...links].map(([href,{id,other}]) => <p key={href}>{other ?
        <a href={href}>{id} · {other.agentActivity && !agents ? 'Agent record' : other.title}</a> : id}</p>)}
    </details>}
    {!!requests.length && <div className="sheet links"><div className="field"><small>Pull requests</small><div>
      {requests.map(pr => <a key={pr.url} href={pr.url} target="_blank" rel="noreferrer">{pr.title}</a>)}
    </div></div></div>}
  </>;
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

function AddSubtask({item,first}: {item: RecordItem; first: boolean}) {
  const {save} = useProjects();
  const [open,setOpen] = useState(false);
  const [title,setTitle] = useState('');
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  if (!open) return <button type="button" className="add-subtask" onClick={() => setOpen(true)}>
    <span aria-hidden="true">+</span>{first ? 'Add a subtask' : 'Add subtask'}</button>;
  return <form className="subtask-form" onSubmit={async event => {
    event.preventDefault();
    if (busy || !title.trim()) return;
    setBusy(true);
    setError('');
    try {
      await save({action:'create',uuid:crypto.randomUUID(),project:item.project,kind:'task',title:title.trim(),description:'',parentId:item.id},item);
      setTitle('');
    } catch (problem) { setError((problem as Error).message); }
    setBusy(false);
  }}>
    <Status value="To do"/>
    <input autoFocus aria-label="New subtask" placeholder="Subtask title, Enter to add another" value={title} readOnly={busy}
      onChange={event => setTitle(event.target.value)} onKeyDown={event => { if (event.key === 'Escape') { setOpen(false); setTitle(''); setError(''); } }}/>
    <button type="submit" className="primary" disabled={busy || !title.trim()}>Add</button>
    {error && <p role="alert">{error}</p>}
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
  const {projectFor,projectLabel,original,parentOf} = useProjects();
  const main = parentOf(item);
  const project = projectFor(item.project);
  const discussion = useRef<HTMLDivElement>(null);
  const follow = useRef(location.hash === '#discussion');
  // Notes open in place: a new address would rebuild the page and lose the reader's place.
  const [notes, setNotes] = useState(false);
  const comments = notes && original ? original.comments : item.comments;
  const ready = () => {
    if (follow.current && !document.querySelector('article .recovery[data-dirty]')) discussion.current?.scrollIntoView();
  };
  return <article onScroll={event => {
    if (discussion.current) follow.current = discussion.current.getBoundingClientRect().top < event.currentTarget.getBoundingClientRect().bottom;
  }}>
    <div className="crumbs"><a href={path({project:item.project,bucket:completed(item) ? 'completed' : item.bucket})}><Mark id={item.project}/>
      <span>{project ? projectLabel(project) : 'Unavailable project'}</span></a>
      {main && <><ChevronRight size={14}/><a href={recordPath(main)}><span>{main.title}</span></a></>}
      <ChevronRight size={14}/><span>{item.id}{item.agentActivity && ' · Agent record'}{archived(item) && ' · Archived'}</span><div className="editor-actions"/></div>
    {item.readOnly ? <><DraftCopy item={item} surface="Save changes" label="Unsaved record text"/>
      <h1>{item.title}</h1><Description ready={ready} value={item.description} item={item}/></> :
      <Edit item={item} label="Save changes" fields={{title:item.title,description:item.description}}>{(values,edit,dirty,busy) => <>
        <Title value={values.title} edit={value => edit('title',value)}/>
        <Description ready={ready} busy={busy} item={item} value={values.description} onChange={value => edit('description',value)}/>
      </>}</Edit>}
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
    <div className="discussion" id="discussion" ref={discussion}>{comments.map((comment,i) => {
      // An agent writes under the person's name; its logo and model show who wrote it, the person for whom.
      const agent = comment.client && (comment.executor || comment.client);
      return <section key={i} className="comment">
        <div className="line">{agent ? <><span className="model-face"><Agent name={agent} size={15}/></span>
          <span className="who">{agent}<small>for {comment.author}</small></span></> :
          <><Initial name={comment.author} scope={item.scope}/><span>{comment.author}</span></>}
          <small>{when(comment.createdAt)}</small>{comment.agentActivity && <span className="note-tag">Note</span>}</div>
        <TextBlock text={comment.body} item={item}/>
      </section>;
    })}</div>
  </article>;
}
