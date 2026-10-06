#!/usr/bin/env bash
# itinerary-events.sh — SubagentStart / SubagentStop hook for the itinerary page (itinerary/).
#
# Appends ONE JSON line per event to specs/.pipeline-state/events.jsonl:
#   {"ts":"…Z","event":"SubagentStart|SubagentStop","agent_type":"…","agent_id":"…","session_id":"…",
#    "stage_marker":"<specs/.pipeline-state/current-stage>","active_slice":"<…/active-slice>",
#    "summary":"<first 600 chars of the subagent's last message — SubagentStop only>"}
# then regenerates itinerary/state.json in the BACKGROUND (best effort) via run-python.sh.
#
# Contract: this is an observer, never a gate. It ALWAYS exits 0 and prints NOTHING on stdout
# (a SubagentStop hook's exit 2 / JSON `decision` would keep the subagent running). Every failure —
# no jq, no python, unwritable file, malformed payload — is swallowed. It only writes when
# specs/.pipeline-state/ already exists (i.e. the project has been bootstrapped), so it never
# creates pipeline folders in an unrelated project.
#
# Usage (settings.json):  .claude/hooks/itinerary-events.sh start|stop     (payload on stdin)
# Payload fields used (Claude Code hooks docs): hook_event_name, agent_type, agent_id, session_id,
# last_assistant_message (SubagentStop). The argument is a fallback for hook_event_name.
# Remove the feature: delete itinerary/, this file and its two settings.json entries.

trap 'exit 0' EXIT
set +e

{
  input="$(cat 2>/dev/null)"
  root="${CLAUDE_PROJECT_DIR:-$PWD}"
  state="$root/specs/.pipeline-state"
  [ -d "$state" ] || exit 0
  log="$state/events.jsonl"

  ts="$(date -u +%Y-%m-%dT%H:%M:%S.%3NZ 2>/dev/null)"
  case "$ts" in *N*|"") ts="$(date -u +%Y-%m-%dT%H:%M:%SZ 2>/dev/null)";; esac
  marker="$(head -c 64 "$state/current-stage" 2>/dev/null | tr -d '\r\n')"
  slice="$(head -c 16 "$state/active-slice" 2>/dev/null | tr -d '\r\n')"
  case "${1:-}" in start) fallback=SubagentStart;; stop) fallback=SubagentStop;; *) fallback="${1:-}";; esac

  line=""
  if command -v jq >/dev/null 2>&1; then
    line="$(printf '%s' "$input" | jq -c \
      --arg ts "$ts" --arg fb "$fallback" --arg marker "$marker" --arg slice "$slice" '
      {ts: $ts,
       event: ((.hook_event_name // "") | if . == "" then $fb else . end),
       agent_type: (.agent_type // "" | tostring),
       agent_id: (.agent_id // "" | tostring),
       session_id: (.session_id // "" | tostring),
       stage_marker: $marker, active_slice: $slice}
      + (if (.last_assistant_message // "") != "" then {summary: (.last_assistant_message | tostring | .[0:600])} else {} end)
      ' 2>/dev/null)"
  fi
  if [ -z "$line" ]; then
    # No jq (or unparseable payload): grep the simple string fields; keep only safe characters
    # so the hand-built JSON is always valid. The summary is dropped in this fallback.
    get() { printf '%s' "$input" | grep -o "\"$1\"[[:space:]]*:[[:space:]]*\"[^\"]*\"" | head -n1 \
              | sed 's/^.*:[[:space:]]*"//; s/"$//' | tr -cd 'A-Za-z0-9_.:@/ -' | head -c 120; }
    ev="$(get hook_event_name)"; [ -n "$ev" ] || ev="$fallback"
    safe() { printf '%s' "$1" | tr -cd 'A-Za-z0-9_.:@/ -' | head -c 120; }
    line="$(printf '{"ts":"%s","event":"%s","agent_type":"%s","agent_id":"%s","session_id":"%s","stage_marker":"%s","active_slice":"%s"}' \
      "$(safe "$ts")" "$(safe "$ev")" "$(get agent_type)" "$(get agent_id)" "$(get session_id)" "$(safe "$marker")" "$(safe "$slice")")"
  fi
  # one write per line (O_APPEND): parallel fan-outs (<=4 agents) do not interleave lines
  printf '%s\n' "$line" >> "$log" 2>/dev/null

  # Best-effort regeneration of the page's state, detached so the hook returns immediately.
  hookdir="$(cd "$(dirname "${BASH_SOURCE[0]}")" 2>/dev/null && pwd)"
  if [ -f "$root/itinerary/build-state.py" ] && [ -f "$hookdir/run-python.sh" ] && [ -z "${ITINERARY_NO_REGEN:-}" ]; then
    ( bash "$hookdir/run-python.sh" "$root/itinerary/build-state.py" --repo "$root" --quiet \
        </dev/null >/dev/null 2>&1 & ) >/dev/null 2>&1
  fi
} >/dev/null 2>&1

exit 0
