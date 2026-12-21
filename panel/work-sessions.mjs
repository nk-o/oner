// Agents' live work on local records, with the tools and rules of Oner Cloud's work sessions: a
// record shows Working while its session is seen within the TTL and not ended.
import { join } from 'node:path';
import { commit } from './lock.mjs';
import { read, workFolder } from './project-storage.mjs';
import { workspaceRoot } from './workspace.mjs';

export const workTtlMs = 15 * 60 * 1000;

const file = () => join(workFolder(workspaceRoot()), 'work.json');

function load() {
  const raw = read(file());
  const sessions = raw === null ? [] : JSON.parse(raw).sessions;
  if (!Array.isArray(sessions)) throw new Error('Invalid work sessions.');
  return { raw, sessions };
}

const live = (session, now = Date.now()) => !session.endedAt && now - Date.parse(session.seenAt) < workTtlMs;

// Applies `change` to the sessions under the lock and retries when another process wrote first.
export function changeWork(change) {
  for (let tries = 0; tries < 5; tries++) {
    const { raw, sessions } = load();
    const result = change(sessions);
    // Ended and silent sessions only matter for a day; dropping them keeps the file small.
    const kept = sessions.filter(s => Date.now() - Date.parse(s.endedAt ?? s.seenAt) < 24 * 60 * 60 * 1000);
    if (commit([{ file: file(), raw, next: JSON.stringify({ sessions: kept }) }], [file() + '.lock'])) return result;
  }
  throw new Error('Work sessions kept changing. Try again.');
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

const mine = (record, client) => s => s.record === record && (s.client ?? null) === client && live(s);

// The model of the agent client's own live sessions on the record; none when they name different ones.
export function ownWork(record, client) {
  const models = new Set(load().sessions.filter(mine(record, client)).map(s => s.executor));
  return models.size === 1 ? [...models][0] : null;
}

// A write by the agent client that opened a live session on the record keeps that session live.
export function renewWork(record, client) {
  if (!load().sessions.some(mine(record, client))) return;
  changeWork(sessions => {
    const at = new Date().toISOString();
    for (const s of sessions) if (mine(record, client)(s)) s.seenAt = at;
  });
}

export const isLive = live;
