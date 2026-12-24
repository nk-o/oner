// An open record lies on a panel that rises from behind the input. The input and the list keep their places.
import { Fragment, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type MouseEvent, type PointerEvent, type ReactNode } from 'react';
import { overlaid } from './controls';
import { kept } from './model';

// Shares of the room between the top bar and the input's lower edge.
const steps = [.58, .78, 1], names = ['Half', 'Two thirds', 'Whole'], lowest = .36;
const leaving = 240;

/** The height a person left the panel at, on this device. */
export function useRecordStep(phone: boolean) {
  const [picked, pick] = useState(() => kept('panel'));
  const step = picked !== null && steps[+picked] ? +picked : phone ? 2 : 1;
  return {step, tall: steps[step], setStep: (next: number) => { kept('panel', String(next)); pick(String(next)); }};
}

export function Panel({open, page, size: {step, setStep}, close, cleared, children}: {
  open: boolean; page: string; size: ReturnType<typeof useRecordStep>; close: () => void; cleared: () => void; children: ReactNode;
}) {
  const panel = useRef<HTMLElement>(null);
  // Where the pointer holds the edge; a record dragged shut goes down from there.
  const [held, hold] = useState<number>();
  const [moving, setMoving] = useState(false);
  // The record stays on the panel while it goes down, and is taken off once it is out of sight.
  const last = useRef({page, children});
  if (open) last.current = {page, children};
  const [gone, setGone] = useState(!open);
  useEffect(() => {
    if (open) { setGone(false); hold(undefined); return; }
    const timer = setTimeout(() => { setGone(true); hold(undefined); }, leaving);
    return () => clearTimeout(timer);
  }, [open, page]);
  // Words a record leaves behind as it goes, such as an unsaved subtask, are offered by the input after this.
  useEffect(() => { if (gone) cleared(); }, [gone]);
  // The keyboard goes with the record opened from a row, and back to that row once it closes. A row the pointer opened is
  // only where Tab goes on from: Chrome draws a ring on any focus that follows Escape and ignores focusVisible: false.
  const from = useRef<{row: HTMLElement; record?: string; keyboard: boolean}>(undefined);
  useLayoutEffect(() => {
    const at = document.activeElement!, row = at.closest<HTMLElement>('.o-page a'), back = from.current;
    if (open && row) {
      from.current = {row, record: row.closest<HTMLElement>('[data-record]')?.dataset.record, keyboard: row.matches(':focus-visible')};
      panel.current!.focus({preventScroll: true});
    }
    if (open || !back) return;
    from.current = undefined;
    if (at !== document.body && at !== back.row && !panel.current!.contains(at)) return;
    // The title of a folded question is a link only while a record is open.
    const to = back.row.isConnected || !back.record ? back.row : document.querySelector<HTMLElement>(`.o-page [data-record="${CSS.escape(back.record)}"] :is(a,.o-name)`);
    to?.focus({preventScroll: true});
    if (!back.keyboard) to?.blur();
  }, [open, page]);
  // The second click of a double click on a row lands on the record that came under the pointer, and does nothing there.
  // Two quick taps on neighbouring controls count as a double click too, so the first has to be the one that opened it.
  const press = useRef({pointer: false, opened: false});
  useEffect(() => {
    const note = (event: UIEvent) => { if (event.detail < 2) press.current = {pointer: event.type === 'mousedown', opened: false}; };
    addEventListener('mousedown', note, true);
    addEventListener('keydown', note, true);
    return () => { removeEventListener('mousedown', note, true); removeEventListener('keydown', note, true); };
  }, []);
  useLayoutEffect(() => { press.current.opened = press.current.pointer; }, [open, page]);
  function second(event: MouseEvent) {
    if (event.detail > 1 && press.current.opened) { event.preventDefault(); event.stopPropagation(); }
  }
  useEffect(() => {
    if (!open) return;
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented && !overlaid() && !(event.target as Element).closest?.('input,textarea,[contenteditable],.toolbar')) close();
    };
    addEventListener('keydown', key);
    return () => removeEventListener('keydown', key);
  });

  const start = useRef<{y: number; tall: number; room: number; path: {y: number; time: number}[]}>(null);
  function grab(event: PointerEvent<HTMLElement>) {
    if (event.button) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    start.current = {y: event.clientY, tall: steps[step], room: panel.current!.offsetHeight / steps[step], path: [{y: event.clientY, time: event.timeStamp}]};
    setMoving(true);
  }
  function drag(event: PointerEvent) {
    const at = start.current;
    if (!at) return;
    at.path = [...at.path.filter(p => event.timeStamp - p.time < 90), {y: event.clientY, time: event.timeStamp}];
    hold(Math.min(1, Math.max(.12, at.tall + (at.y - event.clientY) / at.room)));
  }
  function release(event: PointerEvent) {
    const at = start.current;
    if (!at) return;
    start.current = null;
    setMoving(false);
    if (held === undefined) return;
    // A flick goes on in its direction; a slow drag, or one that rested first, settles at the nearest step.
    const path = at.path.filter(p => event.timeStamp - p.time < 90), a = path[0], b = path.at(-1);
    const speed = a && b && b.time > a.time ? (a.y - b.y) / (b.time - a.time) : 0;
    const aim = held + speed * 180 / at.room;
    if (aim < lowest) return close();
    setStep(steps.reduce((best, tall, i) => Math.abs(tall - aim) < Math.abs(steps[best] - aim) ? i : best, 0));
    hold(undefined);
  }
  const move = (by: number) => step + by < 0 ? close() : setStep(Math.min(2, step + by));

  return <section ref={panel} className="o-panel" tabIndex={-1} aria-label="Record" data-open={open || undefined} data-moving={moving || undefined} inert={!open} style={{'--tall': held ?? steps[step]} as CSSProperties}
    onMouseDownCapture={second} onClickCapture={second} onDoubleClickCapture={second}><i/><div><div className="o-panel-in">
    <div className="o-pull" role="slider" tabIndex={0} aria-orientation="vertical" aria-label="Height of the record" aria-valuemin={0} aria-valuemax={2} aria-valuenow={step} aria-valuetext={names[step]}
      onKeyDown={event => { const by = {ArrowUp: 1, ArrowDown: -1}[event.key]; if (by) { event.preventDefault(); move(by); } }}
      onDoubleClick={() => move(step === 2 ? -1 : 1)} onPointerDown={grab} onPointerMove={drag} onLostPointerCapture={release}/>
    {(open || !gone) && <Fragment key={last.current.page}>{last.current.children}</Fragment>}
  </div></div></section>;
}
