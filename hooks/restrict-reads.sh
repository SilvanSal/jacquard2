#!/usr/bin/env bash
set -euo pipefail

# SCOPE — this is a guardrail, not a hard boundary. It fires on the PreToolUse
# event for the `Read` tool only. Grep, Glob, and shell reads (Bash `cat`/`sed`/
# `head`) are NOT intercepted and bypass every deny pattern below. The agent
# definitions in agents/[name].md remain the real contract; this hook just
# catches the most common accidental Read of a forbidden file.
#
# Hook payload arrives on STDIN; parse defensively (see require-step-spec.sh).
input=$(cat)
path=$(jq -r '.tool_input.file_path // empty' <<< "$input" 2>/dev/null || true)
stage_file=".claude/.state/current-stage"

# Orchestrator's own reads — permissive (the matrix applies to subagents).
[[ ! -f "$stage_file" ]] && exit 0
stage=$(tr -d '[:space:]' < "$stage_file")
[[ -z "$stage" || "$stage" == "orchestrator" ]] && exit 0

# Deny-map: stage-slug → one forbidden path pattern per line.
# Encodes the load-bearing "MUST NOT read" rules from each agent's read-list (agents/[name].md).
# Patterns are literal substrings against the Read file_path.
deny_patterns=""
case "$stage" in
  scope-assessor)
    # Scope is assessed BEFORE ingestion — it must not read maps that don't exist
    # yet nor spelunk the substrate. It proposes what to read; it does not read it.
    deny_patterns="specs/context-map.md
specs/domain-context.md"
    ;;
  context-mapper)
    # Maps the CODE only — must not read the business/domain map (separate dimension).
    deny_patterns="specs/domain-context.md"
    ;;
  domain-context-mapper)
    # Maps the BUSINESS only — must not read the code triad (implementation concerns)
    # or the code map. A code fact matters here only if it encodes a business rule.
    deny_patterns="tech-stack.md
code-style.md
best-practices.md
specs/context-map.md"
    ;;
  product-mapper)
    # Maps the PRODUCT/UX only — reads context-map.md to link components to source, but
    # not the business map or the code triad.
    deny_patterns="specs/domain-context.md
code-style.md
best-practices.md"
    ;;
  schema-drafter)
    # Reasons from the MAPS, not raw substrate — must not read the code triad.
    deny_patterns="tech-stack.md
code-style.md
best-practices.md"
    ;;
  coder)
    # The design + step-spec have distilled what the Coder needs; the context maps
    # and constitution are out of scope (constitution is folded into best-practices).
    deny_patterns="specs/context-map.md
specs/domain-context.md
specs/constitution.md"
    ;;
  step-researcher)
    deny_patterns="best-practices.md
code-style.md"
    ;;
  # NOTE: the Stage-08 reviewers are intentionally unrestricted here — the
  # Code-Reviewer legitimately reads specs/[feature]/schema.md and
  # specs/domain-context.md to check domain correctness (see agents/code-reviewer.md).
esac

# Active-slice scope for the Coder — forbid reading other slices' specs.
if [[ "$stage" == "coder" && -f ".claude/.state/active-slice" ]]; then
  active=$(tr -d '[:space:]' < .claude/.state/active-slice)
  if [[ -n "$active" && "$path" == *"slices/"* && "$path" != *"slices/$active/"* ]]; then
    # Exception: the prior slice's handoff.md is explicitly allowed for the Coder.
    if [[ "$path" != *"/handoff.md" ]]; then
      jq -n --arg p "$path" --arg a "$active" '{
        hookSpecificOutput: {
          hookEventName: "PreToolUse",
          permissionDecision: "deny",
          permissionDecisionReason: ("Coder may only read slice " + $a + "; requested " + $p + ". Read only the prior slice'\''s handoff.md.")
        }
      }'
      exit 0
    fi
  fi
fi

if [[ -n "$deny_patterns" ]]; then
  while IFS= read -r pattern; do
    [[ -z "$pattern" ]] && continue
    if [[ "$path" == *"$pattern"* ]]; then
      jq -n --arg p "$path" --arg s "$stage" --arg x "$pattern" '{
        hookSpecificOutput: {
          hookEventName: "PreToolUse",
          permissionDecision: "deny",
          permissionDecisionReason: ("Agent " + $s + " is not permitted to Read " + $p + " (matches denied pattern " + $x + " from its read-list). If you need this, the playbook says raise to the orchestrator — it usually means the handoff or step-spec is insufficient.")
        }
      }'
      exit 0
    fi
  done <<< "$deny_patterns"
fi

exit 0
