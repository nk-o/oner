// The parts of a project's details edited beside the sidebar.
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { Refused, Tip, useSend } from './controls';
import { useDesk } from './desk';
import { placePath, useProjects, type Group, type Project, type Rule } from './model';
import { repositoryName } from '../project-model.mjs';
import { Tie } from './overview';
import { Mark } from './rows';
import { request } from './settings-api';
import { useShelf } from './shelf';

/** Whether this person may change what the project says, apart from the logo of Personal. */
export function useWritable(project: Project) {
  const {canMove} = useShelf();
  return project.scope ? !!project.shared && !project.readOnly && canMove(project.scope) : /^l-[a-f0-9]{12}$/.test(project.id);
}

export function useGroupWritable(group?: Group) {
  const {canMove} = useShelf();
  return !!group && !group.readOnly && canMove(group.scope) && (!group.scope || !!group.mine);
}

export function LinkedProject({to, note, edit}: {to: Project; note?: string; edit?: ReactNode}) {
  // A long note is read whole on the first hover. On touch it wraps instead.
  const [cut, setCut] = useState(false), row = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const text = row.current!.querySelector('a > span')!, measure = () => setCut(text.scrollHeight > text.clientHeight), size = new ResizeObserver(measure);
    measure();
    size.observe(text);
    return () => size.disconnect();
  }, [to.name, note]);
  return <Tip disabled={!cut} label={[to.name, note].filter(Boolean).join(' · ')}><div className="o-can" ref={row}>
    <Tie icon={<Mark id={to.id}/>} href={placePath({project: to.id, tab: 'today'})} note={note}>{to.name}</Tie>{edit}</div></Tip>;
}

export function Note({to, was, drop, save, close}: {to: Project; was: string; drop?: () => void; save: (note: string) => Promise<unknown>; close: () => void}) {
  const [note, set] = useState(was), {busy, error, send} = useSend();
  const dirty = busy || note.trim() !== was, unsaved = dirty ? '' : undefined;
  // A rejected or undone link leaves its form behind only if there are words to recover.
  useLayoutEffect(() => { if (!drop && !dirty) close(); }, [!!drop]);
  return <form className="o-write-link" data-dirty={unsaved} data-typed={unsaved} onSubmit={event => { event.preventDefault(); void send(async () => { if (!drop || dirty) await save(note.trim()); close(); }); }}>
    <div><Mark id={to.id}/><b>{to.name}</b><button type="button" className={drop ? 'o-drop' : undefined} disabled={busy} onClick={drop ?? close}>{drop ? 'Remove' : 'Cancel'}</button></div>
    <input autoFocus aria-label={'What ' + to.name + ' is for here'} placeholder="What it is for here, optional" maxLength={200} value={note} readOnly={busy} onChange={event => set(event.target.value)}
      onKeyDown={event => { if (event.key === 'Escape' && !dirty) { event.stopPropagation(); event.preventDefault(); close(); } }}/>
    <button type="submit" className="primary" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button><Refused error={error}/></form>;
}

type Said = {role?: string; amp?: string};
export type Repository = Said & {name: string; url?: string};
export type SaveRepository = (repos: Record<string, Said | null>, raw?: string) => Promise<unknown>;
export function EditRepository({repo, others, save, close}: {repo?: Repository; others: string[]; save: SaveRepository; close: () => void}) {
  // What it said as the form opened. Somebody else may change one line meanwhile, so only the lines changed here are sent.
  const [was] = useState({role: repo?.role ?? '', amp: repo?.amp ?? ''}), [name, setName] = useState(''), [role, setRole] = useState(was.role), [amp, setAmp] = useState(was.amp), {busy, error, send} = useSend(), {outdate} = useDesk(), {project} = useProjects();
  const dirty = !!name || role !== was.role || amp !== was.amp, unsaved = dirty ? '' : undefined;
  // Start opens Amp for a team's tasks only, and knows the repositories of GitHub.
  const starts = !!project?.scope && /^(www\.)?github\.com\//.test(repo?.name ?? repositoryName(name) ?? 'github.com/');
  const said: Said = {...(role.trim() !== was.role.trim() && {role: role.trim()}), ...(starts && amp.trim() !== was.amp && {amp: amp.trim()})};
  // Added once more, a repository would lose what is said about it.
  const put = (value: Said | null) => void send(async () => {
    const typed = repo?.name ?? repositoryName(name) ?? name.trim();
    if (!repo && others.includes(typed)) throw new Error('This project already has this repository.');
    // Undo of its removal would put back what was said about it before.
    await outdate(project!.id + ' ' + typed, () => save({[typed]: value}, repo ? undefined : name.trim()));
    close();
  });
  const escape = (event: React.KeyboardEvent) => { if (event.key === 'Escape' && !dirty) { event.stopPropagation(); event.preventDefault(); close(); } };
  return <form className="edit-project" data-dirty={unsaved} data-typed={unsaved} onKeyDown={escape} onSubmit={event => { event.preventDefault(); if (repo && !Object.keys(said).length) close(); else put(said); }}>
    {!repo && <input autoFocus aria-label="Repository" placeholder="github.com/owner/name" maxLength={300} value={name} readOnly={busy} onChange={event => setName(event.target.value)}/>}
    <input autoFocus={!!repo} aria-label="What it holds" placeholder="What it holds, optional" maxLength={100} value={role} readOnly={busy} onChange={event => setRole(event.target.value)}/>
    {project?.scope && (starts || !repo) && <label className="o-in-amp"><span>Project in Amp</span>
      <input placeholder={starts ? 'acme/website, optional' : 'Only for GitHub'} maxLength={200} value={starts ? amp : ''} disabled={!starts} readOnly={busy} onChange={event => setAmp(event.target.value)}/></label>}
    <div className="actions">{repo && <button type="button" className="remove-image" disabled={busy} onClick={() => put(null)}>Remove</button>}<button type="button" disabled={busy} onClick={close}>Cancel</button>
      <button type="submit" className="primary" disabled={busy || !repo && !name.trim()}>{busy ? 'Saving…' : 'Save'}</button></div>
    <Refused error={error}/></form>;
}

export type Guidance = {rules: (Rule & {key: string})[]; repos: {repo: string; role: string; amp?: string}[]; tasks: {goal: string; repo: string; status: string; next?: string}[]};
// What was read stays for this visit, so the sidebar stands at once when a person comes back to the project. It is kept apart from the sidebar, because an Undo may be pressed once that has gone or stands anew.
const known = new Map<string, Guidance & {turn: number} | null | undefined>(), turns = new Map<string, number>(), watchers = new Set<() => void>();
const watch = (tell: () => void) => { watchers.add(tell); return () => { watchers.delete(tell); }; };
// After a write the old values cannot be edited again, even if a delayed read brings them back.
const invalidated = new Map<string, number>();
async function read(id: string, changed = false) {
  const turn = (turns.get(id) ?? 0) + 1, keep = (data?: Guidance & {turn: number} | null) => { known.set(id, data); for (const tell of watchers) tell(); };
  turns.set(id, turn);
  if (changed && known.get(id)) invalidated.set(id, turn);
  if (known.get(id) === null && !invalidated.has(id)) keep();
  const data = await request<Guidance>('workspace?' + new URLSearchParams({project: id.split(':').at(-1)!})).catch(() => null), was = known.get(id);
  const floor = invalidated.get(id) ?? 0;
  if (data ? turn >= floor && turn > (was?.turn ?? 0) : (!was || was.turn < floor) && turn === turns.get(id)) keep(data && {...data, turn});
  return data;
}
/** What a team project says to agents, read anew each time its details open; null when it could not be read. */
export function useGuidance(project: Project) {
  const guidance = useSyncExternalStore(watch, () => known.get(project.id)), load = (changed?: boolean) => read(project.id, changed);
  useEffect(() => { if (project.scope) void load(); }, [project.id]);
  return {guidance, load};
}
