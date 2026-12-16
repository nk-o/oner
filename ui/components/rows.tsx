import { useState } from 'react';
import { contentLink } from '../project-model.mjs';
import { cap, path, peopleScope, projectLabel, recordPath, useProjects, when, type Project, type RecordItem } from './model';
import { Picker, Tip } from './controls';

const paints = ['#8060e9', '#0cad80', '#ef8b24', '#eb5372', '#4184ed', '#747780'];
const shapes: Record<string, [number,string,string,string]> = {
  bug: [3,'M9 10 5 6m18 4 4-4M7 17H2m23 0h5M9 24l-4 4m18-4 4 4','M16 4C9 4 6 10 6 18s5 12 10 12 10-4 10-12S23 4 16 4','M11 13h10m-5 1v10m-4-5h.2m7.6 0h.2'],
  reference: [4,'','M16 1 28 6Q30 7 29 13Q28 24 18 30Q16 31 14 30Q3 24 3 12Q2 7 4 6Z','M10 15l4 4 8-8'],
  task: [1,'','M11 5Q16-2 21 5L28 12Q34 17 27 23L21 29Q16 34 10 28L4 22Q-1 16 5 11Z','M10 16h12m-6-6v12'],
  idea: [0,'','M1 16Q2 12 7 8Q16 0 25 8Q30 12 31 16Q30 21 24 25Q16 31 8 25Q2 21 1 16','M21 16a5 5 0 1 1-10 0 5 5 0 1 1 10 0'],
  document: [2,'','M3 9Q3 4 8 4H24Q29 4 29 9V24Q29 29 24 29H8Q3 29 3 24Z','M11 11h10M11 16h10m-10 5h6'],
};

export function Kind({kind, size = 25}: {kind: string; size?: number}) {
  const [index, legs, body, line] = shapes[kind] ?? shapes.task;
  return <svg className="badge shrink-0" width={size} height={size} viewBox="0 0 32 32" role="img" aria-label={cap(kind)}>
    <g transform={'rotate(' + (legs ? 12 : -8) + ' 16 16)'} strokeWidth={2.8} strokeLinecap="round" strokeLinejoin="round">
      {legs && <path stroke={paints[index]} d={legs}/>}
      <path fill={paints[index]} d={body}/><path fill="none" stroke="white" d={line}/>
    </g>
  </svg>;
}

const symbols: Record<string, string> = {
  Done: 'm7 12 3 3 7-7', 'In progress': 'M12 5a7 7 0 0 1 0 14Z', Paused: 'M10 9v6m4-6v6',
  'Needs decision': 'M12 7v5m0 4h.01', Canceled: 'm9 9 6 6m0-6-6 6', Duplicate: 'M8 10h8m-8 4h8',
};

export function Status({value}: {value: string}) {
  return <svg width="16" height="16" viewBox="0 0 24 24" className="status" data-status={value}
    stroke="currentColor" strokeWidth="2" fill="none" strokeLinecap="round" aria-hidden="true">
    <circle cx="12" cy="12" r="9" strokeDasharray={value === 'Backlog' ? '3 4' : undefined}/>
    <path d={symbols[value]} fill={value === 'In progress' ? 'currentColor' : 'none'}/>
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

export function Mark({id}: {id: string}) {
  const project = useProjects().projectFor(id);
  return <Portrait name={project?.name ?? '?'} logo src={project?.logo?.src}/>;
}

export function ProjectPicker({value, onChange, item}: {value: string; onChange: (value: string) => void; item?: RecordItem}) {
  const {projects, projectFor} = useProjects();
  const options = Object.fromEntries(projects.filter(p => !item?.scope ||
    (p.scope === item.scope && (!item.shared || p.shared)) || (!p.scope && item.teamCopy))
    .map(p => [p.id, item?.scope ? p.name : projectLabel(p)]));
  if (!Object.hasOwn(options, value)) options[value] = projectFor(value)?.name ?? 'Unavailable project';
  return <div className="project"><Picker label="Project" options={options} value={value}
    onChange={onChange} searchable icon={id => <Mark id={id}/>}/></div>;
}

export function ProjectRow({project}: {project: Project}) {
  return <a className="row" href={path({project: project.id})}><Mark id={project.id}/>{project.name}<small>{project.workspace ?? 'Local'}</small></a>;
}

export function ItemRow({item, context = false, compact = false}: {item: RecordItem; context?: boolean; compact?: boolean}) {
  const {projectFor, workspace, roster} = useProjects();
  const project = projectFor(item.project);
  const scope = item.teamCopy ? 'Local version' : project?.scope === item.scope ? null : workspace(item.scope)?.name ?? 'Local';
  const meta = [context ? project && projectLabel(project) : !compact && item.executor, scope, item.agentActivity && 'Agent',
    !compact && when(item.updatedAt)].filter(Boolean).join(' · ');
  const assignee = item.assignee && roster(peopleScope(item)).includes(item.assignee) && item.assignee;
  return <a className="row" href={recordPath(item)}>
    <Kind kind={item.kind} size={compact ? 30 : 24}/>
    <span className="name flex-1 min-w-0"><span>{item.title}</span>{meta && <small>{meta}</small>}</span>
    <Tip label={[item.id, item.status, assignee].filter(Boolean).join(' · ')}>
      <span className="status" data-status={item.status}><Status value={item.status}/><span>{item.status}</span></span>
    </Tip>
    {!compact && assignee && <Tip label={assignee}><span aria-label={assignee}><Initial name={assignee} scope={peopleScope(item)}/></span></Tip>}
  </a>;
}

export function List({items, context, compact}: {items: RecordItem[]; context?: boolean; compact?: boolean}) {
  return <div className="list">{items.map(item => <ItemRow key={recordPath(item)} item={item} context={context} compact={compact}/>)}</div>;
}

export function External({url, title, item}: {url?: string; title?: string; item?: RecordItem}) {
  const href = contentLink(url, item ?? {});
  return href ? <a href={href} target="_blank" rel="noreferrer">{title || href}</a> : null;
}
