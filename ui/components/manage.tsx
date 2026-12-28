// What is rarely changed about a project or a group: its logo, name and purpose, and who sees it. It takes the place of what the sidebar says about it.
import { useRef, useState, type FormEvent } from 'react';
import { flushSync } from 'react-dom';
import { ArrowLeft, Check, Plus } from 'lucide-react';
import { ruling } from '../project-model.mjs';
import { atEnd, Picker, Refused, single, Tip, useSend } from './controls';
import { useDesk } from './desk';
import { Glyph, type GlyphName } from './glyphs';
import { LogoButton } from './images';
import { placePath, useProjects, type Project, type Workspace } from './model';
import { DeleteGroup, MoveProject, Rules } from './project';
import { Initial, Mark } from './rows';
import { Cover, useShelf, type Node } from './shelf';
import { navigate, organize } from './store';

function useTeams() {
  const {workspaces} = useProjects();
  return Object.entries(workspaces).filter(([, team]) => team.members && team.version && !team.readOnly);
}

/** Who may see a team project. The value lists the other members; the cloud always adds the writer. */
function Access({team, scope, value, set, busy}: {team: Workspace; scope?: string; value: string[] | null; set: (value: string[] | null) => void; busy: boolean}) {
  const [picking, pick] = useState(!!value?.length), mode = value === null ? 'everyone' : value.length || picking ? 'people' : 'me', rest = team.members!.filter(m => m.id !== team.memberId);
  const line = (key: string, label: string, icon: GlyphName, run: () => void) => <label key={key} className="o-line-fact"><input type="radio" name="access" className="sr-only" checked={mode === key} onChange={run}/><Glyph name={icon} size={20}/><span>{label}</span>{mode === key && <Check size={16}/>}</label>;
  return <section inert={busy}><h3>Who can see it</h3><div className="o-box" role="group" aria-label="Who can see it">
    {line('everyone', 'Everyone in ' + team.name, 'team', () => { pick(false); set(null); })}{line('me', 'Only me', 'lock', () => { pick(false); set([]); })}{line('people', 'People I choose', 'person', () => { pick(true); set(value ?? []); })}
    {mode === 'people' && rest.map(m => <label key={m.id} className="o-line-fact" data-inside><input type="checkbox" className="sr-only" checked={!!value?.includes(m.id)} onChange={event => set(event.target.checked ? [...value ?? [], m.id] : value!.filter(id => id !== m.id))}/>
      <Initial name={m.name} scope={scope}/><span>{m.name}</span>{value?.includes(m.id) && <Check size={16}/>}</label>)}</div></section>;
}

export function NewProject({done}: {done: () => void}) {
  const teams = useTeams(), {project, group} = useProjects(), {group: createGroup, stays} = useShelf(), {busy, error, send} = useSend();
  const [scope, choose] = useState(() => (teams.find(([scope]) => scope === (project ?? group)?.scope) ?? teams[0])?.[0]);
  const team = teams.find(([id]) => id === scope)?.[1];
  const [name, setName] = useState(''), [members, setMembers] = useState<string[] | null>([]);
  // The form closes and the page may change only once it holds no words.
  const close = () => { flushSync(() => setName('')); done(); };
  return <form className="o-managing" data-dirty={name ? '' : undefined} data-typed={name ? '' : undefined} onSubmit={event => {
    event.preventDefault();
    if (name.trim() && !stays(event.currentTarget)) void send(async () => {
      if (scope && !team) throw new Error('This workspace changed. Reopen to try again.');
      const {id} = await organize({action: 'project', name: name.trim(), ...(team && {team: team.version, members})});
      close();
      navigate(placePath({project: id!, tab: 'today'}));
    });
  }}>
    <section><h3><label htmlFor="o-new-name">New project name</label></h3><input autoFocus id="o-new-name" className="o-box" value={name} maxLength={200} required readOnly={busy} autoComplete="off" onChange={event => setName(event.target.value)}/></section>
    {teams.length > 1 && <section inert={busy}><h3>Workspace</h3><div className="o-box"><Picker label="Workspace" value={scope ?? ''} options={Object.fromEntries(teams.map(([id, team]) => [id, team.name]))} icon={() => <Glyph name="team"/>} onChange={next => { if (next !== scope) { choose(next); setMembers([]); } }}/></div></section>}
    {team && <Access key={scope} team={team} scope={scope} value={members} set={setMembers} busy={busy}/>}
    <button type="submit" className="primary" disabled={busy || !name.trim()}>{busy ? 'Creating…' : 'Create'}</button>
    {name && <button type="button" className="o-cancel" disabled={busy} onClick={close}>Cancel</button>}
    <Refused error={error}/>
    <button type="button" className="o-new-group" disabled={busy || !!scope && !team} onClick={event => {
      if (stays(event.currentTarget.form!)) return;
      single(event);
      close();
      createGroup([], scope);
    }}><Plus size={16}/>New group of projects</button>
  </form>;
}

function GroupAccess({node, team, writable}: {node: Node; team?: Workspace; writable: boolean}) {
  const group = node.group!, guests = node.list.filter(p => ruling(p) !== group.id).map(p => p.name);
  return <small className="o-location">{!team ? 'Only on this device' : group.personal ? 'Only you see it' + (team.owner === team.memberId ? ' until you set your order for the team, and then it can have rules' : '') :
    'Shared with everyone in ' + team.name + ' who sees a project in it' + (writable ? '' : `. Only ${team.members?.find(m => m.id === team.owner)?.name ?? 'its owner'} can change it`)}
    {!group.personal && !!(Object.keys(group.rules).length || group.description) && !!guests.length && <span>Not for {guests.join(', ')}: only you keep {guests.length === 1 ? 'it' : 'them'} here.</span>}</small>;
}

// Follow another person's changes until this field has words of our own. A save sends only those fields.
function useField<T>(current: T, same: (a: T, b: T) => boolean = Object.is) {
  const [draft, set] = useState<{was: T; value: T}>();
  const {was, value} = draft ?? {was: current, value: current};
  return {was, value, change: (value: T) => set(same(value, was) ? undefined : {was, value}), reset: () => set(undefined)};
}

export function Manage({project, node, writable, rail, telling, done}: {project?: Project; node?: Node; writable: boolean; rail?: boolean; telling?: boolean; done: () => void}) {
  const {workspace, workspaceLabel} = useProjects(), {amend, edit, stays, creating} = useShelf(), {show, toast} = useDesk(), {busy, error, send} = useSend();
  // Read once the save is over: an Undo that came meanwhile stays.
  const latest = useRef(toast);
  latest.current = toast;
  const teams = useTeams(), id = rail ? 'o-group-' : 'o-its-', group = node?.group, target = project ?? group!, team = workspace(target.scope);
  const shared = !!project && project.members !== undefined && !!team?.members && !team.readOnly;
  const name = useField(target.name), description = useField(target.description ?? ''), naming = rail && name.was === 'New group' && name.value === name.was;
  const members = useField(project?.members?.filter(id => id !== team?.memberId) ?? null, (a, b) => String(a && a.toSorted()) === String(b && b.toSorted()));
  const said = {...(name.value.trim() !== name.was && {name: name.value.trim()}), ...(description.value !== description.was && {description: description.value})};
  const told = Object.keys(said).length > 0, opened = shared && members.value !== members.was;
  const save = (event: FormEvent) => { event.preventDefault(); void send(async () => {
    if (told) {
      await (project ? amend(project, said, {before: {name: name.was, description: description.was}}) : edit(node!.id, said, rail));
      // If access is refused, retry only that change.
      name.reset();
      description.reset();
    }
    if (opened) {
      await organize({action: 'access', project: project.id, team: team.version, members: members.value});
      const notice = latest.current;
      if (told && notice?.undo && notice.about?.includes(project.id)) {
        show({...notice, text: `${notice.action}. Access changed separately and won’t be undone.`});
      } else if (!notice?.pending) show({text: 'Project access changed'});
    }
    if (!rail) done();
  }); };
  return <>{!rail && <header><Tip label="Back"><button type="button" className="o-round" autoFocus={!telling} aria-label="Back" onClick={() => { if (!stays()) done(); }}><ArrowLeft size={18}/></button></Tip></header>}
    <div className="o-ident"><span className="o-big">{project ? <Mark id={project.id}/> : <Cover node={node!}/>}</span>
      {!writable && <h2 className="o-ref">{target.name}</h2>}
      {(writable || project && !project.scope) && <LogoButton project={project} group={group} current={target.logo} name={target.name}/>}
      {!writable && target.description && <p>{target.description}</p>}
      {project && !shared && <small className="o-location">{!project.scope ? 'Edits and new records stay on this device.' : 'Shared with ' + (workspaceLabel(project.scope) ?? 'your team')}</small>}
    </div>
    {writable && <form className="o-managing" data-dirty={told || opened ? '' : undefined} data-editing={target.id}
      data-creating={rail && creating === target.id && said.description === undefined ? '' : undefined} onSubmit={save}>
      <section><h3><label htmlFor={id + 'name'}>{rail ? 'Group name' : 'Name'}</label></h3><input id={id + 'name'} className="o-box" value={name.value} maxLength={200} required readOnly={busy} autoComplete="off" autoFocus={naming} onFocus={event => { if (naming) event.target.select(); }} onChange={event => name.change(event.target.value)}/></section>
      <section><h3><label htmlFor={id + 'purpose'}>{project ? 'What it is for' : 'What these projects are for'}</label></h3><textarea id={id + 'purpose'} className="o-box" rows={3} value={description.value} maxLength={5000} readOnly={busy} autoFocus={telling} onFocus={atEnd} onChange={event => description.change(event.target.value)}/></section>
      {shared && <Access team={team} scope={target.scope} value={members.value} set={members.change} busy={busy}/>}
      <button type="submit" className="primary" disabled={busy || !name.value.trim() || !told && !opened}>{busy ? 'Saving…' : 'Save changes'}</button>
      {(told || opened) && <button type="button" className="o-cancel" disabled={busy} onClick={() => { if (!rail) done(); else { name.reset(); description.reset(); } }}>Cancel</button>}
      <Refused error={error}/></form>}
    {node && <GroupAccess node={node} team={team} writable={writable}/>}
    {rail && group && !group.personal && (writable || !!Object.keys(group.rules).length) && <section className="o-group-rules" data-editing={group.id}><h3>Rules for agents</h3>
      <Rules rules={group.rules} hint="What agents do in every project here" save={writable ? rules => edit(group.id, {rules}) : undefined}/></section>}
    {node && writable && <div className="o-ends"><DeleteGroup node={node} team={team?.name} close={done}/></div>}
    {project && !project.scope && (writable || project.id === 'personal') && !!teams.length && <div className="o-ends"><MoveProject project={project} teams={teams}/></div>}
  </>;
}
