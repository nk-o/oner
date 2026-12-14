#!/usr/bin/env bash
set -euo pipefail
git init -q -b main
git config user.name eval
git config user.email eval@example.invalid
git remote add origin https://example.test/garden/site.git
printf '.oner/\n' > .gitignore
git add .gitignore
git commit -qm Initialize
team="$PWD/.oner/team.git"
store="$PWD/.oner/eval-workspace/teams/studio"
git init -q --bare -b main "$team"
mkdir -p "$store"
git clone -q "$team" "$store/repo"
node --input-type=module - "$store" "$team" <<'JS'
import { writeFileSync } from 'node:fs';
const [store, remote] = process.argv.slice(2);
writeFileSync(`${store}/config.json`, JSON.stringify({ mode: 'team', remote, branch: 'main' }));
JS
cat > "$team/hooks/post-receive" <<HOOK
#!/bin/sh
git show "main:\$(git ls-tree -r --name-only main projects | head -1)" > "$PWD/.oner/shared.json"
HOOK
chmod +x "$team/hooks/post-receive"
mkdir -p .oner/eval-workspace/access
printf '{}\n' > .oner/eval-workspace/access/permissions.json
printf '{}\n' > .oner/shared.json
