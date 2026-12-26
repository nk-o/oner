// What a person can do to a record from its row, and to a project in the list: the same menu behind its button, a right click, and several picked rows.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Check, ChevronRight, Ellipsis } from 'lucide-react';
import { Menu } from '@base-ui/react/menu';
import { closed, homeBucket, priorities, priorityLevel } from '../project-model.mjs';
import { useAway } from './controls';
import { open, paper, seers, useDesk, working } from './desk';
import { useLinks } from './detail';
import { useSections } from './documents';
import { archived, choices, place, placePath, recordKey, recordPath, useProjects, type RecordItem } from './model';
import { Initial, Mark, projectsFor } from './rows';
import { Cover, seat, useShelf, type Node } from './shelf';
import { Status, statusOptions } from './status';

const Act = ({label, run, danger}: {label: string; run: () => void; danger?: boolean}) =>
  <Menu.Item className="option" data-danger={danger || undefined} onClick={run}>{label}</Menu.Item>;
const line = <Menu.Separator className="o-line"/>;

function Choose({label, value, options, icon, set, children}: {label: string; value: string; options: Record<string, string>; icon?: (value: string) => ReactNode; set: (value: string) => void; children?: ReactNode}) {
  return <Menu.SubmenuRoot>
    <Menu.SubmenuTrigger className="option" openOnHover delay={80}><span>{label}</span><small>{options[value]}</small><ChevronRight size={15}/></Menu.SubmenuTrigger>
    <Menu.Portal><Menu.Positioner className="overlay" sideOffset={4} alignOffset={-6} collisionPadding={12}><Menu.Popup className="menu o-menu options">
      <Menu.RadioGroup value={value} onValueChange={set}>{Object.entries(options).map(([key, name]) => <Menu.RadioItem key={key} className="option" value={key} label={name} closeOnClick>
        {icon?.(key)}<span>{name}</span><Menu.RadioItemIndicator className="check"><Check size={15}/></Menu.RadioItemIndicator></Menu.RadioItem>)}</Menu.RadioGroup>{children}
    </Menu.Popup></Menu.Positioner></Menu.Portal></Menu.SubmenuRoot>;
}

/** The people every one of these records can be given to: they differ between workspaces. */
export function useShared(list: RecordItem[]) {
  const {roster} = useProjects();
  return list.map(i => roster(i.scope)).reduce((shared, names) => shared.filter(name => names.includes(name)), roster(list[0]?.scope));
}

function useCopy() {
  const {show} = useDesk();
  return (text: string, done: string) => void navigator.clipboard.writeText(text).then(() => show({text: done}), () => show({text: 'The browser did not let Oner copy this', alert: true}));
}

function Links({item}: {item: RecordItem}) {
  const copy = useCopy(), links = useLinks();
  return <><Menu.LinkItem closeOnClick className="option" href={recordPath(item)} target="_blank">Open in new tab</Menu.LinkItem>
    <Act label="Copy link" run={() => copy(links.record(item), 'Link copied')}/>
    <Act label="Copy prompt for an agent" run={() => copy(links.prompt(item), 'Prompt copied')}/></>;
}

function Actions({list, done}: {list: RecordItem[]; done?: () => void}) {
  const {toNext, fromNext, reorder, patch, set, family, isNext, next, canEdit, canHide, setNaming} = useDesk();
  const {projects, projectLabel} = useProjects();
  const names = useShared(list), sections = useSections(list[0].project);
  const [item] = list, one = list.length === 1;
  const act = (run: () => void) => () => { run(); done?.(); };
  if (one && !canEdit(item)) return <Links item={item}/>;
  const shared = (of: (i: RecordItem) => string) => list.every(i => of(i) === of(item)) ? of(item) : '-';
  const pick = (key: string) => (value: string) => act(() => void set(list, key, value))();
  // The slash keeps sections named by a year in their order: an object lists bare numbers first.
  const section = sections.editable && list.every(i => paper(i) && !archived(i) && i.project === item.project) && <Choose label="Section" value={shared(i => '/' + (i.groupTitle ?? ''))}
    options={{...Object.fromEntries(sections.list.map(name => ['/' + name, name])), '/': 'No section'}} set={value => pick('groupTitle')(value.slice(1))}>{place.project && place.tab === 'documents' && <>{line}<Act label="New section" run={act(() => setNaming({papers: list}))}/></>}</Choose>;
  const seen = list.every(canHide) && <Choose label="Visible to" value={shared(i => i.visibleTo ?? '')} options={seers} set={pick('visibleTo')}/>;
  // What dragging does, for touch and the keyboard. One person's documents stand apart from the rest, so there it would not show.
  const [above, below] = one && paper(item) && place.project && place.tab === 'documents' && !place.person ? sections.beside(item) : [];
  const steps = (above || below) && <>{above && <Act label="Move up" run={() => sections.stand(item, above, false)}/>}
    {below && <Act label="Move down" run={() => sections.stand(item, below, true)}/>}</>;
  if (one && (archived(item) || closed(item))) return <>{steps}
    {archived(item) ? <Act label="Restore" run={() => void patch(list, {bucket: homeBucket(item.kind)}, 'Restored')}/> :
      <Act label="Reopen" run={() => void patch(list, {status: 'To do'}, 'Reopened')}/>}{section}{seen}{line}<Links item={item}/></>;
  const mine = next.filter(i => i.scope === item.scope), at = one ? mine.indexOf(item) : -1;
  const ready = list.filter(i => open(i) && !paper(i) && !working(i) && !isNext(i)), papers = list.some(paper);
  const places = projectsFor(projects, item);
  return <>{steps}
    {at > 0 && <Act label="Move up" run={() => reorder(item, mine[at - 1])}/>}
    {at >= 0 && at < mine.length - 1 && <Act label="Move down" run={() => reorder(item, mine[at + 1])}/>}
    {one && isNext(item) ? <Act label="Move to the backlog" run={() => void fromNext(item)}/> : !!ready.length && <Act label="Do next" run={act(() => void toNext(ready))}/>}
    {!papers && <Act label="Mark done" run={act(() => void set(list, 'status', 'Done'))}/>}
    {!papers && line}
    {!papers && <Choose label="Status" value={shared(i => i.status)} options={statusOptions(item.status)} icon={value => <Status value={value}/>} set={pick('status')}/>}
    <Choose label="Priority" value={shared(i => priorityLevel(i.priority) ?? '')} options={{...choices(priorities), '': 'None'}} set={pick('priority')}/>
    <Choose label="Assignee" value={shared(i => i.assignee ?? '')} options={{...choices(names), '': 'Nobody'}} icon={name => name && <Initial name={name} scope={item.scope}/>} set={pick('assignee')}/>
    {list.every(i => i.scope === item.scope) && <Choose label="Project" value={shared(i => i.project)} options={Object.fromEntries(places.map(p => [p.id, projectLabel(p, places)]))}
      icon={id => <Mark id={id}/>} set={pick('project')}/>}
    {section}{seen}
    {line}{one && <><Links item={item}/>{line}</>}
    {papers ? <Act label="Archive" run={act(() => void patch(list, {bucket: 'archive'}, 'Archived'))}/> :
      <Act danger label="Drop" run={act(() => void patch(family(list), {status: 'Canceled'}, one ? 'Dropped' : list.length + ' dropped'))}/>}
  </>;
}

export function RowMenu({item}: {item: RecordItem}) {
  const trigger = useRef<HTMLButtonElement>(null), {popup, away} = useAway();
  const back = () => {
    if (away()) return false;
    // A row that moved to another section has a new button there, which the keyboard goes on from. Base UI
    // knows only the old one and first returns to whatever had the focus before.
    if (!trigger.current?.isConnected) requestAnimationFrame(() => {
      if (!(document.activeElement instanceof HTMLInputElement)) document.querySelector<HTMLElement>(`.o-row[data-record="${CSS.escape(recordKey(item))}"] .o-acts > [aria-haspopup]`)?.focus();
    });
    return true;
  };
  return <Menu.Root modal={false}><Menu.Trigger render={<button type="button" ref={trigger} className="o-act" aria-label={'More for ' + item.title}><Ellipsis size={18}/></button>}/>
    <Menu.Portal><Menu.Positioner className="overlay" align="end" sideOffset={6} collisionPadding={12}><Menu.Popup ref={popup} className="menu o-menu" finalFocus={back}><Actions list={[item]}/></Menu.Popup></Menu.Positioner></Menu.Portal></Menu.Root>;
}

// Where a project or a group stands in the person's list. What dragging does, for touch and the keyboard too.
function Places({id, node}: {id: string; node: Node}) {
  const {main, rest, siblings, isPlaced, canMove, step, enter, group, leave, keep, hide} = useShelf();
  if (!canMove(node.scope)) return null;
  const list = siblings(id), at = list.indexOf(id), whole = node.id === id, inside = !whole && node;
  const groups = [...main, ...rest].filter(n => n.group && n.scope === node.scope);
  return <>
    {at > 0 && <Act label="Move up" run={() => step(id, -1)}/>}
    {at >= 0 && at < list.length - 1 && <Act label="Move down" run={() => step(id, 1)}/>}
    {!node.group || inside ? <Menu.SubmenuRoot><Menu.SubmenuTrigger className="option" openOnHover delay={80}><span>Move to group</span><ChevronRight size={15}/></Menu.SubmenuTrigger>
      <Menu.Portal><Menu.Positioner className="overlay" sideOffset={4} alignOffset={-6} collisionPadding={12}><Menu.Popup className="menu o-menu options">
        {groups.filter(n => n !== inside).map(n => <Menu.Item key={n.id} className="option" onClick={() => enter(id, n.id)}><Cover node={n}/><span>{n.name}</span></Menu.Item>)}
        <Act label="New group" run={() => group([id])}/>
      </Menu.Popup></Menu.Positioner></Menu.Portal></Menu.SubmenuRoot> : null}
    {inside ? <Act label={'Take out of ' + inside.name} run={() => leave(id)}/> : isPlaced(id) ? <Act label="Keep under More" run={() => hide(id)}/> :
      <Act label="Keep in the main list" run={() => keep(id)}/>}
  </>;
}

type Spot = {x: number; y: number; row: HTMLElement; record?: string; project?: string; group?: string};
// One menu for the whole page: it opens at the pointer for the record or the project under it. Text, inputs and other links keep the system's menu.
export function ContextMenu({about}: {about: (project: string) => void}) {
  const {items, projectFor} = useProjects();
  const {chosen, clear, canEdit} = useDesk();
  const {nodeOf, settings, setSettings} = useShelf();
  const copy = useCopy(), links = useLinks();
  const [spot, setSpot] = useState<Spot>(), {popup, away} = useAway();
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const show = (event: MouseEvent) => {
      const row = (event.target as Element).closest<HTMLElement>('.o-app [data-record], :is(.o-left,.o-fly,.o-switch) :is([data-project],[data-group])');
      if (!row || event.defaultPrevented) return;
      event.preventDefault();
      setSpot({x: event.clientX, y: event.clientY, row, record: row.dataset.record, project: row.dataset.project, group: row.dataset.group});
      setOpen(true);
    };
    document.addEventListener('contextmenu', show);
    return () => document.removeEventListener('contextmenu', show);
  }, []);
  // The row stays lit, so it is plain what the menu will change.
  useEffect(() => {
    if (!open || !spot) return;
    spot.row.dataset.menu = '';
    return () => { delete spot.row.dataset.menu; };
  }, [open, spot]);
  const item = items.find(i => recordKey(i) === spot?.record);
  const project = spot?.project ? projectFor(spot.project) : undefined, node = nodeOf(project?.id ?? spot?.group);
  const picks = items.filter(i => chosen.has(recordKey(i)) && canEdit(i));
  const picked = item && picks.length > 1 && picks.includes(item) ? picks : undefined;
  return <Menu.Root modal={false} open={open && !!(item || node)} onOpenChange={setOpen}>
    <Menu.Portal><Menu.Positioner className="overlay" side="bottom" align="start" sideOffset={2} alignOffset={2} collisionPadding={12} collisionAvoidance={{side: 'shift'}}
      anchor={spot && {getBoundingClientRect: () => DOMRect.fromRect(spot)}}><Menu.Popup ref={popup} className="menu o-menu" aria-label={picked ? picked.length + ' selected' : item?.title ?? project?.name ?? node?.name}
        finalFocus={node ? () => away() ? false : spot!.row.isConnected || settings !== node.id && seat(project?.id ?? node.id, project?.group) : () => !away()}>
        {picked ? <><p>{picked.length} selected</p><Actions list={picked} done={clear}/></> : item ? <Actions list={[item]}/> : node && !project ? <>
          <Act label="Group settings" run={() => setSettings(node.id)}/>{line}<Places id={node.id} node={node}/></> : node && project && <>
          <Act label="Project details" run={() => about(project.id)}/>
          {/* The rail shows an open group as its logos alone, so this is the way from there to its page. */}
          {node.group && spot!.row.closest('.o-left[data-rail]') && <Menu.LinkItem closeOnClick className="option" href={placePath({group: node.id, tab: 'today'})}>Open {node.name}</Menu.LinkItem>}{line}<Places id={project.id} node={node}/>{line}
          <Menu.LinkItem closeOnClick className="option" href={placePath({project: project.id, tab: 'today'})} target="_blank">Open in new tab</Menu.LinkItem>
          <Act label="Copy link" run={() => copy(links.project(project), 'Link copied')}/></>}
      </Menu.Popup></Menu.Positioner></Menu.Portal></Menu.Root>;
}
