// Oner's server as a person starts it: from a copy of this checkout, with a home folder of its own.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { chmodSync, cpSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { after, before } from 'node:test';
import { fetchWith, letIn } from './let-in.mjs';

const source = resolve('.');
// Test files run side by side, so each has ports of its own. A server also tries the 20 after its first.
const first = { 'panel-editor': 7000, 'panel-server': 7600, 'panel-ui': 8200 }[basename(process.argv[1], '.test.mjs')];
export const PORT = first + (process.pid % 24) * 25;
export let home;
export let repo;
export let env;
export let openLog;
export let token;
export let cookie;

export function exec(args, environment = env) {
  return new Promise((done) => {
    const child = spawn(process.execPath, ['bin/ui.mjs', '--port', String(PORT), ...args], { cwd: repo, env: environment, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { out += d; });
    child.on('exit', (code) => done({ code, out }));
  });
}

before(async () => {
  home = realpathSync(mkdtempSync(join(tmpdir(), 'panel-home-')));
  repo = join(home, 'oner');
  cpSync(source, repo, {
    recursive: true,
    filter: (p) => !/^\/workspace(\/|$)/.test(p.slice(source.length)) &&
      !/\/(\.git|\.amp|\.claude|dist|\.oner|node_modules|tests|docs|local|config\.json(?:\.[^/]+\.tmp)?|\.build-state\.json|\.update-check\.json|\.local-clone-[^/]+)(\/|$)/.test(p.slice(source.length)),
  });
  execFileSync('git', ['-C', repo, 'init', '-q']);
  execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'x']);
  const bin = join(home, 'bin');
  mkdirSync(bin);
  openLog = join(home, 'open.log');
  for (const name of ['osascript', 'xdg-open']) {
    writeFileSync(join(bin, name), `#!/bin/sh\necho "$1" >> "${openLog}"\n[ "$1" != - ] || cat > /dev/null\n`);
    chmodSync(join(bin, name), 0o755);
  }
  writeFileSync(join(bin, 'xdg-mime'), '#!/bin/sh\n[ "$3" = text/html ] && echo "${HTML_APP:-$WEB_APP}" || echo "$WEB_APP"\n');
  chmodSync(join(bin, 'xdg-mime'), 0o755);
  writeFileSync(join(bin, 'gh'), '#!/bin/sh\necho "gh: not logged in" >&2\nexit 1\n');
  chmodSync(join(bin, 'gh'), 0o755);
  env = { ...process.env, ONER_CONFIG: '', ONER_WORKSPACE: join(home, '.oner', 'workspace'), HOME: home, PATH: `${bin}:${process.env.PATH}` };
});

after(async () => {
  try {
    const { pid } = await (await fetch(`http://127.0.0.1:${PORT}/api/panel`)).json();
    process.kill(pid);
  } catch {}
  rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

export const url = (path) => `http://127.0.0.1:${PORT}${path}`;
export const fetch = fetchWith(() => cookie);
export async function enter(output) {
  cookie = await letIn(output);
  token = /<meta name="token" content="([0-9a-f]+)"/.exec(await (await fetch(url('/'))).text())?.[1];
}

export async function until(check) {
  for (let i = 0; i < 100; i++) {
    if (await check()) return;
    await new Promise(resolve => setTimeout(resolve, 30));
  }
  assert.fail('Timed out: ' + check);
}

export async function post(path, body) {
  const res = await fetch(url(path), { method: 'POST', headers: { 'X-Token': token, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return { status: res.status, body: await res.json() };
}

export const projectsPath = '/api/projects';
export const getProjects = () => fetch(url(projectsPath)).then(res => res.json());
export const sourceItem = {
  id: 'TEST-42', uuid: 'sample-uuid', title: 'Field guide', kind: 'document', bucket: 'library',
  description: 'Read about redwood trees', status: 'Backlog', assignee: 'Robin', labels: [],
  comments: [{ author: 'Sam', body: 'Original note' }], attachments: [], url: 'https://example.test/guide',
};
export const projectsDir = () => join(env.ONER_WORKSPACE, 'projects/work');
export function seed(items) {
  mkdirSync(projectsDir(), { recursive: true });
  const file = join(projectsDir(), 'visual-portfolio.json');
  writeFileSync(file, JSON.stringify({ version: 1, project: { id: 'visual-portfolio' }, items }));
  return file;
}
