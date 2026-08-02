#!/usr/bin/env bash
set -euo pipefail

# Hook payload arrives on STDIN; parse defensively (see require-step-spec.sh).
input=$(cat)
path=$(jq -r '.tool_input.file_path // empty' <<< "$input" 2>/dev/null || true)
# Recover the path from the raw payload if jq failed, so a broken jq can't cause a
# write to be misclassified (the load-bearing fail-closed gate is require-step-spec.sh).
if [[ -z "$path" && -n "$input" ]]; then
  # `|| true`: a no-match grep exits non-zero; keep it non-fatal under set -e/pipefail.
  path=$(printf '%s' "$input" | grep -oE '"file_path"[[:space:]]*:[[:space:]]*"[^"]*"' 2>/dev/null | head -1 | sed -E 's/.*:[[:space:]]*"([^"]*)"$/\1/' || true)
fi

case "$path" in
  specs/*|*/specs/*) exit 0 ;;
  .claude/*|*/.claude/*) exit 0 ;;
  input/*|*/input/*) exit 0 ;;
  spikes/*|*/spikes/*) exit 0 ;;  # throwaway probe sub-mode of the walking skeleton (gitignored, deleted after)
  */CLAUDE.md|*/tech-stack.md|*/code-style.md|*/best-practices.md|CLAUDE.md|tech-stack.md|code-style.md|best-practices.md) exit 0 ;;
esac

# Stage 04.7 Walking Skeleton writes real (kept) code BEFORE a slice-plan exists.
# It is an authorized pre-slice foundation, gated by its own stage marker.
if [[ -f ".claude/.state/current-stage" ]] && \
   [[ "$(tr -d '[:space:]' < .claude/.state/current-stage)" == "walking-skeleton" ]]; then
  exit 0
fi

if ls specs/*/slice-plan.md >/dev/null 2>&1; then
  exit 0
fi

jq -n '{
  hookSpecificOutput: {
    hookEventName: "PreToolUse",
    permissionDecision: "deny",
    permissionDecisionReason: "No slice-plan.md exists. Run the plan-slices stage before writing application code."
  }
}'
