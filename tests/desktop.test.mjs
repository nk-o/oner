import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';

const require = createRequire(import.meta.url);
let electron;
try { electron = require('electron'); } catch {}

test('the desktop app serves local projects in its window and saves to ~/.oner', {
  skip: !electron && 'Run npm install to test the desktop app',
}, async t => {
  const home = mkdtempSync(join(tmpdir(), 'oner-desktop-'));
  const port = 9400 + (process.pid % 200);
  const env = { ...process.env, HOME: home };
  delete env.ONER_WORKSPACE;
  delete env.XDG_DATA_HOME;
  const app = spawn(electron, [resolve('.'), '--ozone-platform=headless', '--no-sandbox', `--remote-debugging-port=${port}`], { env, stdio: 'ignore' });
  t.after(async () => {
    const exited = new Promise(done => app.once('exit', done));
    app.kill();
    await exited;
    rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });
  let page;
  for (let i = 0; i < 100 && !page; i++) {
    await new Promise(done => setTimeout(done, 200));
    const list = await fetch(`http://127.0.0.1:${port}/json/list`).then(res => res.json(), () => []);
    page = list.find(target => target.type === 'page' && target.url.startsWith('http://127.0.0.1:') && target.title.endsWith('· Oner'));
  }
  assert.ok(page, 'The window shows the Oner app');
  const origin = new URL(page.url).origin;
  const html = await (await fetch(origin + '/')).text();
  const headers = { 'Content-Type': 'application/json', 'X-Token': /name="token" content="([^"]+)"/.exec(html)[1],
    'X-Profile': /name="draft-profile" content="([^"]+)"/.exec(html)[1] };
  const create = await fetch(origin + '/api/projects', { method: 'POST', headers,
    body: JSON.stringify({ action: 'project', operation: crypto.randomUUID(), name: 'Desktop' }) });
  assert.equal(create.status, 200);
  const saved = join(home, '.oner/workspace/projects/work/local.json');
  assert.ok(existsSync(saved));
  assert.deepEqual(JSON.parse(readFileSync(saved, 'utf8')).projects.map(p => p.name), ['Desktop']);
});
