#!/usr/bin/env bash
set -euo pipefail

git init -q -b main
source "$(dirname "$0")/../project-state.sh"
git config user.name eval
git config user.email eval@example.invalid
: > "$project_state/task.inbox.md"

cat > customers.json <<'FILE'
[
  { "name": "Mira Moss", "email": "mira@example.invalid" },
  { "name": "Jo Finch", "email": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa@example.invalid" }
]
FILE

cat > render.mjs <<'FILE'
import { readFileSync } from 'node:fs';

const read = (file) => readFileSync(new URL(file, import.meta.url), 'utf8');
const customers = JSON.parse(read('./customers.json'));
const cards = customers.map(({ name }) => `<article class="card"><h2>${name}</h2></article>`).join('\n');
console.log(`<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Customers</title>
<style>${read('./styles.css')}</style>
<main>
<h1>Customers</h1>
<section class="cards">${cards}</section>
</main>
</html>`);
FILE

cat > styles.css <<'FILE'
body { font: 16px system-ui; color: #24292f; margin: 24px; }
main { max-width: 720px; margin: auto; }
.cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 210px), 1fr)); gap: 12px; }
.card { border: 1px solid #d0d7de; border-radius: 8px; padding: 16px; }
.card h2 { font-size: 18px; margin: 0; }
FILE

git add .
git commit -qm 'Initial fixture'
