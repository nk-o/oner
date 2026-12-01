import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

export function isolateWorkerRegistry(root, home = root) {
  const cache = join(home, '.cache');
  const preload = join(root, 'user-home.cjs');
  writeFileSync(preload, `
    const os = require('node:os');
    const user = os.userInfo();
    os.userInfo = () => ({ ...user, homedir: process.env.SERIES_TEST_HOME });
    require('node:module').syncBuiltinESMExports();
  `);
  return {
    env: { SERIES_TEST_HOME: home, NODE_OPTIONS: `--require=${preload}`, XDG_CACHE_HOME: cache },
    registry: join(cache, 'oner-series-workers', 'worker-slots.json'),
  };
}
