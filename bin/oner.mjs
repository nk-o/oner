#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

if (process.argv[2] === 'projects') {
  await import('./projects.mjs');
} else if (process.argv.length > 2) {
  console.error('Usage: oner | oner projects --help');
  process.exitCode = 2;
} else {
  const ui = join(dirname(fileURLToPath(import.meta.url)), 'ui.mjs');
  const { status, error } = spawnSync(process.execPath, [ui, '--open'], { stdio: 'inherit' });
  if (error) throw error;
  process.exit(status ?? 1);
}
