import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, test } from 'node:test';

const SCRIPT = fileURLToPath(new URL('../skills/pr/attach.mjs', import.meta.url));

const FAKE_GH = `#!/usr/bin/env node
const fs = require('node:fs');
const store = process.env.FAKE_GH_STORE;
const args = process.argv.slice(2);
fs.appendFileSync(store + '.calls', JSON.stringify({ args, cwd: process.cwd() }) + '\\n');
if (args[0] === 'auth' && args[1] === 'token') { console.log(process.env.FAKE_GH_TOKEN ?? 'gho_test'); process.exit(0); }
if (args[1] === 'edit' && args[2] === '--help') { console.log(process.env.FAKE_GH_HELP ?? '--attach file'); process.exit(0); }
if (args[1] === 'edit') {
  let body = fs.readFileSync(args[args.indexOf('--body-file') + 1], 'utf8');
  for (let i = 0; i < args.length; i++) {
    if (args[i] !== '--attach') continue;
    const file = args[i + 1];
    if (process.env.FAKE_GH_DROP === file) continue;
    const url = 'https://github.com/user-attachments/assets/' + file.slice(2);
    body = body.includes('](' + file + ')') ? body.split('](' + file + ')').join('](' + url + ')') : body + '\\n' + url + '\\n';
  }
  fs.writeFileSync(store, body);
  process.exit(0);
}
if (args[1] === 'view') { process.stdout.write(fs.existsSync(store) ? fs.readFileSync(store, 'utf8') : ''); process.exit(0); }
process.exit(3);
`;

let dir;
let bin;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'pr-attach-'));
  bin = join(dir, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'gh'), FAKE_GH);
  chmodSync(join(bin, 'gh'), 0o755);
});

afterEach(() => rmSync(dir, { recursive: true, force: true }));

function run(body, files, extra = [], env = {}) {
  const media = join(dir, 'media');
  mkdirSync(media);
  for (const f of files) writeFileSync(join(media, f), 'x');
  writeFileSync(join(media, 'body.md'), body);
  const store = join(dir, 'remote-body');
  const res = spawnSync(process.execPath, [SCRIPT, 'https://github.com/o/r/pull/7', join(media, 'body.md'), ...extra], {
    encoding: 'utf8',
    env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, FAKE_GH_STORE: store, ...env },
  });
  let remote = '';
  try {
    remote = readFileSync(store, 'utf8');
  } catch {}
  return { ...res, remote };
}

const BODY = 'Fix.\n\n| Before | After |\n| --- | --- |\n| ![old](./before.png) | ![new](./after.png) |\n';

test('uploads each capture the body references and leaves no local path', () => {
  const r = run(BODY, ['before.png', 'after.png']);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.remote, /!\[old\]\(https:\/\/github\.com\/user-attachments\/assets\/before\.png\)/);
  assert.match(r.remote, /!\[new\]\(https:\/\/github\.com\/user-attachments\/assets\/after\.png\)/);
  assert.doesNotMatch(r.remote, /\]\(\.\//);
});

test('a recording lands as a bare URL line', () => {
  const r = run('Fix.\n', ['flow.mp4'], ['flow.mp4']);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.remote, /^https:\/\/github\.com\/user-attachments\/assets\/flow\.mp4$/m);
});

test('a referenced capture missing from the folder fails before any upload', () => {
  const r = run(BODY, ['before.png']);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /after\.png/);
  assert.equal(r.remote, '');
});

test('an upload gh dropped fails the run and names the broken image', () => {
  const r = run(BODY, ['before.png', 'after.png'], [], { FAKE_GH_DROP: './after.png' });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /still local in the pull request body: \.\/after\.png/);
});

test('a gh without --attach fails and says where the captures are', () => {
  const r = run(BODY, ['before.png', 'after.png'], [], { FAKE_GH_HELP: 'no such flag' });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /captures stay in .*media/);
  assert.equal(r.remote, '');
});

test('a GitHub App token fails before any upload and says to publish the captures', () => {
  const r = run(BODY, ['before.png', 'after.png'], [], { FAKE_GH_TOKEN: 'ghu_test' });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /GitHub App token; publish \.\/before\.png, \.\/after\.png at public URLs/);
  assert.equal(r.remote, '');
});

test('a body already on public URLs passes with an App token', () => {
  const r = run('Fix.\n\n![new](https://ampcode.com/user-content/artifacts/a.png)\n', [], [], { FAKE_GH_TOKEN: 'ghu_test' });
  assert.equal(r.status, 0, r.stderr);
});
