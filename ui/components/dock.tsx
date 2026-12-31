// The input at the bottom, what it says back, and the actions for several picked records.
import { useEffect, useLayoutEffect, useReducer, useRef, useState, type ReactNode, type RefObject } from 'react';
import { flushSync } from 'react-dom';
import { ArrowUp, MessageCircle, Plus, X } from 'lucide-react';
import { isDocument, kinds } from '../project-model.mjs';
import { AgentLogo, AgentMenu, agentNames, Jobs, useAgent } from './agent';
import { CommentBox } from './card';
import { Act, Chip, Destination, letterOf, Options } from './choose';
import { atEnd, leave, overlaid, sending, single, stillMine, Tip, useHeight, type Marks } from './controls';
import { paper, useDesk } from './desk';
import { useDraft } from './forms';
import { useFields } from './fields';
import { Glyph } from './glyphs';
import { cap, kept as keep, opened, place, recordKey, useProjects, type RecordItem } from './model';
import { Kind, Private, ProjectPicker } from './rows';
import { ConnectAmp, useAgentBox } from './run';
import { useStartAll } from './start';
import { usePanel } from './store';
import { useView } from './view';

export function Toast() {
  const desk = useDesk();
  if (!desk) return null;
  const {toast, show, pause, resume} = desk;
  return <div className="o-toast" role={toast?.alert ? 'alert' : 'status'} data-alert={toast?.alert || undefined} hidden={!toast}
    onMouseEnter={pause} onMouseLeave={resume} onFocus={pause} onBlur={resume} onClickCapture={event => single(event)}>{toast && <><span>{toast.text}</span>
    {toast.connect ? <ConnectAmp/> : toast.href && <a href={toast.href} onClick={() => show(null)}>Open</a>}{toast.undo && <button type="button" onClick={toast.undo}>Undo</button>}
    {toast.redo && <button type="button" onClick={toast.redo}>Redo</button>}
    {toast.alert && <button type="button" onClick={() => show(null)}>Close</button>}</>}</div>;
}

function Bulk({list}: {list: RecordItem[]}) {
  const {clear, toNext, patch, set, family, canQueue} = useDesk();
  const ready = list.filter(canQueue), start = useStartAll(list);
  const inside = family(list).length - list.length;
  const fields = useFields(list, clear), papers = list.some(paper), one = list.every(i => i.scope === list[0].scope);
  return <div className="o-composer o-bulk" role="toolbar" aria-label="Change selected"><b>{list.length} selected{inside > 0 && <small> and {inside} open subtasks</small>}</b>
    {!papers && <><button type="button" className="o-chip" onClick={() => { void set(list, 'status', 'Done'); clear(); }}><Glyph name="done" size={17}/>Done</button>
      {!!ready.length && <button type="button" className="o-chip" onClick={() => { void toNext(ready); clear(); }}><Glyph name="up" size={17}/>Do next</button>}
      {start && <Tip label={start.label}><button type="button" className="o-chip" data-starts="" aria-label={start.label} onClick={() => { start.run(); clear(); }}><Glyph name="prompt" size={17}/>Start</button></Tip>}</>}
    {[fields.status, fields.priority, fields.assignee].map(field => <Chip key={field.key} field={{...field, text: field.label}} name={field.label + ' of the picked'}/>)}
    {one && <Chip field={{...fields.project, text: 'Project'}} name="Project of the picked"/>}
    {fields.about && <Chip field={{...fields.about, text: 'Part'}} name="Part of the picked"/>}
    {!papers && <Tip label="Drop"><button type="button" className="o-act" data-danger aria-label="Drop" onClick={() => { void patch(family(list), {status: 'Canceled'}, list.length + ' dropped'); clear(); }}><Glyph name="drop"/></button></Tip>}
    <button type="button" className="o-act" aria-label="Clear selection" onClick={clear}><X size={17}/></button></div>;
}

type Kept = [string, (next: string) => void];
// One input for both ways to add: the person's agent files what they type, or they pick the kind and the project here.
function Composer({agency, written, marked, start, to: [to, setTo], mode: [mode, setMode]}: {agency: ReturnType<typeof useAgent>; written: RefObject<ReturnType<typeof useDraft>>; marked: RefObject<Marks>; start: ReactNode; to: Kept; mode: Kept}) {
  const {projectFor, workspace, address, drafts, part} = useProjects();
  const {create, hold, addNotes, named, unprefixed, home, writable} = useDesk();
  const {draft, store, recovery} = written.current;
  const input = useRef<HTMLTextAreaElement>(null);
  const text = draft?.values.text ?? '', values = draft?.values ?? {};
  // Words that were private when they were sent stay with the person, who sees where they go.
  const mine = values.visibleTo === 'me';
  const agent = values.destination !== 'note' && !mine && agency.name && agentNames[agency.name];
  const picked = values.mode ?? mode;
  const {only} = useView(), shown = !opened && !text && !picked && kinds.includes(only) ? only : '';
  const kind = kinds.includes(picked) ? picked : shown || (place.tab === 'documents' ? 'document' : 'task');
  const [title, ...lines] = unprefixed(text).trim().split('\n');
  const target = writable.find(p => p.id === values.projectId) ?? (projectFor(place.project ?? '') ? home : named(text) ?? home);
  const team = workspace(target?.scope);
  const on = !opened && target?.id === place.project && !isDocument(kind) ? part : undefined;
  // Text begun under one account is not sent as another.
  const stale = !!target?.scope && !!values.version && values.version !== team?.version;
  const destination = values.destination ?? to;
  const note = !agent && destination === 'note', unplaced = !agent && !note && !target;
  const edit = (next: Record<string, string>) => {
    const {tried, ...held} = values;
    const merged: Record<string, string> = {...(!agent && {destination}), ...(mode && {mode}), ...held, ...next};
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
    leave(marked.current, text, mine);
    if (agent) { agency.send(text.trim()); return store(null); }
    if (note) {
      store(null);
      if ((await addNotes([text.trim()])).length) giveBack(values);
      return;
    }
    if (!target || stale) return;
    const kept = {...values, mode: kind, projectId: target.id};
    // Undo gives the words back wherever the input is by then, still bound for their project, unless something else is being written.
    const recovered = {...kept, uuid: crypto.randomUUID()};
    const undone = (undo: boolean) => {
      if (undo && !written.current.draft?.values.text) written.current.store({values: recovered});
      if (!undo && written.current.draft?.values === recovered) written.current.store(null);
    };
    if (!place.project) keep('composer-project', target.id);
    store(null);
    setMode('');
    if (!await hold(address(undefined, 'composer'), kept, () =>
      create({uuid: values.uuid, title, description: lines.join('\n').trim(), project: target.id, kind, parts: on && [on.id], next: destination === 'next', visibleTo: mine ? 'me' : undefined}, undone))) giveBack(kept);
  }
  return <>{recovery}
    {text && unplaced && <small className="o-ask" id="choose-project">Choose a project for this {kind}</small>}
    {text && stale && !agent && !note && <small className="o-ask" role="alert">The account changed. Copy your text and reload the page.</small>}
    <form className="o-composer" data-active={text ? '' : undefined} onSubmit={event => { event.preventDefault(); void submit(); }}>
      {start}
      {agent ? null : note ? <span className="o-type"><i className="o-dot"/></span> : <Options label="Type" position={{align: 'start', side: 'top', sideOffset: 12}} finalFocus={input}
        trigger={<button type="button" className="o-type" aria-label={'Kind: ' + cap(kind)}>{text || picked ? <Kind key={kind} kind={kind} size={27}/> : <Plus size={19}/>}</button>}>
          {kinds.map(name => <Act key={name} icon={<Kind kind={name} size={22}/>} label={cap(name)} run={() => { setMode(name); edit({mode: name}); }}/>)}
        </Options>}
      <textarea ref={input} name="text" rows={1} aria-label={agent ? 'Tell ' + agent + ' what needs doing' : 'New record'}
        placeholder={agent ? 'Tell ' + agent + ' what needs doing…' : note ? 'Write yourself a note…' : 'Add ' + (kind === 'idea' ? 'an ' : 'a ') + kind + '…'} value={text}
        aria-describedby={text && unplaced ? 'choose-project' : undefined} onFocus={atEnd} onChange={event => {
          leave(marked.current, text, mine);
          const still = stillMine(marked.current, event, mine);
          edit({...(shown && {mode: shown}), ...(still !== mine && {visibleTo: still ? 'me' : ''}), text: event.target.value});
        }}
        onKeyDown={event => {
          if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); void submit(); }
          if (event.key === 'Escape') event.currentTarget.blur();
        }}/>
      {mine && !note && <Private/>}
      {!agent && !note && <ProjectPicker value={target?.id ?? ''} onChange={projectId => edit({projectId, version: workspace(projectFor(projectId)?.scope)?.version ?? ''})}/>}
      {agent && on && <span className="s-destination">{on.name}</span>}
      {!agent && <Destination creating={isDocument(kind) ? 'Documents' : 'Backlog'} part={on?.name} value={destination} onChange={destination => { setTo(destination); edit({destination}); }}/>}
      <button type="submit" className="o-send" aria-label={agent ? 'Send' : 'Add'} disabled={!text.trim() || unplaced || stale && !agent && !note}><ArrowUp size={19}/></button>
    </form></>;
}

// On a record the input comments on it or adds something new.
function Turn({adding, turn, agent, talk}: {adding: boolean; turn: (adding: boolean) => void; agent: ReturnType<typeof useAgent>['name']; talk?: string}) {
  const add = agent ? 'Tell ' + agentNames[agent] + ' what needs doing' : 'Add something new';
  const side = (label: string, to: boolean, icon: ReactNode) =>
    <Tip label={label}><button type="button" aria-label={label} aria-pressed={adding === to} onClick={() => turn(to)}>{icon}</button></Tip>;
  return <span className="o-turn" role="group" aria-label="What to write" data-adding={adding || undefined}>
    {side(talk ? 'Message ' + talk : 'Write a comment', false, <MessageCircle size={18}/>)}{side(add, true, agent ? <AgentLogo name={agent}/> : <Plus size={19}/>)}</span>;
}

export function Dock({toast}: {toast: boolean}) {
  const {chosen, canEdit} = useDesk();
  const {project, item, items} = useProjects();
  const agency = useAgent();
  const page = usePanel(state => state.page), box = useRef<HTMLDivElement>(null), line = useRef<HTMLDivElement>(null);
  // A record opens on its own discussion; a switch to adding holds until another one opens.
  const [asked, ask] = useState('');
  const about = opened && item && !item.readOnly ? item : undefined, talk = useAgentBox(about), here = page + (talk ? ' agent ' + talk.account : ''), adding = !about || asked === here;
  function turn(adding: boolean) {
    // The field is there at once, so letters typed right after the switch land in it.
    flushSync(() => ask(adding ? here : ''));
    line.current?.querySelector('textarea')?.focus({preventScroll: true});
  }
  const keys = useRef<Record<string, () => void>>({});
  keys.current = {n: () => turn(true), ...(about && {c: () => turn(false)})};
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      const act = keys.current[letterOf(event)];
      if (!act || event.metaKey || event.ctrlKey || event.altKey || sending() || overlaid() || document.querySelector('.o-dim,[data-chatting]') || (event.target as Element).closest?.('input,textarea,[contenteditable],[role=dialog],.menu,.o-sorter')) return;
      event.preventDefault();
      act();
    };
    addEventListener('keydown', key);
    return () => removeEventListener('keydown', key);
  }, []);
  // An open record ends where the input, or the agent's cards above it, begins. A message stands over them, and the reason of a refusal over that.
  useHeight('--dock', line);
  useHeight('--stack', box);
  // The draft outlives the input, which gives its place to the actions for picked rows.
  // Before 0.20 Today also opened at /projects?view=projects, which kept its own draft.
  const draft = useDraft(undefined, 'composer', project ?? {id: 'projects'}), written = useRef(draft);
  written.current = draft;
  // A record that goes may leave its words for the input, such as a subtask that was not saved. They are there only after this render.
  const [, look] = useReducer(n => n + 1, 0);
  useEffect(look, [page]);
  // Where new words go, and a kind chosen before the first of them, outlive it too.
  const to = useState('backlog'), mode = useState('');
  // What the input held, also before an agent was picked for the words in it now.
  const marked = useRef<Marks>(new Map());
  // The input belongs to an open record; the actions for picked rows come back once it closes.
  const picked = chosen.size && !opened ? items.filter(i => chosen.has(recordKey(i)) && canEdit(i)) : [];
  // A preference, also one changed in another tab, must not redirect a note or private words to an agent. Only a pick made for them does.
  const own = (draft.draft?.values.destination === 'note' || draft.draft?.values.visibleTo === 'me') && draft.draft;
  const start = about ? <Turn adding={adding} turn={turn} talk={talk?.name} agent={own ? undefined : agency.name}/> :
    <AgentMenu agency={own ? {...agency, name: undefined, choose: name => {
      if (name) draft.store({values: {...own.values, destination: 'backlog', visibleTo: ''}});
      agency.choose(name);
    }} : agency}/>;
  return <div ref={box} className="o-dock">{toast && <Toast/>}<div ref={line}>{!picked.length && <Jobs agency={agency}/>}
    <div className="o-line">{picked.length ? <Bulk list={picked}/> : adding ? <Composer agency={agency} written={written} marked={marked} start={start} to={to} mode={mode}/> : <CommentBox key={here} item={about!} start={start} agent={talk}/>}</div></div></div>;
}
