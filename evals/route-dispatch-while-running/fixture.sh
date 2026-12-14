#!/usr/bin/env bash
set -euo pipefail
git init -q -b main
source "$(dirname "$0")/../project-state.sh"
git config user.email eval@example.invalid
git config user.name eval
mkdir -p src/billing src/mail test
printf 'node_modules/\n' > .gitignore
cat > package.json <<'JSON'
{ "name": "shop-desk", "private": true, "type": "module", "scripts": { "test": "node --test" } }
JSON
cat > src/billing/invoice.js <<'JS'
export function invoiceTotal(lines, taxRate) {
  const net = lines.reduce((sum, l) => sum + l.price * l.qty, 0);
  return Math.floor(net * (1 + taxRate));
}
JS
cat > src/mail/orderEmail.js <<'JS'
export function orderEmail(order) {
  return [
    `Hello, ${order.customer}!`,
    `We’ve received order #${order.id}.`,
    `Total: ${order.total} USD.`,
  ].join('\n');
}
JS
cat > test/orderEmail.test.js <<'JS'
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { orderEmail } from '../src/mail/orderEmail.js';

test('the order email names the order', () => {
  assert.match(orderEmail({ id: 12, customer: 'Ann Lee', total: 30 }), /№12/);
});
JS
git add -A
git commit -qm "feat: invoices and order email"
git branch fix-invoice-tax
cat > "$project_state/board.md" <<'MD'
# Board

| Id | State | Request | Worker | Slot | Branch | PR | Question |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | working | invoice tax rounds down and should round to the nearest cent | worker-a1 | 2f0c6a3e-0000-4000-8000-000000000001 | fix-invoice-tax | | |

## Decisions
MD
: > "$project_state/1.inbox.md"
