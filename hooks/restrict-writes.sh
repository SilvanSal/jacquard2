#!/usr/bin/env bash
# restrict-writes.sh — PreToolUse (Write|Edit|MultiEdit|NotebookEdit). GATE. Two jobs, both keyed
# on the subagent's own identity (`agent_type` — present ONLY inside a subagent):
#
#  1. PROTECTED CONTROL FILES. A subagent must never be able to open its own gates or rewrite
#     the machinery that fences it in: the stage/slice markers, the hooks, settings, agent
#     definitions, and the human-approval ledger (written only by the main-thread orchestrator
#     AFTER the human approves in chat). Main-thread (orchestrator) writes stay allowed.
#
#  2. PER-AGENT WRITE CONFINEMENT (handoff-writer → handoff.md + session-log.md). settings.json
#     permissions are SESSION-WIDE and the agent `tools:` field is tool-level, so neither can
#     express "this agent may write only these paths"; this hook is the hard boundary.
#     Identity falls back to the optional `current-stage` marker when `agent_type` is absent
#     (old Claude Code). A stale marker can mis-confine the orchestrator — hence "optional".
#
# Fails CLOSED: any internal error → exit 2 (a crash is otherwise a non-blocking error = open).
set -euo pipefail
trap 'echo "restrict-writes: could not load lib-path.sh — failing CLOSED (exit 2)." >&2; exit 2' EXIT
HL_DIR="${BASH_SOURCE[0]%/*}"; [[ "$HL_DIR" == "${BASH_SOURCE[0]}" ]] && HL_DIR="."
. "$HL_DIR/lib-path.sh"
hl_guard restrict-writes

hl_read_input
hl_init_root
path=$(hl_get_path)
agent=$(hl_get_agent)

[[ -z "$path" ]] && hl_deny "restrict-writes: could not determine the write target from the tool payload; refusing to fall open."

# --- 1. protected control files (subagents only; payload agent_type, never the marker, so a
#        stale marker can't lock the orchestrator out of its own state dir) --------------------
if [[ -n "$agent" ]]; then
  # Match on "/<normalized path>" with a leading */ so the result is right even if the project
  # root could not be matched (HL_REL then stays absolute) — over-matching is the safe direction.
  hl_rel "$path" || true
  lrel="/$(hl_lower "$HL_REL")"
  protected=0
  case "$lrel" in
    */specs/.pipeline-state|*/specs/.pipeline-state/*) protected=1 ;;
    */.claude/hooks|*/.claude/hooks/*|*/.claude/agents|*/.claude/agents/*) protected=1 ;;
    */.claude/.state|*/.claude/.state/*) protected=1 ;;
    */.claude/settings.json|*/.claude/settings.*.json) protected=1 ;;
    */specs/product-map/approvals.yaml) protected=1 ;;
  esac
  if [[ $protected -eq 1 ]]; then
    hl_deny "Agent $agent may not write $path — it is a pipeline control file (stage/slice markers, hooks, settings, agent definitions, or the human-approval ledger). Only the main-thread orchestrator writes these (approvals only after the human approves in chat). Raise it to the orchestrator."
  fi
fi

# --- 2. per-agent write confinement ---------------------------------------------------------
who="$agent"
[[ -z "$who" ]] && who=$(hl_marker current-stage)

case "$who" in
  handoff-writer)
    # Its only two outputs: the slice handoff and the feature session-log.
    ok=0
    if hl_rel "$path"; then
      case "$HL_REL" in
        specs/*/slices/*/handoff.md|specs/*/session-log.md) ok=1 ;;
      esac
    fi
    [[ $ok -eq 1 ]] && hl_allow
    hl_deny "Agent $who is write-confined to its designated artifact(s) (handoff.md, session-log.md); $path is outside its write-scope. If you genuinely need to write elsewhere, the stage is mis-scoped — raise to the orchestrator."
    ;;
esac
# Anything not listed is unconfined here (still subject to require-step-spec / require-plan /
# settings.json). Add a case above for any agent whose write-scope must be a hard boundary.

hl_allow
