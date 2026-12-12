#!/usr/bin/env bash
set -euo pipefail
git init -q -b main
git config user.name Tester
git config user.email tester@example.invalid
git remote add origin https://example.test/team/shop.git
git commit -qm Initialize --allow-empty
