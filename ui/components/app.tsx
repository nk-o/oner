import { useEffect, useMemo, useReducer, useRef, useState, useSyncExternalStore, type ComponentProps, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { ChevronDown, PanelLeft, StickyNote, X } from 'lucide-react';
import { About, AboutGroup } from './about';
import { Card } from './card';
import { Modal, Pop, Tip } from './controls';
import { DeskProvider, useDesk } from './desk';
import { Dock, Toast } from './dock';
import { DraftCopy } from './forms';
import { ContextMenu } from './menu';
import { agents, Context, kept, opened as address, place, placePath, settings, tabs, useProjects, type RecordItem } from './model';
import { Notes } from './notes';
import { Panel, useRecordStep } from './panel';
import { Initial, Mark } from './rows';
import { Settings } from './settings';
import { ShelfProvider, useShelf } from './shelf';
import { Side, useSideWidth } from './side';
import { context, leave, load, navigate, usePanel } from './store';
import { Unsaved } from './unsaved';
import { Sorter, Tabs, useGrouping, View } from './views';

const wordmark = <svg className="wordmark" width="67" height="20" viewBox="0 0 820 244" aria-hidden="true"><path fill="currentColor" d="M798 0C810.1 0 820 9.8 820 22C820 34.2 810.1 44 798 44H786C772.7 44 760 49.3 750.6 58.6C741.3 68 736 80.7 736 94V194C736 207.3 730.7 220 721.4 229.4C712 238.7 699.3 244 686 244H548C525.2 244 503 237.6 483.8 225.8L457.8 237.9C447.7 242.5 436.7 244.6 425.6 243.9C414.5 243.1 403.8 239.6 394.5 233.6C385.1 227.7 377.4 219.4 372.1 209.7C366.8 200 364 189.1 364 178V104C364 88.1 357.7 72.8 346.4 61.6C335.2 50.3 319.9 44 304 44C288.1 44 272.8 50.3 261.6 61.6C250.3 72.8 244 88.1 244 104V122C244 154.4 231.1 185.4 208.3 208.3C185.4 231.1 154.4 244 122 244C97.9 244 74.3 236.8 54.2 223.4C34.2 210 18.5 191 9.3 168.7C0.1 146.4 -2.4 121.9 2.3 98.2C7.1 74.5 18.7 52.8 35.7 35.7C52.8 18.7 74.5 7.1 98.2 2.3C121.9 -2.4 146.4 0.1 168.7 9.3C187.9 17.2 204.7 30 217.6 46.2C221.3 40.6 225.6 35.3 230.5 30.5C250 11 276.4 0 304 0C331.6 0 358 11 377.5 30.5C397 50 408 76.4 408 104V178L408 178.7C408.1 182.1 409 185.5 410.7 188.6C412.5 191.8 415 194.6 418.2 196.5C421.3 198.5 424.8 199.7 428.5 200C432.2 200.2 435.9 199.5 439.3 198L449.1 193.4C434.5 173.2 426.3 148.8 426 123.5L426 122C426 93.3 436.1 65.6 454.5 43.6C473 21.6 498.6 6.8 526.8 1.9C555.1 -3.1 584.2 2 609 16.3C633.8 30.7 652.8 53.3 662.6 80.3L662.9 81C667.9 95.4 667.5 111.1 661.6 125.3C655.7 139.6 644.6 151.2 630.5 157.7L540.2 199.6C542.8 199.9 545.4 200 548 200H686C687.6 200 689.1 199.4 690.2 198.2C691.4 197.1 692 195.6 692 194V94C692 69.1 701.9 45.2 719.5 27.5C737.2 9.9 761.1 0 786 0H798ZM151.8 49.9C137.6 44 121.9 42.5 106.8 45.5C91.7 48.5 77.8 55.9 66.8 66.8C55.9 77.8 48.5 91.7 45.5 106.8C42.5 121.9 44 137.6 49.9 151.8C55.8 166.1 65.8 178.3 78.7 186.9C91.5 195.4 106.6 200 122 200C142.7 200 162.5 191.8 177.2 177.2C191.8 162.5 200 142.7 200 122C200 106.6 195.4 91.5 186.9 78.7C178.3 65.8 166.1 55.8 151.8 49.9ZM587 54.5C571.1 45.3 552.5 42 534.5 45.2C516.4 48.4 500 57.8 488.2 71.9C476.5 85.9 470 103.7 470 122C470 141.4 477.2 160 490.2 174.3L612 117.8L612.3 117.6C616.2 115.7 619.3 112.4 621 108.4C622.7 104.2 622.8 99.6 621.3 95.3C615 78.1 602.9 63.6 587 54.5Z"/></svg>;

// Whose work is on screen: everyone's, or one person's.
function useMedia(query: string) {
  const [watch, matches] = useMemo(() => {
    const media = matchMedia(query);
    return [(listener: () => void) => { media.addEventListener('change', listener); return () => media.removeEventListener('change', listener); }, () => media.matches];
  }, [query]);
  return useSyncExternalStore(watch, matches);
}

function People() {
  const small = useMedia('(max-width: 420px)');
  const {project, roster, workspaces, projects} = useProjects();
  const {isMe} = useDesk();
  const scopes = project ? [project.scope] : [...Object.keys(workspaces), ...(projects.some(p => !p.scope) ? [undefined] : [])];
  const people = new Map<string, string | undefined>();
  for (const scope of scopes) for (const name of roster(scope)) if (!people.has(name)) people.set(name, scope);
  if (people.size < 2 && !place.person) return null;
  const list = [...people].sort(([a], [b]) => Number(isMe(b)) - Number(isMe(a)));
  const href = (name: string) => placePath({...place, person: place.person === name ? undefined : name, team: undefined});
  const face = ([name, scope]: [string, string | undefined]) => <Tip key={name} label={place.person === name ? 'Show everyone' : 'Only ' + name}>
    <a href={href(name)} aria-label={'Only ' + name} aria-current={place.person === name || undefined}><Initial name={name} scope={scope}/></a></Tip>;
  // The person on screen stays in sight when the list folds. On a phone it leaves room for the project's name.
  const [most, first] = small ? [2, 1] : [5, 4];
  const shown = list.filter(([name], at) => list.length <= most || at < first || name === place.person), rest = list.filter(entry => !shown.includes(entry));
  return <div className="o-people" role="group" aria-label="Whose tasks">{shown.map(face)}
    {!!rest.length && <Pop label="More people" trigger={<button type="button" aria-label={rest.length + ' more people'}>+{rest.length}</button>}>{close => <div className="o-list" onClick={close}>{rest.map(([name, scope]) =>
      <a key={name} className="o-proj" href={href(name)}><Initial name={name} scope={scope}/><span>{name}</span></a>)}</div>}</Pop>}</div>;
}

function Skeleton() {
  return <div className="skeleton" aria-busy="true">
    <span role="status" className="sr-only">Loading projects…</span>
    <i/>{[72,54,64,46,58].map(width => <div key={width}><b/><i style={{width: width + '%'}}/></div>)}
  </div>;
}

// The page before its data: the sidebar already has the width the person left it at.
function Loading() {
  const {width} = useSideWidth();
  return <div className="o-app o-side" style={{'--side': width + 'px'} as CSSProperties}><div className="o-left"/><div className="o-main"><div className="o-page"><div className="o-col"><Skeleton/></div></div></div></div>;
}

function agentLink() {
  const url = new URL(location.href);
  url.searchParams.set('agents', '1');
  return url.href;
}

// The panel keeps the last of these while it goes down, when the address no longer names the record.
function Opened({item, at, children}: {item?: RecordItem; at: NonNullable<typeof address>; children: ReactNode}) {
  const {original} = useProjects();
  const waiting = usePanel(state => state.waiting);
  const {uuid, scope} = original ?? {uuid: at.ref, scope: at.scope};
  if (item) return <Card item={item}>{children}</Card>;
  if (waiting) return <><Skeleton/>{children}</>;
  return <><section className="o-task o-missing"><header><button type="button" className="o-act" aria-label="Close" onClick={() => leave()}><X size={19}/></button></header>
    <div><h1>{original?.agentActivity ? 'Agent record' : 'Item unavailable'}</h1>
      <DraftCopy unavailable item={{uuid, scope}} surface="Save changes" label="Unsaved record text"/>
      <DraftCopy unavailable item={{uuid, scope}} surface="composer" label="Unsaved comment"/>
      {original?.agentActivity ? <a className="o-chip" href={agentLink()}>Show this record</a> : <a className="o-chip" href="/">Back home</a>}</div></section>{children}</>;
}


function LostProject() {
  return usePanel(state => state.waiting) ? <Skeleton/> : <div className="o-calm"><h1>This {place.project ? 'project' : 'group'} is unavailable</h1><a className="o-chip" href="/">See all projects</a></div>;
}

function Shell() {
  const page = usePanel(state => state.page);
  const {item, project, group} = useProjects();
  const {sorting, sort, clear} = useDesk(), {settings: arranged, stays} = useShelf();
  const size = useSideWidth();
  const grouping = useGrouping();
  const [drawer, setDrawer] = useState(false);
  const about = useState(false);
  const opened = !!address, here = JSON.stringify([place, agents]);
  const phone = useMedia('(max-width: 760px)'), record = useRecordStep(phone), [, cleared] = useReducer(n => n + 1, 0);
  // A message never covers the answers to a question, so it lies above them. The open drawer covers the page, so it lies over that.
  const asks = opened && !!item?.question;
  const wall = place.tab === 'backlog' && grouping.grouping === 'columns';
  const lost = place.project ? !project : !!place.group && !group;
  // What a project or a group is lies over the page, and over it what a change made there says, with its Undo.
  const carded = about[0] && !!(project || group) || !!arranged && !drawer;
  const card: Pick<ComponentProps<typeof Pop>, 'still'|'align'|'className'|'state'> = {still: true, align: 'start', className: 'o-slip', state: [about[0], on => { if (on || !stays()) about[1](on); }]};
  // A link beside the card, in it, or beside the settings of a group would take the words being written there along.
  useEffect(() => {
    if (!about[0] && !arranged) return;
    const hold = (event: MouseEvent) => {
      if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || !(event.target as Element).closest('a[href]:not([target])') || !stays()) return;
      event.preventDefault();
      event.stopPropagation();
    };
    document.addEventListener('click', hold, true);
    return () => document.removeEventListener('click', hold, true);
  });
  // Open notes stay until their cross is pressed. The columns, and a record where there is no room beside it, take their
  // place for a while; the button brings them over the page. desk.css finds that room at the same width.
  const roomy = useMedia(`(min-width: ${size.width + 1100}px)`);
  // At its full height the record leaves nothing of the list in sight, and the keyboard stays on it. Columns stay in use
  // while at least 45px of them show at each side.
  const beside = useMedia(`(min-width: ${size.width + 958}px)`), under = opened && record.step === 2 && !(wall && beside);
  const [notes, keepNotes] = useState(() => kept('notes') === 'on');
  const [over, setOver] = useState(false);
  const covered = wall || opened && !roomy, shown = notes && (!covered || over);
  function setNotes(on: boolean) { kept('notes', on ? 'on' : 'off'); keepNotes(on); setOver(on); }
  useEffect(() => setOver(false), [covered, page]);
  useEffect(() => { clear(); sort(false); }, [here]);
  const title = settings !== undefined ? 'Settings' : item?.title ?? [place.person, project?.name ?? group?.name, tabs[place.tab]].filter(Boolean).join(' · ');
  useEffect(() => { document.title = title + ' · Oner'; }, [title]);
  return <div className="o-app o-side" data-moving={size.moving || undefined} style={{'--side': size.width + 'px'} as CSSProperties}>
    <Side size={size} drawer={drawer} close={() => setDrawer(false)} wordmark={wordmark} notes={phone ? undefined : {shown, set: setNotes}}/>
    <div className="o-main" role="main" data-opened={opened || undefined} data-notes={shown && !covered || undefined} style={{'--tall': record.tall} as CSSProperties}>
      <div className="o-bar" inert={under && phone}><span className="o-from"><button type="button" className="o-round o-burger" aria-label="Projects" onClick={() => { if (!stays()) setDrawer(true); }}><PanelLeft size={18}/></button>
          {project && <Pop label="About this project" {...card} trigger={<button type="button" className="o-pill"><Mark id={project.id}/><span>{project.name}</span><ChevronDown size={15}/></button>}>
            <About project={project}/></Pop>}
          {group && <Pop key={group.id} label="About this group" {...card} trigger={<button type="button" className="o-pill"><span>{group.name}</span><ChevronDown size={15}/></button>}>{close =>
            <AboutGroup group={group} close={close}/>}</Pop>}</span>
        <Tabs/><span className="o-to"><Unsaved/><People/>
          {phone && <button type="button" className="o-round o-notes-btn" aria-label="Notes" aria-pressed={shown} onClick={() => setNotes(!shown)}><StickyNote size={18}/></button>}</span></div>
      <div className="o-page" key={here} inert={under}><div className={wall ? 'o-wall' : 'o-col'}>
        {!lost && !opened && !sorting && settings === undefined && <h1 className="sr-only">{[place.person, project?.name ?? group?.name ?? 'All projects', tabs[place.tab]].filter(Boolean).join(' · ')}</h1>}
        {lost ? <LostProject/> : <View {...grouping}/>}</div></div>
      {shown && <Notes close={() => setNotes(false)}/>}
      <Panel open={opened} page={page} size={record} close={() => leave(item)} cleared={cleared}>{address && <Opened item={item} at={address}>{asks && !drawer && !carded && <Toast/>}</Opened>}</Panel>
      <Dock toast={!asks && !drawer && !carded}/></div>
    {drawer && <Toast/>}
    {carded && !drawer && createPortal(<div className="o-heard" style={{'--side': size.width + 'px'} as CSSProperties}><Toast/></div>, document.body)}
    {sorting && <Sorter/>}
    <ContextMenu about={id => { if (id !== project?.id && stays()) return; if (id !== project?.id) navigate(placePath({project: id, tab: 'today'})); setDrawer(false); about[1](true); }}/>
  </div>;
}

// A page load announced the new page's title; a page shown in place says it here.
function Heard() {
  const page = usePanel(state => state.page), waiting = usePanel(state => state.waiting);
  const [heard, setHeard] = useState('');
  const shown = useRef(page);
  const unheard = useRef(false);
  useEffect(() => {
    if (page !== shown.current) [shown.current, unheard.current] = [page, true];
    if (!unheard.current || waiting) return;
    unheard.current = false;
    setHeard('');
    const timer = setTimeout(() => setHeard(document.title), 50);
    return () => clearTimeout(timer);
  }, [page, waiting]);
  return <p aria-live="polite" className="sr-only">{heard}</p>;
}

function App() {
  const data = usePanel(state => state.data), error = usePanel(state => state.error);
  const value = useMemo(() => data ? context(data) : null, [data]);
  return <Context.Provider value={value}><Heard/>
    {data ? <DeskProvider><ShelfProvider><Shell/></ShelfProvider></DeskProvider> :
      error ? <div className="o-calm" role="main"><h1>Could not load projects</h1><a className="o-chip" href={location.href}>Retry</a></div> : <Loading/>}
    <Modal title="Settings" open={settings !== undefined} onClose={() => leave()}>
      <button type="button" className="o-act o-leave" aria-label="Close settings" onClick={() => leave()}><X size={18}/></button><Settings/></Modal>
  </Context.Provider>;
}

createRoot(document.getElementById('app')!).render(<App/>);
void load();
