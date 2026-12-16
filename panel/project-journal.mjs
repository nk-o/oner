import { lstatSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { commit } from '../skills/oneshot/state-lock.mjs';
import { projectScope, validScope } from './project-catalog.mjs';
import { imageAction } from './project-images.mjs';
import { read, workFolder } from './project-storage.mjs';

const isId = name => typeof name === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(name);
const isFields = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value) &&
  Object.values(value).every(field => field === null || typeof field === 'string');

export function validSubmissionBody(body, scope, complete = false) {
  if (!body || !isId(body.operation) || projectScope(body.project) !== scope ||
      typeof body.uuid !== 'string' || typeof body.team !== 'string' || !validScope.test(body.team) ||
      ![body.text, body.title, body.description].every(value => value === undefined || typeof value === 'string')) return false;
  if (imageAction(body.action)) return isId(body.uuid) && (complete ||
    (body.previous === null || isId(body.previous)) && (body.image === null || typeof body.image === 'string'));
  if (body.changes !== undefined && !isFields(body.changes)) return false;
  return ['create', 'edit', 'comment'].includes(body.action) &&
    (complete || body.action !== 'edit' || isFields(body.before) && isFields(body.changes));
}

export function projectJournal(workspace, namespace) {
  const root = join(workFolder(workspace), 'outbox', ...(namespace === 'images' ? ['images'] : []));
  function directory(path) {
    const stat = lstatSync(path, { throwIfNoEntry: false });
    if (stat && !stat.isDirectory()) throw new Error('Expected a private outbox directory.');
    return stat;
  }
  function entries(scope, damaged = new Set()) {
    return directory(root) ? (scope ? [scope] : readdirSync(root)).filter(key => validScope.test(key))
      .flatMap(key => {
        const path = join(root, key);
        try {
          return directory(path) ? readdirSync(path).filter(name => name.endsWith('.json') && isId(name.slice(0, -5)))
            .flatMap(name => {
              try { return [entry(key, name.slice(0, -5))]; } catch { damaged.add(key); return []; }
            }) : [];
        } catch { damaged.add(key); return []; }
      }).filter(record => record.value).sort((a, b) => a.value.createdAt - b.value.createdAt) : [];
  }
  function entry(scope, id) {
    if (!validScope.test(scope) || !isId(id)) throw new Error('Invalid outbox address.');
    const path = join(root, scope);
    directory(root);
    directory(path);
    const file = join(path, id + '.json');
    const raw = read(file);
    const value = raw === null ? null : JSON.parse(raw);
    if (raw !== null) {
      const { state, body, result, createdAt, savedFields } = value ?? {};
      const complete = state === 'confirmed' || state === 'dismissed';
      if (!validSubmissionBody(body, scope, complete) ||
          !Number.isFinite(createdAt) || !['pending', 'confirmed', 'blocked', 'conflict', 'dismissed'].includes(state) ||
          (savedFields !== undefined && (state !== 'confirmed' || body.action !== 'edit' ||
            !Array.isArray(savedFields) || savedFields.some(field => typeof field !== 'string'))) ||
          (state === 'blocked' && typeof result?.error !== 'string') ||
          (state === 'conflict' && (body.action !== 'edit' || !isFields(result?.conflicts) ||
            !Object.keys(result.conflicts).length || Object.keys(result.conflicts).some(key => !Object.hasOwn(body.changes, key))))) {
        throw new Error('Invalid submission journal entry.');
      }
    }
    return { scope, id, value,
      save: value => commit([{ file, raw, next: JSON.stringify(value) }], [file + '.lock']) };
  }
  return { entries, entry };
}
