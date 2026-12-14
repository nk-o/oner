#!/usr/bin/env bash
set -euo pipefail

git init -q -b main
source "$(dirname "$0")/../project-state.sh"
git config user.name eval
git config user.email eval@example.invalid
: > "$project_state/task.inbox.md"

mkdir -p src test

cat > src/format.mjs <<'FILE'
export function formatOrderLine(order) {
  const qty = order.quantity || 1;
  return `${order.sku},${qty}`;
}
FILE

cat > src/export.mjs <<'FILE'
import { formatOrderLine } from './format.mjs';

export function exportOrders(orders) {
  if (!Array.isArray(orders)) throw new TypeError('Expected an array of orders');
  return orders.map(formatOrderLine).join('\n');
}
FILE

cat > test/export.test.mjs <<'FILE'
import assert from 'node:assert/strict';
import test from 'node:test';
import { exportOrders } from '../src/export.mjs';

test('an order without a quantity exports one', () => {
  assert.equal(exportOrders([{ sku: 'A' }]), 'A,1');
});

test('the export rejects non-array input', () => {
  assert.throws(() => exportOrders(null), TypeError);
});
FILE

git add .
git commit -qm 'Initial fixture'
