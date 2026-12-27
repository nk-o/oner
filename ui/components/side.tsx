// The project list. Its edge drags; past the smallest width it becomes a rail of logos at the same place.
import { Fragment, useContext, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactElement } from 'react';
import { ChevronDown, CloudOff, Layers, Plus, StickyNote } from 'lucide-react';
import { Menu } from '@base-ui/react/menu';
import { useGroupWritable } from './about';
import { ChatContext } from './chat-data';
import { Modal, overlaid, Pop, Refused, single, Tip, useSend } from './controls';
import { useDesk, useToastHeight } from './desk';
import { agents, chatPage, kept, placePath, projectSearchText, settingsPath, useProjects } from './model';
import { useMedia } from './people';
import { Initial } from './rows';
import { Glyph } from './glyphs';
import { Search } from './search';
import { navigate, usePanel, wake } from './store';
import { Manage, NewProject } from './manage';
import { Line, ProjectLine, seat, Sign, told, useMoreDrop, useOutDrop, useShelf, type Node } from './shelf';

function AddProject({children, done}: {children: ReactElement; done?: () => void}) {
  const {canMove, stays} = useShelf(), {workspaces, projectFor} = useProjects();
  const [open, set] = useState(false);
  if (!projectFor('personal') && !Object.keys(workspaces).some(scope => workspaces[scope].members && canMove(scope))) return null;
  return <Pop label="New project" align="start" className="o-setup" state={[open, next => { if (!stays()) set(next); }]} trigger={children}>
    {close => <NewProject done={() => { close(); done?.(); }}/>}
  </Pop>;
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
  const {rest, all, stays} = useShelf();
  const [query, setQuery] = useState(''), [open, set] = useState(false);
  // A new project is written in a card of its own, which goes with this one.
  return <Pop label="Projects" side="right" tip={tip} align="start" className="o-switch" state={[open, next => { if (!stays()) set(next); }]} trigger={children}>{close => {
    const found = all.filter(p => projectSearchText(p).toLowerCase().includes(query.trim().toLowerCase()));
    return <>
      <input type="search" aria-label="Find a project" placeholder="Find a project…" value={query} onChange={event => setQuery(event.target.value)}
        onKeyDown={event => { if (event.key === 'Enter' && found[0]) { close(); setQuery(''); navigate(placePath({project: found[0].id, tab: 'today'})); } }}/>
      <div className="o-list" onClick={event => { if ((event.target as Element).closest('a[href]')) { setQuery(''); close(); } }}>
        {!query ? <Rest list={rest}/> : found.length ? found.map(p => <ProjectLine key={p.id} project={p}/>) : <p>No project with this name</p>}</div>
      <AddProject done={close}><button type="button" className="o-proj o-add"><i className="o-all"><Plus size={16}/></i><span>New project</span></button></AddProject>
    </>;
  }}</Pop>;
}

function agentToggle() {
  const url = new URL(location.href);
  if (agents) url.searchParams.delete('agents');
  else url.searchParams.set('agents', '1');
  return url.pathname + url.search;
}

type Asked = {scope: string; what: 'share' | 'reset'};
// Both change more than one move can put back, so they ask first.
function TeamOrder({scope, what, close}: Asked & {close: () => void}) {
  const {workspace, groups} = useProjects(), {share, reset} = useShelf(), {show} = useDesk();
  const {busy, error, send} = useSend();
  const [mine] = useState(() => groups?.filter(g => g.scope === scope && g.personal).map(g => '“' + g.name + '”') ?? []);
  return <form className="add-file" onSubmit={event => { event.preventDefault(); void send(async () => {
    await (what === 'share' ? share : reset)(scope);
    close();
    show({text: what === 'share' ? 'Everyone starts from this order now' : 'Back to the team’s order'});
  }); }}>
    <p>{what === 'share' ? `Everyone in ${workspace(scope)!.name} will start from your order and your groups. What people moved for themselves stays where they put it.` :
      'Your list goes back to the team’s order.' + (!mine.length ? '' : mine.length === 1 ? ` Your group ${mine[0]} is deleted; its projects stay.` : ` Your groups ${mine.join(', ')} are deleted; their projects stay.`)}</p>
    <Refused error={error}/>
    <div className="actions"><button type="button" disabled={busy} onClick={close}>Cancel</button>
      {/* Not disabled while it works: that would drop the focus, and a second press does nothing. */}
      <button type="submit" className="primary" aria-busy={busy}>{busy ? 'Saving…' : what === 'share' ? 'Set for the team' : 'Go back'}</button></div>
  </form>;
}

function Me() {
  const {me, account, workspaceLabel} = useProjects(), {own} = useShelf();
  const [asked, ask] = useState<Asked>();
  const name = account?.name ?? me;
  return <><Menu.Root modal={false}><Menu.Trigger className="o-me" aria-label="Settings and tools"><Initial name={name} scope={account?.scope}/><span>{name}</span></Menu.Trigger>
    <Menu.Portal><Menu.Positioner className="overlay" side="top" align="start" sideOffset={6} collisionPadding={12}><Menu.Popup className="menu o-menu">
      <Menu.LinkItem closeOnClick href={settingsPath()} className="option"><i className="o-ic"><Glyph name="settings"/></i><span>Settings</span></Menu.LinkItem>
      {own.map(({scope, leads, back}) => { const team = workspaceLabel(scope) ?? 'the team'; return <Fragment key={scope}>
        {leads && <Menu.Item className="option" onClick={() => ask({scope, what: 'share'})}><i className="o-ic"><Glyph name="team"/></i><span>Set my order for {team}</span></Menu.Item>}
        {back && <Menu.Item className="option" onClick={() => ask({scope, what: 'reset'})}><i className="o-ic"><Glyph name="reopen"/></i><span>Back to {team}’s order</span></Menu.Item>}</Fragment>; })}
      {account && <Menu.Item className="option" onClick={() => void wake()}><i className="o-ic"><Glyph name="refresh"/></i><span>Refresh team projects</span></Menu.Item>}
      <Menu.LinkItem closeOnClick href={agentToggle()} className="option"><i className="o-ic"><Glyph name="prompt"/></i><span>{agents ? 'Hide agent activity' : 'Show agent activity'}</span></Menu.LinkItem>
    </Menu.Popup></Menu.Positioner></Menu.Portal></Menu.Root>
    <Modal title={asked?.what === 'reset' ? 'Back to the team’s order' : 'Set my order for the team'} open={!!asked} onClose={() => ask(undefined)}>{asked && <TeamOrder {...asked} close={() => ask(undefined)}/>}</Modal></>;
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
  const {project, group, workspace, account} = useProjects();
  const chats = useContext(ChatContext), count = chats?.rooms?.reduce((n, room) => n + room.unread + (room.threadUnread ?? 0), 0);
  const label = count ? `Chats, ${count} unread` : 'Chats';
  const {main, rest, nodeOf, settings, setSettings, stays} = useShelf();
  const drop = useMoreDrop(), out = useOutDrop();
  const kin = rest.flatMap(n => n.list), more = kin.length + (kin.length === 1 ? ' more project' : ' more projects'), about = nodeOf(settings);
  const writable = useGroupWritable(about?.group);
  const [all, setAll] = useState(false);
  const {width, setWidth, setMoving} = size;
  const side = useRef<HTMLElement>(null), held = useRef(false);
  const page = usePanel(state => state.page), phone = useMedia('(max-width: 760px)');
  useLayoutEffect(() => { if (drawer) close(); }, [page, phone]);
  useEffect(() => {
    if (!drawer) return;
    const behind = document.querySelectorAll<HTMLElement>('.o-main,.o-toggle'), list = side.current!;
    behind.forEach(node => node.inert = true);
    list.focus({preventScroll: true});
    const key = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape' || event.repeat || event.isComposing || event.defaultPrevented || overlaid()) return;
      event.preventDefault();
      close();
    };
    addEventListener('keydown', key, true);
    return () => {
      removeEventListener('keydown', key, true);
      behind.forEach(node => node.inert = false);
      const focus = document.activeElement;
      if (focus === document.body || list.contains(focus) || focus?.closest('.menu')) document.querySelector<HTMLElement>('.o-burger')?.focus({preventScroll: true});
    };
  }, [drawer]);
  // In the drawer the message lies under the group's settings.
  const tall = useToastHeight('.o-side', drawer);
  // The group whose settings open is in sight, also a new one at the end of a long list.
  useEffect(() => { if (settings) seat(settings)?.scrollIntoView({block: 'nearest'}); }, [settings]);
  // On a phone the list is a drawer of its own width, whatever the edge was left at.
  const rail = width === railWidth && !drawer;
  const start = useRef<{x: number; width: number} | null>(null);
  // The card of a new project hangs on a button that only the rail or only the list has, so while a name is written there the edge stays where it is.
  const holds = () => !!document.querySelector('.o-setup:not(.o-slip) [data-dirty]') && stays();
  // Between the rail and the smallest width the edge holds, so the snap is felt rather than guessed.
  function drag(x: number) {
    if (!start.current) return;
    const want = start.current.width + x - start.current.x;
    setWidth(want < 140 ? railWidth : Math.round(Math.min(most, Math.max(least, want))));
  }
  function key(event: KeyboardEvent) {
    const to = {ArrowLeft: width <= least ? railWidth : Math.max(least, width - 24), ArrowRight: width === railWidth ? least : Math.min(most, width + 24), Home: railWidth, End: most}[event.key];
    if (to) { event.preventDefault(); if (!holds()) setWidth(to); }
  }
  return <><aside ref={side} tabIndex={-1} className="o-left" data-open={drawer || undefined} data-rail={rail || undefined} aria-label="Projects"
    onClick={event => { if ((event.target as Element).closest('a[href]')) close(); }}>
    <header><a className="brand" href={placePath({tab: 'today'})} aria-label="Oner home">{wordmark}</a><span className="o-search"><Search/></span>
      <AddProject><button type="button" className="o-round o-plus" aria-label="New project"><Plus size={18}/></button></AddProject></header>
    <nav aria-label="Projects">
      <Tip disabled={!rail} side="right" label="All projects"><a className="o-proj o-every" href={placePath({tab: 'today'})} aria-label="All projects" aria-current={!chatPage && !project && !group ? 'page' : undefined} {...out}>
        <i className="o-all"><Layers size={17}/></i><span>All projects</span></a></Tip>
      <hr/>{main.map(n => <Line key={n.id} node={n} rail={rail}/>)}
      {rail && !rest.length && <AddProject><button type="button" className="o-proj" aria-label="New project"><i className="o-all"><Plus size={18}/></i></button></AddProject>}
      {!!rest.length && (rail ? <Switcher tip={[more, told(kin)].filter(Boolean).join(' · ')}><button type="button" className="o-proj o-rest" aria-label={[more, told(kin)].filter(Boolean).join(', ')} {...drop}><i className="o-all"><ChevronDown size={18}/></i><Sign list={kin}/></button></Switcher> :
        <><Tip disabled={all || !told(kin)} side="right" label={told(kin)}><button type="button" className="o-more o-rest" aria-expanded={all} onClick={() => setAll(!all)} {...drop}>{all ? 'Show fewer' : kin.length + ' more'}<ChevronDown size={14}/>{!all && <Sign list={kin}/>}</button></Tip>
          {all && <Rest list={rest}/>}</>)}
    </nav>
    <footer>{(chats || workspace(account?.scope)?.chats === false) && <Tip disabled={!rail} side="right" label={label}><a className="o-proj" aria-label={label} href={chatPage?.href ?? '/chats'} aria-current={chatPage && 'page'}>
      <i className="o-all"><Glyph name="comment"/></i><span>Chats</span>{!!count && <i className="o-sign"/>}</a></Tip>}
      <SignIn/>{notes && <Tip disabled={!rail} side="right" label="Notes"><button type="button" className="o-proj o-notes-btn" aria-label="Notes" aria-pressed={notes.shown} onClick={() => notes.set(!notes.shown)}>
      <i className="o-all"><StickyNote size={17}/></i><span>Notes</span></button></Tip>}<Me/></footer>
    <div className="o-edge" role="separator" tabIndex={0} aria-orientation="vertical" aria-label="Sidebar width" aria-valuenow={width} aria-valuemin={railWidth} aria-valuemax={most} onKeyDown={key}
      onPointerDown={event => { event.preventDefault(); if (holds()) return; event.currentTarget.setPointerCapture(event.pointerId); start.current = {x: event.clientX, width}; setMoving(true); }}
      onPointerMove={event => drag(event.clientX)} onLostPointerCapture={() => { start.current = null; setMoving(false); }}/>
    {about?.group && <Pop label="Group settings" above={drawer ? Math.max(40, tall) + 22 : undefined} side="right" align="start" className="o-slip o-setup" state={[true, () => setSettings(undefined)]}
      anchor={() => seat(about.id)}><Manage key={about.id} node={about} rail writable={writable} done={() => setSettings(undefined)}/></Pop>}
  </aside>
  {drawer && <button type="button" className="o-shade o-dim" aria-label="Close projects" onPointerDownCapture={() => { held.current = overlaid(); }}
    onClick={event => { if (!held.current && !stays()) { single(event); close(); } held.current = false; }}/>}</>;
}
