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

const settings = view === 'settings';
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
      <svg className="wordmark" width="74" height="22" viewBox="0 0 820 244" aria-hidden="true">
        <path fill="currentColor" d="M798 0C810.1 0 820 9.8 820 22C820 34.2 810.1 44 798 44H786C772.7 44 760 49.3 750.6 58.6C741.3 68 736 80.7 736 94V194C736 207.3 730.7 220 721.4 229.4C712 238.7 699.3 244 686 244H548C525.2 244 503 237.6 483.8 225.8L457.8 237.9C447.7 242.5 436.7 244.6 425.6 243.9C414.5 243.1 403.8 239.6 394.5 233.6C385.1 227.7 377.4 219.4 372.1 209.7C366.8 200 364 189.1 364 178V104C364 88.1 357.7 72.8 346.4 61.6C335.2 50.3 319.9 44 304 44C288.1 44 272.8 50.3 261.6 61.6C250.3 72.8 244 88.1 244 104V122C244 154.4 231.1 185.4 208.3 208.3C185.4 231.1 154.4 244 122 244C97.9 244 74.3 236.8 54.2 223.4C34.2 210 18.5 191 9.3 168.7C0.1 146.4 -2.4 121.9 2.3 98.2C7.1 74.5 18.7 52.8 35.7 35.7C52.8 18.7 74.5 7.1 98.2 2.3C121.9 -2.4 146.4 0.1 168.7 9.3C187.9 17.2 204.7 30 217.6 46.2C221.3 40.6 225.6 35.3 230.5 30.5C250 11 276.4 0 304 0C331.6 0 358 11 377.5 30.5C397 50 408 76.4 408 104V178L408 178.7C408.1 182.1 409 185.5 410.7 188.6C412.5 191.8 415 194.6 418.2 196.5C421.3 198.5 424.8 199.7 428.5 200C432.2 200.2 435.9 199.5 439.3 198L449.1 193.4C434.5 173.2 426.3 148.8 426 123.5L426 122C426 93.3 436.1 65.6 454.5 43.6C473 21.6 498.6 6.8 526.8 1.9C555.1 -3.1 584.2 2 609 16.3C633.8 30.7 652.8 53.3 662.6 80.3L662.9 81C667.9 95.4 667.5 111.1 661.6 125.3C655.7 139.6 644.6 151.2 630.5 157.7L540.2 199.6C542.8 199.9 545.4 200 548 200H686C687.6 200 689.1 199.4 690.2 198.2C691.4 197.1 692 195.6 692 194V94C692 69.1 701.9 45.2 719.5 27.5C737.2 9.9 761.1 0 786 0H798ZM151.8 49.9C137.6 44 121.9 42.5 106.8 45.5C91.7 48.5 77.8 55.9 66.8 66.8C55.9 77.8 48.5 91.7 45.5 106.8C42.5 121.9 44 137.6 49.9 151.8C55.8 166.1 65.8 178.3 78.7 186.9C91.5 195.4 106.6 200 122 200C142.7 200 162.5 191.8 177.2 177.2C191.8 162.5 200 142.7 200 122C200 106.6 195.4 91.5 186.9 78.7C178.3 65.8 166.1 55.8 151.8 49.9ZM587 54.5C571.1 45.3 552.5 42 534.5 45.2C516.4 48.4 500 57.8 488.2 71.9C476.5 85.9 470 103.7 470 122C470 141.4 477.2 160 490.2 174.3L612 117.8L612.3 117.6C616.2 115.7 619.3 112.4 621 108.4C622.7 104.2 622.8 99.6 621.3 95.3C615 78.1 602.9 63.6 587 54.5Z"/>
      </svg>
      <svg className="mark" width="30" height="27" viewBox="0 0 942 852" aria-hidden="true">
        <path fill="currentColor" d="M289.7 723.4C322.3 750.7 357.4 775.1 394.7 796.1C405.5 802.2 416.5 808.1 427.6 813.6C356.6 838.9 281.5 852 205.5 852H61C27.3 852 0 824.7 0 791C0 757.3 27.3 730 61 730H205.5C233.8 730 262 727.8 289.7 723.4ZM471 0C533.2 0 594.2 16.5 647.9 47.9C701.6 79.2 746 124.2 776.6 178.4C807.2 232.5 822.8 293.8 822 355.9C821.1 418.1 803.7 478.9 771.6 532.2C736.6 590.4 692.9 642.6 642.3 687.1C594.4 678 547.9 662 504.4 639.5C570.4 595.5 626 537.4 667.1 469.2C688.1 434.5 699.4 394.8 700 354.2C700.5 313.7 690.3 273.7 670.4 238.4C650.4 203 621.5 173.7 586.4 153.2C551.4 132.8 511.6 122 471 122C430.4 122 390.6 132.8 355.6 153.2C320.5 173.7 291.6 203 271.6 238.4C251.7 273.7 241.5 313.7 242 354.2C242.6 394.8 253.9 434.5 274.9 469.2C322.8 548.8 390.5 614.6 471.4 660.3C552.3 706 643.6 730 736.5 730H881C914.7 730 942 757.3 942 791C942 824.7 914.7 852 881 852H736.5C622.6 852 510.6 822.6 411.4 766.5C312.2 710.5 229.2 629.7 170.4 532.2C138.3 478.9 120.9 418.1 120 355.9C119.2 293.8 134.8 232.5 165.4 178.4C196 124.2 240.4 79.2 294.1 47.9C347.8 16.5 408.8 0 471 0Z"/>
      </svg>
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
            <Menu.LinkItem href="/?view=settings" className="option">Settings</Menu.LinkItem>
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
