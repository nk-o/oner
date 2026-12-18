#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

if (process.argv[2] === 'projects') {
  await import('./projects.mjs');
} else if (['login', 'logout'].includes(process.argv[2]) && process.argv.length === 3) {
  const { cli } = await import('../panel/cloud.mjs');
  await cli(process.argv[2]);
} else if (process.argv[2] === 'mcp' && process.argv.length === 3) {
  const { serveStdio } = await import('../panel/mcp.mjs');
  await serveStdio();
} else if (process.argv.length > 2) {
  console.error('Usage: oner | oner login | oner logout | oner mcp | oner projects --help');
  process.exitCode = 2;
} else {
  const ui = join(dirname(fileURLToPath(import.meta.url)), 'ui.mjs');
  const { status, error } = spawnSync(process.execPath, [ui, '--open'], { stdio: 'inherit' });
  if (error) throw error;
  process.exit(status ?? 1);
}
