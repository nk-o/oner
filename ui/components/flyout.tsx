// What opens from the sidebar opens beside it: to the left, level with the line that was pressed and always at the same edge, so it covers nothing the sidebar says.
import { createContext, useRef, useState, type ReactElement, type ReactNode, type RefObject } from 'react';
import { Popover } from '@base-ui/react/popover';
import { Sheet, useSheet } from './sheet';
import { useShelf } from './shelf';

/** Whether something stands in the sidebar. The same list opens under its button elsewhere. */
export const InSidebar = createContext(false);

export function leftOf(line: RefObject<HTMLElement | null>) {
  return {side: 'left', align: 'start', sideOffset: 6, alignOffset: -6, sticky: true, collisionPadding: 12,
    collisionAvoidance: {align: 'shift', fallbackAxisSide: 'none'}, anchor: () => line.current && {
      contextElement: line.current,
      getBoundingClientRect() {
        const {top, height} = line.current!.getBoundingClientRect(), {left, width} = line.current!.closest('.o-beside-in')!.getBoundingClientRect(), {offsetTop, height: tall} = visualViewport!;
        // A line scrolled out of the window leaves what it opened at that end of it.
        return new DOMRect(left, Math.max(offsetTop + 6 - height, Math.min(top, offsetTop + tall - 6)), width, height);
      },
    }} as const;
}

/** A card of its own beside the sidebar. While what is written there is not saved, it stays open, and no other opens over it. */
export function Flyout({label, trigger, title, note, className = '', children}: {label: string; trigger: ReactElement; title?: string; note?: string; className?: string; children: ReactNode | ((close: () => void) => ReactNode)}) {
  const [open, set] = useState(false), {stays} = useShelf(), line = useRef<HTMLButtonElement>(null), popup = useRef<HTMLDivElement>(null);
  const name = 'o-pop o-flyout ' + className;
  const content = typeof children === 'function' ? children(() => set(false)) : children;
  if (useSheet(open, () => line.current)) return <Sheet label={title ?? label} trigger={trigger} button={line} open={open} setOpen={on => { if (!on || !stays()) set(on); }}>
    <div className={name} tabIndex={-1}>{note && <small>{note}</small>}{content}</div></Sheet>;
  // The message with the Undo of what was changed there lies outside, and a press on it must not close the card.
  const said = (event: Event) => [event.target, (event as FocusEvent).relatedTarget].some(at => at instanceof Element && at.closest('.o-toast'));
  const dirty = () => !!popup.current?.querySelector('[data-dirty]');
  return <Popover.Root open={open} onOpenChange={(on, {event}) => { if (on ? !stays() : !said(event) && !(dirty() && stays())) set(on); }}>
    <Popover.Trigger ref={line} render={trigger}/>
    <Popover.Portal><Popover.Positioner className="overlay" {...leftOf(line)}><Popover.Popup ref={popup} className={name} aria-label={label}>
      {title && <header><strong>{title}</strong>{note && <small>{note}</small>}</header>}{content}</Popover.Popup></Popover.Positioner></Popover.Portal></Popover.Root>;
}
