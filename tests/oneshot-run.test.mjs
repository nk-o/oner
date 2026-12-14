import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { stateFor } from './project-state-fixture.mjs';

const script = fileURLToPath(new URL('../skills/oneshot/run.mjs', import.meta.url));
const lanes = fileURLToPath(new URL('../skills/oneshot/lanes/', import.meta.url));

function step(file, title) {
  const lines = readFileSync(join(lanes, file), 'utf8').split(/(?<=\n)/);
  const first = lines.findIndex((line) => new RegExp(`^(\\d+\\.|-) \\*\\*${title}\\.?\\*\\*`).test(line));
  assert.notEqual(first, -1, `${title} in ${file}`);
  const rest = lines.slice(first + 1).findIndex((line) => /^(\d+\.|-) \*\*/.test(line) || line.startsWith('Then ['));
  const text = lines.slice(first, rest === -1 ? undefined : first + 1 + rest).join('');
  return `Next: ${title} (${file})\n${text.endsWith('\n') ? text : text + '\n'}`;
}
const diagnose = step('fix.md', 'Diagnose');
const nameMechanism = step('fix.md', 'Name the mechanism');

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'oneshot-run-'));
  // Each fixture gets its own local workspace, so no run reaches the user's.
  process.env.ONER_WORKSPACE = mkdtempSync(join(tmpdir(), 'oneshot-run-workspace-'));
  const workspace = process.env.ONER_WORKSPACE;
  t.after(() => rmSync(root, { recursive: true, force: true }));
  t.after(() => rmSync(workspace, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trimEnd();
  git('init', '-q', '-b', 'main');
  git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', 'commit', '-qm', 'Fixture', '--allow-empty');
  const head = git('rev-parse', 'HEAD');
  const state = stateFor(root);
  const local = (file) => file.startsWith('/') ? file : file.startsWith('.oner/')
    ? join(state, file.slice('.oner/'.length)) : join(root, file);
  const path = join(state, '001-example/oneshot.md');
  const run = (...args) => execFileSync(script, args, { cwd: root, encoding: 'utf8' });
  const refuse = (args, message) => {
    const result = spawnSync(script, args, { cwd: root, encoding: 'utf8' });
    assert.equal(result.status, 2, result.stderr);
    assert.equal(result.stdout, '');
    assert.equal(result.stderr, message + '\n');
  };
  const branch = () => git('switch', '-qc', 'feature/example');
  const open = (lane = 'fix', ...args) => run('open', '--lane', lane, '--slug', 'example', ...args);
  const read = (file = path) => readFileSync(local(file), 'utf8');
  const write = (file, contents) => {
    const fullPath = local(file);
    mkdirSync(dirname(fullPath), { recursive: true });
    writeFileSync(fullPath, contents);
  };
  return { root, git, head, path, local, run, refuse, branch, open, read, write };
}

test('open writes the exact log outside the checkout', (t) => {
  const { git, head, path, local, branch, open, read } = fixture(t);
  branch();
  assert.equal(open('investigation', '--request', 'Read the caller', '--request', 'Check the result'), `${path}
Next: Read before reasoning (investigation.md)
1. **Read before reasoning.** Answer from the code, not from memory. Read-only subagents can
   cover slices of a broad question at once; open every lead they return before you repeat it
   as fact.
Open requests: 2
`);
  assert.equal(read(), `# example

Lane. investigation
Branch. feature/example
Base. ${head}
Issue. pending
Status. running

## Requests
- [ ] Read the caller
- [ ] Check the result

## Lane
- [ ] Read before reasoning
- [ ] Prove each claim as far as is cheap
- [ ] Answer

## Gate

## Assumptions

## Checks

## Review
`);
  assert.equal(existsSync(local('.gitignore')), false);
  assert.equal(git('status', '--short'), '');
});

test('open refuses on the default branch and on detached HEAD', (t) => {
  const { git, head, refuse } = fixture(t);
  const args = ['open', '--lane', 'fix', '--slug', 'example'];
  refuse(args, 'Cannot open a run on the default branch: main');
  git('switch', '-qc', 'trunk');
  git('update-ref', 'refs/remotes/origin/trunk', head);
  git('symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/trunk');
  refuse(args, 'Cannot open a run on the default branch: trunk');
  git('switch', '-q', '--detach');
  refuse(args, 'Cannot open a run with a detached HEAD.');
});

test('open refuses a second running or waiting log and prints the existing path', (t) => {
  const { path, branch, open, refuse, run } = fixture(t);
  branch();
  open();
  const args = ['open', '--lane', 'fix', '--slug', 'another'];
  refuse(args, `A run is already open: ${path}`);
  run('status', 'waiting');
  refuse(args, `A run is already open: ${path}`);
});

test('open numbers runs after folders in project state and tracked specs without editing Git ignores', (t) => {
  const { branch, open, read, run, write, local } = fixture(t);
  branch();
  write('.gitignore', 'scratch');
  write('.oner/006-earlier/oneshot.md', 'Status. done\n');
  write('specs/008-kept/plan.md', '# Plan\n');
  assert.equal(open(), local('.oner/009-example/oneshot.md') + '\n' + diagnose);
  run('status', 'stopped', 'Request withdrawn');
  write('.oner/012-other/oneshot.md', 'Status. done\n');
  assert.equal(open(), local('.oner/013-example/oneshot.md') + '\n' + diagnose);
  assert.equal(read('.gitignore'), 'scratch');
});

test('next prints the full fix step and the fix checklist continues into the tail', (t) => {
  const { path, branch, open, run, read } = fixture(t);
  branch();
  assert.equal(open(), path + '\n' + diagnose);
  assert.equal(run('next'), diagnose);
  assert.equal(read().split('## Requests\n')[1].split('## Gate\n')[0], `
## Lane
- [ ] Diagnose
- [ ] Name the mechanism
- [ ] Pin what must not change
- [ ] Gate
- [ ] Fix
- [ ] Order the commits so the diff tells the story
- [ ] Clean the diff
- [ ] Green
- [ ] Verify against the running product
- [ ] Review
- [ ] Resolve
- [ ] Ship
- [ ] Watch
- [ ] Release
- [ ] Report

`);
  for (const title of ['Diagnose', 'Name the mechanism', 'Pin what must not change', 'Gate', 'Fix']) run('done', title);
  const tail = run('done', 'Order the commits so the diff tells the story');
  assert.equal(tail.split('\n').slice(0, 2).join('\n'), 'Next: Clean the diff (tail.md)\n- **Clean the diff.** Read the whole diff once, the delegates\' parts included, against');
});

test('series starts in feature.md and continues at step two of series.md', (t) => {
  const { branch, open, read, run } = fixture(t);
  branch();
  assert.equal(open('series').split('\n')[1], 'Next: Ground and gate (feature.md)');
  assert.equal(read().split('## Lane\n')[1].split('## Gate\n')[0], `- [ ] Ground and gate
- [ ] Open the program
- [ ] Gate
- [ ] Spec
- [ ] Run the stages
- [ ] Report

`);
  assert.equal(run('done', 'Ground and gate'), step('series.md', 'Open the program'));
});

test('done refuses out of order and matches the first open title ignoring case and a period', (t) => {
  const { branch, open, run, refuse, read } = fixture(t);
  branch();
  open();
  const before = read();
  refuse(['done', 'Name the mechanism', '--skip', 'No reproduction'], 'Finish the first open step: Diagnose');
  assert.equal(read(), before);
  assert.equal(run('done', 'dIaGnOsE.'), nameMechanism);
  assert.equal(read(), before.replace('- [ ] Diagnose\n', '- [x] Diagnose\n'));
  refuse(['done', 'Diagnose'], 'Finish the first open step: Name the mechanism');
});

test('done --skip records the reason on just the first open line', (t) => {
  const { branch, open, run, read } = fixture(t);
  branch();
  open();
  const before = read();
  assert.equal(run('done', 'Diagnose', '--skip', 'Already reproduced'), nameMechanism);
  assert.equal(read(), before.replace('- [ ] Diagnose\n', '- [x] Diagnose skip: Already reproduced\n'));
});

test('request and decide preserve surrounding lines and tick requests by their original position', (t) => {
  const { path, branch, open, run, refuse, read, write } = fixture(t);
  branch();
  open('fix', '--request', 'Check the logs');
  const before = read().replace('## Review\n', '## Review\n\nRésumé  ');
  write(path, before);
  assert.equal(run('request', 'Check the tests'), '');
  assert.equal(run('request', '--tick', '1', 'No errors'), '');
  assert.equal(run('request', '--tick', '2', 'Passed'), '');
  refuse(['request', '--tick', '1', 'Again'], 'Request 1 is not open.');
  assert.equal(run('decide', 'Use the parser, because it preserves indentation'), '');
  assert.equal(read(), before
    .replace('- [ ] Check the logs\n', '- [x] Check the logs — No errors\n- [x] Check the tests — Passed\n')
    .replace('## Assumptions\n', '## Assumptions\ndecided: Use the parser, because it preserves indentation\n'));
});

test('status done lists open steps and requests and succeeds after both are ticked', (t) => {
  const { branch, open, run, refuse, read } = fixture(t);
  branch();
  open('investigation', '--request', 'Read the caller');
  const before = read();
  refuse(['status', 'done'], `Cannot mark the run done while lines are open:
- [ ] Read before reasoning
- [ ] Prove each claim as far as is cheap
- [ ] Answer
- [ ] Read the caller`);
  assert.equal(read(), before);
  run('done', 'Read before reasoning');
  run('done', 'Prove each claim as far as is cheap');
  assert.equal(run('done', 'Answer'), 'Open requests: 1\n');
  refuse(['status', 'done'], 'Cannot mark the run done while lines are open:\n- [ ] Read the caller');
  run('request', '--tick', '1', 'Read');
  const completed = read();
  assert.equal(run('status', 'done'), '');
  assert.equal(read(), completed.replace('Status. running\n', 'Status. done\n'));
});

test('follow-ups use the newest finished run on the branch until an active run exists', (t) => {
  const { root, path, branch, open, run, read, write, local } = fixture(t);
  branch();
  open();
  const finished = read().replace('Status. running\n', 'Status. done\n').replaceAll('- [ ] ', '- [x] ');
  const newest = '.oner/010-finished/oneshot.md';
  write(path, finished);
  write(newest, finished);
  write('.oner/011-other/oneshot.md', 'Branch. another\nStatus. done\n');

  assert.equal(run('request', 'Check the follow-up'), '');
  const withRequest = finished.replace('## Requests\n', '## Requests\n- [ ] Check the follow-up\n');
  assert.equal(read(newest), withRequest);
  assert.equal(read(), finished);
  assert.equal(run('status', 'running'), '');
  assert.equal(run('reopen', 'Diagnose'), diagnose + 'Open requests: 1\n');
  assert.equal(read(newest), withRequest.replace('Status. done\n', 'Status. running\n')
    .replaceAll('- [x] ', '- [ ] '));

  run('status', 'waiting');
  write('.oner/012-finished/oneshot.md', finished);
  assert.equal(run('next'), diagnose + 'Open requests: 1\n');
  assert.equal(run('next', '--log', path), 'All steps done.\n');
  run('status', 'stopped', 'Follow-up withdrawn');
  assert.equal(open(), local('.oner/013-example/oneshot.md') + '\n' + diagnose);
});

test('multiline requests keep their continuation lines when appended and ticked', (t) => {
  const { path, branch, open, run, read } = fixture(t);
  branch();
  assert.equal(open('fix', '--request', 'Read the caller\r\n\r\n- [ ] Inspect input'),
    path + '\n' + diagnose + 'Open requests: 1\n');
  const before = read();
  assert.ok(before.includes('## Requests\n- [ ] Read the caller\n  \n  - [ ] Inspect input\n\n## Lane\n'));
  assert.equal(run('request', 'Check the result\n## Lane\nKeep this in the request'), '');
  assert.equal(run('next'), diagnose + 'Open requests: 2\n');
  assert.equal(run('request', '--tick', '2', 'Passed'), '');
  assert.equal(run('request', '--tick', '1', 'Read'), '');
  assert.equal(read(), before.replace('- [ ] Read the caller\n  \n  - [ ] Inspect input\n',
    '- [x] Read the caller — Read\n  \n  - [ ] Inspect input\n' +
    '- [x] Check the result — Passed\n  ## Lane\n  Keep this in the request\n'));
});

test('lookup matches the current branch and finds waiting runs, with an explicit override', (t) => {
  const { root, path, git, branch, open, run, refuse, read, write, local } = fixture(t);
  branch();
  write('.oner/001-other/oneshot.md', 'Branch. another\nStatus. running\n');
  write('.oner/board.md', '# Board\n');
  open();
  const before = read('.oner/002-example/oneshot.md');
  const active = local('.oner/002-example/oneshot.md');
  assert.equal(run('status', 'waiting'), '');
  assert.equal(run('next'), diagnose);
  git('switch', '-qc', 'feature/another');
  refuse(['next'], 'No open oneshot run for branch feature/another.');
  assert.equal(run('next', '--log', active), diagnose);
  assert.equal(run('status', 'stopped', 'Request withdrawn', '--log', active), '');
  assert.equal(read('.oner/002-example/oneshot.md'), before.replace('Status. running\n', 'Status. stopped: Request withdrawn\n'));
  git('switch', '-q', 'feature/example');
  refuse(['next'], 'No open oneshot run for branch feature/example.');
});

test('lane replaces the checklist with series steps and carries matching ticks and skips', (t) => {
  const { path, branch, open, run, read, write } = fixture(t);
  branch();
  open('feature', '--request', 'Check the plan');
  const before = read().replace('- [ ] Ground and gate\n', '- [x] gRound and gate. skip: Already scoped\n');
  write(path, before);
  assert.equal(run('lane', 'series'), `${step('series.md', 'Open the program')}Open requests: 1
`);
  assert.equal(read(), before.replace('Lane. feature\n', 'Lane. series\n').replace(/## Lane\n[^]*?(?=## Gate\n)/, `## Lane
- [x] Ground and gate skip: Already scoped
- [ ] Open the program
- [ ] Gate
- [ ] Spec
- [ ] Run the stages
- [ ] Report

`));
});

test('reopen clears the matching step and later steps, including skip reasons', (t) => {
  const { branch, open, run, refuse, read } = fixture(t);
  branch();
  open();
  run('done', 'Diagnose', '--skip', 'Already reproduced');
  run('done', 'Name the mechanism', '--skip', 'Already identified');
  run('done', 'Pin what must not change');
  const before = read();
  refuse(['reopen', 'Unknown step'], 'Step not found: Unknown step');
  assert.equal(read(), before);
  assert.equal(run('reopen', 'name the MECHANISM.'), nameMechanism);
  assert.equal(read(), before
    .replace('- [x] Name the mechanism skip: Already identified\n', '- [ ] Name the mechanism\n')
    .replace('- [x] Pin what must not change\n', '- [ ] Pin what must not change\n'));
});

test('status series hands off the log while steps and requests are open', (t) => {
  const { root, path, branch, open, run, refuse, read } = fixture(t);
  branch();
  open('series', '--request', 'Check the plan');
  const before = read();
  assert.equal(run('status', 'series'), '');
  assert.equal(read(), before.replace('Status. running\n', 'Status. series\n'));
  refuse(['next'], 'No open oneshot run for branch feature/example.');
  assert.equal(run('next', '--log', path).split('\n')[0], 'Next: Ground and gate (feature.md)');
});

test('inbox prints unread lines before next and done, records the count, and keeps each ask as an open request', (t) => {
  const { root, path, branch, open, run, read, write, local } = fixture(t);
  const file = '.oner/messages for this run';
  const inbox = local(file);
  const asks = (text, ...lines) => text.replace('## Requests\n', '## Requests\n' + lines.map((line) => `- [ ] ${line}\n`).join(''));
  branch();
  assert.equal(open('fix', '--inbox', inbox), path + '\n' + diagnose);
  const before = read();
  assert.equal(before.split('\n').slice(6, 9).join('\n'), `Status. running\nInbox. 0 ${inbox}\n`);
  assert.equal(run('inbox'), '');
  assert.equal(read(), before);
  write(file, 'First\n\nSecond\r\n');
  assert.equal(run('next'), 'Inbox: First\nInbox: Second\n' + diagnose + 'Open requests: 2\n');
  assert.equal(read(), asks(before.replace('Inbox. 0 ', 'Inbox. 2 '), 'First', 'Second'));
  assert.equal(run('next'), diagnose + 'Open requests: 2\n');
  write(file, 'First\n\nSecond\r\nThird');
  assert.equal(run('done', 'Diagnose'), 'Inbox: Third\n' + nameMechanism + 'Open requests: 3\n');
  const after = before.replace('Inbox. 0 ', 'Inbox. 3 ').replace('- [ ] Diagnose\n', '- [x] Diagnose\n');
  assert.equal(read(), asks(after, 'First', 'Second', 'Third'));
  write(file, 'First\n\nSecond\r\nThird\nFourth\n');
  assert.equal(run('inbox', '--seen', '2'), '');
  assert.equal(read(), asks(after, 'First', 'Second', 'Third'));
  assert.equal(run('inbox', '--seen', '4'), '');
  assert.equal(read(), asks(after.replace('Inbox. 3 ', 'Inbox. 4 '), 'First', 'Second', 'Third', 'Fourth'), 'a restart records the asks its brief carried');
  assert.equal(run('inbox', '--seen', '4'), '');
  assert.equal(read(), asks(after.replace('Inbox. 3 ', 'Inbox. 4 '), 'First', 'Second', 'Third', 'Fourth'), 'and only once');
  write(file, 'First\n\nSecond\r\nThird\nFourth\n \nFifth\nhold\n CANCEL \n');
  assert.equal(run('inbox'), 'Inbox: Fifth\nInbox: hold\nInbox:  CANCEL \n');
  assert.equal(read(), asks(after.replace('Inbox. 3 ', 'Inbox. 7 '), 'First', 'Second', 'Third', 'Fourth', 'Fifth'), 'hold and cancel are controls, not asks');
  assert.equal(run('inbox'), '');
  const withoutInbox = asks(after, 'First', 'Second', 'Third', 'Fourth', 'Fifth').replace(`Inbox. 3 ${inbox}\n`, '');
  write(path, withoutInbox);
  assert.equal(run('inbox', '--seen', '8'), '');
  assert.equal(run('inbox'), '');
  assert.equal(read(), withoutInbox);
});

test('a follow-up arriving after the last step prevents completion until read', (t) => {
  const { root, branch, open, run, refuse, write, local } = fixture(t);
  branch();
  open('investigation', '--inbox', local('.oner/7.inbox.md'));
  run('done', 'Read before reasoning');
  run('done', 'Prove each claim as far as is cheap');
  run('done', 'Answer');
  write('.oner/7.inbox.md', 'Check the export again\n');
  refuse(['status', 'done'], 'Read the new inbox lines before closing the run. Run `run.mjs inbox`.');
  assert.equal(run('inbox'), 'Inbox: Check the export again\n');
  run('request', '--tick', '1', 'Verified export');
  assert.equal(run('status', 'done'), '');
});

test('a run cannot close while a follow-up from its inbox is still open', (t) => {
  const { root, branch, open, run, write, local } = fixture(t);
  const inbox = local('.oner/7.inbox.md');
  branch();
  open('fix', '--inbox', inbox, '--request', 'Round the tax half up');
  write('.oner/7.inbox.md', 'Also show the order date in the export\n');
  run('inbox');
  run('request', '--tick', '1', 'abc1234');
  const closing = spawnSync(script, ['status', 'done'], { cwd: root, encoding: 'utf8' });
  assert.equal(closing.status, 2);
  assert.match(closing.stderr, /^- \[ \] Also show the order date in the export$/m);
  run('request', '--tick', '2', 'moved: returned in the result');
  assert.doesNotMatch(spawnSync(script, ['status', 'done'], { cwd: root, encoding: 'utf8' }).stderr, /order date/);
});

test('inbox --attach adds the inbox after Status and keeps the larger seen count on replacement', (t) => {
  const { root, path, branch, open, run, read, write, local } = fixture(t);
  branch();
  open('series');
  run('status', 'series');
  const before = read();
  const first = local('.oner/first inbox');
  const second = local('.oner/second inbox');
  const log = ['--log', path];
  assert.equal(run('inbox', '--attach', first, ...log), '');
  assert.equal(read(), before.replace('Status. series\n', `Status. series\nInbox. 0 ${first}\n`));
  write('.oner/second inbox', 'First\nSecond\n');
  assert.equal(run('inbox', '--attach', second, '--seen', '2', ...log), '');
  const attached = before.replace('Status. series\n', `Status. series\nInbox. 2 ${second}\n`)
    .replace('## Requests\n', '## Requests\n- [ ] First\n- [ ] Second\n');
  assert.equal(read(), attached, 'a restarted runner records the asks its brief carried');
  assert.equal(run('inbox', '--attach', second, '--seen', '1', ...log), '');
  assert.equal(read(), attached);
  write('.oner/second inbox', 'First\nSecond\nThird\n');
  assert.equal(run('inbox', ...log), 'Inbox: Third\n');
  assert.equal(read(), attached.replace('Inbox. 2 ', 'Inbox. 3 ').replace('- [ ] Second\n', '- [ ] Second\n- [ ] Third\n'));
  write('.oner/first inbox', 'hold\n');
  assert.equal(run('inbox', '--attach', first, ...log), '');
  assert.equal(run('inbox', ...log), 'Inbox: hold\n', 'a different inbox starts unread');
});

test('next prints the title and request count for a step written by another skill', (t) => {
  const { path, branch, open, run, read, write } = fixture(t);
  branch();
  open('series', '--request', 'Check the plan');
  const before = read().replace('- [ ] Ground and gate\n', '- [ ] Find the initiative\n');
  write(path, before);
  assert.equal(run('next'), `Next: Find the initiative
Its text is not in lanes/series.md: read it in the skill that wrote this lane.
Open requests: 1
`);
  assert.equal(read(), before);
});
