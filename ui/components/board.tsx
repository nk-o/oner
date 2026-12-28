// Cards in columns with the links between them: the parts of a product, or all products. A press holds a card, so its links stay while a person scrolls, reads and goes on to the next one.
import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type MouseEvent, type ReactNode } from 'react';
import { ArrowRight } from 'lucide-react';
import { useBeside } from './beside';
import { overlaid } from './controls';
import { useDesk } from './desk';
import { opened } from './model';

export type Spot = {key: string; sign: ReactNode; name: string; what?: string; sum?: ReactNode; open: (press: MouseEvent<HTMLElement>) => void};
/** `notes`: what for, the strongest reason first. */
export type Link = {from: string; to: string; notes: string[]};
export type Zone = {name: string; spots: Spot[]};

/** Whether Escape is free to act on the map: nothing lies over it and nobody is typing. */
export const freeEscape = (e: KeyboardEvent) => e.key === 'Escape' && !opened && !e.defaultPrevented && !e.repeat && !e.isComposing && !overlaid() &&
  !document.querySelector('.o-dim,[data-dirty]') && !(e.target as Element).closest?.('input,textarea,[contenteditable]');

/** Neighbouring zones share a column when there are more of them than columns, cut so that the tallest column stays short. */
function columns(zones: Zone[], most: number) {
  const tall = (list: Zone[]) => list.reduce((sum, z) => sum + z.spots.length + .8, 0), height = (all: Zone[][]) => Math.max(...all.map(tall));
  function cut(rest: Zone[], left: number): Zone[][] {
    if (left === 1 || rest.length <= left) return left === 1 ? [rest] : rest.map(z => [z]);
    return rest.slice(1, rest.length - left + 2).map((_, n) => [rest.slice(0, n + 1), ...cut(rest.slice(n + 1), left - 1)]).reduce((a, b) => height(b) < height(a) ? b : a);
  }
  return zones.length ? cut(zones, Math.min(most, zones.length)) : [];
}

/** At rest only the strongest links between neighbours: enough to see how the whole hangs together, few enough to follow. */
function calm(links: Link[], at: Map<string, {col: number; row: number}>) {
  const kept: Link[] = [], used = new Set<string>(), pair = (l: Link) => [l.from, l.to].sort().join(' ');
  for (const l of links) {
    const a = at.get(l.from)!, b = at.get(l.to)!, across = Math.abs(a.col - b.col);
    if (across > 1 || !across && Math.abs(a.row - b.row) > 1 || used.has(pair(l)) || used.has('>' + l.from) && used.has('<' + l.to)) continue;
    for (const key of [pair(l), '>' + l.from, '<' + l.to]) used.add(key);
    kept.push(...links.filter(o => pair(o) === pair(l)));
  }
  return kept;
}

type Lane = {x1: number; x2: number; y: number};
/** A line runs behind no card: to a farther column it takes the gap between two cards. All coordinates come from the board after layout. */
function Lines({links, order, held, lent}: {links: Pick<Link, 'from' | 'to'>[]; order: string; held?: string; lent: boolean}) {
  const ref = useRef<SVGSVGElement>(null), id = useId(), [paths, draw] = useState<ReactNode>();
  useLayoutEffect(() => {
    const svg = ref.current!, board = svg.parentElement!;
    function measure() {
      const o = board.getBoundingClientRect(), cards = new Map([...board.querySelectorAll<HTMLElement>('[data-node]')].map(el => {
        const b = el.getBoundingClientRect();
        return [el.dataset.node!, {x: b.x - o.x, y: b.y - o.y, w: b.width, h: b.height, col: Number(el.dataset.col)}];
      }));
      const cols = [...Map.groupBy(cards.values(), c => c.col)].sort(([a], [b]) => a - b).map(([, list]) => ({x: list[0].x, w: list[0].w,
        gaps: list.map((c, n) => c.y + c.h + (list[n + 1] ? Math.min(6, (list[n + 1].y - c.y - c.h) / 2) : 8))}));
      const both = new Set(held ? [] : links.map(l => l.from + ' ' + l.to)), ends = new Map<string, {name: string; kind: string; y: number}[]>();
      // Each end gets a place of its own on the edge of the card, in the order of what it leads to. Lines that share a lane share the end too, and so do all that come, or all that go, where the card is too low for them.
      function end(key: string, right: boolean, kind: string, name: string, y: number) {
        const list = ends.get(key + right) ?? [], card = cards.get(key)!;
        if (!list.some(e => e.name === name)) list.push({name, kind, y});
        ends.set(key + right, list);
        return () => {
          const room = (card.h - 26) / list.length, low = room < 7, places = [...new Set([...list].sort((a, b) => a.y - b.y).map(e => low ? e.kind : e.name))];
          return card.y + card.h / 2 + (places.indexOf(low ? kind : name) - (places.length - 1) / 2) * (low ? 10 : Math.min(13, room));
        };
      }
      const routes = links.flatMap(l => {
        const a = cards.get(l.from), b = cards.get(l.to), mutual = both.has(l.to + ' ' + l.from);
        if (!a || !b || mutual && l.from > l.to) return [];
        const way = Math.sign(b.col - a.col), right = way ? way > 0 : a.col < cols.length - 1 || cols.length === 1, back = way ? !right : right;
        const kind = lent ? 'used' : !held ? 'rest' : l.from === held ? 'uses' : 'used', ya = a.y + a.h / 2, yb = b.y + b.h / 2, near = l.from === held ? ya : yb;
        const lanes: Lane[] = [];
        for (let k = a.col + way; way && k !== b.col; k += way) {
          const cost = (y: number) => Math.abs(y - ya) + Math.abs(y - yb) + Math.abs(y - near) / 100, {x, w, gaps} = cols[k], y = gaps.reduce((p, q) => cost(q) < cost(p) ? q : p) + (kind === 'uses' ? 2 : kind === 'used' ? -2 : 0);
          lanes.push(way > 0 ? {x1: x, x2: x + w, y} : {x1: x + w, x2: x, y});
        }
        const named = (lane?: Lane) => lane ? kind + lane.y : l.from + ' ' + l.to;
        return [{key: l.from + ' ' + l.to, a, b, right, back, mutual, kind, lanes, start: end(l.from, right, mutual ? kind + ' in' : kind, named(lanes[0]), lanes[0]?.y ?? yb), stop: end(l.to, back, kind + ' in', named(lanes.at(-1)), lanes.at(-1)?.y ?? ya)}];
      });
      draw(routes.map(({key, a, b, right, back, mutual, kind, lanes, start, stop}) => {
        const s = right ? 1 : -1, t = back ? 1 : -1, y2 = stop(), x2 = (back ? b.x + b.w : b.x) + t * 3;
        let x = (right ? a.x + a.w : a.x) + (mutual ? s * 3 : 0), y = start(), d = `M${x} ${y}`;
        const go = (to: number, down: number) => { const c = Math.max(20, Math.abs(to - x) / 2); d += `C${x + s * c} ${y} ${to - s * c} ${down} ${to} ${down}`; [x, y] = [to, down]; };
        for (const lane of lanes) { go(lane.x1, lane.y); d += `H${x = lane.x2}`; }
        if (a.col === b.col) { const c = Math.min(30, 16 + Math.abs(y2 - y) / 16); d += `C${x + s * c} ${y} ${x2 + t * c} ${y2} ${x2} ${y2}`; }
        else go(x2, y2);
        return <path key={key} className={kind} d={d} markerEnd={`url(#${id}${kind})`} markerStart={mutual ? `url(#${id}${kind})` : undefined}/>;
      }));
    }
    const watch = new ResizeObserver(measure);
    for (const el of [board, ...board.querySelectorAll('[data-node]')]) watch.observe(el);
    measure();
    return () => watch.disconnect();
  }, [links.map(l => l.from + ' ' + l.to).join(), order, held, lent]);
  return <svg ref={ref} aria-hidden="true"><defs>{['rest', 'uses', 'used'].map(kind => <marker key={kind} id={id + kind} viewBox="0 0 8 8" refX="6" refY="4" markerWidth="8" markerHeight="8" markerUnits="userSpaceOnUse" orient="auto-start-reverse"><path className={kind} d="M1.5 1L6 4L1.5 7"/></marker>)}</defs>{paths}</svg>;
}

/** In the sidebar what was pressed gives way to what it leads to and back, and the keyboard follows. */
export function useFollow() {
  const {lit} = useDesk(), was = useRef(lit);
  useLayoutEffect(() => {
    const {task, plan, node} = was.current, at = lit.plan || lit.node || !task && !plan && !node ? '.o-beside .s-back' : node ? `[data-node="${CSS.escape(node)}"] button` : plan ? `.o-beside [title="${CSS.escape(plan)}"]` : `[data-task="${CSS.escape(task!)}"]`;
    was.current = lit;
    if (document.activeElement === document.body) document.querySelector<HTMLElement>(at)?.focus({preventScroll: true});
  }, [lit]);
}

/** In words, what uses the held card and what it uses. A line holds the card it names. */
export function Ends({held, links, spots}: {held: string; links: Link[]; spots: Map<string, Pick<Spot, 'sign' | 'name'>>}) {
  const {light} = useDesk();
  if (!links.some(l => l.from === held || l.to === held)) return <p className="s-checked">Not linked to anything else on this map</p>;
  return <>{([['Used by', 'used', links.filter(l => l.to === held), 'from'], ['Uses', 'uses', links.filter(l => l.from === held), 'to']] as const).map(([title, kind, list, end]) => !!list.length &&
    <section key={kind} className="b-ends" data-kind={kind}><h3>{title}<small>{list.length}</small></h3><div className="o-box">{list.map(l => <button key={l[end]} type="button" className="o-tie" onClick={() => light({node: l[end]})}>
      <i className="o-ic">{spots.get(l[end])?.sign}</i><span>{spots.get(l[end])?.name}{l.notes.map(note => <small key={note}>{note}</small>)}</span></button>)}</div></section>)}</>;
}

/** `marked`: what a picked task or plan touches, shown instead of the links of the held card. `main` is what the task is about. `about` goes with the words on a held card where no sidebar stands beside the page. */
export function Board({zones, links, most, marked, main, plain, about}: {zones: Zone[]; links: Link[]; most: number; marked?: Set<string>; main?: string; plain?: boolean; about?: (key: string) => ReactNode}) {
  const {lit, light} = useDesk(), {docked} = useBeside(), [over, point] = useState(''), [width, fit] = useState(() => document.querySelector('.x-map')?.clientWidth ?? 1240), timer = useRef(0), ref = useRef<HTMLDivElement>(null), pressed = useRef<number>(undefined), id = useId();
  // On a phone the cards stand under each other, and words take the place of lines.
  const lined = width > 520, cols = columns(zones, lined ? Math.min(most, Math.floor((width + 40) / (plain ? 200 : 180))) : 1), spots = new Map(zones.flatMap(z => z.spots.map(s => [s.key, s] as const)));
  const at = new Map(cols.flatMap((list, col) => list.flatMap(z => z.spots).map((s, row) => [s.key, {col, row}] as const)));
  const pinned = lit.node && spots.has(lit.node) ? lit.node : undefined, held = marked ? undefined : pinned ?? (spots.has(over) ? over : undefined);
  const near = Map.groupBy(links.filter(l => l.from === held || l.to === held).sort((a, b) => Number(b.to === held) - Number(a.to === held)), l => l.from === held ? l.to : l.from), rest = calm(links, at);
  const shown = marked ? main ? [...marked].filter(to => to !== main).map(to => ({from: main, to})) : [] : held ? [...near.values()].flat() : rest;
  const said = pinned && !docked && <><Ends held={pinned} links={links} spots={spots}/>{about?.(pinned)}</>;
  useLayoutEffect(() => {
    const room = ref.current!.parentElement!;
    let was = 0;
    const watch = new ResizeObserver(([{contentRect: {width}}]) => {
      // The room kept for a held card was measured in the layout before.
      if (was && was !== width) room.style.minHeight = '';
      fit(was = width);
    });
    fit(room.clientWidth);
    watch.observe(room);
    return () => { watch.disconnect(); clearTimeout(timer.current); };
  }, []);
  const cardOf = (key: string) => ref.current!.querySelector<HTMLElement>(`[data-node="${CSS.escape(key)}"]`)!;
  // A pressed card stays under the finger, also when the words in the one held before fold up above it. One held from words may stand out of sight.
  useLayoutEffect(() => {
    const room = ref.current!.parentElement!;
    if (!pinned) { room.style.minHeight = ''; return; }
    const card = cardOf(pinned), page = card.closest('.o-page')!, was = pressed.current;
    pressed.current = undefined;
    if (was !== undefined) {
      page.scrollTop += card.getBoundingClientRect().top - was;
      // Of the room kept in `hold` only what this place needs stays, or the page would run on into nothing.
      const {top, bottom} = room.getBoundingClientRect(), view = page.getBoundingClientRect(), below = page.scrollHeight - page.scrollTop - (bottom - view.top);
      room.style.minHeight = view.bottom - below - top + 'px';
    }
    else card.scrollIntoView({block: card.offsetHeight > page.clientHeight / 2 ? 'start' : 'nearest', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth'});
  }, [pinned]);
  // The keyboard goes on from the held card where no sidebar took it.
  useEffect(() => { if (pinned && document.activeElement === document.body) cardOf(pinned).querySelector('button')!.focus({preventScroll: true}); }, [pinned]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (lit.node && !lit.task && freeEscape(e)) light({}); };
    // A press beside the cards lets go, also in the margins of the page. One that closes a menu does only that.
    const page = ref.current!.closest('.o-page')!;
    let covered = false;
    const down = () => { covered = overlaid(); }, press = (e: Event) => { if (!covered && (lit.node || lit.task || lit.plan) && !(e.target as Element).closest('button,a,.b-card,.b-ends')) light({}); };
    page.addEventListener('pointerdown', down, true);
    addEventListener('keydown', key);
    page.addEventListener('click', press);
    return () => { removeEventListener('keydown', key); page.removeEventListener('pointerdown', down, true); page.removeEventListener('click', press); };
  }, [lit]);
  function hold(key: string) {
    // The words of the card held before leave their room to the page, or at its end there would be nothing to scroll by.
    const room = ref.current!.parentElement!;
    room.style.minHeight = room.getBoundingClientRect().height + 'px';
    pressed.current = cardOf(key).getBoundingClientRect().top;
    light({node: key});
  }
  function aim(el: EventTarget | null, wait = 0) {
    clearTimeout(timer.current);
    const key = (el as Element | null)?.closest<HTMLElement>('[data-node]')?.dataset.node ?? '';
    timer.current = window.setTimeout(() => point(key), wait);
  }
  return <div ref={ref} className="b-board" style={{'--cols': cols.length} as CSSProperties} data-plain={plain || undefined} data-tight={width / cols.length < 200 || undefined} data-lined={lined || undefined} data-tall={cols.some(list => list.reduce((sum, z) => sum + z.spots.length, 0) > 5) || undefined}
    data-held={held && (pinned ? 'pin' : 'peek')} data-lent={!!marked || undefined}
    onPointerOver={e => { if (e.pointerType !== 'touch') aim(e.target, 90); }} onPointerLeave={() => aim(null)} onFocus={e => { if (e.relatedTarget && e.target.matches(':focus-visible')) aim(e.target); }} onBlur={() => aim(null)}>
    {lined && <Lines links={shown} order={JSON.stringify(cols.map(list => list.map(z => [z.name, ...z.spots.map(s => s.key)])))} held={held ?? main} lent={!!marked}/>}
    {cols.map((list, n) => <div key={n} className="b-col"><h2>{list[0].name}</h2><div>{list.map((z, i) => <section key={i} aria-label={z.name || undefined}>{!!i && <h2>{z.name}</h2>}{z.spots.map(s => {
      const ties = near.get(s.key), notes = ties?.flatMap(l => l.notes.slice(0, 1)) ?? [], me = s.key === held || s.key === main;
      return <div key={s.key} className="b-card" data-node={s.key} data-col={n} data-me={me || undefined} data-near={ties && !me ? ties[0].to === held ? 'used' : 'uses' : undefined} data-on={marked?.has(s.key) || undefined}>
        {/* Its name stays while the words in it change, or the second press of a double one would find another control. */}
        <button type="button" className="b-press" aria-label={[s.name, s.what].filter(Boolean).join('. ')} aria-describedby={s.sum ? id + s.key : undefined} aria-pressed={pinned === s.key} onClick={e => pinned === s.key ? s.open(e) : hold(s.key)}><span className="b-sign">{s.sign}</span><b>{s.name}</b>
          {s.what && <span className="b-what">{notes.length && !me ? notes.map((note, n) => <em key={n} data-half={notes.length > 1 || undefined}>{note}</em>) : s.what}</span>}{s.sum && <span id={id + s.key} className="b-sum">{s.sum}</span>}</button>
        <button type="button" className="b-open" aria-label={'Open ' + s.name} onClick={s.open}><ArrowRight size={16}/></button>
        {pinned === s.key && said && !lined && <div className="b-inside">{said}</div>}</div>;
    })}</section>)}</div></div>)}
    {said && lined && <div className="b-below">{said}</div>}
    {/* It keeps its line while a card is held: a page that grows shorter would slide the cards from under the pointer. */}
    {links.length > (lined ? rest.length : 0) && <p className="b-hint" data-off={!!marked || !!held || undefined}>{lined && !!rest.length && 'Only the main links are drawn. '}Press a card to see all of its links.</p>}</div>;
}
