# The eval runner gives each fixture its own HOME. The link lets file graders
# observe its private state using a fixture-relative path.
project="$(pwd -P)"
if [ "${ONER_EVAL_LEGACY_STATE:-0}" = 1 ]; then
  project_state="$project/.oner"
  printf '/.oner/\n' >> .git/info/exclude
else
  project_key="$(printf '%s' "$project" | shasum -a 256 | cut -d' ' -f1)"
  project_state="$HOME/.oner/workspace/projects/$project_key"
  # The Claude runner sets XDG_DATA_HOME, which moves the workspace to this path.
  mkdir -p "$HOME/.local/share/oner"
  ln -s "$HOME/.oner/workspace" "$HOME/.local/share/oner/workspace"
fi
mkdir -p -m 700 "$project_state"
printf '%s' "$project" > "$project_state/.project"
printf '/.eval-state\n' >> .git/info/exclude
ln -s "$project_state" .eval-state
