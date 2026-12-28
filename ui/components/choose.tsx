// The one list a value is picked from, and the three ways to reach it: a row of a menu, a chip on the record, a key.
import { createContext, Fragment, useContext, useRef, useState, type KeyboardEvent, type ReactElement, type ReactNode, type Ref } from 'react';
import { Check, ChevronDown, ChevronRight, Plus } from 'lucide-react';
import { Menu } from '@base-ui/react/menu';
import { Tip } from './controls';
import { lines, Sheet, useSheet } from './sheet';
import type { Field, Option } from './fields';
import { InSidebar, leftOf } from './flyout';
import { Glyph, type GlyphName } from './glyphs';
import { useMedia } from './people';
import { useShelf } from './shelf';

// A pick finishes the whole menu, every sheet of it at once. Dismissing a nested sheet returns to its own trigger instead.
const Pick = createContext<(() => void) | null>(null);

export function Options({label, trigger, children, position, state, popup, finalFocus, className = '', field, keys, tip}: {
  label: string; trigger?: ReactElement; children?: ReactNode; position?: Menu.Positioner.Props; state?: [boolean, (open: boolean) => void];
  popup?: Ref<HTMLDivElement>; finalFocus?: Menu.Popup.Props['finalFocus']; className?: string; field?: Field; keys?: boolean; tip?: string;
}) {
  const own = useState(false), [open, set] = state ?? own, pick = useContext(Pick), opener = useRef<HTMLButtonElement>(null);
  const name = 'menu o-menu ' + className, list = (query: string) => <>{children}{field && <Choices field={field} query={query}/>}</>;
  const back = (had = document.activeElement === opener.current) => had || (typeof finalFocus === 'function' ? finalFocus('') : finalFocus ?? true) === true ? opener.current : null;
  if (useSheet(open, back)) return <Sheet label={label} trigger={trigger} button={opener} open={open} setOpen={set} finalFocus={finalFocus} keys={event => steer(event, pick ? () => set(false) : undefined)}>
    <Pick.Provider value={() => { set(false); pick?.(); }}><div className={name} ref={popup} data-inner={pick ? '' : undefined} data-find={field?.find || undefined}>{list('')}</div></Pick.Provider>
  </Sheet>;
  const button = trigger && <Menu.Trigger ref={opener} render={trigger}/>;
  const menu = (query: string) => <Menu.Root modal={false} open={open} onOpenChange={set}>
    {button && tip ? <Tip label={tip} disabled={open}>{button}</Tip> : button}
    <Menu.Portal><Menu.Positioner className="overlay" sideOffset={6} collisionPadding={12} {...position}>
      <Menu.Popup className={name} ref={popup} aria-label={trigger ? undefined : label} data-find={field?.find || undefined} finalFocus={finalFocus} onKeyDown={keys ? press : undefined}>{list(query)}</Menu.Popup>
    </Menu.Positioner></Menu.Portal></Menu.Root>;
  return field ? <Found field={field}>{menu}</Found> : menu('');
}

export const Line = () => useContext(Pick) ? <div className="o-line" role="separator"/> : <Menu.Separator className="o-line"/>;
export function LinkItem({href, target, run, children}: {href: string; target?: string; run?: () => void; children: ReactNode}) {
  const pick = useContext(Pick);
  return pick ? <a className="option" href={href} target={target} onClick={() => { run?.(); pick(); }}>{children}</a> :
    <Menu.LinkItem className="option" closeOnClick href={href} target={target} onClick={run}>{children}</Menu.LinkItem>;
}
const signs: Record<string, GlyphName> = {Rename: 'rename', 'Move up': 'up', 'Move down': 'down', 'Delete section': 'remove', 'New section': 'add', 'New group': 'add'};

export function Act({icon, label, run, danger, letter, disabled, active}: {icon?: GlyphName | ReactElement; label: string; run: () => void; danger?: boolean; letter?: string; disabled?: boolean; active?: boolean}) {
  const sign = icon ?? signs[label], pick = useContext(Pick);
  const props = {className: 'option', disabled, 'data-danger': danger || undefined, 'data-letter': letter?.toLowerCase()};
  const row = <><i className="o-ic">{typeof sign === 'string' ? <Glyph name={sign}/> : sign}</i><span>{label}</span>{active && <Check className="check" size={15}/>}</>;
  return pick ? <button type="button" {...props} onClick={() => { run(); pick(); }}>{row}</button> : <Menu.Item {...props} onClick={run}>{row}</Menu.Item>;
}

export type Pressed = KeyboardEvent<HTMLElement> & {preventBaseUIHandler?: () => void};
const plain = (event: Pressed) => !event.metaKey && !event.ctrlKey && !event.altKey && event.key.length === 1 && event.key !== ' ';
export const stop = (event: Pressed) => { event.stopPropagation(); event.preventBaseUIHandler?.(); };
/** The letter of a key, also while a keyboard types another alphabet: Ы is where S is. */
export const letterOf = ({key, code}: {key: string; code: string}) => /^[a-z\d]$/i.test(key) ? key.toLowerCase() : /^Key[A-Z]$/.test(code) ? code[3].toLowerCase() : '';
function pressRow(menu: Element, event: Pressed) {
  const key = letterOf(event), row = key && menu.querySelector<HTMLElement>(`:scope :is([data-digit="${key}"],[data-letter="${key}"])`);
  if (!row) return false;
  event.preventDefault();
  stop(event);
  row.focus();
  row.click();
  return true;
}

/** The letter of a row in a menu, or the digit of one in a list, presses it while that menu is open. */
export function press(event: Pressed) {
  // Keys pressed in a submenu reach its parent menu too, as React passes events through portals.
  if (plain(event) && !(event.target instanceof HTMLInputElement) && (event.target as Element).closest('.menu') === event.currentTarget) pressRow(event.currentTarget, event);
}

// The first letters of a name typed in a list without a filter, when the last one came, and to which list.
let typed = '', last = 0, list: Element;
/** A narrow window on a computer has sheets too, and there a keyboard goes through one as through a menu. `leave` goes back from a list to the menu it was opened from. */
function steer(event: Pressed, leave?: () => void) {
  const sheet = event.currentTarget, from = event.target as HTMLElement, writes = from instanceof HTMLInputElement;
  if (from.closest('.o-sheet') !== sheet) return;
  const rows = [...sheet.querySelectorAll<HTMLElement>(lines)], at = rows.indexOf(from), goes = list === sheet && event.timeStamp - last < 750;
  // Left and Right go along the signs, which come first, Down and Up past them.
  const signs = from.closest('.o-chat-signs')?.querySelectorAll('button').length ?? 0;
  const to = {ArrowDown: Math.max(at + 1, signs), ArrowUp: signs ? -1 : Math.max(at, 0) - 1, ...(!!signs && {ArrowRight: (at + 1) % signs, ArrowLeft: (at || signs) - 1}), ...(!writes && {Home: 0, End: -1})}[event.key];
  if (to !== undefined) {
    event.preventDefault();
    rows.at(to % rows.length)?.focus();
  } else if (writes) return;
  else if (event.key === 'ArrowRight' && from.matches('[aria-haspopup]')) from.click();
  else if (event.key === 'ArrowLeft') leave?.();
  else if (plain(event) || event.key === ' ' && goes) {
    const seek = sheet.querySelector<HTMLElement>('.o-seek');
    if (seek) return seek.focus({preventScroll: true});
    if (pressRow(sheet, event)) return;
    // The same letter once more goes on to the next name with it. A space in the middle of a name presses nothing.
    const letter = event.key.toLowerCase(), more = goes && typed !== letter, start = Math.max(0, more ? at : at + 1);
    if (letter === ' ') event.preventDefault();
    [typed, last, list] = [more ? typed + letter : letter, event.timeStamp, sheet];
    [...rows.slice(start), ...rows.slice(0, start)].find(row => (row.ariaLabel ?? row.querySelector(':scope > span')?.textContent)?.toLowerCase().startsWith(typed))?.focus();
  }
}

// Hovering opens a list and leaves the keyboard on the row that opened it, so what is typed there is meant for the list: its search or its digits.
function relay(event: Pressed) {
  const list = plain(event) && event.currentTarget.hasAttribute('data-popup-open') && document.getElementById(event.currentTarget.getAttribute('aria-controls') ?? '');
  if (!list) return;
  const seek = list.querySelector<HTMLElement>('.o-seek');
  if (seek) { stop(event); seek.focus({preventScroll: true}); }
  else if (/\d/.test(event.key)) pressRow(list, event);
}

export function Choices({field, query}: {field: Field; query: string}) {
  const pick = useContext(Pick), [search, find] = useState('');
  const all = field.groups.flat(), term = (pick ? search : query).trim(), needle = term.toLowerCase();
  // A name that starts with what was typed comes before one that only holds it, so Enter takes the likely one.
  const starts = (o: Option) => (' ' + o.label.toLowerCase()).includes(' ' + needle);
  const groups = needle ? [all.filter(o => (o.label + ' ' + (o.words ?? '')).toLowerCase().includes(needle)).toSorted((a, b) => Number(starts(b)) - Number(starts(a)))] : field.find ? field.groups.map(options => options.filter(o => !o.sought || o.value === field.value)) : field.groups;
  const fresh = field.custom && !!term && !all.some(o => o.label.toLowerCase() === needle);
  const rows = groups.map((options, at) => <Fragment key={at}>{at > 0 && !!options.length && !!groups[at - 1].length && <Line/>}{options.map(({value, label, icon, digit, depth, inside}) => {
    const row = <>{icon && <i className="o-ic">{icon}</i>}<span>{label}{needle && inside && <small>{inside}</small>}</span></>, selected = field.value === value;
    const style = depth && !needle ? {paddingLeft: 8 + depth * 18} : undefined;
    return pick ? <button key={value} type="button" className="option" aria-pressed={selected} data-digit={digit} style={style} onClick={() => { if (!selected) field.set(value); pick(); }}>
      {row}{selected && <Check className="check" size={15}/>}</button> : <Menu.RadioItem key={value} className="option" value={value} label={label} closeOnClick data-digit={digit} style={style}>
      {row}<Menu.RadioItemIndicator className="check"><Check size={15}/></Menu.RadioItemIndicator></Menu.RadioItem>;
  })}</Fragment>);
  const list = <>{pick ? <div role="group" aria-label={field.label}>{rows}</div> : <Menu.RadioGroup value={field.value} onValueChange={field.set} aria-label={field.label}>{rows}</Menu.RadioGroup>}
    {fresh && <Act label={'Add “' + term + '”'} icon={<Plus size={17}/>} run={() => field.set(term)}/>}</>;
  if (!field.find) return list;
  const input = {className: 'o-seek', 'aria-label': 'Find: ' + field.label, placeholder: field.custom ? 'Find or add…' : 'Find…'};
  const results = <>{list}{!groups.flat().length && !fresh && <p>{all.length ? 'Nothing found' : 'Type a name to add the first one'}</p>}</>;
  return pick ? <><input {...input} type="search" value={search} onChange={event => find(event.target.value)} onKeyDown={event => {
    if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
    event.preventDefault();
    if (term) event.currentTarget.nextElementSibling?.querySelector('button')?.click();
  }}/><div className="options">{results}</div></> : <><Menu.Input {...input}/><Menu.List className="options">{results}</Menu.List></>;
}

// Base UI adds the search to whichever menu its provider holds.
function Found({field, children}: {field: Field; children: (query: string) => ReactElement}) {
  const [query, setQuery] = useState('');
  const menu = children(query);
  return field.find ? <Menu.FilterProvider filter={null} value={query} onValueChange={setQuery} autoHighlight>{menu}</Menu.FilterProvider> : menu;
}

/** A property as a row of a menu: its sign, its name and the value it has now. */
export function Sub({field}: {field: Field}) {
  const row = <><i className="o-ic">{field.icon}</i><span>{field.label}</span><small>{field.text}</small><ChevronRight size={14}/></>;
  if (useContext(Pick)) return <Options label={field.label} field={field} className="o-choose" trigger={<button type="button" className="option" data-letter={field.letter?.toLowerCase()}>{row}</button>}/>;
  return <Found field={field}>{query => <Menu.SubmenuRoot>
    <Menu.SubmenuTrigger className="option" openOnHover delay={60} data-letter={field.letter?.toLowerCase()} onKeyDown={relay}>{row}</Menu.SubmenuTrigger>
    <Menu.Portal><Menu.Positioner className="overlay" sideOffset={2} alignOffset={-6} collisionPadding={12}><Menu.Popup className="menu o-menu o-choose" data-find={field.find || undefined} onKeyDown={press}><Choices field={field} query={query}/></Menu.Popup></Menu.Positioner></Menu.Portal></Menu.SubmenuRoot>}</Found>;
}

/** A row of a menu that opens more rows. */
export function More({icon, label, children}: {icon: GlyphName | ReactElement; label: string; children: ReactNode}) {
  const row = <><i className="o-ic">{typeof icon === 'string' ? <Glyph name={icon}/> : icon}</i><span>{label}</span><ChevronRight size={14}/></>;
  if (useContext(Pick)) return <Options label={label} trigger={<button type="button" className="option">{row}</button>}>{children}</Options>;
  return <Menu.SubmenuRoot><Menu.SubmenuTrigger className="option" openOnHover delay={60}>{row}</Menu.SubmenuTrigger>
    <Menu.Portal><Menu.Positioner className="overlay" sideOffset={2} alignOffset={-6} collisionPadding={12}><Menu.Popup className="menu o-menu">{children}</Menu.Popup></Menu.Positioner></Menu.Portal></Menu.SubmenuRoot>;
}

/** The same property as a chip or a line on the record. Without a value it says what a press would do. `named` says the property first and its value at the end of the line. In the sidebar its list opens beside it. */
export function Chip({field, named, className = '', arrow, name, end}: {field: Field; named?: boolean; className?: string; arrow?: boolean; name?: string; end?: ReactNode}) {
  const [open, setOpen] = useState(false), line = useRef<HTMLButtonElement>(null), inside = useContext(InSidebar), {stays} = useShelf();
  const tip = !field.value ? field.empty : field.text.length > 24 ? field.label + ': ' + field.text : field.label;
  return <Options label={field.label} field={field} className="o-choose" keys position={inside ? leftOf(line) : {align: 'start'}}
    state={[open, on => { if (!on || !inside || !stays()) setOpen(on); }]} tip={name || named ? undefined : tip}
    trigger={<button type="button" ref={line} className={'trigger ' + className} data-field={field.key} data-empty={!field.value || undefined} aria-label={name ?? (field.text ? field.label + ': ' + field.text : field.empty)}>
      {field.icon}<span>{named ? field.label : field.text || field.empty}</span>{(named || end) && <small>{named ? field.text : end}</small>}{arrow && <ChevronDown size={14}/>}</button>}/>;
}

/** Where a new record goes. An agent can move work between the same two lists, but cannot write private notes. */
export function Destination({value, onChange, creating, part}: {value: string; onChange: (next: string) => void; creating?: 'Documents' | 'Backlog'; part?: string}) {
  const label = creating ? 'Add to' : 'Place';
  const backlog = {value: 'backlog', label: creating ?? 'Backlog', icon: <Glyph name={creating === 'Documents' ? 'folder' : 'back'}/>};
  const next = {value: 'next', label: 'Next', icon: <Glyph name="up"/>};
  const options = creating ? [backlog, next, {value: 'note', label: 'My notes', icon: <Glyph name="rename"/>}] : [next, backlog];
  const narrow = useMedia('(max-width: 500px)'), destination = options.find(o => o.value === value)!.label;
  const text = part && value !== 'note' ? narrow ? part : destination + ' · ' + part : destination;
  return <Chip arrow className={part && value !== 'note' ? 's-destination' : ''} name={label} field={{key: label.toLowerCase(), label, value, text, empty: label, icon: null, groups: [options], set: onChange}}/>;
}

/** The list opened by a key, beside the row it changes. */
export function Asked({field, anchor, title, close}: {field: Field; anchor: () => Element | null; title?: string; close: () => void}) {
  return <Options label={field.label} field={field} className="o-choose" keys state={[true, close]} position={{anchor, side: 'bottom', align: 'end', sideOffset: 4, alignOffset: 6}}>{title && <p>{title}</p>}</Options>;
}
