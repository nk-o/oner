// Agents' live work on local records, with the tools and rules of Oner Cloud's work sessions: a
// record shows Working while its session is seen within the TTL and not ended.
import { join } from 'node:path';
import { commit } from './lock.mjs';
import { read, workFolder } from './project-storage.mjs';
import { workspaceRoot } from './workspace.mjs';

export const workTtlMs = 60 * 60 * 1000;

const file = () => join(workFolder(workspaceRoot()), 'work.json');

function load() {
  const raw = read(file());
  const sessions = raw === null ? [] : JSON.parse(raw).sessions;
  if (!Array.isArray(sessions)) throw new Error('Invalid work sessions.');
  return { raw, sessions };
}

const live = (session, now = Date.now()) => !session.endedAt && now - Date.parse(session.seenAt) < workTtlMs;

// Applies `change` to the sessions under the lock and retries when another process wrote first.
function changeWork(change) {
  for (let tries = 0; tries < 5; tries++) {
    const { raw, sessions } = load();
    const result = change(sessions);
    if (commit([saving(raw, sessions)], [file() + '.lock'])) return result;
  }
  throw new Error('Work sessions kept changing. Try again.');
}

// Ended and silent sessions only matter for a day; dropping them keeps the file small.
const saving = (raw, sessions) => ({ file: file(), raw, next: JSON.stringify({
  sessions: sessions.filter(s => Date.now() - Date.parse(s.endedAt ?? s.seenAt) < 24 * 60 * 60 * 1000) }) });

// Opens a session on a record nobody else works on, as a `change` for the caller to commit. A retry
// finds its own session, and a thread that lost its session id starts again over its live one.
export function openWork({ id, record, recordId, client, executor, link }) {
  const { raw, sessions } = load();
  const found = sessions.find(s => s.id === id);
  if (found) return { session: found };
  const others = sessions.filter(s => s.record === record && live(s));
  const held = others.find(s => !link || s.link !== link || (s.client ?? null) !== client);
  if (held) return { held };
  const at = new Date().toISOString();
  for (const s of others) Object.assign(s, { endedAt: at, outcome: 'stopped' });
  const session = { id, record, recordId, client, executor, link, startedAt: at, seenAt: at, endedAt: null, outcome: null };
  return { session, change: saving(raw, [...sessions, session]) };
}

// The session's own call keeps it live, or brings it back after a long silent step, unless it ended or
// another session took the record since.
export function reportWork(id) {
  return changeWork(sessions => {
    const session = sessions.find(s => s.id === id);
    if (!session) return { missing: true };
    if (session.endedAt || takenAfter(sessions, session)) return {};
    session.seenAt = new Date().toISOString();
    return { work: session };
  });
}

const takenAfter = (sessions, session) => sessions.slice(sessions.indexOf(session) + 1).some(s => s.record === session.record);

// Ends a session, as a `change` for the caller to commit. `taken` tells that another one took the record since.
export function closeWork(id, outcome) {
  const { raw, sessions } = load();
  const session = sessions.find(s => s.id === id);
  if (!session || session.endedAt) return { session };
  const taken = takenAfter(sessions, session);
  Object.assign(session, { endedAt: new Date().toISOString(), outcome });
  return { session, taken, change: saving(raw, sessions) };
}

export function answer(session) {
  const on = live(session);
  return { session: session.id, record: session.recordId, executor: session.executor, live: on,
    expiresAt: on ? new Date(Date.parse(session.seenAt) + workTtlMs).toISOString() : null };
}

// Live sessions by record uuid, the latest seen first, in the shape Oner Cloud lists them. A
// damaged work.json only hides Working; it never keeps the records from loading.
export function liveWork(holder) {
  const map = new Map();
  let sessions;
  try { sessions = load().sessions; } catch { return map; }
  for (const s of sessions.filter(s => live(s)).sort((a, b) => b.seenAt.localeCompare(a.seenAt))) {
    if (!map.has(s.record)) map.set(s.record, { executor: s.executor, holder, since: s.startedAt, seenAt: s.seenAt });
  }
  return map;
}

// A write by the agent client that opened a live session on the record keeps that session live.
export function renewWork(record, client) {
  const mine = s => s.record === record && (s.client ?? null) === client && live(s);
  if (!load().sessions.some(mine)) return;
  changeWork(sessions => {
    const at = new Date().toISOString();
    for (const s of sessions) if (mine(s)) s.seenAt = at;
  });
}
