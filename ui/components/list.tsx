// The one row every list uses, its menu, and a question that opens in place.
import { useState, type MouseEvent, type ReactNode } from 'react';
import { ArrowUp, Check, ChevronDown, ChevronRight, Ellipsis, GripVertical } from 'lucide-react';
import { Menu } from '@base-ui/react/menu';
import { closed, homeBucket, isDocument, priorities, priorityLevel } from '../project-model.mjs';
import { Tip } from './controls';
import { age, open, paper, useDesk, working } from './desk';
import { archived, recordPath, useProjects, type RecordItem } from './model';
import { artworkKind, Initial, Kind, Mark, SubtaskCount } from './rows';

export type Type = 'feature' | 'bug' | 'check' | 'preview' | 'export' | 'task' | 'document';
export const typeNames: Record<Type, string> = {bug: 'Bugs', feature: 'Features', check: 'Checks', preview: 'Ideas', export: 'Exports', task: 'Tasks', document: 'Documents'};
export const typeOf = (item: Pick<RecordItem, 'kind' | 'title'>) => artworkKind(item) as Type;
// The artwork follows the title, so a type is drawn from a title that has it.
const sample: Record<Type, Pick<RecordItem, 'kind' | 'title'>> = {
  bug: {kind: 'bug', title: ''}, feature: {kind: 'task', title: 'Add'}, check: {kind: 'task', title: 'Check'}, preview: {kind: 'idea', title: ''},
  export: {kind: 'task', title: 'Export'}, task: {kind: 'task', title: ''}, document: {kind: 'document', title: ''},
};
export const TypeMark = ({type, size}: {type: Type; size: number}) => <Kind item={sample[type]} size={size}/>;
export const Art = ({item, size = 27}: {item: RecordItem; size?: number}) =>
  <span className="o-art" style={{width: size, height: size}}><Kind item={item} size={size}/></span>;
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

export function Section({title, count, children}: {title: ReactNode; count?: number; children: ReactNode}) {
  return <section className="o-section"><h2>{title}{!!count && <small>{count}</small>}</h2>{children}</section>;
}

export function Fold({items, shown, children}: {items: RecordItem[]; shown: number; children: (item: RecordItem) => ReactNode}) {
  const [all, setAll] = useState(false);
  return <>{(all ? items : items.slice(0, shown)).map(children)}
    {items.length > shown && <button type="button" className="o-more" aria-expanded={all} onClick={() => setAll(!all)}>
      {all ? 'Show fewer' : items.length - shown + ' more'}<ChevronDown size={14}/></button>}</>;
}

function RowMenu({item}: {item: RecordItem}) {
  const {toNext, fromNext, reorder, patch, family, isNext, next} = useDesk();
  const {roster} = useProjects();
  const act = (label: string, run: () => void, danger = false) => <Menu.Item className="option" data-danger={danger || undefined} onClick={run}>{label}</Menu.Item>;
  const pick = (label: string, value: string, none: string, options: readonly string[], set: (value: string) => void) => <Menu.SubmenuRoot>
    <Menu.SubmenuTrigger className="option" openOnHover delay={80}>{label}<small>{value || none}</small><ChevronRight size={15}/></Menu.SubmenuTrigger>
    <Menu.Portal><Menu.Positioner className="overlay" sideOffset={4} alignOffset={-6} collisionPadding={12}><Menu.Popup className="menu o-menu">
      <Menu.RadioGroup value={value} onValueChange={set}>{[...options, ''].map(name => <Menu.RadioItem key={name} className="option" value={name} closeOnClick>
        {name || none}<Menu.RadioItemIndicator className="check"><Check size={15}/></Menu.RadioItemIndicator></Menu.RadioItem>)}</Menu.RadioGroup>
    </Menu.Popup></Menu.Positioner></Menu.Portal></Menu.SubmenuRoot>;
  const mine = next.filter(i => i.scope === item.scope), at = mine.indexOf(item);
  const line = <Menu.Separator className="o-line"/>;
  return <Menu.Root modal={false}><Menu.Trigger render={<button type="button" className="o-act" aria-label={'More for ' + item.title}><Ellipsis size={18}/></button>}/>
    <Menu.Portal><Menu.Positioner className="overlay" align="end" sideOffset={6} collisionPadding={12}><Menu.Popup className="menu o-menu">
      {archived(item) ? act('Restore', () => void patch([item], {bucket: homeBucket(item.kind)}, 'Restored')) :
        closed(item) ? act('Reopen', () => void patch([item], {status: 'To do'}, 'Reopened')) : <>
          {isNext(item) ? <>
            {at > 0 && act('Move up', () => reorder(item, mine[at - 1]))}
            {at < mine.length - 1 && act('Move down', () => reorder(item, mine[at + 1]))}
            {act('Move to the backlog', () => void fromNext(item))}
          </> : !paper(item) && !working(item) && act('Do next', () => void toNext([item]))}
          {!isDocument(item.kind) && act('Mark done', () => void patch([item], {status: 'Done'}, 'Done'))}
          {line}
          {pick('Priority', priorityLevel(item.priority) ?? '', 'None', priorities, value => void patch([item], {priority: value || null}, value ? 'Priority set to ' + value : 'Priority cleared'))}
          {pick('Assignee', item.assignee ?? '', 'Nobody', roster(item.scope), value => void patch([item], {assignee: value || null}, 'Given to ' + (value || 'nobody')))}
          {line}
          {isDocument(item.kind) ? act('Archive', () => void patch([item], {bucket: 'archive'}, 'Archived')) :
            act('Drop', () => void patch(family([item]), {status: 'Canceled'}, 'Dropped'), true)}
        </>}
    </Menu.Popup></Menu.Positioner></Menu.Portal></Menu.Root>;
}

const Quick = ({label, title, icon, run}: {label: string; title: string; icon: ReactNode; run: () => void}) =>
  <Tip label={label}><button type="button" className="o-act" aria-label={label + ': ' + title} onClick={run}>{icon}</button></Tip>;

let anchor = '';
// The type, the title, and at the end only what this list needs. The type turns into a check for picking several.
export function Row({item, end, order, plain, home}: {item: RecordItem; end?: ReactNode; order?: boolean; plain?: boolean; home?: boolean}) {
  const {chosen, choose, toNext, patch, reorder, next, isNext, canEdit, writer} = useDesk();
  const {item: opened} = useProjects();
  const id = recordPath(item), on = chosen.has(id), editable = canEdit(item);
  const others = item.assignee && item.assignee !== writer(item.scope) && item.assignee;
  const pick = (event: MouseEvent) => {
    const ids = [...(event.currentTarget.closest('.o-page') ?? document).querySelectorAll<HTMLElement>('[data-id]')].map(row => row.dataset.id!);
    const from = event.shiftKey ? ids.indexOf(anchor) : -1, to = ids.indexOf(id);
    choose(from < 0 ? [id] : ids.slice(Math.min(from, to), Math.max(from, to) + 1), !on);
    anchor = id;
  };
  return <div className="o-row" data-id={editable && !plain ? id : undefined} data-on={on || undefined} data-current={opened && recordPath(opened) === id || undefined}
    draggable={order || undefined}
    onDragStart={event => { event.dataTransfer.setData('text/oner', id); event.dataTransfer.effectAllowed = 'move'; }}
    onDragOver={event => { if (order && event.dataTransfer.types.includes('text/oner')) { event.preventDefault(); event.currentTarget.dataset.over = ''; } }}
    onDragLeave={event => { delete event.currentTarget.dataset.over; }}
    onDrop={event => {
      delete event.currentTarget.dataset.over;
      const from = next.find(i => recordPath(i) === event.dataTransfer.getData('text/oner'));
      if (order && from) { event.preventDefault(); reorder(from, item); }
    }}>
    {order && <i className="o-grip" aria-hidden="true"><GripVertical size={14}/></i>}
    {editable && !plain ? <button type="button" className="o-pick" aria-pressed={on} aria-label={'Select ' + item.title} onClick={pick}>
      <Art item={item}/><b><Check size={15} strokeWidth={2.6}/></b></button> : <span className="o-pick"><Art item={item}/></span>}
    <a href={id}><span>{item.title}</span></a>
    {!plain && <SubtaskCount item={item}/>}
    <span className="o-end">{item.agentActivity && <small>Agent</small>}{home && <Place item={item}/>}{end}
      {!plain && others && <span role="img" aria-label={others} title={others}><Initial name={others} scope={item.scope}/></span>}</span>
    {editable && <span className="o-acts">
      {!plain && !working(item) && (isNext(item) || item.status === 'In review' ?
        <Quick label="Mark done" title={item.title} icon={<Check size={17}/>} run={() => void patch([item], {status: 'Done'}, 'Done')}/> :
        open(item) && <Quick label="Do next" title={item.title} icon={<ArrowUp size={17}/>} run={() => void toNext([item])}/>)}
      <RowMenu item={item}/></span>}
  </div>;
}

// A question opens in place, one at a time. Its title then leads to the record, where the same question stands.
export function Asked({item, shown, show, home}: {item: RecordItem; shown: boolean; show: (on: boolean) => void; home?: boolean}) {
  const {canEdit} = useDesk();
  const {item: opened} = useProjects();
  const current = !!opened && recordPath(opened) === recordPath(item);
  return <div className="o-question" data-open={shown || undefined}>
    <div className="o-row" data-current={current || undefined}>
      <button type="button" className="o-pick" aria-expanded={shown} aria-label={(shown ? 'Fold ' : 'Unfold ') + item.title} onClick={() => show(!shown)}><Art item={item}/></button>
      {shown || current ? <a href={recordPath(item)}><span>{item.title}</span></a> :
        <button type="button" className="o-name" aria-expanded={false} onClick={() => show(true)}><span>{item.title}</span></button>}
      <span className="o-end">{home && <Place item={item}/>}</span>
      {canEdit(item) && <span className="o-acts">{!current && <Quick label={shown ? 'Fold' : 'Answer'} title={item.title} run={() => show(!shown)}
        icon={<ChevronDown size={17} style={{rotate: shown ? '180deg' : undefined}}/>}/>}<RowMenu item={item}/></span>}
    </div>
    {shown && <div className="o-talk"><a className="o-bubble" href={recordPath(item)}>{item.question!.text}</a><Replies item={item}/></div>}
  </div>;
}

export function Replies({item}: {item: RecordItem}) {
  const {answer, canEdit} = useDesk();
  const [writing, setWriting] = useState(false);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  if (!canEdit(item)) return null;
  return <div className="o-replies">{writing ?
    <form className="o-write" data-dirty={text ? '' : undefined} aria-busy={busy} onSubmit={async event => {
      event.preventDefault();
      if (busy || !text.trim()) return;
      setBusy(true);
      if (await answer(item, text.trim())) setText('');
      setBusy(false);
    }}>
      <input autoFocus aria-label="Your answer" placeholder="Your answer…" value={text} readOnly={busy} onChange={event => setText(event.target.value)}
        onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); setText(''); setWriting(false); } }}/>
      <button type="submit" className="o-send" aria-label="Send" disabled={busy || !text.trim()}><ArrowUp size={17}/></button>
    </form> : <>
      {item.question!.choices.map(choice => <button key={choice.label} type="button" className="o-chip" onClick={() => void answer(item, choice.label, choice)}>{choice.label}</button>)}
      <button type="button" className="o-chip" data-quiet onClick={() => setWriting(true)}>Write…</button>
    </>}</div>;
}
