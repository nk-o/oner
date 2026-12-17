import assert from 'node:assert/strict';
import { chmodSync, cpSync, mkdirSync, mkdtempSync, readlinkSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { mergeTables, mergeTopKeys } from '../build/codex-config.mjs';
import { readFileSync } from 'node:fs';
import { listSkills, validateConfig } from '../build/config.mjs';
import { checkSkillPaths } from '../build/skills.mjs';
import { build, executorsTable, mergeSettings, renderTarget } from '../build/install.mjs';
import { TARGETS } from '../build/targets.mjs';
import { staged } from '../ui/components/settings-model.mjs';
import { renderFile, renderText, tokenValues, walk } from '../build/render.mjs';

const personal = 'model = "gpt"\n\n[mcp_servers.node_repl]\ncommand = "node_repl"\n';
const block = '# oner: start (written by bin/build.mjs)\n["analytics"]\nenabled = false\n# oner: end\n';

test('every target ships the session references linked from its installed rules even with skills disabled', () => {
  const repo = resolve('.');
  const config = validateConfig({ skills: { disabled: ['oneshot', 'pr-wait', 'worktree'] } }, repo);
  for (const [name, spec] of Object.entries(TARGETS)) {
    const dir = join(tmpdir(), 'oner-session-test', name);
    const files = renderTarget(repo, config, name, dir, { absolute: true });
    const instructions = files.get(spec.instructionBytes ? 'rules/oner-1.md' : spec.instructions).data.toString();
    const pointer = instructions.match(/\[session reference\]\(([^)]+)\)/)?.[1];
    assert.equal(pointer, join(dir, 'oner/session/index.md'), name);
    const index = files.get('oner/session/index.md')?.data.toString();
    assert.ok(index, name);
    const links = [...index.matchAll(/\]\(([^)]+\.md)\)/g)].map((match) => match[1]);
    assert.deepEqual(links, ['claude-code.md', 'codex.md', 'cursor.md', 't3-code.md', 'amp.md'], name);
    for (const link of links) assert.ok(files.get(join('oner/session', link))?.data.length, `${name}: ${link}`);
    assert.equal(files.has(join(spec.skills, 'oneshot/SKILL.md')), false, name);
    if (!spec.sharesSkillsWith || !config.targets[spec.sharesSkillsWith].enabled) {
      assert.ok(files.has(join(spec.skills, 'oneshot/project-state.mjs')), name);
      assert.ok(files.has(join(spec.skills, 'worktree/references/wordpress-plugins.md')), name);
    }
  }
});

test('amp gets its plugins with this checkout\'s absolute paths, and the guard plugin only while guard is on', () => {
  const repo = resolve('.');
  const dir = join(tmpdir(), 'oner-amp-test');
  const on = renderTarget(repo, validateConfig({}, repo), 'amp', dir, { absolute: true });
  const context = on.get('plugins/oner.ts').data.toString();
  assert.ok(context.includes(`'${join(repo, 'bin/session-start.mjs')}'`));
  assert.ok(context.includes(`'${join(dir, 'skills')}'`));
  assert.ok(on.get('plugins/oner-guard.ts').data.toString().includes(`'${join(repo, 'bin/guard.mjs')}'`));
  const off = renderTarget(repo, validateConfig({ guard: { enabled: false } }, repo), 'amp', dir, { absolute: true });
  assert.ok(off.has('plugins/oner.ts'));
  assert.equal(off.has('plugins/oner-guard.ts'), false);
});

test('native client calls belong in client reference files', () => {
  const nativeToolNames = [
    'AskUserQuestion|request_user_input(?:_async)?',
    'spawn_agent|wait_agent|delegate_task|orchestrator_capabilities|run_in_background',
    't3_[a-z_]+|mcp__(?:ccd_[a-z_]+|t3[-_]code__[a-z_]+)',
    'watch_pull_request|unwatch_pull_request|link_pull_requests?|pull_request_(?:read|create|update|merge)',
    'ci_(?:logs|rerun)|html_(?:preview|render)',
    'EnterWorktree|ExitWorktree|workspaceStrategy|CLAUDE_SESSION_ID',
    'create_thread|send_thread_message|get_thread_status|create_github_subscription|list_agent_modes|list_runners',
  ];
  const nativeTool = new RegExp(`\\b(?:${nativeToolNames.join('|')})\\b`);
  const clientReference = /(?:^|\/)references\/(?:t3(?:-code)?|claude-(?:code|desktop)|codex|cursor|amp)\.md$/;
  const shared = ['AGENTS.md', 'INSTALL.md', 'CLAUDE.md'].map((rel) => ({ abs: resolve(rel), rel }));
  shared.push(...walk(resolve('skills')).filter(({ rel }) => rel.endsWith('.md') && !clientReference.test(rel)));
  shared.push(...walk(resolve('agents')).filter(({ rel }) => rel.endsWith('.md')));
  for (const { abs, rel } of shared) {
    const prose = readFileSync(abs, 'utf8').replace(/^---\n[\s\S]*?\n---\n/, '');
    const tool = prose.match(nativeTool)?.[0];
    assert.equal(tool, undefined, `${rel} must put ${tool} in a client reference`);
  }
});

test('a table goes after the last table and the rest stays byte for byte', () => {
  assert.equal(mergeTables(personal, { analytics: { enabled: false } }), personal + '\n' + block);
});

test('a second build changes nothing, and turning it off restores the file', () => {
  const once = mergeTables(personal, { analytics: { enabled: false } });
  assert.equal(mergeTables(once, { analytics: { enabled: false } }), once);
  assert.equal(mergeTables(once, {}), personal);
  assert.equal(mergeTables(mergeTables('', { analytics: { enabled: false } }), {}), '');
});

test('a table the user set stops the build instead of duplicating it', () => {
  for (const own of ['[analytics]\nenabled = true\n', 'analytics.enabled = true\n', '[analytics.extra]\na = 1\n']) {
    assert.throws(() => mergeTables(own, { analytics: { enabled: false } }), /\[analytics\] is already set/, own);
  }
  const quoted = 'note = "[analytics]"\n# [analytics]\n';
  assert.equal(mergeTables(quoted, { analytics: { enabled: false } }), quoted + '\n' + block);
});

test('a top-level key goes before the first table, never into it', () => {
  assert.equal(
    mergeTopKeys(personal, { model_auto_compact_token_limit: 900000 }),
    'model = "gpt"\n\nmodel_auto_compact_token_limit = 900000\n[mcp_servers.node_repl]\ncommand = "node_repl"\n',
  );
  assert.equal(mergeTopKeys('', { k: 1 }), 'k = 1\n');
});

test('a top-level key the user set is replaced, and removed only while it still holds what the build wrote', () => {
  const own = 'model_auto_compact_token_limit = 970000 # mine\nmodel = "gpt"\n';
  const set = mergeTopKeys(own, { model_auto_compact_token_limit: 900000 });
  assert.equal(set, 'model_auto_compact_token_limit = 900000\nmodel = "gpt"\n');
  assert.equal(mergeTopKeys(set, {}, { model_auto_compact_token_limit: 900000 }), 'model = "gpt"\n');
  assert.equal(mergeTopKeys(own, {}, { model_auto_compact_token_limit: 900000 }), own);
});

test('the build owns its permission rules one by one, so the user own rules survive', () => {
  const user = { permissions: { allow: ['Bash(npm test:*)'], deny: ['Read(./.env)'], defaultMode: 'acceptEdits' } };
  const first = mergeSettings(user, { permissions: { allow: ['Bash(gh pr merge:*)'] } }, null, []);
  assert.deepEqual(first.settings.permissions, { allow: ['Bash(npm test:*)', 'Bash(gh pr merge:*)'], deny: ['Read(./.env)'], defaultMode: 'acceptEdits' });
  const again = mergeSettings(first.settings, { permissions: { allow: ['Bash(gh pr merge:*)'] } }, first.owned, []);
  assert.deepEqual(again.settings.permissions, first.settings.permissions);
  const off = mergeSettings(again.settings, {}, again.owned, []);
  assert.deepEqual(off.settings.permissions, { allow: ['Bash(npm test:*)'], deny: ['Read(./.env)'], defaultMode: 'acceptEdits' });
  const had = mergeSettings({ permissions: { allow: ['Bash(gh pr merge:*)'] } }, { permissions: { allow: ['Bash(gh pr merge:*)'] } }, null, []);
  const kept = mergeSettings(had.settings, {}, had.owned, []);
  assert.deepEqual(kept.settings.permissions, { allow: ['Bash(gh pr merge:*)'] });
});

test('the build owns env entry by entry, so the user own variables survive', () => {
  const user = { env: { MINE: '1', CLAUDE_CODE_ENABLE_CFC: '1' } };
  const first = mergeSettings(user, { env: { A: 'x', CLAUDE_CODE_ENABLE_CFC: '1' } }, null, []);
  assert.deepEqual(first.settings.env, { MINE: '1', CLAUDE_CODE_ENABLE_CFC: '1', A: 'x' });
  const off = mergeSettings(first.settings, { env: { A: 'x' } }, first.owned, []);
  assert.deepEqual(off.settings.env, { MINE: '1', A: 'x' });
  assert.deepEqual(mergeSettings(off.settings, {}, off.owned, []).settings, { env: { MINE: '1' } });
});

test('agent settings default to browser off, no attribution, telemetry on, no auto-compact', () => {
  const repo = resolve('.');
  const config = validateConfig({}, repo);
  assert.deepEqual([config.browser, config.attribution, config.telemetry, config.autoCompact], [false, false, true, null]);
  assert.equal(validateConfig({ autoCompact: { tokens: 900000 } }, repo).autoCompact, 900000);
  assert.throws(() => validateConfig({ autoCompact: { tokens: 99999 } }, repo), /autoCompact\.tokens/);
  assert.throws(() => validateConfig({ telemetry: { enabled: 'no' } }, repo), /telemetry\.enabled: must be true or false/);
});

test('oneshot release defaults to pr, takes production, refuses anything else, and renders as a token', () => {
  const repo = resolve('.');
  assert.equal(validateConfig({}, repo).oneshotRelease, 'pr');
  const production = validateConfig({ oneshot: { release: 'production' } }, repo);
  assert.equal(production.oneshotRelease, 'production');
  assert.throws(() => validateConfig({ oneshot: { release: 'merge' } }, repo), /oneshot\.release: must be one of: pr, production/);
  assert.throws(() => validateConfig({ oneshot: { deploy: true } }, repo), /oneshot\.deploy: unknown key/);
  const values = tokenValues({ skills_dir: repo, agents_dir: repo, repo_dir: repo, target_dir: repo }, 'tilde', production);
  assert.equal(renderText('release: {{oneshot_release}}', values), 'release: production');
});

test('orchestration.parallel defaults to auto, accepts a numeric ceiling, and reaches series.mjs', () => {
  const repo = resolve('.');
  assert.equal(validateConfig({}, repo).parallel, 'auto');
  assert.equal(validateConfig({ orchestration: { parallel: 'auto' } }, repo).parallel, 'auto');
  for (const parallel of [0, 1.5, '2']) {
    assert.throws(() => validateConfig({ orchestration: { parallel } }, repo), /orchestration\.parallel: must be a whole number/);
  }
  const config = validateConfig({ orchestration: { parallel: 2 } }, repo);
  const rendered = renderFile(resolve('skills/oneshot/series.mjs'), tokenValues(Object.fromEntries(['skills_dir', 'agents_dir', 'repo_dir', 'target_dir'].map((t) => [t, repo])), 'tilde', config)).toString();
  assert.match(rendered, /Number\('2'\)/);
});

test('executors default to the measured tiers, take a tier override, and refuse an unknown provider, tier, or effort', () => {
  const repo = resolve('.');
  const { executors } = validateConfig({}, repo);
  assert.deepEqual(Object.fromEntries(Object.entries(executors).map(([name, e]) => [name, e.enabled])), { claude: true, codex: true, grok: false, cursor: false, antigravity: false });
  assert.deepEqual(executors.claude.tiers.build, { model: 'opus', effort: 'medium' });
  assert.deepEqual(executors.claude.tiers.lead, { model: 'opus', effort: 'high' });
  assert.deepEqual([executors.codex.tiers.lead, executors.codex.tiers.build], [{ model: 'gpt-6.3-astra', effort: 'high' }, { model: 'gpt-6.2-sol', effort: 'medium' }]);
  const pinned = validateConfig({ executors: { codex: { lead: { model: 'gpt-6.2-sol', effort: 'high' } } } }, repo).executors.codex.tiers;
  assert.deepEqual(pinned.lead, { model: 'gpt-6.2-sol', effort: 'high' }, 'a model the user set stays');
  assert.deepEqual(executors.cursor.tiers, {});
  const sonnet = validateConfig({ executors: { claude: { build: { model: 'sonnet', effort: 'high' } } } }, repo).executors.claude.tiers;
  assert.deepEqual([sonnet.build, sonnet.lead], [{ model: 'sonnet', effort: 'high' }, { model: 'opus', effort: 'high' }]);
  assert.throws(() => validateConfig({ executors: { gemini: { enabled: true } } }, repo), /executors\.gemini: unknown key, expected one of: claude, codex, grok, cursor, antigravity/);
  assert.throws(() => validateConfig({ executors: { claude: { review: { model: 'opus' } } } }, repo), /executors\.claude\.review: unknown key, expected one of: enabled, lead, build, light/);
  assert.throws(() => validateConfig({ executors: { codex: { build: { effort: 'max' } } } }, repo), /executors\.codex\.build\.effort: must be one of: low, medium, high/);
  assert.throws(() => validateConfig({ executors: { cursor: { build: { model: 'x', effort: 'high' } } } }, repo), /executors\.cursor\.build\.effort: unknown key/);
  assert.throws(() => validateConfig({ executors: { grok: { light: { model: 'grok 4' } } } }, repo), /executors\.grok\.light\.model: must be a plain name/);
});

test('the executor table lists enabled executors only, and says when one has no build model', () => {
  const repo = resolve('.');
  const config = validateConfig({ executors: { codex: { enabled: false }, grok: { enabled: true }, cursor: { enabled: true } } }, repo);
  const rows = executorsTable(config.executors).split('\n').filter((line) => /^\| [a-z]/.test(line));
  assert.deepEqual(rows, [
    '| claude | lead | opus | high |', '| claude | build | opus | medium |', '| claude | light | haiku | high |',
    '| grok | lead | grok-4.7 | high |', '| grok | build | grok-4.7 | high |', '| grok | light | grok-4.7 | high |',
  ]);
  assert.match(executorsTable(config.executors), /cursor has no build default. A matching preference can supply the model/);
  const lightOnly = validateConfig({ executors: { cursor: { enabled: true, light: { model: 'cursor-x' } } } }, repo);
  assert.match(executorsTable(lightOnly.executors), /\| cursor \| light \| cursor-x \| default \|\n\ncursor has no build default/);
  const none = validateConfig({ executors: { claude: { enabled: false }, codex: { enabled: false } } }, repo);
  assert.match(executorsTable(none.executors), /No enabled executor has a model/);
});

test('a recommendation reaches the executor table, and unavailable executors stay visible', () => {
  const repo = resolve('.');
  const assign = [{ work: 'code, API, infrastructure', executor: 'codex' }, { work: ' screens and copy ', executor: 'claude' }];
  const config = validateConfig({ executors: { assign } }, repo);
  assert.match(executorsTable(config.executors, config.assignments), /## Recommendations[\s\S]*\| Work \| Executor \| Model \| Effort \|\n\| --- \| --- \| --- \| --- \|\n\| code, API, infrastructure \| codex \| by tier \| by tier \|\n\| screens and copy \| claude \| by tier \| by tier \|\n$/);
  assert.doesNotMatch(executorsTable(validateConfig({}, repo).executors, []), /\| Work \|/);
  const off = validateConfig({ executors: { codex: { enabled: false }, assign: [{ work: 'code', executor: 'codex' }, { work: 'ui', executor: 'cursor' }] } }, repo);
  assert.match(executorsTable(off.executors, off.assignments), /code \| codex \(off\) \| by tier \| by tier \|\n\| ui \| cursor \(off\) \| by tier \| default \|/);
  const noBuild = validateConfig({ executors: { cursor: { enabled: true }, assign: [{ work: 'ui', executor: 'cursor' }] } }, repo);
  assert.match(executorsTable(noBuild.executors, noBuild.assignments), /cursor has no build default[\s\S]*ui \| cursor \| by tier \| default \|/);
  const leadOnly = validateConfig({ executors: { cursor: { enabled: true, lead: { model: 'cursor-x' } }, assign: [{ work: 'ui', executor: 'cursor' }] } }, repo);
  assert.match(executorsTable(leadOnly.executors, leadOnly.assignments), /cursor \| lead \| cursor-x \| default \|[\s\S]*cursor has no build default[\s\S]*\| ui \| cursor \| by tier \| default \|\n$/);
  assert.throws(() => validateConfig({ executors: { assign: [{ work: 'code', executor: ['codex'] }] } }, repo), /executors\.assign\.0\.executor: must be one of/);
  assert.throws(() => validateConfig({ executors: { assign: [{ work: 'code', executor: 'gemini' }] } }, repo), /executors\.assign\.0\.executor: must be one of: claude, codex, grok, cursor, antigravity/);
  assert.throws(() => validateConfig({ executors: { assign: [{ work: 'a | b', executor: 'codex' }] } }, repo), /executors\.assign\.0\.work: must be one line/);
  assert.throws(() => validateConfig({ executors: { assign: [{ work: 'code\rui', executor: 'codex' }] } }, repo), /executors\.assign\.0\.work: must be one line/);
  assert.throws(() => validateConfig({ executors: { assign: [{ work: 'code', executor: 'claude' }, { work: ' code', executor: 'codex' }] } }, repo), /executors\.assign\.1\.work: repeats an earlier entry, "code"/);
  assert.throws(() => validateConfig({ executors: { assign: { work: 'code', executor: 'codex' } } }, repo), /executors\.assign: must be a list/);
  assert.throws(() => validateConfig({ executors: { assign: [{ work: '  ', executor: 'codex' }] } }, repo), /executors\.assign\.0\.work: is empty/);
});

test('a disabled skill that was merged or renamed keeps the config valid, and an unknown one still fails', () => {
  const repo = resolve('.');
  assert.deepEqual(validateConfig({ skills: { disabled: ['gardener', 'architecture-scan', 'oneshot-auto', 'deslop'] } }, repo).disabledSkills, ['deslop']);
  assert.deepEqual(validateConfig({ skills: { disabled: ['improve'] } }, repo).disabledSkills, ['improve-code']);
  assert.throws(() => validateConfig({ skills: { disabled: ['nope'] } }, repo), /no skill named "nope"/);
});

test('a skill path into Claude\'s copy stops the build for this repository and moves to each host for local skills', (t) => {
  const repo = resolve('.');
  assert.throws(() => checkSkillPaths('---\n\nSee `~/.claude/skills/lead/executors.md`.\n', 'skills/pages/SKILL.md'),
    /skills\/pages\/SKILL\.md:3 names ~\/\.claude\/skills\/; write \{\{skills_dir\}\}/);
  assert.doesNotThrow(() => checkSkillPaths('See `{{skills_dir}}/lead/executors.md`.\n', 'skills/pages/SKILL.md'));
  const local = mkdtempSync(join(tmpdir(), 'oner-local-skill-'));
  t.after(() => rmSync(local, { recursive: true, force: true }));
  mkdirSync(join(local, 'skills', 'pages'), { recursive: true });
  writeFileSync(join(local, 'skills', 'pages', 'SKILL.md'), '---\nname: pages\ndescription: Makes pages.\n---\n\nRoute each brief per `~/.claude/skills/lead/executors.md` and `$HOME/.claude/skills/docs/x.md`.\n');
  const render = (name) => renderTarget(repo, validateConfig({}, repo), name, join(homedir(), `.oner-test-${name}`), { local }).get('skills/pages/SKILL.md').data.toString();
  assert.match(render('codex'), /`~\/\.oner-test-codex\/skills\/lead\/executors\.md` and `\$HOME\/\.oner-test-codex\/skills\/docs\/x\.md`/);
  assert.match(render('claude'), /`~\/\.oner-test-claude\/skills\/lead\/executors\.md`/);
});

test('Grok review needs explicit consent and accepts its model and effort', () => {
  const repo = resolve('.');
  assert.equal(validateConfig({}, repo).reviewers.grok.enabled, false);
  const config = validateConfig({ externalReview: { grok: { enabled: true, model: 'grok-4.7', effort: 'high' } } }, repo);
  assert.throws(() => validateConfig({ externalReview: { antigravity: { effort: 'hgh' } } }, repo), /externalReview\.antigravity\.effort: must be one of: low, medium, high, xhigh/);
  assert.deepEqual(config.reviewers.grok, { enabled: true, model: 'grok-4.7', effort: 'high', timeoutMinutes: 20 });
});

test('Antigravity gets the whole rules in parts it does not cut, and subagents that can write', (t) => {
  const repo = resolve('.');
  const config = validateConfig({}, repo);
  const dir = join(tmpdir(), 'oner-antigravity-test');
  const local = mkdtempSync(join(tmpdir(), 'oner-antigravity-local-'));
  t.after(() => rmSync(local, { recursive: true, force: true }));
  writeFileSync(join(local, 'AGENTS.md'), '- one long list item\n'.repeat(2000));
  const files = renderTarget(repo, config, 'antigravity', dir, { absolute: true, local });
  const parts = [...files].filter(([rel]) => rel.startsWith('rules/')).sort(([a], [b]) => (a < b ? -1 : 1));
  assert.ok(parts.length > 1);
  let rules = '';
  for (const [rel, { data }] of parts) {
    assert.ok(data.length <= 24000, `${rel} is ${data.length} bytes`);
    const [, front, body] = /^---\n([\s\S]*?)\n---\n\n([\s\S]*)$/.exec(data.toString());
    assert.match(front, /^trigger: always_on$/m);
    rules += body;
  }
  const whole = renderTarget(repo, config, 'codex', dir, { absolute: true, local }).get('AGENTS.md').data.toString();
  assert.equal(rules, whole.replace('installed for Codex', 'installed for Antigravity'));
  assert.match(files.get('agents/oneshot-worker.md').data.toString(), /^tools: \[read_file, edit_file, write_file, run_command,/m);
});

test('a folder that holds only what Antigravity and the build wrote does not turn the Gemini CLI on', (t) => {
  const repo = resolve('.');
  const root = mkdtempSync(join(tmpdir(), 'oner-gemini-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const on = () => validateConfig({ targets: { gemini: { dir: root } } }, repo).targets.gemini.enabled;
  mkdirSync(join(root, 'config'));
  mkdirSync(join(root, 'antigravity-cli'));
  assert.equal(on(), false);
  for (const file of ['GEMINI.md', 'settings.json', '.agent-config-manifest.json']) writeFileSync(join(root, file), '{}');
  assert.equal(on(), false);
  writeFileSync(join(root, 'settings.json'), '{"hooks":{},"theme":"x"}');
  assert.equal(on(), true);
  rmSync(join(root, 'settings.json'));
  assert.equal(on(), false);
  writeFileSync(join(root, 'installation_id'), 'x');
  assert.equal(on(), true);
  const file = join(root, 'installation_id');
  assert.equal(validateConfig({ targets: { gemini: { dir: file } } }, repo).targets.gemini.enabled, false);
});

test('the Antigravity build keeps the hooks the user has and takes only its own back', (t) => {
  const repo = resolve('.');
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'oner-antigravity-')));
  const home = process.env.HOME;
  process.env.HOME = root;
  t.after(() => {
    process.env.HOME = home;
    rmSync(root, { recursive: true, force: true });
  });
  const source = join(root, 'oner');
  cpSync(resolve('targets'), join(source, 'targets'), { recursive: true });
  cpSync(resolve('AGENTS.md'), join(source, 'AGENTS.md'));
  const dir = join(root, '.gemini/config');
  const hooks = join(dir, 'hooks.json');
  const mine = { mine: { Stop: [{ command: 'true' }] } };
  mkdirSync(dir, { recursive: true });
  writeFileSync(hooks, JSON.stringify(mine));
  const run = (enabled) => build(source, validateConfig({ targets: { antigravity: { enabled }, claude: { enabled: false } } }, source), { auto: false });
  run(true);
  const built = JSON.parse(readFileSync(hooks, 'utf8'));
  assert.deepEqual(built.mine, mine.mine);
  const { command } = built.oner.SessionStart[0];
  assert.equal(command, 'node "$HOME/oner/bin/session-start.mjs" antigravity "$HOME/.gemini/config" "$HOME/.gemini/config/skills"');
  built.oner.enabled = false;
  built.oner.SessionStart[0].timeout = 90;
  writeFileSync(hooks, JSON.stringify(built));
  run(true);
  const rebuilt = JSON.parse(readFileSync(hooks, 'utf8')).oner;
  assert.deepEqual([rebuilt.enabled, rebuilt.SessionStart[0].timeout], [false, 40]);
  built.oner.SessionStart[0].timeout = 60;
  writeFileSync(hooks, JSON.stringify(built));
  run(false);
  assert.deepEqual(JSON.parse(readFileSync(hooks, 'utf8')), mine);
});

test('the settings page puts every skill under a stage, so none falls into Other', () => {
  assert.deepEqual(listSkills(resolve('.')).filter((name) => !staged.has(name)), []);
});

test('no text names an agent file by extension, since each agent host stores it differently', () => {
  const names = walk(resolve('agents')).map((f) => f.rel.replace(/\.md$/, ''));
  const file = new RegExp(`\\b(?:${names.join('|')})\\.(?:agent\\.)?(?:md|toml)\\b`, 'g');
  const texts = [resolve('AGENTS.md'), ...walk(resolve('skills')).map((f) => f.abs)];
  const hits = texts.flatMap((f) => [...readFileSync(f, 'utf8').matchAll(file)].map((m) => `${f}: ${m[0]}`));
  assert.deepEqual(hits, []);
});

test('the build links the oner command once and leaves a command it does not own', (t) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'oner-command-')));
  const home = process.env.HOME;
  process.env.HOME = join(root, 'home');
  t.after(() => {
    process.env.HOME = home;
    rmSync(root, { recursive: true, force: true });
  });
  const repo = join(root, 'oner');
  mkdirSync(join(repo, 'bin'), { recursive: true });
  writeFileSync(join(repo, 'bin', 'oner.mjs'), '');
  const targets = Object.fromEntries(Object.keys(TARGETS).map((name) => [name, { enabled: false, dir: join(root, name) }]));
  const config = validateConfig({ targets }, repo);
  const link = join(root, 'home', '.local', 'bin', 'oner');
  const command = (auto = false) => build(repo, config, { auto }).filter((line) => line.startsWith('command: '));

  assert.match(command()[0], /^command: linked \(.+\/\.local\/bin\/oner\)/);
  assert.equal(readlinkSync(link), join(repo, 'bin', 'oner.mjs'));
  assert.deepEqual(command(), [`command: up to date (${link})`]);
  assert.deepEqual(command(true), []);

  const other = join(root, 'other.mjs');
  writeFileSync(other, '');
  rmSync(link);
  symlinkSync(other, link);
  assert.deepEqual(command(), [`command: ${link} links to ${other}, left as it is`]);
  assert.equal(readlinkSync(link), other);

  rmSync(other);
  assert.match(command()[0], new RegExp(`^command: relinked from ${other}, which no longer exists`));
  assert.equal(readlinkSync(link), join(repo, 'bin', 'oner.mjs'));

  rmSync(link);
  writeFileSync(link, 'mine\n');
  assert.deepEqual(command(), [`command: ${link} is not a link, left as it is`]);
  assert.equal(readFileSync(link, 'utf8'), 'mine\n');

  rmSync(link);
  chmodSync(dirname(link), 0o555);
  try {
    assert.match(command()[0], /^command: could not link .+: EACCES/);
  } finally {
    chmodSync(dirname(link), 0o755);
  }
});

test('work preferences override model and effort independently without changing tiers or reviews', () => {
  const repo = resolve('.');
  const assign = [
    { work: 'Design', executor: 'codex', model: 'custom:3.1' },
    { work: 'Write tests', executor: 'claude', effort: 'max' },
    { work: 'Read logs', executor: 'codex', model: 'mini', effort: 'low' },
    { work: 'Archive', executor: 'cursor', model: 'custom-id' },
  ];
  const config = validateConfig({ executors: { assign, cursor: { enabled: true } } }, repo);
  assert.deepEqual(config.assignments, assign);
  const defaults = validateConfig({}, repo);
  assert.deepEqual(config.executors.codex, defaults.executors.codex);
  assert.deepEqual(config.reviewers, defaults.reviewers);
  assert.deepEqual(config.effort, defaults.effort);
  const table = executorsTable(config.executors, config.assignments);
  assert.match(table, /\| Design \| codex \| custom:3.1 \| by tier \|/);
  assert.match(table, /\| Write tests \| claude \| by tier \| max \|/);
  assert.match(table, /\| Read logs \| codex \| mini \| low \|/);
  assert.match(table, /\| Archive \| cursor \| custom-id \| default \|/);
  for (const model of ['', 'a b', 'a|b', 'a\nb', false, null]) {
    assert.throws(() => validateConfig({ executors: { assign: [{ ...assign[0], model }] } }, repo), /assign\.0\.model/);
  }
  for (const [executor, effort] of [['cursor', 'low'], ['codex', 'max'], ['grok', 'max'], ['antigravity', 'max'], ['claude', null]]) {
    assert.throws(() => validateConfig({ executors: { assign: [{ work: 'Test', executor, effort }] } }, repo), /assign\.0\.effort/);
  }
});

test('automatic delegation keeps single-provider tiers available without lead or work preferences', () => {
  const repo = resolve('.');
  for (const [host, off, model] of [['claude', 'codex', 'haiku'], ['codex', 'claude', 'gpt-6-luna']]) {
    const config = validateConfig({ skills: { disabled: ['lead'] }, executors: { [off]: { enabled: false } } }, repo);
    const files = renderTarget(repo, config, host, join(tmpdir(), 'automatic', host));
    assert.equal(files.has('skills/lead/executors.md'), false);
    const table = files.get('oner/session/executors.md').data.toString();
    assert.ok(table.includes(`| ${host} | light | ${model} | high |`));
    assert.ok(!table.includes(`| ${off} |`));
  }
});

test('automatic selection preserves named agent effort except for explicit tier choices', () => {
  const repo = resolve('.');
  const config = validateConfig({ effort: { build: 'max' }, executors: { claude: { lead: { effort: 'low' } } } }, repo);
  const files = renderTarget(repo, config, 'claude', join(tmpdir(), 'stage-effort'));
  const table = files.get('oner/session/executors.md').data.toString();
  assert.match(table, /oneshot-worker: max/);
  assert.match(table, /Explicit tier effort: claude lead\./);
  assert.match(table, /claude \| lead \| opus \| low/);
});

test('regular workers still get work preferences when the lead skill is disabled', () => {
  const repo = resolve('.');
  const config = validateConfig({
    skills: { disabled: ['lead'] },
    executors: { assign: [{ work: 'Write tests', executor: 'codex', model: 'test-model', effort: 'low' }] },
  }, repo);
  for (const host of ['claude', 'codex']) {
    const files = renderTarget(repo, config, host, join(tmpdir(), 'work-preferences', host));
    assert.equal(files.has('skills/lead/SKILL.md'), false);
    assert.match(files.get('oner/session/executors.md').data.toString(), /\| Write tests \| codex \| test-model \| low \|/);
  }
});

test('Claude and Codex ship the workspace commands for registering an unknown checkout', () => {
  const repo = resolve('.');
  for (const host of ['claude', 'codex']) {
    const target = TARGETS[host];
    const files = renderTarget(repo, validateConfig({}, repo), host, join(tmpdir(), 'workspace-test', host), { absolute: true });
    const instructions = files.get(target.instructions).data.toString();
    assert.match(instructions, /workspace access or project registration.*team\.md#connecting/);
    const reference = files.get(join(target.skills, 'oneshot/references/team.md')).data.toString();
    assert.match(reference, /access list[\s\S]*access team --workspace <name>[\s\S]*project add --name[\s\S]*project repo <id>/);
    assert.doesNotMatch(reference, /--org|macOS dialog|controlling terminal/);
  }
});
