import { createContext, useContext, useEffect, useLayoutEffect, useRef, type MouseEventHandler, type ReactElement, type ReactNode } from 'react';
import { Drawer } from '@base-ui/react/drawer';
import { X } from 'lucide-react';
import { Toast } from './dock';
import { single, worked } from './controls';
import { useDesk } from './desk';
import { useShelf } from './shelf';
import { usePanel } from './store';

export const Phone = createContext(false);

// Safari does not focus a tapped button. Without a Drawer.Trigger the drawer would return to an older one.
const remember: MouseEventHandler<HTMLButtonElement> = event => event.currentTarget.focus({preventScroll: true});
export function useSheetButton() {
  return useContext(Phone) ? {'aria-haspopup': 'dialog' as const, onClickCapture: remember} : undefined;
}

/** Changing the frame around an open form would unmount its fields halfway through a turn of the phone. */
export function useSheet(open: boolean) {
  const phone = useContext(Phone), frame = useRef(phone);
  if (!open) frame.current = phone;
  return frame.current;
}

/** The grip stays outside the scrollable part. One that is `headed` has a line of its own at the top, with its own way out. */
export function Sheet({label, trigger, open, setOpen, children, headed, finalFocus, keys}: {
  label: string; trigger?: ReactElement; open: boolean; setOpen: (on: boolean) => void; children: ReactNode;
  headed?: boolean; finalFocus?: Drawer.Popup.Props['finalFocus']; keys?: Drawer.Popup.Props['onKeyDown'];
}) {
  const popup = useRef<HTMLDivElement>(null), shelf = useShelf(), desk = useDesk(), page = usePanel(state => state.page), on = useRef(page);
  // Whatever stood or stands under the finger, the second tap of a double one is not for it.
  useLayoutEffect(() => {
    if (!open) return;
    on.current = page;
    single();
    return () => single();
  }, [open]);
  // What was opened on one page does not lie over the next.
  useLayoutEffect(() => { if (open && on.current !== page) setOpen(false); }, [page]);
  useEffect(() => {
    if (!open || !visualViewport) return;
    const viewport = visualViewport;
    let reveal: HTMLElement | undefined;
    // Safari's tab bar and landscape keyboard together can leave even a negative visible height.
    function resize() {
      const sheet = popup.current, heading = sheet?.querySelector('.o-caption'), field = sheet?.querySelector<HTMLElement>(':is(input,textarea):focus');
      if (!sheet || viewport.scale !== 1) return;
      // Under its heading, where that ends when the sheet is as tall as it gets, the line being typed needs room.
      const taken = heading ? parseFloat(getComputedStyle(sheet.parentElement!).paddingTop) + heading.getBoundingClientRect().bottom - sheet.getBoundingClientRect().top : 0;
      const room = viewport.height - taken;
      // Save gives its place over the form up to that line first.
      sheet.toggleAttribute('data-low', room < 120);
      if (room >= 60) {
        (reveal ?? field)?.scrollIntoView({block: 'nearest'});
        reveal = undefined;
      } else if (field) {
        reveal = field;
        field.blur();
        desk?.show({text: 'Turn the phone upright to type'});
      }
    }
    viewport.addEventListener('resize', resize);
    return () => viewport.removeEventListener('resize', resize);
  }, [open]);
  return <Drawer.Root open={open} onOpenChange={(on, change) => {
    const words = on ? [] : [...popup.current?.querySelectorAll('[data-dirty],[data-typed]') ?? []];
    const unsaved = words.find(form => change.reason !== 'close-press' || !form.hasAttribute('data-typed'));
    if (unsaved) {
      change.cancel();
      if (!shelf?.stays() && !desk?.toast?.undo) desk?.show({text: 'Unsaved changes here', unsaved});
      return;
    }
    // A short word is lost by accident only, not by the cross, and then nothing else holds the sheet for it.
    for (const form of words) form.removeAttribute('data-dirty');
    setOpen(on);
  }}>
    {trigger && <Drawer.Trigger render={trigger}/>}
    <Drawer.Portal><Drawer.VirtualKeyboardProvider>
      <Drawer.Backdrop forceRender className="o-veil"/>
      <Drawer.Viewport className="o-tray">
        {/* What changes in the sheet under the finger is not for the second tap either. */}
        <Drawer.Popup ref={popup} className="o-sheet" onKeyDown={keys} onClickCapture={event => single(event, worked(event.target))} finalFocus={finalFocus} initialFocus={() => {
          // Search gets the keyboard here: `autoFocus` would come before the drawer remembers what to return to, and Safari shows no keyboard for a focus that comes later.
          // The sheet is still below the window. Told not to, Safari does not move the page to the field, which would end above the window once the sheet has risen.
          // Text to copy by hand is read only: it brings no keyboard and is selected by the focus.
          const field = popup.current?.querySelector<HTMLElement>(headed ? 'input' : ':focus,[readonly]');
          field?.focus({preventScroll: true});
          return field ? false : popup.current;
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
