import { useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react';
import { ArrowDown, MessagesSquare } from 'lucide-react';
import { chatPath, draftKey, foreseen, readDraft, recall, recallMessage, remember, replyCount, useChat, writeDraft, type ChatDraft, type History, type Message, type Room } from './chat-data';
import { ChatComposer, ChatFeed, type Actions } from './chat-feed';
import { CreateFromMessage } from './chat-task';
import { Modal, sending, useHeight } from './controls';
import { useDesk } from './desk';
import { useProjects } from './model';
import { desktop } from './settings-desktop';
import { useHeld } from './sheet';
import { navigate, type Refusal } from './store';

type Cursor = {before?: number; after?: number; around?: number};
const bottom = (el: HTMLElement) => el.scrollHeight - el.scrollTop - el.clientHeight < 24;
type Mark = {message: number; emoji?: string; on: boolean};
const noted = (page: History, mark: Mark, member: string): History => ({...page, root: page.root && marked(page.root, mark, member), messages: page.messages.map(m => marked(m, mark, member))});
function marked(item: Message, {message, emoji, on}: Mark, member: string): Message {
  if (item.id !== message) return item;
  if (!emoji) return {...item, saved: on};
  const others = (item.reactions[emoji] ?? []).filter(p => p !== member);
  return {...item, reactions: {...item.reactions, [emoji]: on ? [...others, member] : others}};
}

export function Conversation({room, target, thread, beside, active}: {room: Room; target?: number; thread?: number; beside?: number; active: boolean}) {
  const {call, member, refresh, scope, version, outgoing, box} = useChat(), {copy, show} = useDesk(), {cloudUrl} = useProjects();
  const key = draftKey(version, room.id, thread);
  const [draft, edit] = useState(() => readDraft(key));
  const [create, open] = useState<Message>(), asked = useHeld(!!create, create), unread = useRef(thread ? undefined : room.firstUnread);
  const [page, set] = useState<History>(), [loading, wait] = useState(false);
  // What was seen here before, or the message a thread starts with, stands until the page has come.
  const [early] = useState((): History | undefined => {
    const known = target ? undefined : recall(key), root = thread && !known && recallMessage(draftKey(version, room.id), thread);
    return known ?? (root ? {root, messages: [], older: false, newer: false} : undefined);
  });
  const [failure, fail] = useState<{message: string; cursor: Cursor; updating: boolean; lost: boolean}>();
  const [away, stay] = useState(false), feed = useRef<HTMLDivElement>(null), end = useRef(true), write = useRef<HTMLDivElement>(null);
  const parked = useRef<{page?: History; top: number; revision: number} | null>(null);
  const previousRoot = useRef(beside);
  // Send goes to the end as well, past messages that stay unread. `reached` is what counts as read, `passed` what not to go back to.
  const jump = useRef<'read' | 'sent'>(undefined), reached = useRef(0), passed = useRef(0);
  const request = useRef<AbortController | null>(null), revision = useRef(-1), read = useRef(0);
  // Commit the position with the page. The previous page's resize observer may still run until then.
  const [position, moveTo] = useState<{target: number | 'end'} | {top: number; height?: number} | undefined>(() => early?.messages.some(m => m.id === unread.current) ? {target: unread.current!} : undefined);
  const placed = useRef<typeof position>(undefined);
  // The row being read and where it stands, so that nothing above it moves it.
  const anchor = useRef<{row: Element; top: number}>(undefined);
  // Reactions and saves shown before the server has them, and how many it has taken: a page asked for before that is out of date.
  const marks = useRef(new Map<string, Mark>()), taken = useRef(0), [marking, redraw] = useReducer((n: number) => n + 1, 0);
  const settled = useRef<string[]>([]);
  const last = page?.messages.at(-1)?.id ?? 0;
  const info = page?.root?.threadInfo, stream = thread ? info : room;
  const newer = last < (stream?.latest ?? 0);
  useHeight(thread ? '--write-thread' : '--write', write);
  const view = page ?? early, going = !view?.newer || loading && !!jump.current;
  // What waits is drawn after the page and never becomes part of it: a teammate may have written in between, which must not pass for read.
  const {root, messages, waiting} = useMemo(() => {
    const held = new Set(view?.messages.map(m => m.operation));
    // A refused one goes under those that are still to arrive, so it does not change places with them once they have.
    const waiting = going ? outgoing.filter(m => m.room === room.id && m.thread === thread && !held.has(m.operation)).toSorted((a, b) => +!!a.failed - +!!b.failed) : [];
    // The clock of the server may be ahead of this one. Time that goes backwards would break a burst apart.
    let latest = view?.messages.at(-1)?.createdAt ?? '';
    // After a reload only the history knows which of them did arrive.
    const timed = waiting.map(m => ({...m, failed: view || !loading ? m.failed : undefined, createdAt: latest = m.createdAt > latest ? m.createdAt : latest}));
    const show = (item: Message) => [...marks.current.values()].reduce((m, mark) => marked(m, mark, member), item);
    return {root: view?.root && show(view.root), messages: [...view?.messages ?? [], ...timed].map(show), waiting};
  }, [view, !view && loading, going, outgoing, marking, room.id, thread, member]);
  const arrived = waiting.some(m => m.id), known = root?.threadInfo;
  // Where the reader has asked to go is not on this page.
  const seeking = loading && !!page && (target ? !page.messages.some(m => m.id === target) : jump.current === 'read' && page.newer);

  async function load(cursor: Cursor = {}, updating = false) {
    request.current?.abort();
    const controller = request.current = new AbortController();
    const sent = box.list.filter(m => m.id && m.room === room.id && m.thread === thread).map(m => m.operation), before = taken.current;
    wait(true);
    try {
      const ready = foreseen(key, cursor);
      const result: History = await (ready?.page ?? call({action: 'history', room: room.id, thread, ...cursor}, controller.signal));
      if (controller.signal.aborted) return;
      if (before !== taken.current) return void load(cursor, updating);
      fail(undefined);
      const firstUnread = thread ? result.root?.threadInfo?.firstUnread : room.firstUnread;
      if (thread && !page) unread.current = firstUnread;
      if (!cursor.around && !cursor.before && !cursor.after) {
        if (jump.current) {
          passed.current = result.messages.at(-1)?.id ?? 0;
          if (jump.current === 'read') reached.current = Math.max(reached.current, passed.current);
          jump.current = undefined;
        } else if (firstUnread && firstUnread > Math.max(reached.current, passed.current) && result.messages[0]?.id > firstUnread) {
          unread.current = firstUnread;
          return void load({around: firstUnread});
        } else if (last && result.older && result.messages[0]?.id > last) {
          // The directory may still be waiting for a read receipt or an intervening send.
          // Fill the gap from the last rendered row even if the unread count is stale.
          return void load({after: last});
        } else if (thread && !page && firstUnread) cursor = {around: firstUnread};
      }
      const el = feed.current!;
      if (cursor.before) moveTo({top: el.scrollTop, height: el.scrollHeight});
      else if (cursor.after) moveTo({top: el.scrollTop});
      else if (!updating) moveTo(!page && early && !cursor.around && !end.current ? {top: el.scrollTop} : {target: cursor.around ?? 'end'});
      else if (end.current && !page?.newer) moveTo({target: 'end'});
      if (!cursor.before && !cursor.after) revision.current = ready?.revision ?? room.revision;
      // This page reaches the end, so a message sent before it was asked for is in it, or gone.
      if (!ready && !result.newer && !cursor.before && !(updating && cursor.around)) settled.current = sent;
      set(previous => {
        if (!previous) return result;
        if (cursor.before) return {...previous, root: result.root, messages: [...result.messages, ...previous.messages], older: result.older};
        if (cursor.after) return {...previous, root: result.root, messages: [...previous.messages, ...result.messages], newer: result.newer};
        if (!updating) return result;
        if (cursor.around) {
          const visible = new Map(result.messages.map(m => [m.id, m]));
          return {...previous, root: result.root, messages: previous.messages.map(m => visible.get(m.id) ?? m)};
        }
        // Replace the overlap, keeping earlier pages. Never splice a disjoint tail onto old history.
        const first = result.messages[0]?.id;
        const cut = previous.messages.findIndex(m => m.id === first);
        if (cut < 0) return result;
        return {...result, older: previous.older, messages: [...previous.messages.slice(0, cut), ...result.messages]};
      });
    } catch (error) {
      if (!controller.signal.aborted) fail({message: (error as Error).message, cursor, updating, lost: !(error as Refusal).status});
    } finally {
      if (request.current === controller) { request.current = null; wait(false); }
    }
  }

  // Going back past a thread can also uncover the room. Only report reads from the restored render.
  let restoring = false;
  useLayoutEffect(() => {
    const closing = previousRoot.current && !beside;
    previousRoot.current = beside;
    if (target || beside) jump.current = undefined;
    if (beside) {
      // While the first page is on its way, the one seen before stands for it.
      if ((request.current ? view : page)?.messages.some(m => m.id === beside)) return;
      parked.current ??= {page, top: feed.current!.scrollTop, revision: revision.current};
    } else if (closing) {
      const saved = parked.current;
      parked.current = null;
      if (!target && page) {
        if (!saved) return;
        // A direct thread link had no room view to restore.
        if (!saved.page) return void load({around: room.firstUnread ?? (room.latest || undefined)});
        request.current?.abort();
        fail(undefined);
        revision.current = saved.revision;
        restoring = true;
        moveTo({top: saved.top});
        set(saved.page);
        return;
      }
    }
    if (target && page?.messages.some(m => m.id === target)) {
      request.current?.abort();
      return moveTo({target});
    }
    void load({around: target ?? beside ?? (!page ? unread.current : undefined)});
  }, [target, beside]);
  useEffect(() => {
    if (!page) return;
    remember(key, page);
    box.drop([...settled.current, ...page.messages.map(m => m.operation)]);
    settled.current = [];
  }, [page]);
  useLayoutEffect(() => {
    if (thread && matchMedia('(hover: hover)').matches) feed.current?.parentElement?.querySelector('textarea')?.focus({preventScroll: true});
    return () => { request.current?.abort(); request.current = null; };
  }, []);
  useEffect(() => {
    if (restoring || !active || !page || loading || failure) return;
    if (revision.current === room.revision && !arrived && !(newer && end.current && !page.newer)) return;
    if (page.newer || !end.current) {
      if (arrived && last && !page.newer) void load({after: last});
      else if (beside || thread && last) void load({around: beside ?? last}, true);
      return;
    }
    void load({}, true);
  }, [room, active, loading, page, away, beside, arrived]);
  // The connection is back once the directory comes again.
  useEffect(() => { if (failure?.lost && !loading) void load(failure.cursor, failure.updating); }, [room]);

  function acknowledge() {
    const through = reached.current;
    if (through <= read.current) return;
    read.current = through;
    void call({action: 'read', room: room.id, thread, through}).then(() => {
      desktop?.refreshChats();
      void refresh();
    }).catch(() => {
      if (read.current === through) read.current = 0;
    });
  }
  const standing = (row: Element) => row.getBoundingClientRect().top - feed.current!.getBoundingClientRect().top;
  /** The row that was pressed, or whose thread is open, and otherwise the first one in sight. */
  function hold(row?: Element | null) {
    const el = feed.current!, rows = el.querySelectorAll('[data-message]'), branched = beside && el.querySelector(`[data-message="${beside}"]`);
    if (!row && branched && standing(branched) >= 0 && standing(branched) < el.clientHeight) row = branched;
    let from = 0, to = rows.length - 1;
    while (!row && from < to) {
      const at = (from + to) >> 1;
      if (standing(rows[at]) + rows[at].clientHeight > 0) to = at;
      else from = at + 1;
    }
    row ??= rows[from];
    anchor.current = row && {row, top: standing(row)};
  }
  function scroll() {
    const el = feed.current;
    if (!active || !el?.clientHeight || document.hidden) return false;
    end.current = bottom(el);
    stay(!end.current);
    if (desktop && !document.hasFocus()) return false;
    const first = stream?.firstUnread;
    // Send went past what is on this page, which does not make it read.
    if (end.current && jump.current !== 'sent' && first && stream.unread && last >= first && page && page.messages[0].id <= Math.max(first, reached.current)) {
      reached.current = Math.max(reached.current, last);
      acknowledge();
    }
    return end.current;
  }
  // A successful directory poll also retries an acknowledgement lost while offline.
  useEffect(() => { acknowledge(); }, [room]);
  useLayoutEffect(() => {
    if (restoring || !active || !view && !waiting.length) return;
    const el = feed.current!;
    const report = () => {
      const visible = scroll();
      desktop?.readingChat(version, room.id, thread, visible && !failure && !!page && !page.newer);
    };
    const place = () => {
      if (!el.clientHeight) return report();
      const p = placed.current !== position ? position : undefined;
      placed.current = position;
      if (p && 'top' in p) el.scrollTop = p.top + (p.height ? el.scrollHeight - p.height : 0);
      else if (p && p.target !== 'end') {
        const row = el.querySelector<HTMLElement>(`[data-message="${p.target}"]`);
        row?.scrollIntoView({block: 'center'});
        if (row && p.target === target) row.animate({backgroundColor: ['#ece7fc', 'transparent']}, 1800);
      } else if (p || end.current && going) el.scrollTop = el.scrollHeight;
      else if (anchor.current?.row.isConnected) el.scrollTop += standing(anchor.current.row) - anchor.current.top;
      if (p) hold();
      report();
    };
    place();
    const observer = new ResizeObserver(place);
    observer.observe(el);
    document.addEventListener('visibilitychange', report);
    addEventListener('focus', report);
    addEventListener('blur', report);
    return () => {
      observer.disconnect();
      document.removeEventListener('visibilitychange', report);
      removeEventListener('focus', report);
      removeEventListener('blur', report);
      desktop?.readingChat(version, room.id, thread, false);
    };
  }, [view, position, active, stream?.unread, away, failure, version, waiting, marking]);

  function change(next: ChatDraft) {
    const value = {...next, operation: crypto.randomUUID()};
    edit(value);
    try { writeDraft(key, value); }
    catch { show({text: 'This browser could not keep the draft.', alert: true}); }
  }
  useEffect(() => {
    // What was opened here does not come back, without its words, when the person does.
    if (!active) open(undefined);
    else if (!draft.text && !draft.task && !draft.reply) edit(readDraft(key));
  }, [active]);
  function submit(mentions: string[]) {
    const {text, task, reply, operation} = draft;
    box.send({id: 0, room: room.id, thread, operation, author: member, text: text.trim(), task, mentions, reactions: {}, saved: false,
      createdAt: new Date().toISOString(), ...(reply && {replyTo: reply.id, quote: {author: reply.author, text: reply.text}})});
    change({text: '', operation: ''});
    if (target || (page ? page.newer : unread.current)) latest('sent');
    parked.current = null;
    moveTo({target: 'end'});
  }

  async function toggle(m: Message, emoji?: string) {
    const id = m.id + ':' + (emoji ?? ''), running = marks.current.has(id);
    const pressed = {message: m.id, emoji, on: emoji ? !m.reactions[emoji]?.includes(member) : !m.saved};
    marks.current.set(id, pressed);
    // The person may leave and be back before the answer.
    if (page) remember(key, noted(page, pressed, member));
    redraw();
    // The one on its way sends the last choice after its own.
    if (running) return;
    for (let sent: Mark | undefined; sent !== marks.current.get(id);) {
      const mark = sent = marks.current.get(id)!;
      try {
        await call({action: emoji ? 'react' : 'save', room: room.id, message: m.id, emoji, on: mark.on});
        taken.current++;
        set(old => old && noted(old, mark, member));
      } catch (error) { if (mark === marks.current.get(id)) show({text: (error as Error).message, alert: true}); }
    }
    void refresh();
    marks.current.delete(id);
    redraw();
  }
  function latest(why: 'read' | 'sent') {
    parked.current = null;
    jump.current = why;
    const tail = page?.newer ? recall(key) : page;
    if (tail) { set(tail); moveTo({target: 'end'}); }
    if (target) navigate(chatPath(room.id, undefined, thread));
    else void load();
  }
  // The feed is drawn only when its messages change, not with every letter typed under it.
  const actions = useRef<Actions>(null!);
  actions.current = {
    create: open, react: toggle, save: m => void toggle(m), retry: m => box.send({...m, createdAt: new Date().toISOString()}), drop: m => box.drop([m.operation]),
    copy: m => void copy(m.text, 'Text copied'),
    link: m => void copy((cloudUrl || location.origin) + chatPath(room.id, m.id, m.thread), 'Message link copied'),
    reply: m => { change({...draft, reply: m}); feed.current?.parentElement?.querySelector('textarea')?.focus(); },
    // The message a thread starts with quotes one of the room.
    jump: ({replyTo: id, thread: feed}) => feed !== thread || id !== target ? navigate(chatPath(room.id, id, feed)) : messages.some(m => m.id === id) ? moveTo({target: id!}) : void load({around: id}),
  };
  return <>
    <div className="o-chat-scroll" ref={feed} onPointerDownCapture={({target}) => hold((target as Element).closest('[data-message]'))} onScroll={() => {
      const wasAway = !end.current;
      hold();
      scroll();
      if (loading || failure || !page) return;
      if (wasAway && end.current && page.newer && last) void load({after: last});
      else if (page.older && feed.current!.scrollTop < 400 && !end.current) void load({before: page.messages[0].id});
    }}>
      <div className="o-chat-history" data-seeking={seeking || undefined}>
        {root && <><ChatFeed scope={scope} actions={actions} messages={[root]} root/>
          <div className="o-chat-date o-chat-count">{known || messages.length ? replyCount((known?.count ?? 0) + waiting.filter(m => !m.failed).length) : 'No replies yet'}</div></>}
        {view?.older && <button className="o-chip" onClick={() => { if (page) void load({before: page.messages[0].id}); }}>Earlier messages</button>}
        {!!messages.length && <ChatFeed scope={scope} actions={actions} messages={messages} firstUnread={unread.current} beside={beside}/>}
        {!messages.length && !root && (page ? <div className="o-chat-empty"><MessagesSquare size={28}/><p>{room.peer ? `Start a conversation with ${room.name}` : 'No messages yet'}</p></div>
          : !failure && <div className="o-chat-empty" role="status">Loading messages…</div>)}
        {view?.newer && !going && <button className="o-chip" onClick={() => { if (page) void load({after: last}); }}>Later messages</button>}
      </div>
    </div>
    <div className="o-chat-write" ref={write}>
      {(away || page?.newer) && <button type="button" className="o-chip o-chat-latest" onClick={() => latest('read')}><ArrowDown size={15}/>{newer && stream?.unread ? 'New messages' : 'Jump to latest'}</button>}
      {failure && <div role="alert">{failure.message}<button disabled={loading} onClick={() => void load(failure.cursor, failure.updating)}>Retry</button>{target && <button onClick={() => latest('read')}>Latest messages</button>}</div>}
      <ChatComposer room={room} thread={thread} scope={scope} draft={draft} change={change} submit={submit}/>
    </div>
    <Modal title="Create task" open={active && !!create} onClose={() => { if (!sending()) open(undefined); }}
      finalFocus={() => { const row = feed.current?.querySelector<HTMLElement>(`[data-message="${asked?.id}"]`); return row?.querySelector<HTMLElement>('button[aria-label="Message actions"]') ?? row; }}>{create && <CreateFromMessage message={create} thread={thread} room={room} close={() => open(undefined)}/>}</Modal>
  </>;
}
