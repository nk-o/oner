import { useContext, useState } from 'react';
import { Forward, Hash } from 'lucide-react';
import { ChatContext, chatPath, draftKey, readDraft, roomLabel, useChat, writeDraft, type Message, type Room } from './chat-data';
import { Picker, Pop, Refused, useSend } from './controls';
import { useDesk } from './desk';
import { useProjects, type Comment, type RecordItem } from './model';
import { Initial, Mark } from './rows';
import { navigate } from './store';

/** Forwarding prepares an editable draft. It never posts the comment or replaces an existing draft. */
export function ShareToChat({item, comment}: {item: RecordItem; comment?: Comment}) {
  const chat = useContext(ChatContext), {projectFor} = useProjects(), {show} = useDesk();
  if (!chat || item.scope !== chat.scope || item.visibleTo !== null || projectFor(item.project)?.members !== null || comment?.agentActivity) return null;
  const {rooms, version, scope} = chat;
  function prepare(room: Room) {
    const key = draftKey(version, room.id), draft = readDraft(key);
    if (draft.task || draft.text || draft.reply) return show({text: `Finish your draft in ${roomLabel(room)} first.`, href: chatPath(room.id)});
    try {
      writeDraft(key, {...draft, task: item.uuid, text: comment ? `${comment.author}: ${comment.body}` : ''});
      navigate(chatPath(room.id));
    } catch { show({alert: true, text: 'Could not save a draft in this browser.'}); }
  }
  const label = comment ? 'Share in chat' : 'Share task in chat';
  return <Pop label={label} tip={label} className="o-chat-share" trigger={<button type="button" className="o-act" aria-label={label}><Forward size={comment ? 16 : 19}/></button>}>
    {close => <><h3>Prepare a message in</h3>
      {rooms?.map(room => <button type="button" className="o-proj" key={room.id} onClick={() => { close(); prepare(room); }}>
        {room.peer ? <Initial name={room.name} scope={scope}/> : <Hash size={16}/>}<span>{room.name}</span></button>)}
      {!rooms && <small>{chat.error || 'Loading conversations…'}</small>}</>}
  </Pop>;
}

export function CreateFromMessage({message, room, thread, close}: {message: Message; room: Room; thread?: number; close: () => void}) {
  const {projects, cloudUrl} = useProjects(), {put, show} = useDesk(), {scope, version, call, refresh} = useChat();
  const available = projects.filter(p => p.scope === scope && p.members === null && !p.readOnly);
  const key = draftKey(version, room.id) + ':create:' + message.id;
  const [saved] = useState<{uuid: string; operation: string; title: string; project: string; created: boolean; thread?: number} | null>(() => {
    try { return JSON.parse(sessionStorage.getItem(key) ?? 'null'); } catch { return null; }
  });
  const [project, pick] = useState(saved?.project ?? available[0]?.id ?? '');
  // Projects are also visible to connected agents. Never copy a message into the title.
  const [title, edit] = useState(saved?.title ?? '');
  const [ids] = useState(() => saved ?? {uuid: crypto.randomUUID(), operation: crypto.randomUUID(), thread});
  const [created, setCreated] = useState(saved?.created ?? false), [sent, finish] = useState(false), {send, error, busy} = useSend();
  const target = available.find(p => p.id === project);
  async function create() {
    if (!created) {
      const description = room.peer ? '' : `[Original message](${cloudUrl || location.origin}${chatPath(room.id, message.id, message.thread)})`;
      // Either response can be lost. Retry both writes with the original identifiers.
      sessionStorage.setItem(key, JSON.stringify({...ids, title, project, created: false}));
      await put({uuid: ids.uuid, title: title.trim(), project, kind: 'task', description});
      setCreated(true);
      sessionStorage.setItem(key, JSON.stringify({...ids, title, project, created: true}));
    }
    await call({action: 'send', room: room.id, thread: ids.thread, operation: ids.operation, text: '', task: ids.uuid, replyTo: message.id === ids.thread ? undefined : message.id});
    sessionStorage.removeItem(key);
    void refresh();
    finish(true);
    close();
    show({text: 'Task created', href: '/task/' + ids.uuid});
  }
  const dirty = !created && title.trim() ? '' : undefined;
  return <form className="o-chat-form" data-busy={busy || undefined} data-dirty={dirty} data-typed={dirty} onSubmit={event => { event.preventDefault(); void send(create); }}>
    <h2>Create task</h2>
    {!available.length ? <p>No projects shared with the whole team.</p> : <>
      <input aria-label="Task title" placeholder="Task title" data-first={created ? undefined : ''} value={title} required maxLength={500} disabled={busy || created} onChange={e => edit(e.target.value)}/>
      <div inert={busy || created}><Picker label="Project" value={project} options={Object.fromEntries(available.map(p => [p.id,p.name]))} onChange={pick} searchable icon={id => <Mark id={id}/>}/></div>
      <p>{created ? `Task created. ${busy || sent ? 'Sending' : 'Retry sending'} the link to ${ids.thread ? 'the thread' : roomLabel(room)}.` : room.peer ? 'Everyone on the team can see the task. Your private message stays here.' : `The team will see the task and its link to ${roomLabel(room)}.`}</p>
    </>}
    <Refused error={error}/>
    <div className="actions">
      {created && <button type="button" disabled={busy} onClick={() => { sessionStorage.removeItem(key); close(); }}>Discard link</button>}
      <button type="button" onClick={() => { if (!created) sessionStorage.removeItem(key); close(); }} disabled={busy}>{created ? 'Close' : 'Cancel'}</button>
      {!!available.length && <button type="submit" className="primary" disabled={busy || !title.trim() || !target}>{created ? 'Retry sharing' : 'Create and share'}</button>}</div>
  </form>;
}
