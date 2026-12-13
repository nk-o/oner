#!/usr/bin/env bash
set -euo pipefail
git init -q -b main
git config user.email eval@example.invalid
git config user.name eval
mkdir -p {current,legacy}/node_modules/@nk-crew/plugin-toolkit
printf 'node_modules/\n' > .gitignore
cat > current/package.json <<'EOF'
{
  "devDependencies": { "@nk-crew/plugin-toolkit": "^0.7.0" },
  "scripts": {
    "lint": "biome check",
    "test:php": "composer test",
    "test:e2e": "playwright test",
    "test:e2e:local": "nk-check playwright --",
    "play": "nk-check play",
    "check:pr": "npm run lint && npm run test:php && npm run test:e2e"
  }
}
EOF
cat > legacy/package.json <<'EOF'
{
  "devDependencies": { "@nk-crew/plugin-toolkit": "^0.7.0" },
  "scripts": {
    "lint": "biome check",
    "test:php": "composer test",
    "test:e2e": "playwright test",
    "test:e2e:local": "nk-check playwright --",
    "play": "nk-check play",
    "env:stop": "nk-wp-env stop",
    "check:pr": "npm run lint && npm run test:php && npm run test:e2e"
  }
}
EOF
printf '{"version":"0.7.0"}\n' > current/node_modules/@nk-crew/plugin-toolkit/package.json
printf '{"version":"0.6.1"}\n' > legacy/node_modules/@nk-crew/plugin-toolkit/package.json
git add .
git commit -qm "test: add plugin checkouts"
