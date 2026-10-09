#!/usr/bin/env bash
# itinerary-inbox.sh — UserPromptSubmit hook: attach the actions queued from the itinerary map to the person's
# next chat message.
#
# The itinerary page (itinerary/serve.py, POST /__action) appends Ask/Brief actions to
#   specs/.pipeline-state/inbox.jsonl      {id, created, verb, elements, text, proposal, context_md, delivered, …}
# This hook takes the OLDEST undelivered ones (at most 3, at most ~9,000 characters — Claude Code caps an injected
# string at 10,000), marks them delivered (the inbox is rewritten atomically BEFORE anything is printed, so an action
# is delivered at most once) and prints the documented UserPromptSubmit JSON on stdout:
#   {"hookSpecificOutput":{"hookEventName":"UserPromptSubmit","additionalContext":"<context for Claude>"},
#    "systemMessage":"Itinerary: sent 1 action from the map with your message (Brief · 4 elements)."}
# (https://code.claude.com/docs/en/hooks — UserPromptSubmit: additionalContext reaches Claude, systemMessage is shown to
# the person). The injected text asks Claude to open its reply with one short line ("Got your Brief from the map: …").
#
# Contract: an observer that adds context, never a gate. It ALWAYS exits 0 (exit 2 would BLOCK the person's prompt) and
# on any problem — no inbox, nothing pending, no Python, locked/garbled inbox, crash — prints NOTHING. Fast path: no
# inbox, or no undelivered line in it => exit before Python is even started. The logic lives in itinerary/actions.py
# (`actions.py hook`), so it travels with the itinerary/ folder. If you leave the itinerary out, omit this script and its
# settings.json entry.
#
# Usage (settings.json):  .claude/hooks/itinerary-inbox.sh        (the UserPromptSubmit payload on stdin is not needed)
# Env: CLAUDE_PROJECT_DIR (project root); ITINERARY_INBOX (override the inbox path — tests).

trap 'exit 0' EXIT
set +e

root="${CLAUDE_PROJECT_DIR:-$PWD}"
inbox="${ITINERARY_INBOX:-$root/specs/.pipeline-state/inbox.jsonl}"
[ -f "$inbox" ] || exit 0
grep -q '"delivered" *: *false' "$inbox" 2>/dev/null || exit 0

hookdir="$(cd "$(dirname "${BASH_SOURCE[0]}")" 2>/dev/null && pwd)"
actions=""
for cand in "$root/itinerary/actions.py" "$hookdir/../itinerary/actions.py" "$hookdir/../../itinerary/actions.py"; do
  [ -f "$cand" ] && { actions="$cand"; break; }
done
[ -n "$actions" ] && [ -f "$hookdir/run-python.sh" ] || exit 0

tmo=""
command -v timeout >/dev/null 2>&1 && tmo="timeout 8"
out="$($tmo bash "$hookdir/run-python.sh" "$actions" hook --root "$root" --inbox "$inbox" </dev/null 2>/dev/null)"

# print only a complete JSON object (never half an answer)
case "$out" in
  "{"*"}") printf '%s' "$out" ;;
esac
exit 0
