#!/usr/bin/env bash
# change-guard.sh — PreToolUse (Write|Edit|MultiEdit|NotebookEdit and Bash). GATE while a change loop runs
# (itinerary/CHANGE-LOOP.md). Applies to the main thread and to subagents alike.
#
# `python itinerary/changes.py activate <id>` writes specs/changes/active.json = {change, frozen: [paths],
# checks: [paths]}; `deactivate` removes it. While it exists, this hook denies writes to the frozen paths, the check
# files and the change's own records (active.json, change.json, scope.json, review.json), with a short reason:
# Write/Edit/MultiEdit/NotebookEdit by path, Bash by obvious writes (redirections, tee, rm, mv, cp destinations,
# sed -i, git checkout/restore, formatters, inline python -c …; see change-guard.py). Running the checks is allowed.
#
# Fast no-op: no active.json => exit 0 before reading the payload or starting Python.
# Fails CLOSED while a change is active: no working Python, or a crash of the helper => exit 2 (block) with a message
# saying how to end the loop. HONEST SCOPE: a heuristic over the command text (like guard-bash.sh), not a sandbox;
# the loop's progress records (frozen_touched) are the second line.
#
# Usage (settings.json, PreToolUse):
#   { "matcher": "Write|Edit|MultiEdit|NotebookEdit|Bash",
#     "hooks": [ { "type": "command", "command": "\"$CLAUDE_PROJECT_DIR\"/.claude/hooks/change-guard.sh" } ] }
# Needs change-guard.py and run-python.sh beside it.
set -u

root="${CLAUDE_PROJECT_DIR:-$PWD}"
[ -f "$root/specs/changes/active.json" ] || exit 0

hookdir="$(cd "$(dirname "${BASH_SOURCE[0]}")" 2>/dev/null && pwd)"
if [ ! -f "$hookdir/change-guard.py" ] || [ ! -f "$hookdir/run-python.sh" ]; then
  echo "change-guard: change-guard.py or run-python.sh is missing beside the hook — failing CLOSED while specs/changes/active.json exists. Restore them, or end the loop by deleting that file (python itinerary/changes.py deactivate)." >&2
  exit 2
fi

input="$(cat)"
# the root as this platform's Python reads it (Windows form under Git Bash), plus the form Claude Code handed us
rootw="$(cd "$root" 2>/dev/null && { pwd -W 2>/dev/null || pwd; })"
# (--root-raw= is kept verbatim: Git Bash would otherwise turn /tmp/x into C:/… before Python sees it)
out="$(printf '%s' "$input" | MSYS2_ARG_CONV_EXCL='--root-raw=' bash "$hookdir/run-python.sh" "$hookdir/change-guard.py"   --root "${rootw:-$root}" --root-raw="$root" 2>/dev/null)"
rc=$?
if [ $rc -ne 0 ]; then
  echo "change-guard: the guard could not run (exit $rc; is a working Python 3 installed?) — failing CLOSED while specs/changes/active.json exists. End the loop with: python itinerary/changes.py deactivate (or delete that file)." >&2
  exit 2
fi
case "$out" in
  "{"*"}") printf '%s\n' "$out" ;;
esac
exit 0
