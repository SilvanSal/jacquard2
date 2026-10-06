#!/usr/bin/env bash
# require-step-spec.sh — PreToolUse (Write|Edit|MultiEdit|NotebookEdit). GATE: application code
# may only be written once the ACTIVE slice has a step-spec (or during the Stage 04.7 skeleton).
set -euo pipefail
# Armed BEFORE sourcing the lib: a missing/unreadable lib must also fail CLOSED (exit 2). A hook
# that dies with any other non-zero code is a NON-BLOCKING error to Claude Code = fail open.
trap 'echo "require-step-spec: could not load lib-path.sh — failing CLOSED (exit 2)." >&2; exit 2' EXIT
HL_DIR="${BASH_SOURCE[0]%/*}"; [[ "$HL_DIR" == "${BASH_SOURCE[0]}" ]] && HL_DIR="."
. "$HL_DIR/lib-path.sh"
hl_guard require-step-spec

hl_read_input
hl_init_root
path=$(hl_get_path)

# A code-gate that cannot see what is being written refuses rather than waves it through
# (also the jq-missing / malformed-payload case: lib-path falls back to grepping the payload).
[[ -z "$path" ]] && hl_deny "require-step-spec: could not determine the write target from the tool payload; refusing to fall open. Retry the write, or check that jq is installed (preflight-check.sh)."

# Exemptions are matched on the NORMALIZED, REPO-RELATIVE path at the repo root only — a bare
# substring match (`*/input/*`, `*/specs/*`) let `src/components/input/x.tsx` and
# `tests/specs/login.spec.ts` straight through. Outside the project root = never exempt.
if hl_rel "$path" && hl_is_exempt "$HL_REL"; then hl_allow; fi

# Stage 04.7 skeleton window (marker written by the orchestrator; subagents cannot write it).
if hl_skeleton_open; then hl_allow; fi

# Application-code writes require a step-spec for the ACTIVE slice — not just any step-spec that
# has ever existed (one early step-spec must not latch the gate open for the whole project).
# No active-slice marker → fall back to "any step-spec exists" so patch-track writes aren't blocked.
active=$(hl_marker active-slice)
if [[ -n "$active" ]]; then
  # the value goes into a glob: accept only S01 / S02a shapes, never `*` or `../x`
  [[ "$active" =~ ^S[0-9]+[a-z]?$ ]] || hl_deny "require-step-spec: specs/.pipeline-state/active-slice holds '$active', which is not in S0N form (e.g. S01, S02a). Fix the marker."
  ls "$HL_ROOT_RAW"/specs/*/slices/"$active"/step-spec.md >/dev/null 2>&1 && hl_allow
else
  ls "$HL_ROOT_RAW"/specs/*/slices/*/step-spec.md >/dev/null 2>&1 && hl_allow
fi

hl_deny "No step-spec.md for the active slice. Run plan-slices + research-step for this slice before writing application code."
