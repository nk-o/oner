// The signed-in member's connection to Oner Cloud: the session under ~/.oner/cloud, OAuth
// sign-in with PKCE through a loopback redirect, and the API client that team data goes through.
// Without a session nothing here touches the network.
//
// Callers that cannot await use `callSync`, which runs the request in a child process.
import { spawn, spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { commit } from './lock.mjs';
import { read } from './project-storage.mjs';
import { onerHome } from './workspace.mjs';

export class CloudRefusal extends Error {
  constructor(message, { status, code, details } = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

const REQUEST_MS = 20_000;
const LOGIN_MS = 5 * 60_000;
const onerCloudDir = () => join(onerHome(), 'cloud');
const sessionFile = () => join(onerCloudDir(), 'session.json');

export const cloudUrl = () => (process.env.ONER_CLOUD_URL || 'https://app.oner.so').replace(/\/+$/, '');

// The OAuth endpoints live on the agents' host, mcp.oner.so for the hosted cloud.
const authUrl = () => (process.env.ONER_CLOUD_AUTH_URL || cloudUrl().replace('//app.', '//mcp.')).replace(/\/+$/, '');

function readSession(text = read(sessionFile())) {
  if (text === null) return null;
  try {
    return JSON.parse(text);
  } catch {
    throw new CloudRefusal('The Oner Cloud session file is unreadable. Run `oner login` to sign in again.', { code: 'session_expired' });
  }
}

// A sign-in or sign-out can finish during a refresh. Only that same grant may receive the result.
function writeSession(session, raw) {
  const file = sessionFile();
  const next = session && `${JSON.stringify(session, null, 2)}\n`;
  return commit([{ file, raw, next }], [`${file}.write`]);
}

function replaceSession(session, replacing) {
  for (let tries = 0; tries < 5; tries++) {
    const raw = read(sessionFile());
    const previous = session && !replacing ? null : readSession(raw);
    if (replacing && previous?.clientId !== replacing) throw signInAgain();
    if (writeSession(session, raw)) return previous;
  }
  throw new CloudRefusal('The Oner Cloud session kept changing. Try again.');
}

export const signedIn = () => Boolean(readSession());
export const signedInMember = () => readSession()?.member ?? null;

// `signed_out`, `expired` (sign in again) or `signed_in`, read from the file alone.
export function sessionStatus() {
  let session;
  try {
    session = readSession();
  } catch {
    return 'expired';
  }
  if (!session) return 'signed_out';
  return session.expired || !session.accessToken || session.baseUrl !== cloudUrl() ? 'expired' : 'signed_in';
}

// The local app registers once per sign-in. Token refreshes keep that registration.
export const signedInClient = () => sessionStatus() === 'signed_in' ? readSession()?.clientId : undefined;

const signInAgain = () => new CloudRefusal('Your Oner Cloud session expired. Run `oner login` to sign in again.', { code: 'session_expired' });

const unreachable = (error) => new CloudRefusal(`Oner Cloud is not reachable (${error.cause?.code ?? error.message}). Team data needs a connection.`, { code: 'offline' });

async function send(url, init, timeoutMs = REQUEST_MS) {
  let response, text;
  try {
    response = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
    text = await response.text();
  } catch (error) {
    throw unreachable(error);
  }
  let body = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = null;
  }
  return { response, body };
}

async function discover() {
  const { response, body } = await send(`${authUrl()}/.well-known/oauth-authorization-server`);
  if (!response.ok || !body?.token_endpoint) throw new CloudRefusal('Oner Cloud did not describe how to sign in.');
  return body;
}

async function tokens(endpoint, params) {
  const { response, body } = await send(endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(params),
  });
  if (!response.ok || !body?.access_token) {
    throw new CloudRefusal(body?.error_description ?? body?.error ?? 'Sign-in was refused.', { status: response.status, code: body?.error ?? 'oauth' });
  }
  return {
    accessToken: body.access_token,
    refreshToken: body.refresh_token,
    expiresAt: new Date(Date.now() + (body.expires_in ?? 3600) * 1000).toISOString(),
  };
}

// Two processes refreshing at once would spend one refresh token twice, which ends the grant. A
// refresh sends two requests, so a lock held longer was left by a process that died.
const HELD_MS = 2 * REQUEST_MS + 5_000;
async function refreshed(stale) {
  const lock = `${sessionFile()}.lock`;
  mkdirSync(dirname(lock), { recursive: true, mode: 0o700 });
  for (const start = Date.now(); ;) {
    try {
      mkdirSync(lock);
      break;
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      if (Date.now() - (statSync(lock, { throwIfNoEntry: false })?.mtimeMs ?? Date.now()) > HELD_MS) rmSync(lock, { recursive: true, force: true });
      else await new Promise((done) => setTimeout(done, 100));
      if (Date.now() - start > HELD_MS + 5_000) throw new CloudRefusal('Another Oner process is refreshing the sign-in. Retry.');
    }
  }
  try {
    const raw = read(sessionFile());
    const current = readSession(raw);
    if (!current?.accessToken || current.clientId !== stale.clientId || current.member?.id !== stale.member?.id || current.baseUrl !== stale.baseUrl) throw signInAgain();
    if (current.accessToken !== stale.accessToken) return current;
    const { token_endpoint: endpoint } = await discover();
    let next;
    try {
      next = await tokens(endpoint, { grant_type: 'refresh_token', refresh_token: current.refreshToken, client_id: current.clientId });
    } catch (error) {
      if (error.code !== 'invalid_grant') throw error;
      writeSession({ ...current, accessToken: null, refreshToken: null, expired: true }, raw);
      throw signInAgain();
    }
    const session = { ...current, ...next };
    if (!writeSession(session, raw)) {
      void endGrant(session).catch(() => {});
      throw signInAgain();
    }
    return session;
  } finally {
    rmSync(lock, { recursive: true, force: true });
  }
}

async function usable(member) {
  let session = readSession();
  if (!session) throw new CloudRefusal('Sign in to Oner Cloud with `oner login` to use team data.', { code: 'signed_out' });
  if (session.expired || !session.accessToken) throw signInAgain();
  if (member && session.member?.id !== member) throw new CloudRefusal('Another Oner Cloud account signed in meanwhile. Reload the page.', { status: 403 });
  if (session.baseUrl !== cloudUrl()) throw new CloudRefusal(`This session belongs to ${session.baseUrl}. Run \`oner login\` for ${cloudUrl()}.`, { code: 'session_expired' });
  if (Date.parse(session.expiresAt) - Date.now() < 60_000) session = await refreshed(session);
  return session;
}

// One API call as the signed-in member. `body` is JSON; a GET carries `query`. `held` keeps the last
// answer with its tag, so one that has not changed is not sent again. With `member`, an id, nothing
// is sent once another account signed in.
export async function api(method, path, { query, body, headers, timeoutMs, held, member } = {}) {
  const url = new URL(cloudUrl() + path);
  for (const [key, value] of Object.entries(query ?? {})) if (value !== undefined) url.searchParams.set(key, value);
  for (let retry = 0; ; retry += 1) {
    const session = await usable(member);
    const of = `${session.member?.id} ${url}`, last = held?.of === of ? { ...held } : undefined;
    const { response, body: data } = await send(url, {
      method,
      headers: { ...headers, ...(last && { 'if-none-match': last.tag }), authorization: `Bearer ${session.accessToken}`, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    }, timeoutMs);
    if (response.status === 401 && data?.error?.code === 'invalid_token' && retry === 0) {
      // The access token was rejected early. One refresh, then the session is over.
      await refreshed(session);
      continue;
    }
    if (response.status === 401) throw signInAgain();
    if (response.status === 304 && last) return last.data;
    if (!response.ok) {
      const error = typeof data?.error === 'string' ? { message: data.error, code: data.reason } : data?.error ?? {};
      throw new CloudRefusal(error.message ?? `Oner Cloud answered ${response.status}.`, { status: response.status, code: error.code, details: error.details });
    }
    if (held) Object.assign(held, { of: response.headers.has('etag') ? of : undefined, tag: response.headers.get('etag'), data });
    return data;
  }
}

// A file request as the signed-in member, such as an upload or a download under /files. The
// response comes back unread. With `stream`, the timeout ends once the headers arrive, so a
// download runs as long as it takes; otherwise it also covers reading the body.
export async function fileRequest(method, path, { headers = {}, body, timeoutMs = REQUEST_MS, stream = false, member } = {}) {
  for (let retry = 0; ; retry += 1) {
    const session = await usable(member);
    const abort = new AbortController();
    const timer = stream && setTimeout(() => abort.abort(new Error('timed out')), timeoutMs);
    let response;
    try {
      response = await fetch(cloudUrl() + path, {
        method, body, headers: { ...headers, authorization: `Bearer ${session.accessToken}` },
        signal: stream ? abort.signal : AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      throw unreachable(error);
    } finally {
      clearTimeout(timer);
    }
    if (response.status !== 401) return response;
    const data = await response.json().catch(() => null);
    if (data?.error?.code === 'invalid_token' && retry === 0) {
      await refreshed(session);
      continue;
    }
    throw signInAgain();
  }
}

// The same call for code that cannot await: a child process carries it.
function callSync(method, path, options = {}) {
  const run = spawnSync(process.execPath, [fileURLToPath(import.meta.url), '--request'], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
    input: JSON.stringify({ method, path, ...options }),
    encoding: 'utf8',
    timeout: REQUEST_MS * 8,
    maxBuffer: 64 * 1024 * 1024,
  });
  if (run.error) throw new CloudRefusal(`Could not reach Oner Cloud: ${run.error.message}`, { code: 'offline' });
  let result;
  try {
    result = JSON.parse(run.stdout);
  } catch {
    throw new CloudRefusal(run.stderr.trim() || 'Oner Cloud gave no answer.');
  }
  if (result.error) throw new CloudRefusal(result.error.message, result.error);
  return result.data;
}

export const get = (path, query) => callSync('GET', path, { query });
export const post = (path, body) => callSync('POST', path, { body });
export const patch = (path, body) => callSync('PATCH', path, { body });

const base64url = (buffer) => buffer.toString('base64url');

function openBrowser(url) {
  const [command, ...args] = process.platform === 'darwin' ? ['open', url] : process.platform === 'win32' ? ['cmd', '/c', 'start', '', url] : ['xdg-open', url];
  try {
    spawn(command, args, { stdio: 'ignore', detached: true }).on('error', () => {}).unref();
  } catch {
    // The address is printed too.
  }
}

// OAuth 2.1 authorization code with PKCE; the browser returns to a loopback address.
export async function login({ open = openBrowser, log = (line) => process.stderr.write(`${line}\n`) } = {}) {
  const replacing = signedInClient();
  const meta = await discover();
  const verifier = base64url(randomBytes(32));
  const state = base64url(randomBytes(16));
  const server = createServer();
  await new Promise((done, fail) => server.once('error', fail).listen(0, '127.0.0.1', done));
  const redirectUri = `http://127.0.0.1:${server.address().port}/callback`;
  let finish, grant;
  try {
    const { response, body } = await send(meta.registration_endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ client_name: 'Oner', redirect_uris: [redirectUri] }),
    });
    if (!response.ok || !body?.client_id) throw new CloudRefusal(body?.error_description ?? 'Oner Cloud refused to register this app.');
    const target = new URL(meta.authorization_endpoint);
    for (const [key, value] of Object.entries({
      response_type: 'code', client_id: body.client_id, redirect_uri: redirectUri, state, scope: 'chats',
      code_challenge: base64url(createHash('sha256').update(verifier).digest()), code_challenge_method: 'S256',
    })) target.searchParams.set(key, value);
    const arrival = new Promise((done, fail) => {
      const timer = setTimeout(() => fail(new CloudRefusal('Sign-in timed out. Run `oner login` again.')), LOGIN_MS);
      server.on('request', (request, reply) => {
        const url = new URL(request.url, redirectUri);
        if (finish || url.pathname !== '/callback') return reply.writeHead(404).end();
        const page = (text) => reply.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' }).end(text);
        clearTimeout(timer);
        if (url.searchParams.get('state') !== state) {
          page('Sign-in was not started here. Run `oner login` again.');
          return fail(new CloudRefusal('The sign-in answer did not match this request. Run `oner login` again.'));
        }
        if (url.searchParams.get('error')) {
          page('Sign-in was declined. You can close this tab.');
          return fail(new CloudRefusal('Sign-in was declined in the browser.'));
        }
        finish = page;
        done(url.searchParams.get('code'));
      });
    });
    log(`Open this address to sign in to Oner Cloud:\n${target}`);
    open(target.toString());
    const code = await arrival;
    const issued = await tokens(meta.token_endpoint, {
      grant_type: 'authorization_code', code, code_verifier: verifier, client_id: body.client_id, redirect_uri: redirectUri,
    });
    grant = { baseUrl: cloudUrl(), clientId: body.client_id, ...issued };
    const { response: answer, body: me } = await send(`${cloudUrl()}/api/me`, { headers: { authorization: `Bearer ${issued.accessToken}` } });
    if (!answer.ok || !me?.id) throw new CloudRefusal(me?.error?.message ?? `Oner Cloud answered ${answer.status}.`, { status: answer.status, code: me?.error?.code });
    const previous = replaceSession({ ...grant, member: { id: me.id, name: me.name, email: me.email } }, replacing);
    if (previous?.refreshToken) void endGrant(previous).catch(() => {});
    finish('Signed in to Oner. You can close this tab.');
    return me;
  } catch (error) {
    if (grant?.refreshToken) void endGrant(grant).catch(() => {});
    finish?.('Sign-in did not finish. Return to Oner to try again.');
    throw error;
  } finally {
    server.close();
    server.closeAllConnections?.();
  }
}

// This computer forgets the session at once; Oner Cloud ends it too when it can be reached.
export function logout() {
  const session = replaceSession(null);
  if (session?.refreshToken && session.baseUrl === cloudUrl()) void endGrant(session).catch(() => {});
  return Boolean(session);
}

async function endGrant({ refreshToken, clientId }) {
  const { response, body } = await send(`${authUrl()}/.well-known/oauth-authorization-server`, {}, 5_000);
  // An older Oner Cloud has no such address; the session there runs out by itself.
  if (response.ok && body?.revocation_endpoint) {
    await send(body.revocation_endpoint, { method: 'POST', body: new URLSearchParams({ token: refreshToken, client_id: clientId }) }, 5_000);
  }
}

export async function cli(command) {
  try {
    if (command === '--request') {
      const { method, path, ...options } = JSON.parse(readFileSync(0, 'utf8'));
      try {
        process.stdout.write(JSON.stringify({ data: await api(method, path, options) }));
      } catch (error) {
        if (!(error instanceof CloudRefusal)) throw error;
        process.stdout.write(JSON.stringify({ error: { message: error.message, status: error.status, code: error.code, details: error.details } }));
      }
    } else if (command === 'login') {
      const me = await login();
      console.log(`Signed in to Oner Cloud as ${me.name} (${me.email}).`);
    } else if (command === 'logout') {
      console.log(logout() ? 'Signed out of Oner Cloud. Team data is no longer read; personal data stays on this computer.' : 'Not signed in.');
    } else {
      console.error('Usage: oner login | oner logout');
      process.exitCode = 2;
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = error instanceof CloudRefusal ? 2 : 1;
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await cli(process.argv[2]);
