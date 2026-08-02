#!/usr/bin/env bash
set -euo pipefail

# restrict-writes.sh — PreToolUse (Write|Edit). Per-agent WRITE confinement, keyed on
# the subagent's own identity (`agent_type` in the hook payload), with the current-stage
# marker as a fallback (same resolution order as restrict-reads.sh).
#
# WHY this exists (F5): settings.json `permissions` are SESSION-WIDE, not per-agent, so
# they cannot give one subagent a narrower write-scope than another (a Write(**/handoff.md)
# rule would restrict the Coder too). The agent `tools:` field is tool-level, not
# path-level, so it cannot express it either. An agent whose entire job is to write ONE
# artifact (the Handoff-Writer → handoff.md + session-log.md) is therefore confined HERE.
# This is the hard-enforcement companion to the prompt-level "Writes" list in the agent
# definition — it keys on the same payload field restrict-reads.sh uses, so it is race-free
# under parallel dispatch and does not depend on a marker being written.
#
# Parse defensively (see require-step-spec.sh): a crashing hook fails OPEN, so on any
# ambiguity about WHICH agent this is, stay permissive; only deny when we positively know
# the agent is write-confined AND the target is outside its scope.
input=$(cat)
path=$(jq -r '.tool_input.file_path // empty' <<< "$input" 2>/dev/null || true)
if [[ -z "$path" && -n "$input" ]]; then
  # `|| true`: a no-match grep exits non-zero; keep it non-fatal under set -e/pipefail.
  path=$(printf '%s' "$input" | grep -oE '"file_path"[[:space:]]*:[[:space:]]*"[^"]*"' 2>/dev/null | head -1 | sed -E 's/.*:[[:space:]]*"([^"]*)"$/\1/' || true)
fi

agent=$(jq -r '.agent_type // empty' <<< "$input" 2>/dev/null || true)
if [[ -z "$agent" ]]; then
  stage_file=".claude/.state/current-stage"
  [[ -f "$stage_file" ]] && agent=$(tr -d '[:space:]' < "$stage_file")
fi

deny() {
  jq -n --arg p "$1" --arg a "$2" '{
    hookSpecificOutput: {
      hookEventName: "PreToolUse",
      permissionDecision: "deny",
      permissionDecisionReason: ("Agent " + $a + " is write-confined to its designated artifact(s); " + $p + " is outside its write-scope. If you genuinely need to write elsewhere, the stage is mis-scoped — raise to the orchestrator.")
    }
  }' 2>/dev/null \
    || printf '{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"deny","permissionDecisionReason":"write outside agent scope; failing closed."}}'
}

# Per-agent write-allow map. Add a case here for any agent whose write-scope must be a
# hard boundary rather than a prompt-level convention. Anything not listed is unconfined
# here (still subject to require-step-spec.sh / require-plan.sh / settings.json).
case "$agent" in
  handoff-writer)
    # Its only two outputs: the slice handoff and the feature session-log.
    case "$path" in
      */handoff.md|handoff.md)        exit 0 ;;
      */session-log.md|session-log.md) exit 0 ;;
      *) deny "$path" "$agent"; exit 0 ;;
    esac
    ;;
esac

exit 0
