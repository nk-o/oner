import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const cli = fileURLToPath(new URL('../skills/oneshot/project-state.mjs', import.meta.url));

export function stateFor(cwd, env = process.env) {
  return execFileSync(process.execPath, [cli, cwd, '--create'], { cwd, env, encoding: 'utf8' }).trimEnd();
}
