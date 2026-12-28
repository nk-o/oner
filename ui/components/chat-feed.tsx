import { Fragment, memo, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode, type RefObject } from 'react';
import { flushSync } from 'react-dom';
import { Menu } from '@base-ui/react/menu';
import { Popover } from '@base-ui/react/popover';
import { AtSignIcon, Bookmark01Icon, ReplyIcon, SmilePlusIcon } from '@hugeicons/core-free-icons';
import { HugeiconsIcon } from '@hugeicons/react';
import { ArrowUp, Check, MessagesSquare, X } from 'lucide-react';
import { closed, isDocument } from '../project-model.mjs';
import { chatPath, replyCount, roomLabel, type ChatDraft, type Message, type Room } from './chat-data';
import { Act, Line, Options, stop, type Pressed } from './choose';
import { atEnd, single, Tip, useAway } from './controls';
import { useDesk } from './desk';
import { Glyph } from './glyphs';
import { bareLink } from './link.js';
import { Replies } from './list';
import { closeInTime, messageTime } from './message-time.mjs';
import { recordPath, useProjects, type RecordItem } from './model';
import { plain } from './overview';
import { useMedia } from './people';
import { Art, Initial } from './rows';
import { useSheet, useSheetButton } from './sheet';
import { agentOf, answered, AtWork, Start, useWhose } from './start';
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

/** What the agent on a task asked, was told or did. Anyone answers, and only its owner goes on with it. */
function Said({item}: {item: RecordItem}) {
  const whose = useWhose(), {isMe} = useDesk(), {question, lastWork} = item, left = answered(item);
  if (question) return <div className="o-chat-said"><small>{question.executor ? whose({executor: question.executor, holder: question.author}) : question.author} asks</small><p>{question.text}</p><Replies item={item}/></div>;
  if (lastWork?.answer) return <div className="o-chat-said"><small>{lastWork.answer.question}</small><p><b>{lastWork.answer.author}</b>: {lastWork.answer.text}</p>{left && !isMe(left.holder) && <small>{left.holder} continues in {agentOf(left.executor)}</small>}</div>;
  if (!lastWork?.result || !closed(item) && item.status !== 'In review') return null;
  // Without its addresses a result may have no words left.
  const words = plain(lastWork.result);
  return <div className="o-chat-said" data-done><Check size={16}/><p>{/[\p{L}\p{N}]/u.test(words) ? words : lastWork.result}</p></div>;
}

function TaskCard({item}: {item: RecordItem}) {
  const {isMe} = useDesk(), left = answered(item);
  const count = item.comments.filter(c => !c.agentActivity).length;
  return <div className="o-chat-card"><a href={recordPath(item) + '#discussion'}>
    <Art item={item} size={24}/><span><small>{[item.id, item.status].filter(Boolean).join(' · ')}</small>{item.title}</span>
    {(!item.shared || item.whole) && <small><Glyph name="comment" size={15}/>{count}<span className="sr-only"> comments</span></small>}
  </a><Said item={item}/><AtWork item={item}/>{(!left || isMe(left.holder)) && <Start item={item}/>}</div>;
}

export type Actions = Record<'reply' | 'save' | 'create' | 'jump' | 'copy' | 'link' | 'retry' | 'drop', (m: Message) => void> & {react: (m: Message, emoji: string) => void};

// A message that arrives moves the row, and not the menu under the pointer.
const still = {align: 'end', disableAnchorTracking: true} as const;
const nameOf = (m: Message) => m.operation ?? m.id;
const picked = ({clientX: x, clientY: y}: MouseEvent) => {
  const selection = getSelection();
  // The letters are lower than their lines, and the space between two of those is selected with them. An empty line has no width.
  return !!selection?.rangeCount && [...selection.getRangeAt(0).getClientRects()].some(r => (!r.width || x >= r.left && x < r.right) && y >= r.top - 2 && y < r.bottom + 2);
};

// A long history needs only the menu and tooltips of the message in use. Keep them mounted
// while the keyboard moves between buttons, including into the reaction menu's portal.
function MessageRow({message: {id, failed}, joined, touch, lit, ask, tools, children}: {
  message: Message; joined: boolean; touch: boolean; lit: boolean; ask: (event: MouseEvent<HTMLElement>) => void; tools: () => ReactNode; children: ReactNode;
}) {
  const [active, set] = useState(false), chosen = useRef<boolean>(undefined);
  const show = () => set(true);
  return <article className="o-chat-message" data-message={id || undefined} data-joined={joined || undefined} data-menu={lit || undefined}
    data-busy={!id && !failed || undefined} tabIndex={touch ? undefined : 0}
    onMouseEnter={show} onFocus={show}
    onMouseLeave={({currentTarget: row}) => { if (!row.matches(':focus-within,[data-menu],:has([data-popup-open])')) set(false); }}
    onBlur={({currentTarget: row, target, relatedTarget}) => {
      if (relatedTarget && row.contains(target) && !row.contains(relatedTarget) && !row.matches(':hover,:has([data-popup-open])')) set(false);
    }}
    // A Mac selects the word under a right click before it says so. Only what the person had selected keeps the system's menu.
    onPointerDownCapture={event => { chosen.current = event.button === 2 || event.ctrlKey ? picked(event) : undefined; }}
    onContextMenu={event => {
      const pressed = chosen.current, had = pressed ?? picked(event);
      chosen.current = undefined;
      if (had || (event.target as Element).closest('a[href]')) return;
      if (pressed === false) getSelection()?.removeAllRanges();
      event.preventDefault();
      ask(event);
    }}>
    {children}
    {!!id && (touch || active) && tools()}
  </article>;
}

type FeedProps = {messages: Message[]; scope: string; actions: RefObject<Actions>; firstUnread?: number; root?: boolean; beside?: number};
export const ChatFeed = memo(function ChatFeed({messages, scope, actions, firstUnread, root, beside}: FeedProps) {
  const team = useProjects().workspace(scope), members = team?.members ?? [], tasks = useTasks(scope);
  const names = new Map(members.map(m => [m.id, m.name]));
  const name = (id: string) => names.get(id) ?? 'Former member';
  const today = new Date(), yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);
  const touch = useMedia('(hover: none)'), opener = useSheetButton(), from = useRef<{row: HTMLElement; button: string}>(undefined), {popup, away} = useAway();
  // The message whose menu was asked for by a right click, or on a phone by its button, and where the click was.
  const [asked, ask] = useState<{message: Message; x: number; y: number}>();
  // The menu keeps the lines it opened with, also when the message has arrived meanwhile.
  const isAsked = (m: Message) => !!asked && nameOf(m) === nameOf(asked.message), about = messages.some(isAsked) ? asked?.message : undefined;
  // What is open on a message stays through a turn of the phone, in the frame it was opened in.
  const phone = useSheet(!!about, () => from.current?.row.querySelector<HTMLElement>(`button[aria-label="${from.current.button}"]`) ?? from.current?.row);
  const branch = (m: Message) => m.id && !root && !m.thread ? chatPath(m.room, undefined, m.id) : undefined;
  const mine = (m: Message, sign: string) => !!team?.memberId && !!m.reactions[sign]?.includes(team.memberId);
  const who = (m: Message, sign: string) => m.reactions[sign]?.map(name).join(', ');
  const open = (m: Message, event: MouseEvent<HTMLElement>) => {
    from.current = {row: event.currentTarget.closest('article')!, button: event.currentTarget.ariaLabel ?? 'Message actions'};
    ask({message: m, x: event.clientX, y: event.clientY});
  };
  // What is done most with a message has a sign over it; its menu names all of it.
  const often = (m: Message) => { const path = branch(m); return [
    !root && {label: 'Reply', icon: <HugeiconsIcon icon={ReplyIcon} size={18}/>, run: () => actions.current.reply(m)},
    path && {label: 'Reply in thread', icon: <MessagesSquare size={17}/>, run: () => navigate(path)},
    {label: m.saved ? 'Remove from saved' : 'Save message', icon: <HugeiconsIcon icon={Bookmark01Icon} size={18} fill={m.saved ? 'currentColor' : 'none'}/>, run: () => actions.current.save(m), pressed: m.saved},
  ].filter(one => !!one); };
  const row = (m: Message, sheet: boolean) => <div role="group" aria-label="Reactions" className="o-chat-signs" onKeyDown={sheet ? undefined : along}>
    {Object.entries(emoji).map(([sign, label]) => {
      const shown = {'aria-label': label, 'aria-pressed': mine(m, sign), onClick: () => { ask(undefined); actions.current.react(m, sign); }};
      return sheet ? <button key={sign} type="button" {...shown}>{sign}</button> : <Menu.Item key={sign} nativeButton render={<button type="button"/>} label={label} {...shown}>{sign}</Menu.Item>;
    })}
    {sheet && <div>{Object.keys(emoji).map(sign => who(m, sign) && <p key={sign}><span>{sign}</span>{who(m, sign)}</p>)}</div>}</div>;
  const lines = (m: Message, sheet = false) => <>
    {!!m.id && <>{row(m, sheet)}{often(m).map(({label, icon, run}) => <Act key={label} icon={icon} label={label} run={run}/>)}<Line/></>}
    {m.failed && <Act icon="refresh" label="Send again" run={() => actions.current.retry(m)}/>}
    {m.text && <Act icon="copy" label="Copy text" run={() => actions.current.copy(m)}/>}
    {!!m.id && <Act icon="link" label="Copy link" run={() => actions.current.link(m)}/>}
    {!!m.id && m.text && <Act icon="add" label="Create task" run={() => actions.current.create(m)}/>}
    {m.failed && <><Line/><Act danger icon="remove" label="Delete" run={() => actions.current.drop(m)}/></>}</>;
  // On a phone the two buttons that open more open the same sheet.
  const opens = (m: Message, label: string, icon: ReactNode) => <button type="button" className="o-act" aria-label={label}
    {...phone && {...opener, 'data-popup-open': isAsked(m) || undefined, onClick: (event: MouseEvent<HTMLElement>) => open(m, event)}}>{icon}</button>;
  const more = (m: Message) => { const button = opens(m, 'Message actions', <Glyph name="more"/>); return phone ? button :
    <Options label="Message actions" className="o-chat-do" position={still} trigger={button}>{lines(m)}</Options>; };
  const tools = (m: Message) => { const smile = opens(m, 'Add reaction', <HugeiconsIcon icon={SmilePlusIcon} size={18}/>); return <div className="o-chat-tools"><div role="group" aria-label="Quick actions">
    {phone ? <Tip label="Add reaction">{smile}</Tip> : <Options label="Reactions" tip="Add reaction" className="o-chat-do" position={still} trigger={smile}>{row(m, false)}</Options>}
    {/* The name of a button changes with what it did, and the button stays the one that has the focus. */}
    {often(m).map(({label, icon, run, pressed}, at) => <Tip key={at} label={label}><button type="button" className="o-act" aria-label={label} aria-pressed={pressed} onClick={run}>{icon}</button></Tip>)}
    {more(m)}
  </div></div>; };
  return <>{messages.map((m, index) => {
    const previous = messages[index - 1], date = new Date(m.createdAt), day = date.toDateString();
    const first = !previous || day !== new Date(previous.createdAt).toDateString(), unread = !!m.id && m.id === firstUnread;
    const joined = !first && !unread && previous.author === m.author && closeInTime(previous.createdAt, m.createdAt);
    const author = name(m.author), task = m.task && tasks.get(m.task), info = m.threadInfo, signs = Object.keys(emoji).filter(sign => m.reactions[sign]?.length);
    return <Fragment key={nameOf(m)}>
      {first && !root && (!m.thread || previous) && <div className="o-chat-date">{day === today.toDateString() ? 'Today' : day === yesterday.toDateString() ? 'Yesterday' : calendar.format(date)}</div>}
      {unread && <div className="o-chat-date" data-unread>New</div>}
      <MessageRow message={m} joined={joined} touch={touch} lit={isAsked(m)} ask={event => open(m, event)} tools={() => touch ? more(m) : tools(m)}>
        {!joined && <Initial name={author} scope={scope}/>}
        <div className="o-chat-words">
          <div className="o-chat-by"><b>{author}</b><time dateTime={m.createdAt} title={date.toLocaleString()}>{joined ? clock.format(date) : messageTime(m.createdAt, today)}</time></div>
          {m.replyTo && <button type="button" className="o-chat-quote" onClick={() => actions.current.jump(m)}>
            <HugeiconsIcon icon={ReplyIcon} size={15}/><span>{m.quote ? <><b>{name(m.quote.author)}</b>: {m.quote.text || 'Shared a task'}</> : 'Original message'}</span>
          </button>}
          {m.text && <div className="o-chat-text" dir="auto">{words(m, members)}</div>}
          {task ? <TaskCard item={task}/> : !m.text && <small>Task unavailable</small>}
          {!!signs.length && <div className="o-chat-reactions">{signs.map(sign =>
            <Tip key={sign} label={who(m, sign)}><button type="button" aria-label={`${sign}: ${who(m, sign)}`} aria-pressed={mine(m, sign)} onClick={event => { single(event); actions.current.react(m, sign); }}>{sign} <span>{m.reactions[sign].length}</span></button></Tip>)}</div>}
          {/* On its way a card has its way to a thread too, so nothing moves once it leads there. */}
          {!root && !m.thread && (info || task) && <a className="o-chat-branch" href={branch(m)} aria-current={beside === m.id || undefined}>
            {info ? <><span>{info.authors.map(id => <Initial key={id} name={name(id)} scope={scope}/>)}</span>
              <b>{replyCount(info.count)}</b>{!!info.unread && <b>{info.unread} new</b>}<time dateTime={info.lastAt}>{messageTime(info.lastAt, today)}</time></>
              : <><MessagesSquare size={15}/>Reply in thread</>}</a>}
          {m.failed && <div className="o-chat-unsent"><span role="alert">Not sent. {m.failed}</span>
            <button type="button" onClick={event => { single(event); actions.current.retry(m); }}>Send again</button><button type="button" onClick={event => { single(event); actions.current.drop(m); }}>Delete</button></div>}
        </div>
      </MessageRow>
    </Fragment>;
  })}
    <Options label={about ? `${name(about.author)}: ${about.text.slice(0, 200) || 'Shared a task'}` : ''} className="o-chat-do" state={[!!about, () => ask(undefined)]} popup={popup} finalFocus={phone ? undefined : () => !away()}
      position={{side: 'bottom', align: 'start', sideOffset: 2, alignOffset: 2, collisionAvoidance: {side: 'shift'}, anchor: asked && {getBoundingClientRect: () => DOMRect.fromRect(asked)}}}>{about && lines(about, phone)}</Options>
  </>;
});

// The reactions stand in a row: Left and Right go along them, Down and Up past them.
function along(event: KeyboardEvent<HTMLElement>) {
  const signs = [...event.currentTarget.querySelectorAll<HTMLElement>('button')], at = signs.indexOf(event.target as HTMLElement);
  const rest = [...event.currentTarget.closest('.menu')!.querySelectorAll<HTMLElement>('.option')];
  const to = {ArrowRight: signs[(at + 1) % signs.length], ArrowLeft: signs.at(at - 1), ArrowDown: rest[0], ArrowUp: rest.at(-1)}[event.key];
  if (!to) return;
  event.preventDefault();
  stop(event as Pressed);
  to.focus();
}

type ComposerProps = {
  room: Room; thread?: number; scope: string; draft: ChatDraft; change: (next: ChatDraft) => void;
  submit: (mentions: string[]) => void;
};

export function ChatComposer({room, thread, scope, draft, change, submit}: ComposerProps) {
  const {text, reply, task} = draft, input = useRef<HTMLTextAreaElement>(null);
  const tasks = useTasks(scope), attached = task && tasks.get(task);
  const choices = useMemo(() => [...tasks.values()].map(item => ({value: item.uuid, label: `${item.id} · ${item.title}`, icon: <Art item={item} size={20}/>})), [tasks]);
  const team = useProjects().workspace(scope), members = team?.members ?? [];
  const audience = members.filter(m => m.id !== team?.memberId && (!room.peer || m.id === room.peer));
  const [hint, suggest] = useState<{start: number; end: number; index: number}>(), list = useId();
  const term = hint ? text.slice(hint.start + 1, hint.end).toLowerCase() : '';
  const matches = hint ? audience.filter(m => m.name.toLowerCase().includes(term)) : [];
  const selected = hint && matches[hint.index];
  const tooLong = text.length > 10000, canSend = !tooLong && (task ? !!attached : !!text.trim());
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
    <button type="button" aria-label={key === 'task' ? 'Remove task' : 'Cancel reply'} className="o-act" onClick={event => { single(event); clear(key); }}><X size={15}/></button>
  </div>;
  return <form className="o-composer o-chat-compose" onSubmit={event => {
    event.preventDefault();
    if (!canSend) return;
    submit([...new Set([...tokens(text, audience)].flatMap(t => t.member ? [t.member] : []))]);
    // The button has nothing more to send, and the person goes on typing.
    if (document.activeElement?.matches('.o-send')) input.current!.focus({preventScroll: true});
  }}>
    {reply && preview('reply', <HugeiconsIcon icon={ReplyIcon} size={18}/>, <>{members.find(m => m.id === reply.author)?.name ?? 'Former member'}: {reply.text || 'Shared a task'}</>)}
    {task && preview('task', attached ? <Art item={attached} size={19}/> : <Glyph name="plan"/>, attached ? `${attached.id} · ${attached.title}` : 'Task unavailable')}
    {tooLong && <div role="alert">Messages can have up to 10,000 characters.</div>}
    <Options label="Share a task" tip="Share a task" className="o-choose o-chat-tasks" position={{side: 'top', align: 'start', sideOffset: 12}} finalFocus={input}
      field={{key: 'task', label: 'Task', text: '', empty: '', icon: null, find: true, value: task ?? '', set: value => change({...draft, task: value}), groups: [choices]}}
      trigger={<button type="button" className="o-act" aria-label="Share a task" disabled={!tasks.size}><Glyph name="plan" size={20}/></button>}/>
    <textarea className="o-chat-input" ref={input} rows={1} aria-label={label} placeholder={label + '…'} value={text} onFocus={atEnd}
      aria-autocomplete="list" aria-controls={selected ? list : undefined} aria-activedescendant={selected ? list + hint.index : undefined}
      onChange={event => {
        const {value, selectionStart: end} = event.currentTarget;
        const match = value.slice(0, end).match(/(?<![\p{L}\p{M}\p{N}_@])@[^@\s]*$/u);
        suggest(match ? {start: end - match[0].length, end, index: 0} : undefined);
        change({...draft, text: value});
      }} onBlur={() => suggest(undefined)} onSelect={({currentTarget: field}) => {
        if (hint && (field.selectionStart !== hint.end || field.selectionEnd !== hint.end)) suggest(undefined);
      }} onKeyDown={event => {
        if (event.nativeEvent.isComposing || event.keyCode === 229 || event.shiftKey) return;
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
    <Tip label="Mention someone"><button type="button" className="o-act" aria-label="Mention someone" disabled={!audience.length} onClick={event => { single(event); insert(); }}><HugeiconsIcon icon={AtSignIcon} size={19}/></button></Tip>
    <button type="submit" className="o-send" onMouseDown={event => event.preventDefault()} aria-label="Send message" disabled={!canSend}><ArrowUp size={19}/></button>
  </form>;
}
