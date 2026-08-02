#!/usr/bin/env bash
# Smoke test for the PreToolUse gate hooks. Pipes fixture JSON on STDIN (the way
# Claude Code delivers it) and asserts the decision. Run from anywhere:
#     bash hooks/test-hooks.sh
#
# This is the test that would have caught the CLAUDE_HOOK_INPUT/stdin fail-open
# bug: every "deny" case below produces NO output when the hook can't read its
# input, and the assertion fails loudly.
set -uo pipefail

HOOKS_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PASS=0
FAIL=0

# Run a hook in a clean temp cwd with the given STDIN, assert deny|allow.
#   assert <name> <hook.sh> <json> <deny|allow> [setup-fn]
assert() {
  local name="$1" hook="$2" json="$3" expect="$4" setup="${5:-}"
  local work out rc
  work="$(mktemp -d)"
  ( cd "$work"
    mkdir -p .claude/.state
    [[ -n "$setup" ]] && "$setup"
    printf '%s' "$json" | bash "$HOOKS_DIR/$hook" )  >"$work/out" 2>/dev/null
  rc=$?
  out="$(cat "$work/out")"
  rm -rf "$work"

  local denied=no
  [[ "$out" == *'"permissionDecision": "deny"'* ]] && denied=yes

  if [[ "$expect" == "deny" && "$denied" == "yes" ]]; then
    echo "  PASS  $name (denied)"; PASS=$((PASS+1))
  elif [[ "$expect" == "allow" && "$denied" == "no" && $rc -eq 0 ]]; then
    echo "  PASS  $name (allowed)"; PASS=$((PASS+1))
  else
    echo "  FAIL  $name — expected $expect, got denied=$denied rc=$rc"; FAIL=$((FAIL+1))
  fi
}

# --- setup helpers (run inside the temp cwd) ---
setup_plan()        { mkdir -p specs/feat; : > specs/feat/slice-plan.md; }
setup_active_s01()  { echo S01 > .claude/.state/active-slice; }
setup_stage_coder() { echo coder > .claude/.state/current-stage; }
setup_stage_cm()    { echo context-mapper > .claude/.state/current-stage; }
setup_stage_dcm()   { echo domain-context-mapper > .claude/.state/current-stage; }
setup_skeleton()    { echo walking-skeleton > .claude/.state/current-stage; }
setup_stage_handoff() { echo handoff-writer > .claude/.state/current-stage; }

echo "no-bypass-hooks.sh"
assert "blocks --no-verify"      no-bypass-hooks.sh '{"tool_input":{"command":"git commit --no-verify -m x"}}' deny
assert "blocks --no-hooks"       no-bypass-hooks.sh '{"tool_input":{"command":"git commit --no-hooks"}}'       deny
assert "blocks -n short flag"    no-bypass-hooks.sh '{"tool_input":{"command":"git commit -n -m x"}}'          deny
assert "blocks -nv clustered"    no-bypass-hooks.sh '{"tool_input":{"command":"git commit -nv"}}'              deny
assert "blocks core.hooksPath"   no-bypass-hooks.sh '{"tool_input":{"command":"git -c core.hooksPath=/dev/null commit -m x"}}' deny
assert "blocks bypass in garbage (fail-closed)" no-bypass-hooks.sh 'garbage --no-verify garbage'              deny
assert "allows clean commit"     no-bypass-hooks.sh '{"tool_input":{"command":"git commit -m x"}}'             allow
assert "allows --amend"          no-bypass-hooks.sh '{"tool_input":{"command":"git commit --amend -m x"}}'     allow
assert "allows -am (no n flag)"  no-bypass-hooks.sh '{"tool_input":{"command":"git commit -am wip"}}'          allow
assert "allows on garbage input" no-bypass-hooks.sh 'not json'                                                 allow

echo "require-plan.sh"
assert "blocks src write, no plan" require-plan.sh '{"tool_input":{"file_path":"src/app.py"}}' deny
assert "allows spikes/ write"      require-plan.sh '{"tool_input":{"file_path":"spikes/x/main.py"}}' allow
assert "allows src write under walking-skeleton marker" require-plan.sh '{"tool_input":{"file_path":"src/app.py"}}' allow setup_skeleton
assert "allows specs/ write"       require-plan.sh '{"tool_input":{"file_path":"specs/feat/x.md"}}' allow
assert "allows src write w/ plan"  require-plan.sh '{"tool_input":{"file_path":"src/app.py"}}' allow setup_plan

echo "require-step-spec.sh"
assert "blocks src write, active S01 no step-spec" require-step-spec.sh '{"tool_input":{"file_path":"src/app.py"}}' deny setup_active_s01
assert "allows spikes/ write"                      require-step-spec.sh '{"tool_input":{"file_path":"spikes/x/main.py"}}' allow
assert "allows src write under walking-skeleton marker" require-step-spec.sh '{"tool_input":{"file_path":"src/app.py"}}' allow setup_skeleton
assert "denies indeterminate write (fail-closed)"  require-step-spec.sh 'not json' deny
assert "recovers path from raw payload"            require-step-spec.sh '{"tool_input":{"file_path":"specs/feat/x.md"}}' allow

echo "restrict-reads.sh"
assert "coder denied context-map.md"                 restrict-reads.sh '{"tool_input":{"file_path":"specs/context-map.md"}}' deny setup_stage_coder
assert "context-mapper denied domain-context.md"     restrict-reads.sh '{"tool_input":{"file_path":"specs/domain-context.md"}}' deny setup_stage_cm
assert "domain-context-mapper denied best-practices.md" restrict-reads.sh '{"tool_input":{"file_path":"best-practices.md"}}' deny setup_stage_dcm
assert "domain-context-mapper ALLOWED its own domain-context.md" restrict-reads.sh '{"tool_input":{"file_path":"specs/domain-context.md"}}' allow setup_stage_dcm
assert "no marker = permissive"                      restrict-reads.sh '{"tool_input":{"file_path":"specs/context-map.md"}}' allow
# agent_type in the payload is the primary key and needs NO marker file (F1/F2):
assert "coder denied via agent_type, no marker"      restrict-reads.sh '{"agent_type":"coder","tool_input":{"file_path":"specs/context-map.md"}}' deny
assert "product-mapper denied via agent_type, no marker" restrict-reads.sh '{"agent_type":"product-mapper","tool_input":{"file_path":"specs/domain-context.md"}}' deny
# agent_type wins over a stale/wrong marker (proves parallel-fan-out safety):
assert "agent_type overrides wrong marker"           restrict-reads.sh '{"agent_type":"context-mapper","tool_input":{"file_path":"specs/domain-context.md"}}' deny setup_stage_coder
assert "reviewer agent_type is unrestricted"         restrict-reads.sh '{"agent_type":"code-reviewer","tool_input":{"file_path":"specs/domain-context.md"}}' allow

echo "restrict-writes.sh"
assert "handoff-writer allowed handoff.md"        restrict-writes.sh '{"agent_type":"handoff-writer","tool_input":{"file_path":"specs/feat/slices/S01/handoff.md"}}' allow
assert "handoff-writer allowed session-log.md"    restrict-writes.sh '{"agent_type":"handoff-writer","tool_input":{"file_path":"specs/feat/session-log.md"}}' allow
assert "handoff-writer DENIED src write"          restrict-writes.sh '{"agent_type":"handoff-writer","tool_input":{"file_path":"src/app.py"}}' deny
assert "handoff-writer DENIED other spec"         restrict-writes.sh '{"agent_type":"handoff-writer","tool_input":{"file_path":"specs/feat/design.md"}}' deny
assert "handoff-writer via marker fallback denied" restrict-writes.sh '{"tool_input":{"file_path":"src/app.py"}}' deny setup_stage_handoff
assert "non-confined agent (coder) allowed"       restrict-writes.sh '{"agent_type":"coder","tool_input":{"file_path":"src/app.py"}}' allow
assert "no agent (orchestrator) allowed"          restrict-writes.sh '{"tool_input":{"file_path":"src/app.py"}}' allow

echo
echo "RESULT: $PASS passed, $FAIL failed"
[[ $FAIL -eq 0 ]]
