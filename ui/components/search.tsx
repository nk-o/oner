import { ArrowDown, ArrowUp, X } from 'lucide-react';
import { Icon } from './icons';
import { useEffect, useState, type ReactNode } from 'react';
import { archived, clean, completed, current, participants, placePath, projectSearchText, recordKey, resource, useProjects, type RecordItem } from './model';
import { Initial, ItemRow, ProjectRow } from './rows';
import { searchWords, titleFirst } from '../project-model.mjs';
import { useBeside } from './beside';
import { letterOf } from './choose';
import { Modal, overlaid } from './controls';
import { useSheetButton } from './sheet';
import { useShelf } from './shelf';

// Everything a record is found by, joined once and kept as long as the record.
const texts = new WeakMap<RecordItem, string>();
function textOf(i: RecordItem, people: (scope?: string) => string[]) {
  let text = texts.get(i);
  if (text === undefined) texts.set(i, text = [i.id,i.title,i.description,i.plan,i.groupTitle,i.area,i.executor,i.status,
    ...participants(i).filter(name => name && people(i.scope).includes(name)),...i.comments.map(c => c.body)].join(' ').toLowerCase());
  return text;
}

export function Search() {
  const {items,projects,roster,workspaces,workspace,personSuffix,account,me} = useProjects(), {stays} = useShelf(), {sheet, lower} = useBeside();
  const [open,setOpen] = useState(false);
  const [query,setQuery] = useState('');
  const [selected,setSelected] = useState('');
  // A common word finds thousands of records; rows are drawn as the list is scrolled to them.
  const [drawn,setDrawn] = useState(30);
  const [list, setList] = useState<HTMLDivElement | null>(null);
  function show() {
    if (stays()) return;
    // Details in a sheet give way to it.
    if (sheet) lower();
    setQuery('');
    setSelected('');
    setDrawn(30);
    setOpen(true);
  }
  useEffect(() => {
    const shortcut = (event: KeyboardEvent) => {
      if (event.isComposing || !(event.ctrlKey || event.metaKey) || letterOf(event) !== 'k') return;
      event.preventDefault();
      if (open) document.querySelector<HTMLInputElement>('.dialog input')?.select();
      else if (!overlaid('[role=dialog]:not(:has(> :is(.o-beside,.o-notes,.o-sorter))),.menu')) show();
    };
    document.addEventListener('keydown',shortcut);
    return () => document.removeEventListener('keydown',shortcut);
  });
  const term = query.toLowerCase().trim();
  const groups: ReactNode[] = [];
  let left = drawn;
  const words: string[] = searchWords(term);
  const holds = (text: string) => words.every(word => text.includes(word));
  const matches = (values:unknown[]) => holds(values.join(' ').toLowerCase());
  // The line that holds the words when the title does not, such as an answer in the discussion.
  const foundIn = (i:typeof items[number]) => {
    if (!words.length || matches([i.id,i.title])) return;
    let best = '', most = 0;
    for (const line of [i.description,...i.comments.map(c => c.body)].flatMap(text => clean(text).split('\n'))) {
      const hits = words.filter(word => line.toLowerCase().includes(word)).length;
      if (hits > most) [best, most] = [line, hits];
    }
    return best.slice(0,200);
  };
  function group<T>(title:string, records:T[], render:(row:T) => ReactNode) {
    const shown = records.slice(0,term ? Math.max(0,left) : 5);
    left -= records.length;
    if (shown.length) groups.push(<section key={title}><h2>{title}</h2>{shown.map(render)}</section>);
  }
  if (open) {
    const render = (i:typeof items[number]) => <ItemRow key={recordKey(i)} item={i} context found={foundIn(i)}/>;
    const exact = term && items.filter(i => i.id.toLowerCase() === term || i.uuid.toLowerCase() === term);
    if (exact && exact.length) { group('Records',exact.filter(i => !archived(i)),render); group('Archive',exact.filter(archived),render); }
    else {
      const found: typeof items = titleFirst(term ? items.filter(i => holds(textOf(i,roster))) : items,words);
      group('Projects',projects.filter(p => matches([projectSearchText(p),p.description,...(p.links || []).map(l => l.title)])),
        p => <ProjectRow key={p.id} project={p}/>);
      // The person is one, on this computer and in their account.
      const self = (name: string) => name === me && name === account?.name;
      const people = [undefined,...Object.keys(workspaces)].flatMap(scope => roster(scope).map(name => ({scope,name})))
        .filter(({scope,name}) => scope || !self(name));
      group('People',people.filter(({scope,name}) => matches([name,workspace(scope)?.name])),({scope,name}) => {
        const own = scope === account?.scope && self(name), suffix = own ? undefined : personSuffix(name, scope);
        return <a className="row" key={(scope ?? '') + ' ' + name} href={placePath({person: name, team: own ? undefined : scope, tab: 'today'})}><Initial name={name} scope={scope}/>{name}{suffix && <small>{suffix}</small>}</a>;
      });
      group('Current work',found.filter(i => current(i) && !resource(i)),render);
      group('Ideas and documents',found.filter(i => current(i) ? resource(i) : term && !completed(i) && !archived(i)),render);
      if (term) {
        group('Completed',found.filter(completed),render);
        group('Archive',found.filter(archived),render);
      }
    }
  }
  const more = () => { if (term && left < 0) setDrawn(drawn + 60); };
  useEffect(() => {
    const rows = [...(list?.querySelectorAll('a') ?? [])];
    const active = rows.find(row => row.href === selected) ?? rows[0];
    for (const row of rows) row.classList.toggle('current',row === active);
    if (selected) active?.scrollIntoView({block:'nearest'});
  },[list,selected,query,open,items,drawn]);
  return <>
    <button id="search" aria-label="Search" {...useSheetButton()} onClick={show}>
      <Icon name="search" size={20}/><kbd>{navigator.platform.includes('Mac') ? '⌘ K' : 'Ctrl K'}</kbd>
    </button>
    <Modal title="Search projects" headed open={open} onClose={() => setOpen(false)}>
      <div className="flex items-center">
        <input type="search" placeholder="Search all projects…" aria-label="Search projects" autoComplete="off"
          value={query} onChange={event => {
            setQuery(event.target.value); setSelected(''); setDrawn(30);
            if (list) list.scrollTop = 0;
          }} onKeyDown={event => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === 'Escape') { event.preventDefault(); setOpen(false); return; }
            const rows = [...list!.querySelectorAll('a')];
            if (!rows.length) return;
            const index = Math.max(0,rows.findIndex(row => row.href === selected));
            if (event.key === 'Enter') {
              event.preventDefault();
              if (event.ctrlKey || event.metaKey) window.open(rows[index].href,'_blank','noopener');
              else rows[index].click();
            }
            if (!['ArrowDown','ArrowUp'].includes(event.key)) return;
            event.preventDefault();
            if (event.key === 'ArrowDown' && index > rows.length - 6) more();
            setSelected(rows[(index + (event.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length].href);
          }}/>
        <button aria-label="Close search" onClick={() => setOpen(false)}><X size={18}/></button>
      </div>
      <div id="results" ref={setList} onScroll={event => {
        const {scrollTop,scrollHeight,clientHeight} = event.currentTarget;
        if (scrollHeight - scrollTop - clientHeight < 800) more();
      }} onClick={event => { if (!event.ctrlKey && !event.metaKey && !event.shiftKey && (event.target as Element).closest('a')) setOpen(false); }}>{groups.length ? groups : <h2>No matches</h2>}</div>
      <small className="tips"><ArrowUp size={13}/><ArrowDown size={13}/> Navigate · Enter Open · ⌘ / Ctrl Enter New tab · Esc Close</small>
    </Modal>
  </>;
}
