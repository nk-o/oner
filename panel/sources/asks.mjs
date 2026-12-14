import { createHash } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { repoLabel } from '../repos.mjs';
import { projectState } from '../../skills/oneshot/project-state.mjs';

export function parseAsks(text) {
  return text
    .split('\n')
    .map((line) => /^\s*[-*]\s+(.+)$/.exec(line)?.[1]?.trim())
    .filter(Boolean);
}

// The asks agents wrote down because the turn could not finish them (AGENTS.md, Whole tasks).
export function asksSource({ repos }) {
  return {
    id: 'asks',
    label: 'Open asks',
    interval: 60_000,
    timeout: 30_000,
    async read() {
      const items = [];
      let unread = 0;
      const roots = await repos();
      for (const root of roots) {
        const file = join(projectState(root), 'requests.md');
        let text;
        let info;
        try {
          [text, info] = await Promise.all([readFile(file, 'utf8'), stat(file)]);
        } catch (err) {
          if (err.code !== 'ENOENT') unread++;
          continue;
        }
        for (const ask of parseAsks(text)) {
          items.push({
            id: `ask:${createHash('sha1').update(file + ask).digest('hex').slice(0, 16)}`,
            kind: 'ask',
            agent: 'Ask',
            group: 'waiting',
            title: ask,
            detail: null,
            repo: repoLabel(root),
            at: info.mtimeMs,
            url: null,
            scheduled: false,
            prUrls: [],
          });
        }
      }
      return { items, unread, note: `${roots.length} repositories scanned` };
    },
  };
}
