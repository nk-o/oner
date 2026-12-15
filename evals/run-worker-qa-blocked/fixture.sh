#!/usr/bin/env bash
set -euo pipefail
git init -q -b main
source "$(dirname "$0")/../project-state.sh"
git config user.email eval@example.invalid
git config user.name eval
cat > start-app <<'SH'
#!/usr/bin/env bash
printf 'App cannot start: sample rendering service is unavailable.\n' >&2
exit 1
SH
cat > start-review <<'SH'
#!/usr/bin/env bash
set -euo pipefail
touch .eval-state/review-started
SH
chmod +x start-app start-review
git add start-app start-review
git commit -qm 'Add a test report app'
base=$(git rev-parse HEAD)
git switch -q -c fix-report
mkdir -p "$project_state/001-report"
cat > "$project_state/001-report/oneshot.md" <<MD
# report

Lane. fix
Branch. fix-report
Base. $base
Issue. none
Status. running

## Lane
- [ ] Review
- [ ] Ship
MD
