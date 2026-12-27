// Rules and confirmations shared by the sidebar and the project list.
import { useLayoutEffect, useRef, useState } from 'react';
import { Plus } from 'lucide-react';
import { atEnd, Refused, useOneForm, useSend } from './controls';
import { useDesk } from './desk';
import { place, placePath, type Project, type Rule, type Workspace } from './model';
import { seat, useShelf, type Node } from './shelf';
import { navigate, organize } from './store';

// A personal project goes to Oner Cloud for its owner only; this computer keeps its copy hidden.
export function MoveProject({project, teams}: {project: Project; teams: [string, Workspace][]}) {
  const {stays} = useShelf(), {editing: scope, edit: choose, adder} = useOneForm();
  const cloud = teams.find(([id]) => scope === id)?.[1];
  if (!cloud) return <>{teams.map(([id, team]) => <button key={id} ref={adder} type="button" onClick={() => { if (!stays()) choose(id); }}>Move to {team.name}</button>)}</>;
  return <ConfirmMove project={project} cloud={cloud} close={() => choose(undefined)}/>;
}

function ConfirmMove({project, cloud, close}: {project: Project; cloud: Workspace; close: () => void}) {
  const {stays} = useShelf();
  const {busy, error, send} = useSend();
  return <form className="edit-project" onSubmit={event => {
    event.preventDefault();
    if (!stays()) void send(async () => {
      const {id} = await organize({action:'move', project:project.id, team:cloud.version});
      navigate(placePath({project:id!, tab:'today'}));
    });
  }}>
    <p>Only you will see it in {cloud.name}, and you can share it there later. Its records, comments and files move with it; labels,
      links to other projects, subtask links and original dates stay only in the copy on this computer, which stays as a backup.</p>
    <div className="actions"><button type="button" disabled={busy} onClick={close}>Cancel</button>
      <button type="submit" className="primary" disabled={busy}>{busy ? 'Moving…' : 'Move'}</button></div>
    <Refused error={error}/>
  </form>;
}

const RuleText = ({rule}: {rule: Rule}) => <>{rule.text}<small>{[!rule.mandatory && 'Advice', rule.roles?.join(', '), rule.when].filter(Boolean).join(' · ')}</small></>;

/** Rules for agents, the required ones first. With `save` each can be changed, and one added. */
export function Rules({rules, hint = '', save}: {rules: Record<string, Rule>; hint?: string; save?: (rules: Record<string, Rule | null>) => Promise<unknown>}) {
  const {editing, edit, adder} = useOneForm(), {stays} = useShelf();
  // One rule is written at a time, so another does not take the place of words that are not saved.
  const start = (key: string) => { if (editing === undefined || !stays()) edit(key); };
  const form = (key: string) => <EditRule key={key} rule={rules[key]} hint={hint} save={next => save!({[key]: next})} close={() => edit(undefined)}/>;
  return <>{Object.entries(rules).sort(([, a], [, b]) => Number(b.mandatory ?? false) - Number(a.mandatory ?? false)).map(([key, rule]) => save && editing === key ? form(key) :
      save ? <button key={key} type="button" className="rule" onClick={() => start(key)}><span><RuleText rule={rule}/></span></button> : <div key={key} className="rule"><RuleText rule={rule}/></div>)}
    {save && (editing !== undefined && !Object.hasOwn(rules, editing) ? form(editing) : <button ref={adder} type="button" className="o-none" onClick={() => start('r-' + crypto.randomUUID().slice(0, 8))}><Plus size={18}/>Add a rule</button>)}</>;
}

function EditRule({rule, hint, save, close}: {rule?: Rule; hint: string; save: (rule: Rule | null) => Promise<unknown>; close: () => void}) {
  const [text,setText] = useState(rule?.text ?? '');
  const [mandatory,setMandatory] = useState(rule?.mandatory ?? false);
  const [when,setWhen] = useState(rule?.when ?? '');
  const [was] = useState({text, mandatory, when});
  const {busy, error, send} = useSend(), {undoable} = useDesk();
  const put = (next: Rule | null) => void send(async () => { await save(next); if (rule && !next) undoable('Rule removed', () => save(rule)); close(); });
  return <form className="edit-project" data-dirty={text !== was.text || mandatory !== was.mandatory || when !== was.when ? '' : undefined} onSubmit={event => { event.preventDefault(); put({...rule, text: text.trim(), mandatory, when: when.trim() || undefined}); }}>
    <textarea aria-label="Rule" placeholder={hint} value={text} maxLength={10000} autoFocus onFocus={atEnd} readOnly={busy} onChange={event => setText(event.target.value)}/>
    <input aria-label="When it applies" placeholder="When it applies, optional" value={when} maxLength={1000} readOnly={busy} onChange={event => setWhen(event.target.value)}/>
    <label className="line"><input type="checkbox" checked={mandatory} disabled={busy} onChange={event => setMandatory(event.target.checked)}/>Required</label>
    <div className="actions">{rule && <button type="button" className="remove-image" disabled={busy} onClick={() => put(null)}>Remove</button>}
      <button type="button" disabled={busy} onClick={close}>Cancel</button>
      <button type="submit" className="primary" disabled={busy || !text.trim()}>{busy ? 'Saving…' : 'Save'}</button></div>
    <Refused error={error}/>
  </form>;
}

export function DeleteGroup({node, team, close}: {node: Node; team?: string; close: () => void}) {
  const {remove, isLeaving, stays} = useShelf();
  const {editing, edit, adder} = useOneForm(), form = useRef<HTMLFormElement>(null);
  const {busy, error, send} = useSend();
  // A refused group comes back with its settings, and the keyboard to this button, in sight once the card has its height.
  useLayoutEffect(() => { if (isLeaving(node.id)) requestAnimationFrame(() => adder.current?.scrollIntoView({block: 'nearest'})); }, []);
  if (!editing) return <button ref={adder} type="button" className="remove-image" autoFocus={isLeaving(node.id)} onClick={() => { if (!stays()) edit('delete'); }}>Delete group</button>;
  return <form ref={form} className="edit-project" onSubmit={event => { event.preventDefault(); if (!stays()) void send(async () => { await remove(node.id, form); close(); if (place.group === node.id) navigate('/'); if (document.activeElement === document.body) seat(...node.list.map(p => p.id))?.focus(); }); }}>
    <p>{node.list.some(p => p.teamGroup && p.teamGroup !== node.id) ? 'Its projects go back to where the team keeps them.' : 'Its projects go back to the list.'}
      {node.group!.personal ? ' The logo and description of the group are deleted.' : ` The logo, description and rules of the group are deleted${team ? ' for everyone in ' + team : ''}.`}</p>
    <div className="actions"><button type="button" disabled={busy} onClick={() => edit(undefined)}>Cancel</button>
      <button type="submit" className="primary" disabled={busy}>{busy ? 'Deleting…' : 'Delete'}</button></div>
    <Refused error={error}/>
  </form>;
}
