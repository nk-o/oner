import assert from 'node:assert/strict';
import { execFile, execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { hostname, tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { changeAccess, createTeam, permissions } from '../skills/oneshot/team.mjs';

import { stateFor } from './project-state-fixture.mjs';

const runner = fileURLToPath(new URL('../skills/oneshot/run.mjs', import.meta.url));
const workspace = fileURLToPath(new URL('../skills/oneshot/workspace.mjs', import.meta.url));
const hook = fileURLToPath(new URL('../skills/oneshot/hook.sh', import.meta.url));
const execFileAsync = promisify(execFile);

// A disposable world: one bare team repository and any number of members, each a separate
// computer with its own HOME, Git identity, and local workspace.
function world(t) {
  const base = mkdtempSync(join(tmpdir(), 'workspace-projects-'));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const team = join(base, 'team.git');
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', team]);
  const member = (name, extra = {}) => {
    const home = join(base, name);
    mkdirSync(home, { recursive: true });
    const gitconfig = join(home, '.gitconfig');
    writeFileSync(gitconfig, `[user]\n\tname = ${name}\n\temail = ${name}@example.test\n[init]\n\tdefaultBranch = main\n`);
    const env = { ...process.env, HOME: home, XDG_DATA_HOME: '', GIT_CONFIG_GLOBAL: gitconfig, GIT_CONFIG_NOSYSTEM: '1', ...extra };
    delete env.ONER_WORKSPACE;
    const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, ...args], { env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
    // A checkout of a product repository, known to the team by its remote URL only.
    const checkout = (dir, url, branch = 'feature/work') => {
      const path = join(home, dir);
      git(home, 'init', '-q', '-b', 'main', path);
      git(path, 'remote', 'add', 'origin', url);
      git(path, 'commit', '-q', '--allow-empty', '-m', 'Initialize');
      git(path, 'switch', '-q', '-c', branch);
      return path;
    };
    const tool = (script, cwd, ...args) => spawnSync(process.execPath, [script, ...args], { cwd, env, encoding: 'utf8' });
    const ok = (script, cwd, ...args) => {
      const r = tool(script, cwd, ...args);
      assert.equal(r.status, 0, `${args.join(' ')}\n${r.stdout}${r.stderr}`);
      return r.stdout;
    };
    const ws = (cwd, ...args) => ok(workspace, cwd, ...args);
    const wsAsync = (cwd, ...args) => execFileAsync(process.execPath, [workspace, ...args], { cwd, env, encoding: 'utf8' });
    const run = (cwd, ...args) => tool(runner, cwd, ...args);
    const session = (cwd, source = 'startup') => spawnSync('bash', [hook], {
      env, encoding: 'utf8', input: JSON.stringify({ hook_event_name: 'SessionStart', cwd, source }),
    });
    const store = join(home, '.oner', 'workspace');
    const id = (out) => /\b(p-[0-9a-f]{10})\b/.exec(out)?.[1];
    const rule = (out) => /\b(r-[0-9a-f]{10})\b/.exec(out)?.[1];
    return { name, home, env, git, checkout, tool, ws, wsAsync, run, session, store, id, rule };
  };
  const commits = () => Number(execFileSync('git', ['-C', team, 'rev-list', '--count', '--all'], { encoding: 'utf8' }).trim() || 0);
  // Every text that ever reached the team repository.
  const history = () => {
    const objects = execFileSync('git', ['-C', team, 'rev-list', '--objects', '--all'], { encoding: 'utf8' }).trim().split('\n').filter(Boolean);
    return objects.map((line) => line.split(' ')[0]).map((sha) => execFileSync('git', ['-C', team, 'cat-file', '-p', sha], { encoding: 'utf8' })).join('\n');
  };
  const offline = (fn) => {
    const away = `${team}.away`;
    renameSync(team, away);
    try {
      return fn();
    } finally {
      renameSync(away, team);
    }
  };
  return { base, team, member, commits, history, offline };
}

const nextStep = (out) => /^Next: (.*) \(.*\)$/m.exec(out)?.[1];

test('personal mode makes no network call and offers a team repository once', (t) => {
  const w = world(t);
  const bin = join(w.base, 'bin');
  mkdirSync(bin);
  const calls = join(w.base, 'git-calls');
  const realGit = execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();
  writeFileSync(join(bin, 'git'), `#!/bin/sh\nprintf '%s\\n' "$*" >> '${calls}'\nexec '${realGit}' "$@"\n`);
  chmodSync(join(bin, 'git'), 0o755);
  const me = w.member('solo', { PATH: `${bin}:${process.env.PATH}` });
  const repo = me.checkout('shop', 'https://example.test/acme/shop.git');
  const first = me.session(repo);
  assert.match(first.stdout, /private Git repository with `workspace\.mjs connect <url>`/);
  assert.doesNotMatch(me.session(repo).stdout, /workspace\.mjs connect/);
  const opened = me.run(repo, 'open', '--lane', 'fix', '--slug', 'cart', '--request', 'Fix the cart total');
  assert.equal(opened.status, 0, opened.stderr);
  assert.equal(me.run(repo, 'done', nextStep(opened.stdout)).status, 0);
  assert.match(me.ws(repo, 'context'), /works locally/);
  const network = readFileSync(calls, 'utf8').split('\n').filter((line) => /^(-C \S+ )?(fetch|ls-remote|push|pull|clone)\b/.test(line));
  assert.deepEqual(network, []);
  assert.equal(JSON.parse(readFileSync(join(me.store, 'team', 'config.json'), 'utf8')).mode, 'personal');
});

test('connecting an empty team repository publishes no personal history and shares only records', (t) => {
  const w = world(t);
  const a = w.member('alice');
  const repo = a.checkout('renamed-folder', 'git@example.test:acme/shop.git');
  const opened = a.run(repo, 'open', '--lane', 'feature', '--slug', 'secret-plan', '--request', 'Private customer note');
  assert.equal(opened.status, 0, opened.stderr);
  assert.match(a.ws(repo, 'connect', w.team), /empty/);
  a.ws(repo, 'access', 'team');
  assert.equal(w.commits(), 0, 'connecting writes nothing');
  const out = a.ws(repo, 'project', 'add', '--name', 'Shop', '--purpose', 'Storefront for the demo brand', '--role', 'site');
  assert.match(out, /Saved and shared/);
  const files = execFileSync('git', ['-C', w.team, 'ls-tree', '-r', '--name-only', 'main'], { encoding: 'utf8' }).trim().split('\n');
  assert.deepEqual(files, ['oner.json', `projects/${a.id(out)}.json`]);
  const shared = w.history();
  for (const leak of [a.home, a.store, repo, hostname(), 'Private customer note', 'secret-plan', 'oneshot.md']) {
    assert.ok(!shared.includes(leak), `the team repository carries ${leak}`);
  }
  assert.match(shared, /"example\.test\/acme\/shop"/);
});

test('a team repository anyone can read, or one holding other files, is refused', async (t) => {
  const w = world(t);
  const a = w.member('alice');
  const repo = a.checkout('shop', 'https://example.test/acme/shop.git');
  // A public repository over plain HTTP, as any anonymous reader would see it.
  const pub = join(w.base, 'public.git');
  execFileSync('git', ['clone', '-q', '--bare', w.team, pub]);
  execFileSync('git', ['-C', pub, 'update-server-info']);
  const files = (root, auth) => createServer((req, res) => {
    if (auth && req.headers.authorization !== `Basic ${Buffer.from('member:token').toString('base64')}`) {
      res.writeHead(401, { 'WWW-Authenticate': 'Basic realm="team"' }).end();
      return;
    }
    const path = join(root, decodeURIComponent(req.url.split('?')[0]).replace(/^\/repo\.git/, ''));
    if (!existsSync(path)) return res.writeHead(404).end();
    res.writeHead(200).end(readFileSync(path));
  });
  const listen = (server) => new Promise((done) => server.listen(0, '127.0.0.1', () => done(server.address().port)));
  const open = files(pub, false);
  const port = await listen(open);
  t.after(() => open.close());
  const refused = await a.wsAsync(repo, 'connect', `http://127.0.0.1:${port}/repo.git`).then(() => null, (error) => error);
  assert.match(refused.stderr, /can be read without signing in/);
  assert.ok(!existsSync(join(a.store, 'team', 'config.json')), 'nothing was connected');

  // A private one: anonymous reads are refused and this computer's credential helper signs in.
  const seed = join(w.base, 'seed');
  execFileSync('git', ['clone', '-q', w.team, seed], { env: a.env, stdio: 'ignore' });
  writeFileSync(join(seed, 'oner.json'), '{\n  "format": 1\n}\n');
  execFileSync('git', ['-C', seed, 'add', '-A'], { env: a.env });
  execFileSync('git', ['-C', seed, 'commit', '-q', '-m', 'Start'], { env: a.env });
  execFileSync('git', ['-C', seed, 'push', '-q', 'origin', 'HEAD:main'], { env: a.env });
  const priv = join(w.base, 'private.git');
  execFileSync('git', ['clone', '-q', '--bare', w.team, priv]);
  execFileSync('git', ['-C', priv, 'update-server-info']);
  const closed = files(priv, true);
  const privatePort = await listen(closed);
  t.after(() => closed.close());
  writeFileSync(join(a.home, '.gitconfig'), `${readFileSync(join(a.home, '.gitconfig'), 'utf8')}[credential]\n\thelper = "!f() { echo username=member; echo password=token; }; f"\n`);
  const connected = await a.wsAsync(repo, 'connect', `http://127.0.0.1:${privatePort}/repo.git`);
  assert.match(connected.stdout, /Connected to the team repository, 0 projects/);

  // An existing repository that is not a team workspace.
  const foreign = join(w.base, 'foreign.git');
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', foreign]);
  const other = join(w.base, 'other');
  execFileSync('git', ['clone', '-q', foreign, other], { env: a.env, stdio: 'ignore' });
  writeFileSync(join(other, 'README.md'), 'product code\n');
  execFileSync('git', ['-C', other, 'add', '-A'], { env: a.env });
  execFileSync('git', ['-C', other, 'commit', '-q', '-m', 'Code'], { env: a.env });
  execFileSync('git', ['-C', other, 'push', '-q', 'origin', 'HEAD:main'], { env: a.env });
  const r = a.tool(workspace, repo, 'connect', foreign);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /not a team workspace/);
});

test('three sites share one theme without its rules, and plugin and Pro rules stay apart', (t) => {
  const w = world(t);
  const a = w.member('alice');
  const theme = a.checkout('sample-theme', 'https://example.test/acme/sample-theme.git');
  a.ws(theme, 'connect', w.team);
  a.ws(theme, 'access', 'team', '--origin', 'example.test/acme/sample-theme', '--origin', 'example.test/acme/site-one', '--origin', 'example.test/acme/site-two', '--origin', 'example.test/acme/site-three', '--origin', 'example.test/acme/sample-gallery', '--origin', 'example.test/acme/sample-gallery-pro');
  const themeId = a.id(a.ws(theme, 'project', 'add', '--name', 'Sample Theme', '--purpose', 'Shared Ghost theme', '--role', 'theme'));
  a.ws(theme, 'rule', 'add', themeId, '--text', 'Change shared templates only behind a theme setting', '--mandatory', '--decision', 'Lead: agreed in planning');
  const sites = ['one', 'two', 'three'].map((n) => {
    const dir = a.checkout(`site-${n}`, `https://example.test/acme/site-${n}.git`);
    const site = a.id(a.ws(dir, 'project', 'add', '--name', `Site ${n}`, '--purpose', `Customer site ${n}`, '--role', 'site'));
    a.ws(dir, 'project', 'use', site, themeId);
    return dir;
  });

  // Another member's clone of site two in a folder of another name, through SSH and other case.
  const b = w.member('bob');
  const clone = b.checkout('client-two-renamed', 'git@EXAMPLE.test:Acme/Site-Two.git');
  b.ws(clone, 'connect', w.team);
  b.ws(clone, 'access', 'team');
  const two = b.ws(clone, 'context');
  assert.match(two, /^Team project Site two/m);
  assert.match(two, /Uses, for reference only, its rules do not apply here: Sample Theme \(p-[0-9a-f]{10}\): Shared Ghost theme/);
  assert.doesNotMatch(two, /shared templates/);
  for (const dir of sites) assert.match(a.ws(dir, 'context'), /Sample Theme/);
  const themeContext = a.ws(theme, 'context');
  assert.match(themeContext, /Used by 3 projects/);
  assert.match(themeContext, /mandatory\): Change shared templates only behind a theme setting/);

  const plugin = a.checkout('sample-gallery', 'https://example.test/acme/sample-gallery.git');
  const pro = a.checkout('sample-gallery-pro', 'https://example.test/acme/sample-gallery-pro.git');
  const gallery = a.id(a.ws(plugin, 'project', 'add', '--name', 'Sample Gallery', '--purpose', 'Gallery plugin and its Pro add-on', '--role', 'plugin'));
  a.ws(pro, 'project', 'repo', gallery, '--role', 'pro');
  a.ws(plugin, 'rule', 'add', gallery, '--text', 'Check core mechanics without Pro installed', '--role', 'plugin', '--decision', 'Lead');
  a.ws(plugin, 'rule', 'add', gallery, '--text', 'Licence checks stay in Pro', '--role', 'pro', '--mandatory', '--decision', 'Lead');
  a.ws(plugin, 'rule', 'add', gallery, '--text', 'Gallery markup', '--when', 'changing gallery markup', '--decision', 'Lead');
  const pluginContext = a.ws(plugin, 'context');
  const proContext = a.ws(pro, 'context');
  assert.match(pluginContext, /role plugin\n/);
  assert.match(pluginContext, /without Pro installed/);
  assert.doesNotMatch(pluginContext, /Licence checks/);
  assert.match(proContext, /Licence checks stay in Pro/);
  assert.doesNotMatch(proContext, /without Pro installed/);
  assert.match(proContext, /read when changing gallery markup: `workspace\.mjs rule show/);
  assert.doesNotMatch(proContext, /Gallery markup/);
});

test('the context of one project is the same with 0 or 100 unrelated projects, and offline edits share in one push', (t) => {
  const w = world(t);
  const a = w.member('alice');
  const site = a.checkout('site', 'https://example.test/acme/site.git');
  a.ws(site, 'connect', w.team);
  a.ws(site, 'access', 'team');
  const siteId = a.id(a.ws(site, 'project', 'add', '--name', 'Site', '--purpose', 'Customer site', '--role', 'site'));
  a.ws(site, 'rule', 'add', siteId, '--text', 'Keep the child theme small', '--decision', 'Lead');
  const before = a.ws(site, 'context');

  const c = w.member('carol');
  const desk = c.checkout('desk', 'https://example.test/acme/desk.git');
  c.ws(desk, 'connect', w.team);
  c.ws(desk, 'access', 'team');
  c.ws(desk, 'access', 'team', ...Array.from({ length: 100 }, (_, i) => ['--origin', 'example.test/other/p' + i]).flat());
  const count = w.commits();
  w.offline(() => {
    for (let n = 0; n < 100; n += 1) {
      const out = c.ws(desk, 'project', 'add', '--name', `Unrelated ${n}`, '--purpose', `Other work ${n}`, '--repo', `https://example.test/other/p${n}.git`);
      assert.match(out, /Saved on this computer/);
    }
    assert.match(c.ws(desk, 'context'), /100 team edits saved on this computer and not yet shared/);
  });
  assert.match(c.ws(desk, 'sync'), /^Shared/);
  assert.equal(w.commits(), count + 1, 'one push carries the offline edits');
  assert.match(c.ws(desk, 'sync'), /^Up to date/);
  assert.equal(w.commits(), count + 1, 'a second sync adds nothing');
  assert.equal(a.ws(site, 'context'), before);
  assert.equal(a.ws(site, 'project', 'list').trim().split('\n').length, 101);
});

test('concurrent writers keep both independent edits, and a lost reply replays without a duplicate', async (t) => {
  const w = world(t);
  const a = w.member('alice');
  const b = w.member('bob');
  const ra = a.checkout('shop', 'https://example.test/acme/shop.git');
  const rb = b.checkout('shop', 'https://example.test/acme/shop.git');
  a.ws(ra, 'connect', w.team);
  a.ws(ra, 'access', 'team', '--origin', 'example.test/acme/shop', '--origin', 'example.test/acme/lib', '--origin', 'example.test/acme/cart');
  const shop = a.id(a.ws(ra, 'project', 'add', '--name', 'Shop', '--purpose', 'Storefront', '--role', 'site'));
  const lib = a.id(a.ws(ra, 'project', 'add', '--name', 'Lib', '--purpose', 'Shared library', '--repo', 'https://example.test/acme/lib.git'));
  const cart = a.id(a.ws(ra, 'project', 'add', '--name', 'Cart', '--purpose', 'Cart service', '--repo', 'https://example.test/acme/cart.git'));
  b.ws(rb, 'connect', w.team);
  b.ws(rb, 'access', 'team');
  for (let round = 0; round < 3; round += 1) {
    await Promise.all([
      a.wsAsync(ra, 'project', 'set', shop, '--name', `Shop ${round}`),
      b.wsAsync(rb, 'project', 'set', shop, '--purpose', `Storefront ${round}`),
      b.wsAsync(rb, 'project', 'use', shop, round % 2 ? cart : lib),
    ]);
  }
  a.ws(ra, 'sync');
  b.ws(rb, 'sync');
  const record = JSON.parse(a.ws(ra, 'project', 'show', shop).split('\n}\n')[0] + '\n}');
  assert.equal(record.name, 'Shop 2');
  assert.equal(record.purpose, 'Storefront 2');
  assert.deepEqual(record.uses, [cart, lib].sort());
  assert.equal(record.conflicts, undefined);
  const graph = execFileSync('git', ['-C', w.team, 'rev-list', '--merges', '--count', 'main'], { encoding: 'utf8' }).trim();
  assert.equal(graph, '0', 'a linear history, never a forced or merged one');

  // The push lands but the reply is lost: the edit is still pending here and replays as nothing.
  const pendingDir = join(a.store, 'team', 'pending');
  const kept = join(w.base, 'kept');
  w.offline(() => a.ws(ra, 'project', 'set', shop, '--purpose', 'Storefront and blog'));
  cpSync(pendingDir, kept, { recursive: true });
  a.ws(ra, 'sync');
  const count = w.commits();
  cpSync(kept, pendingDir, { recursive: true });
  assert.match(a.ws(ra, 'sync'), /^Up to date/);
  assert.equal(w.commits(), count);
  assert.deepEqual(readdirSync(pendingDir), []);
});

test('one field edited two ways keeps both and holds only work on that project', (t) => {
  const w = world(t);
  const a = w.member('alice');
  const b = w.member('bob');
  const shopA = a.checkout('shop', 'https://example.test/acme/shop.git');
  const blogA = a.checkout('blog', 'https://example.test/acme/blog.git');
  const shopB = b.checkout('shop', 'https://example.test/acme/shop.git');
  a.ws(shopA, 'connect', w.team);
  a.ws(shopA, 'access', 'team', '--origin', 'example.test/acme/shop', '--origin', 'example.test/acme/blog');
  const shop = a.id(a.ws(shopA, 'project', 'add', '--name', 'Shop', '--purpose', 'Storefront', '--role', 'site'));
  const rule = a.rule(a.ws(shopA, 'rule', 'add', shop, '--text', 'Prices include tax', '--mandatory', '--decision', 'Owner'));
  a.ws(blogA, 'project', 'add', '--name', 'Blog', '--purpose', 'Company blog');
  b.ws(shopB, 'connect', w.team);
  b.ws(shopB, 'access', 'team');
  assert.equal(a.run(shopA, 'open', '--lane', 'fix', '--slug', 'tax', '--request', 'Fix tax').status, 0);
  assert.equal(a.run(blogA, 'open', '--lane', 'fix', '--slug', 'post', '--request', 'Fix post').status, 0);

  w.offline(() => b.ws(shopB, 'rule', 'set', shop, rule, '--text', 'Prices exclude tax in the US'));
  a.ws(shopA, 'rule', 'set', shop, rule, '--text', 'Prices include tax in the EU');
  assert.match(b.ws(shopB, 'sync'), /kept beside a different version/);

  const held = a.run(shopA, 'next');
  assert.equal(held.status, 2);
  assert.match(held.stderr, /Conflict in rules\.r-[0-9a-f]{10}/);
  assert.match(held.stderr, /include tax in the EU/);
  assert.match(held.stderr, /exclude tax in the US/);
  assert.equal(a.run(blogA, 'next').status, 0, 'other projects go on');

  // Bob settles it; Alice's run waits once more, for her to review his text.
  b.ws(shopB, 'rule', 'set', shop, rule, '--text', 'Prices include tax in the EU and exclude it in the US');
  const after = a.run(shopA, 'next');
  assert.equal(after.status, 2, 'the settled text is a changed mandatory rule to review');
  assert.match(after.stderr, /\+ mandatory: Prices include tax in the EU and exclude it in the US/);
  a.ws(shopA, 'rules', '--ack');
  assert.equal(a.run(shopA, 'next').status, 0);
  // A rule written on this computer is already read here.
  a.ws(shopA, 'rule', 'add', shop, '--text', 'Show prices with two decimals', '--mandatory', '--decision', 'Owner');
  assert.equal(a.run(shopA, 'next').status, 0);
});

test('a mandatory rule changed mid-run holds the next step until reviewed; advice only shows the change', (t) => {
  const w = world(t);
  const a = w.member('alice');
  const b = w.member('bob');
  const ra = a.checkout('theme', 'https://example.test/acme/theme.git');
  const rb = b.checkout('theme-copy', 'https://example.test/acme/theme.git');
  a.ws(ra, 'connect', w.team);
  a.ws(ra, 'access', 'team');
  b.ws(rb, 'connect', w.team);
  b.ws(rb, 'access', 'team');
  const theme = b.id(b.ws(rb, 'project', 'add', '--name', 'Theme', '--purpose', 'Shared theme', '--role', 'theme'));
  const rule = b.rule(b.ws(rb, 'rule', 'add', theme, '--text', 'Run the visual check', '--mandatory', '--decision', 'Lead'));
  const opened = a.run(ra, 'open', '--lane', 'fix', '--slug', 'header', '--request', 'Fix the header');
  assert.equal(opened.status, 0, opened.stderr);
  assert.match(opened.stdout, /Run the visual check/);
  const step = nextStep(opened.stdout);

  b.ws(rb, 'rule', 'add', theme, '--text', 'Prefer CSS variables', '--decision', 'Lead');
  const advised = a.run(ra, 'next');
  assert.equal(advised.status, 0);
  assert.match(advised.stdout, /Team records changed since the last step:\n\+ .*Prefer CSS variables/);
  assert.doesNotMatch(a.run(ra, 'next').stdout, /Team records changed/);

  b.ws(rb, 'rule', 'set', theme, rule, '--text', 'Run the visual check on three sites');
  const held = a.run(ra, 'done', step);
  assert.equal(held.status, 2);
  assert.match(held.stderr, /Mandatory rule r-[0-9a-f]{10} of Theme changed:\n- mandatory: Run the visual check\n\+ mandatory: Run the visual check on three sites/);
  assert.match(readFileSync(join(stateFor(ra, a.env), '001-header', 'oneshot.md'), 'utf8'), new RegExp(`- \\[ \\] ${step}`));
  a.ws(ra, 'rules', '--ack');
  assert.equal(a.run(ra, 'done', step).status, 0);

  b.ws(rb, 'rule', 'add', theme, '--text', 'Never ship without review', '--mandatory', '--decision', 'Lead');
  const fresh = a.session(ra, 'resume');
  assert.match(fresh.stdout, /Mandatory rule r-[0-9a-f]{10} of Theme is new:\n\+ mandatory: Never ship without review/);
  assert.equal(a.run(ra, 'next').status, 2);
});

test('removing a mandatory rule holds the current step until review', (t) => {
  const w = world(t);
  const a = w.member('alice');
  const b = w.member('bob');
  const ra = a.checkout('app', 'https://example.test/acme/app.git');
  const rb = b.checkout('app', 'https://example.test/acme/app.git');
  a.ws(ra, 'connect', w.team);
  a.ws(ra, 'access', 'team');
  b.ws(rb, 'connect', w.team);
  b.ws(rb, 'access', 'team');
  const app = b.id(b.ws(rb, 'project', 'add', '--name', 'App', '--purpose', 'Reports'));
  const rule = b.rule(b.ws(rb, 'rule', 'add', app, '--text', 'Use annual totals', '--mandatory', '--decision', 'Lead'));
  const step = nextStep(a.run(ra, 'open', '--lane', 'fix', '--slug', 'report', '--request', 'Update report').stdout);

  b.ws(rb, 'rule', 'remove', app, rule);
  const held = a.run(ra, 'done', step);
  assert.equal(held.status, 2);
  assert.match(held.stderr, /no longer applies:\n- mandatory: Use annual totals/);
  a.ws(ra, 'rules', '--ack');
  assert.equal(a.run(ra, 'done', step).status, 0);
});

test('duplicates made offline merge under one ID and links follow it', (t) => {
  const w = world(t);
  const a = w.member('alice');
  const b = w.member('bob');
  const ra = a.checkout('docs', 'https://example.test/acme/docs.git');
  const rb = b.checkout('docs', 'https://example.test/acme/docs.git');
  a.ws(ra, 'connect', w.team);
  a.ws(ra, 'access', 'team');
  b.ws(rb, 'connect', w.team);
  b.ws(rb, 'access', 'team', '--origin', 'example.test/acme/docs', '--origin', 'example.test/acme/docs-site');
  const [first, second, site] = w.offline(() => {
    const ids = [
      a.id(a.ws(ra, 'project', 'add', '--name', 'SampleManual', '--purpose', 'Documentation plugin', '--role', 'plugin')),
      b.id(b.ws(rb, 'project', 'add', '--name', 'samplemanual', '--purpose', 'Documentation plugin', '--role', 'plugin')),
      b.id(b.ws(rb, 'project', 'add', '--name', 'Docs site', '--purpose', 'Public docs', '--repo', 'https://example.test/acme/docs-site.git')),
    ];
    b.ws(rb, 'project', 'use', ids[2], ids[1]);
    return ids;
  });
  a.ws(ra, 'sync');
  b.ws(rb, 'sync');
  const list = a.ws(ra, 'project', 'list');
  assert.equal(list.match(/SampleManual|samplemanual/g).length, 1);
  const kept = JSON.parse(a.ws(ra, 'project', 'show', second).split('\n}\n')[0] + '\n}');
  assert.equal(kept.id, first);
  assert.deepEqual(kept.aliases, [second]);
  const user = JSON.parse(a.ws(ra, 'project', 'show', site).split('\n}\n')[0] + '\n}');
  assert.deepEqual(user.uses, [first]);
  assert.match(a.ws(ra, 'context'), /Used by 1 project/);
});

test('shared records refuse local paths, secrets, personal data, and rules nobody decided', (t) => {
  const w = world(t);
  const a = w.member('alice');
  const repo = a.checkout('shop', 'https://example.test/acme/shop.git');
  const local = a.checkout('local', w.team);
  a.ws(repo, 'connect', w.team);
  a.ws(repo, 'access', 'team');
  const shop = a.id(a.ws(repo, 'project', 'add', '--name', 'Shop', '--purpose', 'Storefront'));
  const refusals = [
    [local, ['project', 'add', '--name', 'Local', '--purpose', 'x'], /local path/],
    [repo, ['rule', 'add', shop, '--text', `See ${a.home}/notes.md`, '--decision', 'Lead'], /local path/],
    [repo, ['rule', 'add', shop, '--text', 'Token ghp_abcdefghijklmnopqrstuvwxyz', '--decision', 'Lead'], /secret/],
    [repo, ['project', 'set', shop, '--purpose', 'Ask jane@customer.example'], /email/],
    [repo, ['rule', 'add', shop, '--text', 'Always deploy on Fridays'], /decision a person confirmed/],
    [repo, ['project', 'add', '--name', 'Again', '--purpose', 'x'], /already in project Shop/],
  ];
  const count = w.commits();
  for (const [cwd, args, message] of refusals) {
    const r = a.tool(workspace, cwd, ...args);
    assert.equal(r.status, 2, args.join(' '));
    assert.match(r.stderr, message);
  }
  assert.equal(w.commits(), count);
  assert.deepEqual(readdirSync(join(a.store, 'team', 'pending')), []);
});

test('every conflict can be settled, a lost reply never turns into one, and a bad shared record blocks no edit', (t) => {
  const w = world(t);
  const a = w.member('alice');
  const b = w.member('bob');
  const ra = a.checkout('shop', 'https://example.test/acme/shop.git');
  const rb = b.checkout('shop', 'https://example.test/acme/shop.git');
  a.ws(ra, 'connect', w.team);
  a.ws(ra, 'access', 'team');
  const shop = a.id(a.ws(ra, 'project', 'add', '--name', 'Shop', '--purpose', 'Storefront'));
  const rule = a.rule(a.ws(ra, 'rule', 'add', shop, '--text', 'Pin node@20.x in CI', '--mandatory', '--decision', 'Owner'));
  b.ws(rb, 'connect', w.team);
  b.ws(rb, 'access', 'team');

  // Removed on one computer, edited on the other: removing it again settles it.
  w.offline(() => b.ws(rb, 'rule', 'set', shop, rule, '--text', 'Pin node@22.x in CI'));
  a.ws(ra, 'rule', 'remove', shop, rule);
  b.ws(rb, 'sync');
  const held = a.run(ra, 'open', '--lane', 'fix', '--slug', 'ci', '--request', 'Fix CI');
  assert.equal(held.status, 2);
  assert.match(held.stderr, new RegExp(`Conflict in rules\\.${rule}`));
  const again = a.run(ra, 'open', '--lane', 'fix', '--slug', 'ci', '--request', 'Fix CI');
  assert.match(again.stderr, /Conflict in rules/, 'a repeated refusal still says why');
  a.ws(ra, 'rule', 'remove', shop, rule);
  assert.equal(a.run(ra, 'open', '--lane', 'fix', '--slug', 'ci', '--request', 'Fix CI').status, 0);

  // Two purposes: choosing the one already there settles it too.
  w.offline(() => b.ws(rb, 'project', 'set', shop, '--purpose', 'Bob purpose'));
  a.ws(ra, 'project', 'set', shop, '--purpose', 'Alice purpose');
  b.ws(rb, 'sync');
  assert.equal(a.run(ra, 'next').status, 2);
  a.ws(ra, 'project', 'set', shop, '--purpose', 'Alice purpose');
  assert.equal(a.run(ra, 'next').status, 0);

  // Alice's push lands but she never hears back; Bob edits the field after it.
  const pendingDir = join(a.store, 'team', 'pending');
  const kept = join(w.base, 'kept');
  w.offline(() => a.ws(ra, 'project', 'set', shop, '--name', 'Shop EU'));
  cpSync(pendingDir, kept, { recursive: true });
  a.ws(ra, 'sync');
  b.ws(rb, 'project', 'set', shop, '--name', 'Shop EU and US');
  cpSync(kept, pendingDir, { recursive: true });
  a.ws(ra, 'sync');
  const record = JSON.parse(a.ws(ra, 'project', 'show', shop).split('\n}\n')[0] + '\n}');
  assert.equal(record.name, 'Shop EU and US');
  assert.equal(record.conflicts, undefined);

  // Someone writes an email into the shared repository by hand; edits still go through.
  const hand = join(w.base, 'hand');
  execFileSync('git', ['clone', '-q', w.team, hand], { env: a.env, stdio: 'ignore' });
  const file = join(hand, 'projects', `${shop}.json`);
  writeFileSync(file, readFileSync(file, 'utf8').replace('"purpose": "Alice purpose"', '"purpose": "Ask jane@customer.example"'));
  execFileSync('git', ['-C', hand, 'commit', '-qam', 'Hand edit'], { env: a.env });
  execFileSync('git', ['-C', hand, 'push', '-q', 'origin', 'HEAD:main'], { env: a.env });
  assert.match(a.ws(ra, 'project', 'set', shop, '--purpose', 'Storefront'), /Saved and shared/);

  const authors = execFileSync('git', ['-C', w.team, 'log', '--format=%s|%an %ae %cn %ce', 'main'], { encoding: 'utf8' })
    .split('\n').filter((line) => line && !line.startsWith('Hand edit|'));
  assert.ok(authors.length > 5);
  for (const line of authors) assert.equal(line.split('|')[1], 'oner oner@users.noreply.invalid oner oner@users.noreply.invalid');
});

test('edits stay with their team, pushes go only where reads were checked, and shared membership is never guessed', (t) => {
  const w = world(t);
  const a = w.member('alice');
  const b = w.member('bob');
  const ra = a.checkout('sample-gallery', 'https://example.test/acme/sample-gallery.git');
  const pro = a.checkout('sample-gallery-pro', 'https://example.test/acme/sample-gallery-pro.git');
  a.ws(ra, 'connect', w.team);
  a.ws(ra, 'access', 'team', '--origin', 'example.test/acme/sample-gallery', '--origin', 'example.test/acme/sample-gallery-pro', '--origin', 'example.test/acme/docs');
  a.ws(ra, 'context');
  assert.equal(w.commits(), 0, 'a session in an empty team repository writes nothing');

  // Rules edited field by field on two computers both stay; acknowledgements are per role.
  const gallery = a.id(a.ws(ra, 'project', 'add', '--name', 'Sample Gallery', '--purpose', 'Gallery plugin', '--role', 'plugin'));
  a.ws(pro, 'project', 'repo', gallery, '--role', 'pro');
  const rule = a.rule(a.ws(ra, 'rule', 'add', gallery, '--text', 'Keep markup stable', '--mandatory', '--decision', 'Lead'));
  const rb = b.checkout('gallery', 'git@example.test:ACME/Sample-Gallery.git');
  b.ws(rb, 'connect', w.team);
  b.ws(rb, 'access', 'team', '--origin', 'example.test/acme/sample-gallery', '--origin', 'example.test/acme/docs');
  assert.equal(a.run(ra, 'open', '--lane', 'fix', '--slug', 'grid', '--request', 'Fix the grid').status, 0);
  assert.equal(a.run(pro, 'open', '--lane', 'fix', '--slug', 'licence', '--request', 'Fix licence').status, 0);
  w.offline(() => b.ws(rb, 'rule', 'set', gallery, rule, '--when', 'changing gallery markup'));
  a.ws(ra, 'rule', 'set', gallery, rule, '--text', 'Keep gallery markup stable');
  b.ws(rb, 'sync');
  const shown = JSON.parse(a.ws(ra, 'project', 'show', gallery).split('\n}\n')[0] + '\n}');
  assert.equal(shown.rules[rule].text, 'Keep gallery markup stable');
  assert.equal(shown.rules[rule].when, 'changing gallery markup');
  assert.equal(shown.conflicts, undefined);
  assert.equal(a.run(pro, 'next').status, 2, 'Bob changed a mandatory rule Pro work follows');
  a.ws(pro, 'rules', '--ack');
  assert.equal(a.run(pro, 'next').status, 0);
  assert.equal(a.run(ra, 'next').status, 2, 'the plugin checkout reviews it on its own');
  a.ws(ra, 'rules', '--ack');
  assert.equal(a.run(ra, 'next').status, 0);
  assert.equal(a.run(pro, 'next').status, 0, 'acknowledging plugin rules keeps the Pro acknowledgement');

  // A role set from a clone spelled in another case changes the stored repository.
  b.ws(rb, 'project', 'repo', gallery, '--role', 'core');
  const roles = JSON.parse(a.ws(ra, 'project', 'show', gallery).split('\n}\n')[0] + '\n}').repos;
  assert.deepEqual(Object.keys(roles).sort(), ['example.test/acme/sample-gallery', 'example.test/acme/sample-gallery-pro']);
  assert.equal(roles['example.test/acme/sample-gallery'].role, 'core');

  // Two computers put one repository in two projects offline: its runs wait for the user.
  const docsA = a.checkout('docs', 'https://example.test/acme/docs.git');
  const docsB = b.checkout('docs', 'https://example.test/acme/docs.git');
  const [first, second] = w.offline(() => [
    a.id(a.ws(docsA, 'project', 'add', '--name', 'Docs', '--purpose', 'Documentation plugin')),
    b.id(b.ws(docsB, 'project', 'add', '--name', 'SampleManual', '--purpose', 'Docs product')),
  ]);
  a.ws(docsA, 'sync');
  b.ws(docsB, 'sync');
  const held = a.run(docsA, 'open', '--lane', 'fix', '--slug', 'toc', '--request', 'Fix the TOC');
  assert.equal(held.status, 2);
  assert.match(held.stderr, /is in 2 projects/);
  a.ws(docsA, 'project', 'repo', second, '--remove');
  assert.equal(a.run(docsA, 'open', '--lane', 'fix', '--slug', 'toc', '--request', 'Fix the TOC').status, 0);
  assert.match(a.ws(docsA, 'context'), new RegExp(`\\(${first}\\)`));

  // An edit saved for one team never reaches another.
  w.offline(() => a.ws(ra, 'project', 'set', gallery, '--purpose', 'Only for the first team'));
  const other = join(w.base, 'other.git');
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', other]);
  a.ws(ra, 'connect', '--personal');
  a.ws(ra, 'connect', other);
  a.ws(ra, 'access', 'team', '--origin', 'example.test/acme/sample-gallery', '--origin', 'example.test/acme/elsewhere');
  a.ws(ra, 'project', 'add', '--name', 'Second team project', '--purpose', 'Elsewhere', '--repo', 'https://example.test/acme/elsewhere.git');
  const leaked = execFileSync('git', ['-C', other, 'log', '-p', 'main'], { encoding: 'utf8' });
  assert.doesNotMatch(leaked, /Only for the first team/);

  // Git config that sends pushes to another place stops the sync.
  const mirror = join(w.base, 'mirror.git');
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', mirror]);
  writeFileSync(join(a.home, '.gitconfig'), `${readFileSync(join(a.home, '.gitconfig'), 'utf8')}[url "${mirror}"]\n\tpushInsteadOf = ${other}\n`);
  assert.match(a.ws(ra, 'project', 'set', a.id(a.ws(ra, 'project', 'list')), '--purpose', 'Moved'), /which connect did not check/);
  assert.equal(execFileSync('git', ['-C', mirror, 'rev-list', '--all'], { encoding: 'utf8' }).trim(), '');
});

test('settling and refusing stay precise: whole rules, dotted repositories, combined edits, and old bad records', (t) => {
  const w = world(t);
  const a = w.member('alice');
  const b = w.member('bob');
  const ra = a.checkout('site', 'https://example.test/acme/site.git');
  const rb = b.checkout('site', 'https://example.test/acme/site.git');
  a.ws(ra, 'connect', w.team);
  a.ws(ra, 'access', 'team', '--origin', 'example.test/acme/site', '--origin', 'example.test/acme/site.docs');
  const site = a.id(a.ws(ra, 'project', 'add', '--name', 'Site', '--purpose', 'Customer site', '--role', 'site'));
  a.ws(ra, 'project', 'repo', site, '--repo', 'https://example.test/acme/site.docs.git', '--role', 'docs');
  const keep = a.rule(a.ws(ra, 'rule', 'add', site, '--text', 'Old text', '--mandatory', '--decision', 'Owner'));
  const gone = a.rule(a.ws(ra, 'rule', 'add', site, '--text', 'Drop me', '--decision', 'Owner'));
  b.ws(rb, 'connect', w.team);
  b.ws(rb, 'access', 'team', '--origin', 'example.test/acme/site', '--origin', 'example.test/acme/site.docs');
  const show = () => JSON.parse(a.ws(ra, 'project', 'show', site).split('\n}\n')[0] + '\n}');

  // Bob removes a rule Alice edits, and edits a field of a rule Alice removes.
  w.offline(() => {
    b.ws(rb, 'rule', 'remove', site, keep);
    b.ws(rb, 'rule', 'set', site, gone, '--when', 'on Fridays');
  });
  a.ws(ra, 'rule', 'set', site, keep, '--text', 'New text');
  a.ws(ra, 'rule', 'remove', site, gone);
  b.ws(rb, 'sync');
  let record = show();
  assert.equal(record.rules[gone], undefined, 'an edit never brings a removed rule back');
  assert.deepEqual(record.conflicts.map((c) => c.path).sort(), [`rules.${gone}`, `rules.${keep}`].sort());
  assert.deepEqual(record.conflicts.find((c) => c.path === `rules.${gone}`).versions,
    [null, { text: 'Drop me', when: 'on Fridays', mandatory: false, decision: 'Owner' }], 'the edited rule is kept whole');
  a.ws(ra, 'rule', 'set', site, keep, '--text', 'New text');
  a.ws(ra, 'rule', 'remove', site, gone);
  record = show();
  assert.equal(record.conflicts, undefined);
  assert.equal(record.rules[keep].text, 'New text');

  // A role conflict on site.docs is not settled by a role change on site.
  w.offline(() => b.ws(rb, 'project', 'repo', site, '--repo', 'https://example.test/acme/site.docs.git', '--role', 'manual'));
  a.ws(ra, 'project', 'repo', site, '--repo', 'https://example.test/acme/site.docs.git', '--role', 'handbook');
  b.ws(rb, 'sync');
  a.ws(ra, 'project', 'repo', site, '--role', 'frontend');
  assert.deepEqual(show().conflicts.map((c) => c.path), ['repos.example.test/acme/site.docs']);
  a.ws(ra, 'project', 'repo', site, '--repo', 'https://example.test/acme/site.docs.git', '--role', 'handbook');
  assert.equal(show().conflicts, undefined);

  // Keeping the current text while adding a condition settles the text conflict in one command.
  w.offline(() => b.ws(rb, 'rule', 'set', site, keep, '--text', 'Bob text'));
  a.ws(ra, 'rule', 'set', site, keep, '--text', 'Alice text');
  b.ws(rb, 'sync');
  a.ws(ra, 'rule', 'set', site, keep, '--text', 'Alice text', '--when', 'touching CSS');
  record = show();
  assert.equal(record.conflicts, undefined);
  assert.equal(record.rules[keep].when, 'touching CSS');

  // A combined edit with one bad field shares nothing.
  const before = w.commits();
  const bad = a.tool(workspace, ra, 'rule', 'set', site, keep, '--text', 'Use spaces', '--when', 'ask ops@acme.example first');
  assert.equal(bad.status, 2);
  assert.equal(w.commits(), before);
  assert.equal(show().rules[keep].text, 'Alice text');

  // A record someone wrote by hand with an email still refuses new emails and paths.
  const hand = join(w.base, 'hand');
  execFileSync('git', ['clone', '-q', w.team, hand], { env: a.env, stdio: 'ignore' });
  const file = join(hand, 'projects', `${site}.json`);
  writeFileSync(file, readFileSync(file, 'utf8').replace('"purpose": "Customer site"', '"purpose": "Ask jane@customer.example"'));
  execFileSync('git', ['-C', hand, 'commit', '-qam', 'Hand edit'], { env: a.env });
  execFileSync('git', ['-C', hand, 'push', '-q', 'origin', 'HEAD:main'], { env: a.env });
  assert.match(a.tool(workspace, ra, 'rule', 'add', site, '--text', 'Mail ops@acme.example', '--decision', 'Owner').stderr, /email/);
  assert.match(a.tool(workspace, ra, 'project', 'set', site, '--name', `${a.home}/secret`).stderr, /local path/);
  assert.match(a.ws(ra, 'project', 'set', site, '--name', 'Site EU'), /Saved and shared/);

  // An edit refused at sync is named at the next step.
  w.offline(() => b.ws(rb, 'rule', 'add', site, '--text', 'x'.repeat(1900), '--decision', 'Owner'));
  for (let n = 0; n < 16; n += 1) a.ws(ra, 'rule', 'add', site, '--text', String.fromCharCode(97 + n).repeat(1900), '--decision', 'Owner');
  assert.equal(b.run(rb, 'open', '--lane', 'fix', '--slug', 'big', '--request', 'Fix it').status, 0);
  const step = b.run(rb, 'next');
  assert.match(step.stdout, /1 team edit was not shared, the first because Project p-[0-9a-f]{10} is over 32768 bytes/);

  // Reading over a path and pushing over file:// is one repository.
  writeFileSync(join(a.home, '.gitconfig'), `${readFileSync(join(a.home, '.gitconfig'), 'utf8')}[url "file://${w.team}"]\n\tpushInsteadOf = ${w.team}\n`);
  assert.match(a.ws(ra, 'project', 'set', site, '--purpose', 'Pushed another way'), /Saved and shared/);
});

test('unclassified checkouts stay offline even after connecting a workspace', (t) => {
  const w = world(t);
  const a = w.member('local');
  const repo = a.checkout('notes', 'git@example.test:personal/notes.git');
  a.ws(repo, 'connect', w.team);
  const trace = join(a.home, 'trace');
  writeFileSync(trace, '');
  a.env.GIT_TRACE = trace;
  assert.equal(a.session(repo).stdout, '');
  assert.match(a.ws(repo, 'context'), /works locally/);
  assert.match(a.ws(repo, 'sync'), /nothing to sync/);
  assert.equal(a.run(repo, 'open', '--lane', 'fix', '--slug', 'private', '--request', 'Private notes').status, 0);
  assert.equal(a.run(repo, 'done', 'Diagnose').status, 0);
  assert.equal(a.run(repo, 'status', 'stopped', 'Private finish').status, 0);
  a.ws(repo, 'access', 'personal');
  assert.equal(a.session(repo).stdout, '');
  assert.equal(a.run(repo, 'open', '--lane', 'fix', '--slug', 'second', '--request', 'Keep private').status, 0);
  assert.equal(a.run(repo, 'done', 'Diagnose').status, 0);
  assert.equal(a.run(repo, 'status', 'stopped', 'Still private').status, 0);
  for (const args of [['project', 'add', '--name', 'Notes', '--purpose', 'Private'], ['task', 'list'], ['rule', 'show', 'p-x'], ['context', '--task', 't-x']]) {
    assert.equal(a.tool(workspace, repo, ...args).status, 2);
  }
  assert.doesNotMatch(readFileSync(trace, 'utf8'), /git (fetch|push|ls-remote|clone)\b/);
  assert.equal(w.commits(), 0);
});

test('personal choices override earlier team access across clones, explicit targets and offline replay', (t) => {
  const w = world(t);
  const a = w.member('alice');
  const app = a.checkout('app', 'git@example.test:acme/app.git');
  const other = a.checkout('other', 'https://example.test/acme/other');
  const clone = a.checkout('clone', 'https://EXAMPLE.test/ACME/App');
  const neighbor = a.checkout('neighbor', 'https://example.test/acme-extra/app');
  a.ws(app, 'connect', w.team);
  a.ws(app, 'access', 'team', '--origin', 'example.test/acme/app', '--origin', 'example.test/acme/other');
  assert.match(a.ws(neighbor, 'access'), /unclassified/);
  const id = a.id(a.ws(other, 'project', 'add', '--name', 'Other', '--purpose', 'Work'));
  w.offline(() => {
    a.ws(app, 'project', 'set', id, '--purpose', 'Queued from app');
    a.ws(other, 'project', 'repo', id, '--repo', 'https://example.test/acme/app');
  });
  a.ws(app, 'access', 'personal');
  assert.match(a.ws(clone, 'access'), /personal/);
  assert.equal(a.session(clone).stdout, '');
  assert.equal(a.tool(workspace, other, 'project', 'repo', id, '--repo', 'git@example.test:acme/app.git').status, 2);
  assert.equal(a.tool(workspace, other, 'project', 'add', '--name', 'Private', '--purpose', 'Private', '--repo', 'https://example.test/acme/app').status, 2);
  a.ws(other, 'sync');
  assert.doesNotMatch(w.history(), /Queued from app|acme\/app/);
});

test('an agent can register an unknown checkout in a named workspace without interaction', t => {
  const w = world(t);
  const a = w.member('alice');
  const repo = a.checkout('app', 'git@example.test:acme/app.git');
  a.ws(repo, 'connect', w.team, '--workspace', 'studio');
  assert.match(a.ws(repo, 'access'), /unclassified/);
  assert.equal(a.tool(workspace, repo, 'access', 'team', '--org', 'example.test/acme').status, 2);
  assert.match(a.ws(repo, 'access', 'team', '--workspace', 'studio'), /team studio/);
  assert.equal(w.commits(), 0);
  assert.match(a.ws(repo, 'project', 'add', '--name', 'Site', '--purpose', 'Work'), /Saved and shared/);
  assert.match(w.history(), /example.test\/acme\/app/);
  assert.equal(w.commits(), 1);
});

test('two workspaces route independently and replacing a destination never inherits permission', (t) => {
  const w = world(t);
  const a = w.member('alice');
  const app = a.checkout('app', 'git@example.test:acme/app.git');
  const docs = a.checkout('docs', 'git@example.test:acme/docs.git');
  const second = join(w.base, 'second.git');
  a.git(w.base, 'init', '-q', '--bare', '-b', 'main', second);
  a.ws(app, 'connect', w.team);
  a.ws(app, 'access', 'team');
  a.ws(docs, 'connect', second, '--workspace', 'client');
  a.ws(docs, 'access', 'team', '--workspace', 'client');
  a.ws(app, 'project', 'add', '--name', 'App', '--purpose', 'Storefront');
  a.ws(docs, 'project', 'add', '--name', 'Docs', '--purpose', 'Guide');
  assert.match(a.ws(docs, 'context'), /Docs/);
  assert.match(a.ws(app, 'context'), /App/);
  assert.doesNotMatch(w.history(), /Guide/);
  assert.doesNotMatch(a.git(second, 'log', '-p'), /Storefront/);
  assert.equal(a.tool(workspace, docs, 'project', 'add', '--name', 'App', '--purpose', 'No', '--repo', 'git@example.test:acme/app.git').status, 2);
  a.ws(app, 'connect', second);
  assert.match(a.ws(app, 'access'), /unclassified/);
  assert.equal(a.session(app).stdout, '');
});

test('approval never crosses ports on a shared Git host', (t) => {
  const w = world(t);
  const a = w.member('alice');
  const app = a.checkout('app', 'https://example.test:8443/group/notes.git');
  const privateRepo = a.checkout('notes', 'https://example.test:9443/group/notes.git');
  a.ws(app, 'connect', w.team);
  a.ws(app, 'access', 'team');
  assert.match(a.ws(privateRepo, 'access'), /unclassified/);
  assert.equal(a.tool(workspace, app, 'project', 'add', '--name', 'Docs', '--purpose', 'Guide', '--repo', 'https://example.test:9443/group/notes.git').status, 2);
  assert.equal(w.commits(), 0);
});

test('a similarly named local push destination is a different workspace', (t) => {
  const w = world(t);
  const a = w.member('alice');
  const app = a.checkout('app', 'git@example.test:acme/app.git');
  const other = w.team.slice(0, -4);
  a.git(w.base, 'init', '-q', '--bare', '-b', 'main', other);
  a.ws(app, 'connect', w.team);
  a.ws(app, 'access', 'team');
  a.git(join(a.store, 'team', 'repo'), 'remote', 'set-url', '--push', 'origin', other);
  a.ws(app, 'project', 'add', '--name', 'App', '--purpose', 'Storefront');
  assert.equal(a.git(other, 'rev-list', '--all'), '');
  a.ws(app, 'access', 'personal');
  assert.deepEqual(readdirSync(join(a.store, 'team', 'repo')).filter(name => name !== '.git'), []);
});

test('access refuses unsupported targets without changing the current checkout', (t) => {
  const w = world(t);
  const a = w.member('alice');
  const app = a.checkout('app', 'git@example.test:acme/app.git');
  for (const flags of [['--repo', 'https://example.test/acme/other'], ['other'], ['--org', ''], ['--org', 'a/b', '--org', 'c/d']]) {
    assert.equal(a.tool(workspace, app, 'access', 'personal', ...flags).status, 2);
    assert.match(a.ws(app, 'access'), /unclassified/);
  }
});

test('batch selection covers exactly 51 origins with retries and exact overrides', t => {
  const w = world(t);
  const a = w.member('member');
  const app = a.checkout('app', 'git@example.test:studio/app.git');
  a.ws(app, 'connect', w.team, '--workspace', 'studio');
  const origins = Array.from({ length: 51 }, (_, i) => 'example.test/studio/repo-' + i);
  const args = origins.flatMap(origin => ['--origin', origin]);
  const grant = ['access', 'rules', '--workspace', 'studio', ...args];
  assert.equal(a.ws(app, 'access', 'status', ...args).match(/unclassified/g).length, 51);
  for (let i = 0; i < 2; i++) assert.equal(a.ws(app, ...grant).match(/rules studio/g).length, 51);
  assert.match(a.ws(app, 'access'), /unclassified/);
  assert.match(a.ws(app, 'access', 'status', '--origin', 'example.test/studio/repo-51'), /unclassified/);
  assert.equal(a.tool(workspace, app, ...grant, '--origin', 'example.test/studio/*').status, 2);
  assert.equal(a.ws(app, 'access', 'personal', ...args).match(/personal/g).length, 51);
  assert.equal(w.commits(), 0);
});

test('rules-only hooks and ordinary runs never publish or replay waiting team edits', t => {
  const w = world(t);
  const a = w.member('member');
  const app = a.checkout('app', 'git@example.test:studio/app.git');
  a.ws(app, 'connect', w.team, '--workspace', 'studio');
  a.ws(app, 'access', 'team', '--workspace', 'studio');
  const id = a.id(a.ws(app, 'project', 'add', '--name', 'App', '--purpose', 'Published'));
  a.ws(app, 'rule', 'add', id, '--text', 'Keep labels short', '--mandatory', '--decision', 'Design review');
  w.offline(() => a.ws(app, 'project', 'set', id, '--purpose', 'Waiting locally'));
  const commits = w.commits();
  a.ws(app, 'access', 'rules', '--workspace', 'studio');
  assert.match(a.session(app).stdout, /Keep labels short/);
  assert.doesNotMatch(a.ws(app, 'context'), /Waiting locally/);
  assert.equal(a.tool(workspace, app, 'task', 'list').status, 2);
  assert.equal(a.tool(workspace, app, 'project', 'set', id, '--purpose', 'Private').status, 2);
  assert.equal(a.run(app, 'open', '--lane', 'fix', '--slug', 'private', '--request', 'Private notes').status, 0);
  assert.equal(a.run(app, 'done', 'Diagnose').status, 0);
  assert.equal(a.run(app, 'status', 'stopped', 'Private finish').status, 0);
  a.ws(app, 'sync');
  assert.equal(w.commits(), commits);
  a.ws(app, 'access', 'team', '--workspace', 'studio');
  a.ws(app, 'sync');
  assert.match(w.history(), /Waiting locally/);
  assert.doesNotMatch(w.history(), /Private notes|Private finish/);
});

test('reconnecting a workspace keeps waiting edits private until a new grant', t => {
  const w = world(t);
  const a = w.member('member');
  const app = a.checkout('app', 'git@example.test:studio/app.git');
  a.ws(app, 'connect', w.team);
  a.ws(app, 'access', 'team');
  const id = a.id(a.ws(app, 'project', 'add', '--name', 'App', '--purpose', 'Published'));
  w.offline(() => a.ws(app, 'project', 'set', id, '--purpose', 'Waiting locally'));
  const commits = w.commits();
  a.ws(app, 'connect', '--personal');
  a.ws(app, 'connect', w.team);
  assert.match(a.ws(app, 'access'), /rules default/);
  assert.match(a.session(app).stdout, /Rules only/);
  a.ws(app, 'sync');
  assert.equal(w.commits(), commits);
  a.ws(app, 'access', 'team');
  a.ws(app, 'sync');
  assert.match(w.history(), /Waiting locally/);
});

test('team approval never creates a shared task from a private run', t => {
  const w = world(t);
  const a = w.member('member');
  const app = a.checkout('app', 'git@example.test:studio/app.git');
  a.ws(app, 'connect', w.team);
  a.ws(app, 'access', 'team');
  a.ws(app, 'project', 'add', '--name', 'App', '--purpose', 'Published');
  const before = w.history();
  const trace = join(a.home, 'trace');
  a.env.GIT_TRACE = trace;
  assert.equal(a.run(app, 'open', '--lane', 'fix', '--slug', 'private', '--request', 'Private notes').status, 0);
  assert.equal(a.run(app, 'done', 'Diagnose').status, 0);
  assert.equal(a.run(app, 'status', 'stopped', 'Private finish').status, 0);
  assert.doesNotMatch(readFileSync(trace, 'utf8'), /git push\b/);
  assert.equal(w.history(), before);
});

test('rules-only ignores unpublished files and keeps separate mandatory rule acknowledgements', t => {
  const w = world(t);
  const a = w.member('member');
  const app = a.checkout('app', 'git@example.test:studio/app+.git');
  const docs = a.checkout('docs', 'git@example.test:studio/docs.git');
  a.ws(app, 'connect', w.team);
  a.ws(app, 'access', 'team');
  a.ws(docs, 'access', 'team');
  const id = a.id(a.ws(app, 'project', 'add', '--name', 'App', '--purpose', 'Published'));
  a.ws(docs, 'project', 'repo', id);
  const rule = a.rule(a.ws(app, 'rule', 'add', id, '--text', 'Shared policy', '--mandatory', '--decision', 'Review'));
  a.ws(app, 'access', 'rules');
  assert.match(a.ws(app, 'context'), /Shared policy/);
  w.offline(() => {
    a.ws(docs, 'rule', 'set', id, rule, '--text', 'Pending policy');
    const file = join(a.store, 'team', 'repo', 'projects', id + '.json');
    writeFileSync(file, readFileSync(file, 'utf8').replace('Shared policy', 'Unconfirmed policy'));
    const context = a.ws(app, 'context');
    assert.match(context, /Shared policy/);
    assert.doesNotMatch(context, /Unconfirmed policy|Pending policy|rules --ack/);
    assert.equal(a.run(app, 'open', '--lane', 'fix', '--slug', 'notes', '--request', 'Draft').status, 0);
  });
  a.ws(docs, 'sync');
  const published = a.ws(app, 'context');
  assert.match(published, /Pending policy/);
  assert.doesNotMatch(published, /rules --ack/);
  assert.match(a.ws(app, 'access', 'status', '--origin', 'example.test/studio/app+'), /rules default/);
});

test('switching to rules-only still reports a mandatory change since the last team read', t => {
  const w = world(t);
  const a = w.member('member');
  const app = a.checkout('app', 'git@example.test:studio/app.git');
  a.ws(app, 'connect', w.team);
  a.ws(app, 'access', 'team');
  const id = a.id(a.ws(app, 'project', 'add', '--name', 'App', '--purpose', 'Published'));
  const rule = a.rule(a.ws(app, 'rule', 'add', id, '--text', 'First policy', '--mandatory', '--decision', 'Review'));
  assert.match(a.ws(app, 'context'), /First policy/);
  const b = w.member('editor');
  const other = b.checkout('app', 'git@example.test:studio/app.git');
  b.ws(other, 'connect', w.team);
  b.ws(other, 'access', 'team');
  b.ws(other, 'rule', 'set', id, rule, '--text', 'New policy');
  const clone = join(b.store, 'team', 'repo');
  writeFileSync(join(clone, 'projects', 'p-aaaaaaaaaa.json'), 'null');
  b.git(clone, 'add', '.');
  b.git(clone, 'commit', '-qm', 'Include an empty project');
  b.git(clone, 'push', '-q', 'origin', 'main');
  a.ws(app, 'access', 'rules');
  assert.match(a.ws(app, 'context'), /First policy[\s\S]*New policy[\s\S]*rules --ack/);
});

test('fresh checkouts use published role rules and require a choice across workspaces', t => {
  const w = world(t);
  const a = w.member('author');
  const app = a.checkout('app', 'git@example.test:studio/app.git');
  a.ws(app, 'connect', w.team);
  a.ws(app, 'access', 'team');
  const id = a.id(a.ws(app, 'project', 'add', '--name', 'App', '--purpose', 'Published', '--role', 'site'));
  a.ws(app, 'rule', 'add', id, '--text', 'Check links', '--role', 'site', '--mandatory', '--decision', 'Review');
  a.ws(app, 'rule', 'add', id, '--text', 'Check schemas', '--role', 'api', '--mandatory', '--decision', 'Review');
  const b = w.member('reader');
  const clone = b.checkout('renamed', 'https://EXAMPLE.test/Studio/App');
  b.ws(clone, 'connect', w.team, '--workspace', 'studio');
  assert.match(b.ws(clone, 'access', 'list'), /studio .*\n.*App.*example.test\/studio\/app/);
  assert.match(b.ws(clone, 'access'), /rules studio/);
  assert.deepEqual(permissions(b.store).repositories, [{ origin: 'example.test/studio/app', mode: 'rules', name: 'studio', destination: w.team }]);
  const context = b.session(clone).stdout;
  assert.match(context, /Check links/);
  assert.doesNotMatch(context, /Check schemas/);
  assert.equal(b.tool(workspace, clone, 'task', 'list').status, 2);
  assert.equal(b.run(clone, 'open', '--lane', 'fix', '--slug', 'private', '--request', 'Private text').status, 0);
  a.ws(app, 'rule', 'add', id, '--text', 'Check styles', '--mandatory', '--decision', 'Review');
  const held = b.run(clone, 'next');
  assert.equal(held.status, 2);
  assert.match(held.stderr, /Check styles/);
  b.ws(clone, 'rules', '--ack');
  assert.equal(b.run(clone, 'next').status, 0);
  const second = join(w.base, 'other.git');
  a.git(w.base, 'clone', '-q', '--bare', w.team, second);
  b.ws(clone, 'connect', second, '--workspace', 'client');
  assert.match(b.ws(clone, 'access'), /Choose a workspace.*client.*studio/);
  assert.match(b.session(clone).stdout, /Choose a workspace/);
  const ambiguous = b.tool(workspace, clone, 'access', 'team');
  assert.equal(ambiguous.status, 2);
  assert.match(ambiguous.stderr, /access team --workspace/);
  assert.deepEqual(permissions(b.store).repositories[0].choices, ['client', 'studio']);
  assert.equal(b.run(clone, 'next').status, 2);
  b.ws(clone, 'access', 'rules', '--workspace', 'studio');
  assert.match(b.ws(clone, 'context'), /Check styles/);
  assert.equal(b.run(clone, 'status', 'stopped', 'Private finish').status, 0);
  b.ws(clone, 'access', 'personal');
  assert.equal(b.session(clone).stdout, '');
  assert.doesNotMatch(w.history(), /Private text/);
});

test('every access transition agrees with the panel and rejects stale writes', t => {
  const w = world(t);
  const a = w.member('member');
  const key = 'example.test/studio/shop';
  const repo = a.checkout('shop', 'https://' + key);
  a.ws(repo, 'connect', w.team);
  const modes = ['team', 'rules', 'personal'];
  for (const before of modes) {
    for (const after of modes) {
      changeAccess(a.store, [key], before, 'default');
      const snapshot = permissions(a.store);
      changeAccess(a.store, [key], after, 'default', snapshot.version);
      const current = permissions(a.store);
      assert.equal(current.repositories[0].mode, after);
      const team = createTeam(a.store, key);
      assert.equal(team.canRead(), after !== 'personal');
      assert.equal(team.teamMode(), after === 'team');
      if (before === after) assert.equal(current.version, snapshot.version);
      else assert.throws(() => changeAccess(a.store, [key], before, 'default', snapshot.version), /changed/);
    }
  }
  assert.equal(w.commits(), 0);
});

test('encoded checkout names allow an exact choice and revocation', t => {
  const w = world(t);
  const a = w.member('member');
  const app = a.checkout('app', 'https://example.test/studio/shop%20site.git');
  a.ws(app, 'connect', w.team);
  assert.match(a.ws(app, 'access', 'team'), /team default/);
  assert.match(a.ws(app, 'access', 'personal'), /personal/);
  assert.equal(a.tool(workspace, app, 'task', 'list').status, 2);
});

test('one broken published project cannot block unrelated checkouts', t => {
  const w = world(t);
  const a = w.member('member');
  const app = a.checkout('app', 'https://example.test/studio/app.git');
  const other = a.checkout('other', 'https://example.test/studio/other.git');
  a.ws(app, 'connect', w.team);
  a.ws(app, 'access', 'team');
  a.ws(app, 'project', 'add', '--name', 'App', '--purpose', 'Published');
  const clone = join(a.store, 'team', 'repo');
  writeFileSync(join(clone, 'projects', 'p-0123456789.json'), '{');
  a.git(clone, 'add', '.');
  a.git(clone, 'commit', '-qm', 'Include incomplete project data');
  a.git(clone, 'push', '-q', 'origin', 'main');
  assert.match(a.ws(other, 'access'), /unclassified/);
  assert.match(a.ws(other, 'context'), /works locally/);
  assert.equal(permissions(a.store).repositories[0].mode, 'team');
});

test('a malformed update keeps the last published mandatory rules in force', t => {
  const w = world(t);
  const a = w.member('member');
  const app = a.checkout('app', 'https://example.test/studio/app.git');
  a.ws(app, 'connect', w.team);
  a.ws(app, 'access', 'team');
  const id = a.id(a.ws(app, 'project', 'add', '--name', 'App', '--purpose', 'Published'));
  a.ws(app, 'rule', 'add', id, '--text', 'Check links', '--mandatory', '--decision', 'Review');
  const b = w.member('reader');
  const clone = b.checkout('app', 'git@example.test:studio/app.git');
  b.ws(clone, 'connect', w.team);
  assert.match(b.ws(clone, 'context'), /Check links/);
  const source = join(a.store, 'team', 'repo');
  a.git(source, 'branch', 'side');
  a.ws(app, 'rule', 'add', id, '--text', 'Check styles', '--mandatory', '--decision', 'Review');
  a.git(source, 'switch', '-q', 'side');
  writeFileSync(join(source, 'projects', id + '.json'), '{');
  a.git(source, 'commit', '-qam', 'Publish an incomplete update');
  a.git(source, 'switch', '-q', 'main');
  a.git(source, 'merge', '-q', '-X', 'theirs', '--no-edit', 'side');
  a.git(source, 'push', '-q', 'origin', 'main');
  assert.match(b.ws(clone, 'context'), /Check links/);
  assert.match(b.session(clone).stdout, /Check styles/);
  assert.match(b.ws(clone, 'access'), /rules default/);
});

test('manual full transfer installs media without holding the active sync lock or publishing queued edits', t => {
  const w = world(t);
  const a = w.member('alice');
  const repo = a.checkout('shop', 'git@example.test:acme/shop.git');
  a.ws(repo, 'connect', w.team);
  a.ws(repo, 'access', 'team');
  const project = a.id(a.ws(repo, 'project', 'add', '--name', 'Shop', '--purpose', 'Examples'));
  const bin = join(w.base, 'git-tools');
  mkdirSync(bin);
  const real = execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();
  const b = w.member('bob', { PATH: `${bin}:${process.env.PATH}` });
  const checkout = b.checkout('shop', 'git@example.test:acme/shop.git');
  const source = join(a.store, 'team/repo');
  const filename = 'projects/work/media/' + 'a'.repeat(64) + '.png';
  mkdirSync(join(source, 'projects/work/media'), { recursive: true });
  const publish = text => {
    writeFileSync(join(source, filename), text);
    a.git(source, 'add', filename);
    a.git(source, 'commit', '-qm', 'Add sample media');
    a.git(source, 'push', '-q', 'origin', 'main');
  };
  publish('first');
  writeFileSync(join(bin, 'git'), `#!/bin/sh
if [ "$1" = clone ] && [ -d "${b.store}/team/sync.lock" ]; then exit 13; fi
exec "${real}" "$@"
`);
  chmodSync(join(bin, 'git'), 0o755);
  assert.match(b.ws(checkout, 'connect', w.team, '--full'), /Connected/);
  const file = join(b.store, 'team/repo', filename);
  assert.equal(readFileSync(file, 'utf8'), 'first');
  b.ws(checkout, 'access', 'team');
  w.offline(() => b.ws(checkout, 'project', 'set', project, '--purpose', 'Queued draft'));
  publish('second');
  a.git(w.team, 'branch', 'preview', 'main');
  a.git(w.team, 'symbolic-ref', 'HEAD', 'refs/heads/preview');
  const commits = w.commits();
  assert.match(b.ws(checkout, 'sync', '--full'), /Downloaded/);
  assert.equal(readFileSync(file, 'utf8'), 'second');
  assert.equal(w.commits(), commits);
  assert.equal(JSON.parse(readFileSync(join(b.store, 'team/config.json'), 'utf8')).branch, 'main');
  assert.match(b.ws(checkout, 'sync'), /^Shared/);
  assert.match(w.history(), /Queued draft/);
  assert.equal(readFileSync(file, 'utf8'), 'second');
});
