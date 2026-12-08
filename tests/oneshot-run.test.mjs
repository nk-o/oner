import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../skills/oneshot/run.mjs', import.meta.url));
const diagnose = "Next: Diagnose (fix.md)\n" +
  "1. **Diagnose.** Run `diagnose` through its step 4, Probe. Its loop is this lane's\n" +
  "   reproduction: paste the command and its failing output into the run log, and its ranked\n" +
  "   hypotheses too. When a user can see the bug, also save it as a screenshot or a recording in\n" +
  "   the run folder's `media/`, since it becomes the pull request's Before. A bug with no loop is\n" +
  "   a bug you cannot prove fixed, so when `diagnose` stops for lack of one, stop here and say\n" +
  "   what you tried.\n";
const nameMechanism = "Next: Name the mechanism (fix.md)\n" +
  "2. **Name the mechanism.** The one that survived the probes, with the `file:line` that proves\n" +
  "   it and the probe output that showed it, before planning any fix.\n";

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'oneshot-run-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trimEnd();
  git('init', '-q', '-b', 'main');
  git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', 'commit', '-qm', 'Fixture', '--allow-empty');
  const head = git('rev-parse', 'HEAD');
  const path = '.oner/001-example/oneshot.md';
  const run = (...args) => execFileSync(script, args, { cwd: root, encoding: 'utf8' });
  const refuse = (args, message) => {
    const result = spawnSync(script, args, { cwd: root, encoding: 'utf8' });
    assert.equal(result.status, 2, result.stderr);
    assert.equal(result.stdout, '');
    assert.equal(result.stderr, message + '\n');
  };
  const branch = () => git('switch', '-qc', 'feature/example');
  const open = (lane = 'fix', ...args) => run('open', '--lane', lane, '--slug', 'example', ...args);
  const read = (file = path) => readFileSync(join(root, file), 'utf8');
  const write = (file, contents) => {
    const fullPath = join(root, file);
    mkdirSync(dirname(fullPath), { recursive: true });
    writeFileSync(fullPath, contents);
  };
  return { root, git, head, path, run, refuse, branch, open, read, write };
}

test('open writes the exact log and Git ignores it', (t) => {
  const { git, head, path, branch, open, read } = fixture(t);
  branch();
  assert.equal(open('investigation', '--request', 'Read the caller', '--request', 'Check the result'), `${path}
Next: Read before reasoning (investigation.md)
1. **Read before reasoning.** A narrow question, one module or one path: read the code
   yourself. A broad one: two to four read-only subagents at once, each on one slice, each
   returning \`file:line\` leads. Open every lead before you repeat it as fact.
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
- [ ] Get each claim down the evidence rungs
- [ ] Answer

## Gate

## Assumptions

## Checks

## Review
`);
  assert.equal(read('.gitignore'), '.oner/\n');
  assert.equal(git('check-ignore', path), path);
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

test('open numbers runs after folders in both locations and appends the ignore line once', (t) => {
  const { branch, open, read, run, write } = fixture(t);
  branch();
  write('.gitignore', 'scratch');
  write('.oner/006-earlier/oneshot.md', 'Status. done\n');
  write('specs/008-kept/plan.md', '# Plan\n');
  assert.equal(open(), '.oner/009-example/oneshot.md\n' + diagnose);
  run('status', 'stopped', 'Request withdrawn');
  write('.oner/012-other/oneshot.md', 'Status. done\n');
  assert.equal(open(), '.oner/013-example/oneshot.md\n' + diagnose);
  assert.equal(read('.gitignore'), 'scratch\n.oner/\n');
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
- [ ] Break it
- [ ] QA pass
- [ ] Look at it as the owner would
- [ ] Check against the request
- [ ] Cross the boundary if the change does
- [ ] Review
- [ ] Resolve
- [ ] Round two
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
  assert.equal(run('done', 'Ground and gate'), `Next: Open the program (series.md)
2. **Open the program.** Set \`Lane. series\` in the run log, and make its **Lane** the feature
   lane's first step followed by this lane's steps from this one on. The log stays where it is, with \`Status.
   running\`, until step 4 moves it, so the hook keeps reminding through the gate and the spec.
`);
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
- [ ] Get each claim down the evidence rungs
- [ ] Answer
- [ ] Read the caller`);
  assert.equal(read(), before);
  run('done', 'Read before reasoning');
  run('done', 'Get each claim down the evidence rungs');
  assert.equal(run('done', 'Answer'), 'All steps done.\n');
  refuse(['status', 'done'], 'Cannot mark the run done while lines are open:\n- [ ] Read the caller');
  run('request', '--tick', '1', 'Read');
  const completed = read();
  assert.equal(run('status', 'done'), '');
  assert.equal(read(), completed.replace('Status. running\n', 'Status. done\n'));
});

test('lookup matches the current branch and finds waiting runs, with an explicit override', (t) => {
  const { root, path, git, branch, open, run, refuse, read, write } = fixture(t);
  branch();
  write('.oner/001-other/oneshot.md', 'Branch. another\nStatus. running\n');
  write('.oner/board.md', '# Board\n');
  open();
  const before = read('.oner/002-example/oneshot.md');
  const active = join(root, '.oner/002-example/oneshot.md');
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
  assert.equal(run('lane', 'series'), `Next: Open the program (series.md)
2. **Open the program.** Set \`Lane. series\` in the run log, and make its **Lane** the feature
   lane's first step followed by this lane's steps from this one on. The log stays where it is, with \`Status.
   running\`, until step 4 moves it, so the hook keeps reminding through the gate and the spec.
Open requests: 1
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
  assert.equal(run('next', '--log', join(root, path)).split('\n')[0], 'Next: Ground and gate (feature.md)');
});

test('inbox prints unread lines before next and done and records the count', (t) => {
  const { root, path, branch, open, run, read, write } = fixture(t);
  const file = '.oner/messages for this run';
  const inbox = join(root, file);
  branch();
  assert.equal(open('fix', '--inbox', inbox), path + '\n' + diagnose);
  const before = read();
  assert.equal(before.split('\n').slice(6, 9).join('\n'), `Status. running\nInbox. 0 ${inbox}\n`);
  assert.equal(run('inbox'), '');
  assert.equal(read(), before);
  write(file, 'First\n\nSecond\r\n');
  assert.equal(run('next'), 'Inbox: First\nInbox: Second\n' + diagnose);
  assert.equal(read(), before.replace('Inbox. 0 ', 'Inbox. 2 '));
  assert.equal(run('next'), diagnose);
  write(file, 'First\n\nSecond\r\nThird');
  assert.equal(run('done', 'Diagnose'), 'Inbox: Third\n' + nameMechanism);
  const after = before.replace('Inbox. 0 ', 'Inbox. 3 ').replace('- [ ] Diagnose\n', '- [x] Diagnose\n');
  assert.equal(read(), after);
  write(file, 'First\n\nSecond\r\nThird\nFourth\n');
  assert.equal(run('inbox', '--seen', '2'), '');
  assert.equal(read(), after);
  assert.equal(run('inbox', '--seen', '4'), '');
  assert.equal(read(), after.replace('Inbox. 3 ', 'Inbox. 4 '));
  write(file, 'First\n\nSecond\r\nThird\nFourth\n \nFifth\n');
  assert.equal(run('inbox'), 'Inbox: Fifth\n');
  assert.equal(read(), after.replace('Inbox. 3 ', 'Inbox. 5 '));
  assert.equal(run('inbox'), '');
  const withoutInbox = after.replace(`Inbox. 3 ${inbox}\n`, '');
  write(path, withoutInbox);
  assert.equal(run('inbox', '--seen', '8'), '');
  assert.equal(run('inbox'), '');
  assert.equal(read(), withoutInbox);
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
