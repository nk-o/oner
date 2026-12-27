// What the lists show and what a person does to records from them: answer, order, tick, sort, undo.
import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { closed, homeBucket, isDocument, priorityLevel, priorityOf, priorityRank } from '../project-model.mjs';
import type { Plan, Ref } from './agent';
import { letterOf } from './choose';
import { Modal, overlaid, sending } from './controls';
import { ActionHistory, type Direction } from './history';
import { archived, cap, kept, place, recordKey, recordPath, useProjects, type Choice, type Note, type Project, type RecordItem, type Snapshot, type Values } from './model';
import { change, navigate, post, readNext, saveMine, usePanel, type Mine, type Refusal } from './store';

export const day = 864e5;
export const time = (date?: string | null) => Date.parse(date ?? '') || 0;
export function age(date?: string | null) {
  const days = Math.max(0, Date.now() - time(date)) / day;
  if (days < 1 / 24) return Math.max(1, Math.round(days * 1440)) + ' min';
  if (days < 1) return Math.round(days * 24) + ' h';
  if (days < 30) return Math.round(days) + ' d';
  return days < 365 ? Math.round(days / 30) + ' mo' : Math.floor(days / 365) + ' y';
}

// When this person was last here, on this device: a pause of four hours starts a new visit.
export const lastVisit = (() => {
  const now = Date.now();
  let visit = {since: now - day, last: now};
  try {
    const saved = JSON.parse(localStorage.getItem('oner:visit') ?? 'null');
    if (saved) visit = {since: now - saved.last > 4 * 36e5 ? saved.last : saved.since, last: now};
    const keep = () => localStorage.setItem('oner:visit', JSON.stringify({...visit, last: Date.now()}));
    keep();
    document.addEventListener('visibilitychange', () => { try { keep(); } catch {} });
  } catch {}
  return visit.since;
})();

export const open = (i: RecordItem) => !closed(i) && !archived(i);
export const paper = (i: RecordItem) => isDocument(i.kind);
/** Where the note being written is kept, the same on every page. */
export const newNote = {id: 'notes'};
const waits = (status: string) => status === 'Needs decision' || status === 'In review';
export const waiting = (i: RecordItem) => open(i) && (!!i.question || waits(i.status));
export const working = (i: RecordItem) => open(i) && !waiting(i) && (!!i.working || i.status === 'In progress');
export const isLive = (i: RecordItem) => open(i) && !!i.working;
/** A status that says nothing but that its turn has not come. */
export const idle = (i: RecordItem) => i.status === 'Backlog' || i.status === 'To do';
export const byPriority = (a: RecordItem, b: RecordItem) => priorityRank(a) - priorityRank(b) || time(b.createdAt) - time(a.createdAt);

export type Naming = {from?: string; papers?: RecordItem[]; retry?: string};
/** `about` names the projects and groups an Undo needs, or the link it takes back, `unsaved` the form whose words it says are not saved. */
type Toast = {text: string; action?: string; undo?: () => void; redo?: () => void; href?: string; alert?: boolean; pending?: boolean; about?: (string | null | undefined)[]; unsaved?: Element} | null;
type Move = Pick<Mine & {action: 'next'}, 'after' | 'remove'>;
type Edit = {item: RecordItem; changes: Values; before: Values; next?: {from: Move; to: Move}};
type Receipt = {done: Edit[]; problem?: string; retry?: boolean};
type Action = Receipt & {page: string; record?: Ref; draft?: (undo: boolean) => void};
type NewRecord = {uuid: string; title: string; project: string; kind: string; description?: string; next?: boolean; priority?: string | null; parentId?: string};
const DeskContext = createContext<ReturnType<typeof useDeskState>>(null!);
export const useDesk = () => useContext(DeskContext);

/** How tall the message in `place` is while a card lies over it, so that the card ends above the whole of it, with its Undo. */
export function useToastHeight(place: string, on: boolean) {
  const {toast} = useDesk(), [tall, set] = useState(0);
  useLayoutEffect(() => {
    const box = on && document.querySelector<HTMLElement>(place + ' > .o-toast');
    if (!box) return set(0);
    const measure = () => set(box.offsetHeight), size = new ResizeObserver(measure);
    measure();
    size.observe(box);
    return () => size.disconnect();
  }, [toast, on]);
  return tall;
}

const stored = (item: RecordItem, key: string) =>
  key === 'priority' ? priorityLevel(item.priority) : (item[key as keyof RecordItem] as string | undefined) || null;
// Filing a document in a section, or choosing who sees a record, does not change it, so its date stays.
const edited = (item: RecordItem, values: Values): RecordItem => ({...item, ...(!Object.keys(values).every(key => key === 'groupTitle' || key === 'visibleTo') && {updatedAt: new Date().toISOString()}),
  ...Object.fromEntries(Object.entries(values).map(([key, value]) => [key, key === 'priority' ? priorityOf(value) : value ?? undefined])),
  ...('status' in values && {statusType: undefined}),
  // In another section it stands first until it gets a place there.
  ...(item.place !== undefined && ('groupTitle' in values || 'project' in values) && {place: null})});
const withItems = (data: Snapshot, next: Map<string, (i: RecordItem) => RecordItem>): Snapshot =>
  ({...data, items: data.items.map(i => next.get(recordKey(i))?.(i) ?? i)});

const partial = (done: Edit[]) => done.length === 1 ? 'Changed · ' + done[0].item.title : done.length + ' records changed';

function changesFor(list: RecordItem[], values: Values | ((i: RecordItem) => Values)): Edit[] {
  return list.flatMap(item => {
    const wanted = Object.entries(typeof values === 'function' ? values(item) : values).filter(([key, value]) => stored(item, key) !== value);
    // Reopening a local record also takes it out of the archive. Undo must put it back there.
    const status = wanted.find(([key]) => key === 'status')?.[1];
    if (!item.scope && archived(item) && status && !closed({status})) wanted.push(['bucket', homeBucket(item.kind)]);
    return wanted.length ? [{item, changes: Object.fromEntries(wanted), before: Object.fromEntries(wanted.map(([key]) => [key, stored(item, key)]))}] : [];
  });
}

function reverse({item, changes, before, next}: Edit): Edit {
  // A status reversal must not also reopen a record archived in another tab. Include the expected
  // bucket on both sides so that a different one conflicts at the same write as the status.
  const guard: Values = changes.status && !changes.bucket && !archived(item) ? {bucket: item.bucket} : {};
  return {item: edited(item, changes), changes: {...guard, ...before}, before: {...guard, ...changes}, next: next && {from: next.to, to: next.from}};
}

function useDeskState() {
  const ctx = useProjects();
  const {items, projects, save, subtasks, fold, projectFor, workspace, workspaces, me, address, drafts, warning} = ctx;
  usePanel(state => state.minute);
  const [toast, setToast] = useState<Toast>(null);
  const [manual, setManual] = useState('');
  async function copy(text: string, done: string) {
    try { await navigator.clipboard.writeText(text); show({text: done}); }
    catch { setManual(text); }
  }
  const [chosen, setChosen] = useState(new Set<string>());
  const [sorting, sort] = useState(false);
  // The section of documents whose name is being written: `from` its old name, or a new one for `papers`.
  const [naming, setNaming] = useState<Naming>();
  // The documents a person placed last, which their lists do not fold away.
  const [landed, setLanded] = useState<string[]>([]);
  // Counts what a person did to sections and the order in them: only the latest offers its Undo.
  const writes = useRef(0);
  const timer = useRef(0), said = useRef<Toast>(null);
  useEffect(() => () => clearTimeout(timer.current), []);
  function pause() { clearTimeout(timer.current); }
  function resume() {
    pause();
    if (said.current && !said.current.pending) timer.current = window.setTimeout(() => show(null), said.current.alert ? 12000 : 6000);
  }
  function show(next: Toast) {
    setToast(said.current = next);
    resume();
  }
  const failed = (error: unknown) => show({text: (error as Error).message, alert: true});
  /** Says what was saved, with an Undo that says why when it is refused. */
  const undoable = (text: string, undo: () => Promise<unknown>, about?: string[]) => show({text, about, undo: () => { show(null); undo().catch(failed); }});
  /** Saves what the Undo of a message would take along. The message goes meanwhile and comes back when that is refused. */
  async function outdate<T>(about: string, save: () => Promise<T>) {
    const old = said.current;
    if (!old?.about?.includes(about)) return save();
    show(null);
    try { return await save(); } catch (error) { if (!said.current) show(old); throw error; }
  }
  // Once the words are saved, or taken back, it is no longer true.
  useEffect(() => {
    const form = toast?.unsaved;
    if (!form) return;
    const watch = new MutationObserver(() => { if (!form.matches('body [data-dirty]') && said.current === toast) show(null); });
    watch.observe(document.body, {subtree: true, childList: true, attributeFilter: ['data-dirty']});
    return () => watch.disconnect();
  }, [toast]);

  // One order for the page: records that closed, wait or run since leave it by themselves.
  const order = new Map((ctx.next ?? []).map((n, at) => [recordKey(n), at]));
  const isNext = (i: RecordItem) => order.has(recordKey(i)) && open(i) && !waiting(i) && !working(i);
  const canQueue = (i: RecordItem) => open(i) && !paper(i) && !working(i) && !isNext(i);
  const next = items.filter(isNext).sort((a, b) => order.get(recordKey(a))! - order.get(recordKey(b))!);
  const backlog = (i: RecordItem) => open(i) && !paper(i) && !waiting(i) && !working(i) && !order.has(recordKey(i));
  const unsorted = (i: RecordItem) => backlog(i) && i.bucket === 'review';
  const here = (i: RecordItem) => place.project ? i.project === ctx.project?.id : !place.group || projectFor(i.project)?.group === place.group;
  const theirs = (i: RecordItem, name: string | undefined = i.assignee) => !place.person || name === place.person && (!place.team || (i.scope ?? 'local').startsWith(place.team));
  const pile = (test: (i: RecordItem) => boolean) => fold(items.filter(i => test(i) && here(i) && theirs(i)));
  const writable = projects.filter(p => !p.readOnly && (!p.scope || p.shared && !!workspace(p.scope)?.version && !workspace(p.scope)?.readOnly));
  const canEdit = (i: RecordItem) => !i.readOnly && (!i.scope || !!i.shared);
  // Oner Cloud says who may: who added the record, and the workspace's owner.
  const canHide = (i: RecordItem) => !!i.canHide && canEdit(i);
  // A dropped main task takes the open work inside it along.
  const family = (list: RecordItem[]) => [...new Set(list.flatMap(i => [i, ...subtasks(i).filter(open)]))].filter(canEdit);

  // Keep the original order, including neighbours in Next, even when a batch saves out of order.
  async function apply(batch: Edit[], confirmed?: Promise<Action | undefined>): Promise<Receipt> {
    const fields = (e: Edit) => !!Object.keys(e.changes).length;
    const errors: Refusal[] = [], refused = new Set<Edit>(), unmoved = new Set<Edit>();
    const moves = batch.filter(e => e.next);
    if (batch.length) await change(data => {
      const edits = batch.filter(e => fields(e) && !refused.has(e));
      if (edits.length) data = withItems(data, new Map(edits.map(e => [recordKey(e.item), i => edited(i, e.changes)])));
      if (!moves.length) return data;
      let next = data.next ?? [];
      for (const e of batch) {
        if (!e.next || refused.has(e) || unmoved.has(e)) continue;
        const {uuid, scope} = e.item, {remove, after} = e.next.to;
        next = next.filter(n => n.uuid !== uuid || n.scope !== scope);
        if (remove) continue;
        const at = next.findIndex(n => n.scope === scope && (after === null || n.uuid === after));
        next.splice(at < 0 ? next.length : after ? at + 1 : at, 0, {uuid, scope});
      }
      return {...data, next};
    }, async () => {
      if (confirmed) {
        batch = (await confirmed)?.done ?? [];
        if (batch.some(e => e.next)) {
          const next = await readNext();
          for (const e of batch) {
            if (!e.next) continue;
            const {remove, after} = e.next.from, list = next.filter(n => n.scope === e.item.scope);
            const at = list.findIndex(n => n.uuid === e.item.uuid);
            if (remove ? at >= 0 : at < 0 || after !== undefined && (list[at - 1]?.uuid ?? null) !== after) {
              refused.add(e);
              errors.push(Object.assign(new Error('Next changed elsewhere. The newer order was kept.'), {status: 409}));
            }
          }
        }
      }
      const edits = batch.filter(e => fields(e) && !refused.has(e));
      for (let at = 0; at < edits.length; at += 6) await Promise.all(edits.slice(at, at + 6).map(e =>
        save({action: 'edit', uuid: e.item.uuid, changes: e.changes, before: e.before}, e.item).catch(error => { refused.add(e); errors.push(error); })));
      for (const e of batch) {
        if (!e.next || refused.has(e)) continue;
        try { await saveMine({action: 'next', uuid: e.item.uuid, ...e.next.to}, e.item.scope); }
        catch (error) {
          errors.push(error as Refusal);
          if (fields(e)) unmoved.add(e);
          else refused.add(e);
        }
      }
    }, !!confirmed || batch.length > 6 || moves.length > 1 || !!moves.length && batch.some(fields));
    const done = batch.filter(e => !refused.has(e)).map(e => unmoved.has(e) ? {...e, next: undefined} : e);
    const first = errors[0];
    // Older panels signal a field conflict only by their suggestion to copy a draft.
    const conflict = first?.reason === 'conflict' || first?.conflicts || first?.status === 409 && first.message.includes('Copy your draft');
    const problem = first && (errors.length === 1 && batch.length === 1 ? '' : errors.length + ' of ' + batch.length + ' did not save. ') +
      (conflict ? 'This record changed elsewhere. The newer changes were kept.' : first.message);
    return {done, problem, retry: !!first && errors.every(e => !e.status || e.status >= 500)};
  }
  async function edit(list: RecordItem[], values: Values) {
    const {done, problem} = await apply(changesFor(list, values));
    if (problem) show({text: problem, alert: true});
    return {done, ok: !problem};
  }
  async function restore(done: Edit[]) {
    const back = apply(done.map(reverse)).then(({done, problem}) => {
      if (problem) show({text: problem, alert: true});
      return {done, ok: !problem};
    });
    await settle(done.filter(e => e.item.place != null && ('groupTitle' in e.changes || 'project' in e.changes)).map(e => e.item), back);
  }
  // Gives documents the places in their sections that they carry here, once `filed`, a move into the section, is saved.
  // Both show at once, so the document does not stop at the top on its way.
  // Where the move saves and the places do not, the refusal offers to take the move back.
  async function settle(papers: RecordItem[], filed?: ReturnType<typeof edit>, move?: () => {text: string; undo?: () => void}) {
    let refused = false;
    try {
      await Promise.all([filed, ...[...Map.groupBy(papers, i => i.project)].map(([project, list]) => {
        const {scope} = list[0], places = new Map(list.map(i => [recordKey(i), i.place ?? null]));
        return change(data => withItems(data, new Map(list.map(i => [recordKey(i), now => ({...now, place: places.get(recordKey(i))})]))), async () => {
          // The move says itself why it was refused.
          refused = !!filed && !(await filed).ok;
          if (refused) throw new Error();
          await post('/api/projects', {action: 'documents', project, places: Object.fromEntries(list.map(i => [i.uuid, i.place ?? null])), ...(scope && {team: workspace(scope)!.version})});
        });
      })]);
      return true;
    } catch (error) {
      if (refused) return;
      const {message} = error as Error, {text, undo} = move?.() ?? {};
      show({text: text ? message.replace(/\.?$/, '. ') + text : message, alert: true, undo});
    }
  }
  /** Puts a document into a section in the order given, where it stood in or came from another one. */
  async function arrange(item: RecordItem, order: RecordItem[], section: string) {
    // An Undo offered for an earlier move knows the order from before this one.
    show(null);
    setLanded([recordKey(item)]);
    const mine = ++writes.current, was = item.groupTitle ?? '', moves = was !== section;
    const text = moves ? told([item], 'groupTitle', section) : 'Document moved';
    const back = (papers: RecordItem[]) => () => {
      show(null);
      void settle(papers, moves ? edit([{...item, groupTitle: section}], {groupTitle: was || null}) : undefined);
    };
    const filed = moves ? edit([item], {groupTitle: section || null}) : undefined;
    if (await settle(order.map((i, place) => ({...i, place})), filed, moves ? () => ({text, undo: mine === writes.current ? back([item]) : undefined}) : undefined) && mine === writes.current) show({text, undo: back(order)});
  }
  const [actions] = useState(() => new ActionHistory<Action>());
  const current = useRef(ctx);
  current.current = ctx;
  const interaction = useRef(0);
  useEffect(() => {
    const movedOn = () => { interaction.current++; };
    const watch = new AbortController();
    for (const name of ['pointerdown', 'keydown', 'wheel']) addEventListener(name, movedOn, {capture: true, passive: true, signal: watch.signal});
    return () => watch.abort();
  }, []);
  const account = JSON.stringify(Object.entries(workspaces).map(([scope, w]) => [scope, w.version]).sort());
  useLayoutEffect(() => {
    actions.clear();
    show(null);
  }, [account]);

  // Never navigate away from unsaved words, or follow the person to a page they opened while saving.
  function reveal({record, page, done}: Action, when: number) {
    const movedOn = () => when !== interaction.current || document.querySelector('[data-dirty],.upload,.o-dim') || overlaid() || sending() || document.activeElement?.closest('input,textarea,[contenteditable]');
    if (movedOn()) return;
    if (record) {
      const item = current.current.items.find(i => recordKey(i) === recordKey(record));
      if (item && item !== current.current.item) navigate(recordPath(item));
      return;
    }
    if (location.pathname + location.search !== page) navigate(page);
    requestAnimationFrame(() => {
      if (location.pathname + location.search !== page || movedOn()) return;
      const ids = new Set(done.map(e => recordKey(e.item)));
      const rows = [...document.querySelectorAll<HTMLElement>('.o-page [data-id]')].filter(row => ids.has(row.dataset.id!));
      setChosen(new Set(rows.length > 1 ? rows.map(row => row.dataset.id!) : []));
      rows[0]?.querySelector('a')?.focus({preventScroll: true});
      rows[0]?.scrollIntoView({block: 'nearest', inline: 'nearest'});
    });
  }

  function travel(direction: Direction) {
    const undo = direction === 'undo', at = location.href, when = interaction.current;
    const move = actions.move(direction, action => ({...action, done: action.done.map(reverse)}), async (action, confirmed) => {
      const {done, problem, retry} = await apply(action.done, confirmed);
      if (!done.length) {
        if (retry) throw new Error(problem);
        if (problem && said.current === pending) show({text: problem, alert: true});
        return;
      }
      action.draft?.(undo);
      return {...action, done, problem};
    });
    if (!move) return;
    const {step, ready} = move;
    const pending = {text: (undo ? 'Undoing' : 'Redoing') + ' · ' + step.text, pending: true};
    show(pending);
    const opposite = undo ? 'redo' : 'undo';
    ready.then(result => {
      if (result?.problem) step.text = partial(result.done);
      if (said.current !== pending) return;
      if (!result || actions.top(opposite) !== step) return show(null);
      if (location.href === at && !result.draft) reveal(result, when);
      show({text: result.problem || (undo ? 'Undone: ' : 'Redone: ') + step.text, action: step.text, alert: !!result.problem, [opposite]: () => travel(opposite)});
    }, error => {
      if (said.current !== pending) return;
      const retry = actions.top(direction);
      if (retry) show({text: error.message, action: retry.text, alert: true, [direction]: () => travel(direction)});
      else failed(error);
    });
  }

  function remember(text: string, batch: Edit[], saving: Promise<Receipt>, href?: string, draft?: Action['draft']) {
    const page = location.pathname + location.search, record = ctx.item && {uuid: ctx.item.uuid, scope: ctx.item.scope};
    const action = {page, record, draft, done: batch};
    const step = actions.add(text, action, saving.then(({done}) => done.length ? {...action, done} : undefined));
    const notice = {text, action: text, href, undo: () => { if (actions.top('undo') === step) travel('undo'); }};
    show(notice);
    saving.then(({done, problem}) => {
      if (!problem) return;
      const latest = said.current;
      if (done.length) {
        step.text = draft ? 'Created · ' + done[0].item.title : partial(done);
        // An immediate Undo is already reversing the saved part. Leave its Redo in reach.
        if (latest?.pending) return;
      }
      if (latest?.undo && latest.undo !== notice.undo) show({...latest, text: problem + ' ' + latest.text, alert: true});
      else show({text: problem, action: step.text, alert: true, undo: done.length && actions.top('undo') === step ? notice.undo : undefined});
    }, () => { if (said.current?.undo === notice.undo) show(null); });
  }

  // A visible one-off Undo (for example a deleted note) takes precedence over older ticket changes.
  const commands = {
    undo: toast?.undo ? {text: toast.action ?? toast.text, run: toast.undo} : actions.top('undo') && {text: actions.top('undo')!.text, run: () => travel('undo')},
    redo: actions.top('redo') && {text: actions.top('redo')!.text, run: () => travel('redo')},
  };
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.altKey || !(event.metaKey || event.ctrlKey)) return;
      const letter = letterOf(event), command = letter === 'z' ? event.shiftKey ? commands.redo : commands.undo :
        letter === 'y' && event.ctrlKey && !event.shiftKey ? commands.redo : undefined;
      if (!command || overlaid() || sending() || document.querySelector('.o-dim') || (event.target as Element).closest?.('input,textarea,[contenteditable],.toolbar')) return;
      event.preventDefault();
      if (!event.repeat) command.run();
    };
    addEventListener('keydown', key);
    return () => removeEventListener('keydown', key);
  });

  async function commit(batch: Edit[], text: string) {
    if (!batch.length) return;
    const saving = apply(batch);
    remember(batch.length === 1 ? text + ' · ' + batch[0].item.title : text, batch, saving);
    await saving;
  }

  async function patch(list: RecordItem[], values: Values, text?: string, queued: RecordItem[] = []) {
    const editable = list.filter(canEdit);
    if (!text || 'groupTitle' in values || 'project' in values && list.some(paper)) {
      const mine = ++writes.current;
      if (text) show(null);
      const {done, ok} = await edit(editable, values);
      if (ok && text && done.length && mine === writes.current) show({text, undo: () => { show(null); void restore(done); }});
      return;
    }
    const batch = changesFor(editable, values);
    if (queued.length) includeMoves(batch, queued, {remove: true});
    await commit(batch, text);
  }
  function told(list: RecordItem[], key: string, value: string) {
    const many = list.length > 1 && list.length + ' ';
    if (key === 'assignee') return (many ? many + 'given to ' : 'Given to ') + (value || 'nobody');
    if (key === 'project') return (many ? many + 'moved to ' : 'Moved to ') + (projectFor(value)?.name ?? 'another project');
    if (key === 'groupTitle') return value ? (many ? many + 'moved to ' : 'Moved to ') + value : (many ? many + 'taken' : 'Taken') + ' out of ' + (list.length > 1 ? 'their sections' : list[0].groupTitle);
    if (key === 'visibleTo') return value ? 'Only you see ' + (many ? 'them' : 'it') + ' now' : 'Everyone in the project sees ' + (many ? 'them' : 'it') + ' now';
    const name = key === 'parentId' ? 'Main task' : key === 'kind' ? 'Type' : cap(key);
    if (!value) return many ? name + ' cleared on ' + list.length : name + ' cleared';
    if (value === 'Done') return many ? many + 'done' : 'Done';
    return (many || name + ' ') + 'set to ' + (key === 'kind' ? cap(value) : value);
  }
  // One field picked for one or several records, the same from the card, a menu or the bar for picked ones.
  async function set(list: RecordItem[], key: string, value: string) {
    if (key === 'groupTitle') setLanded(list.map(recordKey));
    try {
      // A task sent to the backlog leaves Next too, where it would stay on top of the work.
      await patch(list, {[key]: value || null}, told(list, key, value), key === 'status' && value === 'Backlog' ? list.filter(i => order.has(recordKey(i))) : []);
    } catch (error) { failed(error); }
  }

  function includeMoves(batch: Edit[], list: RecordItem[], to: Move) {
    const edits = new Map(batch.map(e => [recordKey(e.item), e]));
    for (const item of list) {
      const e = edits.get(recordKey(item)) ?? {item, changes: {}, before: {}};
      const at = order.get(recordKey(item));
      const from = at === undefined ? {remove: true} : {after: ctx.next!.slice(0, at).findLast(n => n.scope === item.scope)?.uuid ?? null};
      e.next = {from, to};
      if (!edits.has(recordKey(item))) batch.push(e);
    }
    const index = (e: Edit) => order.get(recordKey(e.item)) ?? Infinity;
    batch.sort((a, b) => index(a) - index(b));
  }
  function toNext(list: RecordItem[]) {
    const batch = changesFor(list.filter(canEdit), i => ({...(['Backlog', 'Paused'].includes(i.status) && {status: 'To do'}), ...(i.bucket === 'review' && {bucket: 'work'})}));
    includeMoves(batch, list.filter(i => !order.has(recordKey(i))), {});
    return commit(batch, list.length > 1 ? list.length + ' added to Next' : 'Added to Next');
  }
  function fromNext(item: RecordItem) {
    const batch: Edit[] = [];
    includeMoves(batch, [item], {remove: true});
    return commit(batch, 'Moved to the backlog');
  }
  // Local and team records keep separate orders, so a record moves among its own.
  function reorder(from: RecordItem, to: RecordItem, after: boolean) {
    const list = next.filter(i => i.scope === from.scope), a = list.indexOf(from);
    if (a < 0 || from === to || from.scope !== to.scope) return;
    list.splice(a, 1);
    const b = list.indexOf(to) + Number(after);
    if (a === b) return;
    const batch: Edit[] = [];
    includeMoves(batch, [from], {after: list[b - 1]?.uuid ?? null});
    void commit(batch, 'Moved in Next');
  }

  // The answer is a comment on the record. Its own words, or a choice without a status, hand the record back to work.
  const answered = useRef(0);
  async function answer(item: RecordItem, text: string, choice?: Choice) {
    // The next question opens under the pointer, so the second half of a double click is not its answer.
    if (Date.now() - answered.current < 500) return false;
    answered.current = Date.now();
    const status = choice?.status ?? (waits(item.status) ? 'To do' : item.status);
    try {
      // Own words stay in their field until they are saved, so a refusal does not lose them.
      await change(data => choice ? withItems(data, new Map([[recordKey(item), i => ({...edited(i, {status}), question: null})]])) : data, async () => {
        await save({action: 'comment', uuid: item.uuid, id: crypto.randomUUID(), text, answerTo: item.question!.id, ...(choice && {choice: choice.label})}, item);
        if (!choice?.status && status !== item.status) await save({action: 'edit', uuid: item.uuid, changes: {status}, before: {status: item.status}}, item);
      });
      show({text: status === 'Done' ? 'Closed' : status === 'Canceled' ? 'Dropped' : status === 'Paused' ? 'Paused' :
        item.working ? item.working.executor.split(' · ')[0] + ' reads your answer when it checks in' : 'Answer saved in the task for the next agent', href: recordPath(item)});
      return true;
    } catch (error) { answered.current = 0; failed(error); return false; }
  }

  // A form lets its words go before they are saved, so this device keeps them until the answer. Offered again
  // after the page was closed, they carry the id they were sent with and are not stored twice.
  async function hold<T>(key: ReturnType<typeof address>, words: Record<string, string>, send: () => Promise<T>) {
    try { drafts.hold(key, words.uuid, {values: {...words, tried: '1'}}); } catch {}
    try { return await send(); } finally { drafts.release(key, words.uuid); }
  }
  // The uuid comes from the caller, so a retry after a lost answer finds the record instead of adding another.
  // The record shows at once, without the id it gets when it is saved.
  async function put({uuid, title, project, kind, description = '', next, priority, parentId}: NewRecord, draft?: Action['draft']) {
    const target = projectFor(project);
    if (!target) throw new Error('This project is no longer here.');
    const scope = target.shared ? target.scope : undefined, at = new Date().toISOString();
    const item: RecordItem = {uuid, scope, shared: target.shared, id: '', project, title, description, kind, bucket: homeBucket(kind), status: 'To do', parentId,
      priority: priorityOf(priority ?? null), creator: writer(scope), comments: [], createdAt: at, updatedAt: at, whole: true};
    let problem: string | undefined;
    const saving = change(data => ({...data, items: data.items.some(i => i.uuid === uuid && i.scope === scope) ? data.items : [...data.items, item],
      ...(next && !problem && {next: [...data.next ?? [], {uuid, scope}]})}), async () => {
      await save({action: 'create', uuid, project, kind, title, description, parentId}, target);
      if (priority) await save({action: 'edit', uuid, changes: {priority}, before: {priority: null}}, target);
      if (next) {
        try { await saveMine({action: 'next', uuid}, scope); }
        catch (error) {
          if (!draft) throw error;
          problem = 'Created, but not added to Next. ' + (error as Error).message;
        }
      }
    }, true);
    if (draft || parentId) {
      const text = parentId ? 'Subtask added' : (next ? 'Added to Next' : isDocument(kind) ? 'Added to documents' : 'Added to the backlog') + (place.project ? '' : ' in ' + target.name);
      const added = [{item, before: {status: 'Canceled', bucket: 'archive'}, changes: {status: item.status, bucket: item.bucket}}];
      remember(text + ' · ' + title, added, saving.then(() => ({done: added, problem})), recordPath({uuid, scope}), draft);
    }
    await saving;
    return {uuid, scope};
  }
  const say = (item: RecordItem, id: string, text: string) => {
    const said = {id, author: writer(item.scope) ?? 'Me', body: text, createdAt: new Date().toISOString()};
    return change(data => withItems(data, new Map([[recordKey(item), i => i.comments.some(c => c.id === id) ? i : {...i, comments: [...i.comments, said]}]])),
      () => save({action: 'comment', uuid: item.uuid, id, text}, item), true);
  };
  // The title and text of a record, saved from its card.
  function write(item: RecordItem, changes: Values, before: Values) {
    const saving = change(data => withItems(data, new Map([[recordKey(item), i => edited(i, changes)]])), () => save({action: 'edit', uuid: item.uuid, changes, before}, item));
    const done = [{item, changes, before}];
    remember('Edited · ' + (changes.title || item.title), done, saving.then(() => ({done})));
    return saving;
  }
  async function create(record: NewRecord, draft: NonNullable<Action['draft']>) {
    try { return await put(record, draft); } catch (error) { failed(error); }
  }
  const file = (project: string, plan: Plan) => put({...plan, uuid: plan.id, project});
  // A repeat adds the person's words to the record that is already there.
  async function addTo({uuid, scope}: Ref, plan: Plan) {
    const item = items.find(i => i.uuid === uuid && i.scope === scope);
    if (!item) throw new Error('This task is no longer here.');
    await say(item, plan.id, plan.description || plan.title);
    if (plan.priority) await patch([item], {priority: plan.priority});
    return {uuid, scope};
  }

  // Notes follow the person between devices once they are signed in; until then they stay on this one.
  const notes = ctx.notes ?? [];
  const notesScope = Object.entries(workspaces).find(([, w]) => w.members && !w.readOnly)?.[0];
  // Returns how many of the changes were saved, so the card can keep the words of the others.
  async function writeNotes(apply: (list: Note[]) => Note[], bodies: [Mine, string?][]) {
    let saved = 0;
    try { await change(data => ({...data, notes: apply(data.notes ?? [])}), async () => { for (const [body, scope] of bodies) { await saveMine(body, scope); saved++; } }, bodies.some(([body]) => 'text' in body)); }
    catch (error) { failed(error); }
    return saved;
  }
  // A note sent again after a lost reply keeps its id, so it is not stored twice.
  const unsent = useRef<{id: string; text: string}[]>([]);
  // Words that were not saved go back to the new note: to its field while the card is open, else to the device, where the card finds them.
  const noteField = useRef<((words: string) => void) | null>(null);
  function offer(words: string[]) {
    if (!words.length) return;
    if (noteField.current) return noteField.current(words.join('\n'));
    const key = address(newNote, 'note');
    try { drafts.save(key, {values: {text: [...words, drafts.read(key)?.values.text].filter(Boolean).join('\n')}}); } catch {}
  }
  // A note deleted elsewhere leaves the words this device could not save to it.
  const listed = useRef(notes), dropped = useRef(new Set<string>());
  useEffect(() => {
    // With a warning some notes may only be out of reach.
    if (warning) return;
    const gone = listed.current.filter(n => !notes.some(({id}) => id === n.id) && !dropped.current.has(n.id));
    listed.current = notes;
    for (const {id, scope} of gone) {
      const key = address({uuid: id, scope}, 'note'), words = drafts.read(key)?.values.text.trim();
      if (!words) continue;
      offer([words]);
      drafts.save(key, null);
    }
  }, [notes]);
  async function addNotes(lines: string[]) {
    const again = (text: string) => {
      const at = unsent.current.findIndex(n => n.text === text);
      return at < 0 ? undefined : unsent.current.splice(at, 1)[0].id;
    };
    const added = lines.map(text => ({id: again(text) ?? crypto.randomUUID(), text, done: false, createdAt: new Date().toISOString(), scope: notesScope}));
    // The newest lies on top, so several lines are saved from the last one up.
    const saved = await hold(address(newNote, 'note'), {text: lines.join('\n'), uuid: added[0]?.id}, () =>
      writeNotes(list => [...added, ...list.filter(n => !added.some(a => a.id === n.id))], added.toReversed().map(n => [{action: 'note', id: n.id, text: n.text, add: true}, n.scope])));
    unsent.current.push(...added.slice(0, added.length - saved));
    return lines.slice(0, lines.length - saved);
  }
  const editNote = (note: Note, next: Partial<Pick<Note, 'text' | 'done'>>) =>
    writeNotes(list => list.map(n => n.id === note.id ? {...n, ...next} : n), [[{action: 'note', id: note.id, ...next}, note.scope]]);
  async function dropNote(note: Note) {
    dropped.current.add(note.id);
    const gone = await writeNotes(list => list.filter(n => n.id !== note.id), [[{action: 'note', id: note.id, remove: true}, note.scope]]);
    if (!gone) dropped.current.delete(note.id);
    return gone;
  }
  function removeNote(note: Note) {
    const gone = dropNote(note);
    // It comes back as it was, in its old place; when that is refused, its words go back to the field.
    const {id, text, done, createdAt, scope} = note;
    show({text: 'Note deleted', undo: async () => { show(null); const back = await writeNotes(list => {
      const at = list.findIndex(n => time(n.createdAt) < time(createdAt));
      return list.some(n => n.id === id) ? list : list.toSpliced(at < 0 ? list.length : at, 0, note);
    }, [[{action: 'note', id, text, done, createdAt, add: true}, scope]]); if (back) dropped.current.delete(id); else if (await gone) { unsent.current.push({id, text}); offer([text]); } }});
    return gone;
  }
  // "Ghost Kit: sticky column" belongs to Ghost Kit, and the name leaves its title.
  const mentions = (text: string, name: string) =>
    new RegExp('(?<![\\p{L}\\p{N}])' + name.replace(/[^\p{L}\p{N}\s]/gu, c => '\\u{' + c.codePointAt(0)!.toString(16) + '}') + '(?![\\p{L}\\p{N}])', 'iu').test(text);
  const named = (text: string) => writable.filter(p => mentions(text, p.name)).sort((a, b) => b.name.length - a.name.length)[0];
  const unprefixed = (text: string) => {
    const name = named(text)?.name;
    return name && text.toLowerCase().startsWith(name.toLowerCase() + ':') ? text.slice(name.length + 1).trim() || text : text;
  };
  // Where a new record goes when nothing names a project: the open one, else the last one used.
  // Among the projects of an open group, or all of them, the one a task was added to last.
  const picked = (list: Project[]) => list.find(p => p.id === kept('composer-project')) ?? (place.group || list.length === 1 ? list[0] : undefined);
  const home = writable.find(p => p.id === ctx.project?.id) ?? picked(place.group ? writable.filter(p => p.group === place.group) : writable);
  const noteProject = (note: Note) => named(note.text) ?? home ?? writable.find(p => p.id === 'personal');
  async function noteToTask(note: Note) {
    const project = noteProject(note);
    if (!project) { show({text: 'Open a project, or name it in the note', alert: true}); return 0; }
    const [title, ...lines] = unprefixed(note.text).split('\n');
    const saving = put({uuid: note.id, title, project: project.id, kind: 'task', description: lines.join('\n')});
    const gone = saving.then(() => dropNote(note));
    // A restored note can be converted again, so it needs an id distinct from the archived task.
    show({text: 'Added to the backlog · ' + title, href: recordPath({uuid: note.id, scope: project.scope}), undo: async () => {
      show(null);
      try {
        const removed = await gone;
        const changes = {status: 'Canceled', bucket: 'archive'}, before = {status: 'To do', bucket: 'work'};
        await change(data => withItems(data, new Map([[recordKey({uuid: note.id, scope: project.scope}), i => edited(i, changes)]])),
          () => save({action: 'edit', uuid: note.id, changes, before}, project));
        if (removed) offer(await addNotes([note.text]));
      } catch (error) { failed(error); }
    }});
    try { return await gone; } catch (error) { failed(error); return 0; }
  }

  const writer = (scope?: string) => scope ? workspace(scope)?.writer : me;
  const isMe = (name: string) => name === me || Object.values(workspaces).some(w => w.writer === name);

  return {writer, isMe, toast, show, pause, resume, commands, failed, undoable, outdate, copy, manual, setManual, sorting, sort, naming, setNaming, chosen, clear: () => setChosen(new Set()),
    choose: (ids: string[], on: boolean) => setChosen(set => { const next = new Set(set); for (const id of ids) on ? next.add(id) : next.delete(id); return next; }),
    next, isNext, canQueue, backlog, unsorted, here, theirs, pile, writable, home, canEdit, canHide, family, patch, set, restore, arrange, landed, writes, toNext, fromNext, reorder, answer, create, put, say, hold, write, file, addTo,
    notes, noteField, offer, addNotes, editNote, removeNote, noteProject, noteToTask, named, unprefixed};
}

export function DeskProvider({children}: {children: ReactNode}) {
  const desk = useDeskState(), close = () => desk.setManual('');
  return <DeskContext.Provider value={desk}>{children}
    <Modal title="Copy manually" open={!!desk.manual} onClose={close}>
      <div className="add-file"><label>Select and copy the text<textarea aria-label="Copy manually" readOnly value={desk.manual}
        onFocus={event => event.currentTarget.select()}/></label>
        <div className="actions"><button type="button" onClick={close}>Close</button></div></div>
    </Modal>
  </DeskContext.Provider>;
}
