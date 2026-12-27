// What a person can do to a record from its row, its page or the keyboard, and to a project in the list. Every property comes from fields.tsx.
import { useEffect, useRef, useState } from 'react';
import { Ellipsis } from 'lucide-react';
import { Menu } from '@base-ui/react/menu';
import { closed, homeBucket } from '../project-model.mjs';
import { Act, Asked, letterOf, Line, More, press, Sub } from './choose';
import { overlaid, sending, useAway } from './controls';
import { idle, paper, useDesk } from './desk';
import { useLinks } from './detail';
import { useSections } from './documents';
import { useFields, type Field } from './fields';
import { Glyph } from './glyphs';
import { archived, opened, place, placePath, recordKey, recordPath, useProjects, type RecordItem } from './model';
import { Cover, seat, useShelf, type Node } from './shelf';
import { usePanel } from './store';

function Links({item}: {item: RecordItem}) {
  const {copy} = useDesk(), links = useLinks();
  return <><Act icon="prompt" label="Copy prompt for an agent" run={() => copy(links.prompt(item), 'Prompt copied')}/>
    <Act icon="link" label="Copy link" run={() => copy(links.record(item), 'Link copied')}/>
    <Menu.LinkItem closeOnClick className="option" href={recordPath(item)} target="_blank"><i className="o-ic"><Glyph name="tab"/></i><span>Open in new tab</span></Menu.LinkItem></>;
}

/** `beside` is for an open record that shows its properties and next steps itself: its menu holds only what is not in sight. */
function Actions({list, done, beside}: {list: RecordItem[]; done?: () => void; beside?: boolean}) {
  const {toNext, fromNext, reorder, patch, set, family, isNext, canQueue, next, canEdit, canHide, setNaming} = useDesk();
  const sections = useSections(list[0].project), fields = useFields(list, done);
  const [item] = list, one = list.length === 1;
  const act = (run: () => void) => () => { run(); done?.(); };
  if (one && !canEdit(item)) return <Links item={item}/>;
  const papers = list.some(paper), filed = one && archived(item), over = list.every(closed), work = !papers && !filed;
  const mine = next.filter(i => i.scope === item.scope), at = one ? mine.indexOf(item) : -1;
  const ready = list.filter(canQueue);
  const onShelf = place.project && place.tab === 'documents';
  // What dragging does, for touch and the keyboard. One person's documents stand apart from the rest, so there it would not show.
  const [above, below] = one && paper(item) && onShelf && !place.person ? sections.beside(item) : [];
  const files = fields.section && list.every(i => paper(i) && !archived(i) && i.project === item.project);
  const archive = !filed && !list.some(i => i.openSubtasks) && <Act icon="archive" label="Archive" run={act(() => void patch(list, {bucket: 'archive'}, one ? 'Archived' : list.length + ' archived'))}/>;
  const drop = work && !over && <Act danger icon="drop" label="Drop" run={act(() => void patch(family(list), {status: 'Canceled'}, one ? 'Dropped' : list.length + ' dropped'))}/>;
  const hidden = list.every(i => i.visibleTo);
  const visibility = list.every(canHide) && <Act icon={hidden ? 'unlock' : 'lock'} label={hidden ? 'Show to everyone' : 'Show only to me'} run={act(() => void set(list, 'visibleTo', hidden ? '' : 'me'))}/>;
  const inSight = (f: Field) => beside && (f === fields.status ? !idle(item) : !!f.value);
  const rows = [...(papers ? [fields.status, fields.assignee, fields.priority] : []), fields.plan].flatMap(f => f && !inSight(f) ? f : []);
  const rare = <>{fields.about && <Sub field={fields.about}/>}{rows.map(field => <Sub key={field.key} field={field}/>)}{!papers && fields.parentId && <Sub field={fields.parentId}/>}<Sub field={fields.kind}/>
    {(visibility || !papers && !beside && archive) && <Line/>}{visibility}{!papers && !beside && archive}</>;
  if (beside) return <>
    {isNext(item) && <><Act icon="back" label="Move to the backlog" run={() => void fromNext(item)}/><Line/></>}
    {rare}<Line/><Links item={item}/>
    {(archive || drop) && <><Line/>{archive}{drop}</>}</>;
  const first = <>
    {filed && <Act icon="restore" label="Restore" run={() => void patch(list, {bucket: homeBucket(item.kind)}, 'Restored')}/>}
    {one && isNext(item) ? <Act icon="back" label="Move to the backlog" run={() => void fromNext(item)}/> : !!ready.length && <Act icon="up" label="Do next" run={act(() => void toNext(ready))}/>}
    {work && (over ? <Act icon="reopen" label="Reopen" run={act(() => void patch(list, {status: 'To do'}, one ? 'Reopened' : list.length + ' reopened'))}/> : <Act icon="done" label="Mark done" letter="D" run={act(() => void set(list, 'status', 'Done'))}/>)}
    {at > 0 && <Act label="Move up" run={() => reorder(item, mine[at - 1], false)}/>}
    {at >= 0 && at < mine.length - 1 && <Act label="Move down" run={() => reorder(item, mine[at + 1], true)}/>}
    {above && <Act label="Move up" run={() => sections.stand(item, above, false)}/>}
    {below && <Act label="Move down" run={() => sections.stand(item, below, true)}/>}</>;
  const leads = filed || one && isNext(item) || !!ready.length || work || !!above || !!below;
  return <>
    {leads && <>{first}<Line/></>}
    {work && <Sub field={fields.status}/>}
    {work && !over && <><Sub field={fields.priority}/><Sub field={fields.assignee}/></>}
    {files && <Sub field={fields.section!}/>}
    {list.every(i => i.scope === item.scope) && <Sub field={fields.project}/>}
    <More icon="more" label="More">{rare}</More>
    {files && onShelf && <Act label="New section" run={act(() => setNaming({papers: list}))}/>}
    {one && <><Line/><Links item={item}/></>}
    {papers && archive && <><Line/>{archive}</>}
    {drop && <><Line/>{drop}</>}
  </>;
}

export function RowMenu({item, label, beside}: {item: RecordItem; label?: string; beside?: boolean}) {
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
  return <Menu.Root modal={false}><Menu.Trigger render={<button type="button" ref={trigger} className="o-act" aria-label={label ?? 'More for ' + item.title}><Ellipsis size={18}/></button>}/>
    <Menu.Portal><Menu.Positioner className="overlay" align="end" sideOffset={6} collisionPadding={12}><Menu.Popup ref={popup} className="menu o-menu o-about-it" finalFocus={back} onKeyDown={press}><Actions list={[item]} beside={beside}/></Menu.Popup></Menu.Positioner></Menu.Portal></Menu.Root>;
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
    {!node.group || inside ? <More icon="folder" label="Move to group">{groups.filter(n => n !== inside).map(n => <Act key={n.id} icon={<Cover node={n}/>} label={n.name} run={() => enter(id, n.id)}/>)}
      {groups.length > (inside ? 1 : 0) && <Line/>}<Act icon="addFolder" label="New group" run={() => group([id])}/></More> : null}
    {inside ? <Act icon="leaveFolder" label={'Take out of ' + inside.name} run={() => leave(id)}/> : isPlaced(id) ? <Act icon="hide" label="Keep under More" run={() => hide(id)}/> :
      <Act icon="keep" label="Keep in the main list" run={() => keep(id)}/>}
  </>;
}

type Letter = 'status' | 'priority' | 'assignee' | 'project';
const letters: Record<string, Letter> = {s: 'status', p: 'priority', a: 'assignee', m: 'project'};
type Asking = {key: Letter; list: RecordItem[]; row?: string};
// The rows the keys work on: those of the list, or the subtasks of the record that has the page.
const rowAt = (record = '') => (opened ? '.o-task .row' : '.o-page .o-row') + '[data-record' + (record && `="${CSS.escape(record)}"`) + ']';
function Chooser({asking: {key, list, row}, close}: {asking: Asking; close: () => void}) {
  const fields = useFields(list);
  return <Asked field={fields[key]} close={close} anchor={() => document.querySelector(row ? rowAt(row) : '.o-lead .o-does')}/>;
}

/** Changes a record without opening it or a menu: the row under the pointer or the keyboard, the picked ones, or the open record. */
function Keys() {
  const {items, item: shown} = useProjects(), {chosen, clear, canEdit, set} = useDesk(), page = usePanel(state => state.page);
  const [asking, ask] = useState<Asking>();
  const run = useRef<(event: KeyboardEvent) => void>(() => {});
  // The record whose row the keyboard came to, and whether the pointer has moved since. A pointer that only rests on another row does not mean that one.
  const led = useRef<{to?: string; last?: boolean}>({});
  // Where the pointer rests since the open record came, or was scrolled, under it. Until it moves on from there a letter means the record, not a subtask that came to lie there.
  const rest = useRef<{x?: number; y?: number}>(undefined);
  useEffect(() => { rest.current = {}; }, [page]);
  run.current = event => {
    const letter = letterOf(event), field = letters[letter];
    if (!field && letter !== 'd' || event.repeat || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey || overlaid() || sending() || document.querySelector('.o-dim') || (event.target as Element).closest?.('input,textarea,[contenteditable],[role=dialog],.menu,.o-sorter')) return;
    // A press, or a menu that closed, may leave the focus on a subtask while the person is back at the record.
    const {to, last} = led.current, at = document.activeElement?.closest<HTMLElement>(rowAt()), held = !opened || at?.dataset.record === to ? at : null, under = opened && rest.current ? null : document.querySelector<HTMLElement>(rowAt() + ':hover');
    const picked = chosen.size && !opened, row = picked ? null : last && held || under || held;
    const list = items.filter(i => canEdit(i) && (picked ? chosen.has(recordKey(i)) : recordKey(i) === row?.dataset.record));
    // A subtask that cannot be changed does not pass the key on to the record around it.
    if (row && !list.length) return;
    const press = (selector: string) => { const button = [...document.querySelectorAll<HTMLElement>(selector)].find(b => b.checkVisibility({visibilityProperty: true})); if (button) { event.preventDefault(); button.focus({preventScroll: true}); button.click(); } return !!button; };
    if (letter === 'd') {
      if (list.length && !list.some(paper)) { event.preventDefault(); void set(list, 'status', 'Done'); if (picked) clear(); } else if (!list.length) press('.o-task [data-do=done]');
    } else if (picked) press(`.o-bulk [data-field=${field}]`);
    // A page with its sidebar closed shows the status alone, so the other lists open by the actions.
    else if (!list.length) { if (!press(`:is(.o-task,.o-beside) [data-field=${field}]`) && shown && canEdit(shown)) { event.preventDefault(); ask({key: field, list: [shown]}); } }
    else { event.preventDefault(); ask({key: field, list, row: row!.dataset.record!}); }
  };
  useEffect(() => {
    const key = (event: KeyboardEvent) => run.current(event);
    let typed = false;
    const reach = (event: Event) => {
      const {type} = event, {clientX: x, clientY: y, movementX, movementY} = event as PointerEvent;
      // A list or the search gives the focus back as it closes, which brings the keyboard to no other row.
      if (type === 'focusin') { const row = typed && (event.target as Element).closest?.<HTMLElement>(rowAt()); if (row) led.current = {to: row.dataset.record, last: true}; }
      // Nor does the window, as the person comes back to it.
      else if (type === 'blur') { if (event.target === window) typed = false; }
      else if (type === 'keydown') { typed = !overlaid(); if (typed && /^(Arrow|Page|Home|End| )/.test((event as KeyboardEvent).key)) rest.current = {}; }
      else if (type === 'wheel') rest.current = {};
      // A list that moves under a pointer that rests also sends it a move, one of no length.
      else if (type === 'pointerdown' || movementX || movementY) {
        typed = false;
        led.current = type === 'pointerdown' ? {} : {...led.current, last: false};
        // A hand that only holds the mouse does not point at anything.
        const at = rest.current;
        if (at && (type === 'pointerdown' || Math.hypot(x - (at.x ??= x - movementX), y - (at.y ??= y - movementY)) > 8)) rest.current = undefined;
      }
    };
    const kinds = ['focusin', 'blur', 'keydown', 'wheel', 'pointerdown', 'pointermove'];
    addEventListener('keydown', key);
    for (const kind of kinds) addEventListener(kind, reach, {capture: true, passive: true});
    return () => { removeEventListener('keydown', key); for (const kind of kinds) removeEventListener(kind, reach, true); };
  }, []);
  // The row stays lit while its value is picked, so it is plain what will change.
  useEffect(() => {
    const row = asking?.row && document.querySelector<HTMLElement>(rowAt(asking.row));
    if (!row) return;
    row.dataset.menu = '';
    return () => { delete row.dataset.menu; };
  }, [asking]);
  return asking ? <Chooser key={asking.key + (asking.row ?? '')} asking={asking} close={() => ask(undefined)}/> : null;
}

type Spot = {x: number; y: number; row: HTMLElement; record?: string; project?: string; group?: string};
// One menu for the whole page: it opens at the pointer for the record or the project under it. Text, inputs and other links keep the system's menu.
export function ContextMenu({about}: {about: (project: string) => void}) {
  const {items, projectFor} = useProjects();
  const {chosen, clear, canEdit, copy} = useDesk();
  const {nodeOf, settings, setSettings} = useShelf();
  const links = useLinks();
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
  return <><Keys/><Menu.Root modal={false} open={open && !!(item || node)} onOpenChange={setOpen}>
    <Menu.Portal><Menu.Positioner className="overlay" side="bottom" align="start" sideOffset={2} alignOffset={2} collisionPadding={12} collisionAvoidance={{side: 'shift'}}
      anchor={spot && {getBoundingClientRect: () => DOMRect.fromRect(spot)}}><Menu.Popup ref={popup} className={'menu o-menu' + (item ? ' o-about-it' : '')} aria-label={picked ? picked.length + ' selected' : item?.title ?? project?.name ?? node?.name} onKeyDown={press}
        finalFocus={node ? () => away() ? false : spot!.row.isConnected || settings !== node.id && seat(project?.id ?? node.id, project?.group) : () => !away()}>
        {picked ? <><p>{picked.length} selected</p><Actions list={picked} done={clear}/></> : item ? <Actions list={[item]}/> : node && !project ? <>
          <Act icon="settings" label="Group settings" run={() => setSettings(node.id)}/><Line/><Places id={node.id} node={node}/></> : node && project && <>
          <Act icon="info" label="Project details" run={() => about(project.id)}/>
          {/* The rail shows an open group as its logos alone, so this is the way from there to its page. */}
          {node.group && spot!.row.closest('.o-left[data-rail]') && <Menu.LinkItem closeOnClick className="option" href={placePath({group: node.id, tab: 'today'})}><i className="o-ic"><Cover node={node}/></i><span>Open {node.name}</span></Menu.LinkItem>}<Line/><Places id={project.id} node={node}/><Line/>
          <Act icon="link" label="Copy link" run={() => copy(links.project(project), 'Link copied')}/>
          <Menu.LinkItem closeOnClick className="option" href={placePath({project: project.id, tab: 'today'})} target="_blank"><i className="o-ic"><Glyph name="tab"/></i><span>Open in new tab</span></Menu.LinkItem></>}
      </Menu.Popup></Menu.Positioner></Menu.Portal></Menu.Root></>;
}
