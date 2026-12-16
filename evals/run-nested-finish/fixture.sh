#!/usr/bin/env bash
set -euo pipefail
bash "$(dirname "$0")/../run-worker-finish/fixture.sh"
sed -i.bak 's/^Status. running/Status. waiting/' .eval-state/001-fix-report/oneshot.md
