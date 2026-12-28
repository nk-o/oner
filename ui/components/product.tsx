import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { ArrowLeft, ListChecks, Map as MapIcon, Search } from 'lucide-react';
import { overlaid, Tip } from './controls';
import { day, time, useDesk } from './desk';
import { Sign } from './glyphs';
import { ProductMap } from './map';
import { kept, opened, place, placePath, recordPath, useProjects, type RecordItem } from './model';
import { pathName, type Branch, type Product } from './parts';
import { Status } from './status';
import { navigate } from './store';

export function enter(p?: Branch, card?: HTMLElement, view = place.view) {
  const href = placePath({...place, view, part: p?.id});
  if (card?.querySelector(':focus-visible')) requestAnimationFrame(() => document.querySelector<HTMLElement>('.l-frame h1')?.focus({preventScroll:true}));
  if (!card || !document.startViewTransition || matchMedia('(prefers-reduced-motion: reduce)').matches) return navigate(href);
  card.style.viewTransitionName = 'zoom';
  let frame: HTMLElement | null;
  document.startViewTransition(() => {
    flushSync(() => navigate(href));
    card.style.viewTransitionName = '';
    frame = document.querySelector('.l-frame');
    if (frame) {
      frame.style.viewTransitionName = 'zoom';
      frame.querySelector('h1')?.focus({preventScroll:true});
    }
  }).finished.finally(() => { if (frame) frame.style.viewTransitionName = ''; });
}

export function ProductSwitch() {
  const {part} = useProjects();
  return <div className="f-two" role="group" aria-label="Product view">{(['map','features'] as const).map(view => {
    const label = view === 'map' ? 'Map' : 'Features';
    return <Tip key={view} label={label}><button aria-label={label} aria-pressed={place.view === view} onClick={() => enter(part, undefined, view)}>
      {view === 'map' ? <MapIcon size={18}/> : <ListChecks size={19}/>}</button></Tip>;
  })}</div>;
}

export const recentFeature = (p: Branch, days: number) => {
  const elapsed = Date.now() - time(p.since && p.since + 'T00:00');
  return elapsed >= 0 && elapsed < days * day;
};

export function Feature({part: p, map, lit}: {part: Branch; map?: boolean; lit?: boolean}) {
  const [open, show] = useState(place.part === p.id), line = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => { if (place.part === p.id) line.current?.scrollIntoView({block: 'center'}); }, [p.id]);
  const since = p.since && 'Since ' + new Date(p.since + 'T00:00').toLocaleDateString('en', {month: 'long', day: 'numeric'});
  return <><button ref={line} className={map ? 'l-feat' : undefined} data-on={lit || undefined} aria-expanded={!!p.what && open}
    onClick={e => p.what ? show(!open) : map ? enter(p, e.currentTarget) : enter(p, undefined, 'map')}>
    {map ? <b>{p.name}</b> : <span>{p.name}</span>}{recentFeature(p,8) && <small>New</small>}{p.note && <small>{p.note}</small>}</button>
    {open && p.what && (map ? <p className="l-about">{p.what} <span>{since}</span></p> : <div className="c-about"><p>{p.what}</p><small>{since}</small></div>)}</>;
}

// A word in another form is still the same word: "exports" finds "export", "загрузка" finds "загрузить".
function matches(word: string, asked: string) {
  const cut = asked.length < 5 ? 0 : asked.length < 6 ? 1 : 2;
  return word.startsWith(asked) || !!cut && word.length < asked.length + cut && word.startsWith(asked.slice(0,-cut));
}

function Find({product}: {product: Product}) {
  const [query, find] = useState('');
  const words = (text: string) => text.normalize().toLowerCase().match(/[\p{L}\p{N}\p{M}]+/gu) ?? [], wanted = words(query);
  const results: {p?: Branch; i?: RecordItem; score: number; exact: boolean}[] = [];
  function check(p?: Branch, i?: RecordItem) {
    const found = (text: string) => { const list = words(text); return wanted.filter(word => list.some(w => matches(w,word))).length; };
    const n = found(i ? i.title : [p!.name, p!.what, p!.note].join(' '));
    if (!n) return;
    const exact = n === wanted.length;
    const score = n * 10 + found(i?.title ?? p!.name) * 4 + (i ? 2 : p!.features || !p!.parent ? 1 : p!.note ? 3 : 4);
    results.push({p,i,score,exact});
  }
  if (wanted.length) {
    for (const p of product.all) check(p);
    for (const i of product.tasks) check(product.parts(i)[0],i);
    results.sort((a,b) => b.score - a.score);
  }
  const first = results[0], answer = !first ? 'No, nothing like this' : !first.exact ? 'Nothing exactly like this, but close' : first.i ? 'Not yet, but it is planned' : first.p!.note ? 'Yes, with a limit' : 'Yes, it can';
  return <><div className="c-hero"><h1>What can {product.project.name} do?</h1><label className="c-find"><Search className="i"/>
    <input type="search" aria-label="Search features" placeholder="Search features and planned work…" value={query} onChange={e => find(e.target.value)}/></label></div>
    {wanted.length ? <div className="c-found"><p role="status"><b>{answer}</b></p>{results.slice(0,6).map(({p,i}) =>
      <button key={i ? 'task:' + i.uuid : p!.id} onClick={() => i ? navigate(recordPath(i)) : enter(p)}>{i ? <Status value={i.status} standalone/> : <Sign part={p}/>}
        <span>{i?.title ?? p!.name}<small>{i ? pathName(p) ?? 'Not on the map' : pathName(p!.path.at(-2)) || product.project.name}</small></span><small>{i ? 'Planned' : p!.note}</small></button>)}</div> :
      <div className="c-tiles">{product.top.map(p => <div key={p.id} className="c-tile"><Sign part={p}/><button onClick={() => enter(p)}>{p.name}</button><p>{p.what}</p>
        <small>{p.features} {p.features === 1 ? 'feature' : 'features'}</small></div>)}</div>}</>;
}

function Features({product, part}: {product: Product; part: Branch}) {
  const root = part.parent && !part.features ? part.path.at(-2)! : part, up = root.path.at(-2), {fold} = useProjects();
  const groups = [...product.all.filter(p => p !== root && p.path.includes(root) && p.features), root];
  return <><div className="c-path"><button onClick={() => enter(up)}><ArrowLeft size={16}/>{up?.name ?? 'All features'}</button></div>
    <div className="c-top"><h1>{root.name}</h1><p>{root.what}</p><button className="o-chip" onClick={() => enter(root, undefined, 'map')}><MapIcon size={16}/>Show on the map</button></div>
    {groups.map(g => {
      const features = g.inside.filter(p => !p.features), tasks = fold(g.own.filter(i => {
        const p = product.parts(i)[0];
        return p === g || features.includes(p);
      }));
      return (!!features.length || !!tasks.length) && <section key={g.id} className="c-group">{g !== root && <h2>{g.name}</h2>}
        <ul>{features.map(p => <li key={p.id}><Feature part={p}/></li>)}</ul>
        {!!tasks.length && <><h3>Planned</h3><ul>{tasks.map(i => <li key={i.uuid}><a href={recordPath(i)}><Status value={i.status} standalone/><span>{i.title}</span></a></li>)}</ul></>}
      </section>;
    })}</>;
}

export function ProductView() {
  const {project, product, part} = useProjects(), {lit, light, writable, copy} = useDesk();
  useEffect(() => {
    if (place.view) kept('product',place.view);
    function key(e: KeyboardEvent) {
      if (opened || e.key !== 'Escape' || e.defaultPrevented || e.repeat || e.isComposing || overlaid() || document.querySelector('.o-dim,[data-dirty]') || (e.target as Element).closest?.('input,textarea,[contenteditable]')) return;
      if (lit.task || lit.plan) light({});
      else if (part) enter(part.path.at(-2));
    }
    addEventListener('keydown',key);
    return () => removeEventListener('keydown',key);
  }, [part,lit]);
  if (!product) return <div className="o-calm"><h2>No map of this product yet</h2><p>See what the product can do and which parts a task will change.</p>
    {project && writable.includes(project) && <button className="o-chip" onClick={() => copy(`Make the map of ${project.name} in Oner: read_map gives the guide.`, 'Request copied')}>Copy a request for your agent</button>}</div>;
  return place.view === 'features' ? <div className="x-center">{part ? <Features product={product} part={part}/> : <Find product={product}/>}</div> : <ProductMap product={product}/>;
}
