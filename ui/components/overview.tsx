// What a person needs to know about a record without reading it: what was said last, how much is done, what it led to. The sidebar of a record is made of these parts.
import { useEffect, useLayoutEffect, useMemo, useState, type ReactNode, type MouseEventHandler } from 'react';
import { ChevronDown } from 'lucide-react';
import { contentLink, isDocument, relatedItem } from '../project-model.mjs';
import { Tip } from './controls';
import { age } from './desk';
import { Glyph, type GlyphName } from './glyphs';
import { messageTime } from './message-time.mjs';
import { agents, clean, placePath, recordPath, useProjects, when, type Comment, type RecordItem } from './model';
import { Agent, Art, Initial, Mark } from './rows';
import { useWhose } from './start';
import { Spin } from './list';

/** What scrolls the record: the whole page. */
export const scroller = () => document.querySelector<HTMLElement>('.o-record');
const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' as const : 'smooth' as const;
export function reach(target?: Element | null, block: ScrollLogicalPosition = 'start') { target?.scrollIntoView({behavior: calm(), block}); }

const words = (item: RecordItem) => [item.url, ...(item.attachments ?? []).map(a => a.url), item.description, ...item.comments.map(c => c.body)].join('\n');
const unique = (text: string, link: RegExp) => [...new Map([...text.matchAll(link)].map(m => [m[0], m] as const)).values()];
/** Pull requests and agent sessions named anywhere on the record: its source, files, text and discussion. */
export function results(item: RecordItem) {
  const text = words(item);
  return {pulls: unique(text, /https:\/\/github\.com\/[\w.-]+\/([\w.-]+)\/pull\/(\d+)/g).map(([url, repo, n]) => ({url, name: repo + ' #' + n})),
    sessions: unique(text, /https:\/\/ampcode\.com\/threads\/T-[\w-]+/g).map(([url]) => url)};
}

export type Heading = {text: string; level: number};
/** The headings of a text, as its Markdown says them, so the outline is there before the editor is. */
export function useHeadings(item: RecordItem): Heading[] {
  return useMemo(() => {
    const list: Heading[] = [];
    let fence = '';
    for (const line of item.description.split('\n')) {
      // Code ends with a line of the same signs, at least as many as it began with.
      const [, signs, rest] = /^\s*(`{3,}(?!.*`)|~{3,})(.*)$/.exec(line) ?? [];
      if (signs && !fence) fence = signs;
      else if (signs?.startsWith(fence) && !rest.trim()) fence = '';
      const found = !fence && /^(#{1,6})\s+(.+?)\s*#*$/.exec(line);
      if (found) list.push({level: found[1].length, text: found[2].replace(/[*_`]|\[([^\]]*)\]\([^)]*\)/g, '$1')});
    }
    const top = Math.min(...list.map(h => h.level));
    return list.map(h => ({...h, level: h.level - top}));
  }, [item.description]);
}
// A heading inside a list is no part of the outline.
const drawn = () => [...document.querySelectorAll<HTMLElement>('.o-task .body .prose > :is(h1,h2,h3,h4,h5,h6)')];
export function Outline({list}: {list: Heading[]}) {
  const [here, set] = useState(0);
  useEffect(() => {
    const box = scroller();
    if (!box) return;
    let frame = 0;
    const look = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(() => {
      const heads = drawn(), line = box.getBoundingClientRect().top + 190;
      // At the very end the last headings cannot reach the line, so the last one in sight counts.
      const end = box.scrollTop + box.clientHeight >= box.scrollHeight - 4;
      set(end && box.scrollTop > 0 ? heads.length - 1 : Math.max(0, heads.findLastIndex(h => h.getBoundingClientRect().top <= line)));
    }); };
    look();
    box.addEventListener('scroll', look, {passive: true});
    return () => { cancelAnimationFrame(frame); box.removeEventListener('scroll', look); };
  }, []);
  return <nav className="o-outline" aria-label="Contents">{list.map(({text, level}, at) => <button key={at} type="button" style={{'--deep': Math.min(level, 2)} as object} aria-current={at === here || undefined}
    onClick={() => reach(drawn()[at])}><span>{text}</span></button>)}</nav>;
}

export const plain = (text: string) => clean(text).replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/:\s*https?:\/\/\S+/g, '.').replace(/https?:\/\/\S+/g, '').replace(/^\s*[#>]+\s+/gm, '').replace(/[*`]+|(?<![\p{L}\p{N}_])_+|_+(?![\p{L}\p{N}_])/gu, '').replace(/\s+/g, ' ').replace(/ ([,.:;])/g, '$1').trim();
/** An agent writes for a person. Keep the person's face and mark it with the model's logo. */
export function CommentFace({comment, scope}: {comment: Comment; scope?: string}) {
  const agent = comment.executor || comment.client;
  return <span className="o-comment-face"><Initial name={comment.author} scope={scope}/>{agent && <Agent name={agent} size={11}/>}</span>;
}

export function CommentTime({date, joined}: {date?: string; joined?: boolean}) {
  const label = date && messageTime(date);
  if (!label) return null;
  // A follow-up has only the avatar's space and shares the date just above it.
  const start = joined ? label.lastIndexOf(' ') + 1 : 0;
  return <small><time dateTime={date} title={when(date)}>{start > 0 && <span className="sr-only">{label.slice(0, start)}</span>}{label.slice(start)}</time></small>;
}

/** The last words on a record. An agent reports there, so a task in review starts with what was done. */
export function Latest({item, discuss}: {item: RecordItem; discuss: () => void}) {
  const paper = isDocument(item.kind), last = paper ? item.comments.at(-1) : item.comments.findLast(c => !c.agentActivity);
  if (!last) return null;
  const agent = last.executor || last.client;
  return <section><h3>Last comment</h3><div className="o-box"><button type="button" className="o-latest" onClick={paper ? () => reach([...document.querySelectorAll('.o-task .discussion .comment')].at(-1)) : discuss}>
    <span><CommentFace comment={last} scope={item.scope}/><b>{last.author}{agent && ' · ' + agent}</b><CommentTime date={last.createdAt}/></span>
    <p>{plain(last.body)}</p></button></div></section>;
}

/** The agent at work on the record, and for how long. */
export function Now({working}: {working: NonNullable<RecordItem['working']>}) {
  const whose = useWhose(), model = working.executor.split(' · ')[1];
  return <p className="o-now"><Spin/><span><b>{whose(working)}</b>{model && <span>{model}</span>}</span><small>{age(working.since)}</small></p>;
}

/** Whether the last comment lies below what the record shows as it opens. What is in sight is not said again beside itself. */
export function useOutOfSight(item: RecordItem) {
  const [out, set] = useState(false);
  useLayoutEffect(() => {
    if (!isDocument(item.kind)) return;
    const box = scroller(), article = document.querySelector<HTMLElement>('.o-task article');
    if (!box || !article) return;
    let touched = false;
    const look = () => {
      // Decided as the record opens: what a person writes later does not move the summary.
      if (touched || box.scrollTop >= 1) return;
      const last = [...article.querySelectorAll('.discussion .comment')].at(-1);
      set(!!last && last.getBoundingClientRect().top > box.getBoundingClientRect().bottom - 180);
    };
    const stop = () => { touched = true; }, watch = new ResizeObserver(look);
    look();
    watch.observe(article);
    article.addEventListener('keydown', stop);
    return () => { watch.disconnect(); article.removeEventListener('keydown', stop); };
  }, [item.uuid, item.whole, item.kind]);
  return out;
}

/** A line that leads somewhere: its sign and its name, under it what is said about it, and at the end how much there is. */
export const Tie = ({icon, href, children, out, note, end, title, node, onClick}: {icon: GlyphName | ReactNode; href: string; children: ReactNode; out?: boolean; note?: ReactNode; end?: ReactNode; title?: string; node?: string; onClick?: MouseEventHandler<HTMLElement>}) =>
  <a className="o-tie" data-node={node} href={href} title={title} onClick={onClick} {...out && {target: '_blank', rel: 'noreferrer'}}><i className="o-ic">{typeof icon === 'string' ? <Glyph name={icon as GlyphName} size={17}/> : icon}</i><span>{children}{note && <small>{note}</small>}</span>{end !== undefined && <small>{end}</small>}</a>;

export function Ties({item}: {item: RecordItem}) {
  const {original, originals, projects} = useProjects(), {pulls, sessions} = results(original ?? item);
  const others = [...new Set(item.related)];
  const linked = projects.filter(p => item.relatedProjects?.includes(p.id));
  const href = contentLink(item.url, item);
  const source = href && !pulls.some(p => p.url === href) && !sessions.includes(href) ? URL.parse(href, location.origin) : null;
  if (!pulls.length && !sessions.length && !others.length && !linked.length && !source) return null;
  return <section><h3>Links</h3><div className="o-box">
    {pulls.map(({url, name}) => <Tie key={url} icon="pull" href={url} out>{name}</Tie>)}
    {sessions.map((url, at) => <Tie key={url} icon="prompt" href={url} out>Agent session{sessions.length > 1 && ' ' + (at + 1)}</Tie>)}
    {others.map(id => {
      const other = relatedItem(originals, id, item);
      if (!other) return <span key={id} className="o-line-fact"><Glyph name="link"/><span>{id}</span></span>;
      const hidden = other.agentActivity && !agents;
      return <Tie key={id} icon={<Art item={other} size={18}/>} href={recordPath(hidden ? {...other, title: ''} : other)}>{hidden ? 'Agent record' : other.title}</Tie>;
    })}
    {linked.map(p => <Tie key={p.id} icon={<Mark id={p.id}/>} href={placePath({project: p.id, tab: 'today'})}>{p.name}</Tie>)}
    {source && <Tie icon="tab" href={source.href} out>{source.hostname === 'linear.app' ? item.id + ' in Linear' : source.hostname}</Tie>}</div></section>;
}

// What came along with an import says something once: the same words arrive as topic, area and label.
export function Imported({item}: {item: RecordItem}) {
  const [open, set] = useState(false);
  const tags = [...new Set([isDocument(item.kind) ? undefined : item.groupTitle, item.area, item.milestone, ...item.labels ?? []].filter((tag): tag is string => !!tag))];
  if (!tags.length && !item.reason) return null;
  return <div className="o-imported"><button type="button" className="o-quiet-fold" aria-expanded={open} onClick={() => set(!open)}>{tags.length ? tags.length + (tags.length === 1 ? ' label' : ' labels') : 'Import note'}<ChevronDown size={13}/></button>
    {open && <><p>{tags.map(tag => <span key={tag}>{tag}</span>)}</p>{item.reason && <small>{item.reason}</small>}</>}</div>;
}

export function Dates({item}: {item: RecordItem}) {
  const added = item.createdAt && age(item.createdAt), updated = item.updatedAt && age(item.updatedAt);
  return <p className="o-dates">{updated && updated !== added && <span title={when(item.updatedAt)}>Updated {updated} ago</span>}
    {(added || item.creator) && <span title={when(item.createdAt)}>Added{added && ' ' + added + ' ago'}{item.creator && ' by ' + item.creator}</span>}
    {/* An agent is named as its work begins, and while it works the top of the sidebar says so. */}
    {item.executor && !item.working && <span>{item.status === 'Done' ? 'Done' : 'Worked on'} by {item.executor}</span>}</p>;
}

/** Said in words, and as a lock alone where a line is short: on a small sign of the type there is no room for one. */
export const Private = ({item, sign}: {item: RecordItem; sign?: boolean}) => item.visibleTo ? sign ?
  <Tip label="Only you see it"><span className="o-private" role="img" aria-label="Only you see it"><Glyph name="lock" size={15}/></span></Tip> : <span className="o-private"><Glyph name="lock" size={14}/>Only you see it</span> : null;
