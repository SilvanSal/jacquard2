#!/usr/bin/env bash
# restrict-reads.sh — PreToolUse (Read). GUARDRAIL (not a gate): on an internal error it fails
# OPEN but says so via systemMessage (hl_guard_open) — a read-list slip costs context quality,
# not safety, and blocking every Read on a hook bug would stall the pipeline.
#
# SCOPE — it fires on the `Read` tool only. Grep, Glob, and shell reads (Bash `cat`/`sed`/
# `head`) are NOT intercepted and bypass every deny pattern below. The agent definitions in
# agents/[name].md remain the real contract; this hook just catches the most common accidental
# Read of a forbidden file.
set -euo pipefail
HL_DIR="${BASH_SOURCE[0]%/*}"; [[ "$HL_DIR" == "${BASH_SOURCE[0]}" ]] && HL_DIR="."
. "$HL_DIR/lib-path.sh"
hl_guard_open restrict-reads

hl_read_input
hl_init_root
# canonical slashes so a Windows `specs\context-map.md` still matches the patterns below
path=$(hl_canon "$(hl_get_path)")

# WHICH agent is reading — the load-bearing key. Claude Code puts `agent_type` in the payload
# when a tool call fires inside a subagent. We key the deny-map off THAT, per call:
#   • race-free under the parallel Stage-01 mapper fan-out (a shared marker is last-write-wins);
#   • cannot be silently switched off by an orchestrator that forgot a marker write.
# Fallback (older Claude Code / main-thread): the OPTIONAL specs/.pipeline-state/current-stage
# marker. Absent both → permissive (the orchestrator may read broadly; the matrix is for subagents).
stage=$(hl_get_agent)
[[ -z "$stage" ]] && stage=$(hl_marker current-stage)
[[ -z "$stage" || "$stage" == "orchestrator" ]] && hl_allow

# Deny-map: agent-slug → one forbidden path pattern per line.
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
  architect|stack-researcher)
    # Stage 02.5 decides the architecture from drivers/research, not from coding conventions.
    # Small deny-list on purpose — guardrail only.
    deny_patterns="best-practices.md
code-style.md"
    ;;
  # NOTE: the Stage-08 reviewers are intentionally unrestricted here — the
  # Code-Reviewer legitimately reads specs/[feature]/schema.md and
  # specs/domain-context.md to check domain correctness (see agents/code-reviewer.md).
  # Their agent_type is `code-reviewer` / `security-reviewer` (real frontmatter
  # names); the legacy shared marker alias `reviewer` also lands here. All fall
  # through with no case → permissive, which is the intended behavior.
esac

# Active-slice scope for the Coder — forbid reading other slices' specs.
if [[ "$stage" == "coder" ]]; then
  active=$(hl_marker active-slice)
  if [[ -n "$active" && "$path" == *"slices/"* && "$path" != *"slices/$active/"* ]]; then
    # Exception: the prior slice's handoff.md is explicitly allowed for the Coder.
    if [[ "$path" != *"/handoff.md" ]]; then
      hl_deny "Coder may only read slice $active; requested $path. Read only the prior slice's handoff.md."
    fi
  fi
fi

if [[ -n "$deny_patterns" ]]; then
  while IFS= read -r pattern; do
    [[ -z "$pattern" ]] && continue
    if [[ "$path" == *"$pattern"* ]]; then
      hl_deny "Agent $stage is not permitted to Read $path (matches denied pattern $pattern from its read-list). If you need this, the playbook says raise to the orchestrator — it usually means the handoff or step-spec is insufficient."
    fi
  done <<< "$deny_patterns"
fi

hl_allow
