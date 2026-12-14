#!/usr/bin/env bash
# Lifecycle hook for the oneshot skill. It runs on session start, resume, and
# compaction, on every prompt, and when a turn ends. It acts only when the
# current branch or project has a run, a program, or open requests in Oner's
# private workspace, and it never fails the prompt.
#
# A session in a grouping folder also sees the checkouts it can work in.
# SessionStart and Stop save the open run there, edits made outside run.mjs too.
# SessionStart and UserPromptSubmit print one reminder, which the host adds to
# the model's context. PermissionRequest hands the request to permission.mjs
# while a run or a series this session drives is running, so the user is asked
# only for what that script leaves to them. Stop keeps an unattended run from
# ending on a progress report: in a session that loaded the skill, while Status
# reads running and the log's Lane checklist has open items, it asks the model
# to continue, naming them. A log marked done that still has open items in Lane
# or Requests gets the same reminder, because a run that skipped its tail must
# not end looking finished. A series is the same one level up: while its program is running, the
# session that ran series.mjs is asked to take its next action. It asks once per
# state of the work, so a turn that ends again with nothing changed since the
# last ask is let go, and never while the run or the series is waiting.
set -u
host="${2:-claude}"
if [ "$#" -gt 0 ] && { [ "$1" != '--host' ] || [ "$#" != 2 ]; }; then exit 0; fi
case "$host" in claude|codex) ;; *) exit 0 ;; esac

input="$(cat 2>/dev/null || true)"
field() { printf '%s' "$input" | jq -r "$1" 2>/dev/null || true; }
event="$(field '.hook_event_name // empty')"
prompt="$(field '.prompt // empty')"

cwd="$(field '.cwd // empty')"
if [ -n "$cwd" ] && [ -d "$cwd" ]; then
  cd "$cwd" 2>/dev/null || exit 0
fi

# A session opened in a folder that holds several repositories, as T3 Code does
# for a multi-repository project, has no checkout: its board and asks live in
# that folder, and it has no run log or series of its own.
branch=""
primary=""
set --
if root="$(git rev-parse --show-toplevel 2>/dev/null)"; then
  branch="$(git rev-parse --abbrev-ref HEAD 2>/dev/null)" || exit 0
  # The primary checkout identifies the project shared by its worktrees.
  primary="$(git worktree list --porcelain 2>/dev/null | sed -n 's/^worktree //p' | head -n 1)"
  set -- "$root"
else
  case "$(field '.hook_event_name // empty')" in
    PermissionRequest) exit 0 ;;
    SessionStart) node "$(dirname "$0")/workspace.mjs" context --hook 2>/dev/null || true ;;
    UserPromptSubmit|Stop)
      while IFS= read -r -d '' path; do
        set -- "$@" "$PWD/$path"
      done < <(node "$(dirname "$0")/workspace.mjs" context --checkout-paths 2>/dev/null)
      ;;
  esac
  root="$PWD"
fi
state_path="$(dirname "$0")/project-state.mjs"
project_state="$(node "$state_path" "$root" 2>/dev/null)" || exit 0
if [ -z "$primary" ] && [ "$#" -eq 0 ] && [ ! -d "$project_state" ] &&
  [ ! -d "$root/.oner" ] && [ ! -d "$root/.specs" ]; then exit 0; fi
if [ "$event" = SessionStart ]; then
  for conflict in "$project_state"/.migration-conflicts/*.json; do
    [ -f "$conflict" ] || continue
    printf '%s\n' "Oner found conflicting legacy files. Read $project_state/.migration-conflicts and compare the copies before continuing the affected task."
    break
  done
  for source in "$root" "${primary:-$root}"; do
    if [ -d "$source/.oner" ] || [ -d "$source/.specs" ]; then
      printf '%s\n' "Legacy Oner state is still present. Use $(dirname "$0")/migrate.mjs to import it into the private workspace before resuming old tasks."
      break
    fi
  done
  if [ -n "$primary" ]; then
    node "$(dirname "$0")/workspace.mjs" resume --hook 2>/dev/null || true
  fi
fi

runner="$(cd "$(dirname "$0")" 2>/dev/null && pwd)/run.mjs"
requests="$project_state/requests.md"
has_asks() { [ -f "$requests" ] && grep -q '[^[:space:]]' "$requests" 2>/dev/null; }
if [ "$(field '.hook_event_name // empty')" = "SessionStart" ] && has_asks; then
  printf '%s\n%s\n' "Asks still open from earlier work, kept in $requests. Delete a line once it is done or dropped:" "$(grep '[^[:space:]]' "$requests" | head -n 20)"
fi
guards="$project_state/guards.md"
if [ "$(field '.hook_event_name // empty')" = "SessionStart" ] && [ "$(field '.source // "startup"')" = startup ] && [ -n "$primary" ] && [ -f "$guards" ]; then
  waiting="$(grep -c '[^[:space:]]' "$guards" 2>/dev/null || true)"
  if [ "${waiting:-0}" -gt 0 ]; then
    printf '%s\n' "$waiting Guard lines from earlier reports wait in $guards. Run \`reflect\` on them when the user asks. Mention them only when the user asks about open work or lessons."
  fi
fi

board="$project_state/board.md"
if [ "$(field '.hook_event_name // empty')" = "SessionStart" ] && [ -f "$board" ]; then
  open_tasks="$(awk -F'|' '/^\| *[0-9]+ *\|/ {
    id = $2; state = $3; gsub(/^ +| +$/, "", id); gsub(/^ +| +$/, "", state)
    if (state == "done") next
    all = all (all ? ", " : "") id " " state
    if (state == "waits on you") owner = owner (owner ? ", " : "") id
  } END { if (all) print all; if (owner) print owner }' "$board" 2>/dev/null || true)"
  if [ -n "$open_tasks" ]; then
    printf '%s\n' "The dispatcher board $board has open tasks: $(printf '%s' "$open_tasks" | head -n 1).$(
      [ "$(printf '%s\n' "$open_tasks" | wc -l)" -gt 1 ] && printf ' Waiting on the owner: %s.' "$(printf '%s' "$open_tasks" | sed -n 2p)")"
    printf '%s\n' "If the owner talks to this session, read the board and $(cd "$(dirname "$0")" 2>/dev/null && pwd)/references/dispatcher.md before answering."
  fi
fi

log=""
status=""
closed=""
transcript="$(field '.transcript_path // empty')"
session_id="$(field '.session_id // empty')"
session_tag="$(printf '%s' "${session_id:-$transcript}" | { shasum 2>/dev/null || sha1sum; } | cut -c1-12)"
group_state=""
bound_run=""
previous_run=""
run_choices=""
runner_log=""
run_directory="$root"
if [ -z "$primary" ] && { [ -n "$transcript" ] || [ -n "$session_id" ]; }; then
  group_state="$project_state/.run-stop-target-$session_tag"
  old_binding=""
  # Older T3 sessions recorded their active run before grouping mirrors shared state.
  if [[ "${root##*/}" == t3-* ]] && checkout_id="$(node "$state_path" --checkout-id "$root" 2>/dev/null)"; then
    old_binding="${project_state%/*}/$checkout_id/${group_state##*/}"
    if [ "$old_binding" = "$group_state" ] || [ ! -f "$old_binding" ] || [ -L "$old_binding" ]; then
      old_binding=""
    elif [ ! -f "$group_state" ]; then
      group_state="$old_binding"
    fi
  fi
  [ ! -L "$group_state" ] || group_state=""
  if [ -n "$group_state" ] && [ -f "$group_state" ]; then
    previous_run="$(cat "$group_state" 2>/dev/null || true)"
    case "$event:$prompt" in
      "UserPromptSubmit:The oneshot run in "*" is open and this turn ended with steps still open:"*| \
      "UserPromptSubmit:The oneshot series in "*" is open, "*| \
      "UserPromptSubmit:Asks are still open in $requests:"*) ;;
      UserPromptSubmit:*)
        rm -f "$group_state" 2>/dev/null
        if [ -n "$old_binding" ] && [ "$old_binding" != "$group_state" ]; then rm -f "$old_binding" 2>/dev/null; fi ;;
    esac
    if [ -f "$group_state" ]; then bound_run="$previous_run"; fi
  fi
fi
for repo in "$@"; do
  on="$branch"
  repo_state="$project_state"
  if [ -z "$primary" ]; then
    on="$(git -C "$repo" rev-parse --abbrev-ref HEAD 2>/dev/null)" || continue
    repo_state="$(node "$state_path" "$repo" 2>/dev/null)" || continue
  fi
  { [ -n "$on" ] && [ "$on" != "HEAD" ]; } || continue
  for candidate in "$repo_state"/*/oneshot.md; do
    [ "$log" != "$candidate" ] || continue
    [ ! -L "${candidate%/*}" ] && [ ! -L "$candidate" ] || continue
    [ -z "$bound_run" ] || [ "$candidate" = "$bound_run" ] || continue
    [ -f "$candidate" ] && grep -qxF "Branch. $on" "$candidate" 2>/dev/null || continue
    state="$(sed -nE 's/^Status\. (running|waiting)$/\1/p' "$candidate" | head -n 1)"
    if [ -n "$state" ]; then
      if [ -n "$log" ]; then
        for choice in "$log" "$candidate"; do
          label=""
          [ "$choice" != "$previous_run" ] || label=" (previous run)"
          run_choices="$run_choices
- $choice$label"
        done
        log=""
        status=""
        break 2
      fi
      log="$candidate"
      status="$state"
      run_directory="$repo"
      continue
    fi
    [ -z "$primary" ] || { grep -qxF 'Status. done' "$candidate" 2>/dev/null && closed="$candidate"; }
  done
done
if [ "$(field '.hook_event_name // empty')" = "SessionStart" ] && [ -n "$primary" ]; then
  team_task=""
  [ -z "$log" ] || team_task="$(sed -n 's/^Team task\. //p' "$log" | head -n 1)"
  if [ -n "$team_task" ]; then
    node "$(dirname "$0")/workspace.mjs" context --hook --task "$team_task" 2>&1 || true
  else
    node "$(dirname "$0")/workspace.mjs" context --hook 2>/dev/null || true
  fi
fi
run_stop_state="${log%/*}/.stop-state-$session_tag"
runner_note=""
if [ -z "$primary" ] && [ -n "$log" ]; then
  printf -v checkout '%q' "$run_directory"
  runner="cd $checkout && $runner"
fi
if [ -n "$log" ]; then
  printf -v runner_log ' --log %q' "$log"
  runner_note=" Pass \`${runner_log# }\` to other run.mjs commands for this run."
fi

# Every open program, one folder per line. Several can run at once.
programs=""
for candidate in "$project_state"/*/program.json; do
  [ -f "$candidate" ] || continue
  case "$(jq -r '.status // "running"' "$candidate" 2>/dev/null)" in
    running|waiting) programs="$programs$(dirname "$candidate")
" ;;
  esac
done
# A delegate in an isolated worktree has a detached HEAD and no run log of its
# own; the run it works for is any running log in this repository.
delegate=false
if [ "$branch" = "HEAD" ]; then
  for candidate in "$project_state"/*/oneshot.md; do
    [ -f "$candidate" ] && grep -qxF 'Status. running' "$candidate" 2>/dev/null && delegate=true
  done
fi
case "$(field '.hook_event_name // empty')" in
  SessionStart|Stop)
    [ -z "$log" ] || node "$(dirname "$0")/workspace.mjs" save --log "$log" --client "$host" >/dev/null || true
    # series.mjs writes a program's state on its own, so its log is saved here too.
    while IFS= read -r program; do
      [ -z "$program" ] || [ ! -f "$program/oneshot.md" ] ||
        node "$(dirname "$0")/workspace.mjs" save --log "$program/oneshot.md" --client "$host" >/dev/null 2>&1 || true
    done <<< "$programs" ;;
esac
[ -n "$log" ] || [ -n "$closed" ] || [ -n "$programs" ] || [ "$delegate" = true ] ||
  [ "$(field '.hook_event_name // empty')" = UserPromptSubmit ] ||
  { [ "$(field '.hook_event_name // empty')" != PermissionRequest ] && has_asks; } || exit 0

rel="${log#"$root"/}"
# The open-asks reminder is let go once per session, so its latch is the session's own.
asks_state="$project_state/.requests-stop-state-$session_tag"
pstatus() { jq -r '.status // "running"' "$1/program.json" 2>/dev/null; }
# Only the session that ran series.mjs has this line, so a session that merely
# saw the reminder below is not taken for the one coordinating the series.
# Existing transcripts can name a program by its former checkout path.
coordinates() {
  [ -f "$transcript" ] || return 1
  grep -qF "series program: $1/program.json" "$transcript" 2>/dev/null ||
    grep -qF "series program: $primary/.oner/${1##*/}/program.json" "$transcript" 2>/dev/null ||
    grep -qF "series program: $primary/.specs/${1##*/}/program.json" "$transcript" 2>/dev/null
}
# The open programs this session coordinates, and those of them running.
coordinated=""
driving=""
while IFS= read -r program; do
  [ -n "$program" ] && coordinates "$program" || continue
  coordinated="$coordinated$program
"
  [ "$(pstatus "$program")" = running ] && driving="$driving$program
"
done <<EOF
$programs
EOF
unticked() {
  awk '/^## /{on = ($0 == "## Lane" || $0 == "## Requests")} on && /^- \[ \] /' "$1" | head -n 6
}
progress() {
  jq -r '"\([.stages[] | select(.state == "done")] | length) of \(.stages | length) stages done"' \
    "$1/program.json" 2>/dev/null
}
series="$(cd "$(dirname "$0")" 2>/dev/null && pwd)/series.mjs"
# A stale log must not steer, or approve for, a session that never ran the skill.
# Codex has no skill tool: the skill is loaded once its text is in the
# transcript, since a dispatcher's brief names the SKILL.md path before any read.
loaded() {
  [ -f "$transcript" ] || return 1
  if [ "$host" = codex ]; then
    grep -qE '<name>oneshot(-auto)?</name>|\$oneshot|name: oneshot(-auto)?\\+n[^"]{0,24}description:' "$transcript" 2>/dev/null
  else
    grep -qE '<command-name>/oneshot(-auto)?<|Base directory for this skill: [^"\\]*/skills/oneshot(-auto)?(\\|")' \
      "$transcript" 2>/dev/null
  fi
}
lead_loaded() {
  [ -f "$transcript" ] || return 1
  if [ "$host" = codex ]; then
    grep -qE '<name>lead</name>|name: lead\\+n[^"]{0,24}description:' "$transcript" 2>/dev/null
  else
    grep -qE '<command-name>/lead<|Base directory for this skill: [^"\\]*/skills/lead(\\|")' "$transcript" 2>/dev/null
  fi
}
leads() { [ -n "$driving" ] && lead_loaded; }
# A series this session coordinates that waits on the user holds the open-asks reminder.
held() {
  while IFS= read -r program; do
    [ -n "$program" ] && [ "$(pstatus "$program")" = waiting ] && return 0
  done <<EOF
$coordinated
EOF
  return 1
}

case "$(field '.hook_event_name // empty')" in
  Stop)
    # Background work or a scheduled wakeup starts the next turn by itself.
    [ "$(field '(.background_tasks // []) | length')" = "0" ] || exit 0
    [ "$(field '(.session_crons // []) | length')" = "0" ] || exit 0
    if ! loaded; then
      leads || exit 0
      log=""
      closed=""
      status=""
    fi

    # A stage run that waits on the user holds the series with it.
    [ "$status" = "waiting" ] && exit 0
    message=""
    open=""
    if [ -n "$log" ] && [ "$status" = "running" ]; then
      open="$(unticked "$log")"
    fi
    unfinished=""
    [ -z "$log" ] && [ -n "$closed" ] && unfinished="$(unticked "$closed")"
    if [ -n "$open" ]; then
      scope=""
      if [ -z "$primary" ] && [ -z "$bound_run" ]; then
        # A replay can continue this run. The next user prompt gets its own choice.
        [ -n "$group_state" ] && mkdir -m 700 -p "$project_state" 2>/dev/null &&
          printf '%s\n' "$rel" 2>/dev/null >"$group_state" || exit 0
        scope="Continue this run only if it belongs to the task this session is handling. "
      fi
      state="$run_stop_state"
      tracked="$(cat "$(dirname "$log")"/*.md 2>/dev/null)"
      message="The oneshot run in $rel is open and this turn ended with steps still open:
$open
${scope}If nothing needs the user, continue with the first open step now, and put any status note in the same message as the next tool call. If the run does need the user, at the gate, at one of the hard stops, at a conflict with the spec or a gate decision, or for a login only the user can supply, run \`$runner status waiting$runner_log\` and end the turn. If the user's last message was about something else, end the turn and leave the run open.$runner_note"
    elif [ -n "$unfinished" ]; then
      state="$(dirname "$closed")/.stop-state-$session_tag"
      tracked="$(cat "$(dirname "$closed")"/*.md 2>/dev/null)"
      message="The oneshot run in ${closed#"$root"/} says \`Status. done\`, but these lines are still open:
$unfinished
Run \`$runner status running --log $closed\` and do each one, or skip it with \`$runner done \"<title>\" --skip \"<reason>\" --log $closed\`. Name a skipped request in the report, and a skipped step only when it changes what the user should do. A run is done only when every line is ticked."
    elif [ -n "$driving" ]; then
      first="$(printf '%s' "$driving" | head -n 1)"
      state="$first/.stop-state-$session_tag"
      tracked=""
      message=""
      while IFS= read -r program; do
        [ -n "$program" ] || continue
        tracked="$tracked$(cat "$program/program.json" 2>/dev/null)"
        message="${message:+$message
}The oneshot series in $program is open, $(progress "$program"), and this turn ended before it finished."
      done <<EOF
$driving
EOF
      message="$message
Only series.mjs marks a stage done: a finished worker, green local checks, an open or merged pull request, and a started deployment do not. Read ## Now in each series log, then run \`$series next --program <folder>\` for each series above and take every action it prints, in order, with any status note in the same message as the tool call. An ask action already recorded the wait. For a question next did not record, run \`$series wait <reason> \"<pending action>\" --stage <id> --program <folder>\`. For any question, hand the other stages' work to background delegates, then ask and end the turn. When every action left is a wait or a question already asked, end the turn. For a lost login, leave out --stage. If the user's last message was about something else, end the turn and leave the series open."
    elif has_asks && ! held; then
      state="$asks_state"
      tracked="$(cat "$requests" 2>/dev/null)"
      message="Asks are still open in $requests:
$(grep '[^[:space:]]' "$requests" | head -n 6)
When they belong to the task the user gave this session, a report on one of them is a status note, not the end of the task: take the next one now, with any status note in the same message as the next tool call, and delete each line once it is done. If the next one needs the user, ask and end the turn. If they are not this session's task, or the user's last message was about something else, end the turn."
    fi
    [ -n "$message" ] || exit 0

    signature="$(
      {
        git -C "$run_directory" rev-parse HEAD 2>/dev/null
        git -C "$run_directory" status --porcelain -uall 2>/dev/null
        git -C "$run_directory" diff HEAD 2>/dev/null
        printf '%s' "$tracked"
      } | { shasum 2>/dev/null || sha1sum; } | cut -d' ' -f1
    )"
    if [ -f "$state" ] && [ "$(cat "$state" 2>/dev/null)" = "$signature" ]; then
      exit 0
    fi
    printf '%s\n' "$signature" >"$state" 2>/dev/null || exit 0

    if [ "$host" = codex ]; then
      jq -n --arg m "$message" '{decision: "block", reason: $m}' 2>/dev/null || exit 0
    else
      jq -n --arg m "$message" \
        '{hookSpecificOutput: {hookEventName: "Stop", additionalContext: $m}}' 2>/dev/null || exit 0
    fi
    ;;
  PermissionRequest)
    [ "$host" = claude ] || exit 0
    if loaded && { [ "$status" = running ] || [ "$delegate" = true ] || [ -n "$driving" ]; } || leads; then
      printf '%s' "$input" | node "$(dirname "$0")/permission.mjs" "$(dirname "$0")/.." 2>/dev/null || true
    fi
    ;;
  *)
    # A new prompt means the user is back, so the next end of turn may ask again.
    case "$prompt" in
      "The oneshot run in $rel is open and this turn ended with steps still open:"*) ;;
      "The oneshot series in "*" is open, "*) ;;
      "Asks are still open in $requests:"*) ;;
      *)
        rm -f "$asks_state" 2>/dev/null
        [ -n "$log" ] && rm -f "$run_stop_state" 2>/dev/null
        while IFS= read -r program; do
          [ -n "$program" ] && rm -f "$program/.stop-state-$session_tag" 2>/dev/null
        done <<EOF
$coordinated
EOF
        ;;
    esac
    if [ "$(field '.hook_event_name // empty')" = "UserPromptSubmit" ] && [ -z "$log" ] && [ -z "$driving" ] && [ "$delegate" = false ]; then
      if grep -qE '"file_path\\?": ?\\?"[^"\\]*oneshot/references/dispatcher\.md|(cat|sed|head|nl|less) [^"\\]*oneshot/references/dispatcher\.md' "$transcript" 2>/dev/null; then
        # Codex dispatchers have dropped asks from a message that carried several; Claude does not need this.
        [ "$host" = codex ] && printf '%s\n' "This session dispatches. Before the turn ends, give every ask in this message a board row, a line in its task's inbox, or an answer, and name each in the reply."
      elif ! loaded && ! lead_loaded; then
        printf '%s\n' "Before reading code for this message: when it asks for a change to the product (a defect, a feature, how something looks or works) larger than a one-line edit, route it per **Whole tasks** in your rules. Where this host dispatches, read $(cd "$(dirname "$0")" 2>/dev/null && pwd)/references/dispatcher.md first; elsewhere load the oneshot skill. A question, a one-line edit, or a task brief you were handed stays as it is."
      fi
    fi
    if [ -n "$log" ]; then
      printf '%s\n' "An oneshot run is open on this branch, Status $status. Its run log $rel is the state. If the task at hand is that run, load the oneshot skill through the host's skill tool. After a resume or compaction, \`$runner next$runner_log\` prints the next open step with its text.$runner_note"
      kb=$(( $(wc -c <"$log" 2>/dev/null || echo 0) / 1024 ))
      if [ "$kb" -gt 16 ]; then
        printf '%s\n' "The run log is $kb KB, past 16 KB, and every resume reads all of it. Move command output, traces, and finished review rounds into files in the run folder, named from the line they back, and keep each section to what is true now."
      fi
    elif [ -n "$run_choices" ] && [ "$event" = UserPromptSubmit ]; then
      printf '%s\n' "Several runs are open. Choose the checkout before continuing. Use \`workspace.mjs context\` for the checkout list.$run_choices"
    fi
    # Other sessions get a read-only pointer at startup. The coordinator keeps its next action.
    while IFS= read -r program; do
      [ -n "$program" ] || continue
      printf -v program_arg '%q' "$program"
      printf -v series_arg '%q' "$series"
      if coordinates "$program"; then
        printf '%s\n' "An oneshot series is open, $(pstatus "$program") ($(progress "$program")). To continue it, run \`$series_arg next --program $program_arg\`."
      elif [ "$(field '.hook_event_name // empty')" = "SessionStart" ]; then
        skill=oneshot
        [ -f "$program/tracker.json" ] && skill=lead
        printf '%s\n' "An oneshot series is open, $(pstatus "$program") ($(progress "$program")). $program holds the approved spec. Check with \`$series_arg report --program $program_arg\`. To continue it, load the $skill SKILL.md, read ## Now in its oneshot.md, then run \`$series_arg next --program $program_arg\`."
      fi
    done <<EOF
$programs
EOF
    ;;
esac

exit 0
