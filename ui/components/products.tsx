// The level above every product: which there are, what each uses of the others, and where work goes on.
import { Layers } from 'lucide-react';
import { useBeside } from './beside';
import { Board, Ends, useFollow, type Link, type Zone } from './board';
import { single } from './controls';
import { open, paper, useDesk } from './desk';
import { Growth, Weeks } from './growth';
import { Sum } from './map';
import { place, placePath, useProjects, type Project } from './model';
import { leave, useArrival } from './product';
import { Mark } from './rows';
import { useShelf } from './shelf';
import { navigate } from './store';

const pathTo = (p: Project, view: 'map' | 'growth' = 'map') => placePath({project: p.id, tab: p.mapped ? 'product' : 'today', ...(p.mapped && {view})});

/** Groups in the order things flow: what mostly uses others at the left, what others rest on at the right. */
function flowing(zones: Zone[], links: Link[]) {
  const of = new Map(zones.flatMap(z => z.spots.map(s => [s.key, z] as const)));
  const base = new Map(zones.map(z => {
    const out = links.filter(l => of.get(l.from) !== of.get(l.to)), given = out.filter(l => of.get(l.to) === z).length, taken = out.filter(l => of.get(l.from) === z).length;
    return [z, given + taken ? given / (given + taken) : .5] as const;
  }));
  return [...zones].sort((a, b) => base.get(a)! - base.get(b)!);
}

function useProducts() {
  const {products, items, fold} = useProjects(), {main, rest} = useShelf(), ids = new Set(products.map(p => p.id)), tasks = Map.groupBy(items.filter(open), i => i.project);
  const links: Link[] = products.flatMap(p => (p.related ?? []).filter(id => ids.has(id)).map(id => ({from: p.id, to: id, notes: p.usesFor?.[id] ? [p.usesFor[id]] : []})));
  // Where few lines find room, those to what most others use come first.
  const users = Map.groupBy(links, l => l.to);
  links.sort((a, b) => users.get(b.to)!.length - users.get(a.to)!.length);
  const spot = (p: Project) => {
    const own = fold(tasks.get(p.id) ?? []);
    const busy = ['Needs decision', 'In progress'].flatMap(status => { const list = own.filter(i => i.status === status); return list.length ? [<Sum key={status} tasks={list}/>] : []; });
    return {key: p.id, sign: <Mark id={p.id}/>, name: p.name, sum: busy.length ? busy : undefined, open: (press: React.MouseEvent<HTMLElement>) => { single(press); leave(); navigate(pathTo(p)); }};
  };
  const zones = [...Map.groupBy([...main, ...rest], node => node.group)].map(([group, nodes]) => ({name: group?.name ?? '', spots: nodes.flatMap(node => node.list as Project[]).filter(p => ids.has(p.id)).map(spot)})).filter(z => z.spots.length);
  return {links, zones: flowing(zones, links), spots: new Map(zones.flatMap(z => z.spots.map(s => [s.key, s] as const)))};
}

export function Products() {
  const {zones, links} = useProducts();
  useArrival([]);
  return <div className="x-map"><Board zones={zones} links={links} most={4} plain/></div>;
}

export function ProductsGrowth() {
  const {products, items, fold} = useProjects(), mapped = products.filter(p => p.mapped), tasks = Map.groupBy(items.filter(i => open(i) && !paper(i)), i => i.project);
  useArrival([]);
  return <Growth still={mapped.filter(p => !p.weeks).map(p => p.name)}
    rows={mapped.filter(p => p.weeks).map(p => ({key: p.id, sign: <Mark id={p.id}/>, name: p.name, weeks: p.weeks!, fresh: p.fresh ?? 0, planned: fold(tasks.get(p.id) ?? []).length, href: pathTo(p, 'growth')}))}/>;
}

export function OfProducts() {
  const {products} = useProjects(), {lit, light} = useDesk(), {lower} = useBeside(), {links, spots} = useProducts(), held = products.find(p => p.id === lit.node);
  useFollow();
  if (held) return <><header/><button className="s-back" onClick={() => { light({}); lower(); }}>Back to all products</button>
    <div className="o-ident"><span className="o-big"><Mark id={held.id}/></span><h2 className="o-ref">{held.name}</h2>{held.description && <p>{held.description}</p>}<a className="o-chip o-stand" href={pathTo(held)} onClick={leave}>Open {held.name}</a></div>
    <Ends held={held.id} links={links} spots={spots}/>{held.weeks && <section><h3>Changes</h3><div className="o-box"><Weeks weeks={held.weeks} named/></div></section>}</>;
  return <><header/><div className="o-ident"><span className="o-big"><i className="o-tile"><Layers size={30} strokeWidth={1.6}/></i></span><h2 className="o-ref">All products</h2></div>
    {place.view !== 'growth' && <Base links={links} spots={spots} of="products"/>}</>;
}

/** What most others use: a change there is felt the widest. */
export function Base({links, spots, of}: {links: Link[]; spots: Parameters<typeof Ends>[0]['spots']; of: string}) {
  const {light} = useDesk(), list = [...Map.groupBy(links, l => l.to)].filter(([, l]) => l.length > 2).sort(([, a], [, b]) => b.length - a.length).slice(0, 5);
  return list.length ? <section><h3>Most depends on</h3><div className="o-box">{list.map(([key, l]) => <button key={key} type="button" className="o-tie" onClick={() => light({node: key})}>
    <i className="o-ic">{spots.get(key)?.sign}</i><span>{spots.get(key)?.name}</span><small>{l.length} {of}</small></button>)}</div></section> : null;
}
