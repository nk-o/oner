import { createContext, useCallback, useContext, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useProjects } from './model';
import { Outbox } from './outbox.mjs';
import { desktop } from './settings-desktop';
import { navigate, post, wake } from './store';

export type Room = {id: string; name: string; peer?: string; unread: number; firstUnread?: number; threadUnread?: number; latest: number; revision: number};
export type Message = {
  id: number; room: string; author: string; text: string; createdAt: string; operation: string;
  replyTo?: number; quote?: {author: string; text: string}; task?: string; mentions: string[];
  thread?: number; threadInfo?: {count: number; latest: number; authors: string[]; lastAt: string; unread: number; firstUnread?: number};
  reactions: Record<string, string[]>; saved: boolean;
  /** Why the server does not have it. A message on its way has no reason yet and the id 0. */
  failed?: string;
};
export type History = {root?: Message; messages: Message[]; older: boolean; newer: boolean};
export type ChatDraft = {text: string; reply?: Message; task?: string; operation: string};
export const chatPath = (room: string, message?: number, thread?: number) => '/chats?' + new URLSearchParams({room, ...(thread && {thread: String(thread)}), ...(message && {message: String(message)})});
export const replyCount = (n: number) => n === 1 ? '1 reply' : `${n} replies`;
export const roomLabel = (room: Room) => room.peer ? room.name : '#' + room.name;

/** A reaction, or without one a save, shown before the server has it. */
export type Mark = {member: string; room: string; message: number; emoji?: string; on: boolean};
export function marked(item: Message, {member, room, message, emoji, on}: Mark): Message {
  if (item.id !== message || item.room !== room) return item;
  if (!emoji) return {...item, saved: on};
  const others = (item.reactions[emoji] ?? []).filter(p => p !== member);
  return {...item, reactions: {...item.reactions, [emoji]: on ? [...others, member] : others}};
}
/** A page of the history, and how many marks the server had taken when it was asked for. The later ones are drawn over it. */
export type Page = History & {since: number};

type Post = {
  box: Outbox<Message>; subscribe: (listener: () => void) => () => void;
  /** What a reload left here. Only the history knows which of it did arrive. */
  left: readonly Message[];
  marks: ReadonlyMap<string, Mark>;
  /** The marks the server has taken in this visit, in turn. */
  taken: readonly Mark[];
  press: (mark: Mark) => Promise<void>;
};
const posts = new Map<string, Post>(), nothing: readonly Message[] = [], unmarked: Post['marks'] = new Map(), never = () => () => {};
// What is on its way belongs to the account, not to the conversation on screen, which can change meanwhile.
function postOf(version: string) {
  const known = posts.get(version);
  if (known) return known;
  const key = 'oner:chat-unsent:' + version, listeners = new Set<() => void>();
  let left: Message[] = [];
  // A reload may have cut off the answer. The history drops what did arrive, and the person decides about the rest.
  try { left = JSON.parse(sessionStorage.getItem(key) ?? '[]').map((m: Message) => ({...m, failed: m.failed ?? 'The page was reloaded.'})); } catch {}
  const box = new Outbox<Message>(async ({room, thread, operation, text, task, replyTo, mentions}) => {
    const signal = AbortSignal.timeout(20_000);
    const {message} = await post('/api/chats', {action: 'send', team: version, room, thread, operation, text, task, replyTo, mentions}, signal)
      .catch(error => { throw signal.aborted ? new Error('Oner did not answer.') : error; });
    return message;
  }, () => {
    const unsent = box.list.filter(m => !m.id);
    try { if (unsent.length) sessionStorage.setItem(key, JSON.stringify(unsent)); else sessionStorage.removeItem(key); } catch {}
    tell();
  }, left);
  const tell = () => listeners.forEach(listener => listener());
  const made: Post = {box, left, marks: unmarked, taken: [],
    subscribe: listener => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    async press(mark) {
      const {room, message, emoji} = mark, id = room + ':' + message + ':' + (emoji ?? ''), running = made.marks.has(id);
      made.marks = new Map(made.marks).set(id, mark);
      tell();
      // The one on its way sends the last choice after its own.
      if (running) return;
      let sent: Mark | undefined, failure: unknown;
      while (sent !== made.marks.get(id)) {
        sent = made.marks.get(id)!;
        failure = undefined;
        try {
          await post('/api/chats', {action: emoji ? 'react' : 'save', team: version, room, message, emoji, on: sent.on});
          made.taken = [...made.taken, sent];
        } catch (error) { failure = error; }
      }
      const marks = new Map(made.marks);
      marks.delete(id);
      made.marks = marks;
      tell();
      if (failure) throw failure;
    }};
  posts.set(version, made);
  return made;
}

// The latest page of each conversation seen in this visit. It shows at once while the page is read anew.
const feeds = new Map<string, Page>(), seen = new Map<string, Page>();
export const recall = (key: string) => feeds.get(key);
/** The start of a thread whose first message was on screen, however far from the latest page. */
export function recallRoot(key: string, id: number): Page | undefined {
  for (const page of [seen.get(key), feeds.get(key)]) {
    const root = page?.messages.find(m => m.id === id);
    if (root) return {root, messages: [], older: false, newer: false, since: page!.since};
  }
}
export function remember(key: string, page: Page) {
  seen.set(key, page);
  keep(key, page);
}
function keep(key: string, page: Page) {
  if (!page.newer) feeds.set(key, {...page, messages: page.messages.slice(-50), older: page.older || page.messages.length > 50});
}
const ahead = new Map<string, {page: Promise<Page>; revision: number}>();
const asks = (key: string, cursor: object) => key + JSON.stringify(cursor);
/** The page a pointer resting on a conversation has already asked for, and the revision it was asked at: the room may have changed since. */
export const foreseen = (key: string, cursor: object) => ahead.get(asks(key, cursor));
export function foresee(key: string, room: Room, {call, mail}: NonNullable<ReturnType<typeof useChatIndex>>) {
  const cursor = room.firstUnread ? {around: room.firstUnread} : {}, name = asks(key, cursor);
  if (ahead.has(name)) return;
  const since = mail.taken.length, page: Promise<Page> = call({action: 'history', room: room.id, ...cursor}).then((page: History) => ({...page, since}));
  ahead.set(name, {page, revision: room.revision});
  page.then(page => keep(key, page), () => {}).finally(() => ahead.delete(name));
}

// Only the directory polls in the background. A change to the open room's revision brings in its messages.
export function useChatIndex(active: boolean) {
  const {account, workspace} = useProjects();
  const team = workspace(account?.scope);
  const version = team?.chats && team.memberId && !team.readOnly ? team.version : undefined;
  const [index, set] = useState<{version: string; rooms?: Room[]; error?: string}>();
  const request = useRef<AbortController | null>(null);
  useEffect(() => desktop?.onOpenChat(navigate), []);
  const call = useCallback((body: object, signal?: AbortSignal) => post('/api/chats', {...body, team: version}, signal), [version]);
  const refresh = useCallback(async () => {
    if (!version) return;
    request.current?.abort();
    const controller = request.current = new AbortController();
    try {
      const {rooms} = await call({action: 'list'}, controller.signal);
      if (!controller.signal.aborted) set({version, rooms});
    } catch (error) {
      if (controller.signal.aborted) return;
      const locked = [401,403,409].includes((error as {status: number}).status);
      set(old => ({version, rooms: !locked && old?.version === version ? old.rooms : undefined, error: (error as Error).message}));
      if (locked) void wake();
    } finally {
      if (request.current === controller) request.current = null;
    }
  }, [version, call]);
  useEffect(() => {
    desktop?.refreshChats();
    if (!version) { set(undefined); return; }
    const check = () => { if (!document.hidden && !request.current) void refresh(); };
    check();
    const stop = desktop?.onChatsChanged(check);
    const timer = setInterval(check, active ? 2500 : 30000);
    document.addEventListener('visibilitychange', check);
    addEventListener('online', check);
    addEventListener('focus', check);
    return () => {
      stop?.();
      clearInterval(timer);
      document.removeEventListener('visibilitychange', check);
      removeEventListener('online', check);
      removeEventListener('focus', check);
      request.current?.abort();
      request.current = null;
    };
  }, [refresh, active, version]);
  const mail = version ? postOf(version) : undefined, subscribe = mail?.subscribe ?? never;
  const outgoing = useSyncExternalStore(subscribe, () => mail?.box.list ?? nothing), marks = useSyncExternalStore(subscribe, () => mail?.marks ?? unmarked), sent = outgoing.findLast(m => m.id)?.id;
  useEffect(() => { if (sent) void refresh(); }, [sent, refresh]);
  if (!version || !account || !team?.memberId || !mail) return null;
  const current = index?.version === version ? index : undefined;
  return {version, member: team.memberId, scope: account.scope, rooms: current?.rooms, error: current?.error, refresh, call, outgoing, marks, mail};
}

export const ChatContext = createContext<ReturnType<typeof useChatIndex>>(null);
export const useChat = () => useContext(ChatContext)!;

// A draft belongs to this tab, the account and the conversation, never to whichever room opens next.
export const draftKey = (version: string, room: string, thread?: number) => 'oner:chat:' + version + ':' + room + (thread ? ':' + thread : '');
export function readDraft(key: string): ChatDraft {
  try {
    const saved = sessionStorage.getItem(key);
    if (saved) return JSON.parse(saved);
  } catch {}
  return {text: '', operation: crypto.randomUUID()};
}
export function writeDraft(key: string, draft: ChatDraft) {
  if (draft.text || draft.task || draft.reply) sessionStorage.setItem(key, JSON.stringify(draft));
  else sessionStorage.removeItem(key);
}
