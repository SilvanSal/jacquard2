#!/usr/bin/env bash
set -euo pipefail

# Hook payload arrives on STDIN (Claude Code does NOT set an env var for it).
# Parse defensively: a hook that crashes exits non-zero, which Claude Code treats
# as a non-blocking error and lets the tool call through — so a parse failure must
# degrade to permissive (exit 0), never abort.
input=$(cat)
path=$(jq -r '.tool_input.file_path // empty' <<< "$input" 2>/dev/null || true)

# Always allow writes inside specs/, .claude/, input/, spikes/, or the triad root files.
case "$path" in
  specs/*|*/specs/*) exit 0 ;;
  .claude/*|*/.claude/*) exit 0 ;;
  input/*|*/input/*) exit 0 ;;
  spikes/*|*/spikes/*) exit 0 ;;  # throwaway probe sub-mode of the walking skeleton (gitignored, deleted after)
  */CLAUDE.md|*/tech-stack.md|*/code-style.md|*/best-practices.md|CLAUDE.md|tech-stack.md|code-style.md|best-practices.md) exit 0 ;;
esac

# Stage 04.7 Walking Skeleton writes real (kept) code before any step-spec exists —
# an authorized pre-slice foundation, gated by its own stage marker.
if [[ -f ".claude/.state/current-stage" ]] && \
   [[ "$(tr -d '[:space:]' < .claude/.state/current-stage)" == "walking-skeleton" ]]; then
  exit 0
fi

# Application-code writes require a step-spec for the ACTIVE slice — not just any step-spec
# that has ever existed. If the orchestrator has set the active-slice marker, require THAT
# slice's step-spec specifically; this closes the gap where one early step-spec latches the
# gate open for the rest of the project. If no marker is set, fall back to "any step-spec
# exists" so patch-track / legacy writes are not blocked.
active=""
[[ -f ".claude/.state/active-slice" ]] && active=$(tr -d '[:space:]' < .claude/.state/active-slice)

if [[ -n "$active" ]]; then
  ls specs/*/slices/"$active"/step-spec.md >/dev/null 2>&1 && exit 0
else
  ls specs/*/slices/*/step-spec.md >/dev/null 2>&1 && exit 0
fi

jq -n '{
  hookSpecificOutput: {
    hookEventName: "PreToolUse",
    permissionDecision: "deny",
    permissionDecisionReason: "No step-spec.md for the active slice. Run plan-slices + research-step for this slice before writing application code."
  }
}'
