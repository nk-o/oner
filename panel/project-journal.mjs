import { lstatSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { commit } from '../skills/oneshot/state-lock.mjs';
import { projectScope, validScope } from './project-catalog.mjs';
import { read, workFolder } from './project-storage.mjs';

const isId = name => /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(name);

export function projectJournal(workspace) {
  const root = join(workFolder(workspace), 'outbox');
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
    if (raw !== null && (!value?.body || !isId(value.body.operation) ||
        projectScope(value.body.project) !== scope || typeof value.body.uuid !== 'string' ||
        !validScope.test(value.body.team) || !Number.isFinite(value.createdAt) ||
        !['create', 'edit', 'comment'].includes(value.body.action) ||
        !['pending', 'confirmed', 'blocked', 'conflict', 'dismissed'].includes(value.state) ||
        (value.state === 'blocked' && typeof value.result?.error !== 'string') ||
        (value.state === 'conflict' && (!value.result?.conflicts || Array.isArray(value.result.conflicts) ||
          typeof value.result.conflicts !== 'object' || !Object.keys(value.result.conflicts).length ||
          Object.values(value.result.conflicts).some(field => field !== null && typeof field !== 'string'))))) {
      throw new Error('Invalid submission journal entry.');
    }
    return { scope, id, value,
      save: value => commit([{ file, raw, next: JSON.stringify(value) }], [file + '.lock']) };
  }
  return { entries, entry };
}
