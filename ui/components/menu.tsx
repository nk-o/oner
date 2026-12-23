// What a person can do to a record from its row: the same menu behind its button, a right click, and several picked rows.
import { useEffect, useState, type ReactNode } from 'react';
import { Check, ChevronRight, Ellipsis } from 'lucide-react';
import { Menu } from '@base-ui/react/menu';
import { closed, homeBucket, isDocument, priorities, priorityLevel } from '../project-model.mjs';
import { open, paper, useDesk, working } from './desk';
import { useLinks } from './detail';
import { archived, choices, placePath, recordPath, useProjects, type RecordItem } from './model';
import { Initial, Mark, projectsFor } from './rows';
import { Status, statusOptions } from './status';

const Act = ({label, run, danger}: {label: string; run: () => void; danger?: boolean}) =>
  <Menu.Item className="option" data-danger={danger || undefined} onClick={run}>{label}</Menu.Item>;
const line = <Menu.Separator className="o-line"/>;

function Choose({label, value, options, icon, set}: {label: string; value: string; options: Record<string, string>; icon?: (value: string) => ReactNode; set: (value: string) => void}) {
  return <Menu.SubmenuRoot>
    <Menu.SubmenuTrigger className="option" openOnHover delay={80}><span>{label}</span><small>{options[value]}</small><ChevronRight size={15}/></Menu.SubmenuTrigger>
    <Menu.Portal><Menu.Positioner className="overlay" sideOffset={4} alignOffset={-6} collisionPadding={12}><Menu.Popup className="menu o-menu options">
      <Menu.RadioGroup value={value} onValueChange={set}>{Object.entries(options).map(([key, name]) => <Menu.RadioItem key={key} className="option" value={key} label={name} closeOnClick>
        {icon?.(key)}<span>{name}</span><Menu.RadioItemIndicator className="check"><Check size={15}/></Menu.RadioItemIndicator></Menu.RadioItem>)}</Menu.RadioGroup>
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
  const {toNext, fromNext, reorder, patch, set, family, isNext, next, canEdit} = useDesk();
  const {projects, projectLabel} = useProjects();
  const names = useShared(list);
  const [item] = list, one = list.length === 1;
  const act = (run: () => void) => () => { run(); done?.(); };
  if (one && !canEdit(item)) return <Links item={item}/>;
  if (one && (archived(item) || closed(item))) return <>
    {archived(item) ? <Act label="Restore" run={() => void patch(list, {bucket: homeBucket(item.kind)}, 'Restored')}/> :
      <Act label="Reopen" run={() => void patch(list, {status: 'To do'}, 'Reopened')}/>}{line}<Links item={item}/></>;
  const shared = (of: (i: RecordItem) => string) => list.every(i => of(i) === of(item)) ? of(item) : '-';
  const pick = (key: string) => (value: string) => act(() => void set(list, key, value))();
  const mine = next.filter(i => i.scope === item.scope), at = one ? mine.indexOf(item) : -1;
  const ready = list.filter(i => open(i) && !paper(i) && !working(i) && !isNext(i)), papers = list.some(paper);
  const places = projectsFor(projects, item);
  return <>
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
    {line}{one && <><Links item={item}/>{line}</>}
    {papers ? <Act label="Archive" run={act(() => void patch(list, {bucket: 'archive'}, 'Archived'))}/> :
      <Act danger label="Drop" run={act(() => void patch(family(list), {status: 'Canceled'}, one ? 'Dropped' : list.length + ' dropped'))}/>}
  </>;
}

export function RowMenu({item}: {item: RecordItem}) {
  return <Menu.Root modal={false}><Menu.Trigger render={<button type="button" className="o-act" aria-label={'More for ' + item.title}><Ellipsis size={18}/></button>}/>
    <Menu.Portal><Menu.Positioner className="overlay" align="end" sideOffset={6} collisionPadding={12}><Menu.Popup className="menu o-menu"><Actions list={[item]}/></Menu.Popup></Menu.Positioner></Menu.Portal></Menu.Root>;
}

type Spot = {x: number; y: number; row: HTMLElement; record?: string; project?: string};
// One menu for the whole page: it opens at the pointer for the record or the project under it. Text, inputs and other links keep the system's menu.
export function ContextMenu({about}: {about: (project: string) => void}) {
  const {items, projectFor} = useProjects();
  const {chosen, clear, canEdit} = useDesk();
  const copy = useCopy(), links = useLinks();
  const [spot, setSpot] = useState<Spot>();
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const show = (event: MouseEvent) => {
      const row = (event.target as Element).closest<HTMLElement>('.o-app [data-record], .o-left [data-project]');
      if (!row || event.defaultPrevented) return;
      event.preventDefault();
      setSpot({x: event.clientX, y: event.clientY, row, record: row.dataset.record, project: row.dataset.project});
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
  const item = items.find(i => recordPath(i) === spot?.record);
  const project = spot?.project ? projectFor(spot.project) : undefined;
  const picks = items.filter(i => chosen.has(recordPath(i)) && canEdit(i));
  const picked = item && picks.length > 1 && picks.includes(item) ? picks : undefined;
  return <Menu.Root modal={false} open={open && !!(item || project)} onOpenChange={setOpen}>
    <Menu.Portal><Menu.Positioner className="overlay" side="bottom" align="start" sideOffset={2} alignOffset={2} collisionPadding={12} collisionAvoidance={{side: 'shift'}}
      anchor={spot && {getBoundingClientRect: () => DOMRect.fromRect(spot)}}><Menu.Popup className="menu o-menu" aria-label={picked ? picked.length + ' selected' : item?.title ?? project?.name}>
        {picked ? <><p>{picked.length} selected</p><Actions list={picked} done={clear}/></> : item ? <Actions list={[item]}/> : project && <>
          <Act label="Project details" run={() => about(project.id)}/>{line}
          <Menu.LinkItem closeOnClick className="option" href={placePath({project: project.id, tab: 'today'})} target="_blank">Open in new tab</Menu.LinkItem>
          <Act label="Copy link" run={() => copy(links.project(project), 'Link copied')}/></>}
      </Menu.Popup></Menu.Positioner></Menu.Portal></Menu.Root>;
}
