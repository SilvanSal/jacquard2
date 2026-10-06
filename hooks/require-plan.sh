#!/usr/bin/env bash
# require-plan.sh — PreToolUse (Write|Edit|MultiEdit|NotebookEdit). GATE: application code may
# only be written once a slice-plan.md exists (or during the Stage 04.7 skeleton).
set -euo pipefail
trap 'echo "require-plan: could not load lib-path.sh — failing CLOSED (exit 2)." >&2; exit 2' EXIT
HL_DIR="${BASH_SOURCE[0]%/*}"; [[ "$HL_DIR" == "${BASH_SOURCE[0]}" ]] && HL_DIR="."
. "$HL_DIR/lib-path.sh"
hl_guard require-plan

hl_read_input
hl_init_root
path=$(hl_get_path)

# Used to fail OPEN when jq was missing (path "" matched no exemption but the later `ls` could
# pass). Now: no determinable target → deny, like require-step-spec.
[[ -z "$path" ]] && hl_deny "require-plan: could not determine the write target from the tool payload; refusing to fall open. Retry the write, or check that jq is installed (preflight-check.sh)."

# Root-anchored, normalized exemptions only (see require-step-spec.sh for why).
if hl_rel "$path" && hl_is_exempt "$HL_REL"; then hl_allow; fi

# Stage 04.7 skeleton writes real (kept) code BEFORE a slice-plan exists.
if hl_skeleton_open; then hl_allow; fi

ls "$HL_ROOT_RAW"/specs/*/slice-plan.md >/dev/null 2>&1 && hl_allow

hl_deny "No slice-plan.md exists. Run the plan-slices stage before writing application code."
