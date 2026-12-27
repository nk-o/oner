import { createContext, useContext, useEffect, useRef, type MouseEventHandler, type ReactElement, type ReactNode } from 'react';
import { Drawer } from '@base-ui/react/drawer';
import { X } from 'lucide-react';
import { Toast } from './dock';
import { single } from './controls';
import { useShelf } from './shelf';

export const Phone = createContext(false);

// Safari does not focus a tapped button. Without a Drawer.Trigger the drawer would return to an older one.
const remember: MouseEventHandler<HTMLButtonElement> = event => {
  event.currentTarget.focus({preventScroll: true});
  single(event);
};
export function useSheetButton() {
  return useContext(Phone) ? {'aria-haspopup': 'dialog' as const, onClickCapture: remember} : undefined;
}

/** Changing the frame around an open form would unmount its fields halfway through a turn of the phone. */
export function useSheet(open: boolean) {
  const phone = useContext(Phone), frame = useRef(phone);
  if (!open) frame.current = phone;
  return frame.current;
}

/** The grip stays outside the scrollable part. Some cards already have a heading and a close button of their own. */
export function Sheet({label, trigger, open, setOpen, children, headed, finalFocus}: {
  label: string; trigger?: ReactElement; open: boolean; setOpen: (on: boolean) => void; children: ReactNode;
  headed?: boolean; finalFocus?: Drawer.Popup.Props['finalFocus'];
}) {
  const popup = useRef<HTMLDivElement>(null), shelf = useShelf();
  useEffect(() => {
    if (!open || !visualViewport) return;
    const viewport = visualViewport;
    let reveal: HTMLElement | undefined;
    // Safari's tab bar and landscape keyboard together can leave even a negative visible height.
    function resize() {
      const field = document.activeElement;
      if (viewport.scale !== 1) return;
      if (viewport.height >= 80) {
        reveal?.scrollIntoView({block: 'center'});
        reveal = undefined;
      } else if (field instanceof HTMLElement && popup.current?.contains(field) && field.matches('input,textarea')) {
        reveal = field;
        field.blur();
      }
    }
    viewport.addEventListener('resize', resize);
    return () => viewport.removeEventListener('resize', resize);
  }, [open]);
  return <Drawer.Root open={open} onOpenChange={(on, change) => {
    if (!on && popup.current?.querySelector('[data-dirty],[data-unsaved]')) {
      change.cancel();
      shelf?.stays();
      return;
    }
    if (change.event instanceof MouseEvent) single(change.event);
    setOpen(on);
  }}>
    {trigger && <Drawer.Trigger render={trigger}/>}
    <Drawer.Portal><Drawer.VirtualKeyboardProvider>
      <Drawer.Backdrop forceRender className="o-veil"/>
      <Drawer.Viewport className="o-tray">
        <Drawer.Popup ref={popup} className="o-sheet" initialFocus={popup} finalFocus={finalFocus}>
          <div className="o-handle"/>
          <div className={headed ? 'sr-only' : 'o-caption'}><Drawer.Title>{label}</Drawer.Title>
            {!headed && <Drawer.Close className="o-act" aria-label="Close"><X size={18}/></Drawer.Close>}</div>
          <Phone.Provider value>{children}</Phone.Provider>
          <Toast/>
        </Drawer.Popup>
      </Drawer.Viewport>
    </Drawer.VirtualKeyboardProvider></Drawer.Portal>
  </Drawer.Root>;
}
