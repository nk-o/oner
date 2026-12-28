// The person's own Next, notes and order of projects for local work, in desk.json beside the records.
// Oner Cloud keeps the same three for team projects.
import { join } from 'node:path';
import { commit } from './lock.mjs';
import { present, read, workFolder } from './project-storage.mjs';
import { workspaceRoot } from './workspace.mjs';

const file = () => join(workFolder(workspaceRoot()), 'desk.json');
const invalid = { status: 400, reason: 'invalid', error: 'Invalid field.' };
const missing = { status: 404, reason: 'missing', error: 'Item unavailable. Reload the page.' };
const changed = { status: 409, error: 'Changed in another tab. Try again.' };

function load() {
  const raw = read(file());
  const desk = raw === null ? { next: [], notes: [] } : JSON.parse(raw);
  desk.order ??= {};
  if (!Array.isArray(desk.next) || !Array.isArray(desk.notes) || typeof desk.order !== 'object') throw new Error('Invalid desk.');
  return { raw, desk };
}

export function readDesk(warnings) {
  try {
    return load().desk;
  } catch {
    warnings.push('Could not read your notes and Next. Check desk.json and reload.');
    return { next: [], notes: [], order: {} };
  }
}

function changeNext(desk, { uuid, after, remove }) {
  if (after === uuid) return { uuid };
  const rest = desk.next.filter(id => id !== uuid);
  if (!remove) {
    const at = after === null ? 0 : rest.includes(after) ? rest.indexOf(after) + 1 : rest.length;
    rest.splice(at, 0, uuid);
  }
  desk.next = rest;
  return { uuid };
}

function changeNote(desk, { id, text, done, createdAt, add, remove, before }) {
  const note = desk.notes.find(n => n.id === id);
  if (before !== undefined && (!add || remove)) {
    if (!before || typeof before !== 'object' || Array.isArray(before)) return invalid;
    if (!note || before.text !== undefined && before.text !== note.text || before.done !== undefined && before.done !== note.done) return changed;
  }
  if (remove) desk.notes = desk.notes.filter(n => n !== note);
  else if (text !== undefined && (!present(text) || text.trim().length > 2000) || done !== undefined && typeof done !== 'boolean') return invalid;
  else if (add) {
    if (text === undefined) return invalid;
    const now = new Date().toISOString();
    // Undo brings a deleted note back to its old place.
    const at = typeof createdAt === 'string' && Date.parse(createdAt) < Date.parse(now) ? new Date(createdAt).toISOString() : now;
    const place = desk.notes.findIndex(n => n.createdAt <= at);
    if (!note) desk.notes.splice(place < 0 ? desk.notes.length : place, 0, { id, text: text.trim(), done: done === true, createdAt: at });
  } else if (!note) return missing;
  else Object.assign(note, text !== undefined && { text: text.trim() }, done !== undefined && { done });
  return { id };
}

// The rank of a project or a group, 'more' for one kept under More, or null to forget its place.
function changeOrder(desk, { order }) {
  const places = Object.entries(order ?? {});
  if (!places.length || places.some(([, place]) => place !== null && place !== 'more' && !Number.isFinite(place))) return invalid;
  desk.order = Object.fromEntries(Object.entries({ ...desk.order, ...order }).filter(([, place]) => place !== null));
  return {};
}

// Retries when another tab or process wrote first, so neither loses its change.
export function changeDesk(body) {
  for (let tries = 0; tries < 5; tries++) {
    const { raw, desk } = load();
    const result = body.action === 'next' ? changeNext(desk, body) : body.action === 'order' ? changeOrder(desk, body) : changeNote(desk, body);
    if (result.error || commit([{ file: file(), raw, next: JSON.stringify(desk) }], [file() + '.lock'])) return result;
  }
  return changed;
}
