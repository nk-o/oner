// Today in a browser over a server in this process, whose workspace the test names in ONER_WORKSPACE.
// fetch refuses some ports, such as 6000 and 6665 to 6669, so `at` keeps clear of them.
import assert from 'node:assert/strict';
import { launch, letIn } from './let-in.mjs';

export async function openToday(t, chromium, at, screen = { viewport: { width: 1280, height: 860 } }) {
  const { link } = await import('../panel/access.mjs');
  const { projects } = await import('../panel/projects.mjs');
  const { serve } = await import('../panel/server.mjs');
  const { port, server } = await serve(at);
  t.after(() => server.close());
  const write = body => { const result = projects(body); assert.equal(result.error, undefined); return result; };
  const { id: garden } = write({ action: 'project', operation: crypto.randomUUID(), name: 'Garden', description: '' });
  const add = title => { const uuid = crypto.randomUUID(); write({ action: 'create', uuid, project: garden, kind: 'task', title, description: '' }); return uuid; };
  const item = uuid => projects().items.find(i => i.uuid === uuid);
  const until = async (check, what = check) => { for (let i = 0; i < 150; i++) { if (await check()) return; await new Promise(r => setTimeout(r, 30)); } assert.fail('Timed out: ' + what); };

  const browser = await launch(chromium, await letIn(link({ port, pid: process.pid })));
  t.after(() => browser.close());
  const page = await browser.newPage(screen);
  page.setDefaultTimeout(5000);
  const open = (path = '/') => page.goto(`http://127.0.0.1:${port}${path}`);

  // Enable interception before navigation. Otherwise a fast keypress can reach the server
  // while Chromium is still enabling the first route registered by nextWrite.
  await page.route('**/api/projects', route => route.fallback());
  // The next write goes to `act` instead of the server.
  const nextWrite = act => page.route('**/api/projects', route => {
    if (!act || route.request().method() !== 'POST') return route.fallback();
    const once = act;
    act = null;
    return once(route);
  });
  const lost = () => nextWrite(route => route.abort());
  // The next write waits for `held.release()`.
  const held = {};
  const slow = act => { held.release = undefined; return nextWrite(async route => { await new Promise(r => { held.release = r; }); return act(route); }); };
  return { page, open, projects, write, add, garden, item, until, nextWrite, lost, held, slow };
}
