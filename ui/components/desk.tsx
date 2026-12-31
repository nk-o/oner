// What the lists show and what a person does to records from them: answer, order, tick, sort, undo.
import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { closed, homeBucket, isDocument, priorityLevel, priorityOf, priorityRank } from '../project-model.mjs';
import type { Plan, Ref } from './agent';
import { letterOf } from './choose';
import { Modal, overlaid, sending } from './controls';
import { ActionHistory, type Direction } from './history.mjs';
import { archived, cap, kept, place, proposalKey, recordKey, recordPath, useProjects, type Choice, type Note, type Pending, type Project, type RecordItem, type Snapshot, type Values } from './model';
import { change, lend, navigate, post, readSnapshot, saveMine, usePanel, type Mine, type Refusal } from './store';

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
export const documentPositions = (items: RecordItem[]) => Object.fromEntries(items.map(i => [i.uuid, {groupTitle: i.groupTitle || null, place: i.place ?? null}]));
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
type Toast = {text: string; action?: string; undo?: () => void; redo?: () => void; href?: string; alert?: boolean; /** Only a new access token of Amp helps. */ connect?: boolean; pending?: boolean; about?: (string | null | undefined)[]; unsaved?: Element} | null;
/** What a message lets the person take back or make again. A reminder does not take its place. */
export const offers = (toast?: Toast) => toast?.undo ?? toast?.redo;
/** Says why a sheet or a dialog stays: words in this form are not saved. */
export const keep = (desk: Desk | null, unsaved: Element) => { if (!offers(desk?.toast)) desk?.show({text: 'Unsaved changes here', unsaved}); };
type Move = Pick<Mine & {action: 'next'}, 'after' | 'remove'>;
type Edit = {item: RecordItem; changes: Values; before: Values; next?: {from: Move; to: Move}};
type Receipt = {done: Edit[]; problem?: string; retry?: boolean};
export type Replay = {settings?: string; apply?: (data: Snapshot) => Snapshot; send: (data: Snapshot) => Promise<unknown>};
type Action = Receipt & {page: string; record?: Ref; draft?: (undo: boolean) => void; replay?: Record<Direction, Replay>};
const accountOf = (workspaces: Snapshot['workspaces']) => JSON.stringify(Object.entries(workspaces).map(([scope, w]) => [scope, w.version, w.memberId]).sort());
type NewRecord = {uuid: string; title: string; project: string; kind: string; description?: string; next?: boolean; priority?: string | null; parentId?: string; parts?: string[]; visibleTo?: RecordItem['visibleTo']};
export type Desk = ReturnType<typeof useDeskState>;
export const DeskContext = createContext<Desk>(null!);
export const useDesk = () => useContext(DeskContext);

const stored = (item: RecordItem, key: string) =>
  key === 'parts' ? item.parts ?? [] : key === 'priority' ? priorityLevel(item.priority) : (item[key as keyof RecordItem] as string | undefined) || null;
// Filing a document in a section, or choosing who sees a record, does not change it, so its date stays.
const edited = (item: RecordItem, values: Values): RecordItem => ({...item, ...(!Object.keys(values).every(key => ['groupTitle','visibleTo','parts'].includes(key)) && {updatedAt: new Date().toISOString()}),
  ...Object.fromEntries(Object.entries(values).map(([key, value]) => [key, key === 'priority' ? priorityOf(value) : value ?? undefined])),
  ...('status' in values && {statusType: undefined}),
  // In another section it stands first until it gets a place there.
  ...(item.place !== undefined && ('groupTitle' in values || 'project' in values) && {place: null})});
const withItems = (data: Snapshot, next: Map<string, (i: RecordItem) => RecordItem>): Snapshot =>
  ({...data, items: data.items.map(i => next.get(recordKey(i))?.(i) ?? i)});

// Undo of a new record takes its words back from the people of a team project too, unless someone has it to do by now.
export const takenBack = ({scope, visibleTo, assignee}: Pick<RecordItem, 'scope' | 'visibleTo' | 'assignee'>): Values =>
  ({status: 'Canceled', bucket: 'archive', ...(scope && !visibleTo && !assignee && {visibleTo: 'me'})});

const partial = (done: Edit[]) => done.length === 1 ? 'Changed · ' + done[0].item.title : done.length + ' records changed';

function changesFor(list: RecordItem[], values: Values | ((i: RecordItem) => Values)): Edit[] {
  return list.flatMap(item => {
    const wanted = Object.entries(typeof values === 'function' ? values(item) : values).filter(([key, value]) =>
      key === 'parts' ? JSON.stringify(item.parts ?? []) !== JSON.stringify(value) : stored(item, key) !== value);
    if (item.parts?.length && wanted.some(([key]) => key === 'project') && !wanted.some(([key]) => key === 'parts')) wanted.push(['parts', []]);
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
  const [lit, light] = useState<{task?: string; plan?: string; node?: string}>({});
  useLayoutEffect(() => { if (lit.task || lit.plan || lit.node) light({}); }, [place.project, place.tab, place.view, place.part]);
  const pickedTask = lit.task ? ctx.product?.tasks.find(i => i.uuid === lit.task) : undefined;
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
  const failed = (error: unknown) => show({text: (error as Error).message, alert: true, connect: (error as Refusal).reason === 'not_connected'});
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
    const watch = new MutationObserver(() => { if (!form.matches('body :is([data-dirty],[data-typed])') && said.current === toast) show(null); });
    watch.observe(document.body, {subtree: true, childList: true, attributeFilter: ['data-dirty', 'data-typed']});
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
  const on = place.tab === 'backlog' && place.part && ctx.product ? new Set(ctx.part ? [...ctx.part.own, ...ctx.part.touched] : ctx.product.loose) : undefined;
  const matching = (test: (i: RecordItem) => boolean, anyPart = false) => items.filter(i => test(i) && here(i) && theirs(i) && (anyPart || !on || on.has(i)));
  const pile = (test: (i: RecordItem) => boolean) => fold(matching(test));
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
    }, async data => {
      if (confirmed) {
        batch = (await confirmed)?.done ?? [];
        if (batch.some(e => e.next)) {
          const next = (await readSnapshot()).next ?? [];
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
      // A failed section creation must not be followed by an edit that silently recreates it.
      for (const e of batch) if (paper(e.item) && ('groupTitle' in e.changes || 'project' in e.changes)) {
        const sections = data.projects.find(p => p.id === e.item.project)?.sections;
        if (typeof e.changes.groupTitle === 'string' && sections && !sections.includes(e.changes.groupTitle)) {
          refused.add(e);
          errors.push(new Error('The section was not saved. Try again.'));
        }
        e.item = data.items.find(i => recordKey(i) === recordKey(e.item)) ?? e.item;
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
  function savePlaces(list: RecordItem[], prior: RecordItem[]) {
    const {project, scope} = list[0];
    return post('/api/projects', {action: 'documents', project, before: documentPositions(prior), places: Object.fromEntries(list.map(i => [i.uuid, i.place ?? null])), ...(scope && {team: workspace(scope)!.version})});
  }
  // Filing clears a document's place. Check all the positions before writing anything, then put
  // back the section, its documents, and finally their places. A retry resumes at the first refusal.
  function restore(from: RecordItem[], to: RecordItem[], section?: () => Promise<void>): Replay {
    const saved = new Map<string, RecordItem>(), attempted = new Map<string, RecordItem>();
    const matches = (a: RecordItem, b: RecordItem) => paper(a) === paper(b) && a.project === b.project && (a.place ?? null) === (b.place ?? null) && stored(a, 'groupTitle') === stored(b, 'groupTitle');
    const positions = new Map(to.map(i => [recordKey(i), (now: RecordItem) => ({...now, project: i.project, groupTitle: i.groupTitle, place: i.place})]));
    return {apply: data => withItems(data, positions), async send(data) {
      const live = new Map(data.items.map(i => [recordKey(i), i]));
      for (const [at, item] of from.entries()) {
        const key = recordKey(item), now = live.get(key), dest = to[at], sent = attempted.get(key);
        if (now && sent && matches(now, sent)) saved.set(key, now);
        const project = data.projects.find(p => p.id === dest.project);
        if (!now || !project || !matches(now, saved.get(key) ?? item) ||
            !section && dest.project === now.project && dest.groupTitle && now.visibleTo !== 'me' && project.sections && !project.sections.includes(dest.groupTitle)) {
          throw Object.assign(new Error('Documents changed elsewhere. The newer changes were kept.'), {status: 409});
        }
      }
      await section?.();
      const places: RecordItem[] = [];
      for (const dest of to) {
        const key = recordKey(dest), item = live.get(key)!;
        const field = item.project !== dest.project ? 'project' : 'groupTitle';
        const [edit] = changesFor([item], {[field]: stored(dest, field)});
        if (edit) {
          const filed = edited(item, edit.changes);
          attempted.set(key, filed);
          await save({action: 'edit', uuid: item.uuid, changes: edit.changes, before: edit.before}, item);
          saved.set(key, filed);
        }
        if ((dest.place ?? null) !== ((saved.get(key) ?? item).place ?? null)) places.push(dest);
      }
      for (const list of Map.groupBy(places, i => i.project).values()) {
        for (const item of list) attempted.set(recordKey(item), item);
        await savePlaces(list, list.map(i => saved.get(recordKey(i)) ?? live.get(recordKey(i))!));
        for (const item of list) saved.set(recordKey(item), item);
      }
      saved.clear();
      attempted.clear();
    }};
  }
  // A drop between two documents files and orders them as one step. If only the filing
  // saved, neither direction should touch the order that was refused.
  async function fileDocuments(batch: Edit[], text: string, order?: RecordItem[]) {
    if (!batch.length && !order) return;
    const mine = ++writes.current;
    const moved = new Map(batch.map(e => [recordKey(e.item), edited(e.item, e.changes)]));
    const before = order ?? batch.map(e => e.item);
    const after = order ? order.map((i, place) => ({...(moved.get(recordKey(i)) ?? i), place})) : [...moved.values()];
    const undo = restore(after, before), redo = restore(before, after);
    function confirmed(from: RecordItem[], to: RecordItem[]) {
      Object.assign(undo, restore(to, from));
      Object.assign(redo, restore(from, to));
    }
    const filed = apply(batch);
    let prior = before;
    const sent = order ? change(redo.apply!, async data => {
      const receipt = await filed;
      if (receipt.problem) throw new Error(receipt.problem);
      const live = new Map(data.items.map(i => [recordKey(i), i]));
      const current = order.map(i => live.get(recordKey(i)) ?? i);
      prior = current.map(i => receipt.done.find(e => recordKey(e.item) === recordKey(i))?.item ?? i);
      if (prior.some((i, at) => i.project !== before[at].project || stored(i, 'groupTitle') !== stored(before[at], 'groupTitle'))) throw new Error('The section changed. Try again.');
      await savePlaces(after, current);
      return receipt;
    }).catch(async error => ({done: (await filed).done, problem: error.message})) : filed;
    const saving = sent.then(({done, problem}) => {
      if (!problem) {
        if (!order) prior = done.map(e => e.item);
        if (prior.some((i, at) => i.place !== before[at].place)) confirmed(prior, after);
        if (mine === writes.current && said.current?.alert && !said.current.undo) show(null);
        return true;
      }
      if (done.length) {
        const from = done.map(e => e.item);
        confirmed(from, from.map(i => moved.get(recordKey(i))!));
        if (order) problem = problem.replace(/\.?$/, '. ') + text;
      }
      if (!done.length || !said.current?.pending) show({text: problem, alert: true, undo: done.length && mine === writes.current ? notice.undo : undefined});
      return !!done.length;
    });
    const notice = track(text, saving, undo, redo, {wait: true});
    await saving;
  }
  /** Puts a document into a section in the order given, where it stood in or came from another one. */
  function arrange(item: RecordItem, order: RecordItem[], section: string) {
    setLanded([recordKey(item)]);
    const batch = changesFor([item], {groupTitle: section || null});
    return fileDocuments(batch, batch.length ? told([item], 'groupTitle', section) : 'Document moved', order);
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
  const account = accountOf(workspaces);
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
    const settings = actions.top(direction)?.value.replay?.[direction].settings;
    const unsaved = settings && [...document.querySelectorAll(':is(.o-slip,.o-beside,.o-flyout) [data-dirty]')].find(form => {
      // Undoing creation while giving a new group its first name cancels both together.
      if (direction === 'undo' && form.matches('[data-creating]')) return false;
      return settings === (form.closest<HTMLElement>('[data-editing]')?.dataset.editing ?? place.project ?? place.group);
    });
    if (unsaved) {
      show({unsaved, text: 'Save or cancel your changes first.'});
      return;
    }
    const undo = direction === 'undo', at = location.href, when = interaction.current;
    const move = actions.move(direction, action => ({...action, done: action.done.map(reverse)}), async (action, confirmed) => {
      if (action.replay) {
        let replay: Replay | undefined = action.replay[direction];
        try {
          return await change(data => replay?.apply?.(data) ?? data, async () => {
            const step = await confirmed;
            replay = step?.replay?.[direction];
            if (!replay) return;
            const latest = await readSnapshot();
            if (accountOf(latest.workspaces) !== account) throw Object.assign(new Error('The workspace changed. Please reload.'), {status: 409});
            try { await replay.send(latest); }
            catch (error) {
              if (!(error as {partial?: boolean}).partial) throw error;
              return {...step!, problem: (error as Error).message};
            }
            return {...step!, problem: undefined};
          }, true);
        } catch (error) {
          const {status, recovered} = error as Refusal & {recovered?: boolean};
          if (!recovered && (!status || status >= 500 || status === 429)) throw error;
          if (said.current === pending) failed(error);
          return;
        }
      }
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
      if (result?.problem && result.done.length) step.text = partial(result.done);
      if (said.current !== pending) return;
      if (!result || actions.top(opposite) !== step) return show(null);
      if (location.href === at && !result.draft && !result.replay) reveal(result, when);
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

  // Register before saving finishes so a shortcut can follow a click without overtaking it.
  // Saving that ends with a text names what was saved, when that is less than was asked.
  function track(text: string, saving: Promise<unknown>, undo: Replay, redo: Replay,
    {wait, silent, about, href}: {wait?: boolean; silent?: boolean; about?: NonNullable<Toast>['about']; href?: string} = {}) {
    const action = {page: location.pathname + location.search, done: [], replay: {undo, redo}};
    const step = actions.add(text, action, saving.then(result => result === false ? undefined : action, () => undefined));
    const notice = {text, action: text, about, href, undo: () => { if (actions.top('undo') === step) travel('undo'); }};
    if (!silent) show(wait ? null : notice);
    const finish = (saved: boolean) => {
      if (!saved && said.current?.undo === notice.undo) show(null);
      if (saved && wait && !silent && !said.current && actions.top('undo') === step) show(notice);
    };
    saving.then(result => { if (typeof result === 'string') step.text = result; finish(result !== false); }, () => finish(false));
    return notice;
  }

  const commands = {
    undo: actions.top('undo') && {text: actions.top('undo')!.text, run: () => travel('undo')},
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

  const decides = (p: Pending) => writer(p.scope) === p.decider && canEdit(p.item) && writable.some(project => project.id === p.project);
  // Rejecting changes only the proposal. Accepting changes the task, so its Undo is an ordinary guarded edit.
  // What comes back was decided by someone else first, or changed meanwhile: nothing was saved for it.
  async function decide(list: Pending[], accept: boolean) {
    const ids = new Set(list.map(proposalKey)), stale: Pending[] = [];
    const remove = (data: Snapshot) => ({...data, proposals: data.proposals?.filter(p => !ids.has(proposalKey(p)))});
    const decided = () => list.filter(p => ids.has(proposalKey(p)) && !stale.includes(p));
    const skipped = (done: string) => (decided().length ? decided().length + ' ' + done + ', ' : '') + stale.length + (stale.length === 1 ? ' change skipped.' : ' changes skipped.');
    if (!accept) {
      let problem: string | undefined;
      const named = () => { const list = decided(); return list.length === 1 ? 'Rejected · ' + list[0].item.title : list.length + ' changes rejected'; };
      const send = (action: 'reject'|'reopen') => async () => {
        const left = decided();
        for (let sent = 0; left.length; sent++) {
          const batch = left.filter(p => p.scope === left[0].scope).slice(0, 25);
          try {
            const answer = await post('/api/projects', {action: 'decide', team: workspace(batch[0].scope)!.version, [action]: batch.map(p => p.id)});
            stale.push(...batch.filter(p => answer.stale.includes(p.id)));
          } catch (error) {
            if (!sent) throw error;
            // What was saved before this keeps its way back.
            for (const p of left) ids.delete(proposalKey(p));
            throw Object.assign(error as Error, {partial: true});
          }
          left.splice(0, left.length, ...left.filter(p => !batch.includes(p)));
        }
        return !!decided().length;
      };
      const reject = {apply: remove, send: send('reject')}, saving = change(remove, async () => {
        await reject.send().catch(error => {
          if (!error.partial) throw error;
          problem = error.message;
        });
        return !!decided().length && named();
      }, true);
      const notice = track(named(), saving,
        {apply: data => ({...data, proposals: [...decided().map(({item, ...p}) => p), ...remove(data).proposals ?? []]}), send: send('reopen')}, reject);
      await saving.catch(failed);
      if (stale.length) problem ??= skipped('rejected');
      // An Undo pressed meanwhile already reverses what was saved. Leave its Redo in reach.
      if (problem && !said.current?.pending) show({text: problem, action: named(), alert: true, undo: decided().length ? notice.undo : undefined});
      return stale;
    }
    const saving = change(data => withItems(remove(data), new Map(decided().map(p => [recordKey(p), i => edited(i, p.changes)]))), async () => {
      let problem: string | undefined;
      for (const [scope, group] of Map.groupBy(list, p => p.scope)) {
        for (let at = 0; at < group.length; at += 25) {
          const batch = group.slice(at, at + 25);
          try {
            const answer = await post('/api/projects', {action: 'decide', team: workspace(scope)!.version, accept: batch.map(p => p.id)});
            stale.push(...batch.filter(p => answer.stale.includes(p.id)));
          } catch (error) {
            problem = (error as Error).message;
            for (const p of group.slice(at)) ids.delete(proposalKey(p));
            break;
          }
        }
      }
      if (!problem && stale.length) problem = skipped('accepted');
      return {done: decided(), problem};
    }, true);
    remember(list.length === 1 ? 'Accepted · ' + list[0].item.title : list.length + ' changes accepted', list, saving);
    await saving;
    return stale;
  }

  /** Puts back what an agent changed itself. Answers those the task has moved on from. */
  async function putBack(p: Pending) {
    const back = {item: p.item, changes: p.before, before: p.changes};
    let stale = false;
    const saving = change(data => withItems({...data, settled: data.settled?.filter(s => proposalKey(s) !== proposalKey(p))}, new Map(stale ? [] : [[recordKey(p), i => edited(i, p.before)]])), async () => {
      const answer = await post('/api/projects', {action: 'decide', team: workspace(p.scope)!.version, undo: [p.id]});
      stale = !!answer.stale.length;
      return {done: stale ? [] : [back], problem: stale ? 'Changed meanwhile, so nothing was put back.' : undefined};
    }, true).catch(error => ({done: [], problem: (error as Error).message}));
    remember('Put back · ' + p.item.title, [back], saving);
    await saving;
  }

  async function patch(list: RecordItem[], values: Values | ((i: RecordItem) => Values), text?: string, queued: RecordItem[] = []) {
    const batch = changesFor(list.filter(canEdit), values);
    if (!text) {
      const {problem} = await apply(batch);
      if (problem) show({text: problem, alert: true});
      return;
    }
    if ('groupTitle' in values || 'project' in values && list.some(paper)) return fileDocuments(batch, text);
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
    // The card shows the answer at once, and who goes on with it only once it is saved. An Oner Cloud from before `lastWork` sends none.
    const {executor, author: holder, text: question} = item.question!, left = executor && !item.working && item.lastWork !== undefined &&
      {lastWork: {executor, holder, link: null, answer: {question, text, author: writer(item.scope) ?? 'Me', at: new Date().toISOString()}, result: null, saving: true}};
    const status = choice?.status ?? (waits(item.status) ? 'To do' : item.status), id = crypto.randomUUID();
    try {
      // Own words stay in their field until they are saved, so a refusal does not lose them.
      await change(data => choice ? withItems(data, new Map([[recordKey(item), i => ({...edited(i, {status}), question: null, ...left})]])) : data, async () => {
        await save({action: 'comment', uuid: item.uuid, id, text, answerTo: item.question!.id, ...(choice && {choice: choice.label})}, item);
        if (!choice?.status && status !== item.status) await save({action: 'edit', uuid: item.uuid, changes: {status}, before: {status: item.status}}, item);
      });
      show({text: status === 'Done' ? 'Closed' : status === 'Canceled' ? 'Dropped' : status === 'Paused' ? 'Paused' :
        item.working ? item.working.executor.split(' · ')[0] + ' reads your answer when it checks in' : left ? 'Answer saved' : 'Answer saved in the task for the next agent', href: recordPath(item)});
      // The agent that asked may be a thread of this person in Amp, which goes on once it is told, unless the task ended. Without that the answer waits in the task.
      const asker = executor?.split(' · ')[0], href = recordPath(item) + '#agent';
      if (executor && isMe(holder) && ctx.amp?.[item.uuid]) void post('/api/runs', {action: 'answer', team: workspace(item.scope)!.version, record: item.uuid, answer: id})
        .then(({told}) => { if (told) show({text: asker + ' has your answer and goes on', href}); },
          (error: Refusal) => show({text: `Your answer is saved, but ${asker} did not get it. ${error.message}`, alert: true, connect: error.reason === 'not_connected', href}));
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
  async function put({uuid, title, project, kind, description = '', next, priority, parentId, parts, visibleTo}: NewRecord, draft?: Action['draft']) {
    const target = projectFor(project);
    if (!target) throw new Error('This project is no longer here.');
    const scope = target.shared ? target.scope : undefined, at = new Date().toISOString();
    const item: RecordItem = {uuid, scope, shared: target.shared, id: '', project, title, description, kind, bucket: homeBucket(kind), status: 'To do', parentId, parts, visibleTo,
      priority: priorityOf(priority ?? null), creator: writer(scope), comments: [], createdAt: at, updatedAt: at, whole: true};
    let problem: string | undefined;
    const saving = change(data => ({...data, items: data.items.some(i => i.uuid === uuid && i.scope === scope) ? data.items : [...data.items, item],
      ...(next && !problem && {next: [...data.next ?? [], {uuid, scope}]})}), async () => {
      await save({action: 'create', uuid, project, kind, title, description, parentId, parts, visibleTo}, target);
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
      const added = [{item, before: takenBack(item), changes: {status: item.status, bucket: item.bucket, ...(scope && !visibleTo && {visibleTo: null})}}];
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
  const sameNote = (a: Note, b: Note) => a.id === b.id && a.scope === b.scope;
  const noteConflict = () => Object.assign(new Error('This note changed elsewhere. The newer changes were kept.'), {status: 409});
  const deleteNote = ({id, scope, text, done}: Note) => saveMine({action: 'note', id, remove: true, before: {text, done}}, scope);
  // Keep the server's timestamps: a pasted list can span several seconds, even though it appeared at once.
  function presence(batch: Note[], add: boolean) {
    const attempted = new Set<Note>();
    return {
      apply(data: Snapshot) {
        const list = (data.notes ?? []).filter(n => !batch.some(b => sameNote(n, b)));
        if (add) for (const note of batch.toReversed()) {
          const at = list.findIndex(n => n.scope === note.scope && time(n.createdAt) <= time(note.createdAt));
          list.splice(at < 0 ? list.length : at, 0, note);
        }
        return {...data, notes: list};
      },
      async send(data: Snapshot, before?: () => Promise<void>) {
        const saved = new Set<Note>();
        let conflict = false;
        for (const note of batch) {
          const current = data.notes?.find(n => sameNote(n, note));
          if (current && (current.text !== note.text || current.done !== note.done)) conflict = true;
          else if (add === !!current) {
            if (attempted.has(note)) saved.add(note);
            else conflict = true;
          }
          if (current) note.createdAt = current.createdAt;
        }
        try {
          if (conflict) throw noteConflict();
          await before?.();
          for (const note of batch.toReversed()) {
            if (saved.has(note)) continue;
            const {id, text, done, createdAt, scope} = note;
            attempted.add(note);
            await (add ? saveMine({action: 'note', id, add, text, done, createdAt}, scope) : deleteNote(note));
            saved.add(note);
            if (add) dropped.current.delete(id);
          }
        } catch (error) {
          const {status} = error as Refusal;
          if (!saved.size || !status || status >= 500 || status === 429) throw error;
          // Keep an inverse for the part that did save, even if a later retry hit a conflict.
          batch.splice(0, batch.length, ...batch.filter(n => saved.has(n)));
          attempted.clear();
          throw Object.assign(error as Error, {partial: true});
        }
        attempted.clear();
      },
    };
  }
  async function addNotes(lines: string[]) {
    if (!lines.length) return [];
    const again = (text: string) => {
      const at = unsent.current.findIndex(n => n.text === text);
      return at < 0 ? undefined : unsent.current.splice(at, 1)[0].id;
    };
    const added = lines.map(text => ({id: again(text) ?? crypto.randomUUID(), text, done: false, createdAt: new Date().toISOString(), scope: notesScope}));
    // The newest lies on top, so several lines are saved from the last one up.
    let saved = 0;
    const saving = hold(address(newNote, 'note'), {text: lines.join('\n'), uuid: added[0].id}, () =>
      change(data => ({...data, notes: [...added, ...(data.notes ?? []).filter(n => !added.some(a => sameNote(n, a)))]}), async () => {
        for (const {id, text, scope} of added.toReversed()) {
          await saveMine({action: 'note', id, text, add: true}, scope);
          saved++;
        }
      }, true)).catch(error => {
        unsent.current.push(...added.splice(0, added.length - saved));
        if (!saved || !said.current?.pending) failed(error);
        return saved > 0;
      });
    track('Added to your notes', saving, presence(added, false), presence(added, true));
    await saving;
    return lines.slice(0, lines.length - saved);
  }
  async function editNote(note: Note, next: Partial<Pick<Note, 'text' | 'done'>>) {
    const before = {...(next.text !== undefined && {text: note.text}), ...(next.done !== undefined && {done: note.done})};
    const apply = (values: typeof next) => (data: Snapshot) => ({...data, notes: data.notes?.map(n => sameNote(n, note) ? {...n, ...values} : n)});
    const write = (values: typeof next, before: typeof next) => saveMine({action: 'note', id: note.id, before, ...values}, note.scope);
    const replay = (from: typeof next, to: typeof next): Replay => {
      let attempted = false;
      return {apply: apply(to), send: async data => {
        const current = data.notes?.find(n => sameNote(n, note));
        const matches = (v: typeof next) => current && (v.text === undefined || current.text === v.text) && (v.done === undefined || current.done === v.done);
        if (!attempted || !matches(to)) {
          if (!matches(from)) throw noteConflict();
          attempted = true;
          await write(to, from);
        }
        attempted = false;
      }};
    };
    const saving = change(apply(next), async data => {
      // An earlier edit may have been refused while the person typed the next one.
      const current = data.notes?.find(n => sameNote(n, note));
      if (!current) throw noteConflict();
      if (next.text !== undefined) before.text = current.text;
      if (next.done !== undefined) before.done = current.done;
      if (next.text === before.text && next.done === before.done) return false;
      await write(next, before);
    }, next.text !== undefined);
    track(next.done === undefined ? 'Note edited' : next.done ? 'Note completed' : 'Note reopened', saving, replay(next, before), replay(before, next));
    try { await saving; return 1; } catch (error) { failed(error); return 0; }
  }
  async function removeNote(note: Note) {
    const {id, text} = note, batch = [{...note}], back = presence(batch, true), drop = presence(batch, false);
    dropped.current.add(id);
    const saving = change(drop.apply, () => deleteNote(note));
    track('Note deleted', saving, {...back, async send(data) {
      try { await back.send(data); }
      catch (error) {
        // If the server refuses to restore the note, give its words back to the field instead.
        if ((error as Refusal).status === 409) throw error;
        unsent.current.push({id, text});
        offer([text]);
        throw Object.assign(error as Error, {recovered: true});
      }
    }}, drop);
    try { await saving; return 1; } catch (error) { dropped.current.delete(id); failed(error); return 0; }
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
    const [first, ...lines] = unprefixed(note.text).split('\n'), title = first.trim();
    // A new conversion after Undo must not reuse the archived record. Redo always reopens it.
    const uuid = items.some(i => i.uuid === note.id && archived(i)) ? crypto.randomUUID() : note.id;
    const ref = {uuid, scope: project.scope}, key = recordKey(ref);
    const saving = put({uuid, title, project: project.id, kind: 'task', description: lines.join('\n')});
    const drop = presence([note], false), back = presence([note], true);
    let removed = true, uncertain = false;
    dropped.current.add(note.id);
    // Reserve both writes before a shortcut can queue a third one.
    const gone = change(data => removed ? drop.apply(data) : data, async () => {
      await saving;
      try { await deleteNote(note); }
      catch (error) {
        removed = false;
        uncertain = true;
        dropped.current.delete(note.id);
        // A queued Undo checks whether the deletion reached the server and reports its own result.
        if (!said.current?.pending) failed(error);
      }
    }, true);
    const active = {status: 'To do', bucket: 'work', ...(ref.scope && {visibleTo: null})}, hidden = takenBack(ref);
    const convert = (undo: boolean): Replay => {
      const changes = undo ? hidden : active, before = undo ? active : hidden, notes = undo ? back : drop;
      let started = false;
      return {
        apply: data => withItems(removed ? notes.apply(data) : data, new Map([[key, i => edited(i, changes)]])),
        async send(data) {
          const task = data.items.find(i => recordKey(i) === key);
          if (!task || task.project !== project.id || task.title !== title) throw Object.assign(new Error('This task changed elsewhere.'), {status: 409});
          if (uncertain) {
            removed = !data.notes?.some(n => sameNote(n, note));
            uncertain = false;
          }
          let moved = started && Object.entries(changes).every(([key, value]) => stored(task, key) === value);
          const move = async () => {
            if (moved) return;
            started = true;
            await save({action: 'edit', uuid, changes, before}, project);
            moved = true;
          };
          // Check both halves before reopening a task. A note edited since Undo must stay a note.
          try {
            if (removed) await notes.send(data, move);
            else await move();
          } catch (error) {
            const {status} = error as Refusal;
            if (moved && status && status < 500 && status !== 429) {
              try { await save({action: 'edit', uuid, changes: before, before: changes}, project); }
              catch (failure) { if (undo) offer([note.text]); throw failure; }
            }
            throw error;
          }
          started = false;
        },
      };
    };
    track('Added to the backlog' + (place.project === project.id ? '' : ' in ' + project.name) + ' · ' + title, gone, convert(true), convert(false), {href: recordPath(ref)});
    try { await gone; return Number(removed); } catch (error) { dropped.current.delete(note.id); failed(error); return 0; }
  }

  const writer = (scope?: string) => scope ? workspace(scope)?.writer : me;
  const isMe = (name: string) => name === me || Object.values(workspaces).some(w => w.writer === name);

  return {writer, isMe, toast, show, pause, resume, commands, failed, track, outdate, copy, manual, setManual, sorting, sort, naming, setNaming, chosen, clear: () => setChosen(new Set()),
    choose: (ids: string[], on: boolean) => setChosen(set => { const next = new Set(set); for (const id of ids) on ? next.add(id) : next.delete(id); return next; }),
    next, isNext, canQueue, backlog, unsorted, here, theirs, matching, pile, writable, home, canEdit, canHide, family, patch, set, restore, arrange, landed, writes, toNext, fromNext, reorder, answer, create, put, say, hold, write, file, addTo,
    lit, light, pickedTask, decide, decides, putBack, notes, noteField, offer, addNotes, editNote, removeNote, noteProject, noteToTask, named, unprefixed};
}

export function DeskProvider({children}: {children: ReactNode}) {
  const desk = useDeskState(), close = () => desk.setManual('');
  useLayoutEffect(() => lend(desk));
  return <DeskContext.Provider value={desk}>{children}
    <Modal title="Copy manually" open={!!desk.manual} onClose={close}>
      <div className="add-file"><label>Select and copy the text<textarea aria-label="Copy manually" data-first="" readOnly value={desk.manual}
        onFocus={event => event.currentTarget.select()}/></label>
        <div className="actions"><button type="button" onClick={close}>Close</button></div></div>
    </Modal>
  </DeskContext.Provider>;
}
