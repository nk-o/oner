import { Fragment, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { Popover } from '@base-ui/react/popover';
import { AtSignIcon, Bookmark01Icon, ReplyIcon, SmilePlusIcon } from '@hugeicons/core-free-icons';
import { HugeiconsIcon } from '@hugeicons/react';
import { ArrowUp, MessagesSquare, X } from 'lucide-react';
import { isDocument } from '../project-model.mjs';
import { chatPath, replyCount, roomLabel, type ChatDraft, type Message, type Room } from './chat-data';
import { Act, Options } from './choose';
import { atEnd, Pop, single, Tip } from './controls';
import { Glyph } from './glyphs';
import { bareLink } from './link.js';
import { closeInTime, messageTime } from './message-time.mjs';
import { recordPath, useProjects, type RecordItem } from './model';
import { useMedia } from './people';
import { Art, Initial } from './rows';
import { useSheet, useSheetButton } from './sheet';
import { navigate } from './store';

type Member = {id: string; name: string};
const clock = new Intl.DateTimeFormat('en-GB', {hour: '2-digit', minute: '2-digit'});
const calendar = new Intl.DateTimeFormat('en', {month: 'long', day: 'numeric', year: 'numeric'});
const emoji = {'👍': 'Like', '❤️': 'Love', '🎉': 'Celebrate', '👀': 'Looking', '✅': 'Done', '😂': 'Laugh', '🙌': 'Hooray', '🚀': 'Launch'};

// A link in an old message must obey the same visibility rules as a new attachment.
function useTasks(scope: string) {
  const {projects, items} = useProjects();
  return useMemo(() => {
    const shared = new Set(projects.filter(p => p.scope === scope && p.members === null).map(p => p.id));
    return new Map(items.filter(i => i.scope === scope && i.visibleTo === null && shared.has(i.project) && !isDocument(i.kind)).map(i => [i.uuid, i]));
  }, [scope, projects, items]);
}

// The draft is plain text, including after a reload. Match whole account names, longest first,
// and never interpret an address inside a URL or an email as a mention.
function* tokens(text: string, members: Member[]) {
  const people = members.toSorted((a, b) => b.name.length - a.name.length);
  let end = 0;
  for (const match of text.matchAll(/https?:\/\/[^\s<>]+|(?<![\p{L}\p{M}\p{N}_@])@/giu)) {
    const start = match.index;
    if (start < end) continue;
    if (match[0] === '@') {
      const person = people.find(({name}) => text.startsWith(name, start + 1) && !/^[\p{L}\p{M}\p{N}_@]/u.test(text.slice(start + 1 + name.length)));
      if (!person) continue;
      end = start + 1 + person.name.length;
      yield {start, end, member: person.id};
    } else {
      const url = bareLink(match[0]);
      if (!URL.canParse(url)) continue;
      end = start + url.length;
      yield {start, end, url};
    }
  }
}

function words(message: Message, members: Member[]) {
  const {text, mentions} = message, parts: ReactNode[] = [];
  let at = 0;
  for (const {start, end, url} of tokens(text, mentions.length ? members.filter(m => mentions.includes(m.id)) : [])) {
    parts.push(text.slice(at, start), url ? <a key={start} href={url} target="_blank" rel="noreferrer">{url}</a> : <mark key={start}>{text.slice(start, end)}</mark>);
    at = end;
  }
  return [...parts, text.slice(at)];
}

function TaskCard({item}: {item: RecordItem}) {
  const count = item.comments.filter(c => !c.agentActivity).length;
  return <a className="o-chat-card" href={recordPath(item) + '#discussion'}>
    <Art item={item} size={24}/><span><small>{[item.id, item.status].filter(Boolean).join(' · ')}</small>{item.title}</span>
    {(!item.shared || item.whole) && <small><Glyph name="comment" size={15}/>{count}<span className="sr-only"> comments</span></small>}
  </a>;
}

type FeedProps = {
  messages: Message[]; scope: string; firstUnread?: number; root?: boolean; beside?: number;
  reply: (m: Message) => void; react: (m: Message, emoji: string) => void; save: (m: Message) => void;
  create: (m: Message) => void; jump: (id: number) => void; copy: (m: Message) => void;
};

// A long history needs only the menu and tooltips of the message in use. Keep them mounted
// while the keyboard moves between buttons, including into the reaction menu's portal.
function MessageRow({id, joined, touch, actions, children}: {
  id: number; joined: boolean; touch: boolean; actions: (folded: boolean) => ReactNode; children: ReactNode;
}) {
  const [active, set] = useState(false), [compact, fold] = useState(false);
  const article = useRef<HTMLElement>(null);
  const show = () => set(true);
  useLayoutEffect(() => {
    if (touch || joined || !active) return;
    const row = article.current!, feed = row.closest('.o-chat-scroll')!;
    const fit = () => {
      if (row.matches(':has([data-popup-open])')) return;
      const box = row.getBoundingClientRect(), time = row.querySelector('time')!.getBoundingClientRect();
      // Reserve one line for up to six actions. If it has scrolled out, keep More beside the text.
      fold(box.top < feed.getBoundingClientRect().top || time.bottom > box.top + 34 || box.right - time.right < 208);
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(row);
    feed.addEventListener('scroll', fit);
    return () => { observer.disconnect(); feed.removeEventListener('scroll', fit); };
  }, [active, joined, touch]);
  return <article ref={article} className="o-chat-message" data-message={id} data-joined={joined || undefined} tabIndex={touch ? undefined : 0}
    onMouseEnter={show} onFocus={show}
    onMouseLeave={({currentTarget: row}) => { if (!row.matches(':focus-within,:has([data-popup-open])')) set(false); }}
    onBlur={({currentTarget: row, target, relatedTarget}) => {
      if (relatedTarget && row.contains(target) && !row.contains(relatedTarget) && !row.matches(':hover,:has([data-popup-open])')) set(false);
    }}>
    {children}
    {(touch || active) && actions(touch || joined || compact)}
  </article>;
}

export function ChatFeed({messages, scope, firstUnread, root, beside, reply, react, save, create, jump, copy}: FeedProps) {
  const team = useProjects().workspace(scope), members = team?.members ?? [], tasks = useTasks(scope);
  const names = new Map(members.map(m => [m.id, m.name]));
  const name = (id: string) => names.get(id) ?? 'Former member';
  const today = new Date(), yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);
  const touch = useMedia('(hover: none)'), opener = useSheetButton(), [asked, ask] = useState<Message>(), [card, lay] = useState<number>(), from = useRef<HTMLElement>(null);
  const about = messages.find(m => m.id === asked?.id);
  // What is open on a message stays through a turn of the phone, in the frame it was opened in.
  const phone = useSheet(!!about || messages.some(m => m.id === card), () => from.current?.querySelector<HTMLElement>('button:is([aria-label="Message actions"],[aria-label="Add reaction"])') ?? from.current);
  const branch = (m: Message) => !root && !m.thread ? chatPath(m.room, undefined, m.id) : undefined;
  const mine = (m: Message, sign: string) => !!team?.memberId && !!m.reactions[sign]?.includes(team.memberId);
  const who = (m: Message, sign: string) => m.reactions[sign]?.map(name).join(', ');
  // What can be done with a message: signs beside it, and named lines in the one sheet a phone has for them all.
  const does = (m: Message) => { const path = branch(m); return [
    !root && {label: 'Reply', icon: <HugeiconsIcon icon={ReplyIcon} size={18}/>, run: () => reply(m)},
    path && {label: 'Reply in thread', icon: <MessagesSquare size={17}/>, run: () => navigate(path)},
    {label: m.saved ? 'Remove from saved' : 'Save message', icon: <HugeiconsIcon icon={Bookmark01Icon} size={18} fill={m.saved ? 'currentColor' : 'none'}/>, run: () => save(m), pressed: m.saved},
    {label: 'Copy link', icon: <Glyph name="link"/>, run: () => copy(m)},
    m.text && {label: 'Create task', icon: <Glyph name="add" size={19}/>, run: () => create(m)},
  ].filter(one => !!one); };
  // The two buttons that open more. On a phone each of them opens that one sheet.
  const opens = (m: Message, label: string, icon: ReactNode) => <button type="button" className="o-act" aria-label={label} {...phone && {...opener, 'data-popup-open': asked?.id === m.id || undefined}} onClick={event => { from.current = event.currentTarget.closest('article') ?? from.current; if (phone) ask(m); }}>{icon}</button>;
  const signs = (m: Message, close?: () => void) => { const smile = opens(m, 'Add reaction', <HugeiconsIcon icon={SmilePlusIcon} size={18}/>); return <div role="group" aria-label="Message actions" className="o-chat-tools">
    {phone ? <Tip label="Add reaction">{smile}</Tip> : <Options label="Reactions" tip="Add reaction" className="o-chat-emoji" position={{align: 'end'}} trigger={smile}>
      {Object.entries(emoji).map(([sign, label]) => <Act key={sign} icon={<span>{sign}</span>} label={who(m, sign) || label} active={mine(m, sign)} run={() => { close?.(); react(m, sign); }}/>)}</Options>}
    {/* The name of a button changes with what it did, and the button stays the one that has the focus. */}
    {does(m).map(({label, icon, run, pressed}, at) => <Tip key={at} label={label}><button type="button" className="o-act" aria-label={label} aria-pressed={pressed} onClick={() => { close?.(); run(); }}>{icon}</button></Tip>)}
  </div>; };
  const more = (m: Message) => opens(m, 'Message actions', <Glyph name="more"/>);
  return <>{messages.map((m, index) => {
    const previous = messages[index - 1], date = new Date(m.createdAt), day = date.toDateString();
    const first = !previous || day !== new Date(previous.createdAt).toDateString(), unread = m.id === firstUnread;
    const joined = !first && !unread && previous.author === m.author && closeInTime(previous.createdAt, m.createdAt);
    const author = name(m.author), task = m.task && tasks.get(m.task), info = m.threadInfo, threadPath = branch(m);
    return <Fragment key={m.id}>
      {first && !root && (!m.thread || previous) && <div className="o-chat-date">{day === today.toDateString() ? 'Today' : day === yesterday.toDateString() ? 'Yesterday' : calendar.format(date)}</div>}
      {unread && <div className="o-chat-date" data-unread>New</div>}
      <MessageRow id={m.id} joined={joined} touch={touch} actions={folded => !folded ? signs(m) : phone ? more(m) : <Pop label="Message actions" className="o-chat-touch" state={[card === m.id, on => lay(on ? m.id : undefined)]} trigger={more(m)}>{close => signs(m, close)}</Pop>}>
        {!joined && <Initial name={author} scope={scope}/>}
        <div className="o-chat-words">
          <div className="o-chat-by"><b>{author}</b><time dateTime={m.createdAt} title={date.toLocaleString()}>{joined ? clock.format(date) : messageTime(m.createdAt, today)}</time></div>
          {m.replyTo && <button type="button" className="o-chat-quote" onClick={() => jump(m.replyTo!)}>
            <HugeiconsIcon icon={ReplyIcon} size={15}/><span>{m.quote ? <><b>{name(m.quote.author)}</b>: {m.quote.text || 'Shared a task'}</> : 'Original message'}</span>
          </button>}
          {m.text && <div className="o-chat-text" dir="auto">{words(m, members)}</div>}
          {task ? <TaskCard item={task}/> : !m.text && <small>Task unavailable</small>}
          <div className="o-chat-reactions">{Object.entries(m.reactions).map(([sign, ids]) => ids.length > 0 &&
            <Tip key={sign} label={who(m, sign)}><button type="button" aria-label={`${sign}: ${who(m, sign)}`} aria-pressed={mine(m, sign)} onClick={event => { single(event); react(m, sign); }}>{sign} <span>{ids.length}</span></button></Tip>)}</div>
          {threadPath && (info || task) && <a className="o-chat-branch" href={threadPath} aria-current={beside === m.id || undefined}>
            {info ? <><span>{info.authors.map(id => <Initial key={id} name={name(id)} scope={scope}/>)}</span>
              <b>{replyCount(info.count)}</b>{!!info.unread && <b>{info.unread} new</b>}<time dateTime={info.lastAt}>{messageTime(info.lastAt, today)}</time></>
              : <><MessagesSquare size={15}/>Reply in thread</>}</a>}
        </div>
      </MessageRow>
    </Fragment>;
  })}
    {phone && <Options label={about ? `${name(about.author)}: ${about.text.slice(0, 200) || 'Shared a task'}` : ''} className="o-chat-do" state={[!!about, () => ask(undefined)]}>{about && <>
      <div role="group" aria-label="Reactions" className="o-chat-signs">{Object.entries(emoji).map(([sign, label]) =>
        <button key={sign} type="button" aria-label={label} aria-pressed={mine(about, sign)} onClick={() => { ask(undefined); react(about, sign); }}>{sign}</button>)}
        <div>{Object.keys(about.reactions).map(sign => who(about, sign) && <p key={sign}><span>{sign}</span>{who(about, sign)}</p>)}</div></div>
      {does(about).map(({label, icon, run}) => <Act key={label} icon={icon} label={label} run={run}/>)}</>}</Options>}
  </>;
}

type ComposerProps = {
  room: Room; thread?: number; scope: string; draft: ChatDraft; change: (next: ChatDraft) => void;
  submit: (mentions: string[]) => void; busy: boolean;
};

export function ChatComposer({room, thread, scope, draft, change, submit, busy}: ComposerProps) {
  const {text, reply, task} = draft, input = useRef<HTMLTextAreaElement>(null);
  const tasks = useTasks(scope), attached = task && tasks.get(task);
  const choices = useMemo(() => [...tasks.values()].map(item => ({value: item.uuid, label: `${item.id} · ${item.title}`, icon: <Art item={item} size={20}/>})), [tasks]);
  const team = useProjects().workspace(scope), members = team?.members ?? [];
  const audience = members.filter(m => m.id !== team?.memberId && (!room.peer || m.id === room.peer));
  const [hint, suggest] = useState<{start: number; end: number; index: number}>(), list = useId();
  const term = hint ? text.slice(hint.start + 1, hint.end).toLowerCase() : '';
  const matches = hint && !busy ? audience.filter(m => m.name.toLowerCase().includes(term)) : [];
  const selected = hint && matches[hint.index];
  const tooLong = text.length > 10000, canSend = !busy && !tooLong && (task ? !!attached : !!text.trim());
  const label = thread ? 'Reply in thread' : 'Message ' + roomLabel(room);

  useLayoutEffect(() => {
    if (CSS.supports('field-sizing', 'content')) return;
    const field = input.current!;
    const fit = () => { field.style.height = 'auto'; field.style.height = field.scrollHeight + 'px'; };
    fit();
    const watch = new ResizeObserver(fit);
    watch.observe(field.parentElement!);
    return () => watch.disconnect();
  }, [text]);
  useLayoutEffect(() => {
    if (selected) document.getElementById(list + hint.index)?.scrollIntoView({block: 'nearest'});
  }, [selected, list, hint]);

  function insert(person?: Member) {
    const field = input.current!, start = person && hint ? hint.start : field.selectionStart;
    const before = text.slice(0, start), after = text.slice(field.selectionEnd);
    const prefix = before && !/\s$/.test(before) && !person ? ' ' : '';
    const added = prefix + '@' + (person ? person.name + ' ' : '');
    const end = start + added.length;
    flushSync(() => {
      change({...draft, text: before + added + after});
      suggest(person ? undefined : {start: end - 1, end, index: 0});
    });
    field.focus({preventScroll: true});
    field.setSelectionRange(end, end);
  }
  const clear = (key: 'task' | 'reply') => { change({...draft, [key]: undefined}); input.current?.focus({preventScroll: true}); };
  const preview = (key: 'task' | 'reply', icon: ReactNode, body: ReactNode) => <div className="o-chat-preview">{icon}<span>{body}</span>
    <button type="button" disabled={busy} aria-label={key === 'task' ? 'Remove task' : 'Cancel reply'} className="o-act" onClick={event => { single(event); clear(key); }}><X size={15}/></button>
  </div>;
  return <form className="o-composer o-chat-compose" aria-busy={busy} onSubmit={event => {
    event.preventDefault();
    if (canSend) submit([...new Set([...tokens(text, audience)].flatMap(t => t.member ? [t.member] : []))]);
  }}>
    {reply && preview('reply', <HugeiconsIcon icon={ReplyIcon} size={18}/>, <>{members.find(m => m.id === reply.author)?.name ?? 'Former member'}: {reply.text || 'Shared a task'}</>)}
    {task && preview('task', attached ? <Art item={attached} size={19}/> : <Glyph name="plan"/>, attached ? `${attached.id} · ${attached.title}` : 'Task unavailable')}
    {tooLong && <div role="alert">Messages can have up to 10,000 characters.</div>}
    <Options label="Share a task" tip="Share a task" className="o-choose o-chat-tasks" position={{side: 'top', align: 'start', sideOffset: 12}} finalFocus={input}
      field={{key: 'task', label: 'Task', text: '', empty: '', icon: null, find: true, value: task ?? '', set: value => change({...draft, task: value}), groups: [choices]}}
      trigger={<button type="button" className="o-act" aria-label="Share a task" disabled={busy || !tasks.size}><Glyph name="plan" size={20}/></button>}/>
    <textarea className="o-chat-input" ref={input} rows={1} aria-label={label} placeholder={label + '…'} value={text} readOnly={busy} onFocus={atEnd}
      aria-autocomplete="list" aria-controls={selected ? list : undefined} aria-activedescendant={selected ? list + hint.index : undefined}
      onChange={event => {
        const {value, selectionStart: end} = event.currentTarget;
        const match = value.slice(0, end).match(/(?<![\p{L}\p{M}\p{N}_@])@[^@\s]*$/u);
        suggest(match ? {start: end - match[0].length, end, index: 0} : undefined);
        change({...draft, text: value});
      }} onBlur={() => suggest(undefined)} onSelect={({currentTarget: field}) => {
        if (hint && (field.selectionStart !== hint.end || field.selectionEnd !== hint.end)) suggest(undefined);
      }} onKeyDown={event => {
        if (event.nativeEvent.isComposing || event.keyCode === 229 || event.shiftKey || busy) return;
        const {key} = event;
        if (selected && (key === 'ArrowUp' || key === 'ArrowDown')) {
          event.preventDefault();
          suggest({...hint, index: (hint.index + matches.length + (key === 'ArrowUp' ? -1 : 1)) % matches.length});
        } else if (key === 'Enter' || selected && key === 'Tab') {
          event.preventDefault();
          if (!event.repeat) selected ? insert(selected) : event.currentTarget.form!.requestSubmit();
        } else if (key === 'Escape') {
          if (thread && !selected && !reply && !task) return;
          event.stopPropagation();
          if (selected) suggest(undefined);
          else if (reply) clear('reply');
          else if (task) clear('task');
          else event.currentTarget.blur();
        }
      }}/>
    <Popover.Root open={!!selected} onOpenChange={open => { if (!open) suggest(undefined); }}>
      <Popover.Portal><Popover.Positioner className="overlay" anchor={input} side="top" align="start" sideOffset={12} collisionPadding={12}>
        <Popover.Popup className="menu o-menu o-chat-mentions" role="listbox" id={list} aria-label="Mention someone" initialFocus={false} finalFocus={false} onMouseDown={event => event.preventDefault()}>
          {matches.map((member, i) => <div className="option" role="option" id={list + i} key={member.id} aria-selected={selected === member} data-highlighted={selected === member || undefined}
            onClick={event => { single(event); insert(member); }}><i className="o-ic"><Initial name={member.name} scope={scope}/></i><span>{member.name}</span></div>)}
        </Popover.Popup>
      </Popover.Positioner></Popover.Portal>
    </Popover.Root>
    <Tip label="Mention someone"><button type="button" className="o-act" aria-label="Mention someone" disabled={busy || !audience.length} onClick={event => { single(event); insert(); }}><HugeiconsIcon icon={AtSignIcon} size={19}/></button></Tip>
    <button type="submit" className="o-send" aria-label="Send message" disabled={!canSend}><ArrowUp size={19}/></button>
  </form>;
}
