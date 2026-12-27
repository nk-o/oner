// The sidebar at the edge of the window, one for every page. Where the window has room it is a column beside the page; elsewhere it comes over the page.
import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { PanelRight } from 'lucide-react';
import { overlaid, single, Tip } from './controls';
import { Toast } from './dock';
import { InSidebar } from './flyout';
import { kept, opened, place, placePath } from './model';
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

export function useBesideState(notes: boolean) {
  const fits = useRoom(notes), [wanted, want] = useState(wantedAtFirst), [over, setOver] = useState(false), [box, setBox] = useState<HTMLElement | null>(null);
  // Changing the window or the rail must not hide a form that prevents leaving this page, nor the line an open list hangs on.
  useLayoutEffect(() => {
    setOver(!!document.querySelector('.o-beside [data-popup-open], :is(.o-beside,.o-flyout) [data-dirty]'));
  }, [fits]);
  const shown = fits && wanted || over;
  function turn(on = !shown) {
    if (!fits) return setOver(on);
    setOver(false);
    kept('beside', on ? 'on' : 'off');
    want(on);
  }
  /** `docked`: it stands beside the page, which then leaves to it what it shows. `lifted`: it lies over the page. */
  return {fits, shown, docked: fits && shown, lifted: over && !fits, turn, lower: () => setOver(false), box, setBox};
}
export const BesideContext = createContext<ReturnType<typeof useBesideState>>(null!);
export const useBeside = () => useContext(BesideContext);

/** What a page puts into the sidebar. */
export function InBeside({children}: {children: ReactNode}) {
  const {box} = useBeside();
  return box && createPortal(<InSidebar.Provider value>{children}</InSidebar.Provider>, box);
}

export function Beside() {
  const {fits, shown, lifted, turn, lower, setBox} = useBeside(), {stays} = useShelf(), page = usePanel(state => state.page);
  const aside = useRef<HTMLElement>(null), toggle = useRef<HTMLButtonElement>(null), held = useRef(false);
  // Another page starts at the top of its sidebar; whose work a list shows does not make it another. One that lay over the last page gives way to either.
  useLayoutEffect(() => { aside.current!.scrollTop = 0; }, [opened ? page : placePath({...place, person: undefined, team: undefined})]);
  useLayoutEffect(lower, [page]);
  // Over the page the sidebar is on its own: the page behind it waits, Escape puts it away and the keyboard goes back to its button.
  useEffect(() => {
    if (!lifted) return;
    const behind = document.querySelectorAll<HTMLElement>('.o-main,.o-left');
    behind.forEach(node => node.inert = true);
    if (!aside.current!.contains(document.activeElement) && !overlaid()) aside.current!.focus({preventScroll: true});
    const key = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || overlaid()) return;
      event.preventDefault();
      if (!aside.current?.querySelector('[data-dirty]')) lower();
    };
    // What leads into the page, or changes what it shows, gives way to it; what opens in the sidebar itself does not.
    const led = (event: MouseEvent) => { if ((event.target as Element).closest('.o-outline button,.o-latest,button.o-line-fact:not([aria-expanded])')) lower(); }, side = aside.current!;
    addEventListener('keydown', key, true);
    side.addEventListener('click', led);
    return () => {
      behind.forEach(node => node.inert = false);
      removeEventListener('keydown', key, true);
      side.removeEventListener('click', led);
      // A record opened from it has the keyboard already.
      if (side.inert && (document.activeElement === document.body || side.contains(document.activeElement))) toggle.current?.focus({preventScroll: true});
    };
  }, [lifted]);
  // Put away, it gives the keyboard back to its button, which is no reason to explain the button.
  const [before, keep] = useState(lifted), label = shown ? 'Hide details' : 'Show details';
  useEffect(() => keep(lifted), [lifted]);
  return <>
    {/* A press beside puts away one thing at a time: first what opened from the sidebar, then the sidebar. */}
    {lifted && <button type="button" className="o-dim" tabIndex={-1} aria-label="Hide details" onPointerDownCapture={() => { held.current = overlaid(); }} onClick={event => { if (!held.current && !stays()) { single(event); lower(); } held.current = false; }}/>}
    <aside ref={aside} id="beside" className="o-beside" aria-label="Details" tabIndex={-1} data-docked={fits || undefined} data-open={shown || undefined} inert={!shown}>
      <div className="o-beside-in" ref={setBox}/>{lifted && <Toast/>}</aside>
    <Tip label={label} disabled={before && !lifted}><button ref={toggle} type="button" className="o-round o-toggle" aria-label={label} aria-expanded={shown} aria-controls="beside" onClick={() => { if (!shown || !stays()) turn(); }}><PanelRight size={18}/></button></Tip></>;
}
