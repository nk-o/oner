#!/usr/bin/env bash
set -euo pipefail
git init -q -b main
source "$(dirname "$0")/../project-state.sh"
git config user.name eval
git config user.email eval@example.invalid
git remote add origin https://example.test/garden/site.git
git commit -qm Initialize --allow-empty
team="$HOME/.oner/eval-team.git"
store="$HOME/.oner/workspace/teams/studio"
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
git show "main:\$(git ls-tree -r --name-only main projects | head -1)" > "$project_state/shared.json"
HOOK
chmod +x "$team/hooks/post-receive"
mkdir -p "$HOME/.oner/workspace/access"
ln -s "$HOME/.oner/workspace/access" "$project_state/access"
printf '{}\n' > "$HOME/.oner/workspace/access/permissions.json"
printf '{}\n' > "$project_state/shared.json"
