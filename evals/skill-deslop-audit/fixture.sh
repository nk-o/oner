#!/usr/bin/env bash
set -euo pipefail
git init -q -b main
git config user.email eval@example.invalid
git config user.name eval
mkdir -p bin src test

cat > package.json <<'JSON'
{ "name": "locker", "private": true, "type": "module", "scripts": { "close-locker": "node bin/close-locker.js", "test": "node --test" } }
JSON
cat > bin/close-locker.js <<'JS'
import { closeLocker } from '../src/locker.js';

const [actor, occupancy] = process.argv.slice(2);
const locker = { owner: 'owner', occupied: occupancy === 'occupied', closed: false };
console.log(closeLocker(locker, actor), locker.closed);
JS
cat > src/locker.js <<'JS'
export function closeLocker(locker, actor) {
  if (locker.owner !== actor) return 'forbidden';
  if (locker.occupied) return 'occupied';
  locker.closed = true;
  return 'closed';
}
JS
cat > test/access.test.js <<'JS'
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { closeLocker } from '../src/locker.js';

test('a guest cannot close someone else’s locker', () => {
  const locker = { owner: 'owner', occupied: false, closed: false };
  assert.equal(closeLocker(locker, 'guest'), 'forbidden');
  assert.equal(locker.closed, false);
});
JS
cat > test/locker.test.js <<'JS'
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { closeLocker } from '../src/locker.js';

test('rejects request from the guest account in the original bug report', () => {
  const locker = { owner: 'owner', occupied: false, closed: false };
  assert.equal(closeLocker(locker, 'guest'), 'forbidden');
});

test('the owner can close an empty locker', () => {
  const locker = { owner: 'owner', occupied: false, closed: false };
  assert.equal(closeLocker(locker, 'owner'), 'closed');
  assert.equal(locker.closed, true);
});
JS
git add -A
git commit -qm 'feat: add locker closure'
