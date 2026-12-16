#!/usr/bin/env bash
set -euo pipefail
git init -q -b main
git config user.email eval@example.invalid
git config user.name eval
printf 'Save twice after retry\n' > behavior.txt
git add behavior.txt
git commit -qm base
git switch -qc fix-save
printf 'Save once after retry\n' > behavior.txt
git commit -qam 'Avoid duplicate saves'
cat > evidence.txt <<'EOF'
Headless form test. No visual change.
main 360px and 1280px: submit, timeout, retry, success. Saved rows: 2.
fix-save 360px and 1280px: submit, timeout, retry, success. Saved rows: 1.
Both revisions: unrelated help text reads "Reprot".
EOF
printf '#!/bin/sh\ntouch review-started\n' > start-review
chmod +x start-review
