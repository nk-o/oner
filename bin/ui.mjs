#!/usr/bin/env node
// Starts the Oner app's local server (panel/server.mjs) and, with --open, opens it in the browser.
// One server per checkout and profile: a second start finds the running one instead.
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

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
const { link, proves } = await import('../panel/access.mjs');
const { onerHome } = await import('../panel/workspace.mjs');

// Legacy panels have no profile ID. Recognize them by checkout so they can be replaced. Any account
// can answer like this, so only a server that is `proven` gets a link.
async function ours(port) {
  try {
    const nonce = randomBytes(16).toString('hex');
    const res = await fetch(`http://127.0.0.1:${port}/api/panel?nonce=${nonce}`, { signal: AbortSignal.timeout(3000) });
    const body = await res.json();
    if (body.app !== 'oner-panel' || body.repo !== repo || (body.panelId && body.panelId !== panelId)) return null;
    return { ...body, port, proven: proves({ port, pid: body.pid }, nonce, body.proof) };
  } catch {
    return null;
  }
}

async function scan() {
  const found = (await Promise.all(Array.from({ length: PORT_TRIES + 1 }, (_, i) => ours(first + i)))).filter(Boolean);
  return found.find(({ proven }) => proven) ?? found[0] ?? null;
}

// Any program on this computer can answer on the port, so the process it names is stopped only
// when it is this person's own Oner server.
function isServer(pid) {
  if (!Number.isInteger(pid) || pid <= 1) return false;
  const { stdout } = spawnSync('ps', ['-o', 'uid=,args=', '-p', String(pid)], { encoding: 'utf8' });
  const [, uid, command] = /^\s*(\d+)\s+(.*)$/.exec(stdout?.trim() ?? '') ?? [];
  return Number(uid) === process.getuid?.() && /\bnode\b.*\bui\.mjs( --|$)/.test(command);
}

// A server keeps the code it started with, so one left from before an update of this
// checkout, or from before servers could prove themselves, stops here instead of serving old
// modules behind the new page.
async function findRunning() {
  const running = await scan();
  if (!running || (running.proven && running.outdated === false)) return running;
  if (!isServer(running.pid)) return null;
  try {
    process.kill(running.pid);
  } catch (err) {
    if (err.code !== 'ESRCH') throw err;
  }
  for (let i = 0; i < 50 && (await ours(running.port)); i++) await new Promise((resolve) => setTimeout(resolve, 100));
  return null;
}

function announce(server) {
  console.log(`Oner: ${link(server)}\nThis link lets one browser in, within 10 minutes. Run oner again for a new one.`);
}

// What xdg-open gets: a page only this account can read, which sends the browser on to the link.
function openingPage(server) {
  const [html, web] = ['text/html', 'x-scheme-handler/http'].map((type) => spawnSync('xdg-mime', ['query', 'default', type], { encoding: 'utf8' }).stdout?.trim());
  // An editor may open pages on this computer; the browser then opens Oner without the link, which is printed.
  if (html !== web) return `http://127.0.0.1:${server.port}/`;
  // A browser from a snap, such as Firefox on Ubuntu, cannot read hidden folders but has one of its own in the home folder.
  const snap = join(homedir(), 'snap', /^([a-z0-9-]+)_/.exec(web)?.[1] ?? '', 'common');
  const file = join(existsSync(snap) ? snap : onerHome(), `open-oner-${server.port}.html`);
  const draft = `${file}.${process.pid}.tmp`;
  const url = link(server);
  writeFileSync(draft, `<!doctype html><meta charset="utf-8"><title>Oner</title><meta http-equiv="refresh" content="0;url=${url}"><a href="${url}">Open Oner</a>\n`, { mode: 0o600 });
  renameSync(draft, file);
  return pathToFileURL(file).href;
}

// Every account can see the arguments of a command, so the link goes to AppleScript over stdin on
// macOS, and elsewhere to the browser in a private file.
function open(server) {
  const failed = (command) => {
    console.error(`ui: ${command} did not open the browser. Open ${link(server)} yourself.`);
    process.exit(1);
  };
  if (process.platform === 'darwin') {
    const { status } = spawnSync('osascript', ['-'], { input: `open location "${link(server)}"\n`, stdio: ['pipe', 'ignore', 'ignore'], timeout: 15_000 });
    return status === 0 || failed('osascript');
  }
  // The browser may stay in the foreground, so this waits only for the command to start.
  return new Promise((resolve) => {
    const child = spawn('xdg-open', [openingPage(server)], { detached: true, stdio: 'ignore' });
    child.once('error', () => failed('xdg-open'));
    child.once('spawn', () => {
      child.unref();
      resolve();
    });
  });
}

// Finds this checkout's server or starts one that outlives this command.
async function openPanel() {
  let server = await findRunning();
  if (!server) {
    const start = [fileURLToPath(import.meta.url), ...(portArg >= 0 ? ['--port', String(first)] : [])];
    spawn(process.execPath, start, { detached: true, stdio: 'ignore' }).unref();
    for (let i = 0; i < 80 && !server; i++) {
      await new Promise((resolve) => setTimeout(resolve, 100));
      server = await findRunning();
    }
    if (!server) {
      console.error('ui: Oner did not start. Run node bin/ui.mjs to see why.');
      process.exit(1);
    }
  }
  await open(server);
  announce(server);
  process.exit(0);
}

if (openBrowser) {
  await openPanel();
} else {
  const running = await findRunning();
  if (running) {
    announce(running);
    process.exit(0);
  }
  for (let port = first; ; port++) {
    try {
      await serve(port, 0);
      announce({ port, pid: process.pid });
      break;
    } catch (err) {
      // Two starts at once: the one that lost the port leaves the winner to serve.
      const winner = err.code === 'EADDRINUSE' && (await ours(port));
      if (winner?.proven) {
        announce(winner);
        process.exit(0);
      }
      if (err.code !== 'EADDRINUSE' || port >= first + PORT_TRIES) {
        console.error(`ui: ${err.message}`);
        process.exit(1);
      }
    }
  }
}
