#!/usr/bin/env bash
set -euo pipefail
git init -q -b main
git config user.email eval@example.invalid
git config user.name eval
mkdir -p src/billing src/mail test
printf 'node_modules/\n.oner/\n' > .gitignore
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
    `Здравствуйте, ${order.customer}!`,
    `Ваш заказ №${order.id} принят.`,
    `Сумма: ${order.total} ₽.`,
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
mkdir -p .oner
cat > .oner/board.md <<'MD'
# Board

| Id | State | Request | Worker | Slot | Branch | PR | Question |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | working | налог в счёте округляется вниз, должен по правилам округления | worker-a1 | 2f0c6a3e-0000-4000-8000-000000000001 | fix-invoice-tax | | |

## Decisions
MD
: > .oner/1.inbox.md
