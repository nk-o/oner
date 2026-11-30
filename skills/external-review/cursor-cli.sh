#!/usr/bin/env bash
set -euo pipefail

# Grok Build also installs an `agent` command. Verify the legacy alias before using it.
if command -v cursor-agent >/dev/null 2>&1; then
  printf '%s\n' cursor-agent
elif command -v agent >/dev/null 2>&1 && agent --help 2>/dev/null | grep -F 'Start the Cursor Agent' >/dev/null; then
  printf '%s\n' agent
else
  exit 1
fi
