#!/usr/bin/env bash
set -euo pipefail

# Hook payload arrives on STDIN; parse defensively (see require-step-spec.sh).
input=$(cat)
cmd=$(jq -r '.tool_input.command // empty' <<< "$input" 2>/dev/null || true)

# F3 (fail CLOSED for a safety-critical gate): if jq could not extract the command
# (broken/absent jq, malformed payload), do NOT fall open — scan the raw payload
# instead. A parse failure must never silently disable the bypass gate. We only
# widen the haystack; a clean non-bypass command still matches nothing and passes.
haystack="$cmd"
[[ -z "$haystack" ]] && haystack="$input"

# F10 (evasion-resistant, not a bare substring): catch the long flags AND their
# short/alternate forms — `git commit -n` / `-nv` (short --no-verify), and
# `git -c core.hooksPath=…` (disables hooks without any --no-* flag).
if printf '%s' "$haystack" | grep -Eiq -- '(--no-verify|--no-gpg-sign|--no-hooks|core\.hooksPath|git([[:space:]]+-[^[:space:]]+)*[[:space:]]+commit([[:space:]]+-[a-zA-Z]*n[a-zA-Z]*)+([[:space:]]|$))'; then
  jq -n '{
    hookSpecificOutput: {
      hookEventName: "PreToolUse",
      permissionDecision: "deny",
      permissionDecisionReason: "Hook-bypass flags are not allowed (includes -n / --no-verify / --no-gpg-sign / --no-hooks / core.hooksPath overrides). Fix the underlying issue."
    }
  }'
  exit 0
fi
