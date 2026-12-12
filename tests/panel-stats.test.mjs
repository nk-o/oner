import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { SourceOff } from '../panel/run.mjs';
import { aggregate, claudeStatsSource, codexStatsSource, grokStatsSource, monthsBetween, prStatsSource, scanTranscript, windowStart } from '../panel/stats.mjs';

const roots = [];
after(() => {
  for (const dir of roots) rmSync(dir, { recursive: true, force: true });
});
const tmp = () => {
  const dir = mkdtempSync(join(tmpdir(), 'panel-stats-'));
  roots.push(dir);
  return dir;
};

const SECRET = 'text-from-the-conversation';
const at = new Date().toISOString();
const assistant = (id, output) => JSON.stringify({ type: 'assistant', timestamp: at, cwd: '/w/demo-notes/.claude/worktrees/a', entrypoint: 'claude-desktop', message: { id, model: 'opus', content: [{ type: 'text', text: SECRET }], usage: { input_tokens: 1, output_tokens: output, cache_read_input_tokens: 10, cache_creation_input_tokens: 2 } } });

test('a streamed message counts once with its final usage', async () => {
  const file = join(tmp(), 'a.jsonl');
  writeFileSync(file, [assistant('m1', 5), assistant('m1', 7), assistant('m2', 1)].join('\n'));
  const summary = await scanTranscript(file);
  const [models] = Object.values(summary.tokens);
  assert.equal(models.opus.output, 8);
  assert.equal(summary.repo, 'demo-notes');
  assert.equal(summary.entry, 'claude-desktop');
});

test('review runs count nothing and subagents add tokens, not sessions', () => {
  const day = new Date().toISOString().slice(0, 10);
  const row = { input: 1, output: 10, cacheRead: 0, cacheWrite: 0 };
  const tokens = { [day]: { opus: row } };
  const { daily } = aggregate([
    { entry: 'claude-desktop', repo: 'demo-notes', day, sub: false, turns: true, tokens },
    { entry: 'claude-desktop', repo: 'demo-notes', day, sub: true, turns: true, tokens },
    { entry: 'sdk-cli', repo: 'demo-notes', day, sub: false, turns: true, tokens },
  ], Date.parse(`${day}T00:00:00`) - 86400000);
  assert.equal(daily[day].sessions, 1);
  assert.equal(daily[day].models.opus.output, 20);
  assert.equal(daily[day].tokens, 22);
  assert.equal(daily[day].repos['demo-notes'], 22);
});

test('codex subagent threads add tokens, not sessions, and exec runs and their subagents count nothing', async () => {
  const dir = tmp();
  const at = Math.floor(Date.now() / 1000);
  execFileSync('sqlite3', [join(dir, 'state_5.sqlite'), `
    create table threads (cwd text, source text, created_at integer, tokens_used integer, model text, originator text);
    insert into threads values ('/x/app', 'vscode', ${at}, 100, 'gpt', 'Codex Desktop');
    insert into threads values ('/x/app', '{"subagent":{"other":"guardian"}}', ${at}, 30, 'gpt', null);
    insert into threads values ('/x/app', 'exec', ${at}, 1000, 'gpt', 'codex_exec');
    insert into threads values ('/x/app', '{"subagent":"review"}', ${at}, 500, 'gpt', 'codex_exec');`]);
  const { data } = await codexStatsSource({ codexDir: dir }).read({ signal: new AbortController().signal, now: Date.now() });
  const [day] = Object.values(data.daily);
  assert.deepEqual([day.sessions, day.tokens, day.repos.app], [1, 130, 130]);
});

test('grok counts its own sessions by turn day, and subagents and headless helpers count nothing', async () => {
  const root = tmp();
  const now = Date.parse('2026-11-20T12:00:00');
  const session = (id, kind, created, turns) => {
    const dir = join(root, 'sessions', encodeURIComponent('/w/demo-notes'), id);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'summary.json'), JSON.stringify({ session_kind: kind, created_at: created, info: { cwd: '/w/demo-notes' }, generated_title: SECRET }));
    writeFileSync(join(dir, 'usage.json'), JSON.stringify({ turns: turns.map(([endedAt, totalTokens]) => ({ endedAt, modelUsage: { 'grok-4.7': { totalTokens } } })) }));
  };
  session('a', undefined, '2026-11-18T10:00:00', [['2026-11-18T10:05:00', 100], ['2026-11-19T10:00:00', 40]]);
  session('b', 'subagent', '2026-11-19T10:01:00', [['2026-11-19T10:02:00', 7]]);
  session('c', 'headless', '2026-11-19T11:00:00', [['2026-11-19T11:01:00', 5000]]);
  const { data } = await grokStatsSource({ grokDir: root }).read({ signal: new AbortController().signal, now });
  const pick = (d) => [d.sessions, d.tokens, d.repos['demo-notes'], d.models['grok-4.7']];
  assert.deepEqual(pick(data.daily['2026-11-18']), [1, 100, 100, 100]);
  assert.deepEqual(pick(data.daily['2026-11-19']), [0, 40, 40, 40]);
  await assert.rejects(grokStatsSource({ grokDir: join(root, 'none') }).read({ signal: new AbortController().signal, now }), SourceOff);
});

test('a second run reads only changed files, and the cache holds no transcript text', async () => {
  const root = tmp();
  const claudeDir = join(root, 'claude');
  const project = join(claudeDir, 'projects', 'p');
  mkdirSync(join(project, 'sid', 'subagents'), { recursive: true });
  writeFileSync(join(project, 'one.jsonl'), assistant('m1', 5));
  writeFileSync(join(project, 'sid', 'subagents', 'a.jsonl'), assistant('m9', 3));
  const cacheFile = join(root, 'cache.json');
  const source = claudeStatsSource({ claudeDir, cacheFile });
  const signal = new AbortController().signal;
  const first = await source.read({ signal, now: Date.now() });
  assert.equal(first.data.read, 2);
  assert.equal(Object.values(first.data.daily).reduce((a, d) => a + d.sessions, 0), 1);
  const second = await source.read({ signal, now: Date.now() });
  assert.equal(second.data.read, 0);
  assert.deepEqual(second.data.daily, first.data.daily);
  assert.equal(readFileSync(cacheFile, 'utf8').includes(SECRET), false);
  writeFileSync(join(project, 'two.jsonl'), assistant('m2', 5));
  assert.equal((await source.read({ signal, now: Date.now() })).data.read, 1);
});

test('a pull request cache from before the transcript cache version change is kept', async () => {
  const root = tmp();
  const cacheFile = join(root, 'prs.json');
  writeFileSync(cacheFile, JSON.stringify({ version: 1, files: {}, months: { '2026-10': { frozen: true, prs: [[Date.UTC(2026, 9, 15, 10), 'o/r']] } } }));
  const source = prStatsSource({ cacheFile });
  source.want(Date.UTC(2026, 9, 1));
  const before = process.env.PATH;
  process.env.PATH = `${root}:${before}`;
  writeFileSync(join(root, 'gh'), `#!/bin/sh\necho '{"data":{"search":{"issueCount":0,"pageInfo":{"hasNextPage":false,"endCursor":null},"nodes":[]}}}'\n`);
  chmodSync(join(root, 'gh'), 0o755);
  try {
    const { data } = await source.read({ signal: new AbortController().signal, now: Date.UTC(2026, 10, 5) });
    assert.equal(data.daily['2026-10-15'].merged, 1);
  } finally {
    process.env.PATH = before;
  }
});

test('the window covers thirty days including today', () => {
  const now = Date.parse('2026-11-05T12:00:00');
  assert.equal(new Date(windowStart(now)).getDate(), 7);
});

test('months cover a range once, across a new year', () => {
  assert.deepEqual(monthsBetween(Date.UTC(2025, 10, 20), Date.UTC(2026, 1, 3)), ['2025-11', '2025-12', '2026-01', '2026-02']);
});

test('pull requests load a month at a time, finished months stay cached, and older ones load only when asked', async () => {
  const root = tmp();
  const log = join(root, 'calls.log');
  writeFileSync(join(root, 'gh'), `#!/bin/sh
echo "$*" >> "${log}"
echo '{"data":{"search":{"issueCount":1,"pageInfo":{"hasNextPage":false,"endCursor":null},"nodes":[{"mergedAt":"2026-10-15T10:00:00Z","repository":{"nameWithOwner":"o/r"}}]}}}'
`);
  chmodSync(join(root, 'gh'), 0o755);
  const before = process.env.PATH;
  process.env.PATH = `${root}:${before}`;
  const calls = () => readFileSync(log, 'utf8').split('api graphql').length - 1;
  const now = Date.UTC(2026, 10, 5);
  try {
    const source = prStatsSource({ cacheFile: join(root, 'prs.json') });
    const signal = new AbortController().signal;
    const first = await source.read({ signal, now });
    assert.equal(calls(), 2);
    assert.equal(first.data.daily['2026-10-15'].repos['o/r'], 2);
    await source.read({ signal, now });
    assert.equal(calls(), 3);
    source.want(Date.UTC(2026, 7, 1));
    source.want(Date.UTC(2026, 8, 1));
    await source.read({ signal, now });
    assert.equal(calls(), 6);
  } finally {
    process.env.PATH = before;
  }
});
