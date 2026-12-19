import { useState } from 'react';
import { Status } from './status';
import { contentLink, isDocument } from '../project-model.mjs';
import { cap, path, projectSearchText, recordPath, useProjects, when, type Project, type RecordItem } from './model';
import { Picker, Tip } from './controls';
import { Icon, type IconName } from './icons';

const paints = ['#8060e9', '#0cad80', '#ef8b24', '#eb5372', '#4184ed', '#747780'];
const shapes: Record<string, [number,string,string,string]> = {
  bug: [3,'M9 10 5 6m18 4 4-4M7 17H2m23 0h5M9 24l-4 4m18-4 4 4','M16 4C9 4 6 10 6 18s5 12 10 12 10-4 10-12S23 4 16 4','M11 13h10m-5 1v10m-4-5h.2m7.6 0h.2'],
  check: [4,'','M16 1 28 6Q30 7 29 13Q28 24 18 30Q16 31 14 30Q3 24 3 12Q2 7 4 6Z','M10 15l4 4 8-8'],
  feature: [1,'','M11 5Q16-2 21 5L28 12Q34 17 27 23L21 29Q16 34 10 28L4 22Q-1 16 5 11Z','M10 16h12m-6-6v12'],
  preview: [0,'','M1 16Q2 12 7 8Q16 0 25 8Q30 12 31 16Q30 21 24 25Q16 31 8 25Q2 21 1 16','M21 16a5 5 0 1 1-10 0 5 5 0 1 1 10 0'],
  export: [2,'','M3 9Q3 4 8 4H24Q29 4 29 9V24Q29 29 24 29H8Q3 29 3 24Z','M11 21 21 11m-9 0h9v9'],
  task: [5,'','M2 16a14 14 0 1 1 28 0 14 14 0 1 1-28 0','M10 16l4 4 8-8'],
  document: [2,'','M3 9Q3 4 8 4H24Q29 4 29 9V24Q29 29 24 29H8Q3 29 3 24Z','M11 11h10M11 16h10m-10 5h6'],
};

function artworkKind({kind, title}: Pick<RecordItem,'kind'|'title'>) {
  if (kind !== 'task') return kind === 'idea' ? 'preview' : kind === 'reference' ? 'document' : kind;
  const action = title.replace(/^(?:в |in )?[\p{L}\d]+\s*[:·]\s*/iu, '');
  if (/^(?:fix\b|prevent\b|repair\b|resolve\b|исправ|почин|устран|предотврат)/i.test(action)) return 'bug';
  if (/^(?:verify\b|check\b|test\b|провер|протест|тестир)/i.test(action)) return 'check';
  if (/^(?:preview\b|предпросмотр|предварительн)/i.test(action)) return 'preview';
  if (/^(?:export\b|share\b|экспорт|выгруз|поделит)/i.test(action)) return 'export';
  if (/^(?:add\b|show\b|restore\b|build\b|create\b|добав|показ|восстанов|реализ|созда)/i.test(action)) return 'feature';
  return 'task';
}

export function Kind({item, size}: {item: Pick<RecordItem,'kind'|'title'>; size: number}) {
  const kind = artworkKind(item);
  const [index, legs, body, line] = shapes[kind] ?? shapes.task;
  return <svg className="badge shrink-0" width={size} height={size} viewBox="0 0 32 32" role="img" aria-label={cap(item.kind === 'task' ? kind : item.kind)}>
    <g transform={'rotate(' + (legs ? 12 : -8) + ' 16 16)'} strokeWidth={2.8} strokeLinecap="round" strokeLinejoin="round">
      {legs && <path stroke={paints[index]} d={legs}/>}
      <path fill={paints[index]} d={body}/><path fill="none" stroke="white" d={line}/>
    </g>
  </svg>;
}

export function Portrait({name, logo, src}: {name:string; logo?:boolean; src?:string}) {
  const [loaded, setLoaded] = useState('');
  return <>
    {src && <img key={src} className={logo ? 'logo' : 'initial'} src={src} alt="" hidden={loaded !== src}
      onLoad={() => setLoaded(src)} onError={() => setLoaded('')}/>}
    {(!src || loaded !== src) && <span className={logo ? 'project-mark' : 'initial'} aria-hidden="true">
      {Array.from(name)[0]?.toUpperCase() ?? '?'}
    </span>}
  </>;
}

export function Initial({name,scope}: {name: string; scope?: string}) {
  const {avatar, me, workspace} = useProjects();
  const team = workspace(scope);
  const image = scope ? team && Object.hasOwn(team.avatars,name) && team.avatars[name] : name === me && avatar;
  return <Portrait name={name} src={image ? image.src : undefined}/>;
}

// An executor reads "Agent · Model", such as "Amp · Claude Opus 5.5"; the model's maker picks the logo.
const makers: [RegExp, IconName][] = [[/claude|opus|sonnet|haiku|fable|mythos/i,'claude'],[/gpt|codex|openai/i,'openai'],[/gemini/i,'gemini'],[/grok/i,'grok']];
const maker = (executor: string) => makers.find(([words]) => words.test(executor.split('·').at(-1) ?? ''))?.[1] ?? 'agent';

// Unlabeled where visible text beside the logo already names the executor.
export function Agent({name, size = 18, labeled = false}: {name: string; size?: number; labeled?: boolean}) {
  return <span className="agent-logo" data-maker={maker(name)} {...labeled ? {role: 'img', 'aria-label': name} : {'aria-hidden': true}}>
    <Icon name={maker(name)} size={size}/></span>;
}

export function Mark({id}: {id: string}) {
  const project = useProjects().projectFor(id);
  return <Portrait name={project?.name ?? '?'} logo src={project?.logo?.src}/>;
}

export function ProjectPicker({value, onChange, item}: {value: string; onChange: (value: string) => void; item?: RecordItem}) {
  const {projects, projectFor, projectLabel} = useProjects();
  const available = projects.filter(p => !item?.scope ||
    (p.scope === item.scope && (!item.shared || p.shared)));
  const options = Object.fromEntries(available.map(p => [p.id, projectLabel(p, available)]));
  const selected = projectFor(value);
  if (value && !Object.hasOwn(options, value)) options[value] = selected ? projectLabel(selected) : 'Unavailable project';
  return <div className="project"><Picker label="Project" options={options} value={value} missing="Choose project"
    searchText={item?.scope ? undefined : id => { const p = projectFor(id); return p && projectSearchText(p); }}
    onChange={onChange} searchable icon={id => id && <Mark id={id}/>}/></div>;
}

export function ProjectRow({project}: {project: Project}) {
  const suffix = useProjects().projectSuffix(project);
  return <a className="row" href={path({project: project.id})}><Mark id={project.id}/>{project.name}{suffix && <small>{suffix}</small>}</a>;
}

export function ItemRow({item, context = false, compact = false, activity = false}: {item: RecordItem; context?: boolean; compact?: boolean; activity?: boolean}) {
  const {projectFor, projectLabel, workspaceLabel, roster} = useProjects();
  const project = projectFor(item.project);
  const scope = project?.scope === item.scope ? null :
    item.scope ? workspaceLabel(item.scope) ?? 'Oner Cloud' : 'Local';
  const urgent = item.priority && item.priority.value > 0 && item.priority.value <= 2 && item.priority.name;
  const meta = [urgent, context ? project && projectLabel(project) : !compact && item.executor, scope, item.agentActivity && 'Agent',
    activity && when(item.updatedAt)].filter(Boolean).join(' · ');
  const assignee = item.assignee && roster(item.scope).includes(item.assignee) && item.assignee;
  const status = !isDocument(item.kind) && item.status;
  // A live session names who works now; the record's executor names who did the work.
  const executor = item.working?.executor ?? item.executor;
  const row = <a className="row" href={recordPath(item)}>
    <Kind item={item} size={compact ? 31 : 21}/>
    <span className="name flex-1 min-w-0"><span>{item.title}</span>{meta && <small>{meta}</small>}</span>
    {executor && <span className="agent"><Agent name={executor} labeled={context || compact || executor !== item.executor}/>
      {item.working && <small className="working">Working</small>}</span>}
    {!compact && assignee && <span className="assignee" role="img" aria-label={assignee}><Initial name={assignee} scope={item.scope}/></span>}
    {status && <Status value={status} standalone/>}
  </a>;
  return <Tip label={[status, item.id, assignee, executor && (item.working ? 'Working: ' : 'by ') + executor].filter(Boolean).join(' · ')}>{row}</Tip>;
}

export function List({items, context, compact}: {items: RecordItem[]; context?: boolean; compact?: boolean}) {
  return <div className="list">{items.map(item => <ItemRow key={recordPath(item)} item={item} context={context} compact={compact}/>)}</div>;
}

export function External({url, title, item}: {url?: string; title?: string; item?: RecordItem}) {
  const href = contentLink(url, item ?? {});
  return href ? <a href={href} target="_blank" rel="noreferrer">{title || href}</a> : null;
}
