// Where the work goes: the changes agents sent with the map by week, what is planned there, and what a person should look at.
import type { ReactNode } from 'react';
import { ArrowRight, CircleDashed, Hourglass, Map as MapIcon, Scale, Target } from 'lucide-react';
import { Sign } from './glyphs';
import { Path } from './map';
import { place, placePath, useProjects } from './model';
import type { Branch, Product } from './parts';
import { daysSince, leave, recentFeature } from './product';

const count = 12, day = 864e5, blank = () => Array<number>(count).fill(0), sum = (list: number[]) => list.reduce((a, b) => a + b, 0), lately = (weeks: number[]) => sum(weeks.slice(-4));
const changes = (n: number) => n === 1 ? '1 change' : n + ' changes';

/** One change counts once for each top part it reached, however many parts inside it. */
export function activity({project, top, byId, links}: Product) {
  const weeks = new Map(top.map(p => [p, blank()])), alone = new Map<Branch, number>(), pairs = new Map<string, {a: Branch; b: Branch; times: number; close: number}>();
  const all = blank(); let lost = 0;
  for (const {at, parts} of project.changes ?? []) {
    const week = count - 1 - Math.trunc(daysSince(at) / 7), reached = top.filter(p => parts.some(id => byId.get(id)?.path[0] === p));
    if (week < 0 || week >= count) continue;
    all[week]++;
    if (!reached.length) lost++;
    for (const p of reached) weeks.get(p)![week]++;
    // A sweep over the whole product says nothing about which parts belong together, so it does not help to find them.
    const close = Number(reached.length < 6);
    reached.forEach((a, n) => {
      alone.set(a, (alone.get(a) ?? 0) + close);
      for (const b of reached.slice(n + 1)) { const key = a.id + ' ' + b.id, pair = pairs.get(key) ?? {a, b, times: 0, close: 0}; pair.times++; pair.close += close; pairs.set(key, pair); }
    });
  }
  const linked = new Set(links.flatMap(({from, to}) => [from.path[0].id + ' ' + to.path[0].id, to.path[0].id + ' ' + from.path[0].id]));
  const together = [...pairs].filter(([key, {a, b, close}]) => close > 4 && close >= .4 * Math.min(alone.get(a)!, alone.get(b)!) && !linked.has(key)).map(([, pair]) => pair).sort((x, y) => y.close - x.close).slice(0, 2).sort((x, y) => y.times - x.times);
  return {weeks, together, all, lost};
}

/** `top` puts several on one scale. `named` says the last two weeks in words. */
export function Weeks({weeks, top = Math.max(...weeks), named}: {weeks: number[]; top?: number; named?: boolean}) {
  const now = weeks.at(-1)!;
  const bars = <span className="g-weeks" role="img" aria-label={`${changes(sum(weeks))} in ${count} weeks, ${now} this week`}>{weeks.map((n, i) => <i key={i} data-now={i === count - 1 || undefined} style={{height: n ? 12 + 88 * Math.sqrt(n / top) + '%' : undefined}} data-none={!n || undefined}/>)}</span>;
  return named ? <div className="g-beside">{bars}<span>{now || 'Nothing'} this week<small>{weeks.at(-2)} the week before</small></span></div> : bars;
}

export type Growing = {key: string; sign: ReactNode; name: string; weeks: number[]; fresh: number; planned: number; href: string};
export function Growth({rows, still = [], children}: {rows: Growing[]; still?: string[]; children?: ReactNode}) {
  const top = Math.max(...rows.flatMap(r => r.weeks)), sorted = [...rows].sort((a, b) => lately(b.weeks) - lately(a.weeks) || sum(b.weeks) - sum(a.weeks) || b.planned - a.planned);
  const starts = blank().map((_, n) => new Date(Date.now() - ((count - n) * 7 - 1) * day)), month = (d: Date) => d.toLocaleDateString('en', {month: 'short', timeZone: 'UTC'});
  return <div className="x-growth">{children}<h2>Changes by week</h2>
    <div className="g-row g-head" aria-hidden="true"><span/><span className="g-months">{starts.map((d, n) => <i key={n}>{(!n ? d.getUTCDate() < 22 : d.getUTCMonth() !== starts[n - 1].getUTCMonth()) && month(d)}</i>)}</span><small>Last 4 weeks</small><small>New this week</small><small>Planned</small></div>
    {sorted.map(r => <a key={r.key} className="g-row" data-node={r.key} href={r.href} onClick={leave}><span className="g-name">{r.sign}<b>{r.name}</b></span><Weeks weeks={r.weeks} top={top}/>
      <small>{!!lately(r.weeks) && <>{lately(r.weeks)}<span> {changes(lately(r.weeks)).split(' ')[1]} in 4 weeks</span></>}</small><small data-fresh={!!r.fresh || undefined}>{!!r.fresh && <>{r.fresh}<span> new</span></>}</small><small>{!!r.planned && <>{r.planned}<span> planned</span></>}</small></a>)}
    {!!still.length && <p className="g-still"><b>No changes known for {count} weeks</b>{still.join(', ')}</p>}</div>;
}

type Note = {icon: ReactNode; text: ReactNode; detail: string; to?: Branch};
/** Each line follows from a rule anyone can check in the numbers, not from a model. */
function notes({top}: Product, {weeks, together, all, lost}: ReturnType<typeof activity>, planned: Map<Branch, number>, loose: number): Note[] {
  const list: Note[] = [], share = (part: number, whole: number) => whole ? part / whole : 0, recent = (p: Branch) => lately(weeks.get(p)!), open = (p: Branch) => planned.get(p)!;
  // Before the first change that was sent nothing is known, so its week may be known in part.
  const from = all.findIndex(Boolean), work = lately(all), plans = sum([...planned.values()]) + loose;
  const [busy, next] = [...top].sort((a, b) => recent(b) - recent(a)), wanted = [...top].sort((a, b) => open(b) - open(a));
  if (work > 7 && share(recent(busy), work) >= .3 && !(next && recent(next) === recent(busy))) list.push({icon: <Target/>, text: <><b>{busy.name}</b> takes the most work</>, detail: `${recent(busy)} of the ${work} changes in the last 4 weeks`, to: busy});
  const most = wanted[0], asked = share(open(most), plans), ahead = top.filter(p => recent(p) > recent(most)).length;
  if (plans > 11 && work && asked >= .3 && share(recent(most), work) < asked / 2 && ahead >= top.length / 2 && !(wanted[1] && open(wanted[1]) === open(most))) list.push({icon: <Scale/>, text: <><b>{most.name}</b> has the most plans and little of the work</>, detail: `${open(most)} of the ${plans} open tasks, ${recent(most)} of the ${work} changes in the last 4 weeks`, to: most});
  for (const p of wanted.filter(p => open(p) > 2 && !list.some(n => n.to === p))) {
    const quiet = count - 1 - Math.max(weeks.get(p)!.findLastIndex(Boolean), from);
    if (from >= 0 && quiet > 3 && list.length < 3) list.push({icon: <Hourglass/>, text: <>{open(p)} tasks wait in <b>{p.name}</b></>, detail: `Nothing changed there for ${quiet} weeks`, to: p});
  }
  for (const {a, b, times} of together) list.push({icon: <CircleDashed/>, text: <><b>{a.name}</b> and <b>{b.name}</b> change together</>, detail: `${times} times in ${count} weeks, and the map has no link between them`, to: sum(weeks.get(a)!) < sum(weeks.get(b)!) ? a : b});
  if (sum(all) > 7 && share(lost, sum(all)) > .3) list.push({icon: <MapIcon/>, text: 'Much of the work is outside the map', detail: `${lost} of the ${sum(all)} changes in ${count} weeks belong to no part`});
  return list;
}

export function ProductGrowth({product}: {product: Product}) {
  const {fold} = useProjects(), life = activity(product), planned = new Map(product.top.map(p => [p, fold(p.own).length])), out = notes(product, life, planned, fold(product.loose).length);
  const to = (p: Branch) => placePath({...place, view: 'map', part: p.id});
  const fresh = Map.groupBy(product.all.filter(p => p.parent && !p.features && recentFeature(p, 7)), p => p.path[0]);
  return <Growth rows={product.top.map(p => ({key: p.id, sign: <Sign part={p}/>, name: p.name, weeks: life.weeks.get(p)!, fresh: fresh.get(p)?.length ?? 0, planned: planned.get(p)!, href: to(p)}))}>
    <Path product={product}/>{!!out.length && <><h2>What stands out</h2><div className="g-notes">{out.map(({icon, text, detail, to: p}, n) => {
      const said = <>{icon}<span>{text}<small>{detail}</small></span></>;
      return p ? <a key={n} data-node={'note ' + n} href={to(p)} onClick={leave}>{said}<ArrowRight/></a> : <div key={n}>{said}</div>;
    })}</div></>}</Growth>;
}
