// What opens from the sidebar opens beside it: to the left, level with the line that was pressed and always at the same edge, so it covers nothing the sidebar says.
import { createContext, useRef, useState, type ReactElement, type ReactNode, type RefObject } from 'react';
import { Popover } from '@base-ui/react/popover';
import { useToastHeight } from './desk';
import { useShelf } from './shelf';

/** Whether something stands in the sidebar. The same list opens under its button elsewhere. */
export const InSidebar = createContext(false);

/** The place beside the sidebar. A phone has none, and there it opens under the line. What grows while it is open keeps its place and moves up only as far as it must. It stays in the window also when its line leaves it. */
export const leftOf = (line: RefObject<HTMLElement | null>) => ({side: 'left', align: 'start', sideOffset: 6, alignOffset: -6, collisionPadding: 12, collisionAvoidance: {align: 'shift'}, sticky: true, anchor: () => line.current && {
  contextElement: line.current,
  getBoundingClientRect() {
    const {top, height} = line.current!.getBoundingClientRect(), {left, width} = line.current!.closest('.o-beside-in')!.getBoundingClientRect();
    return new DOMRect(left, top, width, height);
  },
}} as const);

/** A card of its own beside the sidebar. While what is written there is not saved, it stays open, and no other opens over it. */
export function Flyout({label, trigger, title, note, className = '', children}: {label: string; trigger: ReactElement; title?: string; note?: string; className?: string; children: ReactNode | ((close: () => void) => ReactNode)}) {
  const [open, set] = useState(false), {stays} = useShelf(), tall = useToastHeight('.o-beside', open), line = useRef<HTMLButtonElement>(null), popup = useRef<HTMLDivElement>(null);
  // The message with the Undo of what was changed there lies outside, and a press on it must not close the card.
  const said = (event: Event) => [event.target, (event as FocusEvent).relatedTarget].some(at => at instanceof Element && at.closest('.o-toast'));
  const dirty = () => !!popup.current?.querySelector('[data-dirty]');
  // On a phone the card lies over the sidebar, and that message stands 28px above the end of the window.
  const place = {...leftOf(line), ...(!!tall && innerWidth <= 760 && {collisionPadding: {top: 12, left: 12, right: 12, bottom: tall + 36}})};
  return <Popover.Root open={open} onOpenChange={(on, {event}) => { if (on ? !stays() : !said(event) && !(dirty() && stays())) set(on); }}>
    <Popover.Trigger ref={line} render={trigger}/>
    <Popover.Portal><Popover.Positioner className="overlay" {...place}><Popover.Popup ref={popup} className={'o-pop o-flyout ' + className} aria-label={label}>
      {title && <header><strong>{title}</strong>{note && <small>{note}</small>}</header>}{typeof children === 'function' ? children(() => set(false)) : children}</Popover.Popup></Popover.Positioner></Popover.Portal></Popover.Root>;
}
