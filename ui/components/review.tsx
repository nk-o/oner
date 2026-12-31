import { useEffect, useLayoutEffect, useRef, useState, type Dispatch, type KeyboardEvent, type MouseEvent, type RefObject, type SetStateAction } from 'react';
import { Dialog } from '@base-ui/react/dialog';
import { ArrowRight, X } from 'lucide-react';
import { buckets } from '../project-model.mjs';
import { pressing, single } from './controls';
import { age, useDesk } from './desk';
import { CommentText } from './detail';
import { Toast } from './dock';
import { Priority } from './glyphs';
import { cap, proposalKey, recordPath, useProjects, type Pending } from './model';
import { Agent, Art, Kind } from './rows';
import { Sheet, useHeld, useSheet } from './sheet';
import { Status } from './status';

export const confirmText = (n: number) => n + (n === 1 ? ' change' : ' changes') + ' to confirm';
export const settledText = (n: number) => n + ' changed by agents this week';
const headingOf = ({length}: Pending[]) => length ? confirmText(length) : 'Changed meanwhile';

const rowsOf = (panel: RefObject<HTMLElement | null>) => [...panel.current!.querySelectorAll('article')];

type Part = {key?: string; at: number; end: number};
type Stood = {top: number; high: number; room: number; size: string; decided?: number; parts: Part[]};
/** What is read in the list stays where it is in the window while changes come and go by themselves: the one under the keyboard, the pointer or the last press, or else the first in sight. As one is decided, `gone` by its place, and as its Undo comes at once, what is above it stays, so none passed by comes under the finger. No browser does all of that, and Safari nothing. */
function hold(panel: RefObject<HTMLElement | null>, was?: Stood, gone?: number): Stood {
  const list = panel.current!, col = list.firstElementChild as HTMLElement, from = list.getBoundingClientRect().top - list.scrollTop, high = list.clientHeight, size = innerWidth + 'x' + innerHeight;
  const parts: Part[] = [col, ...rowsOf(panel)].map(part => { const {top, bottom} = part.getBoundingClientRect(); return {key: part.dataset.proposal, at: top - from, end: bottom - from}; });
  if (!was) return {top: list.scrollTop, high, room: 0, size, parts};
  const [edge, under] = (({scrollPaddingTop, paddingBottom}) => [scrollPaddingTop, paddingBottom].map(parseFloat))(getComputedStyle(list)), same = size === was.size;
  const now = new Map(parts.map(part => [part.key, part])), left = was.parts.filter(part => now.has(part.key)), came = parts.find(({key}) => !was.parts.some(part => part.key === key));
  const passed = gone ? (part: Part) => part.at < was.parts[gone].at : came && pressing() && was.decided === was.top ? (part: Part) => now.get(part.key)!.at < came.at : undefined;
  const read = left.filter(({key, at, end}) => key && end > was.top + edge && at < was.top + was.high), hand = ['focus-visible', 'hover', 'focus-within'].map(state => list.querySelector<HTMLElement>(`article:${state}`)?.dataset.proposal);
  const kept = passed ? left.findLast(passed)! : same && hand.map(key => read.find(part => part.key === key)).find(Boolean) || read[0] || left.findLast(({key, at}) => !key || at <= was.top)!;
  // A list that got shorter is already cut to its new end here. At its start it stays there while only its lines break anew.
  const cut = list.scrollTop + high > list.scrollHeight - 1, moved = was.top || came || left.length < was.parts.length ? now.get(kept.key)!.at - kept.at : 0;
  const top = (cut ? Math.max(list.scrollTop, was.top) : list.scrollTop) + moved, last = parts.at(-1)!;
  // Its end gets room for that as long as half of the last change is in sight. Without one, and in a window of another size, the list fills the window again.
  const stays = same && last.key && last.end - top - edge >= Math.min(last.end - last.at, high - edge) / 2, room = stays ? Math.max(0, top + high - under - parts[0].end + was.room) : 0;
  if (room !== was.room) col.style.paddingBottom = room + 'px';
  if (Math.abs(list.scrollTop - top) >= 1) list.scrollTop = top;
  // In a window of another size the one under the keyboard comes along.
  if (!same && read.some(({key}) => key === hand[0])) list.querySelector('article:focus-visible')!.scrollIntoView({block: 'nearest'});
  return {top: list.scrollTop, high, room, size, decided: gone ? list.scrollTop : was.decided, parts};
}

/** `settled`: agents made these changes themselves, and all there is to do is to put one back. */
function Decisions({changes, stale, setStale, close, panel, settled}: {settled?: boolean; changes: Pending[]; stale: Pending[]; setStale: Dispatch<SetStateAction<Pending[]>>; close: () => void; panel: RefObject<HTMLDivElement | null>}) {
  const {named, projectFor, projectLabel} = useProjects(), {decide, putBack} = useDesk(), [saving, setSaving] = useState(0);
  const kind = (p: Pending) => {
    const {status, plan, parentId} = p.changes;
    return status === 'Done' ? 'Close as done' : status === 'Duplicate' ? 'Close as duplicate' : status === 'Canceled' ? 'Cancel' :
      parentId ? 'parent:' + p.project + ':' + parentId : plan ? 'plan:' + p.project + ':' + plan : 'priority' in p.changes ? 'Set priority' : 'title' in p.changes ? 'Rename' : 'plan' in p.changes ? 'Take out of its plan' : 'Other';
  };
  const said: Record<string, string> = settled ? {'Close as done': 'Closed as done', 'Close as duplicate': 'Closed as duplicate'} : {};
  const list = [...changes, ...stale];
  // Rows and groups keep the places they had when they came, so a decision moves nothing but what it takes away.
  const [places] = useState(() => new Map<string, number>()), at = (key: string) => places.get(key)!;
  for (const key of list.flatMap(p => [kind(p), proposalKey(p)])) if (!places.has(key)) places.set(key, places.size);
  list.sort((a,b) => at(kind(a)) - at(kind(b)) || at(proposalKey(a)) - at(proposalKey(b)));
  // So does a line above them that has said its last: who asks, once they all come from one, and Accept all, once a single change is left.
  const [lines] = useState(() => new Set<string>()), keeps = (line: string, now: boolean) => { if (now) lines.add(line); return lines.has(line); };
  const first = list[0], mixed = keeps('by', list.some(p => p.executor !== first.executor || p.author !== first.author || age(p.createdAt) !== age(first.createdAt)));
  const several = list.some(p => p.project !== first.project);
  const parent = (p: Pending, id: string) => named(id, true).find(i => i.project === p.project)?.title ?? id;
  const groups = Map.groupBy(list, kind);
  const value = (p: Pending, field: string, v: string | null) => {
    if (field === 'priority') return <><Priority value={v ?? ''}/>{v || 'No priority'}</>;
    if (field === 'parentId') return v ? parent(p,v) : 'No main task';
    if (field === 'plan') return v || 'No plan';
    if (!v) return 'None';
    if (field === 'status') return <><Status value={v}/>{v}</>;
    if (field === 'kind') return <><Kind kind={v} size={17}/>{cap(v)}</>;
    return field === 'bucket' ? buckets[v as keyof typeof buckets] : v;
  };
  const by = (p: Pending) => <div className="o-proposer"><Agent name={p.executor}/>{p.executor} · {p.author} · {age(p.createdAt)} ago</div>;
  const next = useRef<{at: number; key: boolean}>(undefined), stood = useRef<Stood>(undefined), rows = () => rowsOf(panel);
  const goes = (press: MouseEvent, row: Pending) => {
    single(press);
    next.current = {at: rows().findIndex(at => at.dataset.proposal === proposalKey(row)), key: !press.detail};
  };
  const answer = async (press: MouseEvent, batch: Pending[], accept: boolean) => {
    goes(press, batch[0]);
    setSaving(n => n + 1);
    const here = panel.current, lost = await decide(batch, accept);
    // Closed meanwhile, it leaves that to the message: the next review may be of another project.
    if (lost.length && panel.current === here) setStale(old => [...new Map([...old, ...lost].map(p => [proposalKey(p), p])).values()]);
    setSaving(n => n - 1);
  };
  const back = async (press: MouseEvent, p: Pending) => {
    goes(press, p);
    setSaving(n => n + 1);
    await putBack(p);
    setSaving(n => n - 1);
  };
  useLayoutEffect(() => {
    const press = next.current, left = rows();
    next.current = undefined;
    stood.current = hold(panel, stood.current, press && press.at + 1);
    // For a press nothing scrolls, also where the next one does not fit. By keys it is brought in sight.
    if (press) left[Math.max(0,Math.min(left.length - 1,press.at))]?.focus({preventScroll: !press.key});
  });
  useLayoutEffect(() => {
    const list = panel.current!, watch = new ResizeObserver(() => { stood.current = hold(panel, stood.current); });
    for (const part of [list, list.firstElementChild!]) watch.observe(part);
    return () => watch.disconnect();
  }, []);
  useEffect(() => {
    if (first || saving) return;
    const timer = setTimeout(close, 1100);
    return () => clearTimeout(timer);
  }, [first, saving]);
  return <>
    <button type="button" className="o-round" aria-label="Close review" onClick={close}><X size={18}/></button>
    <div className="o-decisions" ref={panel} data-empty={!first || undefined} onScroll={event => { stood.current!.top = event.currentTarget.scrollTop; }}><div className="o-col">
      <header><h1>{settled ? first ? settledText(list.length) : saving ? 'Saving…' : 'Nothing left to put back' : first ? headingOf(changes) : saving ? 'Saving…' : 'All decided'}</h1>
        {first && !mixed && by(first)}</header>
      {[...groups].map(([key,group]) => {
        const open = group.filter(p => !stale.includes(p)), {parentId, plan} = group[0].changes;
        const name = key.startsWith('parent:') ? 'Put under ' + parent(group[0],parentId!) : key.startsWith('plan:') ? 'Move to plan ' + plan : said[key] ?? key;
        return <section className="o-section" key={key}><h2><span>{name}</span><small>{group.length}</small>
          {!settled && keeps(key, open.length > 1) && <span className="o-decide" inert={open.length < 2}><button type="button" className="o-chip" onClick={e => void answer(e,open,true)}>Accept all {open.length}</button>
            <button type="button" onClick={e => void answer(e,open,false)}>Reject all</button></span>}</h2>
          {group.map(p => <article className="o-row" key={proposalKey(p)} data-proposal={proposalKey(p)} data-first={p === first ? '' : undefined} tabIndex={-1} aria-label={p.item.title}>
            <Art item={p.item} size={23}/><div>
              <a href={recordPath(p.item)}>{p.item.title}</a>{several && <small> · {projectLabel(projectFor(p.project)!)}</small>}
              {Object.entries(p.changes).map(([field,to]) => <div key={field} className="o-difference"><span>{value(p,field,p.before[field])}</span><ArrowRight size={14}/><span>{value(p,field,to)}</span></div>)}
              {mixed && by(p)}<CommentText text={p.reason} item={p.item}/>
              {p.news && <><strong>New since you said no</strong><CommentText text={p.news} item={p.item}/></>}
              {stale.includes(p) && <strong>Changed meanwhile, so nothing was saved</strong>}</div>
            <div className="o-decide">{settled ? <button type="button" className="o-chip" onClick={e => void back(e,p)}>Undo</button> : stale.includes(p) ? <button type="button" className="o-chip" onClick={e => { goes(e,p); setStale(old => old.filter(s => s !== p)); }}>Dismiss</button> :
              <><button type="button" className="o-chip" onClick={e => void answer(e,[p],true)}>Accept</button><button type="button" onClick={e => void answer(e,[p],false)}>Reject</button></>}</div>
          </article>)}
        </section>;
      })}
    </div></div><Toast/></>;
}

export function Review({open, changes, close, settled}: {open: boolean; changes: Pending[]; close: () => void; settled?: boolean}) {
  const label = settled ? 'Changed by agents' : 'Review changes', panel = useRef<HTMLDivElement>(null), {items} = useProjects(), [lost, setStale] = useState<Pending[]>([]);
  const stale = lost.filter(p => items.some(i => i.uuid === p.uuid && i.scope === p.scope && i.project === p.project));
  const opener = useRef<Element>(null);
  useLayoutEffect(() => { setStale([]); if (open) opener.current = document.activeElement; }, [open]);
  // The button goes with the last change it led to, and comes anew as that one is back. Others may be left.
  const last = useHeld(open, changes.length), back = () => last && opener.current?.isConnected ? true : document.querySelector<HTMLElement>(settled ? '.o-settled' : '.o-confirm') ?? document.querySelector<HTMLElement>('.o-tabs [aria-current]');
  function keys(event: KeyboardEvent) {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const target = (event.target as Element).closest('article');
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      // With no row in focus, as after Undo, the keys start from what is on screen.
      const all = rowsOf(panel), top = Math.max(panel.current!.getBoundingClientRect().top, panel.current!.querySelector('header')!.getBoundingClientRect().bottom);
      const index = target ? all.indexOf(target) + (event.key === 'ArrowDown' ? 1 : -1) : Math.max(0, all.findIndex(row => row.getBoundingClientRect().top > top));
      all[index]?.focus();
    } else if (target === event.target && (event.key === 'Backspace' && !settled || event.key === 'Enter')) {
      event.preventDefault();
      if (!event.repeat) target!.querySelector<HTMLButtonElement>(event.key === 'Enter' ? '.o-decide button' : '.o-decide button:last-child')?.click();
    }
  }
  const decisions = <Decisions changes={changes} stale={stale} setStale={setStale} close={close} panel={panel} settled={settled}/>;
  if (useSheet(open)) return <Sheet label={settled && changes.length ? settledText(changes.length) : !settled && (changes.length || stale.length) ? headingOf(changes) : label} open={open} setOpen={close} finalFocus={back} keys={keys}><div className="o-sorter o-review">{decisions}</div></Sheet>;
  return open && <Dialog.Root open onOpenChange={open => { if (!open) close(); }}><Dialog.Portal container={document.querySelector<HTMLElement>('.o-app')} className="absolute inset-0 z-10">
    <Dialog.Popup className="o-sorter o-review" aria-label={label} initialFocus={() => rowsOf(panel)[0]} finalFocus={back} onKeyDown={keys}>{decisions}</Dialog.Popup></Dialog.Portal></Dialog.Root>;
}
