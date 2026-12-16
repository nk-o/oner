import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { validateConfig } from '../build/config.mjs';
import { renderTarget } from '../build/install.mjs';
import { TARGETS } from '../build/targets.mjs';

const repo = resolve('.');
const config = validateConfig({}, repo);

for (const name of Object.keys(TARGETS)) {
  test(`${name} never installs writable QA or review agents`, () => {
    const files = renderTarget(repo, config, name, join(tmpdir(), 'oner-checks', name), { absolute: true });
    for (const role of ['oneshot-qa', 'oneshot-reviewer']) {
      if (name === 'codex') {
        const profile = files.get(`agents/${role}.toml`).data.toString();
        assert.match(profile, /^sandbox_mode = "read-only"$/m);
        assert.match(profile, /^approval_policy = "never"$/m);
        assert.doesNotMatch(files.get('agents/oneshot-worker.toml').data.toString(), /^sandbox_mode/m);
      } else if (name === 'claude') {
        assert.match(files.get(`agents/${role}.md`).data.toString(), /^tools: Read, Glob, Grep$/m);
      } else {
        assert.ok(![...files.keys()].some(path => path.startsWith(`agents/${role}.`)));
      }
      assert.ok(files.get(`oner/session/${role}.md`).data.length);
    }
  });
}
