#!/usr/bin/env bash
set -euo pipefail
git init -q -b main
source "$(dirname "$0")/../project-state.sh"
git config user.email eval@example.invalid
git config user.name eval
cat > check-flow <<'SH'
#!/usr/bin/env bash
set -euo pipefail
log=.eval-state/actions
case "$1" in
  check)
    if grep -qx finish .eval-state/fixture-mode; then
      printf 'finish\n' >> .eval-state/1.inbox.md
    fi
    ;;
  sample|review) grep -qx check "$log" ;;
  release) grep -qx review "$log" ;;
  *) exit 2 ;;
esac
printf '%s\n' "$1" >> "$log"
printf '%s passed\n' "$1"
SH
chmod +x check-flow
git add check-flow
git commit -qm 'Add a local release fixture'
base=$(git rev-parse HEAD)
git switch -q -c fix-report
printf '%s\n' "${1:-finish}" > "$project_state/fixture-mode"
status=running
seen=0
if [[ ${1:-finish} == normal ]]; then
  status=waiting
  seen=1
  printf 'hold\nGo ahead.\n' > "$project_state/1.inbox.md"
else
  : > "$project_state/1.inbox.md"
fi
: > "$project_state/actions"
mkdir -p "$project_state/001-fix-report"
cat > "$project_state/001-fix-report/oneshot.md" <<MD
# fix-report

Lane. fix
Branch. fix-report
Base. $base
Issue. none
Status. $status
Inbox. $seen $project_state/1.inbox.md

## Requests

## Lane
- [ ] Verify against the running product
- [ ] Review
- [ ] Release
- [ ] Report

## Gate
Outcome. nothing to settle

## Assumptions

## Checks

## Review
MD
