#!/usr/bin/env node
// The oner panel: projects, local skills, and settings. Serves ui/ on
// 127.0.0.1 and saves into config.json and local/, then builds. Local only: the server
// binds to loopback, checks the Host header against DNS rebinding, and a write must
// carry the token the page was served with, so another site open in the browser cannot post.
import { execFileSync, spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { readFileSync, realpathSync } from 'node:fs';
import { createServer } from 'node:http';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';
import { assertCheckoutLocation, BuildError, configSchema, loadConfig, readConfig, saveConfig, validateConfig } from '../build/config.mjs';
import { build } from '../build/install.mjs';
import { status } from '../build/status.mjs';
import { EXECUTOR_TIERS, EXECUTORS, PROVIDERS, TARGETS } from '../build/targets.mjs';
import { createEditor, EditorError } from '../panel/editor.mjs';
import { createProjectSync, projectSubmissions, resolveProjectSubmission, syncInterval } from '../panel/project-sync.mjs';
import { imageAction, privateImageRevision, projectImage } from '../panel/project-images.mjs';
import { maxUpload } from '../panel/project-media.mjs';
import { media, projects } from '../panel/projects.mjs';
import { connection, workspace, workspaceOverride } from '../panel/workspace.mjs';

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

const repo = realpathSync(join(dirname(fileURLToPath(import.meta.url)), '..'));
const panelId = createHash('sha256').update(JSON.stringify([
  repo, homedir(), process.env.ONER_CONFIG, workspaceOverride(),
])).digest('hex');
const token = randomBytes(16).toString('hex');
// Keep the assets and the loaded API on the same revision until the next launch.
const asset = path => readFileSync(join(repo, 'ui', path));
const assets = new Map(['/index.html', '/app.js', '/markdown.js', '/app.css', '/geist.woff2'].map(path => [path, asset(path)]));
const page = assets.get('/index.html').toString()
  .replaceAll('__TOKEN__', token).replace('__PANEL_PID__', String(process.pid)).replaceAll('__DRAFT_PROFILE__', panelId);

function outdated() {
  try {
    const current = revision();
    return (current !== null && current !== startedAt) || [...assets].some(([path, data]) => !asset(path).equals(data));
  } catch {
    return true;
  }
}

function revision() {
  try {
    const env = { ...process.env };
    for (const key of ['GIT_DIR', 'GIT_COMMON_DIR', 'GIT_WORK_TREE']) delete env[key];
    return execFileSync('git', ['-C', repo, 'rev-parse', 'HEAD'], { env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return null;
  }
}
const startedAt = revision();

// Only the keys the page edits are taken from it; target dirs and anything else
// already in config.json stay as they are.
function merge(raw, body, file) {
  const next = { $schema: configSchema(repo, file), ...raw };
  if (typeof body.language === 'string') next.language = body.language;
  if (body.localRepository === null || typeof body.localRepository === 'string') {
    next.local = { ...raw.local, repository: body.localRepository };
  }
  if (Array.isArray(body.disabledSkills)) next.skills = { ...raw.skills, disabled: body.disabledSkills };
  next.targets = { ...raw.targets };
  for (const name of Object.keys(TARGETS)) {
    const on = body.targets?.[name];
    if (typeof on === 'boolean') next.targets[name] = { ...raw.targets?.[name], enabled: on };
  }
  if (body.effort && typeof body.effort === 'object') next.effort = { ...raw.effort, ...body.effort };
  next.externalReview = { ...raw.externalReview };
  for (const name of Object.keys(PROVIDERS)) {
    const r = body.reviewers?.[name];
    if (r && typeof r === 'object') next.externalReview[name] = { ...raw.externalReview?.[name], ...r };
  }
  if (body.reviewBots && typeof body.reviewBots === 'object') next.reviewBots = { ...raw.reviewBots, ...body.reviewBots };
  if (body.executors || body.tiers || Array.isArray(body.assign)) {
    next.executors = { ...raw.executors };
    if (Array.isArray(body.assign)) next.executors.assign = body.assign;
    for (const name of Object.keys(EXECUTORS)) {
      const enabled = body.executors?.[name];
      if (typeof enabled !== 'boolean' && !body.tiers?.[name]) continue;
      const provider = next.executors[name] = { ...raw.executors?.[name] };
      if (typeof enabled === 'boolean') provider.enabled = enabled;
      for (const tier of EXECUTOR_TIERS) {
        const patch = body.tiers?.[name]?.[tier];
        if (!patch) continue;
        const choice = { ...provider[tier] };
        for (const key of ['model', 'effort']) {
          if (patch[key] === null) delete choice[key];
          else if (patch[key] !== undefined) choice[key] = patch[key];
        }
        if (Object.keys(choice).length) provider[tier] = choice;
        else delete provider[tier];
      }
    }
  }
  if (body.parallel !== undefined) next.orchestration = { ...raw.orchestration, parallel: body.parallel };
  if (body.oneshotRelease !== undefined) next.oneshot = { ...raw.oneshot, release: body.oneshotRelease };
  for (const key of ['browser', 'attribution', 'telemetry', 'guard']) {
    if (typeof body[key] === 'boolean') next[key] = { ...raw[key], enabled: body[key] };
  }
  if (body.autoCompact === null) delete next.autoCompact;
  else if (body.autoCompact !== undefined) next.autoCompact = { tokens: body.autoCompact };
  return next;
}

function send(res, code, body, type = 'application/json') {
  res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  res.end(type === 'application/json' ? JSON.stringify(body) : body);
}

async function readBytes(req, limit) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    chunks.push(chunk);
    size += chunk.length;
    if (size > limit) return null;
  }
  return Buffer.concat(chunks, size);
}

async function readBody(req, limit) {
  const bytes = await readBytes(req, limit);
  if (bytes === null) return null;
  const body = JSON.parse(bytes.toString('utf8'));
  if (!body || typeof body !== 'object') throw new SyntaxError('Expected a JSON object.');
  return body;
}

const rebuild = () => build(repo, loadConfig(repo), { auto: false });

function workspaceRequest(path, body) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('../panel/connection.mjs', import.meta.url), { workerData: { path, body } });
    worker.once('message', resolve);
    worker.once('error', reject);
    worker.once('exit', reject);
  });
}

const projectSync = createProjectSync((scope, version) => workspaceRequest('project-sync', { scope, version }));

function handler(port, editor) {
  const hosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`]);
  return async (req, res) => {
    if (!hosts.has(req.headers.host)) return send(res, 403, { error: 'Unknown host.' });
    try {
      const url = new URL(req.url, `http://${req.headers.host}`);
      const path = url.pathname;
      if (['/api/projects', '/api/project-sync'].includes(path) &&
          req.headers['x-profile'] !== undefined && req.headers['x-profile'] !== panelId) {
        return send(res, 409, { profileChanged: true, error: 'Waiting for the original Projects panel to reconnect.' });
      }
      if (req.method !== 'GET') {
        if (req.headers['x-token'] !== token) return send(res, 403, { error: 'Reload the page and try again.' });
        if (req.method !== 'POST') return send(res, 405, { error: 'Not allowed.' });
      }
      if (path === '/api/project-media' && req.method === 'POST') {
        if (req.headers['x-profile'] !== panelId) return send(res, 409, { error: 'Waiting for the original Projects panel to reconnect.' });
        const bytes = Number(req.headers['content-length']) > maxUpload ? null : await readBytes(req, maxUpload);
        if (bytes === null) {
          res.setHeader('Connection', 'close');
          return send(res, 413, { error: 'File exceeds 50 MiB.' });
        }
        if (!req.complete) return;
        try {
          const { status, ...result } = await workspaceRequest('project-media', {
            binding: Object.fromEntries(url.searchParams), type: req.headers['content-type'], bytes,
          });
          return send(res, status ?? 200, result);
        } catch {
          return send(res, 500, { error: 'Could not save your file locally. Check the files and retry.' });
        }
      }
      if (path === '/api/project-sync') {
        if (req.method === 'GET') {
          const protocol = { version: 1, interval: syncInterval };
          if (url.searchParams.get('summary') === '1') return send(res, 200, protocol);
          const damaged = new Set();
          const submissions = projectSubmissions(damaged).filter(entry => entry.state !== 'confirmed');
          return send(res, 200, { ...protocol, imageRevision: privateImageRevision(), workspaces: projectSync.states(), submissions, damaged: [...damaged] });
        }
        const body = await readBody(req, 2 * 1024 * 1024);
        if (body === null) return send(res, 413, { error: 'Edit exceeds 2 MB.' });
        const result = body.action === 'submit' && body.change && typeof body.change === 'object'
          ? await workspaceRequest('project-submit', body.change)
          : ['dismiss', 'retry'].includes(body.action) ? resolveProjectSubmission(body)
          : body.action === 'refresh' ? projectSync.kick(body.scope, body.version)
          : { status: 400, error: 'Invalid sync request.' };
        if (result.state === 'pending') projectSync.kick(result.scope, result.team, true);
        return send(res, result.status ?? (result.state === 'pending' ? 202 : 200), result);
      }
      if (path === '/api/projects') {
        try {
          const body = req.method === 'POST' ? await readBody(req, 2 * 1024 * 1024) : undefined;
          if (body === null) return send(res, 413, { error: 'Edit exceeds 2 MB.' });
          if (imageAction(body?.action) && req.headers['x-profile'] !== panelId) {
            return send(res, 409, { error: 'Reload the original Projects panel before saving an image.' });
          }
          const result = !body ? await workspaceRequest('project-read', Object.fromEntries(url.searchParams))
            : !Object.hasOwn(body, 'team') ? projects(body)
            : body.action === 'identify' ? await workspaceRequest(path, body)
            : { status: 400, error: 'Submit team changes through workspace sync.' };
          return send(res, result.status ?? 200, result);
        } catch {
          return send(res, 500, { error: 'Could not open or save your local work. Check the files and retry.' });
        }
      }
      if (path === '/api/connection' || path === '/api/permissions') {
        try {
          if (req.method === 'GET' && path === '/api/connection') return send(res, 200, connection(url.searchParams.get('name') ?? 'default'));
          const body = req.method === 'GET' ? {} : await readBody(req, path === '/api/permissions' ? 128 * 1024 : 4096);
          const result = await workspaceRequest(path, body);
          return send(res, result.error ? 400 : 200, result);
        } catch {
          return send(res, 400, { error: 'Could not read the workspace. Check the local files and reload.' });
        }
      }
      if (req.method === 'GET') {
        if (path === '/' || path === '/projects') {
          if (['today', 'machine'].includes(url.searchParams.get('view')) || url.searchParams.has('range')) {
            return send(res, 404, { error: 'Not found.' });
          }
          res.setHeader('Referrer-Policy', 'no-referrer');
          res.setHeader('Content-Security-Policy', "default-src 'self'; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'");
          return send(res, 200, page, 'text/html; charset=utf-8');
        }
        if (path.startsWith('/project-images/')) {
          const imagePath = path.slice('/project-images/'.length);
          const teamImage = /^[a-f0-9]{64}\/[a-f0-9]{64}\/image-[a-f0-9]{64}\/[a-f0-9-]{36}$/.test(imagePath);
          const bytes = imagePath.startsWith('personal/') ? projectImage(imagePath) :
            teamImage ? await workspaceRequest('project-image', { path: imagePath }) : undefined;
          if (!bytes) return send(res, 404, { error: 'Image unavailable.' });
          res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'no-store',
            'X-Content-Type-Options': 'nosniff', 'Cross-Origin-Resource-Policy': 'same-origin' });
          return res.end(bytes);
        }
        if (path.startsWith('/project-media/')) {
          if (await media(path.slice('/project-media/'.length), req.headers.range, res).catch(() => res.headersSent)) return;
          return send(res, 404, { error: 'Media unavailable.' });
        }
        if (!path.endsWith('.html') && assets.has(path)) {
          const type = { '/app.css': 'text/css', '/geist.woff2': 'font/woff2' }[path];
          return send(res, 200, assets.get(path), type ?? 'text/javascript; charset=utf-8');
        }
        if (path === '/api/panel') return send(res, 200, { app: 'oner-panel', repo, panelId, pid: process.pid, revision: startedAt, outdated: outdated() });
        if (path === '/api/state') return send(res, 200, status(repo));
        if (path === '/api/workspace') {
          try {
            const data = workspace(url.searchParams.get('project'), url.searchParams.get('name') ?? 'default', url.searchParams.get('version'));
            return data ? send(res, 200, data) : send(res, 404, { error: 'Project unavailable.' });
          } catch {
            return send(res, 500, { error: 'Could not read the local workspace.' });
          }
        }
        if (path === '/api/local') return send(res, 200, editor.list());
        if (path === '/api/local/file') return send(res, 200, editor.read(url.searchParams.get('path')));
        if (path === '/api/local/versions') return send(res, 200, editor.versions(url.searchParams.get('path')));
        if (path === '/api/local/version') return send(res, 200, editor.version(url.searchParams.get('path'), url.searchParams.get('id')));
        return send(res, 404, { error: 'Not found.' });
      }
      const action = /^\/api\/local\/(save|create|delete|restore)$/.exec(path)?.[1];
      if (action) {
        const body = await readBody(req, 2 * 1024 * 1024);
        if (!body) return send(res, 413, { error: 'Too large.' });
        return send(res, 200, editor[action](body));
      }
      if (path === '/api/config') {
        const body = await readBody(req, 100000);
        if (!body) return send(res, 413, { error: 'Too large.' });
        const { file, text: before, raw } = readConfig(repo);
        const next = merge(raw, body, file);
        const config = validateConfig(next, repo);
        // The old file comes back when the build refuses, so a failed save leaves
        // nothing behind for the hooks to trip over.
        const after = JSON.stringify(next, null, 2) + '\n';
        if (!saveConfig(file, before, after)) return send(res, 409, { error: 'Settings changed while you were saving. Reload and try again.' });
        try {
          const lines = build(repo, config, { auto: false });
          return send(res, 200, { lines, state: status(repo) });
        } catch (err) {
          saveConfig(file, after, before);
          // Agents built before the refusal got the new settings; build them
          // back from the restored file so they match what the page shows.
          try {
            rebuild();
          } catch {}
          throw err;
        }
      }
      return send(res, 404, { error: 'Not found.' });
    } catch (err) {
      if (err instanceof EditorError) return send(res, err.status, { error: err.message, ...err.extra });
      if (err instanceof BuildError || err instanceof SyntaxError) return send(res, 400, { error: err.message });
      return send(res, 500, { error: String(err?.message ?? err) });
    }
  };
}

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

// A server keeps the code it started with, so one left from before an update of this
// checkout stops here instead of serving old modules behind the new page.
async function findRunning() {
  const running = await scan();
  if (!running || running.outdated === false) return running?.port ?? null;
  try {
    process.kill(running.pid);
  } catch (err) {
    if (err.code !== 'ESRCH') throw err;
  }
  for (let i = 0; i < 50 && (await ours(running.port)); i++) await new Promise((resolve) => setTimeout(resolve, 100));
  return null;
}

function announce(port) {
  console.log(`Panel: http://127.0.0.1:${port}/`);
  console.log(`Settings: http://127.0.0.1:${port}/?view=settings`);
}

function listen(port, tries, editor) {
  const server = createServer(handler(port, editor));
  server.once('error', async (err) => {
    // Two starts at once: the one that lost the port leaves the winner to serve.
    if (err.code === 'EADDRINUSE' && (await ours(port))) {
      announce(port);
      process.exit(0);
    }
    if (err.code === 'EADDRINUSE' && tries > 0) return listen(port + 1, tries - 1, editor);
    console.error(`ui: ${err.message}`);
    process.exit(1);
  });
  server.listen(port, '127.0.0.1', () => {
    announce(port);
    try {
      for (const entry of projectSubmissions()) {
        if (entry.state === 'pending') projectSync.kick(entry.scope, entry.team);
      }
    } catch {
      console.error('ui: could not read the Projects outbox');
    }
  });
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

// Finds this checkout's server or starts one that outlives this command, so the mod's
// button can return at once, and any number of presses leave one server.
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
      console.error('ui: the panel did not start. Run node bin/ui.mjs to see why.');
      process.exit(1);
    }
  }
  await open(port);
  announce(port);
  process.exit(0);
}

try {
  assertCheckoutLocation(repo);
} catch (err) {
  console.error(`ui: ${err.message}`);
  process.exit(1);
}
if (openBrowser) {
  await openPanel();
} else {
  const running = await findRunning();
  if (running !== null) {
    announce(running);
    process.exit(0);
  }
  listen(first, PORT_TRIES, createEditor({ repo, rebuild }));
}
