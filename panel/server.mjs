// The Oner app's local server: serves ui/ on 127.0.0.1 with personal projects from this computer
// and team projects from Oner Cloud. Local only: it binds to loopback, checks the Host header
// against DNS rebinding, answers only a browser this account let in (access.mjs), and a write must
// carry the token the page was served with, so another site open in the browser cannot post. The
// CLI (bin/ui.mjs) and the desktop app both start it.
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { createServer } from 'node:http';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { admitted, cookieHeader, letIn, pageKey, pageProof, proof, useLink, wait } from './access.mjs';
import { askAgent, installedAgents } from './agent.mjs';
import { ampRun, ampSignedIn } from './amp.mjs';
import { cloudUrl, signedInMember } from './cloud.mjs';
import { accountRefusal, cloudAction, cloudComments, cloudFile, cloudProjects, cloudRecord, cloudScope, cloudStatus, cloudTalk, cloudUpload, cloudWorkspace, cloudWrite } from './cloud-projects.mjs';
import { moveProject } from './cloud-move.mjs';
import { imageAction, keepAvatar, privateImageRevision, projectImage, unsentAvatar } from './project-images.mjs';
import { maxUpload } from './project-media.mjs';
import { followAccount, media, projects, uploadProjectMedia } from './projects.mjs';
import { workspace, workspaceOverride } from './workspace.mjs';
import { isPage as isPagePath } from '../ui/project-model.mjs';

export const repo = realpathSync(join(dirname(fileURLToPath(import.meta.url)), '..'));
// Drafts in the browser are kept under this ID; ONER_CONFIG stays in it so existing drafts still match.
export const panelId = createHash('sha256').update(JSON.stringify([repo, homedir(), process.env.ONER_CONFIG, workspaceOverride()])).digest('hex');
const token = randomBytes(16).toString('hex');
// Keep the assets and the loaded API on the same revision until the next launch.
const asset = path => readFileSync(join(repo, 'ui', path));
const assets = new Map(['/index.html', '/app.js', '/markdown.js', '/app.css', '/geist.woff2', '/icon.svg'].map(path => [path, asset(path)]));
// A browser may still hold /app.js of another server that had this port before, so the page takes its files from a
// folder with a new name at each start.
const folder = '/' + randomBytes(16).toString('hex');
const page = assets.get('/index.html').toString().replace('"/app.js"', `"${folder}/app.js"`).replace('"/app.css"', `"${folder}/app.css"`)
  .replaceAll('__TOKEN__', token).replace('__PANEL_PID__', String(process.pid)).replaceAll('__DRAFT_PROFILE__', panelId);
const locked = readFileSync(join(repo, 'panel', 'locked.html'), 'utf8');

// The packaged desktop app is no checkout, and on macOS without developer tools git opens an install dialog.
const checkout = existsSync(join(repo, '.git'));
function revision() {
  if (!checkout) return null;
  try {
    const env = { ...process.env };
    for (const key of ['GIT_DIR', 'GIT_COMMON_DIR', 'GIT_WORK_TREE']) delete env[key];
    return execFileSync('git', ['-C', repo, 'rev-parse', 'HEAD'], { env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return null;
  }
}
const startedAt = revision();

// A server started before this checkout was updated serves old modules, so the page asks to restart.
function outdated() {
  try {
    const current = revision();
    return (current !== null && current !== startedAt) || [...assets].some(([path, data]) => !asset(path).equals(data));
  } catch {
    return true;
  }
}

function send(res, code, body, type = 'application/json') {
  res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  res.end(type === 'application/json' ? JSON.stringify(body) : body);
}

// The page names the copy it holds, so an answer that is still the same costs neither the transfer nor reading it.
// The browser may keep the interface on disk, but never an answer, which holds team data.
function sendTagged(req, res, body, type, cache = 'no-store') {
  const tag = '"' + createHash('sha256').update(body).digest('base64url') + '"';
  const headers = { 'Cache-Control': cache, ETag: tag, 'X-Content-Type-Options': 'nosniff' };
  if (req.headers['if-none-match'] === tag) return res.writeHead(304, headers).end();
  res.writeHead(200, { ...headers, 'Content-Type': type }).end(body);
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

// A team change goes to Oner Cloud. The person's own name and avatar then change on this computer too.
async function teamWrite(body) {
  const result = await cloudWrite(body);
  if (result.error) return result;
  if (body.action === 'me') projects({ action: 'me', operation: randomUUID(), name: result.name });
  if (body.action === 'avatar') keepAvatar(body.image);
  return result;
}

// This computer takes the name of the signed-in account, and a picture set here before the account had one becomes the
// account's. True when the account got one. A failure leaves the page as it is, and the next read tries again.
async function joinAccount(account) {
  try {
    const was = signedInMember()?.name;
    // By now another member may have the name the account had.
    followAccount(account.writer, account.people.includes(was) ? undefined : was);
    const avatar = unsentAvatar();
    if (!avatar) return false;
    const send = !Object.hasOwn(account.avatars, account.writer);
    if (send && (await cloudWrite({ action: 'avatar', image: avatar, team: account.version })).error) return false;
    keepAvatar(avatar);
    return send;
  } catch (error) {
    console.error(error);
    return false;
  }
}

// This person's threads and the records their agents work on, while Amp on this computer runs them: Oner Cloud has no
// access token of theirs. With one it runs them itself, also for the phone.
let inAmp;

// Personal data from this computer and team data from Oner Cloud, in one snapshot for the page.
async function snapshot(params) {
  const shared = params.get('scope') === cloudScope() ? params.get('item') : undefined;
  const query = { item: shared, map: params.get('map') };
  let cloud = await cloudProjects(query);
  const account = Object.values(cloud.workspaces ?? {}).find(workspace => workspace.writer);
  if (account && await joinAccount(account)) cloud = await cloudProjects(query);
  const here = cloud.amp === null && cloud.threads && ampSignedIn();
  // An outage keeps them, as it keeps the page.
  if (!cloud.unavailable) inAmp = here ? { team: account?.version, threads: { ...cloud.threads }, working: cloud.items.filter(item => item.working && item.working.holder === account?.writer).map(item => item.uuid) } : undefined;
  const personal = projects();
  const { aliases, ...rest } = personal;
  const items = [...personal.items, ...(cloud.items ?? [])];
  return {
    ...rest, agents: installedAgents(), amp: here ? cloud.threads : cloud.amp, ...(here && { ampHere: true }), next: [...(cloud.next ?? []), ...personal.next], notes: [...(cloud.notes ?? []), ...personal.notes],
    imageRevision: privateImageRevision(), projects: [...personal.projects, ...(cloud.projects ?? [])], proposals: cloud.proposals, settled: cloud.settled,
    groups: [...personal.groups, ...(cloud.groups ?? [])], order: { ...cloud.order, ...personal.order }, teamOrder: cloud.teamOrder, items, projectAliases: aliases,
    workspaces: cloud.workspaces ?? {}, cloud: cloud.status, cloudUrl: cloudUrl(), cloudUnavailable: cloud.unavailable, warning: [personal.warning, cloud.warning].filter(Boolean).join(' ') || undefined,
  };
}

// Oner has no service worker, so one asked for here was left by another server on this port. This one replaces it and
// leaves, and opens a link of `oner` anew; other pages may hold something typed.
const leave = `oninstall = () => skipWaiting();
onactivate = event => event.waitUntil(registration.unregister().then(() => clients.matchAll({ type: 'window' })).then(all => Promise.all(all.filter(one => new URL(one.url).searchParams.has('key')).map(one => one.navigate(one.url)))));`;

// What people say to each other and to their agents goes to Oner Cloud as it is.
const talks = new Set(['/api/chats', '/api/runs']);

function handler(port) {
  const hosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`]);
  return async (req, res) => {
    if (!hosts.has(req.headers.host)) return send(res, 403, { error: 'Unknown host.' });
    if (req.headers['service-worker'] === 'script') {
      res.setHeader('Service-Worker-Allowed', '/');
      return send(res, 200, leave, 'text/javascript');
    }
    try {
      const url = new URL(req.url, `http://${req.headers.host}`);
      const path = url.pathname.replace(/^\/[0-9a-f]{32}(?=\/(?:app\.js|markdown\.js|app\.css)$)/, '');
      const isPage = req.method === 'GET' && isPagePath(path);
      const { ok, renew } = admitted(req);
      if (renew) res.setHeader('Set-Cookie', cookieHeader());
      if (isPage && url.searchParams.has('key')) {
        if (!ok && useLink(port, req, url.searchParams.get('key'))) res.setHeader('Set-Cookie', cookieHeader());
        url.searchParams.delete('key');
        // The same for its pages.
        return res.writeHead(303, { Location: path + url.search, 'Cache-Control': 'no-store', 'Clear-Site-Data': '"cache"', 'Referrer-Policy': 'no-referrer' }).end();
      }
      if (path === '/api/proof' && url.searchParams.has('nonce')) return send(res, 200, { proof: pageProof(port, url.searchParams.get('nonce')) });
      // The files of the interface are public, and /api/panel tells `oner` which server this is.
      if (!ok && path !== '/api/panel' && !(assets.has(path) && !path.endsWith('.html'))) {
        if (!isPage) return send(res, 401, { error: 'Run oner in a terminal to open Oner in this browser again.' });
        // Links open 127.0.0.1, and a browser keeps the cookie of localhost apart.
        if (req.headers.host.startsWith('localhost')) return res.writeHead(303, { Location: `http://127.0.0.1:${port}${path}${url.search}`, 'Cache-Control': 'no-store' }).end();
        res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'");
        const { id, hash } = wait(port);
        return send(res, 401, locked.replace('__WAIT__', id).replace('__HASH__', hash), 'text/html; charset=utf-8');
      }
      if ((talks.has(path) || path === '/api/projects' && req.headers['x-profile'] !== undefined) && req.headers['x-profile'] !== panelId) {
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
        const binding = Object.fromEntries(url.searchParams);
        const type = req.headers['content-type'];
        try {
          const { status, ...result } = binding.team ? await cloudUpload(type, bytes, binding.team) : uploadProjectMedia(binding, type, bytes);
          return send(res, status ?? 200, result);
        } catch (error) {
          console.error(error);
          return send(res, 500, { error: 'Could not save your file locally. Check the files and retry.' });
        }
      }
      if (path === '/api/projects') {
        const body = req.method === 'POST' ? await readBody(req, 2 * 1024 * 1024) : undefined;
        if (body === null) return send(res, 413, { error: 'Edit exceeds 2 MB.' });
        if (!body && url.searchParams.has('record')) {
          const item = [null, cloudScope()].includes(url.searchParams.get('scope')) ? await cloudRecord(url.searchParams.get('record')) : undefined;
          return item ? send(res, 200, { item }) : send(res, 404, { error: 'Item unavailable.' });
        }
        if (!body && url.searchParams.has('comments')) {
          const { status, ...talk } = await cloudComments();
          return status ? send(res, status, talk) : sendTagged(req, res, JSON.stringify(talk), 'application/json');
        }
        if (imageAction(body?.action) && req.headers['x-profile'] !== panelId) {
          return send(res, 409, { error: 'Reload the original Projects panel before saving an image.' });
        }
        let result;
        try {
          result = !body ? url.searchParams.has('images') ? { imageRevision: privateImageRevision() } : await snapshot(url.searchParams) : body.action === 'move' ? await moveProject(body) : Object.hasOwn(body, 'team') ? await teamWrite(body) : projects(body);
        } catch (error) {
          console.error(error);
          return send(res, 500, { error: 'Could not open or save your local work. Check the files and retry.' });
        }
        if (!body && !url.searchParams.has('images')) return sendTagged(req, res, JSON.stringify(result), 'application/json');
        return send(res, result.status ?? 200, result);
      }
      if (talks.has(path) && req.method === 'POST') {
        const body = await readBody(req, 1_000_000);
        if (body === null) return send(res, 413, { error: 'Message exceeds 1 MB.' });
        const { team } = body, cloud = (action, more) => cloudTalk(path, { team, action, ...more });
        const result = path === '/api/runs' && inAmp?.team === team && team ? accountRefusal(body) ?? await ampRun(body, cloud, inAmp) : await cloudTalk(path, body);
        return send(res, result.status ?? 200, result);
      }
      if (path === '/api/agent' && req.method === 'POST') {
        const body = await readBody(req, 64 * 1024);
        if (body === null) return send(res, 413, { error: 'Too large.' });
        // Closing the page or cancelling the request stops the agent.
        const stop = new AbortController();
        res.on('close', () => stop.abort());
        const { status, ...result } = await askAgent(body, await snapshot(new URLSearchParams()), stop.signal);
        return send(res, status ?? 200, result);
      }
      if (path === '/api/cloud') {
        if (req.method === 'GET') return send(res, 200, cloudStatus());
        const body = await readBody(req, 4096);
        if (body === null) return send(res, 413, { error: 'Too large.' });
        const result = await cloudAction(body);
        return send(res, result.error ? 400 : 200, result);
      }
      if (req.method === 'GET') {
        if (isPage) {
          if (['today', 'machine'].includes(url.searchParams.get('view')) || url.searchParams.has('range')) {
            return send(res, 404, { error: 'Not found.' });
          }
          res.setHeader('Referrer-Policy', 'no-referrer');
          res.setHeader('Content-Security-Policy', "default-src 'self'; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'");
          return send(res, 200, page.replace('__SERVER_KEY__', pageKey(port)), 'text/html; charset=utf-8');
        }
        if (path.startsWith('/project-images/')) {
          const bytes = projectImage(path.slice('/project-images/'.length));
          if (!bytes) return send(res, 404, { error: 'Image unavailable.' });
          res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'no-store',
            'X-Content-Type-Options': 'nosniff', 'Cross-Origin-Resource-Policy': 'same-origin' });
          return res.end(bytes);
        }
        const personal = /^\/project-media\/personal\/([^/]+)$/.exec(path)?.[1];
        const team = /^\/project-media\/team\/([a-f0-9]{64})\/([^/]+)$/.exec(path);
        const cloud = /^\/cloud-files\/([^/]+)$/.exec(path)?.[1] ?? (team?.[1] === cloudScope() ? team[2] : undefined);
        if (personal || cloud || path.startsWith('/project-media/')) {
          const served = personal ? media(personal, req.headers.range, res) : cloud ? cloudFile(cloud, req.headers.range, res) : false;
          if (await Promise.resolve(served).catch(() => res.headersSent)) return;
          return send(res, 404, { error: 'Media unavailable.' });
        }
        if (!path.endsWith('.html') && assets.has(path)) {
          const type = { '/app.css': 'text/css', '/geist.woff2': 'font/woff2', '/icon.svg': 'image/svg+xml' }[path];
          return sendTagged(req, res, assets.get(path), type ?? 'text/javascript; charset=utf-8', 'no-cache');
        }
        if (path === '/api/proof') return send(res, 200, { proof: letIn(port, url.searchParams.get('wait')) });
        if (path === '/api/panel') {
          const nonce = url.searchParams.get('nonce');
          // A launcher from before the cookie asks without a nonce and would open an address without a link, so it is told to replace this server.
          return send(res, 200, { app: 'oner-panel', repo, panelId, pid: process.pid, revision: startedAt, outdated: (!ok && !nonce) || outdated(), ...(nonce && { proof: proof({ port, pid: process.pid }, nonce) }) });
        }
        if (path === '/api/workspace') {
          try {
            const project = url.searchParams.get('project');
            if (project) {
              const details = await cloudWorkspace(project);
              return details ? send(res, 200, details) : send(res, 404, { error: 'Project unavailable.' });
            }
            return send(res, 200, workspace());
          } catch (error) {
            console.error(error);
            return send(res, 500, { error: 'Could not read the local workspace.' });
          }
        }
        return send(res, 404, { error: 'Not found.' });
      }
      return send(res, 404, { error: 'Not found.' });
    } catch (err) {
      if (err instanceof SyntaxError) return send(res, 400, { error: err.message });
      return send(res, 500, { error: String(err?.message ?? err) });
    }
  };
}

// Listens on the first free port from `port`, trying `tries` more. Resolves with the port taken.
export function serve(port, tries = 20) {
  return new Promise((resolve, reject) => {
    const server = createServer(handler(port));
    server.once('error', (err) => {
      if (err.code === 'EADDRINUSE' && tries > 0) resolve(serve(port + 1, tries - 1));
      else reject(err);
    });
    server.listen(port, '127.0.0.1', () => resolve({ port, server }));
  });
}
