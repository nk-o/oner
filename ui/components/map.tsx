import { Fragment, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowLeft, ArrowRight, ArrowUpRight, ChevronRight } from 'lucide-react';
import { useBeside } from './beside';
import { Tip } from './controls';
import { useDesk, working } from './desk';
import { Sign } from './glyphs';
import { recordPath, useProjects, type RecordItem } from './model';
import { outside, type Branch, type Product } from './parts';
import { Feature, enter } from './product';
import { Status, statusGroups } from './status';

type Link = {from: string; to: string; n: number; note?: string};
const order = statusGroups('').flat();
const strongest = (a: Link, b: Link) => b.n - a.n;

/** On the way in, only the first step beyond the open branch stands for the other end of a link. */
function connections(product: Product, part?: Branch) {
  const counts = new Map<string, Link>();
  function end(p: Branch, side: string) {
    if (!part) return p.path[0].id;
    if (!p.path.includes(part)) return side + outside(part, p)?.id;
    const child = p.path[part.path.length];
    return child?.features ? child.id : part.id;
  }
  for (const {from: a, to: b, note} of product.links) {
    if (part && !a.path.includes(part) && !b.path.includes(part)) continue;
    const from = end(a, '<'), to = end(b, '>');
    if (from === to) continue;
    const key = from + ' ' + to, link = counts.get(key) ?? {from, to, n: 0};
    link.n++;
    if (note && !link.note) link.note = note;
    counts.set(key, link);
  }
  return [...counts.values()].sort(strongest);
}

/** All coordinates come from this board, after layout. A cross-column route uses the gaps and the lane just above the cards. */
function Lines({links, base, inner}: {links: Link[]; base: string; inner?: string}) {
  const ref = useRef<SVGSVGElement>(null), tip = useId(), [lines, draw] = useState<ReactNode>();
  useLayoutEffect(() => {
    const svg = ref.current!, board = svg.parentElement!;
    function measure() {
      if (!svg.clientWidth) return draw(null);
      const origin = board.getBoundingClientRect(), box = (el: Element) => {
        const b = el.getBoundingClientRect();
        return {x: b.x - origin.x, y: b.y - origin.y, w: b.width, h: b.height};
      };
      const cols = [...board.querySelectorAll('.m-col')].map(el => ({...box(el), first: box(el.querySelector('.m-part')!).y}));
      const nodes = new Map([...board.querySelectorAll<HTMLElement>('[data-node]')].map(el => [el.dataset.node!, el]));
      const dots = new Map<string, ReactNode>(), paths: ReactNode[] = [];
      for (const {from, to} of links) {
        const a = nodes.get(from), b = nodes.get(to);
        if (!a || !b) continue;
        const p = box(a), q = box(b), left = p.x > q.x, i = Number(a.dataset.col), j = Number(b.dataset.col);
        if (!inner && cols[i].y !== cols[j].y) continue;
        let d: string;
        if (inner && (from.startsWith('<') || to.startsWith('>')) || !inner && base === 'calm') {
          const x1 = left ? p.x : p.x + p.w, x2 = left ? q.x + q.w : q.x, c = (x2 - x1) / 2;
          let y1 = p.y + Math.min(p.h / 2, inner && !from.startsWith('<') ? 30 : 24), y2 = q.y + Math.min(q.h / 2, inner && !to.startsWith('>') ? 30 : 24);
          if (from === inner) y1 = Math.min(Math.max(y2, p.y + 40), p.y + p.h - 24);
          if (to === inner) y2 = Math.min(Math.max(y1, q.y + 40), q.y + q.h - 24);
          d = `M${x1 + (inner ? 2 : 0)} ${y1}C${x1 + c} ${y1} ${x2 - c} ${y2} ${x2 + (left ? 4 : -5)} ${y2}`;
        } else {
          if (inner && (from === inner || to === inner)) continue;
          const right = inner || j > i || j === i && i % 4 === 0;
          const gap = (k: number) => !cols[k] || k % 4 === 0 ? cols[k - 1].x + cols[k - 1].w + 14 : (cols[k - 1].x + cols[k - 1].w + cols[k].x) / 2;
          const start = right ? p.x + p.w : p.x, end = (inner || j < i || i === j && right) ? q.x + q.w + 5 : q.x - 5;
          const x = inner ? start + 20 : gap(right ? i + 1 : i), z = inner || i === j ? x : gap(j < i ? j + 1 : j);
          const y = p.y + 24, w = q.y + 24, s = Math.sign(x - start), t = Math.sign(end - z), v = Math.sign(w - y), h = Math.sign(z - x);
          const r = Math.min(9, Math.abs(end - z), h ? 9 : Math.abs(w - y) / 2);
          const lane = inner ? 0 : Math.min(...cols.filter(c => c.y === cols[i].y).map(c => c.first)) - 9;
          d = !h ? `M${start} ${y}H${x-s*r}Q${x} ${y} ${x} ${y+v*r}V${w-v*r}Q${z} ${w} ${z+t*r} ${w}H${end}` :
            `M${start} ${y}H${x-s*r}Q${x} ${y} ${x} ${y-r}V${lane+r}Q${x} ${lane} ${x+h*r} ${lane}H${z-h*r}Q${z} ${lane} ${z} ${lane+r}V${w-r}Q${z} ${w} ${z+t*r} ${w}H${end}`;
          dots.set(from, <circle key={from} className={base} cx={start} cy={y} r="3.5"/>);
        }
        paths.push(<path key={from + ' ' + to} className={base} d={d} markerEnd={`url(#${tip})`}/>);
      }
      draw(<>{paths}{[...dots.values()]}</>);
    }
    const watch = new ResizeObserver(measure);
    watch.observe(board);
    measure();
    return () => watch.disconnect();
  }, [links, base, inner]);
  return <svg ref={ref} aria-hidden="true"><defs><marker id={tip} viewBox="0 0 8 8" refX="6" refY="4" markerWidth="8" markerHeight="8" markerUnits="userSpaceOnUse" orient="auto"><path className={base + ' tip'} d="M1.5 1L6 4L1.5 7"/></marker></defs>{lines}</svg>;
}

function Tasks({list, limit = 3, own}: {list: RecordItem[]; limit?: number; own?: RecordItem[]}) {
  const {light, pickedTask} = useDesk(), {docked} = useBeside(), [more, expand] = useState(false);
  return <>{list.slice(0, more ? undefined : limit).map(i => <div key={i.uuid} className="m-line" data-alone={!docked || undefined}><button className="m-task" data-task={i.uuid} data-far={own && !own.includes(i) || undefined}
    aria-pressed={pickedTask === i} onClick={() => light(pickedTask === i ? {} : {task: i.uuid})}><Status value={i.status} standalone/><span>{i.title}</span></button>
    {!docked && pickedTask === i && <Tip label="Open task"><a className="o-act" href={recordPath(i)} aria-label={'Open ' + i.title}><ArrowUpRight size={16}/></a></Tip>}</div>)}
    {!more && list.length > limit && <button className="m-more" onClick={() => expand(true)}>{list.length - limit} more</button>}</>;
}

export function ProductMap({product}: {product: Product}) {
  const {part, fold} = useProjects(), {pickedTask, lit, light} = useDesk();
  const [over, point] = useState(''), timer = useRef(0), [more, expand] = useState<string[]>([]);
  useLayoutEffect(() => () => clearTimeout(timer.current), []);
  const links = connections(product, part), picked = pickedTask ? product.parts(pickedTask) : [], main = picked[0];
  const active = !!main || !!lit.plan, hot = active ? '' : over;
  const related = hot ? links.filter(l => l.from === hot || !!part && l.to === hot).slice(0, part ? undefined : 4) : [];
  const on = (p: Branch) => picked.some(a => a.path.includes(p)) || !!lit.plan && p.own.some(i => i.plan === lit.plan);
  const node = (key: string, p: Branch) => ({'data-node': key, 'data-on': on(p) || undefined, 'data-over': hot === key || undefined,
    'data-near': related.some(l => l.from === key || l.to === key) && hot !== key || undefined});
  function aim(el: EventTarget | null, wait = false) {
    clearTimeout(timer.current);
    const key = (el as Element | null)?.closest<HTMLElement>('[data-node]')?.dataset.node;
    const move = () => point(key && key !== part?.id ? key : '');
    if (wait) timer.current = window.setTimeout(move, 70); else move();
  }
  const board = {'data-hot': hot || undefined, 'data-lit': active || undefined,
    onPointerOver: (e: React.PointerEvent) => { if (e.pointerType !== 'touch') aim(e.target, true); }, onPointerLeave: () => aim(null),
    onFocus: (e: React.FocusEvent) => { if (e.target.matches(':focus-visible')) aim(e.target); }, onBlur: () => aim(null)};
  const base = main ? 'new' : hot ? 'old' : 'calm', many = !part && fold(product.tasks).length > 24;
  const now = (list: RecordItem[]) => fold(list).sort((a,b) => Number(working(b)) - Number(working(a)));
  function card(p: Branch, col?: number) {
    const group = !!part, tasks = now(p.own);
    return <div key={p.id} className={group ? 'l-group' : 'm-part'} {...node(p.id,p)} data-col={col} data-self={main?.path.includes(p) || undefined}>
      <button className="m-name" onClick={e => enter(p, e)}><Sign part={p}/>{group ? <span><b>{p.name}</b><small>{p.what}</small></span> : <b>{p.name}</b>}<ArrowRight className="m-in"/></button>
      <div className="m-body">{!group && (many || !tasks.length) && p.what && <p className="m-what">{p.what}</p>}
        {many ? !!tasks.length && <p className="m-sum">{[...Map.groupBy(tasks, t => t.status)].sort(([a],[b]) => order.indexOf(a) - order.indexOf(b)).map(([status, list]) => <span key={status}><Status value={status} standalone/>{list.length}</span>)}</p> :
          <Tasks list={group ? [...tasks, ...now(p.touched)] : tasks} own={tasks}/>}</div></div>;
  }
  const clear = (e: React.MouseEvent) => { if (active && !(e.target as Element).closest('button,a')) light({}); };
  if (!part) {
    const zones = [...Map.groupBy(product.top, p => p.zone || '')], cols = new Map(zones.flatMap(([,list],n) => list.map(p => [p.id,n] as const)));
    const gaps = new Map<number,Link[]>();
    for (const link of links) {
      const a = cols.get(link.from)!, b = cols.get(link.to)!, gap = Math.min(a,b), kept = gaps.get(gap) ?? [];
      if (Math.abs(a-b) !== 1 || kept.length === 2 || kept.some(l => l.from === link.to && l.to === link.from)) continue;
      gaps.set(gap, [...kept,link]);
    }
    const from = main?.path[0].id, targets = new Set(picked.map(p => p.path[0].id));
    const seen = from ? [...targets].filter(id => id !== from).map(to => ({from,to,n:1})) : hot ? related : [...gaps.values()].flat();
    return <div className="x-map" onClick={clear}><div className="m-board" {...board} style={{'--zones': Math.min(zones.length,4)} as React.CSSProperties}>
      <Lines links={seen} base={base}/>{zones.map(([zone,list],n) => <section key={zone} className="m-col"><h2>{zone}</h2>{list.map(p => card(p,n))}</section>)}
    </div></div>;
  }
  const groups = part.inside.filter(p => p.features), features = part.inside.filter(p => !p.features);
  const direct = (i: RecordItem) => !groups.some(g => g.own.includes(i) || g.touched.includes(i));
  const tasks = [...now(part.own.filter(direct)), ...now(part.touched.filter(direct))];
  const endpoint = (p: Branch, prefix: string) => p.path.includes(part) ? groups.find(g => p.path.includes(g))?.id ?? part.id : prefix + outside(part,p)?.id;
  const from = main && endpoint(main,'<');
  const chosen = from ? [...new Set(picked.slice(1).map(p => endpoint(p,'>')))].filter(to => to !== from && !(from.startsWith('<') && to.startsWith('>'))).map(to => ({from,to,n:1})) : [];
  const seen: Link[] = [];
  function side(prefix: string, title: string) {
    const left = prefix === '<', end = (l: Link) => left ? l.from : l.to, rows = Map.groupBy(links.filter(l => end(l).startsWith(prefix)), end);
    for (const l of chosen) if (end(l).startsWith(prefix) && !rows.has(end(l))) rows.set(end(l), []);
    const sorted = [...rows].sort(([a,x],[b,y]) => Number(chosen.some(l => end(l) === b)) - Number(chosen.some(l => end(l) === a)) || y.reduce((n,l) => n+l.n,0) - x.reduce((n,l) => n+l.n,0));
    const limit = more.includes(prefix) ? sorted.length : Math.max(5,chosen.length);
    return <div className="l-side"><h2>{title}</h2>{sorted.slice(0,limit).map(([key,list]) => {
      const p = product.byId.get(key.slice(1));
      if (!p) return null;
      if (list.length) seen.push(list[0]);
      const text = list.find(l => l.note)?.note || list.slice(0,2).map(l => product.byId.get(left ? l.to : l.from)?.name).filter(n => n !== part!.name).join(', ');
      return <button key={key} className="l-near" {...node(key,p)} data-new={!list.length || undefined} onClick={e => enter(p, e)}><Sign part={p}/><span><b>{p.name}</b>{text && <small>{text}</small>}</span></button>;
    })}{!sorted.length && <p className="l-none">None</p>}{sorted.length > limit && <button className="m-more" onClick={() => expand([...more,prefix])}>{sorted.length-limit} more</button>}</div>;
  }
  const left = side('<','Used by'), right = side('>','Uses');
  return <div className="x-map" onClick={clear}><nav className="l-path" aria-label="Path"><button className="l-back" aria-label="Up a level" onClick={e => enter(part.path.at(-2), e)}><ArrowLeft size={17}/></button>
    <button onClick={e => enter(undefined, e)}>{product.project.name}</button>{part.path.map(p => <Fragment key={p.id}><ChevronRight className="i"/>{p === part ? <span>{p.name}</span> : <button onClick={e => enter(p, e)}>{p.name}</button>}</Fragment>)}</nav>
    <div className="l-board" {...board}><Lines links={main ? chosen : hot ? related : seen} base={base} inner={part.id}/>{left}
      <section className="l-frame" data-node={part.id}><header><Sign part={part}/><div><h1 tabIndex={-1}>{part.name}</h1>{part.what && <p>{part.what}</p>}</div></header>
        {!!tasks.length && <div className="l-own"><Tasks list={tasks} limit={6} own={part.own}/></div>}
        <div className="l-groups">{groups.map(p => card(p))}{!!features.length && <div className="l-feats">{features.map(p => <Feature key={p.id} part={p} map lit={on(p)}/>)}</div>}</div>
      </section>{right}</div></div>;
}
