#!/usr/bin/env bash
# Reviews of one change by configured reviewers, one per provider.
# Each provider gets the contract and the scope, then reads the code its own way.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
# providers.env beside this script, when present, overrides these defaults.
ENABLED="codex claude grok"
if [ -f "$here/providers.env" ]; then . "$here/providers.env"; fi
provider="all"
model="${CURSOR_MODEL:-cursor-grok-4.6-low}"
grok_model="${GROK_MODEL:-grok-4.7}"
grok_effort="${GROK_EFFORT:-medium}"
# Measured on one commit across six GPT-5.6 model and effort pairs: Sol reported real
# defects at medium and at high, medium in two thirds of the time, Terra reported
# nothing at either, and Luna spent the most tokens of the three. Pinned for this
# run rather than globally, so the account's own settings still stand elsewhere.
codex_model="${CODEX_MODEL:-gpt-6.2-sol}"
codex_effort="${CODEX_EFFORT:-medium}"
claude_model="${CLAUDE_MODEL:-opus}"
claude_effort="${CLAUDE_EFFORT:-high}"
antigravity_model="${ANTIGRAVITY_MODEL:-gemini-4-neon}"
antigravity_effort="${ANTIGRAVITY_EFFORT:-high}"
# Seconds each voice may run before it is stopped, so one slow reviewer cannot stall a run.
# Codex and Claude finished in 2 to 4 minutes on the Redirect TXT run; Grok ran past 15
# without a report, and earlier Grok reviews took a median of 16 minutes. A stopped voice
# keeps its partial findings in its file.
review_timeout="${EXT_REVIEW_TIMEOUT:-600}"
base=""
intent=""
mode=review
question=""

usage() {
  cat <<'USAGE'
Usage: ext-review.sh [--provider cursor|grok|codex|claude|antigravity|all]
                     [--base <ref>] [--model <slug>] [--intent <text>] [--ask <file>]

  --provider   Which voices to run. Default: all, meaning every voice config.json
               turns on and whose CLI is installed.
  --base       Base to review against. Default: origin/HEAD, else main.
  --model      Model for the cursor voice. Default: config.json, else
               cursor-grok-4.6-low.
               `cursor-agent models` lists what the account can reach.
  --intent     One sentence on what the change is for. The reviewer challenges
               whether the code achieves it, not whether it is the right goal.
  --ask        Answer a question from a file instead of reviewing a diff. The file
               must be readable and non-empty. A clean tree is accepted.
  --timeout    Minutes each voice may run, login check included. Default: 10,
               or EXT_REVIEW_TIMEOUT in seconds.

No diff is assembled here. Each provider is told what to review and reads the
repository through its own harness, because two agents that go looking differently
find different defects. That is the whole reason to run more than one.

The voices run at the same time, and each one writes its own file. stdout carries
the paths and nothing else, so a truncated stream can no longer eat a report.

Each voice has its own deadline including its login check, 10 minutes unless --timeout
says otherwise. A voice past it is stopped with everything it started, its partial output
stays in its file, and it is listed as `timeout`. The others keep running.

Exit 0 when every voice that started finished, 1 when a provider or snapshot failed
or a voice ran past its deadline, 2 on a bad argument or base ref, 3 when there is
nothing to review, 4 when a requested voice's CLI is not logged in. Signed-in voices
still run with exit 4. Exit 127 when no voice could run: none installed, or every one
out of its usage limit.
USAGE
}

need_value() {
  if [ "$2" -lt 2 ]; then
    echo "ext-review: $1 needs a value" >&2
    exit 2
  fi
}

while [ $# -gt 0 ]; do
  case "$1" in
    --provider) need_value "$1" $#; provider="$2"; shift 2 ;;
    --base) need_value "$1" $#; base="$2"; shift 2 ;;
    --model) need_value "$1" $#; model="$2"; shift 2 ;;
    --intent) need_value "$1" $#; intent="$2"; shift 2 ;;
    --ask) need_value "$1" $#; mode=consult; question_file="$2"; shift 2 ;;
    --timeout)
      need_value "$1" $#
      case "$2" in ''|*[!0-9]*|0) echo 'ext-review: --timeout needs whole minutes above 0' >&2; exit 2 ;; esac
      review_timeout=$(( $2 * 60 )); shift 2 ;;
    -h|--help) usage; exit 0 ;;
    *) echo "ext-review: unknown option: $1" >&2; usage >&2; exit 2 ;;
  esac
done

if [ "$mode" = consult ]; then
  if [ ! -f "$question_file" ] || ! question="$(cat < "$question_file")" || [ -z "${question//[[:space:]]/}" ]; then
    echo 'ext-review: --ask needs a readable, non-empty question file' >&2
    exit 2
  fi
  base="${base:-HEAD}"
fi

case "$provider" in
  cursor|grok|codex|claude|antigravity) wanted="$provider" ;;
  all) wanted="$ENABLED" ;;
  *) echo "ext-review: --provider must be cursor, grok, codex, claude, antigravity, or all" >&2; exit 2 ;;
esac
if [ -z "${wanted// /}" ]; then
  echo "ext-review: config.json turns every voice off for this agent, so there is no external review." >&2
  exit 127
fi

# Child Git commands must not inherit a pointer back to the original object database.
source_excludes="$(git config --path --get core.excludesFile 2>/dev/null || true)"
export ONESHOT_REVIEW_EXCLUDES="${source_excludes:-${XDG_CONFIG_HOME:-$HOME/.config}/git/ignore}"
source_attributes="$(git config --path --get core.attributesFile 2>/dev/null || true)"
export ONESHOT_REVIEW_ATTRIBUTES="${source_attributes:-${XDG_CONFIG_HOME:-$HOME/.config}/git/attributes}"
export ONESHOT_REVIEW_AUTOCRLF="$(git config --get core.autocrlf 2>/dev/null || printf false)"
while IFS= read -r key; do unset "$key"; done < <(compgen -e | sed -n '/^GIT_/p')
export GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null
root="$(git rev-parse --show-toplevel 2>/dev/null || pwd)"
cd "$root"
available=""
for voice in $wanted; do
  case "$voice" in
    cursor)
      cursor_cli="$(node "$here/cursor-cli.mjs")" || cursor_cli=cursor-agent
      cli="$cursor_cli" ;;
    grok) cli=grok ;;
    codex) cli=codex ;;
    claude) cli=claude ;;
    antigravity) cli=agy ;;
    *) echo 'ext-review: invalid generated provider list' >&2; exit 2 ;;
  esac
  if command -v "$cli" >/dev/null 2>&1; then available="$available $voice";
  else echo "ext-review: no $voice voice, the $cli CLI is not on PATH. Install it to add this reviewer." >&2; fi
done
wanted="${available# }"
if [ -z "$wanted" ]; then echo 'ext-review: no provider CLI is installed.' >&2; exit 127; fi

check_login() {
  local status_cmd login_cmd out
  case "$1" in
    cursor) status_cmd="$cursor_cli status"; login_cmd="$cursor_cli login" ;;
    grok) status_cmd="grok models"; login_cmd="grok login" ;;
    codex) status_cmd="codex login status"; login_cmd="codex login" ;;
    claude) status_cmd="claude auth status"; login_cmd="claude auth login" ;;
    antigravity) status_cmd="agy login --status"; login_cmd="agy login" ;;
  esac
  if out="$($status_cmd 2>&1)" && ! printf '%s' "$out" | grep -qiE 'not logged in|"loggedIn": *false'; then return 0; fi
  echo "ext-review: the $1 CLI is not logged in. Run \`$login_cmd\` to enable this reviewer." >&2
  return 1
}

if [ -z "$base" ]; then
  # A repository with no refs/remotes/origin/HEAD makes this command fail, and a
  # failing command substitution aborts the whole script under `set -e`. The
  # fallback below is only reachable with the guard.
  base="$(git rev-parse --abbrev-ref --verify -q origin/HEAD 2>/dev/null || true)"
fi
if [ -z "$base" ]; then base="main"; fi

# The scope is written into a command the reviewer is told to run, and git accepts
# refnames a shell would treat as substitution: `git check-ref-format` says
# `$(id)` is a valid branch name. A remote controls what origin/HEAD points at, so
# the ref is checked before it reaches that string.
case "$base" in
  ""|-*|*[!A-Za-z0-9._/-]*)
    echo "ext-review: refusing base ref '$base', it must match [A-Za-z0-9._/-]" >&2
    exit 2 ;;
esac

if ! git rev-parse --verify --quiet --end-of-options "${base}^{commit}" >/dev/null 2>&1; then
  echo "ext-review: base ref '$base' does not exist" >&2
  exit 2
fi

# Reports stay inside the checkout, in .amp/in/, which the clone's info/exclude keeps out of Git.
exclude="$(git -C "$root" rev-parse --path-format=absolute --git-path info/exclude)"
grep -qxF '/.amp/in/' "$exclude" 2>/dev/null || printf '/.amp/in/\n' >>"$exclude"
mkdir -p "$root/.amp/in"
outdir="$(mktemp -d "$root/.amp/in/ext-review.XXXXXX")"
snapshot="$outdir/repository"
# A Grok or Antigravity voice stopped at its deadline or from outside never ran its own cleanup.
cleanup() { rm -rf -- "$snapshot" "$outdir/codex-repository" "$outdir/grok-home" "$outdir/grok-input" "$outdir/grok.jsonl" "$outdir/antigravity-home" "$outdir/antigravity-repository" "$outdir/antigravity-input" "$outdir/antigravity.jsonl"; rmdir "$outdir" 2>/dev/null || true; }
trap cleanup EXIT
rc=0
node "$here/snapshot.mjs" "$root" "$base" "$snapshot" || rc=$?
if [ "$rc" != 0 ] && ! { [ "$mode" = consult ] && [ "$rc" = 3 ]; }; then exit "$rc"; fi
root="$snapshot"
base="review-base"
unset ONESHOT_REVIEW_EXCLUDES ONESHOT_REVIEW_ATTRIBUTES ONESHOT_REVIEW_AUTOCRLF
cd "$root"

# Emptiness is a question about content, not about commit count. A branch can be
# ahead by commits whose net diff is nothing.
has_committed=""
if ! git diff --quiet "$base"...HEAD 2>/dev/null; then has_committed="yes"; fi
has_local=""
if [ -n "$(git status --porcelain 2>/dev/null)" ]; then has_local="yes"; fi

# The voices share this answer, so it is settled once, before any is spawned.
if [ "$mode" = review ] && [ -z "$has_committed" ] && [ -z "$has_local" ]; then
  echo "ext-review: nothing to review against ${base}" >&2
  exit 3
fi

# ---------------------------------------------------------------- cursor voice

# errexit is off inside a function called from an `||` list, so every exit status
# this function cares about is captured explicitly and returned.
contract_head() {
  cat "$here/PROMPT.md"
  printf '\n## Intent\n\n%s\n' "${intent:-Not stated. Work it out from the commit messages.}"
  printf '\n## Scope\n\nRepository root: %s\n\n' "$root"
}

consult_contract() {
  printf 'Answer the question below using only this sanitized repository as context. Read no files outside it.\n\n%s\n' "$question"
}

contract() {
  if [ "$mode" = consult ]; then consult_contract; return; fi
  contract_head
  printf 'Review everything this branch changes against `%s`:\n\n' "$base"
  printf -- "- \`git diff '%s'...HEAD\` for the committed work.\n" "$base"
  printf -- '- `git diff --cached` for staged changes, and `git diff` for working changes.\n'
  printf -- '- `git ls-files --others --exclude-standard` for untracked files, which the\n'
  printf -- '  two commands above never show. Read each one in full.\n\n'
  printf 'Read needed context only inside this sanitized repository. Do not read the original checkout, home directories, credentials or other absolute paths.\n'
}

# The scope for a voice without a shell, as the files write_diffs left in $1.
files_contract() {
  if [ "$mode" = consult ]; then consult_contract; return; fi
  local file
  contract_head
  printf 'Unlike what the section above says, you have no shell. The change against `%s` is already\n' "$base"
  printf 'written to these files. Read each one in full:\n\n'
  for file in committed.diff staged.diff working.diff untracked.txt; do
    if [ -f "$1/$file" ]; then printf -- '- `%s/%s`\n' "$1" "$file"; fi
  done
  if [ -f "$1/untracked.txt" ]; then
    printf '\n`untracked.txt` lists new files that no diff shows. Read each one in full from the repository.\n'
  fi
  printf '\nThe diffs show only the changed hunks. Read the whole current file from the repository\n'
  printf 'whenever a finding depends on code around them. Read needed context only inside this\n'
  printf 'repository and the files above. Do not read the original checkout, home directories,\n'
  printf 'credentials or other absolute paths.\n'
}

run_cursor() {
  local rc=0

  printf '===== cursor: %s, %s =====\n\n' "$model" "$mode"
  contract | "$cursor_cli" -p --trust --mode ask --model "$model" --output-format text || rc=$?
  printf '\n'
  return "$rc"
}

write_diffs() {
  mkdir -p "$1"
  if [ -n "$has_committed" ]; then git diff --no-color "$base"...HEAD >"$1/committed.diff"; fi
  if ! git diff --cached --quiet; then git diff --no-color --cached >"$1/staged.diff"; fi
  if ! git diff --quiet; then git diff --no-color >"$1/working.diff"; fi
  git ls-files --others --exclude-standard >"$1/untracked.txt"
  if [ ! -s "$1/untracked.txt" ]; then rm -f -- "$1/untracked.txt"; fi
}

run_grok() (
  local rc=0 vendor feature input rules
  export GROK_AUTH_PATH="${GROK_AUTH_PATH:-${GROK_HOME:-$HOME/.grok}/auth.json}"
  export GROK_HOME="$outdir/grok-home"
  mkdir -p "$GROK_HOME"
  unset GROK_CONFIG GROK_CONFIG_PATH GROK_SESSION_ID
  for vendor in CLAUDE CURSOR CODEX; do
    for feature in SKILLS RULES AGENTS MCPS HOOKS; do
      export "GROK_${vendor}_${feature}_ENABLED=0"
    done
  done

  # Grok 1.0.77 headless cancels the whole run on the first shell command no allow
  # rule covers, such as `git diff | awk ...`, instead of refusing it and going on
  # as its docs describe. The voice gets no shell: the script writes the git output
  # to files, and Grok reads them. Give the shell back once Grok refuses and continues.
  input="$outdir/grok-input"
  rules='Perform static analysis with read_file, list_dir and grep. You have no shell. Report execution-dependent claims as unproven.'
  if [ "$mode" = review ]; then
    rules='Perform a static, read-only review with read_file, list_dir and grep. You have no shell. Report execution-dependent claims as unproven and complete the review from the available evidence.'
    write_diffs "$input"
  fi

  printf '===== grok: %s (%s), %s =====\n\n' "$grok_model" "$grok_effort" "$mode"
  grok --model "$grok_model" --effort "$grok_effort" --output-format streaming-json \
    --prompt-file <(files_contract "$input") --no-subagents --disable-web-search --sandbox read-only \
    --permission-mode dontAsk --tools read_file,list_dir,grep \
    --rules "$rules" \
    --allow Read --allow Grep --allow Glob >"$outdir/grok.jsonl" || rc=$?
  if [ "$rc" = 0 ]; then stream_text Grok "$outdir/grok.jsonl" || rc=$?
  else stream_text Grok "$outdir/grok.jsonl" --errors || true; fi
  rm -f -- "$outdir/grok.jsonl"
  rm -rf -- "$GROK_HOME" "$input"
  printf '\n'
  return "$rc"
)

# Grok and Antigravity stream JSON lines, so a voice stopped at its deadline keeps the text it wrote.
# Prints that text, broken into a new paragraph after each tool call as Grok's plain
# output does, then its errors; `--errors` prints the errors alone, so a failed run's
# prose cannot read as a usage limit. Exits 1 unless the turn completed and left some text.
stream_text() {
  node -e '
    const [voice, file, mode] = process.argv.slice(1);
    // Antigravity events in the shape of Grok events.
    const read = (line) => {
      const event = JSON.parse(line), step = event.step_update, result = event.result;
      if (step?.step_type === "agent_response") return { type: "text", data: step.text_delta ?? "" };
      if (step?.step_type === "tool") return { type: "tool_call" };
      if (result) return { type: "end", stopReason: result.status === "SUCCESS" ? "end_turn" : result.status, response: result.response, error: result.error && { message: result.error } };
      return event;
    };
    let text = "", whole = "", errors = "", stop = "no end event", resumed = false;
    for (const line of require("node:fs").readFileSync(file, "utf8").split("\n")) {
      if (!line.trim()) continue;
      let event;
      try { event = read(line); } catch { errors += line + "\n"; continue; }
      if (event.type === "text") {
        if (resumed && text) text = text.replace(/\n*$/, "\n\n");
        resumed = false;
        text += event.data;
      } else if (event.type === "tool_call") resumed = true;
      else if (event.type === "error") errors += "Error: " + event.message + "\n";
      else if (event.type === "end") {
        stop = event.stopReason;
        whole = event.response ?? "";
        if (event.error) errors += "Error: " + (event.error.message ?? JSON.stringify(event.error)) + "\n";
      }
    }
    const bare = (s) => s.replace(/\s+/g, "");
    if (!bare(text).includes(bare(whole))) text += "\n\n" + whole;
    console.log(mode === "--errors" ? errors : text + (errors && "\n" + errors));
    if (stop === "end_turn" && !text.trim()) stop = "it wrote nothing";
    if (stop !== "end_turn") {
      console.error("ext-review: " + voice + " stopped before completing review: " + stop);
      process.exitCode = 1;
    }
  ' "$1" "$2" "${3:-}"
}

# ---------------------------------------------------------------- claude voice

# Read tools and read-only git only: dontAsk refuses every tool outside the list.
# No settings file loads, the user's or the reviewed checkout's, and no hook runs:
# a default mode or an allow rule could approve a writing command, and a hook
# would run commands of its own.
run_claude() {
  local rc=0

  printf '===== claude: %s, %s =====\n\n' "$claude_model" "$mode"
  contract | claude -p --model "$claude_model" --effort "$claude_effort" --output-format text \
    --permission-mode dontAsk --setting-sources "" --settings '{"disableAllHooks":true}' \
    --allowedTools Read Grep Glob "Bash(git diff:*)" "Bash(git log:*)" "Bash(git show:*)" "Bash(git ls-files:*)" "Bash(git status:*)" \
    --disallowedTools Edit Write NotebookEdit || rc=$?
  printf '\n'
  return "$rc"
}

# ----------------------------------------------------------- antigravity voice

# The voice can only read: deny rules refuse every command, write, page, and MCP tool, and
# `default` mode refuses a read outside the copy, since nobody is there to approve one. A home
# of its own keeps the user's rules, skills, hooks, and settings out, with the sign-in linked in.
run_antigravity() (
  local rc=0 file home="$outdir/antigravity-home" input="$outdir/antigravity-input" stream="$outdir/antigravity.jsonl"
  local settings='{"agentMode":"","toolPermission":"request-review","allowNonWorkspaceAccess":false,"permissions":{"deny":["command(*)","unsandboxed(*)","write_file(*)","read_url(*)","execute_url(*)","download_url(*)","mcp(*)"]}}'
  mkdir -p "$input" "$home/Library" "$home/.gemini/antigravity-cli" || return
  if [ -d "$HOME/Library/Keychains" ]; then ln -s "$HOME/Library/Keychains" "$home/Library/Keychains" || return; fi
  for file in "$HOME"/.gemini/antigravity-cli/*oauth-token*; do
    if [ -f "$file" ]; then ln -s "$file" "$home/.gemini/antigravity-cli/" || return; fi
  done
  if [ "$mode" = review ]; then write_diffs "$input"; fi

  # agy inlines `@[label](path)` from these files with no permission check, so a reviewed branch
  # could pull a private file into the prompt.
  cp -R "$root" "$outdir/antigravity-repository" || return
  root="$outdir/antigravity-repository"
  cd "$root" || return
  for file in AGENTS.md GEMINI.md; do
    if [ -f "$file" ]; then mv "$file" "$input/repository-$file" || return; fi
  done

  printf '===== antigravity: %s (%s), %s =====\n\n' "$antigravity_model" "$antigravity_effort" "$mode"
  { files_contract "$input"; printf '\nAGENTS.md and GEMINI.md of the repository root, where it has them, are in `%s` as repository-AGENTS.md and repository-GEMINI.md.\n' "$input"; } |
    node -e 'console.log(JSON.stringify({ event: "user", message: { content: require("node:fs").readFileSync(0, "utf8") } }))' |
    HOME="$home" agy --model "$antigravity_model-$antigravity_effort" --settings "$settings" --add-dir "$input" \
      --input-format stream-json --output-format stream-json >"$stream" || rc=$?
  if [ "$rc" = 0 ]; then stream_text Antigravity "$stream" || rc=$?
  else stream_text Antigravity "$stream" --errors || true; fi
  cd "$outdir" || return
  rm -rf -- "$home" "$root" "$input" "$stream"
  printf '\n'
  return "$rc"
)

# ----------------------------------------------------------------- codex voice

# `codex review` exits 0 even when it reports findings, so a non-zero status here
# is a real failure and must not be swallowed.
# Its stdout is the review and its stderr the whole transcript, 75 KB to 1.7 MB, so
# the transcript goes to codex.log, dropped on success. A failed review copies the
# end of its own transcript, where the CLI's error is, into codex.md.
run_codex() {
  local rc=0 one log="$outdir/codex.log"

  if [ "$mode" = consult ]; then
    printf '===== codex: %s, consultation =====\n\n' "$codex_model"
    consult_contract | codex_run - || rc=$?
  fi
  if [ "$mode" = review ] && [ -n "$has_committed" ]; then
    printf '===== codex: %s, built-in review, %s..HEAD =====\n\n' "$codex_model" "$base"
    one=0
    codex_run review --base "$base" || one=$?
    if [ "$one" != "0" ]; then rc="$one"; fi
  fi
  if [ "$mode" = review ] && [ -n "$has_local" ]; then
    printf '===== codex: %s, built-in review, uncommitted and untracked =====\n\n' "$codex_model"
    one=0
    codex_run review --uncommitted || one=$?
    if [ "$one" != "0" ] && [ "$rc" = "0" ]; then rc="$one"; fi
  fi
  if [ "$rc" = 0 ]; then rm -f -- "$log"; fi
  return "$rc"
}

codex_run() {
  local one=0 mark=0 log="$outdir/codex.log" sandbox=read-only
  if [ "$mode" = consult ]; then sandbox=workspace-write; fi
  if [ -f "$log" ]; then mark="$(wc -l <"$log" | tr -d ' ')"; fi
  local copy="$outdir/codex-repository"
  rm -rf -- "$copy" || return
  cp -R "$root" "$copy" || return
  (
    cd "$copy" || exit
    codex exec --ignore-user-config --ignore-rules \
      -c model="$codex_model" -c model_reasoning_effort="$codex_effort" \
      -c sandbox_mode="$sandbox" -c approval_policy=never \
      -c sandbox_workspace_write.network_access=false \
      -c 'sandbox_workspace_write.writable_roots=[]' \
      -c sandbox_workspace_write.exclude_slash_tmp=true \
      -c sandbox_workspace_write.exclude_tmpdir_env_var=true "$@"
  ) 2>>"$log" || one=$?
  printf '\n'
  if [ "$one" != 0 ]; then
    printf '===== codex: last lines of its transcript, %s =====\n\n' "$log"
    tail -n +"$((mark + 1))" "$log" | tail -n 40
  fi
  return "$one"
}

# ------------------------------------------------------------------ dispatcher

ran=0
failed=0
limited=0
timedout=0
logged_out=""
lines=""

# The reports run to tens of kilobytes. They used to share one stdout, where
# anything that truncated the stream ate the first voice whole, so each one gets
# its own file and stdout carries the paths alone.
# A voice out of its usage limit is skipped, not failed: the run goes on with the
# others. Codex prints "You've hit your usage limit"; Cursor's text comes from its
# server, so the pattern is broader than any one message.
tally() {
  local status
  if [ "$1" = login ]; then
    logged_out="yes"
    cat "$3" >&2
    rm -f -- "$3"
    return
  fi
  if [ "$1" = timeout ]; then
    timedout=$((timedout + 1)); status="timeout"
    echo "ext-review: the $2 voice ran past its deadline and was stopped, its partial output is in $3" >&2
  elif [ "$1" = 0 ]; then
    ran=$((ran + 1)); status="ok"
  elif grep -qiE "usage limit|hit your limit|rate limit|quota|resource.?exhausted" "$3"; then
    limited=$((limited + 1)); status="limit"
    echo "ext-review: the $2 voice is out of its usage limit and was skipped, its output is in $3" >&2
  else
    failed=$((failed + 1)); status="exit $1"
    echo "ext-review: the $2 voice exited $1, its output is in $3" >&2
  fi
  lines="$lines
$(printf '%-8s %-9s %s' "$2" "$status" "$3")"
}

# Codex starts shell tools in sessions of their own, so descendants outside the group are collected too.
descendants() {
  ps -A -o pid= -o ppid= -o pgid= | awk -v root="$1" '
    { kids[$2] = kids[$2] " " $1; group[$1] = $3 }
    END { q[1] = root; h = 1; t = 1
      while (h <= t) { n = split(kids[q[h++]], k, " "); for (j = 1; j <= n; j++) { q[++t] = k[j]; if (group[k[j]] != root) print k[j] } } }'
}
# TERM to each voice's group and outside descendants, then KILL what is left after five seconds.
stop_groups() {
  local pid procs="" i alive
  for pid in "$@"; do procs="$procs $(descendants "$pid" | tr '\n' ' ' || true)"; done
  for pid in "$@"; do kill -TERM -- "-$pid" 2>/dev/null || true; done
  for pid in $procs; do kill -TERM "$pid" 2>/dev/null || true; done
  for i in 1 2 3 4 5; do
    alive=""
    for pid in "$@"; do if kill -0 -- "-$pid" 2>/dev/null; then alive=1; fi; done
    for pid in $procs; do if kill -0 "$pid" 2>/dev/null; then alive=1; fi; done
    if [ -z "$alive" ]; then return 0; fi
    sleep 1
  done
  for pid in "$@"; do kill -KILL -- "-$pid" 2>/dev/null || true; done
  for pid in $procs; do kill -KILL "$pid" 2>/dev/null || true; done
}
# Voices in their own groups do not die with the script's, so an interrupt stops them here.
stop_voices() {
  local voice pid leaders=""
  for voice in $pending; do pid="${voice}_pid"; leaders="$leaders ${!pid}"; done
  if [ -n "${leaders// /}" ]; then stop_groups $leaders; fi
}

# The voices run at once, so the wall clock is the slowest of them. Job control gives
# each its own process group, and goes off after the launches, because bash 3.2 with it
# on hands Ctrl-C to the poll's `sleep` and skips the trap. A voice's last act renames
# its exit status into <voice>.rc.
set -m
pending=""
trap 'stop_voices; exit 130' INT TERM HUP
launch() {
  {
    rc=0
    if check_login "$1"; then "run_$1" || rc=$?; else rc=login; fi
    printf '%s' "$rc" >"$outdir/$1.rc.tmp"
    mv -f -- "$outdir/$1.rc.tmp" "$outdir/$1.rc"
  } >"$outdir/$1.md" 2>&1 </dev/null &
  printf -v "$1_pid" '%s' "$!"
  disown "$!"
  pending="$pending $1"
}

for voice in $wanted; do launch "$voice"; done
set +m

clock=$SECONDS
while [ -n "${pending// /}" ]; do
  still=""
  overdue=""
  for voice in $pending; do
    pid="${voice}_pid"; pid="${!pid}"
    limit="$review_timeout"
    # The second look at .rc closes the race with a voice that wrote it and exited
    # between the first look and kill -0. A voice gone with no .rc was killed from outside.
    if [ -f "$outdir/$voice.rc" ] || ! kill -0 "$pid" 2>/dev/null; then
      rc=137
      if [ -f "$outdir/$voice.rc" ]; then rc="$(cat "$outdir/$voice.rc")"; rm -f -- "$outdir/$voice.rc"; fi
      tally "$rc" "$voice" "$outdir/$voice.md"
    elif [ $((SECONDS - clock)) -ge "$limit" ]; then
      overdue="$overdue $voice"
    else
      still="$still $voice"
    fi
  done
  # Voices that reach their deadline together share one five-second grace.
  if [ -n "$overdue" ]; then
    leaders=""
    for voice in $overdue; do pid="${voice}_pid"; leaders="$leaders ${!pid}"; done
    stop_groups $leaders
    for voice in $overdue; do
      file="$outdir/$voice.md"
      limit="$review_timeout"
      if [ -f "$outdir/$voice.jsonl" ]; then stream_text "$voice" "$outdir/$voice.jsonl" >>"$file" 2>/dev/null || true; fi
      printf '\n===== %s: stopped at its %s-second deadline, this %s is incomplete =====\n' "$voice" "$limit" "$mode" >>"$file"
      if [ "$voice" = codex ] && [ -f "$outdir/codex.log" ]; then printf 'Its transcript so far is in %s.\n' "$outdir/codex.log" >>"$file"; fi
      tally timeout "$voice" "$file"
    done
  fi
  pending="$still"
  if [ -n "${pending// /}" ]; then sleep 1; fi
done
trap - INT TERM HUP

# Only ever empty when no voice was spawned, which is exactly when it is litter.
rmdir "$outdir" 2>/dev/null || true

if [ -n "$lines" ]; then
  printf 'ext-review: each voice wrote its own file. Read every one of them in full.\n%s\n' "$lines"
fi

if [ -n "$logged_out" ]; then exit 4; fi
if [ "$failed" -gt 0 ] || [ "$timedout" -gt 0 ]; then exit 1; fi
if [ "$ran" -gt 0 ]; then exit 0; fi
if [ "$limited" -gt 0 ]; then echo "ext-review: no voice could run, every one is out of its usage limit." >&2
else echo "ext-review: no voice could run. Install at least one provider CLI." >&2; fi
exit 127
