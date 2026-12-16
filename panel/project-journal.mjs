import { lstatSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { commit } from '../skills/oneshot/state-lock.mjs';
import { validScope } from './project-catalog.mjs';
import { read, workFolder } from './project-storage.mjs';

const isId = name => /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(name);

export function projectJournal(workspace) {
  const root = join(workFolder(workspace), 'outbox');
  function directory(path) {
    const stat = lstatSync(path, { throwIfNoEntry: false });
    if (stat && !stat.isDirectory()) throw new Error('Expected a private outbox directory.');
    return stat;
  }
  function entries(scope) {
    return directory(root) ? (scope ? [scope] : readdirSync(root)).filter(key => validScope.test(key))
      .flatMap(key => {
        const path = join(root, key);
        return directory(path) ? readdirSync(path).filter(name => name.endsWith('.json') && isId(name.slice(0, -5)))
          .map(name => entry(key, name.slice(0, -5))) : [];
      }).filter(record => record.value).sort((a, b) => a.value.createdAt - b.value.createdAt) : [];
  }
  function entry(scope, id) {
    if (!validScope.test(scope) || !isId(id)) throw new Error('Invalid outbox address.');
    const path = join(root, scope);
    directory(root);
    directory(path);
    const file = join(path, id + '.json');
    const raw = read(file);
    return { scope, id, value: raw === null ? null : JSON.parse(raw),
      save: value => commit([{ file, raw, next: JSON.stringify(value) }], [file + '.lock']) };
  }
  return { entries, entry };
}
