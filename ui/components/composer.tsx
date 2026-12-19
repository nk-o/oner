import { ArrowUp } from 'lucide-react';
import { Icon } from './icons';
import { useLayoutEffect, useRef, useState } from 'react';
import { composerDraftVersion, kinds, sharedDestination } from '../project-model.mjs';
import { Picker } from './controls';
import { DraftCopy, useDraft } from './forms';
import { ProjectPicker } from './rows';
import { choices, clean, current, params, recordPath, useProjects } from './model';
import { navigate } from './store';

// The project a new record from Home went to last, on this device.
const lastProject = 'oner:composer-project';
// Storage can be off or full; then Home asks again instead of failing.
function remembered(next?: string) {
  try {
    if (next === undefined) return localStorage.getItem(lastProject);
    localStorage.setItem(lastProject,next);
  } catch {}
  return null;
}

function Answers({text,project,close}: {text:string; project:string; close:()=>void}) {
  const {item,items,roster,projectFor} = useProjects();
  const words = text.toLowerCase().match(/[\p{L}\d]+/gu) || [];
  const terms = words.filter(w => w.length > 1 && !['what','how','the','are','who','is','was','where','when','about','does','did','for','что','как','где','кто'].includes(w));
  const rows = item ? [item] : project ? items.filter(i => i.project === project) : items;
  const exact = rows.filter(i => i.id.toLowerCase() === text.toLowerCase());
  const hits = (exact.length ? exact : rows).flatMap(i => {
    const facts = [i.id, i.status, i.assignee && roster(i.scope).includes(i.assignee) && i.assignee, i.executor, i.plan, i.groupTitle].filter(Boolean).join(' · ');
    const lines = [i.title,facts,...[i.description,...i.comments.map(c => c.body)].flatMap(t => clean(t).split('\n'))];
    let best = {line:i.title,score:0};
    for (const line of lines) {
      const lower = line.toLowerCase();
      const score = terms.filter(w => lower.includes(w)).length;
      if (score > best.score) best = {line,score};
    }
    return best.score || item || !terms.length || exact.length ? [{i,facts,...best}] : [];
  }).sort((a,b) => Number(current(b.i)) - Number(current(a.i)) || b.score - a.score).slice(0,4);
  return <div id="answer" aria-live="polite">
    <div className="line"><small>{item?.id ?? projectFor(project)?.name ?? 'All projects'}</small><button onClick={close}>Close</button></div>
    {hits.map(({i,facts,line}) => <div key={recordPath(i)}>
      <a href={recordPath(i)}>{i.title}</a><small>{facts}</small>
      {line !== i.title && line !== facts && <p>{line.slice(0,240)}</p>}
    </div>)}
    {!hits.length && 'No local matches. Try a task ID or a shorter phrase.'}
  </div>;
}

export function Composer() {
  const {project,item,projects,projectFor,workspace,workspaceLabel,workspaces,save} = useProjects();
  const {draft,store,recovery,changed} = useDraft(item ?? project,'composer');
  const [mode,setMode] = useState(item ? 'comment' : params.get('bucket') === 'library' ? 'document' : 'task');
  const [selection,setSelection] = useState(project?.id ?? '');
  const [posted,setPosted] = useState('');
  const [answer,setAnswer] = useState('');
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const [created,setCreated] = useState('');
  const input = useRef<HTMLTextAreaElement>(null);
  const text = draft?.values.text ?? '';
  const action = draft?.values.mode ?? mode;
  // Worked out on every render, so a team project that arrives later can still be the default.
  const writable = projects.filter(p => !p.readOnly && (!sharedDestination(p) ||
    p.shared && workspace(p.scope)?.version && !workspace(p.scope)?.readOnly));
  const fallback = writable.find(p => p.id === remembered())?.id ?? (writable.length === 1 ? writable[0].id : '');
  const projectId = draft?.values.projectId ?? item?.project ?? (selection || fallback);
  const moved = item && projectId !== item.project;
  const unchosen = !item && !projectId;
  const target = item ?? projectFor(projectId);
  const team = workspace(target?.scope);
  const teamName = workspaceLabel(target?.scope);
  const version = composerDraftVersion(target,team,draft?.values);
  const shared = sharedDestination(target);
  const unavailable = moved || !target || changed || team?.version !== version ||
    (shared && (!target.shared || target.readOnly || !team?.version || team.readOnly));
  const ask = action === 'ask';
  const comment = action === 'comment';
  const modes = {...(item && {comment:'Comment'}), ...choices(kinds), ask:'Ask'};
  const placeholder = ask ? 'Search local notes and answers…' : comment ? 'Write a comment…' : 'Add ' + (action === 'idea' ? 'an ' : 'a ') + action + '…';
  useLayoutEffect(() => {
    if (input.current) {
      input.current.style.height = 'auto';
      input.current.style.height = input.current.scrollHeight + 'px';
    }
  },[text]);
  useLayoutEffect(() => {
    if (!posted) return;
    const controller = new AbortController();
    const cancel = () => setPosted('');
    for (const event of ['pointerdown','keydown','wheel','touchstart']) {
      document.addEventListener(event,cancel,{capture:true,signal:controller.signal});
    }
    document.querySelector('article')?.addEventListener('scroll',cancel,{signal:controller.signal});
    return () => controller.abort();
  },[posted]);
  useLayoutEffect(() => {
    if (!posted || !item?.comments.some(c => c.id === posted)) return;
    const article = document.querySelector('article')!;
    article.scrollTop = article.scrollHeight;
    setPosted('');
  },[posted,item?.comments]);
  function edit(next: string, mode = action, id = projectId, connection: string | null | undefined = version) {
    setCreated('');
    setMode(mode);
    setSelection(id);
    const bookmark = params.get('project');
    store(next ? {values:{text:next,mode,projectId:id,...(connection && {version:connection}),
      ...(project && bookmark && bookmark !== project.id && {bookmark}),uuid:draft?.values.uuid ?? crypto.randomUUID()}} : null);
  }
  if (item?.readOnly) return <footer><small>Read only</small>
    <DraftCopy item={item} surface="composer" label="Unsaved comment" onDiscard={() => edit('')}/>
  </footer>;
  return <footer>
    {answer && <Answers text={answer} project={projectId} close={() => setAnswer('')}/>}
    {created && <a href={created}>Open created record</a>}
    {moved && !ask && <div className="actions">
      This record moved.
      <button onClick={() => edit(text,action,item.project)}>Use {projectFor(item.project)?.name ?? 'current project'}</button>
    </div>}
    {unchosen && !ask && <small id="choose-project">Choose a project for this {action}</small>}
    {!moved && !unchosen && Object.keys(workspaces).length > 0 && !ask && <small>{unavailable ? 'Refresh ' + (teamName ?? 'the workspace') + ' before sharing' :
      shared ? 'Share with ' + (teamName ?? 'your team') + (team?.writer ? ' as ' + team.writer : '') : 'Only on this device'}</small>}
    {recovery}
    <form inert={busy} aria-busy={busy} data-dirty={text ? '' : undefined} onSubmit={async event => {
      event.preventDefault();
      if (busy || !draft || !text.trim() || !ask && (!target || unavailable)) return;
      setBusy(true);
      setError('');
      const uuid = draft.values.uuid;
      try {
        let href = '';
        if (ask) setAnswer(text.trim());
        else if (item && comment) {
          setPosted(uuid);
          await save({action:'comment',uuid:item.uuid,text:text.trim(),id:uuid},item);
        } else if (target) {
          const [title,...lines] = text.trim().split('\n');
          const result = await save({action:'create',uuid,project:projectId,kind:action,title,description:lines.join('\n')},target);
          if (!project && !item) remembered(projectId);
          if (!result.state) href = recordPath({uuid,scope:target.shared ? target.scope : undefined});
        }
        edit('');
        if (href && document.querySelector('main form[data-dirty], .metadata form[data-dirty]')) setCreated(href);
        else if (href) requestAnimationFrame(() => navigate(href));
      } catch (e) { setPosted(''); setError((e as Error).message); }
      finally { setBusy(false); }
    }}>
      {item ? <small>{item.id}</small> : <ProjectPicker value={projectId} onChange={id => {
        setAnswer(''); edit(text,action,id,workspace(projectFor(id)?.scope)?.version ?? null);
      }}/>}
      <textarea name="text" rows={1} ref={input} aria-label={item ? 'Comment' : 'Quick input'} readOnly={unavailable && !ask && !moved && !unchosen}
        aria-describedby={unchosen && !ask ? 'choose-project' : undefined}
        value={text} placeholder={placeholder} onChange={event => edit(event.target.value)} onKeyDown={event => {
          if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing && (!comment || event.ctrlKey || event.metaKey)) {
            event.preventDefault();
            event.currentTarget.form?.requestSubmit();
          }
        }}/>
      <Picker label="Action" options={modes} value={action} onChange={value => { setAnswer(''); edit(text,value); }}/>
      <button className="primary" type="submit" aria-label={ask ? 'Ask' : comment ? 'Comment' : 'Create'}
        disabled={busy || !text.trim() || unavailable && !ask}>
        {busy ? <Icon name="busy"/> : <ArrowUp size={22}/>}
      </button>
      {error && <p role="alert">{error}</p>}
    </form>
  </footer>;
}
