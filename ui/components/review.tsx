import { useEffect, useLayoutEffect, useRef, useState, type Dispatch, type KeyboardEvent, type MouseEvent, type RefObject, type SetStateAction } from 'react';
import { Dialog } from '@base-ui/react/dialog';
import { ArrowRight, X } from 'lucide-react';
import { buckets } from '../project-model.mjs';
import { single } from './controls';
import { age, useDesk } from './desk';
import { CommentText } from './detail';
import { Toast } from './dock';
import { Priority } from './glyphs';
import { cap, proposalKey, recordPath, useProjects, type Pending } from './model';
import { Agent, Art, Kind } from './rows';
import { Sheet, useHeld, useSheet } from './sheet';
import { Status } from './status';

export const confirmText = (n: number) => n + (n === 1 ? ' change' : ' changes') + ' to confirm';
const headingOf = ({length}: Pending[]) => length ? confirmText(length) : 'Changed meanwhile';

const rowsOf = (panel: RefObject<HTMLElement | null>) => [...panel.current!.querySelectorAll('article')];

function Decisions({changes, stale, setStale, close, panel}: {changes: Pending[]; stale: Pending[]; setStale: Dispatch<SetStateAction<Pending[]>>; close: () => void; panel: RefObject<HTMLDivElement | null>}) {
  const {named, projectFor, projectLabel} = useProjects(), {decide} = useDesk(), [saving, setSaving] = useState(0);
  const kind = (p: Pending) => {
    const {status, plan, parentId} = p.changes;
    return status === 'Done' ? 'Close as done' : status === 'Duplicate' ? 'Close as duplicate' : status === 'Canceled' ? 'Cancel' :
      parentId ? 'parent:' + p.project + ':' + parentId : plan ? 'plan:' + p.project + ':' + plan : 'priority' in p.changes ? 'Set priority' : 'title' in p.changes ? 'Rename' : 'plan' in p.changes ? 'Take out of its plan' : 'Other';
  };
  const list = [...changes, ...stale];
  // Rows and groups keep the places they had when they came, so a decision moves nothing but what it takes away.
  const [places] = useState(() => new Map<string, number>()), at = (key: string) => places.get(key)!;
  for (const key of list.flatMap(p => [kind(p), proposalKey(p)])) if (!places.has(key)) places.set(key, places.size);
  list.sort((a,b) => at(kind(a)) - at(kind(b)) || at(proposalKey(a)) - at(proposalKey(b)));
  const first = list[0], mixed = list.some(p => p.executor !== first.executor || p.author !== first.author || age(p.createdAt) !== age(first.createdAt));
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
  const next = useRef<{at: number; key: boolean}>(undefined), rows = () => rowsOf(panel);
  // As a row goes, what is above it stays where it is, at the end of the list too. Otherwise a change passed by comes to lie under the finger.
  const goes = (press: MouseEvent, row: Pending) => {
    single(press);
    next.current = {at: rows().findIndex(at => at.dataset.proposal === proposalKey(row)), key: !press.detail};
    const {style, scrollTop, clientHeight} = panel.current!;
    style.setProperty('--end', scrollTop + clientHeight + 'px');
  };
  const answer = async (press: MouseEvent, batch: Pending[], accept: boolean) => {
    goes(press, batch[0]);
    setSaving(n => n + 1);
    const lost = await decide(batch, accept);
    if (lost.length) setStale(old => [...old, ...lost]);
    setSaving(n => n - 1);
  };
  useLayoutEffect(() => {
    if (!next.current || !panel.current) return;
    const left = rows();
    // For a press nothing scrolls, also where the next one does not fit. By keys it is brought in sight.
    left[Math.max(0,Math.min(left.length - 1,next.current.at))]?.focus({preventScroll: !next.current.key});
    next.current = undefined;
  });
  useEffect(() => {
    if (first || saving) return;
    const timer = setTimeout(close, 1100);
    return () => clearTimeout(timer);
  }, [first, saving]);
  return <>
    <button type="button" className="o-round" aria-label="Close review" onClick={close}><X size={18}/></button>
    <div className="o-decisions" ref={panel} data-empty={!first || undefined}><div className="o-col">
      <header><h1>{first ? headingOf(changes) : saving ? 'Saving…' : 'All decided'}</h1>
        {first && !mixed && by(first)}</header>
      {[...groups].map(([key,group]) => {
        const open = group.filter(p => !stale.includes(p)), {parentId, plan} = group[0].changes;
        const name = key.startsWith('parent:') ? 'Put under ' + parent(group[0],parentId!) : key.startsWith('plan:') ? 'Move to plan ' + plan : key;
        return <section className="o-section" key={key}><h2><span>{name}</span><small>{group.length}</small>
          {open.length > 1 && <span className="o-decide"><button type="button" className="o-chip" onClick={e => void answer(e,open,true)}>Accept all {open.length}</button>
            <button type="button" onClick={e => void answer(e,open,false)}>Reject all</button></span>}</h2>
          {group.map(p => <article className="o-row" key={proposalKey(p)} data-proposal={proposalKey(p)} data-first={p === first ? '' : undefined} tabIndex={-1} aria-label={p.item.title}>
            <Art item={p.item} size={23}/><div>
              <a href={recordPath(p.item)}>{p.item.title}</a>{several && <small> · {projectLabel(projectFor(p.project)!)}</small>}
              {Object.entries(p.changes).map(([field,to]) => <div key={field} className="o-difference"><span>{value(p,field,p.before[field])}</span><ArrowRight size={14}/><span>{value(p,field,to)}</span></div>)}
              {mixed && by(p)}<CommentText text={p.reason} item={p.item}/>
              {p.news && <><strong>New since you said no</strong><CommentText text={p.news} item={p.item}/></>}
              {stale.includes(p) && <strong>Changed meanwhile, so nothing was saved</strong>}</div>
            <div className="o-decide">{stale.includes(p) ? <button type="button" className="o-chip" onClick={e => { goes(e,p); setStale(old => old.filter(s => s !== p)); }}>Dismiss</button> :
              <><button type="button" className="o-chip" onClick={e => void answer(e,[p],true)}>Accept</button><button type="button" onClick={e => void answer(e,[p],false)}>Reject</button></>}</div>
          </article>)}
        </section>;
      })}
    </div></div><Toast/></>;
}

export function Review({open, changes, close}: {open: boolean; changes: Pending[]; close: () => void}) {
  const label = 'Review changes', panel = useRef<HTMLDivElement>(null), {items} = useProjects(), [lost, setStale] = useState<Pending[]>([]);
  const stale = lost.filter(p => items.some(i => i.uuid === p.uuid && i.scope === p.scope && i.project === p.project));
  useEffect(() => { if (!open) setStale([]); }, [open]);
  // The button goes with the last change it led to, and others may be left.
  const last = useHeld(open, changes.length), back = () => last ? true : document.querySelector<HTMLElement>('.o-confirm') ?? document.querySelector<HTMLElement>('.o-tabs [aria-current]');
  function keys(event: KeyboardEvent) {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const target = (event.target as Element).closest('article');
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      // With no row in focus, as after Undo, the keys start from what is on screen.
      const all = rowsOf(panel), top = Math.max(panel.current!.getBoundingClientRect().top, panel.current!.querySelector('header')!.getBoundingClientRect().bottom);
      const index = target ? all.indexOf(target) + (event.key === 'ArrowDown' ? 1 : -1) : Math.max(0, all.findIndex(row => row.getBoundingClientRect().top > top));
      all[index]?.focus();
    } else if (target === event.target && (event.key === 'Backspace' || event.key === 'Enter')) {
      event.preventDefault();
      if (!event.repeat) target!.querySelector<HTMLButtonElement>(event.key === 'Enter' ? '.o-decide button' : '.o-decide button:last-child')?.click();
    }
  }
  const decisions = <Decisions changes={changes} stale={stale} setStale={setStale} close={close} panel={panel}/>;
  if (useSheet(open)) return <Sheet label={changes.length || stale.length ? headingOf(changes) : label} open={open} setOpen={close} finalFocus={back} keys={keys}><div className="o-sorter o-review">{decisions}</div></Sheet>;
  return open && <Dialog.Root open onOpenChange={open => { if (!open) close(); }}><Dialog.Portal container={document.querySelector<HTMLElement>('.o-app')} className="absolute inset-0 z-10">
    <Dialog.Popup className="o-sorter o-review" aria-label={label} initialFocus={() => rowsOf(panel)[0]} finalFocus={back} onKeyDown={keys}>{decisions}</Dialog.Popup></Dialog.Portal></Dialog.Root>;
}
