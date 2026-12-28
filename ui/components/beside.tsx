// The sidebar at the edge of the window, one for every page. Where the window has room it is a column beside the page; elsewhere it comes over the page.
import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { PanelRight } from 'lucide-react';
import { overlaid, single, Tip, worked } from './controls';
import { Toast } from './dock';
import { InSidebar } from './flyout';
import { kept, opened, place, placePath } from './model';
import { Phone, Sheet, useSheet } from './sheet';
import { useShelf } from './shelf';
import { usePanel } from './store';

// Its own width, and the least it leaves beside it: the page, and the notes while they are open.
const width = 312, least = (notes: boolean) => width + (notes ? 900 : 700);
/** Whether all of it fits before the page is there to be measured. */
export const fitsAtFirst = (side: number, notes: boolean) => innerWidth - (innerWidth <= 760 ? 0 : side) >= least(notes);
export const wantedAtFirst = () => kept('beside') !== 'off';

function useRoom(notes: boolean) {
  const [fits, set] = useState(false);
  useLayoutEffect(() => {
    const app = document.querySelector<HTMLElement>('.o-app')!, list = app.querySelector<HTMLElement>('.o-left')!;
    // On a phone the project list is a drawer and takes no room.
    const look = () => set(app.clientWidth - (getComputedStyle(list).position === 'absolute' ? 0 : list.offsetWidth) >= least(notes));
    const watch = new ResizeObserver(look);
    look();
    for (const part of [app, list]) watch.observe(part);
    return () => watch.disconnect();
  }, [notes]);
  return fits;
}

// Changing the window or the rail must not hide a form that prevents leaving this page, nor the line an open list hangs on.
const holds = () => !!document.querySelector('.o-beside [data-popup-open], :is(.o-beside,.o-flyout) [data-dirty]');

// Two tasks may have one name, and that of a property ends with its value.
const lineOf = (line: Element) => line.getAttribute('data-field') ?? [worked(line), line.getAttribute('href')].join();

export function useBesideState(notes: boolean) {
  // A phone never has the room, and the room is measured only after the window has become one.
  const phone = useContext(Phone), fits = useRoom(notes) && !phone, [wanted, want] = useState(wantedAtFirst), [over, setOver] = useState(false), [box, setBox] = useState<HTMLElement | null>(null);
  const opener = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => setOver(holds()), [fits]);
  // Once the window is wide enough it stands beside the page again and is a sheet no more. The other way what holds it is still in the page here, and a sheet would take its place.
  const shown = fits && wanted || over, held = useRef('');
  const sheet = useSheet(over || phone && holds(), () => [...document.querySelectorAll<HTMLElement>('.o-beside :is(a,button)')].find(line => lineOf(line) === held.current) ?? document.querySelector<HTMLElement>('.o-toggle'));
  // With room beside the page they stay in the sheet only for what holds them there, and that goes without the window changing.
  useEffect(() => {
    if (!fits || !sheet) return;
    const look = () => { const line = document.querySelector('.o-beside [data-popup-open]') ?? document.activeElement!.closest('.o-beside :is(a,button)'); if (line) held.current = lineOf(line); setOver(holds()); }, watch = new MutationObserver(look);
    look();
    watch.observe(document.body, {subtree: true, childList: true, attributeFilter: ['data-dirty', 'data-popup-open']});
    return () => watch.disconnect();
  }, [fits, sheet]);
  function turn(on = !shown, from?: HTMLElement) {
    if (on) opener.current = from ?? null;
    if (!fits) return setOver(on);
    setOver(false);
    kept('beside', on ? 'on' : 'off');
    want(on);
  }
  /** `docked`: it stands beside the page, which then leaves to it what it shows. `lifted`: it lies over the page. */
  return {fits, shown, docked: fits && shown, lifted: over && !fits, turn, lower: () => setOver(false), box, setBox, sheet, opener};
}
export const BesideContext = createContext<ReturnType<typeof useBesideState>>(null!);
export const useBeside = () => useContext(BesideContext);

const leads = '.o-outline button,.o-latest,button.o-line-fact:not([aria-expanded])';
/** What a page puts into the sidebar. */
export function InBeside({children}: {children: ReactNode}) {
  const {box, sheet, shown, lower, opener} = useBeside(), {stays} = useShelf();
  const content = <InSidebar.Provider value>{children}</InSidebar.Provider>;
  // Keep the lists and cards inside this drawer in React, even though they portal above it.
  if (sheet) return <Sheet label="Details" headed open={shown} setOpen={lower} finalFocus={() => {
    // Wait for the new page to take focus before deciding whether to give it back.
    queueMicrotask(() => {
      if (document.activeElement === document.body) (opener.current ?? document.querySelector<HTMLElement>('.o-toggle'))?.focus({preventScroll: true});
    });
    return false;
  }}>
    <aside id="beside" className="o-beside" aria-label="Details" data-open onClick={event => {
      const target = event.target as Element;
      if (event.currentTarget.contains(target) && target.closest(leads)) lower();
    }}>
      <div className="o-beside-in">{content}</div>
    </aside>
    <button className="o-round o-toggle" type="button" aria-label="Hide details" aria-expanded aria-controls="beside" onClick={() => { if (!stays()) lower(); }}><PanelRight size={18}/></button>
  </Sheet>;
  return box && createPortal(content, box);
}

export function Beside() {
  const {fits, shown, lifted, turn, lower, setBox, sheet} = useBeside(), {stays} = useShelf(), page = usePanel(state => state.page);
  const aside = useRef<HTMLElement>(null), toggle = useRef<HTMLButtonElement>(null), held = useRef(false);
  // Another page starts at the top of its sidebar; whose work a list shows does not make it another. One that lay over the last page gives way to either.
  useLayoutEffect(() => { if (aside.current) aside.current.scrollTop = 0; }, [opened ? page : placePath({...place, person: undefined, team: undefined})]);
  useLayoutEffect(lower, [page]);
  // Over the page the sidebar is on its own: the page behind it waits, Escape puts it away and the keyboard goes back to its button.
  useEffect(() => {
    if (!lifted || sheet) return;
    const behind = document.querySelectorAll<HTMLElement>('.o-main,.o-left');
    behind.forEach(node => node.inert = true);
    if (!aside.current!.contains(document.activeElement) && !overlaid()) aside.current!.focus({preventScroll: true});
    const key = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.repeat || event.isComposing || event.defaultPrevented || overlaid()) return;
      event.preventDefault();
      if (!aside.current?.querySelector('[data-dirty]')) lower();
    };
    // What leads into the page, or changes what it shows, gives way to it; what opens in the sidebar itself does not.
    const led = (event: MouseEvent) => { if ((event.target as Element).closest(leads)) lower(); }, side = aside.current!;
    addEventListener('keydown', key, true);
    side.addEventListener('click', led);
    return () => {
      behind.forEach(node => node.inert = false);
      removeEventListener('keydown', key, true);
      side.removeEventListener('click', led);
      // A record opened from it has the keyboard already.
      if (side.inert && (document.activeElement === document.body || side.contains(document.activeElement))) toggle.current?.focus({preventScroll: true});
    };
  }, [lifted, sheet]);
  const label = shown ? 'Hide details' : 'Show details';
  if (sheet) return <button type="button" className="o-round o-toggle" aria-label={label} aria-expanded={shown} aria-controls="beside" onClick={event => turn(true, event.currentTarget)}><PanelRight size={18}/></button>;
  return <>
    {/* A press beside puts away one thing at a time: first what opened from the sidebar, then the sidebar. */}
    {lifted && <button type="button" className="o-dim" tabIndex={-1} aria-label="Hide details" onPointerDownCapture={() => { held.current = overlaid(); }} onClick={event => { if (!held.current && !stays()) { single(event); lower(); } held.current = false; }}/>}
    <aside ref={aside} id="beside" className="o-beside" aria-label="Details" tabIndex={-1} data-docked={fits || undefined} data-open={shown || undefined} inert={!shown}>
      <div className="o-beside-in" ref={setBox}/>{lifted && <Toast/>}</aside>
    <Tip label={label}><button ref={toggle} type="button" className="o-round o-toggle" aria-label={label} aria-expanded={shown} aria-controls="beside" onClick={() => { if (!shown || !stays()) turn(); }}><PanelRight size={18}/></button></Tip></>;
}
