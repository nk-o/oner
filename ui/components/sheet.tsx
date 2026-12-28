import { createContext, useContext, useEffect, useLayoutEffect, useRef, type MouseEventHandler, type ReactElement, type ReactNode, type RefObject } from 'react';
import { Drawer } from '@base-ui/react/drawer';
import { X } from 'lucide-react';
import { Toast } from './dock';
import { byKey, sending, single } from './controls';
import { offers, useDesk } from './desk';
import { settings } from './model';
import { useShelf } from './shelf';
import { usePanel } from './store';

export const Phone = createContext(false);

// Safari does not focus a tapped button. Without a Drawer.Trigger the drawer would return to an older one.
const remember: MouseEventHandler<HTMLButtonElement> = event => event.currentTarget.focus({preventScroll: true});
export function useSheetButton() {
  return useContext(Phone) ? {'aria-haspopup': 'dialog' as const, onClickCapture: remember} : undefined;
}

/** Changing the frame around an open form would unmount its fields halfway through a turn of the phone. Closed after one, it has another `button`, and Base UI gives the focus back to the one that is gone. */
export function useSheet(open: boolean, button?: () => HTMLElement | null | undefined) {
  const phone = useContext(Phone), frame = useRef(phone), was = useRef(open), other = was.current && !open && frame.current !== phone;
  if (!open) frame.current = phone;
  useLayoutEffect(() => {
    was.current = open;
    const to = other && document.activeElement === document.body && button?.();
    if (to) queueMicrotask(() => to.focus({preventScroll: true}));
  });
  return frame.current;
}

/** What a popup says and holds until it has gone: what opened it may know nothing of that any more. */
export function useHeld<T>(open: boolean, now: T) {
  const held = useRef(now);
  if (open) held.current = now;
  return held.current;
}

/** What the keys of a menu go through in a sheet: its lines, and the signs in a row above them. */
export const lines = ':is(.option,.o-chat-signs button):not(:disabled)';

// A field whose list comes and goes under it with every letter.
const seeks = '[type=search],[role=searchbox]';

/** The grip stays outside the scrollable part. One that is `headed` has a line of its own at the top, with its own way out. */
export function Sheet({trigger, button, open, setOpen, finalFocus, keys, ...shown}: {
  label: string; trigger?: ReactElement; button?: RefObject<HTMLButtonElement | null>; open: boolean; setOpen: (on: boolean) => void; children: ReactNode;
  headed?: boolean; finalFocus?: Drawer.Popup.Props['finalFocus']; keys?: Drawer.Popup.Props['onKeyDown'];
}) {
  // Settings are one page, whichever part of them the address names.
  const page = usePanel(state => settings === undefined ? state.page : 'settings'), on = useRef(page);
  const {label, children, headed} = useHeld(open, shown);
  const popup = useRef<HTMLDivElement>(null), shelf = useShelf(), desk = useDesk(), latest = useRef(desk);
  latest.current = desk;
  const keyed = useRef(false), typing = () => popup.current?.querySelector<HTMLElement>(':is(input,textarea):focus');
  // Whatever stood or stands under the finger, the second tap of a double one is not for it.
  useLayoutEffect(() => {
    if (!open) return;
    on.current = page;
    keyed.current = byKey();
    single();
    return () => single();
  }, [open]);
  // What was opened on one page does not lie over the next.
  useLayoutEffect(() => { if (open && on.current !== page) setOpen(false); }, [page]);
  useEffect(() => {
    if (!open) return;
    const viewport = visualViewport!;
    let reveal: HTMLElement | undefined;
    // Safari's tab bar and landscape keyboard together can leave even a negative visible height.
    function resize() {
      const sheet = popup.current, field = typing();
      if (!sheet || viewport.scale !== 1) return;
      // Under its heading, where that ends when the sheet is as tall as it gets, the line being typed needs room.
      const heading = sheet.querySelector('.o-caption') ?? sheet.querySelector('.o-handle')!;
      const room = viewport.height - parseFloat(getComputedStyle(sheet.parentElement!).paddingTop) - heading.getBoundingClientRect().bottom + sheet.getBoundingClientRect().top;
      // Save over the end of the form up to that line, and the line with Back over its start, give their places first.
      sheet.toggleAttribute('data-low', room - (sheet.querySelector<HTMLElement>('.o-beside-in > header')?.offsetHeight ?? 0) < 120);
      if (room >= 40) {
        (reveal ?? field)?.scrollIntoView({block: 'nearest'});
        reveal = undefined;
      } else if (field) {
        reveal = field;
        field.blur();
        latest.current?.show({text: 'Turn the phone upright to type'});
      }
    }
    viewport.addEventListener('resize', resize);
    return () => {
      viewport.removeEventListener('resize', resize);
      // A swipe takes the field away with the keyboard still in it. What saves on leaving its field, as a note does, saves then too.
      typing()?.blur();
    };
  }, [open]);
  return <Drawer.Root open={open} onOpenChange={(on, change) => {
    // An Escape held down puts away one thing.
    if (change.reason === 'escape-key' && change.event.repeat) return change.cancel();
    const words = on ? [] : [...popup.current?.querySelectorAll('[data-dirty],[data-typed]') ?? []];
    // While they are being saved, the answer is still to come here.
    const unsaved = words.find(form => change.reason !== 'close-press' || sending() || !form.hasAttribute('data-typed'));
    if (unsaved) {
      change.cancel();
      if (!shelf?.stays() && !offers(desk?.toast)) desk?.show({text: 'Unsaved changes here', unsaved});
      return;
    }
    // A short word is lost by accident only, not by the cross, and then nothing else holds the sheet for it.
    for (const form of words) form.removeAttribute('data-dirty');
    setOpen(on);
  }}>
    {trigger && <Drawer.Trigger ref={button} render={trigger} onKeyDown={keys && (event => {
      // As the button of a menu does. In a menu the arrows go on to the next line.
      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp' || event.currentTarget.matches('.option')) return;
      event.preventDefault();
      event.currentTarget.click();
    })}/>}
    <Drawer.Portal><Drawer.VirtualKeyboardProvider>
      <Drawer.Backdrop forceRender className="o-veil"/>
      <Drawer.Viewport className="o-tray">
        <Drawer.Popup ref={popup} className="o-sheet" onKeyDown={keys} onFocus={({target, currentTarget}) => {
          // It stays in its place from then on: the sheet is as tall as the window, whatever it finds.
          if (currentTarget.contains(target) && target.matches(seeks)) currentTarget.toggleAttribute('data-tall', true);
        }} onTouchStart={({target}) => {
          // The drawer follows no finger while words are selected, as a new name and a text to copy are from the start. By its upper edge it does.
          const field = document.activeElement;
          if ((field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) && field.selectionStart !== field.selectionEnd && (target as Element).closest('.o-handle,.o-caption,.o-brim')) field.selectionStart = field.selectionEnd;
        }} finalFocus={finalFocus} initialFocus={() => {
          // Search gets the keyboard here: `autoFocus` would come before the drawer remembers what to return to, and Safari shows no keyboard for a focus that comes later.
          // The sheet is still below the window. Told not to, Safari does not move the page to the field, which would end above the window once the sheet has risen.
          // `data-first` is what else starts with it: the one field of a short form, or text to copy by hand, which is read only and brings no keyboard.
          // A menu opened by a key starts on its first line, as one that is no sheet does, and another list in a narrow window on a computer in its search.
          // Without any of these the part that scrolls has the focus, so the keys of a computer scroll it.
          const body = popup.current!.querySelector<HTMLElement>('.settings-scroll,.o-deal,.o-thread-notes') ?? popup.current!.children[2] as HTMLElement;
          const first = popup.current!.querySelector<HTMLElement>(headed ? 'input' : ':focus,[data-first]') ??
            (keys ? keyed.current && body.querySelector<HTMLElement>(lines) : matchMedia('(hover: hover)').matches && popup.current!.querySelector<HTMLElement>(seeks));
          if (!first && !body.hasAttribute('tabindex')) body.tabIndex = -1;
          (first || body).focus({preventScroll: true});
          return false;
        }}>
          <div className="o-handle"/>
          <div className={headed ? 'sr-only' : 'o-caption'}><Drawer.Title>{label}</Drawer.Title>
            {!headed && <Drawer.Close className="o-act" aria-label="Close"><X size={18}/></Drawer.Close>}</div>
          <Phone.Provider value>{children}</Phone.Provider>
          <div className="o-brim"><Toast/></div>
        </Drawer.Popup>
      </Drawer.Viewport>
    </Drawer.VirtualKeyboardProvider></Drawer.Portal>
  </Drawer.Root>;
}
