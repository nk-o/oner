// A project's documents in their sections, which people and agents name, order and fill.
import { useEffect, useRef, type DragEvent } from 'react';
import { Ellipsis, Plus } from 'lucide-react';
import { Menu } from '@base-ui/react/menu';
import { useAway } from './controls';
import { Act } from './choose';
import { age, documentPositions, paper, useDesk, type Naming, type Replay } from './desk';
import { Calm, carried, carry, Fold, Row, Section, useBelow } from './list';
import { archived, place, placePath, recordKey, useProjects, type RecordItem, type Snapshot } from './model';
import { Mark } from './rows';
import { change, post } from './store';

// As the server of each document says: those nobody placed first, the latest changed on top.
const inOrder = (papers: RecordItem[]) => papers.toSorted((a, b) => Number(a.place != null) - Number(b.place != null) || (a.place ?? 0) - (b.place ?? 0));

// A document just moved to a new section names it before the server does.
const sectionsOf = ({projects, items}: Pick<Snapshot, 'projects' | 'items'>, id?: string) =>
  [...new Set([...projects.find(p => p.id === id)?.sections ?? [], ...items.flatMap(i => i.project === id && paper(i) && !archived(i) && i.groupTitle || [])])];

/** The sections of a project's documents and what a person does to them; none where the server does not keep them. */
export function useSections(id?: string) {
  const {items, projects, projectFor, workspace} = useProjects(), {writable, show, set, restore, arrange, writes, setNaming, track} = useDesk();
  const project = projectFor(id ?? ''), inside = items.filter(i => i.project === id && paper(i));
  const list = sectionsOf({projects, items}, id);
  const editable = !!project?.sections && writable.includes(project);
  // Under a new name a document keeps its place. Deleting a section clears it, even in the archive.
  const moved = (i: RecordItem, groupTitle?: string) => ({...i, groupTitle, ...(!groupTitle && i.place !== undefined && {place: null})});
  async function write(sections: string[], text: string, from?: string, to?: string, silent = false) {
    writes.current++;
    const membersOf = (items: RecordItem[], name?: string) => name ? items.filter(i => i.project === id && paper(i) && i.groupTitle === name) : [];
    let papers = membersOf(inside, from);
    const save = (sections: string[], prior: string[], members: RecordItem[], from?: string, to?: string) => post('/api/projects', {
      action: 'sections', project: id, sections, before: {sections: prior, documents: documentPositions(members)},
      renamed: from ? {[from]: to ?? null} : {}, ...(project!.scope && {team: workspace(project!.scope)!.version})});
    function replay(before: string[], after: string[], old?: string, name?: string): Replay {
      const places = new Map(papers.map(i => [recordKey(i), i.place ?? null]));
      // Only the documents that lost their section belong in it again, not everything under No section.
      let attempted = false, added = false;
      const back = !old && name && papers.length ? restore(papers.map(i => moved(i)), papers, async () => {
        if (!added) await save(after, before, []);
        added = true;
      }) : undefined;
      // A deleted section comes back in several writes. Don't show its contents until they are back.
      return {apply: back ? undefined : data => {
        const next = {...data, projects: data.projects.map(p => p.id === id ? {...p, sections: after} : p)};
        if (!old) return next;
        return {...next, items: data.items.map(i => i.project === id && paper(i) && i.groupTitle === old ? moved(i, name) : i)};
      }, async send(data) {
        // The server replaces the whole list and moves every document with the old name.
        const current = data.projects.find(p => p.id === id)?.sections;
        const members = membersOf(data.items, old);
        if (attempted && JSON.stringify(current) === JSON.stringify(after)) {
          if (!back) { attempted = false; return; }
          added = true;
        } else if (added || JSON.stringify(current) !== JSON.stringify(before) || old && (members.length !== papers.length ||
            members.some(i => !places.has(recordKey(i)) || !name && (i.place ?? null) !== places.get(recordKey(i))))) {
          throw Object.assign(new Error('Sections changed elsewhere. The newer changes were kept.'), {status: 409});
        }
        attempted = true;
        if (back) await back.send(data);
        else await save(after, before, members, old, name);
        attempted = added = false;
      }};
    }
    const undo = replay(sections, list, to, from), redo = replay(list, sections, from, to);
    const saving = change(redo.apply!, async data => {
      // A reorder shown just before the deletion may have failed in the meantime.
      if (from) {
        papers = membersOf(data.items, from);
        Object.assign(undo, replay(sections, list, to, from));
        Object.assign(redo, replay(list, sections, from, to));
      }
      await save(sections, list, papers, from, to);
    });
    track(text, saving, undo, redo, {wait: true, silent});
    try { await saving; return true; }
    catch (error) { show({text: (error as Error).message, alert: true}); }
  }
  /** Files documents in a section. A new one comes last and stays when they leave it. */
  function file(papers: RecordItem[], to: string) {
    const added = to && !list.includes(to) ? write([...list, to], to + ' added', undefined, to, !!papers.length) : undefined;
    if (papers.length) void set(papers, 'groupTitle', to);
    return added;
  }
  /** Takes the name a person wrote for a new section or for `from`, or says why not. */
  function name(naming: Naming, to: string) {
    const {from, papers = []} = naming;
    if (!to || to === from) return true;
    if (list.includes(to) && !papers.length) { show({text: 'There is already a section ' + to, alert: true}); return false; }
    const saving = from === undefined ? file(papers, to) : write(list.map(other => other === from ? to : other), 'Renamed to ' + to, from, to);
    // A refusal puts the words back on this page, never over a newer name.
    const mine = writes.current, page = document.querySelector('.o-page');
    void saving?.then(saved => {
      if (!saved && mine === writes.current && page?.isConnected) setNaming(now => now ?? {...naming, retry: to});
    });
    return true;
  }
  function remove(name: string) {
    const full = inside.some(i => i.groupTitle === name);
    void write(list.filter(other => other !== name), name + ' deleted' + (full ? ', its documents stay' : ''), name);
  }
  /** Puts a section right before another one, or after it. */
  function move(name: string, target: string, after: boolean) {
    const rest = list.filter(other => other !== name);
    const next = rest.toSpliced(rest.indexOf(target) + Number(after), 0, name);
    if (next.some((other, at) => other !== list[at])) void write(next, name + ' moved');
  }
  // An Oner Cloud from before places names none, and there a document only changes its section.
  const placed = editable && inside.some(i => i.place !== undefined);
  const standing = (section: string) => inOrder(inside.filter(i => !archived(i) && (i.groupTitle || '') === section));
  /** Puts a document right before another one, or after it, in the section that one stands in. */
  function stand(item: RecordItem, target: RecordItem, after: boolean) {
    const section = target.groupTitle || '', all = standing(section), rest = all.filter(i => i !== item);
    const next = rest.toSpliced(rest.indexOf(target) + Number(after), 0, item);
    if (next.some((i, at) => i !== all[at])) void arrange(item, next, section);
  }
  /** The documents a document stands between in its section. */
  function beside(item: RecordItem) {
    const all = placed ? standing(item.groupTitle || '') : [], at = all.indexOf(item);
    return at < 0 ? [] : [all[at - 1], all[at + 1]];
  }
  return {list, editable, placed, file, name, remove, move, stand, beside};
}
type Sections = ReturnType<typeof useSections>;

function Name({naming, sections}: {naming: Naming; sections: Sections}) {
  const {setNaming} = useDesk(), left = useRef(false), {from = ''} = naming;
  function leave(to: string, stay = false) {
    if (left.current) return;
    left.current = true;
    // A name that is taken stays in its field to be changed.
    if (!sections.name(naming, to) && stay) { left.current = false; return; }
    // A press on New section has opened the next one already.
    setNaming(now => now === naming ? undefined : now);
    // The field is gone, so the keyboard goes on from the section it named.
    requestAnimationFrame(() => {
      if (document.activeElement !== document.body) return;
      ([from, to].map(named => document.querySelector<HTMLElement>(`.o-section > h2 > [aria-label="More for ${CSS.escape(named)}"]`)).find(button => button) ?? document.querySelector<HTMLElement>('.o-add'))?.focus();
    });
  }
  const latest = useRef(leave);
  latest.current = leave;
  function blurred(to: string) {
    if (!document.querySelector(':active')) return leave(to);
    // Saving moves the page, so what the pointer pressed gets its click first.
    const press = new AbortController();
    for (const end of ['mouseup', 'drop', 'dragend']) addEventListener(end, () => { press.abort(); setTimeout(() => latest.current(to)); }, {signal: press.signal});
  }
  return <input className="o-rename" aria-label="Section name" placeholder="Section name" defaultValue={naming.retry ?? from} maxLength={200}
    autoFocus={!naming.retry || document.activeElement?.matches('body,.o-add,.o-paper h2 button')} onFocus={event => event.target.select()} onBlur={event => blurred(event.target.value.trim())}
    onKeyDown={event => {
      if (event.nativeEvent.isComposing) return;
      if (event.key === 'Enter') leave(event.currentTarget.value.trim(), true);
      if (event.key === 'Escape') { event.stopPropagation(); leave(from); }
    }}/>;
}

function SectionMenu({name, sections: {list, remove, move}}: {name: string; sections: Sections}) {
  const {setNaming} = useDesk(), {popup, away} = useAway(), at = list.indexOf(name);
  const act = (label: string, run: () => void) => <Act label={label} run={run} danger={label === 'Delete section'}/>;
  return <Menu.Root modal={false}><Menu.Trigger render={<button type="button" className="o-act" aria-label={'More for ' + name}><Ellipsis size={18}/></button>}/>
    <Menu.Portal><Menu.Positioner className="overlay" align="start" sideOffset={6} collisionPadding={12}><Menu.Popup ref={popup} className="menu o-menu" finalFocus={() => !away()}>
      {act('Rename', () => setNaming({from: name}))}
      {at > 0 && act('Move up', () => move(name, list[at - 1], false))}
      {at < list.length - 1 && act('Move down', () => move(name, list[at + 1], true))}
      <Menu.Separator className="o-line"/>{act('Delete section', () => remove(name))}
    </Menu.Popup></Menu.Positioner></Menu.Portal></Menu.Root>;
}

const type = 'text/oner-section';
type Spot = {over: HTMLElement; to: 'into' | 'before' | 'after'};
/** One section: its heading drags it among the others, and a document dropped on it takes the place under the pointer. */
function Part({name, papers, sections}: {name: string; papers: RecordItem[]; sections: Sections}) {
  const {items} = useProjects(), {naming, set} = useDesk(), {list, editable, placed, move, stand} = sections;
  const lit = useRef<HTMLElement>(undefined);
  const light = (spot?: Spot) => {
    if (lit.current !== spot?.over) delete lit.current?.dataset.over;
    lit.current = spot?.over;
    if (spot) spot.over.dataset.over = spot.to;
  };
  // Where it lands; null when that is where it stands already.
  function where(event: DragEvent<HTMLElement>): Spot | null | undefined {
    const part = event.currentTarget, half = (over: HTMLElement): Spot => {
      const {top, height} = over.getBoundingClientRect();
      return {over, to: event.clientY < top + height / 2 ? 'before' : 'after'};
    };
    if (event.dataTransfer.types.includes(type)) {
      if (!name || name === carried) return;
      const spot = half(part);
      return list[list.indexOf(name) + (spot.to === 'before' ? -1 : 1)] === carried ? null : spot;
    }
    if (!event.dataTransfer.types.includes('text/oner')) return;
    const rows = placed ? [...part.querySelectorAll<HTMLElement>('.o-row')] : [];
    if (!rows.length) return {over: part, to: 'into'};
    const spot = half(rows.findLast(row => row.getBoundingClientRect().top <= event.clientY) ?? rows[0]);
    const beside = spot.to === 'before' ? spot.over.previousElementSibling : spot.over.nextElementSibling;
    return [spot.over, beside].some(row => row instanceof HTMLElement && row.dataset.record === carried) ? null : spot;
  }
  const drop = editable && {
    onDragOver: (event: DragEvent<HTMLElement>) => {
      const spot = where(event);
      light(spot ?? undefined);
      if (spot !== undefined) event.preventDefault();
    },
    onDragLeave: (event: DragEvent<HTMLElement>) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) light(); },
    onDrop: (event: DragEvent<HTMLElement>) => {
      const spot = where(event);
      light();
      if (spot !== undefined) event.preventDefault();
      if (!spot) return;
      if (event.dataTransfer.types.includes(type)) return move(event.dataTransfer.getData(type), name, spot.to === 'after');
      const item = items.find(i => recordKey(i) === event.dataTransfer.getData('text/oner'));
      const target = papers.find(i => recordKey(i) === spot.over.dataset.record);
      if (item && target) stand(item, target, spot.to === 'after');
      else if (item) void set([item], 'groupTitle', name);
    }};
  const named = editable && !!name, writes = named && naming?.from === name;
  // The menu stays while the name is written: one that is gone cannot hand the keyboard to it.
  return <section className="o-section o-paper" {...drop}><h2 draggable={named && !writes || undefined} onDragStart={event => carry(event, type, name, name)}
      onContextMenu={event => { const menu = !writes && event.currentTarget.querySelector('button'); if (menu) { event.preventDefault(); menu.click(); } }}>
      {writes ? <Name naming={naming} sections={sections}/> : <span>{name || (sections.list.length ? 'No section' : 'Documents')}</span>}{!writes && !!papers.length && <small>{papers.length}</small>}{named && <SectionMenu name={name} sections={sections}/>}</h2>
    {papers.length ? <Fold items={papers} shown={30}>{i => <Row key={recordKey(i)} item={i} plain loose={editable} end={<small title="Last changed">{age(i.updatedAt)}</small>}/>}</Fold> :
      <p className="o-bare">{editable ? 'Drag a document here, or move one from its menu' : 'No documents yet'}</p>}</section>;
}

export function Documents() {
  const below = useBelow();
  const {project, items, projectFor} = useProjects();
  const {here, theirs, naming, setNaming, writable} = useDesk();
  const sections = useSections(project?.id);
  const papers = items.filter(i => paper(i) && !archived(i) && here(i) && (theirs(i) || theirs(i, i.creator)));
  const id = project?.id, add = sections.editable && !place.person;
  // A name nobody finished is not waiting on the next page.
  useEffect(() => () => setNaming(undefined), [id]);
  const fresh = id && naming && naming.from === undefined && <section className="o-section o-paper"><h2><Name naming={naming} sections={sections}/></h2></section>;
  const calm = !papers.length && !(sections.list.length && !place.person) && !fresh && <Calm title="No documents yet" text={(project ? writable.includes(project) : writable.length > 0) ? 'Add one below.' : undefined}/>;
  if (calm && !add) return calm;
  if (!project) {
    const groups = [...Map.groupBy(papers, i => i.project)];
    return (below ? groups : groups.slice(0, 8)).map(([id, list]) => <Section key={id} count={list.length} title={<a href={placePath({...place, project: id})}><Mark id={id}/>{projectFor(id)?.name ?? 'Unavailable project'}</a>}>
      <Fold items={list} shown={5}>{i => <Row key={recordKey(i)} item={i} plain end={<small title="Last changed">{age(i.updatedAt)}</small>}/>}</Fold></Section>);
  }
  const inside = Map.groupBy(papers, i => i.groupTitle || '');
  const part = (name: string) => (inside.has(name) || name && !place.person) && <Part key={name} name={name} papers={inOrder(inside.get(name) ?? [])} sections={sections}/>;
  // The field takes the button's place, so nothing moves under a second click.
  return <>{calm}{sections.list.map(part)}{part('')}
    {fresh || add && <button type="button" className="o-more o-add" onClick={() => setNaming({})}><Plus size={15}/>New section</button>}</>;
}
