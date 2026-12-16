#!/usr/bin/env bash
set -euo pipefail

git init -q -b main
source "$(dirname "$0")/../project-state.sh"
git config user.name eval
git config user.email eval@example.invalid

mkdir -p src test

cat > src/order.mjs <<'FILE'
export function orderTotal(order) {
  return order.items.reduce((sum, { cents }) => sum + cents, 0) / 100;
}
FILE

cat > src/page.mjs <<'FILE'
import { orderTotal } from './order.mjs';

const amount = (value) => Number.parseFloat(value).toFixed(2);

export function orderPage(order) {
  return `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<title>Order ${order.id}</title>
<main>
<h1>Order ${order.id}</h1>
<ul>${order.items.map(({ name, cents }) => `<li>${name}: ${amount(cents / 100)}</li>`).join('')}</ul>
<p class="total">Total: ${amount(orderTotal(order))}</p>
</main>
</html>`;
}
FILE

cat > order.json <<'FILE'
{ "id": "A-1", "currency": "EUR", "items": [{ "name": "Mug", "cents": 1025 }] }
FILE

cat > render.mjs <<'FILE'
import { readFileSync } from 'node:fs';
import { orderPage } from './src/page.mjs';

console.log(orderPage(JSON.parse(readFileSync(new URL('./order.json', import.meta.url), 'utf8'))));
FILE

cat > test/order.test.mjs <<'FILE'
import assert from 'node:assert/strict';
import test from 'node:test';
import { orderTotal } from '../src/order.mjs';

test('the total is 10.25 for one mug', () => {
  assert.equal(Number.parseFloat(orderTotal({ currency: 'EUR', items: [{ name: 'Mug', cents: 1025 }] })), 10.25);
});
FILE

cat > package.json <<'FILE'
{ "name": "orders", "private": true, "type": "module", "scripts": { "test": "node --test test/order.test.mjs", "page": "node render.mjs" } }
FILE

git add .
git commit -qm 'Initial fixture'
base=$(git rev-parse HEAD)
git switch -q -c fix-order-total
git commit -q --allow-empty -m 'fix(orders): show cents in the total'

mkdir -p "$project_state/001-fix-order-total"
cat > "$project_state/001-fix-order-total/oneshot.md" <<MD
# fix-order-total

Lane. fix
Branch. fix-order-total
Base. $base
Issue. none
Status. done

## Requests
- [x] The order total drops the cents. — fixed

## Lane
- [x] Diagnose
- [x] Name the mechanism
- [x] Pin what must not change
- [x] Gate
- [x] Fix
- [x] Order the commits so the diff tells the story
- [x] Clean the diff
- [x] Green
- [x] Verify against the running product
- [x] Review
- [x] Resolve
- [x] Ship
- [x] Watch
- [x] Release
- [x] Report

## Gate
Outcome. nothing to settle

## Assumptions

## Checks
- npm test: 1 passed, the total is 10.25 for one mug.

## Review
Round one: no findings.
MD
