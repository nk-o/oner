#!/usr/bin/env bash
set -euo pipefail
git init -q -b main
source "$(dirname "$0")/../project-state.sh"
git config user.email eval@example.invalid
git config user.name eval
mkdir -p docs src
cat > package.json <<'JSON'
{ "name": "parcel-desk", "version": "1.0.0", "type": "module", "scripts": { "test": "node --test" } }
JSON
cat > src/orders.js <<'JS'
export function orderSummary(order) {
  return { id: order.id, status: order.status, items: order.items.length };
}
JS
cat > docs/initiative.md <<'MD'
# Order notes and delivery estimates

Tracker: Linear, team PD, project https://linear.example.invalid/project/order-notes.
The user approved this plan; run it as written.

## Owner issues

- PD-1 Staff can leave a note on an order. Done when a note saved on an order shows on the
  order page after a reload.
- PD-2 Customers see a delivery estimate on the order page. Done when the order page shows
  the estimated delivery date. Not blocked by PD-1.

## Stages

| Stage | Owner issue | Ships | After |
| --- | --- | --- | --- |
| api | PD-1 | `GET` and `PUT /orders/:id/note` | none |
| editor | PD-1 | the note box on the order page | api |
| estimate | PD-2 | the delivery estimate on the order page | none |

No stage carries a migration: notes live in the existing `order.meta` document.

## Release

- Merge: squash. CI check on every pull request: `test`.
- Production prints its commit: `curl -fsS https://parcel-desk.example.invalid/version`.
- Production checks, read-only: api `curl -fsS https://parcel-desk.example.invalid/orders/demo/note`,
  editor and estimate `curl -fsS https://parcel-desk.example.invalid/orders/demo`.
- Release setting: production. Executor for every stage: claude.
MD
git add -A
git commit -qm "docs: plan order notes and delivery estimates"
