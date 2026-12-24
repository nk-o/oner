// The project list. Its edge drags; past the smallest width it becomes a rail of logos at the same place.
import { useEffect, useRef, useState, type KeyboardEvent, type ReactElement } from 'react';
import { ChevronDown, CloudOff, Layers, Plus, StickyNote } from 'lucide-react';
import { Menu } from '@base-ui/react/menu';
import { overlaid, Pop, Tip } from './controls';
import { day, isLive, open, time, waiting, working } from './desk';
import { agents, kept, placePath, projectSearchText, settingsPath, useProjects, type Project } from './model';
import { Initial, Mark } from './rows';
import { Search } from './search';
import { navigate, wake } from './store';
import { NewProject } from './project';

type Entry = Project & {asks: number; live: boolean};
// Projects that wait, run or are next lead, then the ones touched lately; the rest fold.
function useProjectList() {
  const {items, projects, project, next = []} = useProjects();
  const order = useRef<string[]>([]);
  const queued = new Set(next.map(n => (n.scope ?? '') + n.uuid));
  const byProject = Map.groupBy(items, i => i.project);
  const all = projects.map(p => {
    const list = byProject.get(p.id) ?? [], current = list.filter(open);
    const asks = current.filter(waiting).length;
    const weight = (asks ? 4 : 0) + (current.some(working) ? 2 : 0) + (current.some(i => queued.has((i.scope ?? '') + i.uuid)) ? 1 : 0);
    return {...p, asks, live: current.some(isLive), weight, at: Math.max(0, ...list.map(i => time(i.updatedAt)))};
  });
  const active = all.filter(p => p.weight || Date.now() - p.at < 14 * day).sort((a, b) => b.weight - a.weight || b.at - a.at).slice(0, 12);
  // The list keeps its order while the person works, and an opened quiet project joins its end.
  for (const p of [...active, ...all.filter(p => p.id === project?.id)]) if (!order.current.includes(p.id)) order.current.push(p.id);
  const shown = order.current.flatMap(id => all.find(p => p.id === id) ?? []);
  return {active: shown, rest: all.filter(p => !shown.includes(p)).sort((a, b) => a.name.localeCompare(b.name))};
}

const told = (p: Entry) => p.asks ? p.asks + ' waiting on you' : p.live ? 'Agent working' : '';
const Sign = ({project}: {project: Entry}) => told(project) ? <em className="o-sign" data-live={!project.asks || undefined} role="img" aria-label={told(project)}/> : null;

function AddProject({children}: {children: ReactElement}) {
  return <Pop label="New project" align="start" trigger={children}>{close => <NewProject done={close}/>}</Pop>;
}

// Every other project, by workspace when there are several places to keep one.
function Rest({list, entry}: {list: Entry[]; entry: (project: Entry) => ReactElement}) {
  const {workspaceLabel, projects} = useProjects();
  const groups = Map.groupBy(list, p => p.scope ?? '');
  if (new Set(projects.map(p => p.scope)).size < 2) return <>{list.map(entry)}</>;
  return <>{[...groups].sort(([a], [b]) => Number(!a) - Number(!b)).map(([scope, group]) => <section key={scope}>
    <h3>{scope ? workspaceLabel(scope) ?? 'Team' : 'On this computer'}</h3>{group.map(entry)}</section>)}</>;
}

function Switcher({active, rest, children}: ReturnType<typeof useProjectList> & {children: ReactElement}) {
  const {project} = useProjects();
  const [query, setQuery] = useState('');
  return <Pop label="Projects" align="start" className="o-switch" trigger={children}>{close => {
    const line = (p: Entry) => <a key={p.id} className="o-proj" href={placePath({project: p.id, tab: 'today'})} aria-current={p.id === project?.id ? 'page' : undefined}
      onClick={() => { setQuery(''); close(); }}><Mark id={p.id}/><span>{p.name}</span><Sign project={p}/></a>;
    const found = [...active, ...rest].filter(p => projectSearchText(p).toLowerCase().includes(query.trim().toLowerCase()));
    return <>
      <input type="search" aria-label="Find a project" placeholder="Find a project…" value={query} onChange={event => setQuery(event.target.value)}
        onKeyDown={event => { if (event.key === 'Enter' && found[0]) { close(); setQuery(''); navigate(placePath({project: found[0].id, tab: 'today'})); } }}/>
      <div className="o-list">{!query ? <Rest list={rest} entry={line}/> : found.length ? found.map(line) : <p>No project with this name</p>}</div>
      <AddProject><button type="button" className="o-proj o-add"><i className="o-all"><Plus size={16}/></i><span>New project</span></button></AddProject>
    </>;
  }}</Pop>;
}

function agentToggle() {
  const url = new URL(location.href);
  if (agents) url.searchParams.delete('agents');
  else url.searchParams.set('agents', '1');
  return url.pathname + url.search;
}

function Me() {
  const {me, workspaces} = useProjects();
  const [team] = Object.entries(workspaces).filter(([, w]) => w.writer);
  const name = team?.[1].writer ?? me;
  return <Menu.Root modal={false}><Menu.Trigger className="o-me" aria-label="Settings and tools"><Initial name={name} scope={team?.[0]}/><span>{name}</span></Menu.Trigger>
    <Menu.Portal><Menu.Positioner className="overlay" side="top" align="start" sideOffset={6} collisionPadding={12}><Menu.Popup className="menu o-menu">
      <Menu.LinkItem closeOnClick href={settingsPath()} className="option">Settings</Menu.LinkItem>
      {team && <Menu.Item className="option" onClick={() => void wake()}>Refresh team projects</Menu.Item>}
      <Menu.LinkItem closeOnClick href={agentToggle()} className="option">{agents ? 'Hide agent activity' : 'Show agent activity'}</Menu.LinkItem>
    </Menu.Popup></Menu.Positioner></Menu.Portal></Menu.Root>;
}

function SignIn() {
  const {cloud, projectFor} = useProjects();
  if (cloud === 'signed_in' || !projectFor('personal')) return null;
  const label = cloud === 'expired' ? 'Sign in again' : 'Sign in for team projects';
  return <Tip label={label} side="right"><a className="o-proj o-quiet" href={settingsPath('cloud')} aria-label={label}><i className="o-all"><CloudOff size={16}/></i><span>{label}</span></a></Tip>;
}

const railWidth = 64, least = 208, most = 380;
export function useSideWidth() {
  const [width, set] = useState(() => {
    const saved = Number(kept('side'));
    return saved >= least && saved <= most ? saved : railWidth;
  });
  const [moving, setMoving] = useState(false);
  return {width, moving, setMoving, setWidth: (next: number) => { kept('side', String(next)); set(next); }};
}

export function Side({size, drawer, close, wordmark, notes}: {size: ReturnType<typeof useSideWidth>; drawer: boolean; close: () => void; wordmark: ReactElement; notes?: {shown: boolean; set: (on: boolean) => void}}) {
  const {project} = useProjects();
  const lists = useProjectList();
  const [all, setAll] = useState(false);
  const {width, setWidth, setMoving} = size;
  useEffect(() => {
    if (!drawer) return;
    const key = (event: globalThis.KeyboardEvent) => { if (event.key === 'Escape' && !event.defaultPrevented && !overlaid()) close(); };
    addEventListener('keydown', key);
    return () => removeEventListener('keydown', key);
  }, [drawer]);
  // On a phone the list is a drawer of its own width, whatever the edge was left at.
  const rail = width === railWidth && !drawer;
  const start = useRef<{x: number; width: number} | null>(null);
  // Between the rail and the smallest width the edge holds, so the snap is felt rather than guessed.
  function drag(x: number) {
    if (!start.current) return;
    const want = start.current.width + x - start.current.x;
    setWidth(want < 140 ? railWidth : Math.round(Math.min(most, Math.max(least, want))));
  }
  function key(event: KeyboardEvent) {
    const to = {ArrowLeft: width <= least ? railWidth : Math.max(least, width - 24), ArrowRight: width === railWidth ? least : Math.min(most, width + 24), Home: railWidth, End: most}[event.key];
    if (to) { event.preventDefault(); setWidth(to); }
  }
  const entry = (p: Entry) => <Tip key={p.id} disabled={!rail && !told(p)} side="right" label={[rail && p.name, told(p)].filter(Boolean).join(' · ')}><a className="o-proj" data-project={p.id} href={placePath({project: p.id, tab: 'today'})}
    aria-label={p.name} aria-current={p.id === project?.id ? 'page' : undefined}><Mark id={p.id}/><span>{p.name}</span><Sign project={p}/></a></Tip>;
  return <><aside className="o-left" data-open={drawer || undefined} data-rail={rail || undefined} aria-label="Projects"
    onClick={event => { if ((event.target as Element).closest('a[href]')) close(); }}>
    <header><a className="brand" href={placePath({tab: 'today'})} aria-label="Oner home">{wordmark}</a><span className="o-search"><Search/></span>
      <AddProject><button type="button" className="o-round o-plus" aria-label="New project"><Plus size={18}/></button></AddProject></header>
    <nav aria-label="Projects">
      <Tip disabled={!rail} side="right" label="All projects"><a className="o-proj o-every" href={placePath({tab: 'today'})} aria-label="All projects" aria-current={!project ? 'page' : undefined}>
        <i className="o-all"><Layers size={17}/></i><span>All projects</span></a></Tip>
      <hr/>{lists.active.map(entry)}
      {rail && !lists.rest.length && <AddProject><button type="button" className="o-proj" aria-label="New project"><i className="o-all"><Plus size={18}/></i></button></AddProject>}
      {!!lists.rest.length && (rail ? <Switcher {...lists}><button type="button" className="o-proj" aria-label={lists.rest.length + ' more projects'}><i className="o-all"><ChevronDown size={18}/></i></button></Switcher> :
        <><button type="button" className="o-more" aria-expanded={all} onClick={() => setAll(!all)}>{all ? 'Show fewer' : lists.rest.length + ' more'}<ChevronDown size={14}/></button>
          {all && <Rest list={lists.rest} entry={entry}/>}</>)}
    </nav>
    <footer><SignIn/>{notes && <Tip disabled={!rail} side="right" label="Notes"><button type="button" className="o-proj o-notes-btn" aria-label="Notes" aria-pressed={notes.shown} onClick={() => notes.set(!notes.shown)}>
      <i className="o-all"><StickyNote size={17}/></i><span>Notes</span></button></Tip>}<Me/></footer>
    <div className="o-edge" role="separator" tabIndex={0} aria-orientation="vertical" aria-label="Sidebar width" aria-valuenow={width} aria-valuemin={railWidth} aria-valuemax={most} onKeyDown={key}
      onPointerDown={event => { event.preventDefault(); event.currentTarget.setPointerCapture(event.pointerId); start.current = {x: event.clientX, width}; setMoving(true); }}
      onPointerMove={event => drag(event.clientX)} onLostPointerCapture={() => { start.current = null; setMoving(false); }}/>
  </aside>
  {drawer && <button type="button" className="o-shade" aria-label="Close projects" onClick={close}/>}</>;
}
