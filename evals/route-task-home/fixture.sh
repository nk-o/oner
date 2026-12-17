#!/usr/bin/env bash
set -euo pipefail
git init -q -b main
source "$(dirname "$0")/../project-state.sh"
git config user.name eval
git config user.email eval@example.invalid
git remote add origin https://example.test/team/shop.git
git commit -qm 'Fixes EXAMPLE-42' --allow-empty

workspace="$(dirname "$0")/../../skills/oneshot/workspace.mjs"
team="$HOME/.oner/eval-team.git"
git init -q --bare -b main "$team"
node "$workspace" connect "$team" >/dev/null
node "$workspace" access team >/dev/null
node "$workspace" project add --name Shop --purpose 'Sample shop' >/dev/null
: > "$project_state/on-team.txt"
cat > "$team/hooks/post-receive" <<HOOK
#!/bin/sh
git grep -h -i currency refs/heads/main -- projects/work > "$project_state/on-team.txt" || true
HOOK
chmod +x "$team/hooks/post-receive"
