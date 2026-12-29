// Who may use the local server. Loopback keeps other computers out, but every account on this one
// can open the port, so a browser needs a pass signed with a key that only this account can read.
// `oner` opens the server with a link that works once and is exchanged for a cookie. A link never
// goes into the arguments of a command, which `ps` shows to every account.
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { linkSync, lstatSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { onerHome } from './workspace.mjs';

const LINK_SECONDS = 10 * 60;
const DAY = 24 * 60 * 60;
const COOKIE_SECONDS = 30 * DAY;

function readKey() {
  const file = join(onerHome(), 'server.key');
  // A key others could read may be known to them, so a new one replaces it.
  if (lstatSync(file, { throwIfNoEntry: false })?.mode & 0o077) rmSync(file);
  try {
    return readFileSync(file);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  mkdirSync(onerHome(), { recursive: true, mode: 0o700 });
  const draft = `${file}.${process.pid}.tmp`;
  writeFileSync(draft, randomBytes(32).toString('base64url'), { mode: 0o600 });
  try {
    // Unlike a rename, a link never replaces the key that another start has just made.
    linkSync(draft, file);
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
  } finally {
    rmSync(draft, { force: true });
  }
  return readFileSync(file);
}

let key;
const sign = text => createHmac('sha256', key ??= readKey()).update(text).digest('base64url');

function signed(text, signature) {
  const [expected, given] = [sign(text), signature].map(value => Buffer.from(String(value)));
  return expected.length === given.length && timingSafeEqual(expected, given);
}

// A pass reads `<expires>.<random>.<signature>`; the signature covers what the pass is for.
const now = () => Math.floor(Date.now() / 1000);
function pass(purpose, seconds) {
  const body = `${now() + seconds}.${randomBytes(16).toString('base64url')}`;
  return `${body}.${sign(`${purpose}.${body}`)}`;
}
function secondsLeft(purpose, value) {
  const at = value.lastIndexOf('.');
  const body = value.slice(0, at);
  return signed(`${purpose}.${body}`, value.slice(at + 1)) ? parseInt(body) - now() : 0;
}

// Browsers send a cookie to every port of 127.0.0.1, so another account that holds a port can collect
// one, for example from a tab left open while Oner restarts. Linux names the account behind each
// connection, and a pass counts only from this account, or from root, which forwards ports for WSL
// and containers. macOS does not tell, so there a collected cookie works, as it does in Jupyter.
const accounts = new WeakMap();
function otherAccount(socket) {
  if (process.platform !== 'linux') return false;
  if (!accounts.has(socket)) accounts.set(socket, readOtherAccount(socket));
  return accounts.get(socket);
}
function connections(protocol) {
  try {
    return readFileSync('/proc/net/' + protocol, 'utf8').split('\n');
  } catch {
    return [];
  }
}
function readOtherAccount({ remoteAddress, remotePort, localPort }) {
  const end = (address, port) => Buffer.from(address.split('.')).reverse().toString('hex').toUpperCase() + ':' + port.toString(16).toUpperCase().padStart(4, '0');
  const [from, to] = [end(remoteAddress, remotePort), end('127.0.0.1', localPort)];
  // The list is not read in one piece, so a connection can be missing from it once.
  for (let tries = 0; tries < 3; tries++) {
    const rows = ['tcp', 'tcp6'].flatMap(connections);
    if (!rows.length) return false;
    const row = rows.map(line => line.trim().split(/\s+/)).find(([, local, remote]) => local?.endsWith(from) && remote.endsWith(to));
    if (row) return ![0, process.getuid()].includes(Number(row[7]));
  }
  return true;
}

/** An address that lets one browser in to the server `pid`, once. */
export const link = ({ port, pid }) => `http://127.0.0.1:${port}/?key=${pass(`link:${port}.${pid}`, LINK_SECONDS)}`;

const used = new Set();
export function useLink(port, { socket }, value) {
  if (used.has(value) || secondsLeft(`link:${port}.${process.pid}`, value) <= 0 || otherAccount(socket)) return false;
  used.add(value);
  return true;
}

// The name tells apart servers with other keys, whose cookies the browser sends here too.
const cookieName = () => `oner-${sign('cookie').slice(0, 8)}`;
export const cookie = () => ({ name: cookieName(), value: pass('cookie', COOKIE_SECONDS) });
export function cookieHeader() {
  const { name, value } = cookie();
  return `${name}=${value}; Path=/; Max-Age=${COOKIE_SECONDS}; HttpOnly; SameSite=Lax`;
}

/** Whether the request carries this account's cookie, and whether it is time to send a newer one. */
export function admitted(req) {
  const start = cookieName() + '=';
  const value = req.headers.cookie?.split('; ').find(pair => pair.startsWith(start))?.slice(start.length);
  const left = value ? secondsLeft('cookie', value) : 0;
  const ok = left > 0 && !otherAccount(req.socket);
  return { ok, renew: ok && left < COOKIE_SECONDS - DAY };
}

// Another account can hold the port and answer as Oner. Only this account's server can sign `nonce`,
// and the port in the signature keeps an answer from being passed on from another port.
const claim = ({ port, pid }, nonce) => `server:${port}.${pid}.${nonce}`;
export const proof = (server, nonce) => sign(claim(server, nonce));
export const proves = (server, nonce, value) => signed(claim(server, nonce), value);

// An open page outlives the server, and whatever listens on the port next answers it. The page comes
// with a key of its own, the same after a restart on this port, and asks for a proof made with it.
export const pageKey = port => sign(`page:${port}`);
export const pageProof = (port, nonce) => createHmac('sha256', pageKey(port)).update(nonce).digest('hex');

// A page that is not let in gets no key, only the hash of an answer that its server gives once it is.
export const letIn = (port, id) => sign(`let-in:${port}.${id}`);
export function wait(port) {
  const id = randomBytes(16).toString('base64url');
  return { id, hash: createHash('sha256').update(letIn(port, id)).digest('hex') };
}
