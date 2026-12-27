import assert from 'node:assert/strict';
import test from 'node:test';
import { closeInTime, messageTime } from '../ui/components/message-time.mts';

test('message times follow the local calendar, including yesterday across New Year', () => {
  const now = new Date(2026, 2, 9, 0, 15);
  assert.equal(messageTime('2026-03-09T00:05:00', now), '00:05');
  assert.equal(messageTime('2026-03-08T23:59:00', now), 'Yesterday 23:59');
  assert.equal(messageTime('2026-03-07T16:04:00', now), 'Mar 7 16:04');
  assert.equal(messageTime('2025-12-31T16:04:00', now), 'Dec 31, 2025 16:04');
  assert.equal(messageTime('2025-12-31T16:04:00', new Date(2026, 0, 1)), 'Yesterday 16:04');
});

test('a run includes exactly two minutes but never goes backwards or crosses midnight', () => {
  const start = '2026-05-01T12:00:00';
  assert.equal(closeInTime(start, start), true);
  assert.equal(closeInTime(start, '2026-05-01T12:02:00'), true);
  assert.equal(closeInTime(start, '2026-05-01T12:02:00.001'), false);
  assert.equal(closeInTime(start, '2026-05-01T11:59:59'), false);
  assert.equal(closeInTime('2026-05-01T23:59:59', '2026-05-02T00:00:00'), false);
});

test('missing and malformed timestamps have no label and cannot join a run', () => {
  for (const date of [undefined, null, '', 'unknown']) {
    assert.equal(messageTime(date), '');
    assert.equal(closeInTime(date, date), false);
  }
});
