// The one row every list uses, and a question that opens in place.
import { useDeferredValue, useState, type DragEvent, type MouseEvent, type ReactNode } from 'react';
import { ArrowUp, Check, ChevronDown, GripVertical } from 'lucide-react';
import { single, Tip } from './controls';
import { age, open, useDesk, working } from './desk';
import { RowMenu } from './menu';
import { recordKey, recordPath, useProjects, type RecordItem } from './model';
import { Art, Initial, Mark, onlyMe, SubtaskCount } from './rows';

export type Type = 'bug' | 'idea' | 'task' | 'document';
export const typeNames: Record<Type, string> = {bug: 'Bugs', idea: 'Ideas', task: 'Tasks', document: 'Documents'};
export const typeOf = ({kind}: Pick<RecordItem, 'kind'>) => (kind === 'reference' ? 'document' : kind) as Type;
export const Spin = () => <i className="o-spin" aria-hidden="true"/>;

// The project closes the row: its name where there is room, its logo where there is not.
export function Place({item}: {item: RecordItem}) {
  const {projectFor, projectLabel} = useProjects();
  const project = projectFor(item.project);
  return project ? <span className="o-place" title={projectLabel(project)}><span>{projectLabel(project)}</span><Mark id={project.id}/></span> : null;
}

export function Live({item}: {item: RecordItem}) {
  return item.working ? <small className="o-live" title={item.working.executor + ' for ' + item.working.holder}><Spin/>{age(item.working.since)}</small> : null;
}

// A page answers a click with the part in sight; what lies below it follows in the next frames.
export const useBelow = () => useDeferredValue(true, false);

export function Calm({title, text}: {title: string; text?: string}) {
  return <div className="o-calm"><h2>{title}</h2>{text && <p>{text}</p>}</div>;
}

export function Section({title, count, children}: {title: ReactNode; count?: number; children: ReactNode}) {
  return <section className="o-section"><h2>{title}{!!count && <small>{count}</small>}</h2>{children}</section>;
}

export function Fold({items, shown, children}: {items: RecordItem[]; shown: number; children: (item: RecordItem) => ReactNode}) {
  const {landed} = useDesk(), at = items.findLastIndex(i => landed.includes(recordKey(i)));
  const [open, setOpen] = useState(0), [was, setWas] = useState({landed, at});
  const cut = Math.max(shown, open), whole = cut >= items.length;
  // What the person puts past the cut while the list is on screen opens it that far. Folded away, it stays so.
  if (was.landed !== landed || was.at !== at) {
    setWas({landed, at});
    if (was.landed !== landed || was.at < cut) setOpen(Math.max(open, at + 1));
  }
  return <>{items.slice(0, cut).map(children)}
    {items.length > shown && <button type="button" className="o-more" aria-expanded={whole} onClick={() => setOpen(whole ? 0 : Infinity)}>
      {whole ? 'Show fewer' : items.length - cut + ' more'}<ChevronDown size={14}/></button>}</>;
}

const Quick = ({label, title, icon, run}: {label: string; title: string; icon: ReactNode; run: () => void}) =>
  <Tip label={label}><button type="button" className="o-act" aria-label={label + ': ' + title} onClick={event => { single(event); run(); }}>{icon}</button></Tip>;

/** What is being dragged, and what the pointer carries meanwhile: its name, where the browser would take its whole width. */
export let carried = '';
export function carry(event: DragEvent<HTMLElement>, type: string, id: string, name: string) {
  carried = id;
  event.dataTransfer.setData(type, id);
  event.dataTransfer.effectAllowed = 'move';
  const from = event.currentTarget, chip = document.createElement('div'), art = from.querySelector('.o-art');
  chip.className = 'o-carried';
  if (art) chip.append(art.cloneNode(true));
  chip.append(Object.assign(document.createElement('span'), {textContent: name}));
  document.body.append(chip);
  event.dataTransfer.setDragImage(chip, 18, 18);
  // The browser takes its picture right after this event.
  setTimeout(() => chip.remove());
  from.dataset.carried = '';
  addEventListener('dragend', () => { carried = ''; delete from.dataset.carried; }, {once: true});
}

let anchor = '';
// The type, the title, and at the end only what this list needs. The type turns into a check for picking several.
// With `order` rows take each other's place; with `loose` the section around them takes the one dropped.
export function Row({item, signs, end, order, loose, plain, home}: {item: RecordItem; signs?: ReactNode; end?: ReactNode; order?: boolean; loose?: boolean; plain?: boolean; home?: boolean}) {
  const {chosen, choose, toNext, patch, reorder, next, isNext, canEdit, writer} = useDesk();
  const {item: opened} = useProjects();
  const id = recordKey(item), on = chosen.has(id), editable = canEdit(item);
  const others = item.assignee && item.assignee !== writer(item.scope) && item.assignee;
  const pick = (event: MouseEvent) => {
    const ids = [...(event.currentTarget.closest('.o-page') ?? document).querySelectorAll<HTMLElement>('[data-id]')].map(row => row.dataset.id!);
    const from = event.shiftKey ? ids.indexOf(anchor) : -1, to = ids.indexOf(id);
    choose(from < 0 ? [id] : ids.slice(Math.min(from, to), Math.max(from, to) + 1), !on);
    anchor = id;
  };
  return <div className="o-row" data-record={id} data-id={editable && !plain ? id : undefined} data-on={on || undefined} data-current={opened && recordKey(opened) === id || undefined}
    draggable={order || loose || undefined}
    onDragStart={event => carry(event, 'text/oner', id, item.title)}
    {...order && {
      onDragOver: event => {
        if (!next.some(i => i.scope === item.scope && recordKey(i) === carried) || carried === id) return;
        event.preventDefault();
        const {top, height} = event.currentTarget.getBoundingClientRect();
        event.currentTarget.dataset.over = event.clientY < top + height / 2 ? 'before' : 'after';
      },
      onDragLeave: event => { if (!event.currentTarget.contains(event.relatedTarget as Node)) delete event.currentTarget.dataset.over; },
      onDrop: event => {
        const after = event.currentTarget.dataset.over === 'after';
        delete event.currentTarget.dataset.over;
        const from = next.find(i => recordKey(i) === event.dataTransfer.getData('text/oner'));
        if (from) { event.preventDefault(); reorder(from, item, after); }
      }}}>
    {order && <i className="o-grip" aria-hidden="true"><GripVertical size={14}/></i>}
    {editable && !plain ? <button type="button" className="o-pick" aria-pressed={on} aria-label={'Select ' + item.title} onClick={pick}>
      <Art item={item}/><b><Check size={15} strokeWidth={2.6}/></b></button> : <span className="o-pick"><Art item={item}/></span>}
    <a href={recordPath(item)} aria-description={item.visibleTo ? onlyMe : undefined}><span>{item.title}</span></a>
    {!plain && <SubtaskCount item={item}/>}{signs}
    <span className="o-end">{item.agentActivity && <small>Agent</small>}{home && <Place item={item}/>}{end}
      {!plain && others && <span role="img" aria-label={others} title={others}><Initial name={others} scope={item.scope}/></span>}</span>
    {editable && <span className="o-acts">
      {!plain && !working(item) && (isNext(item) || item.status === 'In review' ?
        <Quick label="Mark done" title={item.title} icon={<Check size={17}/>} run={() => void patch([item], {status: 'Done'}, 'Done')}/> :
        open(item) && <Quick label="Do next" title={item.title} icon={<ArrowUp size={17}/>} run={() => void toNext([item])}/>)}
      <RowMenu item={item}/></span>}
  </div>;
}

// A question opens in place, one at a time. Its title then leads to the record, where the same question stands, and
// so does every title while a record is open.
export function Asked({item, shown, show, home}: {item: RecordItem; shown: boolean; show: (on: boolean) => void; home?: boolean}) {
  const {canEdit} = useDesk();
  const {item: opened} = useProjects();
  const current = !!opened && recordKey(opened) === recordKey(item);
  return <div className="o-question" data-open={shown || undefined}>
    <div className="o-row" data-record={recordKey(item)} data-current={current || undefined}>
      <button type="button" className="o-pick" aria-expanded={shown} aria-label={(shown ? 'Fold ' : 'Unfold ') + item.title} onClick={() => show(!shown)}><Art item={item}/></button>
      {shown || opened ? <a href={recordPath(item)}><span>{item.title}</span></a> :
        <button type="button" className="o-name" aria-expanded={false} onClick={() => show(true)}><span>{item.title}</span></button>}
      <span className="o-end">{home && <Place item={item}/>}</span>
      {canEdit(item) && <span className="o-acts">{!current && <Quick label={shown ? 'Fold' : 'Answer'} title={item.title} run={() => show(!shown)}
        icon={<ChevronDown size={17} style={{rotate: shown ? '180deg' : undefined}}/>}/>}<RowMenu item={item}/></span>}
    </div>
    <div className="o-talk" hidden={!shown}>{shown && <a className="o-bubble" href={recordPath(item)}>{item.question!.text}</a>}<Replies item={item} folded={!shown}/></div>
  </div>;
}

export function Replies({item, folded}: {item: RecordItem; folded?: boolean}) {
  const {canEdit, copy} = useDesk(), {id} = item.question!;
  // Words live only in this view. A newer question gets a fresh form, never the previous answer.
  const [drafts, setDrafts] = useState<{id: string; text: string}[]>([]);
  if (!canEdit(item)) return null;
  function edit(text: string) {
    setDrafts(all => {
      const rest = all.filter(d => d.id !== id);
      return text ? [...rest, {id, text}] : rest;
    });
  }
  const previous = drafts.filter(d => d.id !== id), label = previous.length > 1 ? 'previous answers' : 'previous answer';
  return <>
    <div className="o-replies" data-dirty={drafts.length ? '' : undefined}>
      <Answer key={id} item={item} folded={folded} text={drafts.find(d => d.id === id)?.text ?? ''} edit={edit}/>
    </div>
    {!folded && !!previous.length && <div className="o-replies">
      <span className="recovery" role="status">The question changed. Copy your draft before replying.</span>
      <div className="actions">
        <button type="button" className="o-chip" onClick={() => void copy(previous.map(d => d.text).join('\n\n'), 'Copied')}>Copy {label}</button>
        <button type="button" className="o-chip" data-quiet aria-label={'Discard ' + label} onClick={event => { single(event); setDrafts(all => all.filter(d => d.id === id)); }}>Discard</button>
      </div>
    </div>}
  </>;
}

function Answer({item, folded, text, edit}: {item: RecordItem; folded?: boolean; text: string; edit: (text: string) => void}) {
  const {answer} = useDesk();
  const [writing, setWriting] = useState(false);
  const [busy, setBusy] = useState(false);
  if (folded) return null;
  return writing ?
    <form className="o-write" aria-busy={busy} onSubmit={async event => {
      event.preventDefault();
      if (busy || !text.trim()) return;
      setBusy(true);
      if (await answer(item, text.trim())) edit('');
      setBusy(false);
    }}>
      <input autoFocus aria-label="Your answer" placeholder="Your answer…" value={text} readOnly={busy} onChange={event => edit(event.target.value)}
        onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); edit(''); setWriting(false); } }}/>
      <button type="submit" className="o-send" aria-label="Send" disabled={busy || !text.trim()}>{busy ? <Spin/> : <ArrowUp size={17}/>}</button>
    </form> : <>
      {item.question!.choices.map(choice => <button key={choice.label} type="button" className="o-chip" onClick={() => void answer(item, choice.label, choice)}>{choice.label}</button>)}
      <button type="button" className="o-chip" data-quiet onClick={() => setWriting(true)}>Write…</button>
    </>;
}
