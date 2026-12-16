import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Menu } from '@base-ui/react/menu';
import { Modal, Tip } from './controls';
import { agents, Context, params, path, useProjects, view } from './model';
import { context, Identify, load, Notices, usePanel, wake } from './sync';
import { DraftCopy } from './forms';
import { Composer } from './composer';
import { Article, Properties } from './detail';
import { Directory, Home, People, ProjectInfo, ProjectPage } from './work';
import { Search } from './search';
import { Settings } from './settings';

const settings = ['settings','workspace','skills'].includes(view ?? '');
const toggle = new URL(location.href);
if (agents) toggle.searchParams.delete('agents');
else toggle.searchParams.set('agents','1');
const agentLabel = agents ? 'Hide agent activity' : 'Show agent activity';

function Refresh() {
  const {workspaces,activeScope} = useProjects();
  const [busy,setBusy] = useState(false);
  const [open,setOpen] = useState(false);
  const targets = Object.entries(workspaces).filter(([,workspace]) => workspace.version);
  if (!targets.length) return null;
  const scope = targets.find(([key]) => key === activeScope)?.[0] ?? (targets.length === 1 ? targets[0][0] : null);
  const label = scope ? 'Refresh ' + workspaces[scope].name : 'Refresh team projects';
  async function run(key:string) {
    setOpen(false);
    setBusy(true);
    try { await wake(key); } finally { setBusy(false); }
  }
  return <>
    <Tip label={label}>
      <button id="refresh" aria-label={label} disabled={busy} onClick={() => scope ? run(scope) : setOpen(true)}>
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M20 5v6h-6M4 19v-6h6M20 11a8 8 0 0 0-14-4M4 13a8 8 0 0 0 14 4"/>
        </svg>
      </button>
    </Tip>
    <Modal title="Refresh workspace" open={open} onClose={() => setOpen(false)}>
      <h2>Refresh workspace</h2>
      {targets.map(([key,w]) => <button className="option" key={key} onClick={() => run(key)}>{w.name}</button>)}
      <button onClick={() => setOpen(false)}>Cancel</button>
    </Modal>
  </>;
}

function Header({ready}: {ready:boolean}) {
  return <header className="top">
    <a className="brand" href="/" aria-label="Oner home">
      <svg width="30" height="30" viewBox="0 0 60 60" aria-hidden="true">
        <path fill="currentColor" d="M5 34C4 27 9 21 16 19C13 8 23 3 31 12C40-1 51 9 45 21C62 27 58 51 42 51Q36 51 32 48C25 56 13 54 13 46Q5 45 5 34"/>
        <path stroke="white" strokeWidth="5" strokeLinecap="round" d="M26 29v5m12-6v5"/>
      </svg>Oner
    </a>
    <nav aria-label="Main">
      <a href={path({view:'projects'})} aria-current={view === 'projects' ? 'page' : undefined}>Projects</a>
      <a href={path({view:'people'})} aria-current={view === 'people' ? 'page' : undefined}>People</a>
      {ready && <><Refresh/><Search/></>}
      <Menu.Root>
        <Menu.Trigger aria-label="Settings and tools" aria-current={settings ? 'page' : undefined}>
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" aria-hidden="true">
            <path d="M3 7h8m6 0h4M3 17h3m6 0h9"/><circle cx="14" cy="7" r="3"/><circle cx="9" cy="17" r="3"/>
          </svg>
        </Menu.Trigger>
        <Menu.Portal><Menu.Positioner className="overlay" align="end" sideOffset={6} collisionPadding={12}>
          <Menu.Popup data-slot="dropdown-menu-content" className="menu">
            {Object.entries({settings:'Settings',skills:'Personal skills',workspace:'Workspace'}).map(([key,title]) =>
              <Menu.LinkItem key={key} href={'/?view=' + key} className="option">{title}</Menu.LinkItem>)}
            {!settings && <Menu.LinkItem href={toggle.href} className="option">{agentLabel}</Menu.LinkItem>}
          </Menu.Popup>
        </Menu.Positioner></Menu.Portal>
      </Menu.Root>
    </nav>
  </header>;
}

const desktop = matchMedia('(min-width: 860px)');

function Work() {
  const {item,original,project} = useProjects();
  const [open,setOpen] = useState(desktop.matches);
  useEffect(() => {
    const resize = () => setOpen(desktop.matches);
    desktop.addEventListener('change',resize);
    return () => desktop.removeEventListener('change',resize);
  },[]);
  const title = item?.title ?? project?.name ?? params.get('person') ?? (view === 'projects' ? 'Projects' : view === 'people' ? 'People' : 'Home');
  useEffect(() => { document.title = title + ' · Oner'; },[title]);
  if (params.has('item') ? !item : params.has('project') && !project) {
    const uuid = params.get('item');
    const scope = params.get('scope') || undefined;
    const projectId = params.get('project') ?? '';
    return <main><h1>{original?.agentActivity ? 'Agent record' : 'Item unavailable'}</h1>
      {uuid ? [false,true].map(teamCopy => {
        const target = {uuid,scope,teamCopy};
        return <div key={String(teamCopy)}>
          <DraftCopy item={target} surface="Save changes" label="Unsaved record text"/>
          <DraftCopy item={target} surface="Save details" label="Unsaved details"/>
          <DraftCopy item={target} surface="composer" label="Unsaved comment"/>
        </div>;
      }) : <DraftCopy item={{id:projectId,scope:projectId.split(':')[1]}} surface="composer" label="Unsaved entry"/>}
      {original?.agentActivity ? <a href={toggle.href}>Show this record</a> : <a href="/">Back home</a>}</main>;
  }
  return <>
    {(item || project) && <details className="metadata" open={open} onToggle={event => setOpen(event.currentTarget.open)}>
      <summary>{item ? 'Details' : 'Project details'}</summary>
      {item ? <Properties item={item}/> : project && <ProjectInfo project={project}/>}
    </details>}
    {item ? <main className="detail"><Article item={item}/></main> : project ? <ProjectPage project={project}/> :
      view === 'people' || params.has('person') ? <People/> : view === 'projects' ? <Directory/> : <Home/>}
    <Composer/>
  </>;
}

function App() {
  const {data,error,identification} = usePanel();
  return <Context.Provider value={data ? context(data) : null}>
    <Header ready={!!data}/>
    {settings ? <Settings/> : data ? <><Notices/><Work/></> :
      <main>{error ? <>Could not load projects. <a href={location.href}>Retry</a></> : 'Loading projects…'}</main>}
    {identification && <Identify request={identification}/>}
  </Context.Provider>;
}

createRoot(document.getElementById('app')!).render(<App/>);
void load();
