import { Icon } from './icons';
import { Fragment, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Menu } from '@base-ui/react/menu';
import { Tip, Summary } from './controls';
import { agents, Context, params, path, useProjects, view } from './model';
import { context, load, usePanel, wake } from './store';
import { DraftCopy } from './forms';
import { Composer } from './composer';
import { Article, Properties } from './detail';
import { Directory, Home, People, ProjectInfo, ProjectPage } from './work';
import { Search } from './search';
import { Settings } from './settings';
import { Unsaved } from './unsaved';

const settings = ['settings','workspace'].includes(view ?? '');
function agentToggle() {
  const url = new URL(location.href);
  if (agents) url.searchParams.delete('agents');
  else url.searchParams.set('agents','1');
  return url.href;
}

function Refresh() {
  const {workspaces} = useProjects();
  const [busy,setBusy] = useState(false);
  if (!Object.keys(workspaces).length) return null;
  const label = 'Refresh team projects';
  return <Tip label={label}>
    <button id="refresh" aria-label={label} disabled={busy} onClick={async () => {
      setBusy(true);
      try { await wake(); } finally { setBusy(false); }
    }}>
      <Icon name="refresh" size={18}/>
    </button>
  </Tip>;
}

function Header({ready}: {ready:boolean}) {
  return <header className="top">
    <a className="brand" href="/" aria-label="Oner home">
      <svg width="30" height="30" viewBox="0 0 60 60" aria-hidden="true">
        <path fill="currentColor" d="M5 34C4 27 9 21 16 19C13 8 23 3 31 12C40-1 51 9 45 21C62 27 58 51 42 51Q36 51 32 48C25 56 13 54 13 46Q5 45 5 34"/>
        <path stroke="white" strokeWidth="5" strokeLinecap="round" d="M26 29v5m12-6v5"/>
      </svg>Oner
    </a>
    {ready && <Unsaved/>}
    <nav aria-label="Main">
      <a href={path({view:'projects'})} aria-current={view === 'projects' ? 'page' : undefined}>Projects</a>
      <a href={path({view:'people'})} aria-current={view === 'people' ? 'page' : undefined}>People</a>
      {ready && <><Refresh/><Search/></>}
      <Menu.Root>
        <Menu.Trigger aria-label="Settings and tools" aria-current={settings ? 'page' : undefined}>
          <Icon name="settings" size={20}/>
        </Menu.Trigger>
        <Menu.Portal><Menu.Positioner className="overlay" align="end" sideOffset={6} collisionPadding={12}>
          <Menu.Popup data-slot="dropdown-menu-content" className="menu">
            {Object.entries({settings:'Settings',workspace:'Workspace'}).map(([key,title]) =>
              <Menu.LinkItem key={key} href={'/?view=' + key} className="option">{title}</Menu.LinkItem>)}
            {!settings && <Menu.LinkItem href={agentToggle()} className="option">{agents ? 'Hide agent activity' : 'Show agent activity'}</Menu.LinkItem>}
          </Menu.Popup>
        </Menu.Positioner></Menu.Portal>
      </Menu.Root>
    </nav>
  </header>;
}

const desktop = matchMedia('(min-width: 860px)');

function Skeleton() {
  return <main className="skeleton" aria-busy="true">
    <span role="status" className="sr-only">Loading projects…</span>
    <i/>{[72,54,64,46,58].map(width => <div key={width}><b/><i style={{width: width + '%'}}/></div>)}
  </main>;
}

function Work({waiting, read}: {waiting?: boolean; read: boolean}) {
  const {item,original,project} = useProjects();
  const [open,setOpen] = useState(desktop.matches);
  useEffect(() => {
    const resize = () => setOpen(desktop.matches);
    desktop.addEventListener('change',resize);
    return () => desktop.removeEventListener('change',resize);
  },[]);
  const title = item?.title ?? project?.name ?? params.get('person') ?? (view === 'projects' ? 'Projects' : view === 'people' ? 'People' : 'Home');
  useEffect(() => { document.title = title + ' · Oner'; },[title]);
  // A team record in the list comes without its text and discussion until the panel reads it whole.
  const missing = params.has('item') ? !item || (item.shared && !read) : params.has('project') && !project;
  if (waiting && missing) return <Skeleton/>;
  if (missing) {
    const uuid = params.get('item');
    const scope = params.get('scope') || undefined;
    const projectId = params.get('project') ?? '';
    return <main><h1>{original?.agentActivity ? 'Agent record' : 'Item unavailable'}</h1>
      {uuid ? <>
        <DraftCopy unavailable item={{uuid,scope}} surface="Save changes" label="Unsaved record text"/>
        <DraftCopy unavailable item={{uuid,scope}} surface="Save details" label="Unsaved details"/>
        <DraftCopy unavailable item={{uuid,scope}} surface="composer" label="Unsaved comment"/>
      </> : <DraftCopy unavailable item={{id:projectId,scope:projectId.split(':')[1]}} surface="composer" label="Unsaved entry"/>}
      {original?.agentActivity ? <a href={agentToggle()}>Show this record</a> : <a href="/">Back home</a>}</main>;
  }
  return <>
    {(item || project) && <details className="metadata" open={open} onToggle={event => setOpen(event.currentTarget.open)}>
      <Summary>{item ? 'Details' : 'Project details'}</Summary>
      {item ? <Properties item={item}/> : project && <ProjectInfo project={project}/>}
    </details>}
    {item ? <main className="detail"><Article item={item}/></main> : project ? <ProjectPage project={project}/> :
      view === 'people' || params.has('person') ? <People/> : view === 'projects' ? <Directory/> : <Home/>}
    <Composer/>
  </>;
}

function App() {
  const {data,error,waiting,page,whole} = usePanel();
  // A page load announced the new page's title; a page shown in place says it here.
  const [heard,setHeard] = useState('');
  const shown = useRef(page);
  const unheard = useRef(false);
  useEffect(() => {
    if (page !== shown.current) [shown.current, unheard.current] = [page, true];
    if (!unheard.current || waiting) return;
    unheard.current = false;
    setHeard('');
    const timer = setTimeout(() => setHeard(document.title), 50);
    return () => clearTimeout(timer);
  },[page,waiting]);
  return <Context.Provider value={data ? context(data) : null}><p aria-live="polite" className="sr-only">{heard}</p><Fragment key={page}>
    <Header ready={!!data}/>
    {settings ? <Settings/> : data ? <Work waiting={waiting} read={whole === page}/> :
      error ? <main>Could not load projects. <a href={location.href}>Retry</a></main> : <Skeleton/>}
  </Fragment></Context.Provider>;
}

createRoot(document.getElementById('app')!).render(<App/>);
void load();
