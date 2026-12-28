import { createContext, useContext, useEffect, useLayoutEffect, useRef, type MouseEventHandler, type ReactElement, type ReactNode, type RefObject } from 'react';
import { Drawer } from '@base-ui/react/drawer';
import { X } from 'lucide-react';
import { Toast } from './dock';
import { byKey, sending, single } from './controls';
import { keep, useDesk } from './desk';
import { settings } from './model';
import { useShelf } from './shelf';
import { usePanel } from './store';

export const Phone = createContext(false);

// Safari does not focus a tapped button. Without a Drawer.Trigger the drawer would return to an older one.
const remember: MouseEventHandler<HTMLButtonElement> = event => event.currentTarget.focus({preventScroll: true});
export function useSheetButton() {
  return useContext(Phone) ? {'aria-haspopup': 'dialog' as const, onClickCapture: remember} : undefined;
}

/** Changing the frame around an open form would unmount its fields halfway through a turn of the phone. In another frame its `button` comes anew: the one that opened it, once it is closed after a turn, and one that has the focus as the window turns. */
export function useSheet(open: boolean, button?: (had?: boolean) => HTMLElement | null | undefined) {
  const phone = useContext(Phone), frame = useRef(phone), was = useRef(open), other = !open && frame.current !== phone, had = other && button?.() === document.activeElement;
  if (!open) frame.current = phone;
  useLayoutEffect(() => {
    // The sidebar gets what it holds a step later.
    if (other && (was.current || had) && document.activeElement === document.body) queueMicrotask(() => button?.(had)?.focus({preventScroll: !had}));
    was.current = open;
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
  const keyed = useRef(false), mouse = useRef(false), measure = useRef<() => void>(undefined), typing = () => popup.current?.querySelector<HTMLInputElement | HTMLTextAreaElement>(':is(input,textarea):focus');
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
    let reveal: ReturnType<typeof typing>, moved = 0, until = 0;
    // Safari's tab bar and landscape keyboard together can leave even a negative visible height.
    function resize(event?: Event) {
      const sheet = popup.current, field = typing();
      if (!sheet || viewport.scale !== 1) return;
      // What the window leaves under a part of the sheet that is as tall as it gets. The line being typed needs room there.
      const under = (top: Element) => viewport.height - parseFloat(getComputedStyle(sheet.parentElement!).paddingTop) - top.getBoundingClientRect().bottom + sheet.getBoundingClientRect().top;
      const handle = sheet.querySelector('.o-handle')!;
      sheet.removeAttribute('data-low');
      let room = under(sheet.querySelector('.o-caption') ?? handle);
      // The heading, the line with Back over the start of a form, and Save over its end up to that line give their places first.
      if (room - (sheet.querySelector<HTMLElement>('.o-beside-in > header')?.offsetHeight ?? 0) < 120) {
        sheet.setAttribute('data-low', '');
        room = under(handle);
      }
      if (room >= 40) {
        const at = reveal ?? field;
        // A longer text is as tall as the room. Inside it the line of the caret ends where the words up to it do.
        sheet.style.setProperty('--room', room + 'px');
        if (at instanceof HTMLTextAreaElement) {
          const upTo = at.cloneNode() as HTMLTextAreaElement;
          upTo.value = at.value.slice(0, at.selectionEnd);
          upTo.style.cssText = `position: absolute; visibility: hidden; width: ${at.offsetWidth}px; height: 0; min-height: 0`;
          at.after(upTo);
          at.scrollTop = Math.max(at.scrollTop, upTo.scrollHeight - at.clientHeight);
          upTo.remove();
        }
        if (event) at?.scrollIntoView({block: 'nearest'});
        else if (at) {
          // The sheet still rises, and Safari would move the page to a field in it. The browser went to the field under a heading that has just given way.
          const body = at.closest('.o-sheet > *')!;
          body.scrollTop += Math.min(0, at.getBoundingClientRect().top - body.getBoundingClientRect().top - 8);
        }
        reveal = undefined;
      } else if (field) {
        reveal = field;
        field.blur();
        latest.current?.show({text: 'Turn the phone upright to type'});
      }
    }
    // Safari moves the page to a field that got the focus without a tap, and to any with its first keyboard. In a page that is moved, and until the window has its height again, the drawer knows of no keyboard, and later it hears of nothing.
    function settle(event?: Event) {
      if (event) until = performance.now() + 500;
      cancelAnimationFrame(moved);
      if (typing()) scrollTo(0, 0);
      moved = requestAnimationFrame(() => {
        if (innerHeight - viewport.height < 1 && performance.now() < until) settle();
        else viewport.dispatchEvent(new Event('scroll'));
      });
    }
    viewport.addEventListener('resize', resize);
    window.addEventListener('scroll', settle);
    measure.current = resize;
    return () => {
      viewport.removeEventListener('resize', resize);
      window.removeEventListener('scroll', settle);
      cancelAnimationFrame(moved);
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
      if (!shelf?.stays()) keep(desk, unsaved);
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
      <Drawer.Viewport className="o-tray" onPointerDown={event => { mouse.current = event.pointerType === 'mouse'; }} onMouseDown={event => {
        // A press beside it with a mouse leaves the keyboard in the words that hold it. A tap puts the keyboard of a phone away.
        if (mouse.current && event.target === event.currentTarget) event.preventDefault();
      }}>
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
          // A menu or a card opened by a key starts on its first line, as one that is no sheet does, and another list in a narrow window on a computer in its search.
          // Without any of these the part that scrolls has the focus, so the keys of a computer scroll it.
          const body = popup.current!.querySelector<HTMLElement>('.settings-scroll,.o-deal,.o-thread-notes') ?? popup.current!.children[2] as HTMLElement;
          const first = popup.current!.querySelector<HTMLElement>(headed ? 'input' : ':focus,[data-first]') ??
            (keys ? keyed.current && body.querySelector<HTMLElement>(lines) : matchMedia('(hover: hover)').matches && popup.current!.querySelector<HTMLElement>(seeks) ||
              keyed.current && body.matches('.o-pop,.subtasks') && body.querySelector<HTMLElement>('a,button,input,textarea'));
          if (!first && !body.hasAttribute('tabindex')) body.tabIndex = -1;
          (first || body).focus({preventScroll: true});
          // The keyboard may be there already, from the form this one opens over, and then no resize comes.
          if (typing()?.readOnly === false) measure.current?.();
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
