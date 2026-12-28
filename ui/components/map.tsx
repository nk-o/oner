import { Fragment, useId, useLayoutEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { ArrowLeft, ArrowRight, ArrowUpRight, ChevronRight } from 'lucide-react';
import { useBeside } from './beside';
import { Board } from './board';
import { single, Tip } from './controls';
import { useDesk, working } from './desk';
import { Sign } from './glyphs';
import { place, placePath, recordPath, useProjects, type RecordItem } from './model';
import { outside, type Branch, type Product } from './parts';
import { Feature, enter, leave, recentFeature } from './product';
import { Status } from './status';
import { navigate } from './store';

type Link = {from: string; to: string; n: number; notes: string[]};
// What waits on a person first.
const order = ['Needs decision', 'In review', 'In progress', 'To do', 'Paused', 'Backlog'];
const strongest = (a: Link, b: Link) => b.n - a.n;

/** On the way in, only the first step beyond the open branch stands for the other end of a link. */
export function connections(product: Product, part?: Branch) {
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
    const key = from + ' ' + to, link = counts.get(key) ?? {from, to, n: 0, notes: []};
    link.n++;
    if (note && !link.notes.includes(note)) link.notes.push(note);
    counts.set(key, link);
  }
  return [...counts.values()].sort(strongest);
}

/** All coordinates come from this board, after layout. */
function Lines({links, base, inner}: {links: Link[]; base: string; inner: string}) {
  const ref = useRef<SVGSVGElement>(null), tip = useId(), [lines, draw] = useState<ReactNode>();
  useLayoutEffect(() => {
    const svg = ref.current!, board = svg.parentElement!;
    function measure() {
      if (!svg.clientWidth) return draw(null);
      const origin = board.getBoundingClientRect(), box = (el: Element) => {
        const b = el.getBoundingClientRect();
        return {x: b.x - origin.x, y: b.y - origin.y, w: b.width, h: b.height};
      };
      const nodes = new Map([...board.querySelectorAll<HTMLElement>('[data-node]')].map(el => [el.dataset.node!, el]));
      const dots = new Map<string, ReactNode>(), paths: ReactNode[] = [];
      for (const {from, to} of links) {
        const a = nodes.get(from), b = nodes.get(to);
        if (!a || !b) continue;
        const p = box(a), q = box(b);
        let d: string;
        if (from.startsWith('<') || to.startsWith('>')) {
          const left = p.x > q.x, x1 = left ? p.x : p.x + p.w, x2 = left ? q.x + q.w : q.x, c = (x2 - x1) / 2;
          let y1 = p.y + Math.min(p.h / 2, from.startsWith('<') ? 24 : 30), y2 = q.y + Math.min(q.h / 2, to.startsWith('>') ? 24 : 30);
          if (from === inner) y1 = Math.min(Math.max(y2, p.y + 40), p.y + p.h - 24);
          if (to === inner) y2 = Math.min(Math.max(y1, q.y + 40), q.y + q.h - 24);
          d = `M${x1 + 2} ${y1}C${x1 + c} ${y1} ${x2 - c} ${y2} ${x2 + (left ? 4 : -5)} ${y2}`;
        } else {
          if (from === inner || to === inner) continue;
          const start = p.x + p.w, end = q.x + q.w + 5, x = start + 20, y = p.y + 24, w = q.y + 24, v = Math.sign(w - y), r = Math.min(9, Math.abs(end - x), Math.abs(w - y) / 2);
          d = `M${start} ${y}H${x-r}Q${x} ${y} ${x} ${y+v*r}V${w-v*r}Q${x} ${w} ${x-r} ${w}H${end}`;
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

/** `touches`: what the picked task is about, said where the map stands out of sight. */
function Tasks({list, limit = 3, own, touches}: {list: RecordItem[]; limit?: number; own?: RecordItem[]; touches?: string}) {
  const {lit, light, pickedTask} = useDesk(), {docked} = useBeside(), [more, expand] = useState(false);
  return <>{list.slice(0, more ? undefined : limit).map(i => <div key={i.uuid} className="m-line" data-alone={!docked || undefined}><button className="m-task" data-task={i.uuid} data-far={own && !own.includes(i) || undefined}
    aria-pressed={pickedTask === i} onClick={() => light({node: lit.node, ...(pickedTask !== i && {task: i.uuid})})}><Status value={i.status} standalone/><span>{i.title}{pickedTask === i && touches && <small>{touches}</small>}</span></button>
    {!docked && pickedTask === i && <Tip label="Open task"><a className="o-act" href={recordPath(i)} aria-label={'Open ' + i.title}><ArrowUpRight size={16}/></a></Tip>}</div>)}
    {!more && list.length > limit && <button className="m-more" onClick={() => expand(true)}>{list.length - limit} more</button>}</>;
}

/** How many of these tasks stand in each status. */
export const Sum = ({tasks}: {tasks: RecordItem[]}) => <>{[...Map.groupBy(tasks, t => t.status)].sort(([a],[b]) => order.indexOf(a) - order.indexOf(b)).map(([status, list]) =>
  <span key={status}><Status value={status} standalone/>{list.length}</span>)}</>;

/** The way back, in one place on every level. */
export function Path({product, part}: {product: Product; part?: Branch}) {
  const {products} = useProjects(), all = products.length > 1 && ((press: MouseEvent<HTMLElement>) => { single(press); leave(); navigate(placePath({tab: 'product', view: place.view === 'growth' ? 'growth' : 'map'})); });
  const steps: [string, (press: MouseEvent<HTMLElement>) => void][] = [[product.project.name, e => enter(undefined, e)]];
  if (all) steps.unshift(['All products', all]);
  for (const p of part?.path ?? []) steps.push([p.name, e => enter(p, e)]);
  const up = steps.at(-2);
  return up ? <nav className="l-path" aria-label="Path" data-all={!!all || undefined}><button className="l-back" aria-label="Up a level" onClick={up[1]}><ArrowLeft size={17}/></button>
    {steps.map(([name, go], n) => <Fragment key={n}>{!!n && <ChevronRight className="i"/>}{n === steps.length - 1 ? <span>{name}</span> : <button onClick={go}>{name}</button>}</Fragment>)}</nav> : null;
}

const liveFirst = (list: RecordItem[]) => list.sort((a,b) => Number(working(b)) - Number(working(a)));

export function ProductMap({product}: {product: Product}) {
  const {part, fold} = useProjects(), {pickedTask, lit} = useDesk(), links = connections(product);
  if (part) return <Inside product={product} part={part}/>;
  const picked = pickedTask ? product.parts(pickedTask) : [], main = picked[0]?.path[0].id;
  const marked = main || lit.plan ? new Set(product.top.filter(p => picked.some(a => a.path[0] === p) || !!lit.plan && p.own.some(i => i.plan === lit.plan)).map(p => p.id)) : undefined;
  const fresh = Map.groupBy(product.all.filter(p => p.parent && !p.features && recentFeature(p, 7)), p => p.path[0]);
  const zones = [...Map.groupBy(product.top, p => p.zone)].map(([name, list]) => ({name, spots: list.map(p => {
    const tasks = fold(p.own), news = fresh.get(p)?.length;
    return {key: p.id, sign: <Sign part={p}/>, name: p.name, what: p.what, open: (press: MouseEvent<HTMLElement>) => enter(p, press),
      sum: (!!tasks.length || !!news) && <><Sum tasks={tasks}/>{!!news && <small title="This week">{news} new</small>}</>};
  })}));
  return <div className="x-map"><Path product={product}/><Board zones={zones} links={links} most={5} marked={marked} main={main} about={key => {
    const list = liveFirst(fold(product.byId.get(key)!.own)), others = product.top.filter(p => marked?.has(p.id) && p.id !== main).map(p => p.name).join(', ');
    return !!list.length && <section className="b-ends"><h3>Tasks<small>{list.length}</small></h3><Tasks list={list} touches={others && 'Also touches ' + others}/></section>;
  }}/></div>;
}

function Inside({product, part}: {product: Product; part: Branch}) {
  const {fold} = useProjects(), {pickedTask, lit, light} = useDesk();
  const [over, point] = useState(''), timer = useRef(0), [more, expand] = useState<string[]>([]);
  useLayoutEffect(() => () => clearTimeout(timer.current), []);
  const links = connections(product, part), picked = pickedTask ? product.parts(pickedTask) : [], main = picked[0];
  const active = !!main || !!lit.plan, hot = active ? '' : over;
  const related = hot ? links.filter(l => l.from === hot || l.to === hot) : [];
  const on = (p: Branch) => picked.some(a => a.path.includes(p)) || !!lit.plan && p.own.some(i => i.plan === lit.plan);
  const node = (key: string, p: Branch) => ({'data-node': key, 'data-on': on(p) || undefined, 'data-over': hot === key || undefined,
    'data-near': related.some(l => l.from === key || l.to === key) && hot !== key || undefined});
  function aim(el: EventTarget | null, wait = false) {
    clearTimeout(timer.current);
    const key = (el as Element | null)?.closest<HTMLElement>('[data-node]')?.dataset.node;
    const move = () => point(key && key !== part.id ? key : '');
    if (wait) timer.current = window.setTimeout(move, 70); else move();
  }
  const board = {'data-hot': hot || undefined, 'data-lit': active || undefined,
    onPointerOver: (e: React.PointerEvent) => { if (e.pointerType !== 'touch') aim(e.target, true); }, onPointerLeave: () => aim(null),
    onFocus: (e: React.FocusEvent) => { if (e.target.matches(':focus-visible')) aim(e.target); }, onBlur: () => aim(null)};
  const base = main ? 'new' : hot ? 'old' : 'calm', now = (list: RecordItem[]) => liveFirst(fold(list));
  const card = (p: Branch) => <div key={p.id} className="l-group" {...node(p.id,p)}>
    <button className="m-name" onClick={e => enter(p, e)}><Sign part={p}/><span><b>{p.name}</b><small>{p.what}</small></span><ArrowRight className="m-in"/></button>
    <div className="m-body"><Tasks list={[...now(p.own), ...now(p.touched)]} own={p.own}/></div></div>;
  const clear = (e: MouseEvent) => { if (active && !(e.target as Element).closest('button,a')) light({}); };
  const groups = part.inside.filter(p => p.features), features = part.inside.filter(p => !p.features);
  const direct = (i: RecordItem) => !groups.some(g => g.own.includes(i) || g.touched.includes(i));
  const tasks = [...now(part.own.filter(direct)), ...now(part.touched.filter(direct))];
  const endpoint = (p: Branch, prefix: string) => p.path.includes(part) ? groups.find(g => p.path.includes(g))?.id ?? part.id : prefix + outside(part,p)?.id;
  const from = main && endpoint(main,'<');
  const chosen = from ? [...new Set(picked.slice(1).map(p => endpoint(p,'>')))].filter(to => to !== from && !(from.startsWith('<') && to.startsWith('>'))).map(to => ({from,to,n:1,notes:[]})) : [];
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
      const text = list.flatMap(l => l.notes)[0] || list.slice(0,2).map(l => product.byId.get(left ? l.to : l.from)?.name).filter(n => n !== part!.name).join(', ');
      return <button key={key} className="l-near" {...node(key,p)} data-new={!list.length || undefined} onClick={e => enter(p, e)}><Sign part={p}/><span><b>{p.name}</b>{text && <small>{text}</small>}</span></button>;
    })}{!sorted.length && <p className="l-none">None</p>}{sorted.length > limit && <button className="m-more" onClick={() => expand([...more,prefix])}>{sorted.length-limit} more</button>}</div>;
  }
  const left = side('<','Used by'), right = side('>','Uses');
  return <div className="x-map" onClick={clear}><Path product={product} part={part}/>
    <div className="l-board" {...board}><Lines links={main ? chosen : hot ? related : seen} base={base} inner={part.id}/>{left}
      <section className="l-frame" data-node={part.id}><header><Sign part={part}/><div><h1 tabIndex={-1}>{part.name}</h1>{part.what && <p>{part.what}</p>}</div></header>
        {!!tasks.length && <div className="l-own"><Tasks list={tasks} limit={6} own={part.own}/></div>}
        <div className="l-groups">{groups.map(card)}{!!features.length && <div className="l-feats">{features.map(p => <Feature key={p.id} part={p} map lit={on(p)}/>)}</div>}</div>
      </section>{right}</div></div>;
}
