import { signedInClient, signedInMember } from '../panel/cloud.mjs';
import { accountVersion, cloudTalk } from '../panel/cloud-projects.mjs';

// One observer for the whole app, even with all the Mac windows closed. Incoming ids increase
// across feeds. The unread count alone can stay the same when another device reads a message.
export function chatNotifications({ badge, reading, show, changed }) {
  const notices = new Map();
  let client, latest, count = 0, retryAt = 0, nextSound = 0;
  let pending = false, again = false;

  function clear() {
    for (const notice of notices.values()) notice.close();
    notices.clear();
    latest = undefined;
    nextSound = count = 0;
    badge(0);
  }

  return async function check(refresh = false) {
    const current = signedInClient();
    if (client !== current) {
      clear();
      client = current;
      retryAt = 0;
      refresh = true;
    }
    if (!current || Date.now() < retryAt) return;
    if (pending) {
      // A read receipt can overtake a poll. Discard that snapshot, not the receipt.
      again ||= refresh;
      return;
    }
    const team = accountVersion(signedInMember()?.id);
    pending = true;
    try {
      const { feeds, status } = await cloudTalk('/api/chats', { action: 'unread', team });
      if (again || current !== signedInClient() || current !== client) return;
      if ([401, 403, 409].includes(status)) {
        retryAt = status === 403 ? Infinity : Date.now() + 60_000;
        return clear();
      }
      // An older Cloud may not support unread yet. Pick up the upgrade without a restart.
      if (status === 400 || status === 404) retryAt = Date.now() + 60_000;
      if (!feeds) return; // A temporary outage must not reset the badge or replay messages.
      const before = latest;
      const active = new Set();
      let unread = 0;
      latest ??= 0;
      for (const feed of feeds) {
        const { room, thread } = feed;
        const key = thread ?? room;
        active.add(key);
        unread += feed.count;
        latest = Math.max(latest, feed.latest);
        if (before === undefined || feed.latest <= before || reading(team, room, thread)) continue;
        notices.get(key)?.close();
        const now = Date.now();
        const notice = show(feed, now >= nextSound, () => signedInClient() === current && notices.get(key) === notice);
        if (notice) {
          notices.set(key, notice);
          if (now >= nextSound) nextSound = now + 5000;
        }
      }
      for (const [key, notice] of notices) {
        if (active.has(key)) continue;
        notices.delete(key);
        notice.close();
      }
      if (count !== unread) badge(unread);
      if (count !== unread || latest !== before) changed();
      count = unread;
    } finally {
      pending = false;
      if (again) {
        again = false;
        await check();
      }
    }
  };
}
