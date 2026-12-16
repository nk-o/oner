#!/usr/bin/env bash
set -euo pipefail
git init -q -b main
git config user.name eval
git config user.email eval@example.invalid
git commit -qm 'Fixes EXAMPLE-42' --allow-empty
