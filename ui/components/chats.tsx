import { useContext, useEffect, useRef, useState, type MouseEventHandler } from 'react';
import { ArrowLeft, AtSign, Bookmark, Hash, ListChecks, MessagesSquare, PanelLeft, Plus, Search, X } from 'lucide-react';
import { ChatContext, chatPath, draftKey, foresee, replyCount, roomLabel, useChat, type History, type Room } from './chat-data';
import { Conversation } from './conversation';
import { Modal, overlaid, Refused, sending, Tip, useSend } from './controls';
import { messageTime } from './message-time.mjs';
import { settingsPath, useProjects } from './model';
import { Initial } from './rows';
import { Cloud } from './settings-workspace';
import { Phone, useSheetButton } from './sheet';
import { navigate } from './store';

type Find = {filter?: 'mentions' | 'saved' | 'tasks' | 'threads'; room?: Room};
type Start = 'channel' | 'direct';
const filters = {mentions: 'Mentions', saved: 'Saved', tasks: 'Tasks', threads: 'Threads'}, starts = {channel: 'New channel', direct: 'New direct message'};
const nameOf = ({filter, room}: Find) => filter ? filters[filter] : room ? 'Search ' + roomLabel(room) : 'Search all chats';
const messageId = (id: string | null) => Number.isSafeInteger(Number(id)) && Number(id) > 0 ? Number(id) : undefined;

function StartChat({direct, close}: {direct: boolean; close: () => void}) {
  const {scope, member, call, refresh} = useChat(), {workspace} = useProjects();
  const [name, edit] = useState(''), [operation] = useState(() => crypto.randomUUID()), {busy, error, send} = useSend();
  const people = workspace(scope)?.members?.filter(p => p.id !== member && p.name.toLowerCase().includes(name.trim().toLowerCase()));
  const dirty = !direct && name.trim() ? '' : undefined;
  const form = useRef<HTMLFormElement>(null);
  const start = (peer?: string) => send(async () => {
    const address = location.href;
    const {room} = await call(peer ? {action: 'direct', peer} : {action: 'channel', name: name.trim(), operation});
    await refresh();
    if (!form.current || location.href !== address) return;
    // The form stays with its name while it goes away, and what counts as not saved would load the page anew.
    form.current.removeAttribute('data-dirty');
    close();
    navigate(chatPath(room.id));
  });
  return <form ref={form} className="o-chat-form" data-dirty={dirty} data-typed={dirty} onSubmit={e => { e.preventDefault(); if (!direct || people?.length === 1) void start(direct ? people![0].id : undefined); }}>
    <h2>{starts[direct ? 'direct' : 'channel']}</h2>
    <input role={direct ? 'searchbox' : undefined} data-first={direct ? undefined : ''} aria-label={direct ? 'Find a teammate' : 'Channel name'} placeholder={direct ? 'Find a teammate…' : 'Channel name'} disabled={busy}
      value={name} maxLength={direct ? undefined : 60} onChange={e => edit(e.target.value)}/>
    {direct ? <div className="o-chat-people">{people?.length ? people.map(person => <button key={person.id} type="button" className="o-proj" disabled={busy} onClick={() => void start(person.id)}>
      <Initial name={person.name} scope={scope}/><span>{person.name}</span></button>) : <p>{name ? 'No matches' : 'No other team members yet'}</p>}</div>
      : <p>Everyone on the team can read and post here.</p>}
    <Refused error={error}/>
    <div className="actions"><button type="button" disabled={busy} onClick={close}>Cancel</button>
      {!direct && <button className="primary" disabled={busy || !name.trim()}>Create channel</button>}</div>
  </form>;
}

function FindMessages({find, close}: {find: Find; close: () => void}) {
  const {call, rooms, scope} = useChat(), {workspace, items} = useProjects(), phone = useContext(Phone);
  const [text, edit] = useState(''), [page, set] = useState<History>(), [busy, wait] = useState(false), [error, fail] = useState('');
  const request = useRef<AbortController | null>(null);
  const title = nameOf(find), query = text.trim();
  async function search(before?: number) {
    const controller = request.current = new AbortController();
    wait(true);
    fail('');
    try {
      const result: History = await call({action: 'search', filter: find.filter, room: find.room?.id, query: query || undefined, before}, controller.signal);
      if (!controller.signal.aborted) set(before && page ? {...result, messages: [...page.messages, ...result.messages]} : result);
    } catch (error) { if (!controller.signal.aborted) fail((error as Error).message); }
    finally { if (!controller.signal.aborted) wait(false); }
  }
  useEffect(() => {
    set(undefined); fail(''); wait(false);
    const timer = (query || find.filter) && setTimeout(() => void search(), query ? 160 : 0);
    return () => { if (timer) clearTimeout(timer); request.current?.abort(); };
  }, [query]);
  const matching = !find.room && !find.filter && rooms?.filter(r => roomLabel(r).toLowerCase().includes(query.toLowerCase()));
  const threads = find.filter === 'threads', last = page?.messages.at(-1);
  return <section className="o-chat-find">
    <header><Search size={18}/><input type="search" aria-label={title} placeholder={phone && find.filter ? 'Find…' : title} value={text} maxLength={200} onChange={e => edit(e.target.value)}/>
      <button type="button" className="o-act" aria-label="Close search" onClick={close}><X size={17}/></button></header>
    <div className="o-list" onClick={event => { if ((event.target as Element).closest('a')) close(); }}>
      {matching && matching.slice(0, query ? 6 : undefined).map(r => <RoomLink key={r.id} room={r}/>)}
      {page?.messages.map(m => {
        const room = rooms?.find(r => r.id === m.room), author = workspace(scope)?.members?.find(p => p.id === m.author)?.name;
        const item = m.task && items.find(i => i.scope === scope && i.uuid === m.task);
        const info = threads && m.threadInfo;
        return <a key={m.id} href={threads ? chatPath(m.room, undefined, m.id) : chatPath(m.room, m.id, m.thread)} className="o-chat-hit">
          <Initial name={author ?? '?'} scope={scope}/><span><small>{author ?? 'Former member'} · {room && roomLabel(room)}{m.thread && ' · Thread'} · {messageTime(info ? info.lastAt : m.createdAt)}</small>
            <span>{m.text}{item && ` ${item.id} ${item.title}`}{!m.text && !item && 'Task unavailable'}</span>
            {info && <small>{replyCount(info.count)}{!!info.unread && <b> · {info.unread} new</b>}</small>}</span></a>;
      })}
      {page && !page.messages.length && !(matching && matching.length) && <p>{query ? 'No matches' : `No ${title.toLowerCase()}${find.filter === 'saved' ? ' messages' : ''} yet`}</p>}
      {busy && <p role="status">Searching…</p>}
      <Refused error={error}/>
      {!busy && (page?.older || error) && <button type="button" className="o-chip" onClick={() => void search(threads ? last?.threadInfo?.latest : last?.id)}>{error ? 'Retry' : 'Show more'}</button>}
    </div>
  </section>;
}

function RoomLink({room, current}: {room: Room; current?: boolean}) {
  const chat = useChat(), {scope, version} = chat, resting = useRef(0);
  // A pointer resting on a conversation is about to open it, so its messages are on the way before the click.
  return <a className="o-chat-link" onPointerEnter={() => { if (!current) resting.current = window.setTimeout(foresee, 60, draftKey(version, room.id), room, chat); }} onPointerLeave={() => clearTimeout(resting.current)} href={chatPath(room.id)} title={roomLabel(room)} aria-current={current ? 'page' : undefined}>
    {room.peer ? <Initial scope={scope} name={room.name}/> : <Hash size={17}/>}<span>{room.name}</span>
    {!!room.unread && <small aria-label={`${room.unread} unread`}>{room.unread > 99 ? '99+' : room.unread}</small>}</a>;
}

export function Chats({url, active, projects}: {url: URL; active: boolean; projects: MouseEventHandler}) {
  const {workspace, account} = useProjects();
  const chat = useContext(ChatContext), [start, add] = useState<Start>(), [find, search] = useState<Find>(), opener = useSheetButton();
  const selected = url.searchParams.get('room'), rooms = chat?.rooms, room = rooms?.find(r => r.id === (selected ?? 'general'));
  const target = messageId(url.searchParams.get('message')), thread = room && messageId(url.searchParams.get('thread'));
  const unread = rooms?.reduce((n, r) => n + (r.threadUnread ?? 0), 0);
  useEffect(() => { add(undefined); search(undefined); }, [url.href, active]);
  useEffect(() => {
    if (!active) return;
    const key = (event: KeyboardEvent) => {
      if (event.repeat || event.altKey || event.metaKey || event.ctrlKey || event.defaultPrevented || overlaid()) return;
      if (event.key === 'Escape' && thread && room) { event.preventDefault(); navigate(chatPath(room.id)); return; }
      if (event.isComposing || (event.target as Element).closest?.('input,textarea,[contenteditable]')) return;
      if (event.key === '/') { event.preventDefault(); return search({}); }
      // Letters typed over the page belong to the conversation: the one that was pressed last, else the thread.
      if (event.key.length !== 1 || event.key === ' ') return;
      const near = (event.target as Element).closest?.('.o-chat-room') ?? [...document.querySelectorAll('.o-chat-room')].at(-1), field = near?.querySelector<HTMLElement>('.o-chat-input');
      if (field?.checkVisibility()) field.focus({preventScroll: true});
    };
    addEventListener('keydown', key);
    return () => removeEventListener('keydown', key);
  }, [active, thread, room]);
  if (workspace(account?.scope)?.chats === false) return <div className="o-calm o-chat-login" inert={!active}>
    <Cloud forChats/><a className="o-chip" href="/">Back home</a></div>;
  if (!chat) return <div className="o-calm" inert={!active}><h1>Chats need Oner Cloud</h1><a className="o-chip" href={settingsPath('cloud')}>Open settings</a><a className="o-chip" href="/">Back home</a></div>;
  const section = (direct: boolean) => {
    const label = starts[direct ? 'direct' : 'channel'], list = rooms?.filter(r => !!r.peer === direct);
    return <section><h3>{direct ? 'Direct messages' : 'Channels'}<Tip label={label}><button type="button" className="o-act" aria-label={label} {...opener} onClick={() => add(direct ? 'direct' : 'channel')}><Plus size={17}/></button></Tip></h3>
      {list?.map(r => <RoomLink key={r.id} room={r} current={room?.id === r.id}/>)}
      {direct && !list?.length && rooms && <button type="button" className="o-chat-link" {...opener} onClick={() => add('direct')}><Plus size={16}/>Message a teammate</button>}
    </section>;
  };
  return <div className="o-chats" inert={!active} data-room={selected !== null || !!thread || undefined} data-thread={thread}>
    <nav aria-label="Chats"><header><button className="o-act o-burger" aria-label="Projects" onClick={projects}><PanelLeft size={19}/></button><h1>Chats</h1>
      <Tip label="Close chats"><a className="o-act" aria-label="Close chats" href="/"><X size={17}/></a></Tip></header>
      <button className="o-chat-search" {...opener} onClick={() => search({})}><Search size={16}/>Search chats<kbd>/</kbd></button>
      <div className="o-chat-rooms">
        <button type="button" className="o-chat-link" {...opener} onClick={() => search({filter: 'threads'})}><MessagesSquare size={17}/>Threads
          {!!unread && <small aria-label={`${unread} unread`}>{unread > 99 ? '99+' : unread}</small>}</button>
        <button type="button" className="o-chat-link" {...opener} onClick={() => search({filter: 'mentions'})}><AtSign size={17}/>Mentions</button>
        <button type="button" className="o-chat-link" {...opener} onClick={() => search({filter: 'saved'})}><Bookmark size={17}/>Saved</button>
        {section(false)}{section(true)}
      </div>
    </nav>
    <section className="o-chat-room" aria-label={room && roomLabel(room)}>
      <header><a href="/chats" className="o-act o-chat-back" aria-label="All chats"><ArrowLeft size={19}/></a>
        {room && <>{room.peer ? <Initial name={room.name} scope={chat.scope}/> : <Hash size={19}/>}<h2 title={room.name}>{room.name}</h2>
          <button type="button" className="o-chip" data-quiet="" aria-label="Tasks in this chat" {...opener} onClick={() => search({room, filter: 'tasks'})}><ListChecks size={17}/><span>Tasks</span></button>
          <Tip label="Search this chat"><button type="button" className="o-act" aria-label="Search this chat" {...opener} onClick={() => search({room})}><Search size={18}/></button></Tip></>}
      </header>
      {room ? <Conversation key={room.id} room={room} target={thread ? undefined : target} beside={thread} active={active}/> :
        <div className="o-chat-empty">{rooms ? <><p>Conversation unavailable</p><a className="o-chip" href="/chats">All chats</a></> : !chat.error && <p role="status">Loading chats…</p>}</div>}
    </section>
    {room && thread && <section className="o-chat-room o-chat-thread" aria-label="Thread">
      <header><MessagesSquare size={19}/><h2>Thread <small>{roomLabel(room)}</small></h2>
        <Tip label="Close thread"><a className="o-act" href={chatPath(room.id)} aria-label="Close thread"><X size={18}/></a></Tip></header>
      <Conversation key={thread} room={room} thread={thread} target={target} active={active}/>
    </section>}
    {chat.error && <div className="o-chat-warning" role="alert">{chat.error}<button type="button" onClick={() => void chat.refresh()}>Retry</button></div>}
    <Modal title={start ? starts[start] : ''} open={active && !!start} onClose={() => { if (!sending()) add(undefined); }}>{start && <StartChat direct={start === 'direct'} close={() => add(undefined)}/>}</Modal>
    <Modal title={find ? nameOf(find) : ''} headed={!find?.filter} open={active && !!find} onClose={() => search(undefined)}>{find && <FindMessages find={find} close={() => search(undefined)}/>}</Modal>
  </div>;
}
