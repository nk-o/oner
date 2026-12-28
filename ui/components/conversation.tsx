import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowDown, MessagesSquare } from 'lucide-react';
import { chatPath, draftKey, readDraft, replyCount, useChat, writeDraft, type ChatDraft, type History, type Message, type Room } from './chat-data';
import { ChatComposer, ChatFeed } from './chat-feed';
import { CreateFromMessage } from './chat-task';
import { Modal, Refused, sending, useHeight, useSend } from './controls';
import { useDesk } from './desk';
import { useProjects } from './model';
import { desktop } from './settings-desktop';
import { useHeld } from './sheet';
import { navigate } from './store';

type Cursor = {before?: number; after?: number; around?: number};
const bottom = (el: HTMLElement) => el.scrollHeight - el.scrollTop - el.clientHeight < 24;

export function Conversation({room, target, thread, beside, active}: {room: Room; target?: number; thread?: number; beside?: number; active: boolean}) {
  const {call, member, refresh, scope, version} = useChat(), {copy, show} = useDesk(), {cloudUrl} = useProjects();
  const key = draftKey(version, room.id, thread);
  const [draft, edit] = useState(() => readDraft(key)), {busy, error, send} = useSend({aside: true});
  const [create, open] = useState<Message>(), asked = useHeld(!!create, create), unread = useRef(thread ? undefined : room.firstUnread);
  const [page, set] = useState<History>(), [loading, wait] = useState(false);
  const [failure, fail] = useState<{message: string; cursor: Cursor; updating: boolean}>();
  const [away, stay] = useState(false), feed = useRef<HTMLDivElement>(null), end = useRef(true), write = useRef<HTMLDivElement>(null);
  const parked = useRef<{page?: History; top: number; revision: number} | null>(null);
  const previousRoot = useRef(beside);
  const jump = useRef(false), reached = useRef(0);
  const request = useRef<AbortController | null>(null), revision = useRef(-1), read = useRef(0);
  // Commit the position with the page. The previous page's resize observer may still run until then.
  const [position, moveTo] = useState<{target: number | 'end'} | {top: number; height?: number}>();
  const placed = useRef<typeof position>(undefined);
  const pending = useRef(new Set<string>());
  const last = page?.messages.at(-1)?.id ?? 0;
  const info = page?.root?.threadInfo, stream = thread ? info : room;
  const newer = last < (stream?.latest ?? 0);
  useHeight(thread ? '--write-thread' : '--write', write);

  async function load(cursor: Cursor = {}, updating = false) {
    request.current?.abort();
    const controller = request.current = new AbortController();
    fail(undefined); wait(true);
    try {
      const result: History = await call({action: 'history', room: room.id, thread, ...cursor}, controller.signal);
      if (controller.signal.aborted) return;
      const firstUnread = thread ? result.root?.threadInfo?.firstUnread : room.firstUnread;
      if (thread && !page) unread.current = firstUnread;
      if (!cursor.around && !cursor.before && !cursor.after) {
        if (jump.current) {
          reached.current = Math.max(reached.current, result.messages.at(-1)?.id ?? 0);
          jump.current = false;
        } else if (firstUnread && firstUnread > reached.current && result.messages[0]?.id > firstUnread) {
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
      else if (!updating) moveTo({target: cursor.around ?? 'end'});
      else if (end.current && !page?.newer) moveTo({target: 'end'});
      if (!cursor.before && !cursor.after) revision.current = room.revision;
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
      if (!controller.signal.aborted) fail({message: (error as Error).message, cursor, updating});
    } finally {
      if (request.current === controller) { request.current = null; wait(false); }
    }
  }

  // Going back past a thread can also uncover the room. Only report reads from the restored render.
  let restoring = false;
  useLayoutEffect(() => {
    const closing = previousRoot.current && !beside;
    previousRoot.current = beside;
    if (target || beside) jump.current = false;
    if (beside) {
      if (page?.messages.some(m => m.id === beside)) return;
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
    void load({around: target ?? beside ?? (!page ? unread.current : undefined)});
  }, [target, beside]);
  useLayoutEffect(() => {
    if (thread && matchMedia('(hover: hover)').matches) feed.current?.parentElement?.querySelector('textarea')?.focus({preventScroll: true});
    return () => { request.current?.abort(); request.current = null; };
  }, []);
  useEffect(() => {
    if (restoring || !active || !page || loading || failure || pending.current.size) return;
    if (revision.current === room.revision && !(newer && end.current && !page.newer)) return;
    if (page.newer || !end.current) {
      if (beside || thread && last) void load({around: beside ?? last}, true);
      return;
    }
    void load({}, true);
  }, [room, active, loading, page, away, beside]);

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
  function scroll() {
    const el = feed.current;
    if (!active || !el?.clientHeight || document.hidden) return false;
    end.current = bottom(el);
    stay(!end.current);
    if (desktop && !document.hasFocus()) return false;
    const first = stream?.firstUnread;
    if (end.current && first && stream.unread && last >= first && page && page.messages[0].id <= Math.max(first, reached.current)) {
      reached.current = Math.max(reached.current, last);
      acknowledge();
    }
    return end.current;
  }
  // A successful directory poll also retries an acknowledgement lost while offline.
  useEffect(() => { acknowledge(); }, [room]);
  useLayoutEffect(() => {
    if (restoring || !active || !page) return;
    const el = feed.current!;
    const report = () => {
      const visible = scroll();
      desktop?.readingChat(version, room.id, thread, visible && !failure && !page.newer);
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
      } else if (p || end.current && !page.newer) el.scrollTop = el.scrollHeight;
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
  }, [page, position, active, stream?.unread, away, failure, version]);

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
    const sent = (event: Event) => {
      const operation = (event as CustomEvent<string>).detail;
      edit(current => current.operation === operation ? readDraft(key) : current);
    };
    addEventListener('chat-sent', sent);
    return () => removeEventListener('chat-sent', sent);
  }, [active]);
  function submit(mentions: string[]) {
    const address = location.href;
    void send(async () => {
      await call({action: 'send', room: room.id, thread, operation: draft.operation, text: draft.text.trim(), task: draft.task, replyTo: draft.reply?.id, mentions});
      // The user may already be typing a different message after coming back to this room.
      if (readDraft(key).operation === draft.operation) sessionStorage.removeItem(key);
      dispatchEvent(new CustomEvent('chat-sent', {detail: draft.operation}));
      void refresh();
      if (!feed.current || location.href !== address) return;
      parked.current = null;
      edit(readDraft(key));
      // A teammate can post between the last poll and this send. Only mark a contiguous
      // server page read, never a local append that could skip their message.
      if (target) navigate(chatPath(room.id, undefined, thread));
      else void load();
    });
  }

  async function toggle(m: Message, emoji?: string) {
    const id = m.id + ':' + (emoji ?? 'save');
    if (pending.current.has(id)) return;
    const on = emoji ? !m.reactions[emoji]?.includes(member) : !m.saved;
    function apply(value: boolean) {
      const update = (item: Message) => {
        if (item.id !== m.id) return item;
        if (!emoji) return {...item, saved: value};
        const list = (item.reactions[emoji] ?? []).filter(p => p !== member);
        if (value) list.push(member);
        return {...item, reactions: {...item.reactions, [emoji]: list}};
      };
      set(old => old && {...old, root: old.root && update(old.root), messages: old.messages.map(update)});
    }
    pending.current.add(id);
    apply(on);
    try {
      await call({action: emoji ? 'react' : 'save', room: room.id, message: m.id, emoji, on});
      void refresh();
    } catch (error) {
      apply(!on);
      show({text: (error as Error).message, alert: true});
    } finally { pending.current.delete(id); }
  }
  function latest() {
    parked.current = null;
    jump.current = true;
    if (target) navigate(chatPath(room.id, undefined, thread));
    else void load();
  }
  const actions = {
    scope, create: open, react: toggle, save: (m: Message) => void toggle(m),
    copy: (m: Message) => void copy((cloudUrl || location.origin) + chatPath(room.id, m.id, m.thread), 'Message link copied'),
    reply: (m: Message) => { if (busy) return; change({...draft, reply: m}); feed.current?.parentElement?.querySelector('textarea')?.focus(); },
    jump: (id: number) => id === target ? load({around: id}) : navigate(chatPath(room.id, id, thread)),
  };
  return <>
    <div className="o-chat-scroll" ref={feed} onScroll={() => {
      const wasAway = !end.current;
      scroll();
      if (wasAway && end.current && page?.newer && !loading && last) void load({after: last});
    }}>
      <div className="o-chat-history">
        {page?.root && <><ChatFeed {...actions} messages={[page.root]} root jump={id => navigate(chatPath(room.id, id))}/>
          <div className="o-chat-date o-chat-count">{info ? replyCount(info.count) : 'No replies yet'}</div></>}
        {page?.older && <button className="o-chip" disabled={loading} onClick={() => void load({before: page.messages[0].id})}>Earlier messages</button>}
        {page ? page.messages.length ? <ChatFeed {...actions} messages={page.messages} firstUnread={unread.current} beside={beside}/>
          : !thread && <div className="o-chat-empty"><MessagesSquare size={28}/><p>{room.peer ? `Start a conversation with ${room.name}` : 'No messages yet'}</p></div>
          : !failure && <div className="o-chat-empty" role="status">Loading messages…</div>}
        {page?.newer && <button className="o-chip" disabled={loading} onClick={() => void load({after: last})}>Later messages</button>}
      </div>
    </div>
    <div className="o-chat-write" ref={write}>
      {(away || page?.newer || page && newer) && <button type="button" className="o-chip o-chat-latest" onClick={latest}><ArrowDown size={15}/>{newer && stream?.unread ? 'New messages' : 'Jump to latest'}</button>}
      {failure && <div role="alert">{failure.message}<button onClick={() => void load(failure.cursor, failure.updating)}>Retry</button>{target && <button onClick={latest}>Latest messages</button>}</div>}
      <Refused error={error}/>
      <ChatComposer room={room} thread={thread} scope={scope} draft={draft} change={change} busy={busy || !!thread && !page} submit={submit}/>
    </div>
    <Modal title="Create task" open={active && !!create} onClose={() => { if (!sending()) open(undefined); }}
      finalFocus={() => { const row = feed.current?.querySelector<HTMLElement>(`[data-message="${asked?.id}"]`); return row?.querySelector<HTMLElement>('button[aria-label="Message actions"]') ?? row; }}>{create && <CreateFromMessage message={create} thread={thread} room={room} close={() => open(undefined)}/>}</Modal>
  </>;
}
