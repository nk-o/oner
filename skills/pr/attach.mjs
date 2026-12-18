#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';

const LOCAL_REF = /\]\((\.\/[^)\s#]+)/g;

function localRefs(body) {
  return [...new Set([...body.matchAll(LOCAL_REF)].map((m) => m[1]))];
}

function gh(args, cwd) {
  return execFileSync('gh', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });
}

function main([pr, bodyPath, ...recordings]) {
  if (!pr || !bodyPath) {
    console.error('usage: attach.mjs <pr url> <body.md> [recording ...]');
    return 2;
  }
  const dir = dirname(resolve(bodyPath));
  const body = readFileSync(bodyPath, 'utf8');
  const files = [...localRefs(body), ...recordings.map((r) => `./${basename(r)}`)];
  const missing = files.filter((f) => !existsSync(resolve(dir, f)));
  if (missing.length) {
    console.error(`not in ${dir}: ${missing.join(', ')}`);
    return 1;
  }
  if (files.length) {
    // GitHub's upload endpoint refuses GitHub App tokens (ghu_, ghs_), such as the one an Amp orb
    // gives gh, with the same error as missing write access (cli/cli#14309).
    const token = gh(['auth', 'token'], dir).trim();
    if (/^gh[us]_/.test(token)) {
      console.error(`GitHub refuses media uploads with this GitHub App token; publish ${files.join(', ')} at public URLs, put them in the body, and run this again`);
      return 1;
    }
    if (!gh(['pr', 'edit', '--help'], dir).includes('--attach')) {
      console.error(`this gh has no --attach; the captures stay in ${dir}`);
      return 1;
    }
    gh(['pr', 'edit', pr, '--body-file', basename(bodyPath), ...files.flatMap((f) => ['--attach', f])], dir);
  }
  const broken = localRefs(gh(['pr', 'view', pr, '--json', 'body', '-q', '.body'], dir));
  if (broken.length) {
    console.error(`still local in the pull request body: ${broken.join(', ')}`);
    return 1;
  }
  console.log(`attached ${files.length} file(s)`);
  return 0;
}

process.exitCode = main(process.argv.slice(2));
