import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

export function findCursorCli() {
  if (spawnSync('sh', ['-c', 'command -v cursor-agent'], { stdio: 'ignore' }).status === 0) return 'cursor-agent';

  // Grok Build also installs an `agent` command. Verify the legacy alias before using it.
  const help = spawnSync('agent', ['--help'], { encoding: 'utf8', timeout: 5_000, killSignal: 'SIGKILL' });
  return help.status === 0 && help.stdout.includes('Start the Cursor Agent') ? 'agent' : null;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const cli = findCursorCli();
  if (cli) console.log(cli);
  else process.exitCode = 1;
}
