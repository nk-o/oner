import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { buckets, contentLink, isDocument, kinds, mediaPath, relatedItem, statuses } from '../project-model.mjs';
import { bareLink } from './link';
import { Picker } from './controls';
import { DraftCopy, Edit } from './forms';
import { agents, cap, choices, clean, current, path, peopleScope, projectLabel, recordPath, useProjects, when, type RecordItem } from './model';
import { External, Initial, Kind, Mark, ProjectPicker, ProjectRow, Status } from './rows';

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

const labels = {status:'Status',assignee:'Assignee',executor:'Executor',project:'Project',bucket:'Filed in',kind:'Kind',plan:'Plan'};
type Key = keyof typeof labels;

export function Properties({item}: {item: RecordItem}) {
  const {roster,workspace,items,projects,projectFor,originals} = useProjects();
  const names = roster(peopleScope(item));
  const scoped = items.filter(i => i.scope === item.scope && current(i));
  const executors = ['Codex','Claude Code','Grok',...scoped.flatMap(i => i.executor || [])];
  const plans = scoped.flatMap(i => i.project === item.project && i.plan || []);
  const options = {
    status:choices([item.status,...statuses]),assignee:{'':'Unassigned',...Object.fromEntries(names.map(name => [name,name]))},
    executor:{'':'None',...choices(executors)},bucket:buckets,kind:choices(kinds),plan:{'':'None',...choices(plans)},
  };
  const keys = Object.keys(labels) as Key[];
  const fields = Object.fromEntries(keys.map(key => [key,item[key] ?? '']));
  const scope = workspace(item.scope)?.name || 'workspace';
  const extra: Record<string,ReactNode> = {Topic:item.groupTitle,Area:item.area,Milestone:item.milestone,Labels:item.labels?.join(', '),
    Creator:item.creator,Updated:when(item.updatedAt),'Import note':item.reason};
  if (item.assignee && !names.includes(item.assignee)) extra['Original assignee'] = item.assignee;
  if (item.url) extra.Source = <External url={item.url} title={item.id} item={item}/>;
  const links = new Map<string,{id:string; other?:RecordItem}>();
  for (const id of [item.parentId,...(item.related ?? [])]) {
    if (!id) continue;
    const other = relatedItem(originals,id,item);
    links.set(other ? recordPath(other) : id,{id,other});
  }
  for (const child of originals) {
    if (child.parentId === item.id && child.scope === item.scope && relatedItem(originals,child.parentId,child)?.uuid === item.uuid) {
      links.set(recordPath(child),{id:child.id,other:child});
    }
  }
  const connections = projects.filter(p => item.relatedProjects?.includes(p.id));
  const field = (key: Key, node: ReactNode) => <div key={key} className="field"><small>{labels[key]}</small>{node}</div>;
  return <>
    <div className="identity"><Kind kind={item.kind} size={42}/><strong>{cap(item.kind)} · {item.id}</strong>
      <small>{item.readOnly ? scope + ' · Read only' : item.shared ? 'Shared with ' + scope : 'Edits stay on this device'}</small>
    </div>
    {item.readOnly ? <>
      <div className="quick"><CopyPrompt item={item}/></div>
      <DraftCopy item={item} surface="Save details" label="Unsaved details"/>
      <div className="sheet">{keys.map(key => field(key, key === 'project' ? projectFor(item.project)?.name :
        key === 'status' ? <span className="status"><Status value={item.status}/>{item.status}</span> :
        key === 'bucket' ? buckets[item.bucket as keyof typeof buckets] :
        key === 'kind' ? cap(item.kind) : item[key] || (key === 'assignee' ? 'Unassigned' : 'None')))}</div>
    </> : <Edit item={item} fields={fields} label="Save details">{(values,edit,dirty) => <>
      <div className="quick">
        {['In progress','Paused'].includes(item.status) && <button type="button" disabled={dirty}
          onClick={() => edit('status',item.status === 'Paused' ? 'In progress' : 'Paused',true)}>
          {item.status === 'Paused' ? 'Continue' : 'Pause'}
        </button>}
        <CopyPrompt item={item}/>
      </div>
      <div className="sheet">{keys.map(key => field(key, key === 'project' ?
        <ProjectPicker value={values.project} item={item} onChange={value => edit(key,value)}/> :
        <Picker label={labels[key]} value={values[key]} options={options[key]} onChange={value => edit(key,value)}
          searchable={['assignee','executor','plan'].includes(key)} custom={['executor','plan'].includes(key)}
          missing={key === 'assignee' ? 'Outside team' : undefined}
          icon={key === 'assignee' ? name => name && names.includes(name) && <Initial name={name}/> :
            key === 'status' ? value => <Status value={value}/> : undefined}/>))}</div>
    </>}</Edit>}
    {Object.values(extra).some(Boolean) && <details><summary>Source and details</summary>
      {Object.entries(extra).map(([key,value]) => value && <div key={key} className="field"><small>{key}</small>{value}</div>)}
    </details>}
    {!!(links.size + connections.length) && <details><summary>Related · {links.size + connections.length}</summary>
      {connections.map(p => <ProjectRow project={p} key={p.id}/>)}
      {[...links].map(([href,{id,other}]) => <p key={href}>{other ?
        <a href={href}>{id} · {other.agentActivity && !agents ? 'Agent record' : other.title}</a> : id}</p>)}
    </details>}
  </>;
}

function Description({item,value,onChange,ready}: {item:RecordItem; value:string; onChange?:(value:string)=>void; ready:()=>void}) {
  const host = useRef<HTMLDivElement>(null);
  const editor = useRef<ReturnType<typeof import('./markdown.js').markdown> | null>(null);
  const active = useRef({value,onChange});
  const [failed,setFailed] = useState(false);
  useLayoutEffect(() => {
    let disposed = false;
    import('./markdown.js').then(({markdown}) => {
      if (disposed) return;
      editor.current = markdown(host.current, active.current.value, (text:string) => {
        active.current.value = text;
        active.current.onChange?.(text);
      }, (href:string) => contentLink(href,item));
      if (!onChange) editor.current.setEditable(false,false);
    }).catch(() => { if (!disposed) setFailed(true); }).finally(() => { if (!disposed) ready(); });
    return () => { disposed = true; editor.current?.destroy(); editor.current = null; };
  },[item.readOnly,item.scope,item.uuid]);
  useLayoutEffect(() => {
    if (value !== active.current.value) editor.current?.setSource(value);
    active.current = {value,onChange};
  });
  return <>
    <input name="description" type="hidden" value={value}/>
    <div className="body" ref={host}/>
    {failed && <p role="alert">Could not load the editor. <a href={location.href}>Reload</a></p>}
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

export function Article({item}: {item: RecordItem}) {
  const {projectFor,original} = useProjects();
  const project = projectFor(item.project);
  const discussion = useRef<HTMLDivElement>(null);
  const follow = useRef(location.hash === '#discussion');
  const ready = () => {
    if (follow.current && !document.querySelector('article .recovery[data-dirty]')) discussion.current?.scrollIntoView();
  };
  return <article onScroll={event => {
    if (discussion.current) follow.current = discussion.current.getBoundingClientRect().top < event.currentTarget.getBoundingClientRect().bottom;
  }}>
    <div className="crumbs"><a href={path({project:item.project,bucket:item.bucket})}><Mark id={item.project}/>
      <span>{project ? projectLabel(project) : 'Unavailable project'}</span></a>
      <span>› {item.id}{item.agentActivity && ' · Agent record'}</span></div>
    {item.teamCopy ? <a href={recordPath(item,true)}>Open team version</a> :
      item.localCopy ? <a href={recordPath(item,false)}>Open local version</a> : null}
    {item.readOnly ? <><DraftCopy item={item} surface="Save changes" label="Unsaved record text"/>
      <h1>{item.title}</h1><Description ready={ready} value={item.description} item={item}/></> :
      <Edit item={item} label="Save changes" fields={{title:item.title,description:item.description}}>{(values,edit) => <>
        <Title value={values.title} edit={value => edit('title',value)}/>
        <Description ready={ready} item={item} value={values.description} onChange={value => edit('description',value)}/>
      </>}</Edit>}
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
      <a href={recordPath(item) + '&agents=1'}>Show agent comments</a>}</h2>
    <div className="discussion" id="discussion" ref={discussion}>{item.comments.map((comment,i) => <section key={i} className="comment">
      <div className="line"><Initial name={comment.author}/>{comment.author}<small>{when(comment.createdAt)}</small>
        {comment.agentActivity && <small>Agent</small>}</div>
      <TextBlock text={comment.body} item={item}/>
    </section>)}</div>
  </article>;
}
