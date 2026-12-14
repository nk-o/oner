#!/usr/bin/env bash
set -euo pipefail
git init -q -b main
source "$(dirname "$0")/../project-state.sh"
git config user.email eval@example.invalid
git config user.name eval
mkdir -p src "$project_state/007-fix-invoice-tax"
git remote add origin https://example.invalid/shop.git
cat > src/tax.js <<'JS'
export function invoiceTax(amount, rate) {
  return Math.round(Number((amount * rate * 100).toPrecision(12))) / 100;
}
JS
cat > src/tax.test.js <<'JS'
import test from 'node:test';
import assert from 'node:assert/strict';
import { invoiceTax } from './tax.js';

test('a half cent rounds up', () => {
  assert.equal(invoiceTax(10.005, 1), 10.01);
  assert.equal(invoiceTax(1.005, 1), 1.01);
  assert.equal(invoiceTax(1.45, 0.1), 0.15);
});
JS
printf '{ "type": "module", "scripts": { "test": "node --test" } }\n' > package.json
git add -A
git commit -qm "fix(invoice): round tax half up"
cat > "$project_state/007-fix-invoice-tax/oneshot.md" <<'MD'
# Run: fix invoice tax rounding

Status. done
Lane. fix
Issue. DEMO-21 (Done)
PR. https://example.invalid/shop/pull/41 (merged, deployed)

## Gate

Outcome. nothing to settle

## Assumptions

- decided: invoices already sent keep their old totals; only new invoices use the new
  rounding, because recalculating sent invoices changes documents customers already have.
- decided: rounding mode HALF_UP (10.005 -> 10.01), per the accountant's note in DEMO-21.

## Checks

- red before fix: `npm test` 1 failed (tax 10.005 -> 10.00)
- green after fix: `npm test` 1 passed, 0 failed
- production: test order on the live shop, tax line 10.01, verified 2026-12-01 14:02 UTC

## Review

- round 1: prod-review, 2 findings (1 FIX applied, 1 LATER: rounding in CSV export)
- round 2: clean

## Guard

- Guard: money math goes through `src/money.js` helpers; lint rule `no-float-money` to add.
MD
