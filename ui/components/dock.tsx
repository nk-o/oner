// The input at the bottom, what it says back, and the actions for several picked records.
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { flushSync } from 'react-dom';
import { ArrowUp, MessageCircle, Plus, X } from 'lucide-react';
import { Menu } from '@base-ui/react/menu';
import { kinds, priorities } from '../project-model.mjs';
import { AgentLogo, AgentMenu, agentNames, Jobs, useAgent } from './agent';
import { CommentBox } from './card';
import { Picker, Tip } from './controls';
import { useDesk } from './desk';
import { useDraft } from './forms';
import { TypeMark, typeOf } from './list';
import { useShared } from './menu';
import { cap, choices, kept as keep, opened, place, recordKey, useProjects } from './model';
import { Initial, ProjectPicker } from './rows';
import { Status, statusOptions } from './status';
import { usePanel } from './store';

export function Toast() {
  const {toast, show} = useDesk();
  return <div className="o-toast" role={toast?.alert ? 'alert' : 'status'} data-alert={toast?.alert || undefined} hidden={!toast}>{toast && <><span>{toast.text}</span>
    {toast.href && <a href={toast.href} onClick={() => show(null)}>Open</a>}{toast.undo && <button type="button" onClick={toast.undo}>Undo</button>}
    {toast.alert && <button type="button" onClick={() => show(null)}>Close</button>}</>}</div>;
}

function Bulk() {
  const {items} = useProjects();
  const {chosen, clear, toNext, patch, set, family, isMe} = useDesk();
  const list = items.filter(i => chosen.has(recordKey(i)));
  const inside = family(list).length - list.length;
  const names = useShared(list);
  const pick = (key: string) => (value: string) => { void set(list, key, value); clear(); };
  return <div className="o-composer o-bulk" role="toolbar" aria-label="Change selected"><b>{list.length} selected{inside > 0 && <small> and {inside} open subtasks</small>}</b>
    <button type="button" className="o-chip" onClick={() => { void toNext(list); clear(); }}>Do next</button>
    <Picker label="Status" value="" missing="Status" options={statusOptions('Backlog')} separateAt="Backlog" icon={value => value && <Status value={value}/>} onChange={pick('status')}/>
    <Picker label="Priority" value="" missing="Priority" options={choices(priorities)} onChange={pick('priority')}/>
    {!!names.length && <Picker label="Assign" value="" missing="Assign" options={choices(names.toSorted((a, b) => Number(isMe(b)) - Number(isMe(a))))}
      icon={name => name && <Initial name={name} scope={list[0]?.scope}/>} onChange={pick('assignee')}/>}
    <button type="button" className="o-chip" data-danger onClick={() => { void patch(family(list), {status: 'Canceled'}, list.length + ' dropped'); clear(); }}>Drop</button>
    <button type="button" className="o-act" aria-label="Clear selection" onClick={clear}><X size={17}/></button></div>;
}

type Kept = [string, (next: string) => void];
// One input for both ways to add: the person's agent files what they type, or they pick the kind and the project here.
function Composer({agency, written, start, to: [to, setTo], mode: [mode, setMode]}: {agency: ReturnType<typeof useAgent>; written: RefObject<ReturnType<typeof useDraft>>; start: ReactNode; to: Kept; mode: Kept}) {
  const {projectFor, workspace, address, drafts} = useProjects();
  const {create, hold, addNotes, named, unprefixed, home, writable, show} = useDesk();
  const {draft, store, recovery} = written.current;
  const input = useRef<HTMLTextAreaElement>(null);
  const text = draft?.values.text ?? '', values = draft?.values ?? {};
  const agent = agency.name && agentNames[agency.name];
  const picked = values.mode ?? mode;
  const kind = kinds.includes(picked) ? picked : place.tab === 'documents' ? 'document' : 'task';
  const [title, ...lines] = unprefixed(text).trim().split('\n');
  const type = typeOf({kind, title});
  const target = writable.find(p => p.id === values.projectId) ?? (projectFor(place.project ?? '') ? home : named(text) ?? home);
  const team = workspace(target?.scope);
  // Text begun under one account is not sent as another.
  const stale = !!target?.scope && !!values.version && values.version !== team?.version;
  const note = !agent && to === 'note', unplaced = !agent && !note && !target;
  const edit = (next: Record<string, string>) => {
    const {tried, ...held} = values;
    const merged: Record<string, string> = {...(mode && {mode}), ...held, ...next};
    // Only the answer of a refused record may have been lost, so once changed it is another one.
    store(merged.text ? {values: {...merged, uuid: !tried && values.uuid || crypto.randomUUID(), ...(!values.version && team && {version: team.version})}} : null);
  };
  useLayoutEffect(() => {
    const field = input.current;
    if (!field) return;
    const fit = () => { field.style.height = 'auto'; field.style.height = Math.min(160, field.scrollHeight) + 'px'; };
    fit();
    const watch = new ResizeObserver(fit);
    watch.observe(field.parentElement!);
    return () => watch.disconnect();
  }, [text]);
  // The input is free for the next thought at once. Words that were not saved come back to it, or wait under
  // Recover a draft while something else is being written.
  function giveBack(words: Record<string, string>) {
    const kept: Record<string, string> = {...words, tried: '1'};
    if (!written.current.draft?.values.text) written.current.store({values: kept});
    else try { drafts.saveCopy(address(undefined, 'composer'), kept.uuid, {values: kept}); } catch {}
  }
  async function submit() {
    if (!text.trim()) return;
    if (agent) { agency.send(text.trim()); return store(null); }
    if (note) {
      store(null);
      if ((await addNotes([text.trim()])).length) giveBack(values);
      else show({text: 'Added to your notes'});
      return;
    }
    if (!target || stale) return;
    const kept = {...values, mode: kind, projectId: target.id};
    // Undo gives the words back wherever the input is by then, still bound for their project, unless something else is being written.
    const undone = () => { if (!written.current.draft?.values.text) written.current.store({values: {...kept, uuid: crypto.randomUUID()}}); };
    if (!place.project) keep('composer-project', target.id);
    store(null);
    setMode('');
    if (!await hold(address(undefined, 'composer'), kept, () =>
      create({uuid: values.uuid, title, description: lines.join('\n').trim(), project: target.id, kind, next: to === 'next'}, undone))) giveBack(kept);
  }
  return <>{recovery}
    {text && unplaced && <small className="o-ask" id="choose-project">Choose a project for this {kind}</small>}
    {text && stale && !agent && !note && <small className="o-ask" role="alert">The account changed. Copy your text and reload the page.</small>}
    <form className="o-composer" data-active={text ? '' : undefined} onSubmit={event => { event.preventDefault(); void submit(); }}>
      {start}
      {agent ? null : note ? <span className="o-type"><i className="o-dot"/></span> : <Menu.Root modal={false}><Menu.Trigger className="o-type" aria-label={'Kind: ' + cap(kind)}>
        {text || picked ? <TypeMark key={type} type={type} size={27}/> : <Plus size={19}/>}</Menu.Trigger>
        <Menu.Portal><Menu.Positioner className="overlay" align="start" side="top" sideOffset={12} collisionPadding={12}><Menu.Popup className="menu o-menu" finalFocus={input}>
          {kinds.map(name => <Menu.Item key={name} className="option" onClick={() => { setMode(name); edit({mode: name}); }}><TypeMark type={typeOf({kind: name, title: ''})} size={22}/>{cap(name)}</Menu.Item>)}
        </Menu.Popup></Menu.Positioner></Menu.Portal></Menu.Root>}
      <textarea ref={input} name="text" rows={1} aria-label={agent ? 'Tell ' + agent + ' what needs doing' : 'New record'}
        placeholder={agent ? 'Tell ' + agent + ' what needs doing…' : note ? 'Write yourself a note…' : 'Add ' + (kind === 'idea' ? 'an ' : 'a ') + kind + '…'} value={text}
        aria-describedby={text && unplaced ? 'choose-project' : undefined} onChange={event => edit({text: event.target.value})}
        onKeyDown={event => {
          if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); void submit(); }
          if (event.key === 'Escape') event.currentTarget.blur();
        }}/>
      {!agent && !note && <ProjectPicker value={target?.id ?? ''} onChange={projectId => edit({projectId, version: workspace(projectFor(projectId)?.scope)?.version ?? ''})}/>}
      {!agent && <Picker label="Add to" value={to} options={{backlog: place.tab === 'documents' ? 'Documents' : 'Backlog', next: 'Next', note: 'My notes'}} onChange={setTo}/>}
      <button type="submit" className="o-send" aria-label={agent ? 'Send' : 'Add'} disabled={!text.trim() || unplaced || stale && !agent && !note}><ArrowUp size={19}/></button>
    </form></>;
}

// On a record the input comments on it or adds something new.
function Turn({adding, turn, agent}: {adding: boolean; turn: (adding: boolean) => void; agent: ReturnType<typeof useAgent>['name']}) {
  const add = agent ? 'Tell ' + agentNames[agent] + ' what needs doing' : 'Add something new';
  const side = (label: string, to: boolean, icon: ReactNode) =>
    <Tip label={label}><button type="button" aria-label={label} aria-pressed={adding === to} onClick={() => turn(to)}>{icon}</button></Tip>;
  return <span className="o-turn" role="group" aria-label="What to write" data-adding={adding || undefined}>
    {side('Write a comment', false, <MessageCircle size={18}/>)}{side(add, true, agent ? <AgentLogo name={agent}/> : <Plus size={19}/>)}</span>;
}

export function Dock({toast}: {toast: boolean}) {
  const {chosen} = useDesk();
  const {project, item} = useProjects();
  const agency = useAgent();
  const page = usePanel(state => state.page), line = useRef<HTMLDivElement>(null);
  // A record opens on its own discussion; a switch to adding holds until another one opens.
  const [asked, ask] = useState('');
  const about = opened && item && !item.readOnly ? item : undefined, adding = !about || asked === page;
  function turn(adding: boolean) {
    // The field is there at once, so letters typed right after the switch land in it.
    flushSync(() => ask(adding ? page : ''));
    line.current?.querySelector('textarea')?.focus({preventScroll: true});
  }
  const keys = useRef<Record<string, () => void>>({});
  keys.current = {n: () => turn(true), ...(about && {c: () => turn(false)})};
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      const act = keys.current[event.key.toLowerCase()];
      if (!act || event.metaKey || event.ctrlKey || event.altKey || (event.target as Element).closest?.('input,textarea,[contenteditable],[role=dialog],.menu,.o-sorter')) return;
      event.preventDefault();
      act();
    };
    addEventListener('keydown', key);
    return () => removeEventListener('keydown', key);
  }, []);
  // An open record ends where the input, or the agent's cards above it, begins.
  useLayoutEffect(() => {
    const box = line.current!, watch = new ResizeObserver(() => box.closest<HTMLElement>('.o-main')!.style.setProperty('--dock', box.offsetHeight + 'px'));
    watch.observe(box);
    return () => watch.disconnect();
  }, []);
  // The draft outlives the input, which gives its place to the actions for picked rows.
  // Before 0.20 Today also opened at /projects?view=projects, which kept its own draft.
  const draft = useDraft(undefined, 'composer', project ?? {id: 'projects'}), written = useRef(draft);
  written.current = draft;
  // Where new words go, and a kind chosen before the first of them, outlive it too.
  const to = useState('backlog'), mode = useState('');
  // The input belongs to an open record; the actions for picked rows come back once it closes.
  const picked = !!chosen.size && !opened;
  const start = about ? <Turn adding={adding} turn={turn} agent={agency.name}/> : <AgentMenu agency={agency}/>;
  return <div className="o-dock">{toast && <Toast/>}<div ref={line}>{!picked && <Jobs agency={agency}/>}
    <div className="o-line">{picked ? <Bulk/> : adding ? <Composer agency={agency} written={written} start={start} to={to} mode={mode}/> : <CommentBox key={page} item={about} start={start}/>}</div></div></div>;
}
