// What the lists show and what a person does to records from them: answer, order, tick, sort, undo.
import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { closed, homeBucket, isDocument, priorityLevel, priorityOf, priorityRank } from '../project-model.mjs';
import type { Plan, Ref } from './agent';
import { Modal } from './controls';
import { archived, cap, kept, place, recordKey, recordPath, useProjects, type Choice, type Note, type Project, type RecordItem, type Snapshot, type Values } from './model';
import { change, post, saveMine, usePanel, type Mine } from './store';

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

export type Naming = {from?: string; papers?: RecordItem[]};
/** `about` names the projects and groups an Undo needs, or the link it takes back, `unsaved` the form whose words it says are not saved. */
type Toast = {text: string; undo?: () => void; href?: string; alert?: boolean; about?: (string | null | undefined)[]; unsaved?: Element} | null;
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
  function show(next: Toast) {
    clearTimeout(timer.current);
    setToast(said.current = next);
    if (next) timer.current = window.setTimeout(() => show(null), next.alert ? 12000 : 6000);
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

  // Saves the same fields on several records and says what did not save. Returns those that did.
  async function edit(list: RecordItem[], values: Values | ((i: RecordItem) => Values)) {
    const edits = list.flatMap(item => {
      const wanted = Object.entries(typeof values === 'function' ? values(item) : values).filter(([key, value]) => stored(item, key) !== value);
      return wanted.length ? [{item, changes: Object.fromEntries(wanted), before: Object.fromEntries(wanted.map(([key]) => [key, stored(item, key)]))}] : [];
    });
    const done: typeof edits = [], errors: Error[] = [], refused = new Set<object>();
    if (edits.length) await change(data => withItems(data, new Map(edits.filter(e => !refused.has(e)).map(e => [recordKey(e.item), i => edited(i, e.changes)]))), async () => {
      for (let at = 0; at < edits.length; at += 6) await Promise.all(edits.slice(at, at + 6).map(e =>
        save({action: 'edit', uuid: e.item.uuid, changes: e.changes, before: e.before}, e.item).then(() => { done.push(e); }, error => { refused.add(e); errors.push(error); })));
    }, edits.length > 6);
    if (errors.length) failed(errors.length === 1 && edits.length === 1 ? errors[0] : new Error(errors.length + ' of ' + edits.length + ' did not save. ' + errors[0].message));
    return {done, ok: !errors.length};
  }
  async function restore(done: Awaited<ReturnType<typeof edit>>['done']) {
    const back = edit(done.map(e => edited(e.item, e.changes)), i => done.find(e => recordKey(e.item) === recordKey(i))!.before);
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
  async function patch(list: RecordItem[], values: Values, text?: string, queued: RecordItem[] = []) {
    const files = 'groupTitle' in values, mine = files ? ++writes.current : 0;
    if (files) show(null);
    const {done, ok} = await edit(list.filter(canEdit), values);
    const left = ok ? queued : queued.filter(i => done.some(e => e.item === i));
    const back = left.length ? await unqueue(left) : undefined;
    if (ok && text && (done.length || back) && (!files || mine === writes.current)) show({text, undo: () => { show(null); void restore(done); void back?.().catch(failed); }});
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

  const moveNext = (list: {uuid: string; scope?: string}[], body: Pick<Mine & {action: 'next'}, 'after' | 'remove'>) => change(data => {
    const ids = new Set(list.map(recordKey));
    const rest = (data.next ?? []).filter(n => !ids.has(recordKey(n)));
    if (body.remove) return {...data, next: rest};
    const at = body.after === null ? rest.findIndex(n => n.scope === list[0].scope) : body.after ? rest.findIndex(n => n.uuid === body.after && n.scope === list[0].scope) + 1 : rest.length;
    return {...data, next: rest.toSpliced(at < 0 ? rest.length : at, 0, ...list.map(({uuid, scope}) => ({uuid, scope})))};
  }, async () => { for (const {uuid, scope} of list) await saveMine({action: 'next', uuid, ...body}, scope); }, list.length > 1);
  async function toNext(list: RecordItem[]) {
    try {
      await moveNext(list, {});
      const {done, ok} = await edit(list.filter(canEdit), i => ({...(['Backlog', 'Paused'].includes(i.status) && {status: 'To do'}), ...(i.bucket === 'review' && {bucket: 'work'})}));
      if (ok) show({text: list.length > 1 ? list.length + ' added to Next' : 'Added to Next', undo: () => { show(null); void restore(done); void moveNext(list, {remove: true}).catch(failed); }});
    } catch (error) { failed(error); }
  }
  // Takes records out of Next and returns what puts each back behind the one it followed, also one the page hides while it waits or runs.
  async function unqueue(list: RecordItem[]) {
    const spots = list.toSorted((a, b) => order.get(recordKey(a))! - order.get(recordKey(b))!).map(item => {
      const mine = (ctx.next ?? []).filter(n => n.scope === item.scope);
      return {item, after: mine[mine.findIndex(n => n.uuid === item.uuid) - 1]?.uuid ?? null};
    });
    await moveNext(list, {remove: true});
    return async () => { for (const {item, after} of spots) await moveNext([item], {after}); };
  }
  async function fromNext(item: RecordItem) {
    try {
      const back = await unqueue([item]);
      show({text: 'Moved to the backlog', undo: () => { show(null); void back().catch(failed); }});
    } catch (error) { failed(error); }
  }
  // Local and team records keep separate orders, so a record moves among its own.
  function reorder(from: RecordItem, to: RecordItem) {
    const list = next.filter(i => i.scope === from.scope), a = list.indexOf(from), b = list.indexOf(to);
    if (a < 0 || b < 0 || a === b) return;
    list.splice(b, 0, ...list.splice(a, 1));
    moveNext([from], {after: list[b - 1]?.uuid ?? null}).catch(failed);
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
  async function put({uuid, title, project, kind, description = '', next, priority, parentId}: NewRecord) {
    const target = projectFor(project);
    if (!target) throw new Error('This project is no longer here.');
    const scope = target.shared ? target.scope : undefined, at = new Date().toISOString();
    const item: RecordItem = {uuid, scope, shared: target.shared, id: '', project, title, description, kind, bucket: homeBucket(kind), status: 'To do', parentId,
      priority: priorityOf(priority ?? null), creator: writer(scope), comments: [], createdAt: at, updatedAt: at, whole: true};
    await change(data => ({...data, items: data.items.some(i => i.uuid === uuid && i.scope === scope) ? data.items : [...data.items, item],
      ...(next && {next: [...data.next ?? [], {uuid, scope}]})}), async () => {
      await save({action: 'create', uuid, project, kind, title, description, parentId}, target);
      if (priority) await save({action: 'edit', uuid, changes: {priority}, before: {priority: null}}, target);
      if (next) await saveMine({action: 'next', uuid}, scope);
    }, true);
    return {uuid, scope};
  }
  const say = (item: RecordItem, id: string, text: string) => {
    const said = {id, author: writer(item.scope) ?? 'Me', body: text, createdAt: new Date().toISOString()};
    return change(data => withItems(data, new Map([[recordKey(item), i => i.comments.some(c => c.id === id) ? i : {...i, comments: [...i.comments, said]}]])),
      () => save({action: 'comment', uuid: item.uuid, id, text}, item), true);
  };
  // The title and text of a record, saved from its card.
  const write = (item: RecordItem, changes: Values, before: Values) =>
    change(data => withItems(data, new Map([[recordKey(item), i => edited(i, changes)]])), () => save({action: 'edit', uuid: item.uuid, changes, before}, item));
  // `undone` gets the words back once the record is taken away again.
  async function create(record: NewRecord, undone?: () => void) {
    const {uuid, next, kind, project} = record;
    try {
      const saved = put(record);
      const target = projectFor(project)!, ref = {uuid, scope: target?.shared ? target.scope : undefined}, gone = {status: 'Canceled', bucket: 'archive'};
      if (target) show({text: (next ? 'Added to Next' : isDocument(kind) ? 'Added to documents' : 'Added to the backlog') + (place.project ? '' : ' in ' + target.name), href: recordPath(ref), undo: async () => {
        show(null);
        try {
          // The list may not have the record yet, so what it was created with stands for what it holds.
          await change(data => withItems(data, new Map([[recordKey(ref), i => edited(i, gone)]])),
            () => save({action: 'edit', uuid, changes: gone, before: {status: 'To do', bucket: homeBucket(kind)}}, target));
          undone?.();
        } catch (error) { failed(error); }
      }});
      return await saved;
    } catch (error) { failed(error); }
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
    let gone: Promise<number> | undefined;
    // A note that could not be deleted is still there, so Undo adds it only after a deletion.
    if (!await create({uuid: note.id, title, project: project.id, kind: 'task', description: lines.join('\n')}, async () => { if (await gone) void addNotes([note.text]); })) return 0;
    return gone = dropNote(note);
  }

  const writer = (scope?: string) => scope ? workspace(scope)?.writer : me;
  const isMe = (name: string) => name === me || Object.values(workspaces).some(w => w.writer === name);

  return {writer, isMe, toast, show, failed, undoable, outdate, copy, manual, setManual, sorting, sort, naming, setNaming, chosen, clear: () => setChosen(new Set()),
    choose: (ids: string[], on: boolean) => setChosen(set => { const next = new Set(set); for (const id of ids) on ? next.add(id) : next.delete(id); return next; }),
    next, isNext, backlog, unsorted, here, theirs, pile, writable, home, canEdit, canHide, family, patch, set, restore, arrange, landed, writes, toNext, fromNext, reorder, answer, create, put, say, hold, write, file, addTo,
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
