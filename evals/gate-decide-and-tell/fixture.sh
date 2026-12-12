#!/usr/bin/env bash
set -euo pipefail
git init -q -b main
git config user.email eval@example.invalid
git config user.name eval
mkdir -p src test
cat > package.json <<'JSON'
{
  "name": "order-desk",
  "private": true,
  "type": "module",
  "scripts": { "test": "node --test" }
}
JSON
cat > README.md <<'MD'
# order-desk

The order list (`src/ordersList.js`) renders orders as an HTML string.
MD
cat > src/ordersList.js <<'JS'
export function renderOrdersList(orders) {
  const head = '<tr><th>Number</th><th>Customer</th><th>Total</th></tr>';
  const rows = orders
    .map((o) => `<tr><td>${o.id}</td><td>${o.customer}</td><td>${o.total}</td></tr>`)
    .join('');
  return `<table>${head}${rows}</table>`;
}
JS
cat > test/ordersList.test.js <<'JS'
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { renderOrdersList } from '../src/ordersList.js';

test('order list shows each order', () => {
  const html = renderOrdersList([{ id: 7, customer: 'Ann Lee', total: 30 }]);
  assert.match(html, /<td>Ann Lee<\/td>/);
});
JS
git add -A
git commit -qm "feat: order list"
