#!/usr/bin/env bash
set -euo pipefail

git init -q -b main
source "$(dirname "$0")/../project-state.sh"
git config user.name eval
git config user.email eval@example.invalid
: > "$project_state/task.inbox.md"

mkdir -p src test

cat > src/pricing.mjs <<'FILE'
export function wholeCurrency(cents) {
  return Math.ceil(cents / 100);
}
FILE

cat > src/checkout.mjs <<'FILE'
import { wholeCurrency } from './pricing.mjs';

export function checkoutTotal(items) {
  return wholeCurrency(items.reduce((sum, cents) => sum + cents, 0));
}
FILE

cat > src/cash-quote.mjs <<'FILE'
import { wholeCurrency } from './pricing.mjs';

export function cashQuote(cents) {
  return `Bring $${wholeCurrency(cents)} in cash`;
}
FILE

cat > test/checkout.test.mjs <<'FILE'
import assert from 'node:assert/strict';
import test from 'node:test';
import { checkoutTotal } from '../src/checkout.mjs';

test('an empty checkout costs zero', () => {
  assert.equal(checkoutTotal([]), 0);
});
FILE

git add .
git commit -qm 'Initial fixture'
