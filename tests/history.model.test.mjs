import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';
import { test } from 'node:test';
import { ActionHistory } from '../ui/components/history.mts';

test('a queued shortcut can only change its original target, never an earlier edit', async () => {
  // Run each sequence both as one burst and with the server answering between keypresses.
  const paths = [[]];
  for (const path of paths) {
    if (path.length < 5) for (const event of ['save', 'fail', 'undo', 'redo', 'clear']) paths.push([...path, event]);
    for (const burst of [true, false]) {
      const history = new ActionHistory(), timeline = [], sent = [], label = path.join(' ');
      let cursor = 0;
      const check = () => {
        assert.equal(history.top('undo')?.value, timeline[cursor - 1], label);
        assert.equal(history.top('redo')?.value, timeline[cursor], label);
      };
      for (const [id, event] of [...path].entries()) {
        if (event === 'clear') {
          history.clear();
          timeline.length = cursor = 0;
        } else if (event === 'save' || event === 'fail') {
          history.add(String(id), id, Promise.resolve(event === 'save' ? id : undefined));
          if (burst || event === 'save') timeline.splice(cursor++, Infinity, id);
        } else {
          const target = timeline[event === 'undo' ? cursor - 1 : cursor];
          if (target !== undefined) cursor += event === 'undo' ? -1 : 1;
          history.move(event, id => id, async (preview, confirmed) => {
            const actual = await confirmed;
            if (actual !== undefined) sent.push({target, preview, actual});
            return actual;
          });
        }
        if (!burst) await setImmediate();
        check();
      }
      if (burst) await setImmediate();
      for (const {target, preview, actual} of sent) {
        assert.equal(actual, target, label);
        assert.equal(preview, target, label);
        assert.equal(path[actual], 'save', label);
      }
      for (const side of ['undo', 'redo']) {
        const step = history.top(side);
        if (step) assert.equal(path[step.value], 'save', label);
      }
    }
  }
});
