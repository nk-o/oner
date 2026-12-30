// The project list as the person keeps it: the team's order and groups with their own changes, and what stays out of sight.
import { createContext, useContext, useRef, useState, type DragEvent, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import { ChevronRight, Ellipsis, Lock, Wrench } from 'lucide-react';
import { repositoryName } from '../project-model.mjs';
import type { Guidance } from './about';
import { Pop, Tip } from './controls';
import { day, isLive, offers, open, time, useDesk, waiting, working, type Replay } from './desk';
import { kept, others, place, placePath, useProjects, type Group, type Project, type Rank, type Rule, type Snapshot } from './model';
import { Mark, Portrait } from './rows';
import { useSheetButton } from './sheet';
import { change, navigate, post } from './store';

export type Entry = Project & {asks: number; live: boolean};
/** One place in the list: a project, or a group with the projects in it. */
export type Node = {id: string; scope?: string; name: string; list: Entry[]; group?: Group};
type Where = 'before' | 'after' | 'into';
type Order = Record<string, Rank | null>;
/** Projects change groups in `into`; `make` adds a group and `drop` deletes one, each with its projects staying. `still` places what the
 * person did not move, until the team has a place for it; `team` shows the places everyone gets as a group of the team goes. */
type Move = {order?: Order; still?: Order; team?: Record<string, Rank>; into?: [project: string, group: string | null][]; make?: Group; drop?: string};

// The ranks that put the `loose` ones where they stand in `list`. The others keep theirs, because a rank given to a team's
// project is this person's own from then on; only those that leave no room beside a loose one get new ones too.
function ranked(list: string[], loose: string[], order: Record<string, Rank>, start = 0, step = 1): Order {
  const rank = (id: string) => Number(order[id]), free = new Set(loose), next: Order = {};
  if (list.every((id, i) => rank(id) > (i ? rank(list[i - 1]) : -Infinity))) return next;
  let low = -Infinity, run: string[] = [];
  for (const id of [...list, undefined]) {
    const high = id === undefined ? Infinity : free.has(id) ? NaN : rank(id);
    if (high === low && !run.length) continue;
    if (high > low) {
      // What has no place yet stays behind the rest without one.
      if (high === Infinity) while (run.length && !free.has(run.at(-1)!) && Number.isNaN(rank(run.at(-1)!))) run.pop();
      const gap = high === Infinity || low === -Infinity ? step : (high - low) / (run.length + 1);
      const from = low > -Infinity ? low : high === Infinity ? start : high - (run.length + 1) * step;
      const ranks = run.map((_, i) => from + (i + 1) * gap);
      if (id === undefined || ranks.every((value, i) => value > (ranks[i - 1] ?? low) && value < high)) {
        run.forEach((id, i) => { next[id] = ranks[i]; });
        [low, run] = [high, []];
        continue;
      }
    }
    run.push(id!);
  }
  return next;
}

const scopeOf = (id: string) => /^team:([^:]+):/.exec(id)?.[1];
const inTeam = (scope: string) => (id: string) => scopeOf(id) === scope;
// A new group's id ends in the digits of the operation that makes it, so the page can show it before it is saved.
const operationOf = (group: string) => group.slice(-32).replace(/^(.{8})(.{4})(.{4})(.{4})/, '$1-$2-$3-$4-');
// A project has the team's place only in the team's group: in another one the same rank stands among other projects.
const follows = ({order = {}, teamOrder = {}, projects}: Pick<Snapshot, 'order'|'teamOrder'|'projects'>, id: string) => {
  const p = projects.find(p => p.id === id);
  return order[id] === teamOrder[id] && (p?.group ?? null) === (p?.teamGroup ?? null);
};
// A place given up is the team's again, and so is the group of a project whose own one went.
const moved = (data: Snapshot, {order, still, team, into = [], make, drop}: Move): Snapshot => {
  const groups = new Map(into), teamOrder = {...data.teamOrder, ...team}, follow = Object.keys(team ?? {}).filter(id => follows(data, id)).map(id => [id, null]);
  const places = Object.entries<Rank | null>({...data.order, ...Object.fromEntries(follow), ...still, ...order}).map(([id, place]) => [id, place ?? teamOrder[id]]);
  return {...data, teamOrder, order: Object.fromEntries(places.filter((entry): entry is [string, Rank] => entry[1] !== undefined)),
    groups: [...(data.groups ?? []).filter(g => g.id !== drop && g.id !== make?.id), ...(make ? [make] : [])],
    projects: data.projects.map(p => {
      const teamGroup = drop && p.teamGroup === drop ? null : p.teamGroup;
      return {...p, teamGroup, group: (groups.has(p.id) ? groups.get(p.id) : drop && p.group === drop ? teamGroup : p.group) ?? undefined};
    })};
};

/** What more than half of a group's projects use though it is kept elsewhere, the most used first. Nobody keeps this list. */
export function toolsOf(group: string, projects: Project[]) {
  const inside = projects.filter(p => p.group === group), users = (id: string) => inside.filter(p => p.related?.includes(id)).length;
  return projects.map(project => ({project, users: users(project.id), of: inside.length})).filter(({project, users, of}) => project.group !== group && users > 1 && users > of / 2)
    .sort((a, b) => b.users - a.users || a.project.name.localeCompare(b.project.name));
}

type Said = {name?: string; description?: string; uses?: Record<string, string | null>; rules?: Record<string, Rule | null>; repos?: Record<string, {role?: string; amp?: string} | null>};
const merged = <T,>(old: Record<string, T> | undefined, given: Record<string, T | null> = {}) =>
  Object.fromEntries(Object.entries({...old, ...given}).filter((entry): entry is [string, T] => entry[1] !== null));
const amended = (p: Project, {uses = {}, rules, repos = {}, ...said}: Said): Project => ({...p, ...said, ...(rules && !p.scope && {rules: merged(p.rules, rules)}),
  related: [...(p.related ?? []).filter(id => uses[id] !== null), ...Object.keys(uses).filter(id => uses[id] !== null && !p.related?.includes(id))], usesFor: merged(p.usesFor, uses),
  links: [...(p.links ?? []).filter(link => !Object.hasOwn(repos, link.title)), ...Object.entries(repos).flatMap(([title, repo]) => repo ? [{...p.links?.find(link => link.title === title), title, url: 'https://' + title, ...repo}] : [])]});

const write = ({workspaces}: Snapshot, body: object, id: string) => {
  const scope = scopeOf(id);
  return post('/api/projects', {operation: crypto.randomUUID(), ...body, ...(scope && {team: workspaces[scope].version})});
};
function conflict(): never { throw Object.assign(new Error('The projects changed meanwhile.'), {status: 409}); }
// Compare a rule independently of property order and omitted defaults. Keep its actual roles and conditions for the write.
const valueOf = (value: unknown) => JSON.stringify(value, (_, v) => {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return v;
  if (typeof v.text === 'string') v = {mandatory: false, roles: [], ...v};
  return Object.fromEntries(Object.keys(v).sort().map(k => [k, v[k]]));
});
type Details = {before?: {name: string; description: string}; raw?: string; guidance?: Guidance | null; load?: (changed?: boolean) => Promise<Guidance | null>};

// The server normalizes an address on addition or edit, but takes the stored name on removal.
function transport(patch: Said, raw?: string): Said {
  if (!patch.repos) return patch;
  const [[key, value]] = Object.entries(patch.repos);
  if (!value || !raw && repositoryName(key) === key) return patch;
  const address = raw ?? (repositoryName(key + '.git') === key ? key + '.git' : 'git@' + key.replace('/', ':') + '.git');
  return {repos: {[address]: value}};
}

// Each part says what changed if the next one is refused. A retry can then resume at the first unsaved part.
function parts(data: Snapshot, {make, drop, into = [], order = {}, still = {}}: Move, replay = false) {
  const homes = new Map(into), bodies: [object, string, Move][] = [];
  if (make) {
    const {id, name, description, rules} = make;
    bodies.push([{action: 'group', operation: operationOf(id), name, description, projects: into.map(([id]) => id)}, id, {make: {...make, rules: {}}, into}]);
    // Local creation starts with no rules, even when bringing a group back.
    if (Object.keys(rules).length) bodies.push([{action: 'group', id, rules}, id, {make}]);
  }
  if (drop) {
    const group = replay && data.groups?.find(g => g.id === drop);
    const before = group && !group.scope ? {name: group.name, description: group.description, rules: group.rules,
      projects: data.projects.filter(p => p.group === drop).map(p => p.id).sort()} : undefined;
    bodies.push([{action: 'group', id: drop, remove: true, before}, drop, {drop}]);
  }
  if (!make) for (const [project, group] of into) bodies.push([{action: 'regroup', project, group}, project, {into: [[project, group]]}]);
  // Each place is kept where its project is. They go last: when the rest is refused, the list stays as it was.
  for (const [scope, ids] of Map.groupBy(Object.keys({...order, ...still}), scopeOf)) {
    if (scope && (!data.workspaces[scope]?.version || data.workspaces[scope].readOnly)) continue;
    const here = (places: Order) => Object.fromEntries(ids.filter(id => id in places).map(id => [id, places[id]]));
    // The group each rank is given in: when its owner has moved the project since, the rank says nothing there.
    const within = Object.fromEntries(data.projects.filter(p => ids.includes(p.id)).map(p => {
      const group = homes.has(p.id) ? homes.get(p.id) : p.group;
      return [p.id, group && group !== drop ? group : null];
    }));
    const places = here({...still, ...order});
    bodies.push([{action: 'order', ...(scope ? {order: here(order), standing: here(still), within} : {order: places})}, ids[0], {order: places}]);
  }
  return bodies;
}

async function sendParts(data: Snapshot, bodies: ReturnType<typeof parts>, progress?: (result: Move) => void) {
  for (const [index, [body, id, result]] of bodies.entries()) try {
    await write(data, body, id);
    progress?.(result);
  } catch (error) {
    if (!index) throw error;
    const unsaved = bodies.slice(index).flatMap(([, , part]) => Object.keys(part.order ?? {}));
    throw Object.assign(new Error('Only a part of this was saved. ' + (error as Error).message), {partly: true, unsaved});
  }
}

// A move only owns the ranks and memberships it changed. Before dropping a group also check everything deletion would take along.
function moveReplay(start: Snapshot, next: Move, reverse: Move): Replay {
  const group = next.make?.id ?? next.drop;
  const ids = [...new Set([...Object.keys({...next.order, ...next.still, ...reverse.order, ...reverse.still}),
    ...(next.into ?? []).map(([id]) => id), ...(reverse.into ?? []).map(([id]) => id), ...(group ? [group] : [])])];
  const positions = (data: Snapshot) => JSON.stringify(ids.map(id => {
    const p = data.projects.find(p => p.id === id);
    return p || data.groups?.some(g => g.id === id) ? [p?.group, follows(data, id) ? null : data.order?.[id]] : null;
  }));
  const details = (g: Group) => valueOf([g.name, g.description, g.rules, g.scope && g.logo?.src, !!g.personal]);
  const initial = positions(start);
  let done = 0, expected = initial, made: Group | undefined, creating: string | undefined;
  return {settings: next.drop, apply: data => moved(data, next), send: async data => {
    // The creation may have committed before its answer was lost. Resume only from precisely that intermediate state.
    if (!done && next.make && creating === positions(data)) {
      made = {...next.make, rules: {}};
      expected = creating;
      done = 1;
    }
    if (positions(data) !== expected || next.into?.some(([, id]) => id && id !== group && !data.groups?.some(g => g.id === id))) conflict();
    const current = group && data.groups?.find(g => g.id === group), wanted = done ? made : reverse.make;
    if (current && (!wanted || details(current) !== details(wanted) || data.projects.filter(p => p.group === group).length !== (next.make ? next : reverse).into?.length)) conflict();
    const bodies = parts(data, next, true);
    if (!done && next.make) creating = positions(moved(data, bodies[0][2]));
    await sendParts(data, bodies.slice(done), part => {
      done++;
      made = part.make ?? made;
      data = moved(data, part);
      expected = positions(data);
    });
    if (next.drop && place.group === next.drop) navigate('/');
    done = 0;
    made = undefined;
    creating = undefined;
    expected = initial;
  }};
}

// Only the changed fields, or one entry by its key. An empty note is a link; null means no link. Of a repository only the lines the patch gives, or all of them when it goes.
function fields(p: Project, patch: Said, guidance?: Guidance | null, fresh = false): Said {
  if (patch.uses) {
    const [id] = Object.keys(patch.uses);
    return {uses: {[id]: p.related?.includes(id) ? p.usesFor?.[id] ?? '' : null}};
  }
  if (patch.repos) {
    const [[key, said]] = Object.entries(patch.repos), entry = guidance?.repos.find(r => r.repo === key);
    const repo = fresh && guidance ? entry : p.links?.find(link => link.title === key) ?? entry;
    if (!repo) return {repos: {[key]: null}};
    return {repos: {[key]: said ? Object.fromEntries(Object.keys(said).map(line => [line, repo[line as keyof typeof said] ?? ''])) : {role: repo.role ?? '', ...(repo.amp && {amp: repo.amp})}}};
  }
  if (patch.rules) {
    const [key] = Object.keys(patch.rules), rule = guidance?.rules.find(r => r.key === key);
    if (!rule) return {rules: {[key]: p.rules?.[key] ?? null}};
    const {key: _, ...details} = rule;
    return {rules: {[key]: details}};
  }
  return {...('name' in patch && {name: p.name}), ...('description' in patch && {description: p.description ?? ''})};
}

function fieldReplay(action: 'project' | 'group', id: string, expected: Said, next: Said, load?: Details['load']): Replay {
  return {settings: id, send: async data => {
    const current = (action === 'project' ? data.projects : data.groups)?.find(p => p.id === id);
    if (!current || current.readOnly || Object.keys(next.uses ?? {}).some(to => !data.projects.some(p => p.id === to))) conflict();
    // The snapshot omits team rules and can omit a repository that is not a web link. Never fall back to the sidebar cache here.
    const guidance = await load?.();
    if (guidance === null) throw new Error('Could not check the latest changes. Try again.');
    // What is about to be written says what to compare: a repository that goes takes every line along.
    if (valueOf(fields(current, next, guidance, true)) !== valueOf(expected)) conflict();
    const before = !current.scope && action === 'project' && ('name' in next || 'description' in next) ? {name: current.name, description: current.description} : undefined;
    await write(data, {action, id, ...transport(next), before}, id);
    await load?.(true);
  }};
}

/** The form with words that are not saved: of a new project, of the open settings of a group, or in a project's details. `but` is the one that asks. */
const unsaved = (but?: Element) => [...document.querySelectorAll(':is(.o-setup,.o-beside,.o-flyout) [data-dirty]')].find(form => form !== but);

function useShelfState() {
  const data = useProjects(), {items, projects, project, group: page, projectFor, workspace, workspaces, next = [], groups = [], order = {}, teamOrder = {}, pending} = data;
  const {show, toast, track, decides} = useDesk();
  // `leaving` holds the groups whose deletion is on its way.
  const held = useRef<string[]>([]), leaving = useRef(new Set<string>());
  const naming = useRef<Move>(undefined), moving = useRef<ReturnType<typeof track>>(undefined);
  const [settings, set] = useState<string>();
  const queued = new Set(next.map(n => (n.scope ?? '') + n.uuid));
  const byProject = Map.groupBy(items, i => i.project);
  const entries = projects.map(p => {
    const list = byProject.get(p.id) ?? [], current = list.filter(open);
    const asks = current.filter(waiting).length + Number(pending.some(change => change.project === p.id && decides(change)));
    const weight = (asks ? 4 : 0) + (current.some(working) ? 2 : 0) + (current.some(i => queued.has((i.scope ?? '') + i.uuid)) ? 1 : 0);
    return {...p, group: groups.find(g => g.id === p.group)?.id, asks, live: current.some(isLive), weight, at: Math.max(0, ...list.map(i => time(i.updatedAt)))};
  });
  const rank = (id: string) => typeof order[id] === 'number' ? order[id] : Infinity;
  // At one rank a group of the team stands first, because its projects land right before that rank once it goes. What the person placed
  // stands last: a move between two at one rank gives the later one a new place, and that should be theirs already.
  const tied = (n: {id: string; group?: unknown}) => rank(n.id) < Infinity && follows(data, n.id) ? n.group ? 0 : 1 : 2;
  const byPlace = (a: {id: string; name: string; group?: unknown}, b: typeof a) => rank(a.id) - rank(b.id) || tied(a) - tied(b) || a.name.localeCompare(b.name);
  const alone = entries.filter(p => !p.group);
  const nodes: Node[] = [...alone.map(p => ({id: p.id, scope: p.scope, name: p.name, list: [p]})),
    ...groups.map(group => ({id: group.id, scope: group.scope, name: group.name, group, list: entries.filter(p => p.group === group.id).sort(byPlace)}))];
  const nodeOf = (id?: string) => nodes.find(n => n.id === id || n.list.some(p => p.id === id));
  const placed = nodes.filter(n => rank(n.id) < Infinity).sort(byPlace);
  // What the person has not placed follows: projects that wait, run or are next, then the ones touched lately, then groups.
  // It keeps its order while the person works, and an opened quiet project joins its end.
  const active = alone.filter(p => order[p.id] === undefined && (p.weight || Date.now() - p.at < 14 * day))
    .sort((a, b) => b.weight - a.weight || b.at - a.at).slice(0, Math.max(0, 12 - placed.length));
  const here = nodeOf(project?.id ?? page?.id);
  for (const id of [...active.map(p => p.id), ...groups.map(g => g.id), ...(here ? [here.id] : [])]) if (!held.current.includes(id)) held.current.push(id);
  const main = [...placed, ...held.current.flatMap(id => nodes.find(n => n.id === id && order[id] === undefined) ?? [])];
  // One kept under More shows at the end only while it is open.
  const shown = here && !main.includes(here) ? [...main, here] : main;
  const rest = nodes.filter(n => !shown.includes(n)).sort((a, b) => a.name.localeCompare(b.name));
  const ids = main.map(n => n.id);

  function setSettings(id?: string) {
    const form = id === settings ? undefined : unsaved();
    if (!form) { if (id !== settings) naming.current = undefined; set(id); }
    else if (id || !offers(toast)) warn(form);
  }
  const warn = (form: Element) => show({unsaved: form, text: 'Unsaved changes in ' + (form.closest('.o-setup:not(.o-slip)') ? 'the new project' : (nodeOf(settings) ?? project ?? page)?.name)});
  /** Whether what is open stays open for the words in it that are not saved. It says so, unless that would take an Undo or a Redo away. */
  function stays(but?: Element) {
    const form = unsaved(but);
    if (!form) return false;
    if (!offers(toast)) warn(form);
    return true;
  }
  const canMove = (scope?: string) => !scope || !!workspace(scope)?.version && !workspace(scope)!.readOnly;
  const send = (next: Move, run: typeof change = change) => {
    let start: Snapshot = data;
    const saving = run(data => moved(data, next), before => {
      start = before;
      return sendParts(before, parts(before, next));
    }, parts(data, next).length > 1);
    return {saving, get start() { return start; }};
  };
  function trackMove(text: string, request: ReturnType<typeof send>, next: Move, reverse: (before: Snapshot) => Move, about: (string | null | undefined)[], silent = false) {
    const preview = reverse(data), undo = moveReplay(moved(data, next), preview, next), redo = moveReplay(data, next, preview);
    // Earlier moves may have been refused. The screen is only a preview; go back to the positions actually saved.
    // In the initial move, membership goes first, then ranks by workspace. A refused rank is not part of the step.
    const saved = request.saving.then(() => [], error => error.partly ? error.unsaved : undefined).then(unsaved => {
      if (!unsaved) return false;
      const before = request.start, back = reverse(before);
      for (const id of unsaved) {
        delete next.order?.[id];
        delete next.still?.[id];
        if (!scopeOf(id) || !next.into?.some(([project]) => project === id) && !back.into?.some(([project]) => project === id)) {
          delete back.order?.[id];
          delete back.still?.[id];
        }
      }
      Object.assign(undo, moveReplay(moved(before, next), back, next));
      Object.assign(redo, moveReplay(before, next, back));
    });
    return track(text, saved, undo, redo, {wait: true, silent, about});
  }
  // The first move keeps the list as it stands: from then on nothing comes or goes in it by itself.
  const standing: Order = placed.length ? {} : Object.fromEntries([...rest.map(n => [n.id, 'more']), ...ids.map((id, i) => [id, i + 1])]);
  const ranks = {...order, ...standing} as Record<string, Rank>;
  const failed = (error: unknown) => show({text: (error as Error).message, alert: true});
  // What the person did not move is no choice of theirs, unless it makes room at another place than the team's.
  const placing = (places: Order, chosen: string[]) => {
    const [still, order] = [true, false].map(side => Object.fromEntries(Object.entries(places).filter(([id]) => (!chosen.includes(id) && teamOrder[id] === undefined) === side)));
    return {still, order};
  };
  /** Shows a move of the `chosen` ones at once, and offers Undo once all parts have been saved. */
  function move(chosen: string[], {order: places, ...rest}: Move, text?: string) {
    // Among other projects a place that fits as it is must be saved too, or it would go on following the team's.
    const fitting = Object.fromEntries((rest.into ?? []).filter(([id]) => ranks[id] !== undefined).map(([id]) => [id, ranks[id]]));
    const next = {...rest, ...placing({...standing, ...fitting, ...places}, chosen)};
    // What followed the team's order goes back to following it, wherever its owner has put it meanwhile.
    const affected = Object.keys({...next.still, ...next.order}).filter(id => id !== next.make?.id);
    const back = (before: Snapshot): Move => {
      const was = Object.fromEntries(affected.map(id => [id, follows(before, id) ? null : before.order?.[id] ?? null]));
      const prior = (id: string) => before.projects.find(p => p.id === id);
      return {...placing(was, [...chosen, ...affected.filter(id => was[id] === null)]), drop: next.make?.id,
        into: (next.into ?? []).filter(([id]) => !next.make || prior(id)?.group || prior(id)?.teamGroup).map(([id]) => [id, prior(id)?.group ?? null])};
    };
    const about = [...chosen, ...(next.into ?? []).flatMap(([id, group]) => [group, projectFor(id)?.group])];
    if (!next.make && !next.into?.length && !affected.length) return;
    const request = send(next);
    const notice = trackMove(text ?? (projectFor(chosen[0]) ? 'Project moved' : 'Group moved'), request, next, back, about);
    naming.current = next.make ? next : undefined;
    moving.current = notice;
    request.saving.catch(error => {
      if (moving.current === notice) error.partly ? show({...notice, text: error.message, alert: true}) : failed(error);
    })
      .finally(() => { if (moving.current === notice) moving.current = undefined; });
  }
  // The ranks in a group start from its own, so projects that leave it when its owner deletes it stay near its place.
  const inGroup = (group: Node, list: string[], loose: string[]) => ranked(list, loose, ranks, typeof ranks[group.id] === 'number' ? Number(ranks[group.id]) : 1e6, 1 / (list.length + 1));
  const siblings = (id: string) => { const node = nodeOf(id); return node && node.id !== id ? node.list.map(p => p.id) : main.filter(n => !n.group === !node?.group).map(n => n.id); };
  const beside = (list: string[], id: string, target: string, where: Where) => {
    const others = list.filter(other => other !== id), at = others.indexOf(target);
    return others.toSpliced(at < 0 ? others.length : where === 'before' ? at : at + 1, 0, id);
  };

  /** Whether a dragged project or group can land there; `more` is the end of the list, which keeps it out of sight. */
  function fits(id: string, target: string, where: Where) {
    const from = nodeOf(id), to = nodeOf(target), whole = from?.id === id;
    if (!from || id === target) return false;
    if (target === 'more') return whole;
    if (!to || where === 'into' && (target !== to.id || to === from)) return false;
    const enters = where === 'into' || to.id !== target;
    // Projects outside groups stand above them, so the two are never beside each other.
    if (!enters && !to.group === !!(whole && from.group)) return false;
    return !enters || !(whole && from.group) && scopeOf(id) === to.scope;
  }
  function put(id: string, target: string, where: Where) {
    if (!fits(id, target, where)) return;
    if (target === 'more') return hide(id);
    const from = nodeOf(id)!, to = nodeOf(target)!, left = from.id !== id && from;
    if (where === 'into') return to.group ? enter(id, to.id) : group([target, id]);
    if (to.id !== target) return move([id], {order: inGroup(to, beside(to.list.map(p => p.id), id, target, where), [id]), into: to === left ? [] : [[id, to.id]]}, to === left ? undefined : 'Moved to ' + to.name);
    move([id], {order: ranked(beside(ids, id, target, where), [id], ranks), into: left ? [[id, null]] : []}, left ? 'Taken out of ' + left.name : undefined);
  }
  function enter(id: string, target: string) {
    const to = nodeOf(target)!;
    move([id], {order: inGroup(to, [...to.list.map(p => p.id), id], [id]), into: [[id, target]]}, 'Moved to ' + to.name);
  }
  /** A new group of these projects in the place of the first, in this person's own list; its settings open to name it. With none
   * it stands last in the workspace picked in the new project form. */
  function group(list: string[], scope = list.length ? scopeOf(list[0]) : undefined) {
    const [first] = list, from = first ? nodeOf(first) : undefined;
    const id = (scope ? 'team:' + scope + ':' : '') + 'g-' + crypto.randomUUID().replaceAll('-', '');
    const left = ids.filter(other => !list.includes(other)), at = ids.filter(other => other === from?.id || !list.includes(other)).indexOf(from?.id ?? '');
    kept('group:' + id, 'open');
    move([id, ...list], {make: {id, name: 'New group', scope, shared: !!scope, description: '', rules: {}, mine: true, personal: !!scope}, into: list.map(project => [project, id]),
      order: {...ranked(left.toSpliced(at < 0 ? left.length : from?.id === first ? at : at + 1, 0, id), [id], ranks), ...Object.fromEntries(list.map((project, i) => [project, 1e6 + i]))}}, 'Group made');
    if (!unsaved()) set(id);
  }
  /** Takes a project out of its group, to the place after it. */
  function leave(id: string) {
    const from = nodeOf(id)!;
    move([id], {order: ranked(beside(ids, id, from.id, 'after'), [id], ranks), into: [[id, null]]}, 'Taken out of ' + from.name);
  }
  const keep = (id: string) => move([id], {order: ranked([...ids, id], [id], ranks)}, 'Kept in the main list');
  function hide(id: string) { move([id], {order: {[id]: 'more'}}, 'Kept under More'); }
  function step(id: string, by: -1 | 1) {
    const list = siblings(id), target = list[list.indexOf(id) + by];
    if (list.includes(id) && target) put(id, target, by < 0 ? 'before' : 'after');
  }
  // Where Oner Cloud puts the team's projects of a group that goes, for everyone. A move made before it answers counts from here,
  // so the numbers are those of `groups.remove` there. Those without a rank share one, where the list goes by name as the group did.
  function heirs(id: string): Record<string, Rank> {
    const place = teamOrder[id], at = (id: string) => typeof teamOrder[id] === 'number' ? teamOrder[id] : Infinity;
    const inside = projects.filter(p => p.teamGroup === id).map(p => p.id), steps = [...new Set(inside.map(at))].sort((a, b) => a - b);
    if (typeof place !== 'number') return place ? Object.fromEntries(inside.map(project => [project, place])) : {};
    const before = [...Object.entries(teamOrder), ...Object.entries(order)].filter(([one, rank]) => scopeOf(one) === scopeOf(id) && !inside.includes(one) && Number(rank) < place).map(([, rank]) => Number(rank));
    const step = Math.min(2 ** -20, (place - Math.max(...before)) / (inside.length + 1));
    return Object.fromEntries(inside.map(project => [project, place - (inside.length - steps.indexOf(at(project))) * step]));
  }
  /** Deletes a group; its projects go back to the group the team keeps them in, or take its place in the list. The `form` that asked
   * for it goes with the group, so the message says when it was refused. On its own page both stay until it is deleted, and the message is for a form out of sight. */
  function remove(id: string, form: RefObject<HTMLElement | null>) {
    const {list} = nodeOf(id)!, at = ids.indexOf(id), [home, out] = [true, false].map(back => list.filter(p => (!!p.teamGroup && p.teamGroup !== id) === back).map(p => p.id));
    const all = (inside: string[], place: Rank | null) => Object.fromEntries(inside.map(project => [project, place])), back = all(home, null);
    // Each gets its place anew, also one whose rank from inside the group would do: that goes with the group.
    const places: Order = at < 0 ? all(out, 'more') : placed.length ? {...Object.fromEntries(out.map(project => [project, ranks[project]])), ...ranked(ids.toSpliced(at, 1, ...out), out, ranks)} : all(out, null);
    // The owner follows the places everyone gets, unless they kept something here another way.
    const {still, order: own} = placing(places, out), team = heirs(id), same = out.every(one => one in team) && [id, ...out].every(one => follows(data, one));
    // Oner Cloud does not know what stands here from elsewhere, so whatever is closer before the group than its projects land makes room.
    const first = Math.min(...out.map(one => Number(team[one]))), close = same && at > 0 ? ids.slice(0, at).filter(one => scopeOf(one) !== scopeOf(id) && Number(ranks[one]) >= first) : [];
    const room = placing(close.length ? ranked(ids.toSpliced(at, 1, ...out), close, {...ranks, ...team}) : {}, close);
    const pending = moving.current?.about?.includes(id) ? moving.current : undefined;
    const previous = toast?.about?.includes(id) && toast.undo ? toast : pending;
    if (previous) show(null);
    leaving.current.add(id);
    const onPage = page?.id === id, answered = new AbortController();
    // Refused, it comes back with its settings, but not over what the person went on to meanwhile.
    if (!onPage) addEventListener('focusin', ({target}) => { if (!(target as Element).closest('.o-setup')) set(undefined); }, {signal: answered.signal});
    const next = {drop: id, team, still: {...still, ...room.still}, order: {...own, ...back, ...(same && all(out, null)), ...room.order}};
    const request = send(next, onPage ? settled : change), group = nodeOf(id)!.group!;
    let notice: ReturnType<typeof track> | undefined;
    // Reusing the operation recovers the id, and on this computer the logo stored under it. Cloud can only create a personal group without a logo.
    if (/(?:^|:)g-[a-f0-9]{32}$/.test(id) && (!group.scope || group.personal && !group.logo?.src && list.length <= 500)) {
      const restore = (before: Snapshot): Move => ({make: before.groups?.find(g => g.id === id), into: before.projects.filter(p => p.group === id).map(p => [p.id, id]),
        order: Object.fromEntries([id, ...Object.keys({...next.still, ...next.order})].map(one => [one, follows(before, one) ? null : before.order?.[one] ?? null]))});
      notice = trackMove('Group deleted', request, next, restore, [id], !!pending);
    }
    return request.saving.catch(error => {
      // Refused, the group stays, so a move of it, into it or out of it can be undone after all.
      const move = error.partly ? notice : previous;
      if (move || error.partly || !form.current?.closest('[data-open]')) show({...move, text: !error.partly && move ? error.message.replace(/\.?$/, '. ') + (move.action ?? move.text) : error.message, alert: true});
      throw error;
    }).finally(() => { answered.abort(); leaving.current.delete(id); });
  }
  /** Shows a change once it is saved. The form of a rule or a repository moves in the page with what it adds, so shown at once it would lose its words to a refusal. */
  function settled<T>(apply: (data: Snapshot) => Snapshot, send: (before: Snapshot) => Promise<T>, asks?: boolean) {
    let done = false;
    return change(data => done ? apply(data) : data, async before => { const result = await send(before); done = true; return result; }, asks);
  }

  function remember(action: 'project' | 'group', p: Project, said: Said, was: Said, saving: Promise<unknown>, load?: Details['load']) {
    const {id} = p, [key] = Object.keys(said.uses ?? said.repos ?? said.rules ?? {});
    const after = said.repos?.[key] && !was.repos![key] ? {repos: {[key]: {role: '', ...said.repos[key]}}} :
      action === 'project' && p.scope && said.description !== undefined && !said.description.trim() ? {...said, description: ''} : said;
    if (valueOf(was) === valueOf(after)) return;
    const note = !!said.uses && said.uses[key] !== null && was.uses![key] !== null;
    const text = said.uses ? (note ? 'Link updated' : (said.uses[key] === null ? 'No longer linked to ' : 'Linked to ') + projectFor(key)!.name) :
      said.rules ? 'Rule ' + (!said.rules[key] ? 'removed' : was.rules![key] ? 'updated' : 'added') :
      said.repos ? 'Repository ' + (!said.repos[key] ? 'removed' : was.repos![key] ? 'updated' : 'added') :
      (action === 'group' ? 'Group ' : 'Project ') + Object.keys(said).join(' and ') + ' changed';
    const about = key ? [id, id + ' ' + key] : [id];
    // A link's first explanation supersedes the corresponding Undo, without another message.
    const silent = note && !was.uses![key];
    if (silent) show(null);
    track(text, saving, fieldReplay(action, id, after, was, load), fieldReplay(action, id, was, after, load), {wait: true, silent, about});
  }

  function edit(id: string, patch: Pick<Said, 'rules' | 'name' | 'description'>, rail?: boolean) {
    const {rules, ...said} = patch, group = data.groupFor(id)!, was = fields(group, patch);
    const saving = (rules ? settled : change)(data => ({...data, groups: data.groups?.map(g => g.id !== id ? g : {...g, ...said, rules: merged(g.rules, rules)})}),
      before => {
        Object.assign(was, fields(before.groups?.find(g => g.id === id) ?? group, patch));
        return write(before, {action: 'group', id, ...patch}, id);
      });
    // Naming the new group in the form that opened with it is part of making it. Redo brings it back by that name.
    const creating = naming.current;
    naming.current = undefined;
    if (rail && said.name && creating?.make?.id === id) return saving.then(() => { creating.make = {...creating.make!, ...said}; });
    remember('group', group, patch, was, saving);
    return saving;
  }

  function amend(p: Project, said: Said, details: Details = {}) {
    const was = fields(p, said, details.guidance);
    const saving = (said.rules || said.repos ? settled : change)(data => ({...data, projects: data.projects.map(one => one.id === p.id ? amended(one, said) : one)}),
      before => {
        Object.assign(was, fields(before.projects.find(one => one.id === p.id) ?? p, said, details.guidance));
        return write(before, {action: 'project', id: p.id, ...transport(said, details.raw), before: details.before}, p.id);
      });
    remember('project', p, said, was, saving, details.load);
    return saving.then(() => details.load?.(true));
  }

  /** The teams whose order this person's list differs from. The owner sets it for everyone, and whoever there is one for can go back to it. */
  const own = Object.keys(workspaces).filter(scope => canMove(scope) && workspace(scope)!.owner && (groups.some(g => g.scope === scope && g.personal) ||
    projects.some(p => p.scope === scope && (p.group ?? null) !== (p.teamGroup ?? null)) || Object.keys(order).filter(inTeam(scope)).some(id => order[id] !== teamOrder[id])))
    .map(scope => ({scope, leads: workspace(scope)!.owner === workspace(scope)!.memberId, back: Object.keys(teamOrder).some(inTeam(scope)) || projects.some(p => p.scope === scope && p.teamGroup)}));
  /** Makes the list as it stands here the one everyone starts from. */
  function share(scope: string) {
    const bare = (list: string[]) => list.filter((id, i) => Number.isNaN(Number(ranks[id])) || i && ranks[id] === ranks[list[i - 1]]), team = nodes.filter(n => n.scope === scope);
    // A project in a group gets a place too, or whoever moves one there would have to place the others for themselves.
    const places = {...ranks, ...ranked(ids, bare(ids), ranks), ...Object.assign({}, ...team.filter(n => n.group).map(n => { const inside = n.list.map(p => p.id); return inGroup(n, inside, bare(inside)); }))};
    const next = Object.fromEntries(team.flatMap(n => [[n.id, ids.includes(n.id) ? places[n.id] : 'more'], ...(n.group ? n.list.map(p => [p.id, places[p.id]]) : [])])) as Record<string, Rank>;
    const homes = Object.fromEntries(entries.filter(p => p.scope === scope).map(p => [p.id, p.group ?? null]));
    return change(data => ({...data, order: {...data.order, ...next}, teamOrder: {...data.teamOrder, ...next}, groups: data.groups?.map(g => g.scope === scope ? {...g, personal: undefined} : g),
      projects: data.projects.map(p => p.id in homes ? {...p, teamGroup: homes[p.id]} : p)}), () => write(data, {action: 'order', share: true, order: next, groups: homes}, team[0].id));
  }
  /** Forgets what this person changed in a team's list, their own groups with it. */
  const reset = (scope: string) => change(data => ({...data, order: {...Object.fromEntries(Object.entries(data.order ?? {}).filter(([id]) => scopeOf(id) !== scope)),
      ...Object.fromEntries(Object.entries(data.teamOrder ?? {}).filter(([id]) => scopeOf(id) === scope))}, groups: data.groups?.filter(g => g.scope !== scope || !g.personal),
    projects: data.projects.map(p => p.scope === scope ? {...p, group: p.teamGroup ?? undefined} : p)}), () => write(data, {action: 'order', reset: true}, 'team:' + scope + ':'));
  // A project outside any group would read as part of the group above it, so those stand first.
  const lines = [...shown.filter(n => !n.group), ...shown.filter(n => n.group)];
  return {main: lines, rest, all: entries as Entry[], own, share, reset, nodeOf, siblings, isPlaced: (id: string) => ids.includes(id), canMove, fits, put, enter, group, leave, keep, hide, step, edit, amend, remove, isLeaving: (id: string) => leaving.current.has(id), creating: naming.current?.make?.id, settings, setSettings, stays};
}

const ShelfContext = createContext<ReturnType<typeof useShelfState>>(null!);
export const useShelf = () => useContext(ShelfContext);
export const ShelfProvider = ({children}: {children: ReactNode}) => <ShelfContext.Provider value={useShelfState()}>{children}</ShelfContext.Provider>;

/** What the mark on a project or a group says about the projects behind it. */
export function told(list: Entry[]) {
  const asks = list.reduce((sum, p) => sum + p.asks, 0);
  return asks ? asks + ' waiting on you' : list.some(p => p.live) ? 'Agent working' : '';
}
/** Where a project or a group is in the page, the first of these ids that is there, else More: for the focus and for what opens beside it. */
export const seat = (...ids: (string | undefined)[]) => {
  const row = [...ids.map(id => document.querySelector<HTMLElement>(`.o-left :is([data-project="${id}"],[data-group="${id}"])`)), document.querySelector<HTMLElement>('.o-left .o-rest')].find(row => row) ?? null;
  // On a phone the list is out of sight while its drawer is closed, and the page's own name stands for it.
  return row?.checkVisibility({visibilityProperty: true}) === false ? document.querySelector<HTMLElement>('.o-bar :is(.o-pill,.o-burger):last-of-type') ?? row : row;
};
export const Sign = ({list}: {list: Entry[]}) => told(list) ? <em className="o-sign" data-live={!list.some(p => p.asks) || undefined} role="img" aria-label={told(list)}/> : null;

/** A group's own logo, or its letter. */
export const Cover = ({node: {group}}: {node: Node}) => <Portrait name={group!.name} logo src={group!.logo?.src}/>;

const type = 'text/oner-project';
let dragged = '';
// How long the pointer has rested on the middle of a project: two projects become a group only on purpose.
let resting = {id: '', since: 0};
/** Drags a row and takes others: its edges put them beside it, its middle inside. */
export function useDrag(id: string, unfolded = false) {
  const {fits, put, nodeOf, canMove, step} = useShelf();
  const group = !!nodeOf(id)?.group && nodeOf(id)!.id === id;
  function where(event: DragEvent): Where | undefined {
    const {top, height} = event.currentTarget.getBoundingClientRect(), at = (event.clientY - top) / height;
    // Under the name of an unfolded group lie its projects, so its lower part means inside.
    const middle = at > .28 && (at < .72 || unfolded);
    if (!middle || resting.id !== id) resting = {id: middle ? id : '', since: Date.now()};
    if (middle && fits(dragged, id, 'into') && (group || Date.now() - resting.since > 350)) return 'into';
    const beside = at < .5 ? 'before' : 'after';
    return fits(dragged, id, beside) ? beside : group && fits(dragged, id, 'into') ? 'into' : undefined;
  }
  const target = landing(where, to => put(dragged, id, to));
  if (!canMove(scopeOf(id))) return {...target, draggable: false};
  return {...target, draggable: true, 'aria-keyshortcuts': 'Alt+ArrowUp Alt+ArrowDown',
    onKeyDown: (event: KeyboardEvent) => {
      const by = ({ArrowUp: -1, ArrowDown: 1} as const)[event.key];
      if (!by || !event.altKey) return;
      event.preventDefault();
      const row = event.currentTarget as HTMLElement;
      step(id, by);
      // A row that changed its place in the page has lost the focus.
      requestAnimationFrame(() => { if (document.activeElement === document.body) row.focus(); });
    },
    onDragStart: (event: DragEvent) => { dragged = id; event.dataTransfer.setData(type, id); event.dataTransfer.effectAllowed = 'move'; },
  };
}
/** The row shows where the dragged one would land, and that is where it lands. */
export function landing(where: (event: DragEvent) => Where | undefined, land: (where: Where) => void) {
  return {
    onDragOver: (event: DragEvent<HTMLElement>) => {
      const to = event.dataTransfer.types.includes(type) ? where(event) : undefined;
      if (!to) { delete event.currentTarget.dataset.over; return; }
      event.preventDefault();
      event.currentTarget.dataset.over = to;
    },
    onDragLeave: (event: DragEvent<HTMLElement>) => { delete event.currentTarget.dataset.over; },
    onDrop: (event: DragEvent<HTMLElement>) => {
      const to = event.currentTarget.dataset.over as Where | undefined;
      delete event.currentTarget.dataset.over;
      if (to && dragged) { event.preventDefault(); land(to); }
      dragged = '';
    }};
}
export const useOutDrop = () => { const {nodeOf, leave} = useShelf(); return landing(() => (nodeOf(dragged)?.id ?? dragged) !== dragged ? 'into' : undefined, () => leave(dragged)); };
export const useMoreDrop = () => { const {fits, hide} = useShelf(); return landing(() => fits(dragged, 'more', 'into') ? 'into' : undefined, () => hide(dragged)); };

// Opens a row's menu where names show: a right click has no touch and no keyboard on every system.
const Dots = ({name}: {name: string}) => <button type="button" className="o-act" aria-label={'More for ' + name} aria-haspopup="menu" {...useSheetButton()} onClick={event => {
  const {right: clientX, bottom: clientY} = event.currentTarget.getBoundingClientRect();
  event.currentTarget.parentElement!.querySelector('.o-proj')!.dispatchEvent(new MouseEvent('contextmenu', {bubbles: true, cancelable: true, clientX, clientY}));
}}><Ellipsis size={18}/></button>;

export function ProjectLine({project: p, rail}: {project: Entry; rail?: boolean}) {
  const {project, workspace} = useProjects(), drag = useDrag(p.id), mine = others(p, workspace(p.scope))?.length === 0 ? 'Only you can see it' : undefined;
  return <div className="o-item"><Tip disabled={!rail && !told([p]) && !mine} side="right" label={[rail && p.name, told([p]), mine].filter(Boolean).join(' · ')}>
    <a className="o-proj" data-project={p.id} href={placePath({project: p.id, tab: 'today'})} aria-label={p.name} aria-description={mine} aria-current={p.id === project?.id ? 'page' : undefined} {...drag}>
      <Mark id={p.id}/><span>{p.name}</span>{mine && !rail && <Lock className="o-lock" size={13}/>}<Sign list={[p]}/></a></Tip>{!rail && <Dots name={p.name}/>}</div>;
}

function Inside({node}: {node: Node}) {
  const {fits, put} = useShelf();
  return node.list.length ? <>{node.list.map(p => <ProjectLine key={p.id} project={p}/>)}</> :
    <p className="o-bare" {...landing(() => fits(dragged, node.id, 'into') ? 'into' : undefined, () => put(dragged, node.id, 'into'))}>Drag a project here, or move one from its menu</p>;
}
const count = (node: Node) => node.list.length + (node.list.length === 1 ? ' project' : ' projects');

/** What the projects of a group share, one step away and without a second place in the list. */
function Tools({node, rail}: {node: Node; rail?: boolean}) {
  const {projects} = useProjects(), {all} = useShelf(), tools = toolsOf(node.id, projects).flatMap(t => all.find(p => p.id === t.project.id) ?? []);
  return tools.length ? <Pop side="right" align="start" className="o-fly" label={'Shared tools of ' + node.name} tip={rail ? 'Shared tools' : undefined} trigger={<button type="button" className="o-proj o-tools" aria-label="Shared tools"><i className="o-all"><Wrench size={15}/></i><span>Shared tools</span></button>}>{close =>
    <div onClick={event => { if ((event.target as Element).closest('a[href]')) close(); }}><header><h2>Shared tools</h2></header><div className="o-list">{tools.map(p => <ProjectLine key={p.id} project={p}/>)}</div></div>}</Pop> : null;
}

/** A group is a heading over its projects. Its name opens the work of all of them, the chevron beside it folds them. */
function GroupLine({node}: {node: Node}) {
  const {project, group} = useProjects(), key = 'group:' + node.id;
  const [unfolded, set] = useState(() => kept(key) === 'open'), unfold = (on: boolean) => { kept(key, on ? 'open' : ''); set(on); };
  const drag = useDrag(node.id, unfolded), here = group?.id === node.id;
  return <div className="o-nest"><div className="o-item o-head" data-current={here || undefined} data-here={!unfolded && node.list.some(p => p.id === project?.id) || undefined}>
    <Tip disabled={unfolded || !told(node.list)} side="right" label={told(node.list)}><a className="o-proj" data-group={node.id} href={placePath({group: node.id, tab: 'today'})} aria-current={here ? 'page' : undefined}
      aria-label={[node.name, count(node), told(node.list)].filter(Boolean).join(', ')} {...drag} onClick={() => unfold(true)}><span>{node.name}</span></a></Tip>
    <button type="button" className="o-chevron" aria-expanded={unfolded} aria-label={(unfolded ? 'Fold ' : 'Unfold ') + node.name} onClick={() => unfold(!unfolded)}><ChevronRight size={14}/></button>
    {!unfolded && <Sign list={node.list}/>}<Dots name={node.name}/></div>
    {unfolded && <div role="group" aria-label={node.name}><Inside node={node}/><Tools node={node}/></div>}</div>;
}

/** In the rail an open group is its logos after a gap, each where it stands beside its name. A folded one opens beside it. */
function GroupLogos({node}: {node: Node}) {
  const {project, group} = useProjects(), drag = useDrag(node.id);
  if (kept('group:' + node.id) === 'open' && node.list.length) return <div className="o-nest" role="group" aria-label={node.name} data-group={node.id} data-here={group?.id === node.id || undefined}>{node.list.map(p => <ProjectLine key={p.id} project={p} rail/>)}<Tools node={node} rail/></div>;
  return <div className="o-item o-nest"><Pop side="right" align="start" className="o-fly" label={node.name} tip={[node.name, told(node.list) || count(node)].join(' · ')}
    trigger={<button type="button" className="o-proj" data-group={node.id} data-here={group?.id === node.id || node.list.some(p => p.id === project?.id) || undefined} aria-label={[node.name, count(node), told(node.list)].filter(Boolean).join(', ')} {...drag}><Cover node={node}/><Sign list={node.list}/></button>}>{close =>
    <div onClick={event => { if ((event.target as Element).closest('a[href]')) close(); }}><header><h2><a href={placePath({group: node.id, tab: 'today'})}>{node.name}</a></h2></header>
      <div className="o-list"><Inside node={node}/><Tools node={node}/></div></div>}</Pop></div>;
}

export const Line = ({node, rail}: {node: Node; rail?: boolean}) => !node.group ? <ProjectLine project={node.list[0]} rail={rail}/> : rail ? <GroupLogos node={node}/> : <GroupLine node={node}/>;
