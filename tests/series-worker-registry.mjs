import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

export function isolateWorkerRegistry(root, home = root) {
  const cache = join(home, '.cache');
  const preload = join(root, 'user-home.cjs');
  writeFileSync(preload, `
    const assert = require('node:assert/strict');
    const fs = require('node:fs');
    const os = require('node:os');
    const { join, resolve, sep } = require('node:path');
    const homedir = os.homedir();
    const dirs = [join(homedir, '.oner', 'series-workers'), join(homedir, '.cache', 'oner-series-workers')];
    for (const method of ['mkdirSync', 'lstatSync', 'readFileSync', 'writeFileSync', 'renameSync']) {
      const call = fs[method];
      fs[method] = (...args) => {
        const files = method === 'renameSync' ? args.slice(0, 2) : args.slice(0, 1);
        for (const file of files) {
          if (typeof file !== 'string' || !/series-workers|worker-slots\\.json/.test(file)) continue;
          const target = resolve(file);
          assert.ok(dirs.some((dir) => target === dir || target.startsWith(dir + sep)), 'Test tried to access a worker registry outside its fixture');
        }
        return call(...args);
      };
    }
    require('node:module').syncBuiltinESMExports();
  `);
  return {
    env: { HOME: home, NODE_OPTIONS: `--require=${preload}`, XDG_CACHE_HOME: cache },
    registry: join(home, '.oner', 'series-workers', 'worker-slots.json'),
  };
}
