import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent } from 'react';
import { flushSync } from 'react-dom';
import { ArrowLeft, ChartNoAxesColumn, ListChecks, Map as MapIcon, Search } from 'lucide-react';
import { freeEscape } from './board';
import { single, Tip } from './controls';
import { day, useDesk } from './desk';
import { Sign } from './glyphs';
import { ProductGrowth } from './growth';
import { ProductMap } from './map';
import { kept, place, placePath, recordPath, useProjects, type RecordItem } from './model';
import { pathName, type Branch, type Product } from './parts';
import { Status } from './status';
import { navigate } from './store';

/** The entry left behind keeps its scroll, the width it was seen in and what was pressed for the way back. */
export const leave = (press?: MouseEvent<HTMLElement>) => {
  const page = document.querySelector('.o-page');
  history.replaceState({...history.state, top: page?.scrollTop, wide: page?.clientWidth, pressed: press?.currentTarget.dataset.node}, '');
};

/** Every level is a page of its own. */
export function enter(p?: Branch, press?: MouseEvent<HTMLElement>, view = place.view) {
  const href = placePath({...place, view, part: p?.id}), card = press?.currentTarget.closest<HTMLElement>('.b-card,.l-group,.l-feat');
  if (press) single(press);
  leave();
  if (!card || !document.startViewTransition || matchMedia('(prefers-reduced-motion: reduce)').matches) return navigate(href);
  card.style.viewTransitionName = 'zoom';
  let frame: HTMLElement | null;
  document.startViewTransition(() => {
    flushSync(() => navigate(href));
    card.style.viewTransitionName = '';
    frame = document.querySelector('.l-frame');
    if (frame) frame.style.viewTransitionName = 'zoom';
  }).finished.finally(() => { if (frame) frame.style.viewTransitionName = ''; });
}

// The level shown last. What was pressed there is gone, so the keyboard goes to the title, or on the way up to the part it came from.
let left: string[] | undefined;
/** `path`: ids from the product down, none over all products. */
export function useArrival(path: string[]) {
  useLayoutEffect(() => {
    const from = left?.[path.length], deepest = left?.at(-1), up = path.every((id,n) => left?.[n] === id);
    const page = document.querySelector<HTMLElement>('.o-page')!, known = !!left;
    left = path;
    // What was on screen last opens next time. Over all products there are no Features, so the map there does not put them out of mind.
    if (path.length || place.view === 'growth' || kept('product') === 'growth') kept('product', place.view);
    const {top, wide, pressed} = history.state ?? {}, free = known && document.activeElement === document.body;
    const find = (at: string) => page.querySelector<HTMLElement>(at);
    const same = pressed && document.querySelector<HTMLElement>(`a[data-node="${CSS.escape(pressed)}"]`);
    const back = free && up && from && (same || find(`button[data-node="${CSS.escape(deepest!)}"],a[data-node="${CSS.escape(from)}"],[data-node="${CSS.escape(from)}"] button`));
    // After this the board measures itself and may stand in other columns, and only then the page has its height.
    queueMicrotask(() => {
      if (top) page.scrollTop = top;
      if (!back) return;
      // In another window, or once unfolded words are folded again, the place kept shows something else. Where what was pressed is not there any more, the page stays.
      const card = back.closest('[data-node]')!, box = card.getBoundingClientRect(), view = page.getBoundingClientRect(), lost = box.bottom < view.top || box.top > view.bottom;
      if (wide !== page.clientWidth || lost && (same || !pressed)) card.scrollIntoView({block: 'nearest'});
    });
    if (free) (back || find('.l-frame h1,.x-center h1') || find(':is(.x-map,.x-growth) :is(button,a)'))?.focus({preventScroll: true});
  }, []);
}

export function ProductSwitch() {
  const {project, part, growing} = useProjects();
  const views = (['map','growth','features'] as const).filter(view => view === 'map' || (view === 'growth' ? growing(project) : project)), on = views.find(view => view === place.view) ?? 'map';
  return views.length > 1 && <div className="f-two" role="group" aria-label="Product view">{views.map(view => {
    const label = {map: 'Map', growth: 'Growth', features: 'Features'}[view];
    return <Tip key={view} label={label}><button aria-label={label} aria-pressed={view === on} onClick={() => enter(view === 'growth' ? undefined : part, undefined, view)}>
      {view === 'map' ? <MapIcon size={18}/> : view === 'growth' ? <ChartNoAxesColumn size={18}/> : <ListChecks size={19}/>}</button></Tip>;
  })}</div>;
}

/** By the day in UTC, as the server counts, so that a number says the same on every page and in every time zone. */
export const daysSince = (at: string) => (Date.parse(new Date().toISOString().slice(0, 10)) - Date.parse(at)) / day;
// Where the day has begun already, a feature of today may be of tomorrow in UTC.
export const recentFeature = ({since}: Branch, days: number) => !!since && daysSince(since) >= -1 && daysSince(since) < days;

export function Feature({part: p, map, lit}: {part: Branch; map?: boolean; lit?: boolean}) {
  const [open, show] = useState(place.part === p.id), line = useRef<HTMLButtonElement & HTMLDivElement>(null);
  useLayoutEffect(() => { if (place.part === p.id) line.current?.scrollIntoView({block: 'center'}); }, [p.id]);
  const day = new Date(p.since + 'T00:00'), since = p.since && 'Since ' + day.toLocaleDateString('en', {month: 'long', day: 'numeric', ...(day.getFullYear() !== new Date().getFullYear() && {year: 'numeric'})});
  const said = <>{map ? <b>{p.name}</b> : <span>{p.name}</span>}{recentFeature(p,8) && <small>New</small>}{p.note && <small>{p.note}</small>}</>;
  if (!map && !p.what) return <div ref={line} data-on={place.part === p.id || undefined}>{said}</div>;
  return <><button ref={line} className={map ? 'l-feat' : undefined} data-on={lit || undefined} aria-expanded={!!p.what && open} onClick={e => p.what ? show(!open) : enter(p, e)}>{said}</button>
    {open && p.what && (map ? <p className="l-about">{p.what} <span>{since}</span></p> : <div className="c-about"><p>{p.what}</p><small>{since}</small></div>)}</>;
}

// The search answers yes or no, so a word counts in any of its forms: "deliveries" finds "delivery", "загрузить" finds "загрузка".
const small = new Set(('a an the and or of to in on at by for with from as is are be it its this that them they can could do does no not my your you we i how what where when which who there have has any way possible ' +
  'и или в во на с со к по из за от до для о об у не ни же ли а но это как что он она они его их ты твой мой мы я можно нельзя может есть где когда какой какая какие умеет при возможно возможность').split(' '));
const russian = 'ями|ами|ыми|ими|ого|его|ому|ему|ться|ить|ать|ять|еть|ешь|ишь|ает|яет|ует|ют|ут|ят|ит|ет|ил|ал|ов|ев|ей|ой|ий|ый|ая|яя|ое|ее|ые|ие|ых|их|ую|юю|ам|ям|ах|ях|ом|ем|ок|ек|ен|й|ы|и|а|я|о|е|у|ю|ь';
const latin = /(?<=..[^su])s$|(?<=pay|.{4})ment$|(?<=[aeiouy].*)(?:ing|(?<!e)ed)$|(?<=.{4}[st])ion$|(?<=.{3}[vw])al$|(?<=...if)(?:y|i|icat)$|(?<=.{5})at$|(?<=.{5}[^aeiou])(?:y|ie)$|(?<=..)(?<!e)e$/;
const ending = new RegExp(`(?<=[а-я]{3})(?:${russian})$`), further = new RegExp(`(?<=[а-я]{4})(?:${russian}|л|ан|ац|ир|иров|ор)$|(?<=[а-я]{2}[бвгджзклмнпрстфхцчшщй])к$`);
function stem(word: string) {
  // These would end as "set", "new" and the stem of "менять".
  if (/^(?:settings?|news|меню)$/.test(word)) return word.slice(0, 7);
  let was;
  word = word.replace(ending, '');
  do { was = word; word = word.replace(latin, '').replace(further, '').replace(/(?<=..)([^aeioul])\1$|(?<=.{4})l(l)$/, '$1$2').replace(/(?<=[^aeiou])y$/, 'i'); } while (word !== was);
  return word;
}
const words = (text: string) => (text.normalize().toLowerCase().replaceAll('ё','е').match(/[\p{L}\p{N}\p{M}]+/gu) ?? []).filter(word => !small.has(word));

const alphabets = [/\p{sc=Latin}/gu, /\p{sc=Cyrillic}/gu, /\p{sc=Greek}/gu, /\p{sc=Arabic}/gu, /\p{sc=Hebrew}/gu, /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}]/gu, /\p{sc=Hangul}/gu];

function Find({product}: {product: Product}) {
  const [query, find] = useState<string>(history.state?.asked ?? ''), wanted = words(query).filter(word => word.length > 1);
  const results: {p?: Branch; i?: RecordItem; found: number; named: number; exact: number; rank: number}[] = [];
  function check(p?: Branch, i?: RecordItem) {
    const among = (text: string) => { const list = words(text), stems = new Set(list.map(stem)), form = (word: string) => stems.has(stem(word)); return {exact: wanted.filter(word => list.includes(word)).length + wanted.filter(form).length, found: wanted.filter(word => form(word) || list.some(w => w.startsWith(word))).length}; };
    const {found, exact} = among(i ? i.title : [p!.name, p!.what, p!.note].join(' '));
    if (found) results.push({p, i, found, exact, named: among(i?.title ?? p!.name).found, rank: i ? 0 : p!.features || !p!.parent ? 1 : p!.note ? 2 : 3});
  }
  if (wanted.length) {
    for (const p of product.all) check(p);
    for (const i of product.tasks) check(product.parts(i)[0],i);
    // What the product does already answers before what is planned, however well a task is named. The kind of part goes
    // before the exact word, so that a group cannot answer for its feature and hide the limit.
    results.sort((a,b) => b.found - a.found || Number(!!a.i) - Number(!!b.i) || b.named - a.named || b.rank - a.rank || b.exact - a.exact);
  }
  // A question mostly in an alphabet the map never uses says nothing about the product, so it gets no "No".
  const letters = (alphabet: RegExp) => wanted.join('').match(alphabet)?.length ?? 0, asked = [...alphabets].sort((a,b) => letters(b) - letters(a))[0];
  const foreign = !results.length && !!letters(asked) && !product.all.some(p => [p.name, p.what, p.note].join('').match(asked));
  const first = results[0], answer = !first ? foreign ? 'Nothing found. The map is in another language' : 'No, nothing like this' : first.found < wanted.length ? 'Nothing exactly like this, but close' : first.i ? 'Not yet, but it is planned' : first.p!.note ? 'Yes, with a limit' : 'Yes, it can';
  function ask(text: string) { find(text); history.replaceState({...history.state, asked: text}, ''); }
  return <><div className="c-hero"><h1 tabIndex={-1}>What can {product.project.name} do?</h1><label className="c-find"><Search className="i"/>
    <input type="search" maxLength={100} aria-label="Search features" placeholder="Search features and planned work…" value={query} onChange={e => ask(e.target.value)}/></label></div>
    {wanted.length ? <div className="c-found"><p role="status"><b>{answer}</b></p>{results.slice(0,6).map(({p,i}) =>
      <button key={i ? 'task:' + i.uuid : p!.id} data-node={i ? undefined : p!.id} onClick={e => i ? navigate(recordPath(i)) : enter(p, e)}>{i ? <Status value={i.status} standalone/> : <Sign part={p}/>}
        <span>{i?.title ?? p!.name}<small>{i ? pathName(p) ?? 'Not on the map' : pathName(p!.path.at(-2)) || product.project.name}</small></span><small>{i ? 'Planned' : p!.note}</small></button>)}</div> :
      <div className="c-tiles">{product.top.map(p => <div key={p.id} className="c-tile" data-node={p.id}><Sign part={p}/><button onClick={e => enter(p, e)}>{p.name}</button><p>{p.what}</p>
        <small>{p.features} {p.features === 1 ? 'feature' : 'features'}</small></div>)}</div>}</>;
}

function Features({product, part}: {product: Product; part: Branch}) {
  const root = part.parent && !part.features ? part.path.at(-2)! : part, up = root.path.at(-2), {fold} = useProjects();
  const groups = [...product.all.filter(p => p !== root && p.path.includes(root) && p.features), root];
  return <><div className="c-path"><button onClick={e => enter(up, e)}><ArrowLeft size={16}/>{up?.name ?? 'All features'}</button></div>
    <div className="c-top"><h1 tabIndex={-1}>{root.name}</h1><p>{root.what}</p><button className="o-chip" onClick={e => enter(root, e, 'map')}><MapIcon size={16}/>Show on the map</button></div>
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
  useArrival([project!.id, ...part?.path.map(p => p.id) ?? []]);
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (!freeEscape(e)) return;
      if (lit.task || lit.plan) light({node: lit.node});
      else if (part) enter(part.path.at(-2));
    }
    addEventListener('keydown',key);
    return () => removeEventListener('keydown',key);
  }, [part,lit]);
  if (!product) return <div className="o-calm"><h2>No map of this product yet</h2><p>See what the product can do and which parts a task will change.</p>
    {project && writable.includes(project) && <button className="o-chip" onClick={() => copy(`Make the map of ${project.name} in Oner: read_map gives the guide.`, 'Request copied')}>Copy a request for your agent</button>}</div>;
  if (place.view === 'growth') return <ProductGrowth product={product}/>;
  return place.view === 'features' ? <div className="x-center">{part ? <Features product={product} part={part}/> : <Find product={product}/>}</div> : <ProductMap product={product}/>;
}
