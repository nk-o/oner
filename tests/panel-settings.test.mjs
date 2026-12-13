import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';

test('saving an invalid compact threshold never posts the previous valid number', async () => {
  const elements = new Map();
  const inputs = [];
  const posts = [];
  function element(tag) {
    const node = {
      addEventListener(event, handler) { this[event] = handler; },
      setAttribute() {}, append() {}, replaceChildren() {}, classList: { toggle() {} },
      setCustomValidity(message) { this.error = message; },
      reportValidity() { this.reported = true; return !this.error; },
      querySelector(selector) { return selector === ':invalid' && inputs.find((input) => input.error); },
    };
    if (tag === 'input') inputs.push(node);
    return node;
  }
  const document = {
    createElement: element,
    getElementById(id) {
      if (!elements.has(id)) elements.set(id, element());
      return elements.get(id);
    },
  };
  const page = readFileSync('ui/index.html', 'utf8');
  const script = page.match(/<script>([\s\S]*?)<\/script>/)[1];
  const panel = readFileSync('ui/panel.js', 'utf8');
  const unload = panel.match(/window.addEventListener\('beforeunload',[\s\S]*?\n\}\);/)[0];
  const window = new EventTarget();
  const canLeave = () => window.dispatchEvent(new Event('beforeunload', { cancelable: true }));
  runInNewContext(script + unload + `
    state = { targets: [], effort: [], reviewers: [], reviewBots: [], assignments: [], skills: [], autoCompact: null };
    draft = draftFrom(state);
    renderBehavior();
  `, { document, window, dirtyFile: () => false, fetch: async (_, request) => {
    posts.push(JSON.parse(request.body));
    return { ok: false, json: async () => ({ error: 'Try again' }) };
  } });
  const tokens = inputs.find((input) => input.input);
  const save = elements.get('save');
  assert.equal(canLeave(), true);
  for (const value of ['25', '250000', '25']) {
    tokens.value = value;
    tokens.input({ target: tokens });
    assert.equal(elements.get('bar').inert, false);
    assert.equal(canLeave(), false);
  }
  await save.click();
  assert.deepEqual(posts, []);
  assert.equal(tokens.reported, true);
  assert.equal(tokens.value, '25');
  tokens.value = '300000';
  tokens.input({ target: tokens });
  const pending = save.click();
  assert.equal(elements.get('settings').inert, true);
  assert.equal(elements.get('discard').disabled, true);
  await pending;
  assert.equal(canLeave(), false);
  assert.equal(tokens.value, '300000');
  assert.deepEqual(posts, [{ autoCompact: 300000 }]);
  assert.equal(elements.get('settings').inert, false);
  assert.equal(elements.get('discard').disabled, false);
  tokens.value = '';
  tokens.input({ target: tokens });
  assert.equal(canLeave(), true);
  assert.equal(elements.get('bar').inert, true);
});
