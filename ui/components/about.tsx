// The parts of a project's details edited beside the sidebar.
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Refused, Tip, useSend } from './controls';
import { useDesk } from './desk';
import { placePath, type Group, type Project, type Rule } from './model';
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

export function Note({to, was, drop, save, close}: {to: Project; was: string; drop: () => void; save: (note: string) => Promise<unknown>; close: () => void}) {
  const [note, set] = useState(was), {busy, error, send} = useSend();
  return <form className="o-write-link" data-dirty={note.trim() !== was ? '' : undefined} onSubmit={event => { event.preventDefault(); void send(async () => { if (note.trim() !== was) await save(note.trim()); close(); }); }}>
    <div><Mark id={to.id}/><b>{to.name}</b><button type="button" className="o-drop" disabled={busy} onClick={drop}>Remove</button></div>
    <input autoFocus aria-label={'What ' + to.name + ' is for here'} placeholder="What it is for here, optional" maxLength={200} value={note} onChange={event => set(event.target.value)}
      onKeyDown={event => { if (event.key === 'Escape' && note.trim() === was) { event.stopPropagation(); event.preventDefault(); close(); } }}/>
    <button type="submit" className="primary" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button><Refused error={error}/></form>;
}

export type Repository = {name: string; role?: string; url?: string};
export type SaveRepository = (repos: Record<string, {role?: string} | null>) => Promise<unknown>;
export function EditRepository({repo, others, save, close}: {repo?: Repository; others: string[]; save: SaveRepository; close: () => void}) {
  const [name, setName] = useState(''), [role, setRole] = useState(repo?.role ?? ''), {busy, error, send} = useSend(), {undoable} = useDesk(), dirty = !!name || role !== (repo?.role ?? '');
  // Added once more, a repository would lose what is said about it.
  const put = (value: {role?: string} | null) => void send(async () => {
    if (!repo && others.includes(repositoryName(name) ?? '')) throw new Error('This project already has this repository.');
    await save({[repo?.name ?? name.trim()]: value});
    if (repo && !value) undoable('Repository removed', () => save({[repo.name]: {role: repo.role ?? ''}}));
    close();
  });
  const escape = (event: React.KeyboardEvent) => { if (event.key === 'Escape' && !dirty) { event.stopPropagation(); event.preventDefault(); close(); } };
  return <form className="edit-project" data-dirty={dirty ? '' : undefined} onKeyDown={escape} onSubmit={event => { event.preventDefault(); put(repo || role.trim() ? {role: role.trim()} : {}); }}>
    {!repo && <input autoFocus aria-label="Repository" placeholder="github.com/owner/name" maxLength={300} value={name} onChange={event => setName(event.target.value)}/>}
    <input autoFocus={!!repo} aria-label="What it holds" placeholder="What it holds, optional" maxLength={100} value={role} onChange={event => setRole(event.target.value)}/>
    <div className="actions">{repo && <button type="button" className="remove-image" disabled={busy} onClick={() => put(null)}>Remove</button>}<button type="button" disabled={busy} onClick={close}>Cancel</button>
      <button type="submit" className="primary" disabled={busy || !repo && !name.trim()}>{busy ? 'Saving…' : 'Save'}</button></div>
    <Refused error={error}/></form>;
}

type Guidance = {rules: (Rule & {key: string})[]; repos: {repo: string; role: string}[]; tasks: {goal: string; repo: string; status: string; next?: string}[]};
// What was read stays for this visit, so the sidebar stands at once when a person comes back to the project.
const known = new Map<string, Guidance>();
/** What a team project says to agents, read anew each time its details open; null when it could not be read. */
export function useGuidance(project: Project) {
  const [guidance, set] = useState<Guidance | null | undefined>(known.get(project.id)), latest = useRef(0);
  const load = async () => {
    const read = ++latest.current;
    const data = await request<Guidance>('workspace?' + new URLSearchParams({project: project.id.split(':').at(-1)!})).catch(() => null);
    if (read !== latest.current) return;
    if (data) known.set(project.id, data);
    set(data ?? known.get(project.id) ?? null);
  };
  useEffect(() => { if (project.scope) void load(); }, [project.id]);
  return {guidance, load};
}
