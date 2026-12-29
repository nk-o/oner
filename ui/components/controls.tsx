import { ChevronDown } from 'lucide-react';
import { useEffect, useLayoutEffect, useState, useRef, type ReactElement, type ReactNode, type RefObject } from 'react';
import { Popover } from '@base-ui/react/popover';
import { Tooltip } from '@base-ui/react/tooltip';
import { Dialog } from '@base-ui/react/dialog';
import { Chip } from './choose';
import { keep, useDesk } from './desk';
import { Toast } from './dock';
import { Sheet, useHeld, useSheet } from './sheet';
import type { Option } from './fields';

// How many forms wait for the server.
let sent = 0;
/** Whether one does. The keyboard is nowhere meanwhile, so a letter typed on changes no record. */
export const sending = () => sent > 0;

/** What waits for the server is disabled and lets go of the keyboard. Held before that, it comes back once the wait is over, or goes to what holds the form when its button is gone or has nothing more to save. */
export function useHold(busy: boolean) {
  const held = useRef<(HTMLElement | null)[]>(null);
  useEffect(() => {
    if (busy) { sent++; return () => { sent--; }; }
    if (!held.current) return;
    const at = held.current.find(node => node?.isConnected && !node.matches(':disabled'));
    held.current = null;
    if (document.activeElement === document.body) at?.focus({preventScroll: true});
  }, [busy]);
  return () => { const at = document.activeElement as HTMLElement; held.current = [at, at.closest<HTMLElement>('.o-pop,.o-beside,.dialog,article')]; };
}

/** A form's way to the server: what it sends cannot be sent twice, and a refusal stands in the form. */
export function useSend() {
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const hold = useHold(busy);
  async function send(run: () => Promise<unknown>) {
    if (busy) return;
    hold();
    setBusy(true);
    setError('');
    try { await run(); } catch (problem) { setError((problem as Error).message); } finally { setBusy(false); }
  }
  return {busy, error, send};
}

const reveal = (node: Element | null) => { node?.scrollIntoView({block: 'nearest'}); };
/** Why a form was not saved. It stands at its end, and comes in sight also where the form is longer than its card. */
export const Refused = ({error}: {error: string}) => error ? <p role="alert" ref={reveal}>{error}</p> : null;

/** The texts a field has held since the first private one, and whether each was private. */
export type Marks = Map<string, boolean>;
export const leave = (marks: Marks, text: string, mine: boolean) => { if (mine || marks.size) marks.set(text, mine); };
/** Whether the words now in a field are private. A field that was cleared starts anew. Undo and redo bring each text back as it was;
 * one the field never held can be put together from private words, so it is private too. */
export function stillMine(marks: Marks, {currentTarget: {value}, nativeEvent}: {currentTarget: {value: string}; nativeEvent: Event}, mine: boolean) {
  if (!value) return false;
  return (nativeEvent as InputEvent).inputType?.startsWith('history') ? marks.get(value) ?? !!marks.size : mine;
}

const entered = new WeakSet<Element>();
/** For `onFocus` of a field that can open with words in it: the browser puts the caret before them, and the person goes on after them. A press chooses its own place, and later the caret stays where the person left it. */
export function atEnd({currentTarget: field}: {currentTarget: HTMLTextAreaElement}) {
  if (!entered.has(field) && !field.selectionEnd && !field.matches(':active')) {
    field.setSelectionRange(field.value.length, field.value.length);
    field.scrollTop = field.scrollHeight;
  }
  entered.add(field);
}

/** Tells the page how tall a box at its end is, as `name`: what lies over the end, and what scrolls there, stays above that box. */
export function useHeight(name: string, box: RefObject<HTMLElement | null>, on = true) {
  useLayoutEffect(() => {
    if (!on) return;
    const node = box.current!, {style} = node.closest<HTMLElement>('.o-main')!, watch = new ResizeObserver(() => style.setProperty(name, node.offsetHeight + 'px'));
    watch.observe(node);
    return () => { watch.disconnect(); style.removeProperty(name); };
  }, [on]);
}

/** Which form of a list is open, by its key. Once it closes, the focus goes to the button that opens one. */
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

// The keyboard asks what a control does by coming to it with Tab. Where a list, a card or a page that closed gives the focus back, or a form puts it, there is nothing to explain.
let tabbed = false;
addEventListener('keydown', ({key}) => { tabbed = key === 'Tab'; }, true);

export function Tip({ label, children, disabled, side }: {label: string; children: ReactElement; disabled?: boolean; side?: 'right'}) {
  return <Tooltip.Root disabled={disabled} onOpenChange={(on, change) => { if (on && change.reason === 'trigger-focus' && !tabbed) change.cancel(); }}>
    <Tooltip.Trigger render={children} delay={450}/>
    <Tooltip.Portal><Tooltip.Positioner className="overlay" side={side} sideOffset={7} collisionPadding={10}>
      <Tooltip.Popup role="tooltip" data-slot="tooltip-content" className="tooltip">{label}</Tooltip.Popup>
    </Tooltip.Positioner></Tooltip.Portal>
  </Tooltip.Root>;
}

/** `headed`: a search with its own cross at the top, which is what a sheet of it opens with. */
export function Modal({ title, open, onClose, headed, finalFocus, children }: {
  title: string; open: boolean; onClose: () => void; headed?: boolean; finalFocus?: () => HTMLElement | null | undefined; children: ReactNode;
}) {
  const held = useHeld(open, {title, children}), desk = useDesk(), popup = useRef<HTMLDivElement>(null);
  if (useSheet(open)) return <Sheet label={title} open={open} setOpen={onClose} headed={headed}
    finalFocus={title === 'Settings' ? () => document.querySelector<HTMLElement>('.o-burger') : finalFocus}>
    <div className="dialog" data-slot="dialog-content" tabIndex={-1}>{children}</div></Sheet>;
  return <Dialog.Root open={open} onOpenChange={value => {
    const unsaved = !value && popup.current?.querySelector('[data-dirty]');
    if (unsaved) keep(desk, unsaved);
    else if (!value) onClose();
  }}>
    <Dialog.Portal>
      <Dialog.Backdrop className="backdrop"/>
      <Dialog.Popup ref={popup} data-slot="dialog-content" className="dialog" finalFocus={finalFocus}>
        <Dialog.Title className="sr-only">{held.title}</Dialog.Title>
        {held.children}
      </Dialog.Popup>
      {popup.current?.contains(desk?.toast?.unsaved ?? null) && <Toast/>}
    </Dialog.Portal>
  </Dialog.Root>;
}

// A closing popup can still be mounted while another control takes focus.
export const overlaid = (popups = '[role=dialog],.menu') =>
  [...document.querySelectorAll(popups)].some(popup => !popup.hasAttribute('data-closed') && popup.checkVisibility());

/** Base UI returns the focus of a closing menu even when the person, or what the menu opened, has put it into a field or another menu meanwhile. `away` says so for the menu whose popup takes `popup`. */
export function useAway() {
  const own = useRef<Element | null>(null);
  return {
    // A row that moves takes its menu along before it closes, so the popup is remembered once it is gone.
    popup: (node: Element | null) => { if (node) own.current = node; },
    away() {
      const {activeElement: focused, body} = document, sheet = focused?.closest('.o-sheet');
      let menu = focused?.closest('.menu');
      // A submenu belongs to the menu that holds its trigger, and on a phone so does a list in a sheet of its own.
      for (let from; (from = menu && document.getElementById(menu.getAttribute('aria-labelledby') ?? '')?.closest('.menu'));) menu = from;
      return focused !== body && menu !== own.current && !sheet?.contains(own.current) && !sheet?.querySelector('[data-inner]');
    },
  };
}

// The press being handled, for what comes or goes by one without being told which, and the latest one.
let pressed: MouseEvent | undefined, last: MouseEvent | undefined;
addEventListener('click', event => {
  pressed = last = event;
  stood = reach;
  // The second of a double press goes only where a control of the same name still is, so Skip in sorting keeps its pace.
  single(event, worked(event.target));
  setTimeout(() => { pressed = undefined; });
}, true);
/** Whether what comes now comes by a key: a press by the keyboard has no count. */
export const byKey = () => !pressed?.detail;
/** Whether what comes now comes by a press or a key at all. */
export const pressing = () => !!pressed;

// Where a key went down. Held on, Enter writes more lines in a text it began in, and has pressed everything else already.
let held: EventTarget | null;
addEventListener('keydown', event => {
  if (!event.repeat) held = event.target;
  else if (event.key === 'Enter' && (event.target !== held || !(held as Element).matches?.('textarea,[contenteditable]'))) {
    event.preventDefault();
    event.stopImmediatePropagation();
  }
}, true);

const controls = 'button,a,label,input,textarea', step = 8;
/** What a press at `at` works, by the name a person knows it by. */
export const worked = (at: EventTarget | null) => {
  const on = (at as Element).closest(controls);
  return on?.getAttribute('aria-label') ?? (on?.textContent || on);
};
// The other controls in sight around the finger as it came down, for the next press and for the latest one. A quick press at a point where one of them was, and is still as it was, is meant for it.
let reach: {x: number; y: number; on: Element; as: string}[] = [], stood = reach;
const standing = (on: Element) => { const {x, y} = on.getBoundingClientRect(); return [worked(on), x, y].join(); };
addEventListener('pointerdown', ({clientX, clientY, target}) => {
  const own = (target as Element).closest?.(controls);
  reach = [];
  for (let x = clientX - 24; x <= clientX + 24; x += step) for (let y = clientY - 24; y <= clientY + 24; y += step) {
    const on = document.elementFromPoint(x, y)?.closest(controls);
    if (on && on !== own) reach.push({x, y, on, as: standing(on)});
  }
}, true);
/** Keeps the second press of a double one off whatever the first opens under it, except what is the `same` control by name. A press at another place or on what stood in sight there, and the keyboard, whose clicks have no count, work at once. */
export function single(press: {detail: number; clientX: number; clientY: number} | undefined = pressed, same?: ReturnType<typeof worked>) {
  if (!press?.detail) return;
  const {clientX, clientY} = press;
  const stop = new AbortController();
  let again = false, finger = false;
  for (const name of ['pointerdown', 'mousedown', 'touchstart', 'touchend', 'pointerup', 'mouseup', 'click']) addEventListener(name, event => {
    const at = event as PointerEvent;
    if (name === 'pointerdown') finger = at.pointerType !== 'mouse';
    // The presses of a mouse the browser counts itself. Of a finger the second is one that comes soon at the same place.
    if (name === (finger ? 'pointerdown' : 'mousedown')) {
      const on = (at.target as Element).closest(controls), box = on?.getBoundingClientRect();
      // At its very edge the nearest point looked at lies beside it, so that is sought a little inside.
      const near = (at: number, from: number, to: number, was: number) => Math.abs(Math.max(from + step / 2, Math.min(at, to - step / 2)) - was) <= step / 2;
      const beside = !!box && stood.some(was => was.on === on && was.as === standing(on) && near(at.clientX, box.left, box.right, was.x) && near(at.clientY, box.top, box.bottom, was.y));
      again = (finger || at.detail > 1) && Math.hypot(at.clientX - clientX, at.clientY - clientY) < 24 && (same === undefined || worked(at.target) !== same) && !beside;
      if (!again) stop.abort();
    }
    if (!again || name === 'click' && !at.detail) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (name === 'click') stop.abort();
  }, {capture: true, passive: false, signal: stop.signal});
  setTimeout(() => stop.abort(), 500);
}

/** Another page has come, by a link at once or by going back a moment after the press: the second one of a double press is not for it either. */
export const turned = () => { if (last && performance.now() - last.timeStamp < 500) single(last); };

/** Without a trigger it opens by `state` beside the element `anchor` finds, or the whole row it is in. */
export function Pop({trigger, tip, anchor, label, children, side, align = 'end', className = '', state}: {
  state?: [boolean, (open: boolean) => void]; trigger?: ReactElement; tip?: string; anchor?: () => Element | null; label: string; children: ReactNode | ((close: () => void) => ReactNode);
  side?: 'right'; align?: 'start' | 'end'; className?: string;
}) {
  const own = useState(false), [open,setOpen] = state ?? own, opener = useRef<HTMLButtonElement>(null);
  const content = typeof children === 'function' ? children(() => setOpen(false)) : children;
  if (useSheet(open, () => opener.current)) return <Sheet label={label} trigger={trigger} button={opener} open={open} setOpen={setOpen} finalFocus={anchor && (() => {
    const row = anchor() as HTMLElement | null;
    return row?.closest('.o-item')?.querySelector<HTMLElement>('.o-act') ?? row;
  })}>
    <div className={'o-pop ' + className} tabIndex={-1}>{content}</div></Sheet>;
  const button = trigger && <Popover.Trigger ref={opener} render={trigger}/>;
  // A dialog or a row's menu opened from here, such as the logo editor, lies outside the popover and must not close it.
  // Nor does the message with the Undo of what was changed there: over the page it would move away under the press.
  const said = (event: Event) => [event.target, (event as FocusEvent).relatedTarget].some(at => at instanceof Element && at.closest(anchor ? '.o-heard' : '.o-toast'));
  return <Popover.Root open={open} onOpenChange={(next, {event}) => { if (next || !overlaid('.dialog,.menu') && !said(event)) setOpen(next); }}>
    {button && tip ? <Tip disabled={open} side={side} label={tip}>{button}</Tip> : button}
    <Popover.Portal><Popover.Positioner className="overlay" anchor={anchor && (() => { const at = anchor(); return at?.closest('.o-item') ?? at; })} side={side} align={align} sideOffset={8} collisionPadding={12}>
      <Popover.Popup className={'o-pop ' + className} aria-label={label} finalFocus={anchor && (() => anchor() as HTMLElement | null)}>{content}</Popover.Popup>
    </Popover.Positioner></Popover.Portal>
  </Popover.Root>;
}

export function Picker({label, options, value, onChange, searchable, searchText, icon, missing}: {
  label: string; options: Record<string, string>; value: string; onChange: (value: string) => void; searchable?: boolean; searchText?: (key: string) => string | undefined;
  icon?: (key: string) => ReactNode; missing?: string;
}) {
  const text = Object.hasOwn(options, value) ? options[value] : missing ?? value;
  const list: Option[] = Object.entries(options).map(([key, name]) => ({value: key, label: name, icon: icon?.(key), words: searchText?.(key)}));
  return <Chip arrow name={Object.hasOwn(options, value) || !missing ? label : `${label}: ${missing}`}
    field={{key: label.toLowerCase(), label, value, text, empty: text, icon: icon?.(value), groups: [list], set: onChange, find: searchable}}/>;
}
