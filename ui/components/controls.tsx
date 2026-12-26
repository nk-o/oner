import { Check, ChevronDown } from 'lucide-react';
import { useEffect, useState, useRef, type ReactElement, type ReactNode } from 'react';
import { Popover } from '@base-ui/react/popover';
import { Select } from '@base-ui/react/select';
import { Tooltip } from '@base-ui/react/tooltip';
import { Dialog } from '@base-ui/react/dialog';

const chevron = <ChevronDown size={14}/>;

/** A form's way to the server: what it sends cannot be sent twice, and a refusal stands in the form. */
export function useSend() {
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  async function send(run: () => Promise<unknown>) {
    if (busy) return;
    setBusy(true);
    setError('');
    try { await run(); } catch (problem) { setError((problem as Error).message); } finally { setBusy(false); }
  }
  return {busy, error, send};
}

/** Which form of a list is open, by its key. Once it closes, the focus goes to the button that adds another. */
export function useOneForm() {
  const [editing, edit] = useState<string>(), adder = useRef<HTMLButtonElement>(null), was = useRef(editing);
  useEffect(() => {
    if (was.current !== undefined && editing === undefined && document.activeElement?.matches('body,.o-pop')) adder.current?.focus({preventScroll: true});
    was.current = editing;
  }, [editing]);
  return {editing, edit, adder};
}

export function Summary({children}: {children: ReactNode}) {
  return <summary>{children}<ChevronDown size={14}/></summary>;
}

export function Tip({ label, children, disabled, side }: {label: string; children: ReactElement; disabled?: boolean; side?: 'right'}) {
  return <Tooltip.Root disabled={disabled}>
    <Tooltip.Trigger render={children} delay={450}/>
    <Tooltip.Portal><Tooltip.Positioner className="overlay" side={side} sideOffset={7} collisionPadding={10}>
      <Tooltip.Popup role="tooltip" data-slot="tooltip-content" className="tooltip">{label}</Tooltip.Popup>
    </Tooltip.Positioner></Tooltip.Portal>
  </Tooltip.Root>;
}

export function Modal({ title, open, onClose, children }: {
  title: string; open: boolean; onClose: () => void; children: ReactNode;
}) {
  return <Dialog.Root open={open} onOpenChange={value => { if (!value) onClose(); }}>
    <Dialog.Portal>
      <Dialog.Backdrop className="backdrop"/>
      <Dialog.Popup data-slot="dialog-content" className="dialog">
        <Dialog.Title className="sr-only">{title}</Dialog.Title>
        {children}
      </Dialog.Popup>
    </Dialog.Portal>
  </Dialog.Root>;
}

// Base UI keeps a used select mounted while it is hidden, so only a visible popup counts as open.
export const overlaid = (popups = '[role=dialog],.menu') =>
  [...document.querySelectorAll(popups)].some(popup => !popup.hasAttribute('data-closed') && popup.checkVisibility());

/** Base UI returns the focus of a closing menu even when the person, or what the menu opened, has put it into a field or another menu meanwhile. `away` says so for the menu whose popup takes `popup`. */
export function useAway() {
  const own = useRef<Element | null>(null);
  return {
    // A row that moves takes its menu along before it closes, so the popup is remembered once it is gone.
    popup: (node: Element | null) => { if (node) own.current = node; },
    away() {
      const {activeElement: focused, body} = document;
      let menu = focused?.closest('.menu');
      // A submenu belongs to the menu that holds its trigger.
      for (let from; (from = menu && document.getElementById(menu.getAttribute('aria-labelledby') ?? '')?.closest('.menu'));) menu = from;
      return focused !== body && menu !== own.current;
    },
  };
}

/** Keeps the second press of a double one off whatever the first opens under it. A press at another place, and the keyboard, whose clicks have no count, work at once. */
export function single({detail, clientX, clientY}: {detail: number; clientX: number; clientY: number}) {
  if (!detail) return;
  const stop = new AbortController();
  let again = false;
  for (const name of ['pointerdown', 'mousedown', 'touchstart', 'touchend', 'pointerup', 'mouseup', 'click']) addEventListener(name, event => {
    if (event instanceof PointerEvent && name === 'pointerdown') again = Math.hypot(event.clientX - clientX, event.clientY - clientY) < 24;
    if (!again) return name === 'pointerdown' ? stop.abort() : undefined;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (name === 'click') stop.abort();
  }, {capture: true, passive: false, signal: stop.signal});
  setTimeout(() => stop.abort(), 500);
}

/** Without a trigger it opens by `state` beside the element `anchor` finds, or the whole row it is in. With `above` it ends that far from the bottom of the window, however low that element is, and lies over the page where there is no room beside it. With `still` the focus starts on the whole of it, so no button answers before the person gets there. */
export function Pop({trigger, tip, anchor, label, children, side, align = 'end', className = '', state, above, still}: {
  state?: [boolean, (open: boolean) => void]; trigger?: ReactElement; tip?: string; anchor?: () => Element | null; label: string; children: ReactNode | ((close: () => void) => ReactNode);
  side?: 'right'; align?: 'start' | 'end'; className?: string; above?: number; still?: boolean;
}) {
  const own = useState(false), [open,setOpen] = state ?? own, popup = useRef<HTMLDivElement>(null);
  const button = trigger && <Popover.Trigger render={trigger}/>;
  // A dialog or a row's menu opened from here, such as the logo editor, lies outside the popover and must not close it.
  // Nor does the message with the Undo of what was changed there: over the page it would move away under the press.
  const said = (event: Event) => [event.target, (event as FocusEvent).relatedTarget].some(at => at instanceof Element && at.closest(anchor ? '.o-heard' : '.o-toast'));
  return <Popover.Root open={open} onOpenChange={(next, {event}) => { if (next || !overlaid('.dialog,.menu') && !said(event)) setOpen(next); }}>
    {button && tip ? <Tip disabled={open} side={side} label={tip}>{button}</Tip> : button}
    <Popover.Portal><Popover.Positioner className="overlay" anchor={anchor && (() => { const at = anchor(); return at?.closest('.o-item') ?? at; })} side={side} align={align} sideOffset={8} collisionPadding={{top: 12, left: 12, right: 12, bottom: above ?? 12}} {...(above && {sticky: true, collisionAvoidance: {side: 'shift', align: 'shift'}})}>
      <Popover.Popup ref={popup} initialFocus={still ? popup : undefined} className={'o-pop ' + className} aria-label={label} finalFocus={anchor && (() => anchor() as HTMLElement | null)}>{typeof children === 'function' ? children(() => setOpen(false)) : children}</Popover.Popup>
    </Popover.Positioner></Popover.Portal>
  </Popover.Root>;
}

type PickerProps = {
  id?: string;
  label: string;
  options: Record<string, string>;
  value: string;
  disabled?: boolean;
  onChange: (value: string) => void;
  searchable?: boolean;
  searchText?: (key: string) => string | undefined;
  custom?: boolean;
  icon?: (key: string) => ReactNode;
  missing?: string;
  separateAt?: string;
};

const position = { align: 'start', sideOffset: 6, collisionPadding: 12, className: 'overlay' } as const;

export function Picker({ id, label, options, value, disabled, onChange, searchable, searchText, custom, icon, missing, separateAt }: PickerProps) {
  const search = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const display = (key: string) => <>
    {icon?.(key)}
    <span>{Object.hasOwn(options, key) ? options[key] : missing ?? key}</span>
  </>;
  const entries = Object.entries(options);
  // The label replaces the trigger's text for screen readers, so a missing value is named in it.
  const props = { id, disabled, className: 'trigger', 'aria-label': Object.hasOwn(options, value) || !missing ? label : `${label}: ${missing}` };
  if (!searchable) {
    return <Select.Root value={value} onValueChange={next => { if (next !== null) onChange(next); }} items={options}>
      <Select.Trigger {...props} data-slot="select-trigger">{display(value)}{chevron}</Select.Trigger>
      <Select.Portal>
        <Select.Positioner {...position} alignItemWithTrigger={false}>
          <Select.Popup data-slot="select-content" className="menu">
            <Select.List className="options">
              {entries.map(([key, text]) => <Select.Item key={key} value={key} className="option" data-separated={key === separateAt || undefined} data-slot="select-item">
                {icon?.(key)}<Select.ItemText>{text}</Select.ItemText>
                <Select.ItemIndicator className="check"><Check size={16}/></Select.ItemIndicator>
              </Select.Item>)}
            </Select.List>
          </Select.Popup>
        </Select.Positioner>
      </Select.Portal>
    </Select.Root>;
  }
  const term = query.trim();
  const needle = term.toLowerCase();
  const matches = entries.filter(([key, text]) =>
    text.toLowerCase().includes(needle) || searchText?.(key)?.toLowerCase().includes(needle));
  if (custom && term && !Object.hasOwn(options, term)) matches.push([term, term]);
  return <Popover.Root open={open} onOpenChange={next => { setOpen(next); setQuery(''); }}>
    <Popover.Trigger {...props} data-slot="popover-trigger">{display(value)}{chevron}</Popover.Trigger>
    <Popover.Portal>
      <Popover.Positioner {...position}>
        <Popover.Popup data-slot="popover-content" className="menu" aria-label={label} initialFocus={search}

          onKeyDown={event => {
            if (event.nativeEvent.isComposing) return;
            const buttons = [...event.currentTarget.querySelectorAll('button')];
            const index = buttons.indexOf(event.target as HTMLButtonElement);
            if (event.key === 'Enter' && index < 0) {
              event.preventDefault();
              buttons[0]?.click();
            }
            if (!['ArrowDown', 'ArrowUp'].includes(event.key)) return;
            event.preventDefault();
            if (event.key === 'ArrowUp' && index === 0) event.currentTarget.querySelector('input')?.focus();
            else buttons[event.key === 'ArrowDown' ? index + 1 : index < 0 ? buttons.length - 1 : index - 1]?.focus();
          }}>
          <input ref={search} aria-label={'Search ' + label} placeholder={custom ? 'Find or add…' : 'Search…'}
            value={query} onChange={event => setQuery(event.target.value)} />
          <div className="options">
            {matches.map(([key]) => <button key={key} type="button" className="option" aria-pressed={key === value}
              onClick={() => { setOpen(false); setQuery(''); onChange(key); }}>
              {display(key)}{key === value && <span aria-hidden="true" className="check"><Check size={16}/></span>}
            </button>)}
            {!matches.length && <small className="block p-3">No matches</small>}
          </div>
        </Popover.Popup>
      </Popover.Positioner>
    </Popover.Portal>
  </Popover.Root>;
}
