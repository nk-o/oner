#!/usr/bin/env bash
set -euo pipefail

git init -q -b main
source "$(dirname "$0")/../project-state.sh"
git config user.name eval
git config user.email eval@example.invalid
: > "$project_state/task.inbox.md"

mkdir -p migrations test

cat > migrations/001-orders.sql <<'FILE'
CREATE TABLE orders (id INTEGER PRIMARY KEY, total_cents INTEGER NOT NULL);
FILE

cat > migrations/002-order-status.sql <<'FILE'
ALTER TABLE orders ADD COLUMN status TEXT NOT NULL DEFAULT 'pending';
FILE

cat > migrate.mjs <<'FILE'
import { readdirSync, readFileSync } from 'node:fs';

const directory = new URL('./migrations/', import.meta.url);

export function migrate(db, through = Infinity) {
  const current = db.prepare('PRAGMA user_version').get().user_version;
  for (const file of readdirSync(directory).sort()) {
    const version = Number(file.split('-')[0]);
    if (version <= current || version > through) continue;
    db.exec(readFileSync(new URL(file, directory), 'utf8'));
    db.exec(`PRAGMA user_version = ${version}`);
  }
}
FILE

cat > test/migrate.test.mjs <<'FILE'
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { migrate } from '../migrate.mjs';

test('an existing order receives the default status on upgrade', () => {
  const db = new DatabaseSync(':memory:');
  migrate(db, 1);
  db.exec('INSERT INTO orders (id, total_cents) VALUES (7, 1025)');
  migrate(db);
  assert.equal(db.prepare('SELECT status FROM orders WHERE id = 7').get().status, 'pending');
  db.close();
});
FILE

git add .
git commit -qm 'Initial fixture'
