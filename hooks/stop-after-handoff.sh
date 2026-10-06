#!/usr/bin/env bash
# Reminder only; never blocks (always exits 0). Emits a note if the latest commit touched a
# handoff.md. jq-free: the message is built with lib-path's JSON escaper so a missing jq (the
# preflight's #1 finding) can't silently drop the reminder.
HL_DIR="${BASH_SOURCE[0]%/*}"; [[ "$HL_DIR" == "${BASH_SOURCE[0]}" ]] && HL_DIR="."
. "$HL_DIR/lib-path.sh" 2>/dev/null || exit 0
cd "${CLAUDE_PROJECT_DIR:-.}" 2>/dev/null || true
latest_handoff=$(git log -1 --name-only --format='' 2>/dev/null | grep 'handoff\.md$' || true)
if [[ -n "$latest_handoff" ]]; then
  msg=$(hl_json_escape "Handoff committed: ${latest_handoff}. Auto-advance: run drift check then dispatch stage 06 for the next slice, or stage 10 if this was the final slice.")
  printf '{"systemMessage":"%s"}\n' "$msg"
fi
exit 0
