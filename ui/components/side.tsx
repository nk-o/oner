// The project list. Its edge drags; past the smallest width it becomes a rail of logos at the same place.
import { useEffect, useRef, useState, type KeyboardEvent, type ReactElement } from 'react';
import { ChevronDown, CloudOff, Layers, Plus, StickyNote } from 'lucide-react';
import { Menu } from '@base-ui/react/menu';
import { overlaid, Pop, Tip } from './controls';
import { agents, kept, placePath, projectSearchText, settingsPath, useProjects } from './model';
import { Initial } from './rows';
import { Search } from './search';
import { navigate, wake } from './store';
import { GroupInfo, NewProject } from './project';
import { Line, ProjectLine, seat, Sign, told, unsaved, useMoreDrop, useShelf, type Node } from './shelf';

function AddProject({children}: {children: ReactElement}) {
  return <Pop label="New project" align="start" trigger={children}>{close => <NewProject done={close}/>}</Pop>;
}

// What the person keeps out of sight, by workspace when there are several places to keep a project.
function Rest({list}: {list: Node[]}) {
  const {workspaceLabel, projects} = useProjects();
  const lines = (list: Node[]) => list.map(n => <Line key={n.id} node={n}/>);
  if (new Set(projects.map(p => p.scope)).size < 2) return <>{lines(list)}</>;
  return <>{[...Map.groupBy(list, n => n.scope ?? '')].sort(([a], [b]) => Number(!a) - Number(!b)).map(([scope, list]) => <section key={scope}>
    <h3>{scope ? workspaceLabel(scope) ?? 'Team' : 'On this computer'}</h3>{lines(list)}</section>)}</>;
}

function Switcher({children, tip}: {children: ReactElement; tip: string}) {
  const {rest, all} = useShelf();
  const [query, setQuery] = useState('');
  return <Pop label="Projects" side="right" tip={tip} align="start" className="o-switch" trigger={children}>{close => {
    const found = all.filter(p => projectSearchText(p).toLowerCase().includes(query.trim().toLowerCase()));
    return <>
      <input type="search" aria-label="Find a project" placeholder="Find a project…" value={query} onChange={event => setQuery(event.target.value)}
        onKeyDown={event => { if (event.key === 'Enter' && found[0]) { close(); setQuery(''); navigate(placePath({project: found[0].id, tab: 'today'})); } }}/>
      <div className="o-list" onClick={event => { if ((event.target as Element).closest('a[href]')) { setQuery(''); close(); } }}>
        {!query ? <Rest list={rest}/> : found.length ? found.map(p => <ProjectLine key={p.id} project={p}/>) : <p>No project with this name</p>}</div>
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
  const {main, rest, nodeOf, settings, setSettings} = useShelf();
  const drop = useMoreDrop();
  const kin = rest.flatMap(n => n.list), more = kin.length + (kin.length === 1 ? ' more project' : ' more projects'), about = nodeOf(settings);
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
  return <><aside className="o-left" data-open={drawer || undefined} data-rail={rail || undefined} aria-label="Projects"
    onClick={event => { if ((event.target as Element).closest('a[href]')) close(); }}>
    <header><a className="brand" href={placePath({tab: 'today'})} aria-label="Oner home">{wordmark}</a><span className="o-search"><Search/></span>
      <AddProject><button type="button" className="o-round o-plus" aria-label="New project"><Plus size={18}/></button></AddProject></header>
    <nav aria-label="Projects">
      <Tip disabled={!rail} side="right" label="All projects"><a className="o-proj o-every" href={placePath({tab: 'today'})} aria-label="All projects" aria-current={!project ? 'page' : undefined}>
        <i className="o-all"><Layers size={17}/></i><span>All projects</span></a></Tip>
      <hr/>{main.map(n => <Line key={n.id} node={n} rail={rail}/>)}
      {rail && !rest.length && <AddProject><button type="button" className="o-proj" aria-label="New project"><i className="o-all"><Plus size={18}/></i></button></AddProject>}
      {!!rest.length && (rail ? <Switcher tip={[more, told(kin)].filter(Boolean).join(' · ')}><button type="button" className="o-proj o-rest" aria-label={[more, told(kin)].filter(Boolean).join(', ')} {...drop}><i className="o-all"><ChevronDown size={18}/></i><Sign list={kin}/></button></Switcher> :
        <><Tip disabled={all || !told(kin)} side="right" label={told(kin)}><button type="button" className="o-more o-rest" aria-expanded={all} onClick={() => setAll(!all)} {...drop}>{all ? 'Show fewer' : kin.length + ' more'}<ChevronDown size={14}/>{!all && <Sign list={kin}/>}</button></Tip>
          {all && <Rest list={rest}/>}</>)}
    </nav>
    <footer><SignIn/>{notes && <Tip disabled={!rail} side="right" label="Notes"><button type="button" className="o-proj o-notes-btn" aria-label="Notes" aria-pressed={notes.shown} onClick={() => notes.set(!notes.shown)}>
      <i className="o-all"><StickyNote size={17}/></i><span>Notes</span></button></Tip>}<Me/></footer>
    <div className="o-edge" role="separator" tabIndex={0} aria-orientation="vertical" aria-label="Sidebar width" aria-valuenow={width} aria-valuemin={railWidth} aria-valuemax={most} onKeyDown={key}
      onPointerDown={event => { event.preventDefault(); event.currentTarget.setPointerCapture(event.pointerId); start.current = {x: event.clientX, width}; setMoving(true); }}
      onPointerMove={event => drag(event.clientX)} onLostPointerCapture={() => { start.current = null; setMoving(false); }}/>
    {/* In the drawer the message lies under them, with its Undo. */}
    {about?.group && <Pop label="Group settings" above={drawer ? 62 : undefined} side="right" align="start" className="o-slip" state={[true, () => setSettings(undefined)]}
      anchor={() => seat(about.id)}><GroupInfo key={about.id} node={about} close={() => setSettings(undefined)}/></Pop>}
  </aside>
  {drawer && <button type="button" className="o-shade" aria-label="Close projects" onClick={() => { if (!unsaved()) close(); }}/>}</>;
}
