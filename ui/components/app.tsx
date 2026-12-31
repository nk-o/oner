import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type MouseEventHandler } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { PanelLeft, StickyNote, X } from 'lucide-react';
import { Beside, BesideContext, fitsAtFirst, useBesideState, wantedAtFirst } from './beside';
import { ChatContext, useChatIndex } from './chat-data';
import { Chats } from './chats';
import { Modal, single, turned } from './controls';
import { DeskContext, DeskProvider, useDesk } from './desk';
import { Dock, Toast } from './dock';
import { DraftCopy } from './forms';
import { ContextMenu } from './menu';
import { agents, chatPage, Context, kept, opened as address, place, placePath, settings, tabName, useProjects } from './model';
import { Notes } from './notes';
import { OnPage, RecordPage } from './page';
import { People, useMedia } from './people';
import { BesideList } from './place';
import { ProductSwitch } from './product';
import { Mark } from './rows';
import { Settings } from './settings';
import { Phone, Sheet, useSheet } from './sheet';
import { ShelfProvider, useShelf } from './shelf';
import { Side, useSideWidth } from './side';
import { useWatch } from './run';
import { context, leave, load, navigate, usePanel, wake } from './store';
import { Unsaved } from './unsaved';
import { EventsProvider, inColumns, useView } from './view';
import { Sorter, Tabs, View } from './views';

const wordmark = <svg className="wordmark" width="67" height="20" viewBox="0 0 820 244" aria-hidden="true"><path fill="currentColor" d="M798 0C810.1 0 820 9.8 820 22C820 34.2 810.1 44 798 44H786C772.7 44 760 49.3 750.6 58.6C741.3 68 736 80.7 736 94V194C736 207.3 730.7 220 721.4 229.4C712 238.7 699.3 244 686 244H548C525.2 244 503 237.6 483.8 225.8L457.8 237.9C447.7 242.5 436.7 244.6 425.6 243.9C414.5 243.1 403.8 239.6 394.5 233.6C385.1 227.7 377.4 219.4 372.1 209.7C366.8 200 364 189.1 364 178V104C364 88.1 357.7 72.8 346.4 61.6C335.2 50.3 319.9 44 304 44C288.1 44 272.8 50.3 261.6 61.6C250.3 72.8 244 88.1 244 104V122C244 154.4 231.1 185.4 208.3 208.3C185.4 231.1 154.4 244 122 244C97.9 244 74.3 236.8 54.2 223.4C34.2 210 18.5 191 9.3 168.7C0.1 146.4 -2.4 121.9 2.3 98.2C7.1 74.5 18.7 52.8 35.7 35.7C52.8 18.7 74.5 7.1 98.2 2.3C121.9 -2.4 146.4 0.1 168.7 9.3C187.9 17.2 204.7 30 217.6 46.2C221.3 40.6 225.6 35.3 230.5 30.5C250 11 276.4 0 304 0C331.6 0 358 11 377.5 30.5C397 50 408 76.4 408 104V178L408 178.7C408.1 182.1 409 185.5 410.7 188.6C412.5 191.8 415 194.6 418.2 196.5C421.3 198.5 424.8 199.7 428.5 200C432.2 200.2 435.9 199.5 439.3 198L449.1 193.4C434.5 173.2 426.3 148.8 426 123.5L426 122C426 93.3 436.1 65.6 454.5 43.6C473 21.6 498.6 6.8 526.8 1.9C555.1 -3.1 584.2 2 609 16.3C633.8 30.7 652.8 53.3 662.6 80.3L662.9 81C667.9 95.4 667.5 111.1 661.6 125.3C655.7 139.6 644.6 151.2 630.5 157.7L540.2 199.6C542.8 199.9 545.4 200 548 200H686C687.6 200 689.1 199.4 690.2 198.2C691.4 197.1 692 195.6 692 194V94C692 69.1 701.9 45.2 719.5 27.5C737.2 9.9 761.1 0 786 0H798ZM151.8 49.9C137.6 44 121.9 42.5 106.8 45.5C91.7 48.5 77.8 55.9 66.8 66.8C55.9 77.8 48.5 91.7 45.5 106.8C42.5 121.9 44 137.6 49.9 151.8C55.8 166.1 65.8 178.3 78.7 186.9C91.5 195.4 106.6 200 122 200C142.7 200 162.5 191.8 177.2 177.2C191.8 162.5 200 142.7 200 122C200 106.6 195.4 91.5 186.9 78.7C178.3 65.8 166.1 55.8 151.8 49.9ZM587 54.5C571.1 45.3 552.5 42 534.5 45.2C516.4 48.4 500 57.8 488.2 71.9C476.5 85.9 470 103.7 470 122C470 141.4 477.2 160 490.2 174.3L612 117.8L612.3 117.6C616.2 115.7 619.3 112.4 621 108.4C622.7 104.2 622.8 99.6 621.3 95.3C615 78.1 602.9 63.6 587 54.5Z"/></svg>;

function Skeleton() {
  return <div className="skeleton" aria-busy="true">
    <span role="status" className="sr-only">Loading projects…</span>
    <i/>{[72,54,64,46,58].map(width => <div key={width}><b/><i style={{width: width + '%'}}/></div>)}
  </div>;
}

// Open notes stay until their cross is pressed. The columns, and a record where there is no room beside it, take their place for a while;
// the button brings them over the page. desk.css finds that room at the same width.
const beyond = (side: number) => side + 1100, covers = (wall: boolean, wide: boolean) => wall || !!address && !wide;

// The page before its data: both sidebars already stand where the person left them, and the text beside the notes.
function Loading() {
  const {width} = useSideWidth(), notes = kept('notes') === 'on' && !covers(inColumns(), innerWidth >= beyond(width)), fits = fitsAtFirst(width, notes), wanted = wantedAtFirst();
  return <div className="o-app o-side" style={{'--side': width + 'px'} as CSSProperties}><div className="o-left"/><div className="o-main" data-notes={notes || undefined} data-beside={fits && wanted || undefined}><div className="o-page"><div className="o-col"><Skeleton/></div></div></div>
    {fits && <aside className="o-beside" data-docked data-open={wanted || undefined}/>}</div>;
}

function agentLink() {
  const url = new URL(location.href);
  url.searchParams.set('agents', '1');
  return url.href;
}

function MissingRecord({at}: {at: NonNullable<typeof address>}) {
  const {original} = useProjects();
  const {uuid, scope} = original ?? {uuid: at.ref, scope: at.scope};
  return <section className="o-task o-missing"><header className="o-lead"><Unsaved/><button type="button" className="o-act" aria-label="Close" onClick={() => leave()}><X size={19}/></button></header>
    <div><h1>{original?.agentActivity ? 'Agent record' : 'Item unavailable'}</h1>
      <DraftCopy unavailable item={{uuid, scope}} surface="Save changes" label="Unsaved record text"/>
      <DraftCopy unavailable item={{uuid, scope}} surface="composer" label="Unsaved comment"/>
      {original?.agentActivity ? <a className="o-chip" href={agentLink()}>Show this record</a> : <a className="o-chip" href="/">Back home</a>}</div></section>;
}

function LostProject() {
  return usePanel(state => state.waiting) ? <Skeleton/> : <div className="o-calm"><h1>This {place.project ? 'project' : 'group'} is unavailable</h1><a className="o-chip" href="/">See all projects</a></div>;
}

function Shell() {
  useWatch();
  const page = usePanel(state => state.page), waiting = usePanel(state => state.waiting);
  const {item, project, group} = useProjects();
  const {sorting, sort, clear, writable} = useDesk(), {settings: arranged, stays} = useShelf();
  const {grouping} = useView(), wall = place.tab === 'backlog' && grouping === 'columns', size = useSideWidth();
  const chatting = !!chatPage && !address, chats = useChatIndex(chatting);
  // `over`: their button brought the notes back over a page that had taken their place.
  // A phone shows them over the whole page, so there nobody meets them on coming back.
  const phone = useContext(Phone), [notes, keepNotes] = useState(() => !phone && kept('notes') === 'on'), [over, setOver] = useState(false);
  const covered = covers(wall, useMedia(`(min-width: ${beyond(size.width)}px)`)) || chatting, shown = notes && (!covered || over), noted = useSheet(shown, () => document.querySelector<HTMLElement>('.o-notes-btn'));
  // Notes that are out of sight leave their room to the sidebar.
  const beside = useBesideState(shown && !wall);
  const [drawer, setDrawer] = useState(false);
  const opened = !!address, here = JSON.stringify([place, agents, !!chatPage]);
  const lost = place.project ? !project : !!place.group && !group;
  const unreachable = usePanel(state => state.lost);
  const loadingMap = !!project?.mapped && !project.map && (place.tab === 'product' || place.tab === 'backlog' && !unreachable);
  // About a page that is not there the sidebar has nothing to say.
  const nothing = chatting || !waiting && (opened ? !item : lost), docked = beside.docked && !nothing;
  // The settings of a group, opened from the list of projects, lie over the page, and over them what a change made there says, with its Undo.
  const carded = !!arranged && !drawer;
  // A link would take the words being written in the sidebar, or in the settings of a group, along.
  useEffect(() => {
    const hold = (event: MouseEvent) => {
      if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || !(event.target as Element).closest('a[href]:not([target])') || !stays()) return;
      event.preventDefault();
      event.stopPropagation();
    };
    document.addEventListener('click', hold, true);
    return () => document.removeEventListener('click', hold, true);
  });
  const showProjects: MouseEventHandler = event => { if (!stays()) { single(event); setDrawer(true); } };
  function setNotes(on: boolean) { kept('notes', on ? 'on' : 'off'); keepNotes(on); setOver(on); }
  // On a phone they go with the page they lay over, also when their button goes with it, as it does for Chats.
  useEffect(() => { if (phone && notes) setNotes(false); else setOver(false); }, [wall, page]);
  // Picks wait behind a record or Settings; sorting ends as soon as another page opens.
  useEffect(() => clear(), [here]);
  useEffect(() => sort(false), [here, page]);
  useLayoutEffect(turned, [page]);
  const adds = opened || place.tab !== 'product' || !!project && writable.includes(project);
  const title = settings !== undefined ? 'Settings' : chatting ? 'Chats' : item?.title ?? [place.person, project?.name ?? group?.name, tabName(place.tab, project)].filter(Boolean).join(' · ');
  useEffect(() => { document.title = title + ' · Oner'; }, [title]);
  return <ChatContext.Provider value={chats}><BesideContext.Provider value={beside}><div className="o-app o-side" data-moving={size.moving || undefined} style={{'--side': size.width + 'px'} as CSSProperties}>
    <Side size={size} drawer={drawer} close={() => setDrawer(false)} wordmark={wordmark} notes={phone ? undefined : {shown, set: setNotes}}/>
    <div className="o-main" role="main" data-chatting={chatting || undefined} data-opened={opened || undefined} data-notes={shown && !covered || undefined} data-beside={docked || undefined}>
      {chatPage ? <Chats key={chats?.version} url={chatPage} active={chatting && settings === undefined} projects={showProjects}/> : <><div className="o-bar" inert={opened}><span className="o-from"><button type="button" className="o-round o-burger" aria-label="Projects" onClick={showProjects}><PanelLeft size={18}/></button>
          {/* The sidebar says where the person is; without it the name stands here and brings the sidebar back. */}
          {!docked && (project || group) && <button type="button" className="o-pill" aria-expanded={beside.shown} aria-controls="beside" onClick={event => beside.turn(true, event.currentTarget)}>{project && <Mark id={project.id}/>}<span>{(project ?? group)!.name}</span></button>}</span>
        <Tabs/><span className="o-to"><Unsaved/>{place.tab === 'product' && (!project || project.mapped) ? <ProductSwitch/> : !docked && <People bar/>}
          {noted && <Sheet label="Notes" open={shown} setOpen={setNotes} trigger={<button type="button" className="o-round o-notes-btn" aria-label="Notes"><StickyNote size={18}/></button>}>
            <Notes close={() => setNotes(false)}/></Sheet>}</span></div>
      <div className="o-page" key={here} inert={opened}><div className={wall ? 'o-wall' : 'o-col'}>
        {!lost && !opened && !sorting && settings === undefined && <h1 className="sr-only">{[place.person, project?.name ?? group?.name ?? 'All projects', tabName(place.tab, project)].filter(Boolean).join(' · ')}</h1>}
        {lost ? <LostProject/> : !opened && loadingMap ? unreachable ? <div className="o-calm"><h2>Could not load the map</h2><button type="button" className="o-chip" onClick={() => void wake()}>Retry</button></div> : <Skeleton/> : <View aside={docked}/>}</div></div></>}
      {!noted && shown && <Notes close={() => setNotes(false)}/>}
      <RecordPage page={page}>{address && (item ? <OnPage item={item}/> :
        waiting ? <Skeleton/> : <MissingRecord at={address}/>)}</RecordPage>
      {adds && <Dock toast={!drawer && !carded && !chatting}/>}
      {(chatting || !adds) && !drawer && !carded && <Toast/>}</div>
    {!nothing && <Beside/>}{!opened && !chatting && <BesideList/>}
    {carded && !drawer && createPortal(<div className="o-heard" style={{'--side': size.width + 'px'} as CSSProperties}><Toast/></div>, document.body)}
    <Sorter/>
    <ContextMenu about={id => {
      if (id !== project?.id || opened) {
        if (stays()) return;
        // A new page dismisses the previous drawer. Open this project's details after that change.
        flushSync(() => navigate(placePath({project: id, tab: 'today'})));
      }
      setDrawer(false);
      beside.turn(true);
    }}/>
  </div></BesideContext.Provider></ChatContext.Provider>;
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

function closeSettings(discard = false) {
  const drafts = document.querySelectorAll<HTMLFormElement>('.o-settings form[data-dirty]');
  if (drafts.length) {
    if (!discard) return;
    // Only the cross discards names. Clear those drafts before leave checks the page for unsaved work.
    flushSync(() => drafts.forEach(form => form.reset()));
  }
  leave();
}

/** Settings open before the projects are there and stay as those come. A sheet of theirs shows the messages of the desk. */
function Preferences() {
  return <DeskContext.Provider value={usePanel(state => state.desk)!}><Modal title="Settings" open={settings !== undefined} onClose={closeSettings}>
    <button type="button" className="o-act o-leave" aria-label="Close settings" onClick={() => closeSettings(true)}><X size={18}/></button><Settings/></Modal></DeskContext.Provider>;
}

function App() {
  const data = usePanel(state => state.data), error = usePanel(state => state.error);
  const value = useMemo(() => data ? context(data) : null, [data]);
  return <Phone.Provider value={useMedia('(max-width: 760px)')}><Context.Provider value={value}><Heard/>
    {data ? <DeskProvider><ShelfProvider><EventsProvider><Shell/></EventsProvider></ShelfProvider></DeskProvider> :
      error ? <div className="o-calm" role="main"><h1>Could not load projects</h1><a className="o-chip" href={location.href}>Retry</a></div> : <Loading/>}
    <Preferences/>
  </Context.Provider></Phone.Provider>;
}

createRoot(document.getElementById('app')!).render(<App/>);
void load();
