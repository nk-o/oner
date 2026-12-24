// An open record lies on a panel that rises from behind the input. The input and the list keep their places.
import { Fragment, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from 'react';
import { overlaid } from './controls';
import { kept } from './model';

// Shares of the room between the top bar and the input's lower edge.
const steps = [.58, .78, 1], names = ['Half', 'Two thirds', 'Whole'], lowest = .36;
const leaving = 170;
// The last 90 ms of a drag, from the place it was at when they began: a busy page may report a whole flick as one move.
const recent = (path: {y: number; time: number}[], now: number) => path.slice(Math.max(0, path.findLastIndex(p => now - p.time >= 90)));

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
  // The last press, and whether it opened or closed a record.
  const press = useRef({pointer: true, moved: false});
  // It stands on the text, which the scroll keys then move, and again on the text that takes the place of that one.
  const text = useRef<HTMLElement>(null);
  function read() {
    text.current = panel.current!.querySelector('article') ?? panel.current!;
    panel.current!.toggleAttribute('data-keys', !press.current.pointer);
    text.current.focus({preventScroll: true});
  }
  useLayoutEffect(() => { if (open && text.current && !text.current.isConnected && document.activeElement === document.body) read(); });
  useLayoutEffect(() => {
    const at = document.activeElement!, row = at.closest<HTMLElement>('.o-page a'), back = from.current;
    if (open && row) from.current = {row, record: row.closest<HTMLElement>('[data-record]')?.dataset.record, keyboard: !press.current.pointer};
    if (open && (row || at === document.body)) read();
    if (open || !back) return;
    from.current = undefined;
    if (at !== document.body && at !== back.row && !panel.current!.contains(at)) return;
    // The title of a folded question is a link only while a record is open.
    const to = back.row.isConnected || !back.record ? back.row : document.querySelector<HTMLElement>(`.o-page [data-record="${CSS.escape(back.record)}"] :is(a,.o-name)`);
    to?.focus({preventScroll: true});
    if (!back.keyboard) to?.blur();
  }, [open, page]);
  // The second click of a double click does nothing once the first has opened or closed a record: it lands on what came
  // under the pointer. Two quick taps on neighbouring controls count as a double click too, and both of them act.
  const was = useRef(open);
  useEffect(() => {
    const kinds = ['mousedown', 'click', 'dblclick', 'keydown'] as const;
    const note = (event: UIEvent) => {
      if (event.type === 'keydown') press.current.pointer = false;
      else if (event.detail > 1 && press.current.moved) { event.preventDefault(); event.stopPropagation(); }
      else if (event.detail < 2 && event.type === 'mousedown') press.current = {pointer: true, moved: false};
    };
    for (const kind of kinds) addEventListener(kind, note, true);
    return () => { for (const kind of kinds) removeEventListener(kind, note, true); };
  }, []);
  useLayoutEffect(() => {
    if (open || was.current) press.current.moved = press.current.pointer;
    was.current = open;
  }, [open, page]);
  useEffect(() => {
    if (!open) return;
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented && !overlaid() && !(event.target as Element).closest?.('input,textarea,[contenteditable],.toolbar')) close();
    };
    addEventListener('keydown', key);
    return () => removeEventListener('keydown', key);
  });

  const start = useRef<{y: number; tall: number; room: number; held?: number; path: {y: number; time: number}[]}>(null);
  function grab(event: PointerEvent<HTMLElement>) {
    if (event.button) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    start.current = {y: event.clientY, tall: steps[step], room: panel.current!.offsetHeight / steps[step], path: [{y: event.clientY, time: event.timeStamp}]};
    setMoving(true);
  }
  function drag(event: PointerEvent) {
    const at = start.current;
    if (!at) return;
    at.path = [...recent(at.path, event.timeStamp), {y: event.clientY, time: event.timeStamp}];
    hold(at.held = Math.min(1, Math.max(.12, at.tall + (at.y - event.clientY) / at.room)));
  }
  function release(event: PointerEvent) {
    const at = start.current;
    if (!at) return;
    start.current = null;
    setMoving(false);
    // Taken from the drag itself: the release can come before the last move is drawn.
    if (at.held === undefined) return;
    // A flick goes on in its direction; a slow drag, or one that rested first, settles at the nearest step.
    const [a] = recent(at.path, event.timeStamp), speed = (a.y - at.path.at(-1)!.y) / Math.max(1, event.timeStamp - a.time);
    const aim = at.held + speed * 180 / at.room;
    if (aim < lowest) return close();
    setStep(steps.reduce((best, tall, i) => Math.abs(tall - aim) < Math.abs(steps[best] - aim) ? i : best, 0));
    hold(undefined);
  }
  const move = (by: number) => step + by < 0 ? close() : setStep(Math.min(2, step + by));

  return <section ref={panel} className="o-panel" tabIndex={-1} aria-label="Record" data-open={open || undefined} data-moving={moving || undefined} inert={!open} style={{'--tall': held ?? steps[step]} as CSSProperties}><i/><div><div className="o-panel-in">
    <div className="o-pull" role="slider" tabIndex={0} aria-orientation="vertical" aria-label="Height of the record" aria-valuemin={0} aria-valuemax={2} aria-valuenow={step} aria-valuetext={names[step]}
      onKeyDown={event => { const by = {ArrowUp: 1, ArrowDown: -1}[event.key]; if (by) { event.preventDefault(); move(by); } }}
      onDoubleClick={() => move(step === 2 ? -1 : 1)} onPointerDown={grab} onPointerMove={drag} onLostPointerCapture={release}/>
    {(open || !gone) && <Fragment key={last.current.page}>{last.current.children}</Fragment>}
  </div></div></section>;
}
