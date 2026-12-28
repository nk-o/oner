import { closed, isDocument } from '../project-model.mjs';
import type { Project, RecordItem } from './model';

export type Part = {
  id: string; parent: string | null; name: string; what: string; zone: string; place: number | null; icon: string | null;
  note: string; course: string | null; keep: {text: string; why?: string}[]; uses: Record<string, string>; since: string | null; checkedAt: string | null;
};
export type Branch = Part & {path: Branch[]; inside: Branch[]; features: number; own: RecordItem[]; touched: RecordItem[]};
export type Product = ReturnType<typeof readMap>;
export const pathName = (p?: Branch) => p?.path.map(a => a.name).join(' › ');
export const outside = (from: Branch, other: Branch) => other.path.find(a => !from.path.includes(a));

/** The tree and placements belong to one snapshot, not to the level currently open. */
export function readMap(project: Project, items: RecordItem[]) {
  const byId = new Map<string, Branch>();
  for (const p of project.map!) byId.set(p.id, {...p, path: [], inside: [], features: 0, own: [], touched: []});
  const top: Branch[] = [], all: Branch[] = [];
  for (const p of byId.values()) {
    const parent = p.parent && byId.get(p.parent);
    const seen = new Set([p]);
    let at = parent;
    while (at && !seen.has(at)) { seen.add(at); at = at.parent && byId.get(at.parent); }
    if (!parent || at === p) { p.parent = null; top.push(p); }
    else parent.inside.push(p);
  }
  function visit(list: Branch[], path: Branch[]) {
    list.sort((a,b) => (a.place ?? Infinity) - (b.place ?? Infinity) || a.name.localeCompare(b.name));
    for (const p of list) {
      p.path = [...path, p];
      p.icon ??= path.at(-1)?.icon ?? null;
      all.push(p);
      if (p.inside.length) visit(p.inside, p.path);
      else for (const a of path) a.features++;
    }
  }
  visit(top, []);
  const tasks = items.filter(i => i.project === project.id && !closed(i) && i.bucket !== 'archive' && !isDocument(i.kind));
  const parts = (i: RecordItem) => (i.parts ?? []).flatMap(id => byId.get(id) ?? []);
  const loose: RecordItem[] = [];
  for (const task of tasks) {
    const [main, ...more] = parts(task);
    if (!main) { loose.push(task); continue; }
    for (const a of main.path) a.own.push(task);
    for (const a of new Set(more.flatMap(p => p.path))) if (!main.path.includes(a)) a.touched.push(task);
  }
  const links = all.flatMap(from => Object.entries(from.uses ?? {}).flatMap(([id, note]) => {
    const to = byId.get(id);
    return to && !from.path.includes(to) && !to.path.includes(from) ? [{from, to, note}] : [];
  }));
  return {project, top, byId, all, tasks, parts, loose, links};
}
