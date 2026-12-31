// A record on a page of its own: one line of actions, its text in the middle, and at the edge of the window a sidebar that says
// what it is, where it stands and what it led to. Where the window has no room for both, the sidebar comes over the text.
import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { ArrowLeft } from 'lucide-react';
import { closed, isDocument } from '../project-model.mjs';
import { InBeside, useBeside } from './beside';
import { Does, oddities, PartOf, Text, Waiting } from './card';
import { Chip } from './choose';
import { overlaid, single, Tip } from './controls';
import { idle, useDesk } from './desk';
import { useLinks } from './detail';
import { TaskTabs, useTaskTabs } from './discussion';
import { useFields, type Field, type Fields } from './fields';
import { Glyph, Ring, Sign } from './glyphs';
import { RowMenu } from './menu';
import { chatPage, opened, place, tabs, useProjects, type RecordItem } from './model';
import { Dates, Imported, Latest, Now, Outline, Private, reach, scroller, Ties, useHeadings, useOutOfSight } from './overview';
import { pathName, type Branch } from './parts';
import { Art, Kind } from './rows';
import { AtWork, Handover } from './start';
import { leave, usePanel } from './store';
import { Unsaved } from './unsaved';

// The lines of the sidebar by name and place: an open record takes them away, and on the way back they are there anew, perhaps in another order.
type Line = {node: HTMLElement; at: number; name?: string | null};
const lines = () => [...document.querySelectorAll<HTMLElement>('.o-beside :is(a,button)')].map((node, at): Line => ({node, at, name: node.getAttribute('aria-label') ?? node.querySelector(':scope > span')?.textContent}));
// What is pressed in a card counts for the line it hangs on.
const lineOf = (pressed: Element) => lines().find(({node}) => pressed.closest('.o-flyout') ? node.matches('[data-popup-open]') : node.contains(pressed));
const again = ({at, name}: Line, all = lines()) => (all.find(line => line.at === at && line.name === name) ?? all.find(line => line.name === name) ?? all[at])?.node;

/** The list stays mounted and inert while the record has the page. Only the record starts afresh at each address. */
export function RecordPage({page, children}: {page: string; children: ReactNode}) {
  const {item} = useProjects(), open = !!opened;
  const box = useRef<HTMLElement>(null), text = useRef<HTMLElement>(null), was = useRef(open);
  const from = useRef<{link?: HTMLElement | null; line?: Line; record?: string; keyboard: boolean}>(undefined);
  const press = useRef<{pointer: boolean; moved: boolean; line?: Line}>({pointer: true, moved: false});
  // Only a press that changed the page swallows its second click. Quick taps on neighbouring controls still work.
  useEffect(() => {
    const kinds = ['mousedown', 'click', 'dblclick', 'keydown'] as const;
    const note = (event: UIEvent) => {
      if (event.type === 'keydown') {
        press.current = {pointer: false, moved: false};
        if ((event as KeyboardEvent).key === 'Tab') box.current?.setAttribute('data-keys', '');
      }
      else if (event.detail > 1 && press.current.moved) { event.preventDefault(); event.stopPropagation(); }
      else if (event.type === 'mousedown' && event.detail < 2) press.current = {pointer: true, moved: false};
      else if (event.type === 'click') press.current.line = lineOf(event.target as Element);
    };
    for (const kind of kinds) addEventListener(kind, note, true);
    return () => { for (const kind of kinds) removeEventListener(kind, note, true); };
  }, []);
  useLayoutEffect(() => {
    const previous = was.current;
    was.current = open;
    if (!open && !previous) return;
    press.current.moved = press.current.pointer;
    if (open) {
      const {pointer, line} = press.current, link = line ? null : document.activeElement?.closest<HTMLElement>('.o-page a,.o-chat-card > a') ?? document.querySelector<HTMLElement>('body:has(.o-sheet[data-open]) .o-page [data-popup-open]') ?? document.querySelector<HTMLElement>('.o-page .o-row[data-current] > a');
      if (!previous && (link || line)) from.current = {link, line, record: link?.closest<HTMLElement>('[data-record]')?.dataset.record, keyboard: !pointer};
      const node = box.current!;
      node.style.setProperty('--gutter', (node.offsetWidth - node.clientWidth) / 2 + 'px');
      node.toggleAttribute('data-keys', !press.current.pointer);
      text.current = node.querySelector('article:not([hidden])') ?? node;
      // A sidebar that lies over the page and led here holds the page back until it has gone.
      node.closest<HTMLElement>('.o-main')!.inert = false;
      text.current.focus({preventScroll: true});
      return;
    }
    const main = document.querySelector<HTMLElement>('.o-main')!;
    main.dataset.turned = '';
    requestAnimationFrame(() => requestAnimationFrame(() => { delete main.dataset.turned; }));
    const back = from.current;
    from.current = undefined;
    text.current = null;
    // A folded question changes its link back to a button; a row may also have moved to another section.
    if (back) {
      // A sidebar that lay over the list has gone, and its button brings it back.
      const line = back.line && again(back.line), beside = back.line && (!line || line.closest('[inert]')) ? document.querySelector<HTMLElement>('.o-toggle') : line;
      const link = beside ?? (back.link?.isConnected || !back.record ? back.link : document.querySelector<HTMLElement>(`.o-page [data-record="${CSS.escape(back.record)}"] :is(a,.o-name)`));
      const row = link?.closest<HTMLElement>('.o-row');
      if (row) {
        row.dataset.back = '';
        setTimeout(() => { delete row.dataset.back; }, 1400);
      }
      link?.focus({preventScroll: true});
      // The sidebar starts at its top again, which may leave the line under its end.
      if (beside) requestAnimationFrame(() => beside.scrollIntoView({block: 'nearest'}));
      if (!back.keyboard && press.current.pointer) link?.blur();
    }
  }, [open, page]);
  // The article replaces its skeleton. Keep the scroll keys on it unless the person has moved on to another control.
  useLayoutEffect(() => {
    const node = box.current, before = text.current;
    if (!node || !before || before !== node && before.isConnected && !before.hidden) return;
    const next = node.querySelector<HTMLElement>('article:not([hidden])') ?? node;
    if (next !== before && (document.activeElement === document.body || document.activeElement === before)) next.focus({preventScroll: true});
    text.current = next;
  });
  useEffect(() => {
    if (!open) return;
    const key = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.repeat || event.isComposing || event.defaultPrevented || overlaid()) return;
      if (!(event.target as Element).closest?.('input,textarea,[contenteditable],.toolbar')) leave(item);
    };
    addEventListener('keydown', key);
    return () => removeEventListener('keydown', key);
  }, [open, item]);
  return open ? <section key={page} ref={box} className="o-record" tabIndex={-1} aria-label="Record">{children}</section> : null;
}

/** Whether the title has gone up under the line of actions, which then says it. */
function useGone(item: RecordItem) {
  const [gone, set] = useState(false);
  useEffect(() => {
    const title = document.querySelector('.o-task article h1');
    if (!title) return;
    const watch = new IntersectionObserver(([at]) => set(!at.isIntersecting && at.boundingClientRect.top < 72), {root: scroller(), rootMargin: '-64px 0px 0px'});
    watch.observe(title);
    return () => watch.disconnect();
  }, [item.uuid, item.whole]);
  return gone;
}

const Fact = ({field, className = 'o-line-fact'}: {field: Field; className?: string}) => field.text ? <span className={className} title={field.label + ': ' + field.text}>{field.icon}<span>{field.text}</span></span> : null;

/** What the record is and where it stands: the large mark of its type, its id, and its status, or the section of a document. */
function Identity({item, fields, stand, editable}: {item: RecordItem; fields: Fields; stand?: Field; editable: boolean}) {
  const {copy} = useDesk(), links = useLinks(), odd = oddities(item, editable), mark = <Art item={item} size={60}/>;
  return <div className="o-ident">
    {editable ? <Chip className="o-big" field={{...fields.kind, icon: mark}}/> : mark}
    {item.id && <Tip label="Copy link"><button type="button" className="o-ref" onClick={() => copy(links.record(item), 'Link copied')}>{item.id}</button></Tip>}
    {stand && (editable ? <Chip className="o-stand" field={stand} arrow/> : <Fact className="o-stand" field={stand}/>)}
    {!stand && item.groupTitle && <span className="o-stand">{item.groupTitle}</span>}
    {odd && <small>{odd}</small>}<Private item={item}/></div>;
}

function Facts({item, fields, editable, focus}: {item: RecordItem; fields: Fields; editable: boolean; focus: ReturnType<typeof useTaskTabs>}) {
  const {patch} = useDesk(), {about, touches, add} = fields;
  const {subtasks, items, projectFor} = useProjects(), headings = useHeadings(item), far = useOutOfSight(item), paper = isDocument(item.kind);
  const parts = subtasks(item), ready = parts.filter(closed).length;
  function showParts() {
    focus.select('task');
    requestAnimationFrame(() => reach(document.querySelector('.o-task .subtask-list')));
  }
  function drop(event: MouseEvent<HTMLElement>, part: Branch) {
    const box = event.currentTarget.closest('.o-box')!, at = touches.indexOf(part);
    single(event);
    void patch([item], {parts: [about!.value, ...touches.filter(other => other !== part).map(other => other.id)]}, 'Part removed');
    requestAnimationFrame(() => box.querySelectorAll<HTMLElement>('button')[at]?.focus({preventScroll: true}));
  }
  const planned = item.plan ? items.filter(i => i.plan === item.plan && i.project === item.project && !isDocument(i.kind)) : [];
  // On a document a status, a priority and an assignee are rare, so they show once they say something. The plan does everywhere.
  const says = (f: Field) => f === fields.status ? paper && !idle(item) : !!f.value || !paper && f !== fields.plan;
  // A line that was cleared stays until the record is left, so nothing under it moves.
  const shown = useRef(new Set<string>()).current;
  const rows = [fields.status, fields.priority, fields.assignee, fields.project, fields.plan].flatMap(f => f && (shown.has(f.key) || says(f) && shown.add(f.key)) ? f : []);
  // The text of a team record comes a moment after the rest. What is made of it, and what stands below that, waits for it, so no line moves.
  const unread = usePanel(state => state.unread), unreachable = usePanel(state => state.lost), late = item.shared && !item.whole && !unread;
  return <>
    {item.working && <section><div className="o-box"><Now working={item.working}/></div></section>}
    {paper && headings.length > 1 && <section><h3>Contents</h3><div className="o-box"><Outline list={headings}/></div></section>}
    {!(late && paper) && <section><div className="o-box">{rows.map(field => editable ? <Chip key={field.key} field={field} end={field.key === 'plan' && planned.length > 1 && planned.filter(closed).length + ' of ' + planned.length}/> : <Fact key={field.key} field={field}/>)}
      {about && (editable ? <Chip field={about} named/> : <span className="o-line-fact">{about.icon}<span>Part</span><small>{about.text}</small></span>)}
      {!about && !!projectFor(item.project)?.mapped && !unreachable && <span className="o-line-fact"><Sign/><span>Part</span></span>}
      {!!parts.length && <button type="button" className="o-line-fact" onClick={showParts}><Ring done={ready / parts.length}/><span>Subtasks</span><small>{ready} of {parts.length}</small></button>}</div></section>}
    {about && (!!touches.length || editable && add) && <section><h3>Also touches</h3><div className="o-box">{touches.map(p => <div key={p.id} className="o-line-fact" title={pathName(p)}><Sign part={p}/><span>{p.name}{p.parent && <small>{p.path.at(-2)!.name}</small>}</span>
      {editable && <button className="o-act" aria-label={'Remove ' + p.name} onClick={event => drop(event, p)}><Glyph name="none"/></button>}</div>)}
      {editable && add && <Chip field={add}/>}</div></section>}
    {!late && <>{!item.question && (paper ? far : focus.view === 'task') && <Latest item={item} discuss={() => focus.select('discussion')}/>}
      <Ties item={item}/>
      <section className="o-last"><Dates item={item}/><Imported item={item}/></section></>}
  </>;
}

export function OnPage({item}: {item: RecordItem}) {
  const {canEdit} = useDesk(), {docked} = useBeside(), editable = canEdit(item);
  const fields = useFields([item]), paper = isDocument(item.kind), stand = paper ? fields.section : fields.status, gone = useGone(item);
  const focus = useTaskTabs(item, paper);
  // The line has room for one of the two, so the status of a document takes the place of its section once it says something.
  const alone = !docked && (paper && !idle(item) ? fields.status : stand), back = chatPage ? 'Chats' : tabs[place.tab];
  return <section className="o-task" aria-label={item.title}>
    <header className="o-lead" data-alone={!docked || undefined}>
      <button type="button" className="o-pill o-return" aria-label={'Back to ' + back} onClick={() => leave(item)}><ArrowLeft size={17}/><span>{back}</span></button>
      {!docked && <span className="o-id" title={oddities(item, editable) || undefined}>{editable ? <Chip className="o-type-chip" field={{...fields.kind, icon: <Kind kind={item.kind} size={22}/>}}/> : <Kind kind={item.kind} size={22}/>}<small>{item.id}</small><Private item={item} sign/></span>}
      <span className="o-again" data-on={gone && focus.view === 'task' || undefined} aria-hidden="true">{item.title}</span>
      {!paper && <TaskTabs item={item} {...focus}/>}
      <span className="o-does"><Unsaved/>{alone && (editable ? <Chip className="o-stand" field={alone} arrow/> : <Fact className="o-stand" field={alone}/>)}
        <Does item={item}/>{!docked && <Handover item={item}/>}<RowMenu item={item} label="More actions" beside={docked}/></span>
    </header>
    <div className="o-above">{focus.view === 'task' && <PartOf item={item}/>}{!docked && focus.view !== 'agent' && <AtWork item={item}/>}</div><Text item={item} view={focus.view}/><Waiting item={item}/>
    <InBeside><header><Handover item={item}/></header><Identity item={item} fields={fields} stand={stand} editable={editable}/><Facts item={item} fields={fields} editable={editable} focus={focus}/></InBeside>
  </section>;
}
