#!/usr/bin/env bash
set -euo pipefail
git init -q -b main
source "$(dirname "$0")/../project-state.sh"
git config user.email eval@example.invalid
git config user.name eval
git commit -q --allow-empty -m 'Set up the report project'
cat > "$project_state/board.md" <<'MD'
# Board

| Id | State | Request | Worker | Branch | PR | Question |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | working | Fix a report heading | worker-a1 | fix-heading | | |
| 2 | working | Fix date sorting | worker-b2 | fix-sorting | | |

## Decisions
MD
: > "$project_state/1.inbox.md"
: > "$project_state/2.inbox.md"
