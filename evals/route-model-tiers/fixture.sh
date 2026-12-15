#!/usr/bin/env bash
set -euo pipefail
git init -q -b main
git config user.email eval@example.invalid
git config user.name eval
git commit -qm "Start the routing exercise" --allow-empty
