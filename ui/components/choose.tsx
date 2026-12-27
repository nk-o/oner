// The one list a value is picked from, and the three ways to reach it: a row of a menu, a chip on the record, a key.
import { Fragment, useContext, useRef, useState, type KeyboardEvent, type ReactElement, type ReactNode } from 'react';
import { Check, ChevronDown, ChevronRight, Plus } from 'lucide-react';
import { Menu } from '@base-ui/react/menu';
import { Tip } from './controls';
import { useToastHeight } from './desk';
import type { Field, Option } from './fields';
import { InSidebar, useLeftOf } from './flyout';
import { Glyph, type GlyphName } from './glyphs';
import { useMedia } from './people';
import { useShelf } from './shelf';

export const Line = () => <Menu.Separator className="o-line"/>;
const signs: Record<string, GlyphName> = {Rename: 'rename', 'Move up': 'up', 'Move down': 'down', 'Delete section': 'remove', 'New section': 'add', 'New group': 'add'};

export function Act({icon, label, run, danger, letter, disabled, active}: {icon?: GlyphName | ReactElement; label: string; run: () => void; danger?: boolean; letter?: string; disabled?: boolean; active?: boolean}) {
  const sign = icon ?? signs[label];
  return <Menu.Item className="option" disabled={disabled} data-danger={danger || undefined} data-letter={letter?.toLowerCase()} onClick={run}>
    <i className="o-ic">{typeof sign === 'string' ? <Glyph name={sign}/> : sign}</i><span>{label}</span>{active && <Check className="check" size={15}/>}</Menu.Item>;
}

export type Pressed = KeyboardEvent<HTMLElement> & {preventBaseUIHandler?: () => void};
const plain = (event: Pressed) => !event.metaKey && !event.ctrlKey && !event.altKey && event.key.length === 1 && event.key !== ' ';
export const stop = (event: Pressed) => { event.stopPropagation(); event.preventBaseUIHandler?.(); };
/** The letter of a key, also while a keyboard types another alphabet: Ы is where S is. */
export const letterOf = ({key, code}: {key: string; code: string}) => /^[a-z\d]$/i.test(key) ? key.toLowerCase() : /^Key[A-Z]$/.test(code) ? code[3].toLowerCase() : '';
function pressRow(menu: Element, event: Pressed) {
  const key = letterOf(event), row = key && menu.querySelector<HTMLElement>(`:scope :is([data-digit="${key}"],[data-letter="${key}"])`);
  if (!row) return;
  event.preventDefault();
  stop(event);
  row.focus();
  row.click();
}

/** The letter of a row in a menu, or the digit of one in a list, presses it while that menu is open. */
export function press(event: Pressed) {
  // Keys pressed in a submenu reach its parent menu too, as React passes events through portals.
  if (plain(event) && !(event.target instanceof HTMLInputElement) && (event.target as Element).closest('.menu') === event.currentTarget) pressRow(event.currentTarget, event);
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
  const all = field.groups.flat(), term = query.trim(), needle = term.toLowerCase();
  // A name that starts with what was typed comes before one that only holds it, so Enter takes the likely one.
  const starts = (o: Option) => (' ' + o.label.toLowerCase()).includes(' ' + needle);
  const groups = needle ? [all.filter(o => (o.label + ' ' + (o.words ?? '')).toLowerCase().includes(needle)).toSorted((a, b) => Number(starts(b)) - Number(starts(a)))] : field.find ? field.groups.map(options => options.filter(o => !o.sought || o.value === field.value)) : field.groups;
  const fresh = field.custom && !!term && !all.some(o => o.label.toLowerCase() === needle);
  const list = <><Menu.RadioGroup value={field.value} onValueChange={field.set} aria-label={field.label}>
    {groups.map((options, at) => <Fragment key={at}>{at > 0 && !!options.length && !!groups[at - 1].length && <Line/>}{options.map(({value, label, icon, digit, depth, inside}) => <Menu.RadioItem key={value} className="option" value={value} label={label} closeOnClick data-digit={digit} style={depth && !needle ? {paddingLeft: 8 + depth * 18} : undefined}>
      {icon && <i className="o-ic">{icon}</i>}<span>{label}{needle && inside && <small>{inside}</small>}</span><Menu.RadioItemIndicator className="check"><Check size={15}/></Menu.RadioItemIndicator></Menu.RadioItem>)}</Fragment>)}</Menu.RadioGroup>
    {fresh && <Menu.Item className="option" label={term} onClick={() => field.set(term)}><i className="o-ic"><Plus size={17}/></i><span>Add “{term}”</span></Menu.Item>}</>;
  if (!field.find) return list;
  return <><Menu.Input className="o-seek" aria-label={'Find: ' + field.label} placeholder={field.custom ? 'Find or add…' : 'Find…'}/>
    <Menu.List className="options">{list}{!groups.flat().length && !fresh && <p>{all.length ? 'Nothing found' : 'Type a name to add the first one'}</p>}</Menu.List></>;
}

// Base UI adds the search to whichever menu its provider holds.
function Found({field, children}: {field: Field; children: (query: string) => ReactElement}) {
  const [query, setQuery] = useState('');
  const menu = children(query);
  return field.find ? <Menu.FilterProvider filter={null} value={query} onValueChange={setQuery} autoHighlight>{menu}</Menu.FilterProvider> : menu;
}

/** A property as a row of a menu: its sign, its name and the value it has now. */
export function Sub({field}: {field: Field}) {
  return <Found field={field}>{query => <Menu.SubmenuRoot>
    <Menu.SubmenuTrigger className="option" openOnHover delay={60} data-letter={field.letter?.toLowerCase()} onKeyDown={relay}><i className="o-ic">{field.icon}</i><span>{field.label}</span><small>{field.text}</small><ChevronRight size={14}/></Menu.SubmenuTrigger>
    <Menu.Portal><Menu.Positioner className="overlay" sideOffset={2} alignOffset={-6} collisionPadding={12}><Menu.Popup className="menu o-menu o-choose" data-find={field.find || undefined} onKeyDown={press}><Choices field={field} query={query}/></Menu.Popup></Menu.Positioner></Menu.Portal></Menu.SubmenuRoot>}</Found>;
}

/** A row of a menu that opens more rows. */
export function More({icon, label, children}: {icon: GlyphName; label: string; children: ReactNode}) {
  return <Menu.SubmenuRoot><Menu.SubmenuTrigger className="option" openOnHover delay={60}><i className="o-ic"><Glyph name={icon}/></i><span>{label}</span><ChevronRight size={14}/></Menu.SubmenuTrigger>
    <Menu.Portal><Menu.Positioner className="overlay" sideOffset={2} alignOffset={-6} collisionPadding={12}><Menu.Popup className="menu o-menu">{children}</Menu.Popup></Menu.Positioner></Menu.Portal></Menu.SubmenuRoot>;
}

/** The same property as a chip or a line on the record. Without a value it says what a press would do. `named` says the property first and its value at the end of the line. In the sidebar its list opens beside it. */
export function Chip({field, named, className = '', arrow, name, end}: {field: Field; named?: boolean; className?: string; arrow?: boolean; name?: string; end?: ReactNode}) {
  const [open, setOpen] = useState(false), line = useRef<HTMLButtonElement>(null), inside = useContext(InSidebar), {stays} = useShelf();
  const left = useLeftOf(line, () => !!field.find, useToastHeight('.o-beside', open && inside));
  return <Found field={field}>{query => <Menu.Root modal={false} open={open} onOpenChange={on => { if (!on || !inside || !stays()) setOpen(on); }}>
    <Tip label={!field.value ? field.empty : field.text.length > 24 ? field.label + ': ' + field.text : field.label} disabled={open || !!name || named}><Menu.Trigger ref={line} className={'trigger ' + className} data-field={field.key} data-empty={!field.value || undefined} aria-label={name ?? (field.text ? field.label + ': ' + field.text : field.empty)}>
      {field.icon}<span>{named ? field.label : field.text || field.empty}</span>{(named || end) && <small>{named ? field.text : end}</small>}{arrow && <ChevronDown size={14}/>}</Menu.Trigger></Tip>
    <Menu.Portal><Menu.Positioner className="overlay" {...inside ? left : {align: 'start', sideOffset: 6, collisionPadding: 12}}><Menu.Popup className="menu o-menu o-choose" data-find={field.find || undefined} onKeyDown={press}><Choices field={field} query={query}/></Menu.Popup></Menu.Positioner></Menu.Portal></Menu.Root>}</Found>;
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
  return <Found field={field}>{query => <Menu.Root modal={false} open onOpenChange={on => { if (!on) close(); }}>
    <Menu.Portal><Menu.Positioner className="overlay" anchor={anchor} side="bottom" align="end" sideOffset={4} alignOffset={6} collisionPadding={12}><Menu.Popup className="menu o-menu o-choose" aria-label={field.label} data-find={field.find || undefined} onKeyDown={press}>
      {title && <p>{title}</p>}<Choices field={field} query={query}/></Menu.Popup></Menu.Positioner></Menu.Portal></Menu.Root>}</Found>;
}
