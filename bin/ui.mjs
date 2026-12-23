#!/usr/bin/env node
// Starts the Oner app's local server (panel/server.mjs) and, with --open, opens it in the browser.
// One server per checkout and profile: a second start finds the running one instead.
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const PORT_TRIES = 20;
const args = process.argv.slice(2);
const openBrowser = args.includes('--open');
const portArg = args.indexOf('--port');
const first = portArg >= 0 ? Number(args[portArg + 1]) : 4719;
const unknown = args.some((a, i) => a !== '--open' && a !== '--port' && (portArg < 0 || i !== portArg + 1));
if (!Number.isInteger(first) || first < 1 || first > 65535 || unknown) {
  console.error('Usage: node bin/ui.mjs [--port N] [--open]');
  process.exit(2);
}

const { panelId, repo, serve } = await import('../panel/server.mjs');

// Legacy panels have no profile ID. Recognize them by checkout so they can be replaced.
async function ours(port) {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/panel`, { signal: AbortSignal.timeout(3000) });
    const body = await res.json();
    if (body.app !== 'oner-panel' || body.repo !== repo || (body.panelId && body.panelId !== panelId)) return null;
    return { ...body, port };
  } catch {
    return null;
  }
}

const scan = async () => (await Promise.all(Array.from({ length: PORT_TRIES + 1 }, (_, i) => ours(first + i)))).find(Boolean) ?? null;

// Any program on this computer can answer on the port, so the process it names is stopped only
// when it is this person's own Oner server.
function isServer(pid) {
  if (!Number.isInteger(pid) || pid <= 1) return false;
  const { stdout } = spawnSync('ps', ['-o', 'uid=,args=', '-p', String(pid)], { encoding: 'utf8' });
  const [, uid, command] = /^\s*(\d+)\s+(.*)$/.exec(stdout?.trim() ?? '') ?? [];
  return Number(uid) === process.getuid?.() && /\bnode\b.*\bui\.mjs( --|$)/.test(command);
}

// A server keeps the code it started with, so one left from before an update of this
// checkout stops here instead of serving old modules behind the new page.
async function findRunning() {
  const running = await scan();
  if (!running || running.outdated === false) return running?.port ?? null;
  if (!isServer(running.pid)) return null;
  try {
    process.kill(running.pid);
  } catch (err) {
    if (err.code !== 'ESRCH') throw err;
  }
  for (let i = 0; i < 50 && (await ours(running.port)); i++) await new Promise((resolve) => setTimeout(resolve, 100));
  return null;
}

function announce(port) {
  console.log(`Oner: http://127.0.0.1:${port}/`);
}

// The browser may stay in the foreground, so this waits only for the command to start.
function open(port) {
  const url = `http://127.0.0.1:${port}/`;
  const command = process.platform === 'darwin' ? 'open' : 'xdg-open';
  return new Promise((resolve) => {
    const child = spawn(command, [url], { detached: true, stdio: 'ignore' });
    child.once('error', () => {
      console.error(`ui: ${command} did not start. Open ${url} yourself.`);
      process.exit(1);
    });
    child.once('spawn', () => {
      child.unref();
      resolve();
    });
  });
}

// Finds this checkout's server or starts one that outlives this command.
async function openPanel() {
  let port = await findRunning();
  if (port === null) {
    const start = [fileURLToPath(import.meta.url), ...(portArg >= 0 ? ['--port', String(first)] : [])];
    spawn(process.execPath, start, { detached: true, stdio: 'ignore' }).unref();
    for (let i = 0; i < 80 && port === null; i++) {
      await new Promise((resolve) => setTimeout(resolve, 100));
      port = await findRunning();
    }
    if (port === null) {
      console.error('ui: Oner did not start. Run node bin/ui.mjs to see why.');
      process.exit(1);
    }
  }
  await open(port);
  announce(port);
  process.exit(0);
}

if (openBrowser) {
  await openPanel();
} else {
  const running = await findRunning();
  if (running !== null) {
    announce(running);
    process.exit(0);
  }
  for (let port = first; ; port++) {
    try {
      await serve(port, 0);
      announce(port);
      break;
    } catch (err) {
      // Two starts at once: the one that lost the port leaves the winner to serve.
      if (err.code === 'EADDRINUSE' && (await ours(port))) {
        announce(port);
        process.exit(0);
      }
      if (err.code !== 'EADDRINUSE' || port >= first + PORT_TRIES) {
        console.error(`ui: ${err.message}`);
        process.exit(1);
      }
    }
  }
}
