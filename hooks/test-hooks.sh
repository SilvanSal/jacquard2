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

echo "no-bypass-hooks.sh"
assert "blocks --no-verify"      no-bypass-hooks.sh '{"tool_input":{"command":"git commit --no-verify -m x"}}' deny
assert "blocks --no-hooks"       no-bypass-hooks.sh '{"tool_input":{"command":"git commit --no-hooks"}}'       deny
assert "allows clean commit"     no-bypass-hooks.sh '{"tool_input":{"command":"git commit -m x"}}'             allow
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

echo "restrict-reads.sh"
assert "coder denied context-map.md"                 restrict-reads.sh '{"tool_input":{"file_path":"specs/context-map.md"}}' deny setup_stage_coder
assert "context-mapper denied domain-context.md"     restrict-reads.sh '{"tool_input":{"file_path":"specs/domain-context.md"}}' deny setup_stage_cm
assert "domain-context-mapper denied best-practices.md" restrict-reads.sh '{"tool_input":{"file_path":"best-practices.md"}}' deny setup_stage_dcm
assert "domain-context-mapper ALLOWED its own domain-context.md" restrict-reads.sh '{"tool_input":{"file_path":"specs/domain-context.md"}}' allow setup_stage_dcm
assert "no marker = permissive"                      restrict-reads.sh '{"tool_input":{"file_path":"specs/context-map.md"}}' allow

echo
echo "RESULT: $PASS passed, $FAIL failed"
[[ $FAIL -eq 0 ]]
