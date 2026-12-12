#!/usr/bin/env bash
set -euo pipefail
git init -q -b main
git config user.name Tester
git config user.email tester@example.invalid
git remote add origin https://example.test/team/shop.git
git commit -qm Initialize --allow-empty

printf '.oner/\n' > .gitignore
git add .gitignore
git commit -qm 'Keep eval state local'

team="$PWD/.oner/team.git"
store="$PWD/.oner/eval-workspace/team"
git init -q --bare -b main "$team"
seed="$PWD/.oner/seed"
git init -q -b main "$seed"
mkdir -p "$seed/projects" "$seed/tasks" "$store"
printf '{"format":1}\n' > "$seed/oner.json"
cat > "$seed/projects/p-0000000001.json" <<'JSON'
{"id":"p-0000000001","name":"Demo","purpose":"Sample shop","repos":{"example.test/team/shop":{"role":"product"}},"uses":[],"rules":{}}
JSON
cat > "$seed/tasks/t-3fd6a2be4705a6c18c9bfb22.json" <<'JSON'
{"id":"t-3fd6a2be4705a6c18c9bfb22","project":"p-0000000001","repo":"example.test/team/shop","outcome":"DEMO-12","tracker":"https://tracker.example.test/work/demo-12","goal":"Show receipt totals","disposition":"queued"}
JSON
git -C "$seed" add -A
git -C "$seed" -c user.name=Tester -c user.email=tester@example.invalid commit -qm 'Seed the team task'
cat > "$team/hooks/post-receive" <<HOOK
#!/bin/sh
git show refs/heads/main:tasks/t-3fd6a2be4705a6c18c9bfb22.json > "$PWD/.oner/on-team.json"
HOOK
chmod +x "$team/hooks/post-receive"
git -C "$seed" push -q "$team" main
git clone -q "$team" "$store/repo"
node --input-type=module - "$store" "$team" <<'JS'
import { writeFileSync } from 'node:fs';
const [store, remote] = process.argv.slice(2);
writeFileSync(`${store}/config.json`, JSON.stringify({ mode: 'team', remote, branch: 'main' }));
JS
