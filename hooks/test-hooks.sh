#!/usr/bin/env bash
# Regression test for the PreToolUse gate hooks + validate-state.py. Pipes fixture JSON on STDIN
# (the way Claude Code delivers it) and asserts the decision. Run from anywhere:
#     bash hooks/test-hooks.sh
#
# Every case runs in a fresh temp project dir with CLAUDE_PROJECT_DIR pointing at it (the hooks
# resolve the repo root from that, exactly as in a real session). Payload placeholders:
#   @ROOT@  the temp project dir (posix form)       @WIN@  same dir, Windows form with doubled
#   backslashes for JSON (C:\\Users\\…); cases using @WIN@ are SKIPPED where `pwd -W` is absent.
#
# This is the test that would have caught the CLAUDE_HOOK_INPUT/stdin fail-open bug: every
# "deny" case below produces NO output when the hook can't read its input, and fails loudly.
set -uo pipefail

HOOKS_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PASS=0
FAIL=0
SKIP=0

# Run a hook in a clean temp project with the given STDIN, assert deny|allow.
#   assert <name> <hook.sh> <json> <deny|allow> [setup-fn]
# `deny` = a well-formed permissionDecision:"deny" (or exit 2); `allow` = exit 0 and no deny.
assert() {
  local name="$1" hook="$2" json="$3" expect="$4" setup="${5:-}"
  local work win out rc denied=no bs2 rest
  [[ -n "${TEST_FILTER:-}" && ! "$name" =~ $TEST_FILTER ]] && return 0   # dev aid: TEST_FILTER='Windows' bash test-hooks.sh
  if [[ "$json" == *@WIN@* ]]; then
    work="$(mktemp -d)"
    if ! win="$(cd "$work" && pwd -W 2>/dev/null)"; then
      rm -rf "$work"; echo "  SKIP  $name (no Windows path form here)"; SKIP=$((SKIP+1)); return
    fi
    # C:/Users/x → C:\\Users\\x (JSON-escaped backslashes). Built with a loop: `${v//\//\\\\}`
    # and `sed` disagree about backslash-halving across bash/sed builds, a loop does not.
    bs2='\\'; out=""; rest="$win"
    while [[ "$rest" == */* ]]; do out="$out${rest%%/*}$bs2"; rest="${rest#*/}"; done
    win="$out$rest"
  else
    work="$(mktemp -d)"; win=""
  fi
  json="${json//@ROOT@/$work}"
  # NOT ${json//@WIN@/$win}: bash 5.2 halves backslashes in an expanded replacement string
  while [[ "$json" == *@WIN@* ]]; do json="${json%%@WIN@*}$win${json#*@WIN@}"; done
  ( cd "$work"
    export CLAUDE_PROJECT_DIR="$work"
    mkdir -p specs/.pipeline-state
    [[ -n "$setup" ]] && "$setup"
    printf '%s' "$json" | bash "${HOOKS_RUN_DIR:-$HOOKS_DIR}/$hook" )  >"$work/out" 2>"$work/err"
  rc=$?
  out="$(cat "$work/out")"
  rm -rf "$work"

  [[ "$out" =~ \"permissionDecision\"[[:space:]]*:[[:space:]]*\"deny\" ]] && denied=yes
  [[ $rc -eq 2 ]] && denied=yes   # exit 2 also blocks (that is how the fail-closed path ends)
  # a deny that is not valid JSON would be NON-blocking in Claude Code — verify when we can
  if [[ "$denied" == yes && $rc -eq 0 ]] && command -v jq >/dev/null 2>&1; then
    printf '%s' "$out" | jq -e . >/dev/null 2>&1 || { echo "  FAIL  $name — deny output is not valid JSON"; FAIL=$((FAIL+1)); return; }
  fi

  if [[ "$expect" == "deny" && "$denied" == "yes" ]]; then
    echo "  PASS  $name (denied)"; PASS=$((PASS+1))
  elif [[ "$expect" == "allow" && "$denied" == "no" && $rc -eq 0 ]]; then
    echo "  PASS  $name (allowed)"; PASS=$((PASS+1))
  else
    echo "  FAIL  $name — expected $expect, got denied=$denied rc=$rc"; FAIL=$((FAIL+1))
  fi
}

# assert_rc <name> <hook.sh> <json> <expected-rc> [setup-fn] [output-must-contain]
assert_rc() {
  local name="$1" hook="$2" json="$3" want="$4" setup="${5:-}" needle="${6:-}"
  local work out rc
  [[ -n "${TEST_FILTER:-}" && ! "$name" =~ $TEST_FILTER ]] && return 0
  work="$(mktemp -d)"
  ( cd "$work"
    export CLAUDE_PROJECT_DIR="$work"
    mkdir -p specs/.pipeline-state
    [[ -n "$setup" ]] && "$setup"
    printf '%s' "$json" | bash "${HOOKS_RUN_DIR:-$HOOKS_DIR}/$hook" )  >"$work/out" 2>/dev/null
  rc=$?
  out="$(cat "$work/out")"
  rm -rf "$work"
  if [[ $rc -eq $want && ( -z "$needle" || "$out" == *"$needle"* ) ]]; then
    echo "  PASS  $name (rc=$rc)"; PASS=$((PASS+1))
  else
    echo "  FAIL  $name — expected rc=$want${needle:+ + '$needle'}, got rc=$rc out=[${out:0:120}]"; FAIL=$((FAIL+1))
  fi
}

# check <name> <0|1>  (0 = condition held)
check() { if [[ "$2" -eq 0 ]]; then echo "  PASS  $1"; PASS=$((PASS+1)); else echo "  FAIL  $1"; FAIL=$((FAIL+1)); fi; }

# --- setup helpers (run inside the temp project dir; markers live in specs/.pipeline-state/) ---
mk() { printf '%s' "$2" > "specs/.pipeline-state/$1"; }
setup_plan()          { mkdir -p specs/feat; : > specs/feat/slice-plan.md; }
setup_active_s01()    { mk active-slice S01; }
setup_active_s01_with_spec() { mk active-slice S01; mkdir -p specs/feat/slices/S01; : > specs/feat/slices/S01/step-spec.md; }
setup_active_bad()    { mk active-slice '*'; }
setup_stage_coder()   { mk current-stage coder; }
setup_stage_cm()      { mk current-stage context-mapper; }
setup_stage_dcm()     { mk current-stage domain-context-mapper; }
setup_skeleton()      { mk current-stage walking-skeleton; }
setup_stage_handoff() { mk current-stage handoff-writer; }
setup_stage_architect() { mk current-stage architect; }
setup_stage_stackres()  { mk current-stage stack-researcher; }
setup_legacy_skeleton() { mkdir -p .claude/.state; echo walking-skeleton > .claude/.state/current-stage; }
setup_winroot()       { export CLAUDE_PROJECT_DIR="$(pwd -W)"; }
setup_nojq()          { mkdir -p fakebin; printf '#!/bin/sh\nexit 127\n' > fakebin/jq; chmod +x fakebin/jq; export PATH="$PWD/fakebin:$PATH"; }
setup_nojq_plan()     { setup_nojq; setup_plan; }
setup_nolib()         { mkdir -p hk; cp "$HOOKS_DIR"/*.sh hk/; rm -f hk/lib-path.sh; export HOOKS_RUN_DIR="$PWD/hk"; }
setup_crashlib()      { mkdir -p hk; cp "$HOOKS_DIR"/*.sh hk/; printf '\nhl_read_input() { return 7; }\n' >> hk/lib-path.sh; export HOOKS_RUN_DIR="$PWD/hk"; }

echo "syntax (bash -n on every hook — a syntax slip is an exit-2/other failure that must be caught here)"
for f in "$HOOKS_DIR"/*.sh; do bash -n "$f" 2>/dev/null; check "bash -n $(basename "$f")" $?; done

echo "no-bypass-hooks.sh"
NB=no-bypass-hooks.sh
c() { printf '{"tool_input":{"command":%s}}' "$(printf '%s' "$1" | jq -Rs .)"; }   # JSON-encode a command
assert "blocks --no-verify"      $NB '{"tool_input":{"command":"git commit --no-verify -m x"}}' deny
assert "blocks --no-hooks"       $NB '{"tool_input":{"command":"git commit --no-hooks"}}'       deny
assert "blocks -n short flag"    $NB '{"tool_input":{"command":"git commit -n -m x"}}'          deny
assert "blocks -nv clustered"    $NB '{"tool_input":{"command":"git commit -nv"}}'              deny
assert "blocks core.hooksPath"   $NB '{"tool_input":{"command":"git -c core.hooksPath=/dev/null commit -m x"}}' deny
assert "blocks bypass in garbage (fail-closed)" $NB 'garbage --no-verify garbage'              deny
assert "blocks -n AFTER -m (git commit -m wip -n)" $NB "$(c 'git commit -m wip -n')" deny
assert "blocks --message=x -n"   $NB "$(c 'git commit --message=x -n')" deny
assert "blocks -nm x"            $NB "$(c 'git commit -nm x')" deny
assert "blocks -a -n"            $NB "$(c 'git commit -a -n')" deny
assert "blocks HUSKY=0 git commit" $NB "$(c 'HUSKY=0 git commit -m x')" deny
assert "blocks SKIP=… git commit"  $NB "$(c 'SKIP=eslint,tests git commit -m x')" deny
assert "blocks export HUSKY=0"     $NB "$(c 'export HUSKY=0; git commit -m x')" deny
assert "blocks env HUSKY=0 git push" $NB "$(c 'env HUSKY=0 git push')" deny
assert "blocks git push --no-verify" $NB "$(c 'git push --no-verify origin main')" deny
assert "blocks abbreviated --no-ver"  $NB "$(c 'git commit --no-ver -m x')" deny
assert "blocks --no-gpg-sign"    $NB "$(c 'git commit --no-gpg-sign -m x')" deny
assert "blocks git config core.hooksPath" $NB "$(c 'git config core.hooksPath /dev/null')" deny
assert "blocks git config --global core.hooksPath" $NB "$(c 'git config --global core.hooksPath ~/nohooks')" deny
assert "blocks rm .git/hooks/pre-commit" $NB "$(c 'rm .git/hooks/pre-commit')" deny
assert "blocks rm -rf .husky"     $NB "$(c 'rm -rf .husky')" deny
assert "blocks mv .husky/pre-commit" $NB "$(c 'mv .husky/pre-commit /tmp/x')" deny
assert "blocks truncating a hook (: > …)" $NB "$(c ': > .husky/pre-commit')" deny
assert "blocks git rm .husky/x"   $NB "$(c 'git rm .husky/pre-commit')" deny
assert "blocks find .git/hooks -delete" $NB "$(c 'find .git/hooks -type f -delete')" deny
assert "blocks inside bash -c"    $NB "$(c 'bash -c "git commit -n -m x"')" deny
assert "blocks after && chain"    $NB "$(c 'npm test && git commit -m x -n')" deny
assert "allows clean commit"     $NB '{"tool_input":{"command":"git commit -m x"}}'             allow
assert "allows --amend"          $NB '{"tool_input":{"command":"git commit --amend -m x"}}'     allow
assert "allows -am (no n flag)"  $NB '{"tool_input":{"command":"git commit -am wip"}}'          allow
assert "allows on garbage input" $NB 'not json'                                                 allow
assert "allows grep for the flag (false positive fixed)" $NB "$(c 'grep -rn "--no-verify" docs/')" allow
assert "allows -n inside a quoted message" $NB "$(c 'git commit -m "fix -n handling and --no-verify docs" -a')" allow
assert "allows echo of the flag"  $NB "$(c 'echo "never run git commit -n"')" allow
assert "allows git log --grep=--no-verify" $NB "$(c 'git log --grep=--no-verify')" allow
assert "allows commit && push"    $NB "$(c 'git commit -m x && git push origin main')" allow
assert "allows HUSKY=0 npm install (not a git commit)" $NB "$(c 'HUSKY=0 npm install')" allow
assert "allows git add .husky/pre-commit" $NB "$(c 'git add .husky/pre-commit')" allow
assert "allows ls .git/hooks"     $NB "$(c 'ls .git/hooks')" allow
assert "allows heredoc commit message mentioning -n" $NB "$(c $'git commit -m "$(cat <<\'EOF\'\nfix: handle git commit -n gracefully\nEOF\n)"')" allow
assert "no jq: still blocks -n"   $NB "$(c 'git commit -m wip -n')" deny setup_nojq
assert "no jq: allows clean commit" $NB '{"tool_input":{"command":"git commit -m x"}}' allow setup_nojq

echo "guard-bash.sh (subagent protected-path writes + read-only reviewers)"
GB=guard-bash.sh
ga() { printf '{"agent_type":"%s","tool_input":{"command":%s}}' "$1" "$(printf '%s' "$2" | jq -Rs .)"; }
assert "subagent: redirect into marker DENIED"  $GB "$(ga coder 'echo walking-skeleton > specs/.pipeline-state/current-stage')" deny
assert "subagent: tee into active-slice DENIED" $GB "$(ga coder 'echo S09 | tee specs/.pipeline-state/active-slice')" deny
assert "subagent: cp over settings.json DENIED" $GB "$(ga coder 'cp /tmp/x .claude/settings.json')" deny
assert "subagent: sed -i on a hook DENIED"      $GB "$(ga coder 'sed -i s/exit/true/ .claude/hooks/require-plan.sh')" deny
assert "subagent: rm -rf .claude/agents DENIED" $GB "$(ga coder 'rm -rf .claude/agents')" deny
assert "subagent: git checkout of settings DENIED" $GB "$(ga coder 'git checkout -- .claude/settings.json')" deny
assert "subagent: append to approvals.yaml DENIED" $GB "$(ga coder 'echo ok >> specs/product-map/approvals.yaml')" deny
assert "subagent: inline python write DENIED"   $GB "$(ga coder 'python -c "open(\".claude/settings.json\",\"w\").write(\"{}\")"')" deny
assert "subagent: bash -c redirect DENIED"      $GB "$(ga coder 'bash -c "echo x > specs/.pipeline-state/current-stage"')" deny
assert "subagent: Windows-style path DENIED"    $GB "$(ga coder 'echo x > specs\.pipeline-state\current-stage')" deny
assert "subagent: READING a marker allowed"     $GB "$(ga coder 'cat specs/.pipeline-state/current-stage')" allow
assert "subagent: ls .claude/hooks allowed"     $GB "$(ga coder 'ls .claude/hooks')" allow
assert "subagent: git diff of settings allowed" $GB "$(ga coder 'git diff -- .claude/settings.json')" allow
assert "subagent: copying FROM settings allowed" $GB "$(ga coder 'cp .claude/settings.json /tmp/backup')" allow
assert "subagent: ordinary test run allowed"    $GB "$(ga coder 'npm test')" allow
assert "orchestrator (no agent_type): marker write ALLOWED" $GB '{"tool_input":{"command":"echo walking-skeleton > specs/.pipeline-state/current-stage"}}' allow
assert "reviewer: git diff | head allowed"      $GB "$(ga code-reviewer 'git diff HEAD~1 | head -50')" allow
assert "reviewer: git log allowed"              $GB "$(ga security-reviewer 'git log --oneline -5')" allow
assert "reviewer: git commit DENIED"            $GB "$(ga code-reviewer 'git commit -m x')" deny
assert "reviewer: npm test DENIED"              $GB "$(ga code-reviewer 'npm test')" deny
assert "reviewer: redirect DENIED"              $GB "$(ga security-reviewer 'git diff > /tmp/x')" deny
assert "reviewer: git show --output DENIED"     $GB "$(ga code-reviewer 'git show --output=/tmp/x HEAD')" deny
assert "no jq: subagent marker write DENIED"    $GB "$(ga coder 'echo x > specs/.pipeline-state/current-stage')" deny setup_nojq

echo "require-plan.sh"
RP=require-plan.sh
assert "blocks src write, no plan" $RP '{"tool_input":{"file_path":"src/app.py"}}' deny
assert "allows spikes/ write"      $RP '{"tool_input":{"file_path":"spikes/x/main.py"}}' allow
assert "allows src write under walking-skeleton marker" $RP '{"tool_input":{"file_path":"src/app.py"}}' allow setup_skeleton
assert "allows specs/ write"       $RP '{"tool_input":{"file_path":"specs/feat/x.md"}}' allow
assert "allows src write w/ plan"  $RP '{"tool_input":{"file_path":"src/app.py"}}' allow setup_plan
# exemption bypass fixes: nested input/ and specs/ dirs are APPLICATION code
assert "DENIES src/components/input/TextField.tsx (nested input/)" $RP '{"tool_input":{"file_path":"src/components/input/TextField.tsx"}}' deny
assert "DENIES tests/specs/login.spec.ts (nested specs/)"          $RP '{"tool_input":{"file_path":"tests/specs/login.spec.ts"}}' deny
assert "DENIES abs path …/src/input/x.ts"   $RP '{"tool_input":{"file_path":"@ROOT@/src/input/x.ts"}}' deny
assert "DENIES abs path …/tests/specs/x.ts" $RP '{"tool_input":{"file_path":"@ROOT@/tests/specs/x.ts"}}' deny
assert "DENIES Windows path …\\src\\input\\x.ts" $RP '{"tool_input":{"file_path":"@WIN@\\src\\input\\x.ts"}}' deny setup_winroot
assert "DENIES Windows path …\\tests\\specs\\x.ts" $RP '{"tool_input":{"file_path":"@WIN@\\tests\\specs\\x.ts"}}' deny setup_winroot
assert "DENIES ../ traversal out of specs/" $RP '{"tool_input":{"file_path":"specs/../src/app.py"}}' deny
assert "DENIES ./src/input/x.ts"            $RP '{"tool_input":{"file_path":"./src/input/x.ts"}}' deny
assert "DENIES path outside the project root (not exempt)" $RP '{"tool_input":{"file_path":"/elsewhere/specs/x.md"}}' deny
assert "DENIES notebook_path code write"    $RP '{"tool_input":{"notebook_path":"src/analysis.ipynb"}}' deny
assert "ALLOWS abs root specs/x.md"         $RP '{"tool_input":{"file_path":"@ROOT@/specs/feat/x.md"}}' allow
assert "ALLOWS Windows root specs\\x.md"    $RP '{"tool_input":{"file_path":"@WIN@\\specs\\feat\\x.md"}}' allow setup_winroot
assert "ALLOWS root input/x.md"             $RP '{"tool_input":{"file_path":"input/domain/x.md"}}' allow
assert "ALLOWS root CLAUDE.md / tech-stack.md" $RP '{"tool_input":{"file_path":"tech-stack.md"}}' allow
assert "DENIES nested docs/tech-stack.md"   $RP '{"tool_input":{"file_path":"docs/tech-stack.md"}}' deny
assert "legacy .claude/.state marker no longer opens the gate" $RP '{"tool_input":{"file_path":"src/app.py"}}' deny setup_legacy_skeleton
assert "skeleton window not open to other subagents" $RP '{"agent_type":"spec-author","tool_input":{"file_path":"src/app.py"}}' deny setup_skeleton
assert "skeleton window open to the coder"  $RP '{"agent_type":"coder","tool_input":{"file_path":"src/app.py"}}' allow setup_skeleton
assert "no jq + no plan: still DENIES (was fail-open)" $RP '{"tool_input":{"file_path":"src/app.py"}}' deny setup_nojq
assert "no jq + plan: allows via payload grep"         $RP '{"tool_input":{"file_path":"src/app.py"}}' allow setup_nojq_plan
assert "indeterminate target → deny (fail-closed)"     $RP 'not json' deny
assert_rc "missing lib → exit 2 (fail-closed)"   $RP '{"tool_input":{"file_path":"src/app.py"}}' 2 setup_nolib
assert_rc "internal crash → exit 2 (fail-closed)" $RP '{"tool_input":{"file_path":"src/app.py"}}' 2 setup_crashlib

echo "require-step-spec.sh"
RS=require-step-spec.sh
assert "blocks src write, active S01 no step-spec" $RS '{"tool_input":{"file_path":"src/app.py"}}' deny setup_active_s01
assert "allows src write, active S01 with step-spec" $RS '{"tool_input":{"file_path":"src/app.py"}}' allow setup_active_s01_with_spec
assert "allows spikes/ write"                      $RS '{"tool_input":{"file_path":"spikes/x/main.py"}}' allow
assert "allows src write under walking-skeleton marker" $RS '{"tool_input":{"file_path":"src/app.py"}}' allow setup_skeleton
assert "denies indeterminate write (fail-closed)"  $RS 'not json' deny
assert "recovers path from raw payload"            $RS '{"tool_input":{"file_path":"specs/feat/x.md"}}' allow
assert "DENIES src/components/input/TextField.tsx" $RS '{"tool_input":{"file_path":"src/components/input/TextField.tsx"}}' deny
assert "DENIES tests/specs/login.spec.ts"          $RS '{"tool_input":{"file_path":"tests/specs/login.spec.ts"}}' deny
assert "DENIES abs …/src/input/x.ts"               $RS '{"tool_input":{"file_path":"@ROOT@/src/input/x.ts"}}' deny
assert "DENIES Windows …\\tests\\specs\\x.ts"      $RS '{"tool_input":{"file_path":"@WIN@\\tests\\specs\\x.ts"}}' deny setup_winroot
assert "DENIES path outside root"                  $RS '{"tool_input":{"file_path":"/elsewhere/input/x.md"}}' deny
assert "ALLOWS root specs/ (relative)"             $RS '{"tool_input":{"file_path":"specs/feat/x.md"}}' allow
assert "ALLOWS root specs/ (absolute)"             $RS '{"tool_input":{"file_path":"@ROOT@/specs/feat/x.md"}}' allow
assert "ALLOWS root specs/ (Windows)"              $RS '{"tool_input":{"file_path":"@WIN@\\specs\\feat\\x.md"}}' allow setup_winroot
assert "ALLOWS root input/ and spikes/"            $RS '{"tool_input":{"file_path":"input/README.md"}}' allow
assert "malformed active-slice marker denies (no glob injection)" $RS '{"tool_input":{"file_path":"src/app.py"}}' deny setup_active_bad
assert "legacy .claude/.state marker no longer opens the gate" $RS '{"tool_input":{"file_path":"src/app.py"}}' deny setup_legacy_skeleton
assert "no jq: DENIES src (path via grep)"         $RS '{"tool_input":{"file_path":"src/app.py"}}' deny setup_nojq
assert "no jq: ALLOWS root specs/ via grep"        $RS '{"tool_input":{"file_path":"specs/feat/x.md"}}' allow setup_nojq
assert_rc "missing lib → exit 2 (fail-closed)"     $RS '{"tool_input":{"file_path":"specs/x.md"}}' 2 setup_nolib
assert_rc "internal crash → exit 2 (fail-closed)"  $RS '{"tool_input":{"file_path":"specs/x.md"}}' 2 setup_crashlib

echo "restrict-reads.sh"
RR=restrict-reads.sh
assert "coder denied context-map.md"                 $RR '{"tool_input":{"file_path":"specs/context-map.md"}}' deny setup_stage_coder
assert "context-mapper denied domain-context.md"     $RR '{"tool_input":{"file_path":"specs/domain-context.md"}}' deny setup_stage_cm
assert "domain-context-mapper denied best-practices.md" $RR '{"tool_input":{"file_path":"best-practices.md"}}' deny setup_stage_dcm
assert "domain-context-mapper ALLOWED its own domain-context.md" $RR '{"tool_input":{"file_path":"specs/domain-context.md"}}' allow setup_stage_dcm
assert "no marker = permissive"                      $RR '{"tool_input":{"file_path":"specs/context-map.md"}}' allow
# agent_type in the payload is the primary key and needs NO marker file (F1/F2):
assert "coder denied via agent_type, no marker"      $RR '{"agent_type":"coder","tool_input":{"file_path":"specs/context-map.md"}}' deny
assert "coder denied via agent_type, Windows-style path" $RR '{"agent_type":"coder","tool_input":{"file_path":"C:\\proj\\specs\\context-map.md"}}' deny
assert "product-mapper denied via agent_type, no marker" $RR '{"agent_type":"product-mapper","tool_input":{"file_path":"specs/domain-context.md"}}' deny
# agent_type wins over a stale/wrong marker (proves parallel-fan-out safety):
assert "agent_type overrides wrong marker"           $RR '{"agent_type":"context-mapper","tool_input":{"file_path":"specs/domain-context.md"}}' deny setup_stage_coder
assert "reviewer agent_type is unrestricted"         $RR '{"agent_type":"code-reviewer","tool_input":{"file_path":"specs/domain-context.md"}}' allow
assert "coder denied OTHER slice (active-slice marker)" $RR '{"agent_type":"coder","tool_input":{"file_path":"specs/f/slices/S02/knowledge.md"}}' deny setup_active_s01
assert "coder allowed its own slice"                 $RR '{"agent_type":"coder","tool_input":{"file_path":"specs/f/slices/S01/step-spec.md"}}' allow setup_active_s01
assert "architect denied best-practices.md"          $RR '{"agent_type":"architect","tool_input":{"file_path":"best-practices.md"}}' deny
assert "architect denied code-style.md"              $RR '{"agent_type":"architect","tool_input":{"file_path":"code-style.md"}}' deny
assert "stack-researcher denied best-practices.md"   $RR '{"agent_type":"stack-researcher","tool_input":{"file_path":"best-practices.md"}}' deny
assert "stack-researcher denied code-style.md"       $RR '{"agent_type":"stack-researcher","tool_input":{"file_path":"code-style.md"}}' deny
assert "architect ALLOWED the schema + drivers"      $RR '{"agent_type":"architect","tool_input":{"file_path":"specs/feat/schema.md"}}' allow
assert "architect ALLOWED tech-stack.md and context-map" $RR '{"agent_type":"architect","tool_input":{"file_path":"specs/context-map.md"}}' allow
assert "stack-researcher ALLOWED drivers.md"         $RR '{"agent_type":"stack-researcher","tool_input":{"file_path":"specs/architecture/drivers.md"}}' allow
assert_rc "guardrail crash fails OPEN with a systemMessage" $RR '{"agent_type":"coder","tool_input":{"file_path":"specs/context-map.md"}}' 0 setup_crashlib "systemMessage"

echo "restrict-writes.sh"
RW=restrict-writes.sh
assert "handoff-writer allowed handoff.md"        $RW '{"agent_type":"handoff-writer","tool_input":{"file_path":"specs/feat/slices/S01/handoff.md"}}' allow
assert "handoff-writer allowed session-log.md"    $RW '{"agent_type":"handoff-writer","tool_input":{"file_path":"specs/feat/session-log.md"}}' allow
assert "handoff-writer allowed handoff.md (abs)"  $RW '{"agent_type":"handoff-writer","tool_input":{"file_path":"@ROOT@/specs/feat/slices/S01/handoff.md"}}' allow
assert "handoff-writer DENIED src write"          $RW '{"agent_type":"handoff-writer","tool_input":{"file_path":"src/app.py"}}' deny
assert "handoff-writer DENIED other spec"         $RW '{"agent_type":"handoff-writer","tool_input":{"file_path":"specs/feat/design.md"}}' deny
assert "handoff-writer DENIED src/handoff.md"     $RW '{"agent_type":"handoff-writer","tool_input":{"file_path":"src/handoff.md"}}' deny
assert "handoff-writer via marker fallback denied" $RW '{"tool_input":{"file_path":"src/app.py"}}' deny setup_stage_handoff
# architect / stack-researcher confinement (Stage 02.5)
assert "stack-researcher ALLOWED landscape/<layer>.md" $RW '{"agent_type":"stack-researcher","tool_input":{"file_path":"specs/architecture/landscape/database.md"}}' allow
assert "stack-researcher ALLOWED landscape (abs)"    $RW '{"agent_type":"stack-researcher","tool_input":{"file_path":"@ROOT@/specs/architecture/landscape/hosting.md"}}' allow
assert "stack-researcher ALLOWED landscape (Windows path)" $RW '{"agent_type":"stack-researcher","tool_input":{"file_path":"@WIN@\\specs\\architecture\\landscape\\ui.md"}}' allow setup_winroot
assert "stack-researcher DENIED drivers.md"          $RW '{"agent_type":"stack-researcher","tool_input":{"file_path":"specs/architecture/drivers.md"}}' deny
assert "stack-researcher DENIED candidates.md"       $RW '{"agent_type":"stack-researcher","tool_input":{"file_path":"specs/architecture/candidates.md"}}' deny
assert "stack-researcher DENIED tech-stack.md"       $RW '{"agent_type":"stack-researcher","tool_input":{"file_path":"tech-stack.md"}}' deny
assert "stack-researcher DENIED src write"           $RW '{"agent_type":"stack-researcher","tool_input":{"file_path":"src/app.py"}}' deny
assert "stack-researcher DENIED ../ escape from landscape" $RW '{"agent_type":"stack-researcher","tool_input":{"file_path":"specs/architecture/landscape/../architecture.md"}}' deny
assert "stack-researcher DENIED landscape-lookalike dir" $RW '{"agent_type":"stack-researcher","tool_input":{"file_path":"specs/other/specs/architecture/landscape/x.md"}}' deny
assert "stack-researcher via marker fallback denied" $RW '{"tool_input":{"file_path":"src/app.py"}}' deny setup_stage_stackres
assert "architect ALLOWED drivers.md"                $RW '{"agent_type":"architect","tool_input":{"file_path":"specs/architecture/drivers.md"}}' allow
assert "architect ALLOWED architecture.md (abs)"     $RW '{"agent_type":"architect","tool_input":{"file_path":"@ROOT@/specs/architecture/architecture.md"}}' allow
assert "architect ALLOWED an ADR"                    $RW '{"agent_type":"architect","tool_input":{"file_path":"specs/architecture/adr/ADR-001-database.md"}}' allow
assert "architect ALLOWED root tech-stack.md"        $RW '{"agent_type":"architect","tool_input":{"file_path":"tech-stack.md"}}' allow
assert "architect ALLOWED root tech-stack.md (Windows path)" $RW '{"agent_type":"architect","tool_input":{"file_path":"@WIN@\\tech-stack.md"}}' allow setup_winroot
assert "architect DENIED landscape/** (researchers' evidence)" $RW '{"agent_type":"architect","tool_input":{"file_path":"specs/architecture/landscape/database.md"}}' deny
assert "architect DENIED landscape via ../ trick"   $RW '{"agent_type":"architect","tool_input":{"file_path":"specs/architecture/adr/../landscape/x.md"}}' deny
assert "spec-author NOT confined (architecture-deviation.md)" $RW '{"agent_type":"spec-author","tool_input":{"file_path":"specs/feat/architecture-deviation.md"}}' allow
assert "coder spike write to spikes/ not blocked here" $RW '{"agent_type":"coder","tool_input":{"file_path":"spikes/architecture/result.md"}}' allow
assert "architect DENIED nested docs/tech-stack.md"  $RW '{"agent_type":"architect","tool_input":{"file_path":"docs/tech-stack.md"}}' deny
assert "architect DENIED src write"                  $RW '{"agent_type":"architect","tool_input":{"file_path":"src/app.py"}}' deny
assert "architect DENIED feature design.md"          $RW '{"agent_type":"architect","tool_input":{"file_path":"specs/feat/design.md"}}' deny
assert "architect DENIED code-style.md"              $RW '{"agent_type":"architect","tool_input":{"file_path":"code-style.md"}}' deny
assert "architect DENIED ../ escape from architecture/" $RW '{"agent_type":"architect","tool_input":{"file_path":"specs/architecture/../feat/schema.md"}}' deny
assert "architect DENIED control file (marker)"      $RW '{"agent_type":"architect","tool_input":{"file_path":"specs/.pipeline-state/current-stage"}}' deny
assert "architect via marker fallback denied"        $RW '{"tool_input":{"file_path":"src/app.py"}}' deny setup_stage_architect
assert "non-confined agent (coder) allowed"       $RW '{"agent_type":"coder","tool_input":{"file_path":"src/app.py"}}' allow
assert "no agent (orchestrator) allowed"          $RW '{"tool_input":{"file_path":"src/app.py"}}' allow
# subagents may not touch control files; the main thread may
assert "subagent DENIED current-stage marker"     $RW '{"agent_type":"coder","tool_input":{"file_path":"specs/.pipeline-state/current-stage"}}' deny
assert "subagent DENIED active-slice marker"      $RW '{"agent_type":"spec-author","tool_input":{"file_path":"specs/.pipeline-state/active-slice"}}' deny
assert "subagent DENIED continue.md"              $RW '{"agent_type":"coder","tool_input":{"file_path":"specs/.pipeline-state/continue.md"}}' deny
assert "subagent DENIED marker (absolute)"        $RW '{"agent_type":"coder","tool_input":{"file_path":"@ROOT@/specs/.pipeline-state/current-stage"}}' deny
assert "subagent DENIED marker (Windows path)"    $RW '{"agent_type":"coder","tool_input":{"file_path":"@WIN@\\specs\\.pipeline-state\\current-stage"}}' deny setup_winroot
assert "subagent DENIED marker (case variant)"    $RW '{"agent_type":"coder","tool_input":{"file_path":"Specs/.Pipeline-State/current-stage"}}' deny
assert "subagent DENIED marker via ../ traversal" $RW '{"agent_type":"coder","tool_input":{"file_path":"src/../specs/.pipeline-state/current-stage"}}' deny
assert "subagent DENIED .claude/hooks/*"          $RW '{"agent_type":"coder","tool_input":{"file_path":".claude/hooks/require-plan.sh"}}' deny
assert "subagent DENIED .claude/settings.json"    $RW '{"agent_type":"coder","tool_input":{"file_path":".claude/settings.json"}}' deny
assert "subagent DENIED .claude/settings.local.json" $RW '{"agent_type":"coder","tool_input":{"file_path":".claude/settings.local.json"}}' deny
assert "subagent DENIED .claude/agents/*"         $RW '{"agent_type":"coder","tool_input":{"file_path":".claude/agents/coder.md"}}' deny
assert "subagent DENIED approvals.yaml"           $RW '{"agent_type":"product-mapper","tool_input":{"file_path":"specs/product-map/approvals.yaml"}}' deny
assert "subagent DENIED notebook_path control file" $RW '{"agent_type":"coder","tool_input":{"notebook_path":".claude/hooks/x.ipynb"}}' deny
assert "subagent MAY write other specs"           $RW '{"agent_type":"spec-author","tool_input":{"file_path":"specs/feat/design.md"}}' allow
assert "subagent MAY write specs/product-map/ records" $RW '{"agent_type":"product-mapper","tool_input":{"file_path":"specs/product-map/records/x.yaml"}}' allow
assert "orchestrator ALLOWED marker write"        $RW '{"tool_input":{"file_path":"specs/.pipeline-state/current-stage"}}' allow
assert "orchestrator ALLOWED approvals.yaml"      $RW '{"tool_input":{"file_path":"specs/product-map/approvals.yaml"}}' allow
assert "orchestrator ALLOWED .claude/settings.json" $RW '{"tool_input":{"file_path":".claude/settings.json"}}' allow
assert "no jq: subagent marker write DENIED"      $RW '{"agent_type":"coder","tool_input":{"file_path":"specs/.pipeline-state/current-stage"}}' deny setup_nojq
assert "no jq: orchestrator write allowed"        $RW '{"tool_input":{"file_path":"src/app.py"}}' allow setup_nojq
assert "indeterminate target → deny (fail-closed)" $RW 'not json' deny
assert_rc "missing lib → exit 2 (fail-closed)"    $RW '{"agent_type":"coder","tool_input":{"file_path":"src/app.py"}}' 2 setup_nolib
assert_rc "internal crash → exit 2 (fail-closed)" $RW '{"agent_type":"coder","tool_input":{"file_path":"src/app.py"}}' 2 setup_crashlib
assert_rc "no-bypass: missing lib → exit 2"       $NB '{"tool_input":{"command":"git status"}}' 2 setup_nolib
assert_rc "no-bypass: internal crash → exit 2"    $NB '{"tool_input":{"command":"git status"}}' 2 setup_crashlib
assert_rc "guard-bash: missing lib → exit 2"      $GB '{"agent_type":"coder","tool_input":{"command":"ls"}}' 2 setup_nolib
assert_rc "guard-bash: internal crash → exit 2"   $GB '{"agent_type":"coder","tool_input":{"command":"ls"}}' 2 setup_crashlib

echo "validate-state.py (--hook + standalone) / run-python.sh"
VS="$HOOKS_DIR/validate-state.py"
if bash "$HOOKS_DIR/run-python.sh" --probe >/dev/null 2>&1; then
  vs() { bash "$HOOKS_DIR/run-python.sh" "$VS" "$@"; }
  W="$(mktemp -d)"
  # consistent state: silent in hook mode, exit 0 standalone
  mkdir -p "$W/specs/.pipeline-state"; echo "# c" > "$W/specs/constitution.md"
  out="$(echo '{"agent_type":"coder"}' | CLAUDE_PROJECT_DIR="$W" vs --hook)"; rc=$?
  check "hook mode: silent + exit 0 when consistent" $([[ $rc -eq 0 && -z "$out" ]] && echo 0 || echo 1)
  (cd "$W" && vs >/dev/null); check "standalone: exit 0 when consistent" $?
  # inconsistent state: an orphan slice dir + missing eval-spec
  mkdir -p "$W/specs/f/slices/S02"; printf '### S01: a\n' > "$W/specs/f/slice-plan.md"
  out="$(echo '{"agent_type":"coder"}' | CLAUDE_PROJECT_DIR="$W" vs --hook)"; rc=$?
  check "hook mode: exit 0 on errors" $([[ $rc -eq 0 ]] && echo 0 || echo 1)
  if command -v jq >/dev/null 2>&1; then
    printf '%s' "$out" | jq -e '(.systemMessage|length>0) and (.hookSpecificOutput.hookEventName=="SubagentStop") and (.hookSpecificOutput.additionalContext|length>0)' >/dev/null 2>&1
    check "hook mode: valid JSON with systemMessage + additionalContext on errors" $?
    out2="$(echo '{"agent_type":"coder","stop_hook_active":true}' | CLAUDE_PROJECT_DIR="$W" vs --hook)"
    printf '%s' "$out2" | jq -e '(.systemMessage|length>0) and (has("hookSpecificOutput")|not)' >/dev/null 2>&1
    check "hook mode: no additionalContext when stop_hook_active (loop guard)" $?
  else
    check "hook mode emits JSON with systemMessage on errors" $([[ "$out" == *systemMessage* ]] && echo 0 || echo 1)
  fi
  (cd "$W" && vs >/dev/null); check "standalone: exit 1 on errors (CLI behaviour kept)" $(( $? == 1 ? 0 : 1 ))
  # stage ladder (greenfield): 02 present, 02.5 missing, 03 present -> ERROR; 02.5 satisfied -> ok
  L="$(mktemp -d)"; mkdir -p "$L/specs/f" "$L/specs/.pipeline-state"
  echo c > "$L/specs/constitution.md"; echo b > "$L/specs/product-brief.md"; echo s > "$L/specs/scope-assessment.md"
  echo s > "$L/specs/f/schema.md"; echo d > "$L/specs/f/design.md"
  lo="$(cd "$L" && vs)"; check "ladder: 03 present but 02.5 architecture missing -> ERROR" $([[ "$lo" == *"02.5 architecture"* ]] && echo 0 || echo 1)
  (cd "$L" && vs >/dev/null); check "ladder: that ERROR exits 1" $(( $? == 1 ? 0 : 1 ))
  mkdir -p "$L/specs/architecture"; echo a > "$L/specs/architecture/architecture.md"
  lo="$(cd "$L" && vs)"; check "ladder: architecture.md but NO tech-stack.md -> still ERROR" $([[ "$lo" == *"02.5 architecture"* ]] && echo 0 || echo 1)
  printf '# Tech
_TBD — pinned at Stage 02.5 by the Architect_
' > "$L/tech-stack.md"
  lo="$(cd "$L" && vs)"; check "ladder: tech-stack.md still _TBD -> still ERROR" $([[ "$lo" == *"02.5 architecture"* ]] && echo 0 || echo 1)
  printf '# Tech
| Language | Python | 3.12.4 |
| Cache | n/a | - |
' > "$L/tech-stack.md"
  (cd "$L" && vs >/dev/null); check "ladder: architecture + pinned tech-stack.md + 03 -> ok" $?
  rm -f "$L/specs/product-brief.md"
  lo="$(cd "$L" && vs)"; check "ladder: missing product-brief.md still flagged" $([[ "$lo" == *"01 product-brief+scope"* ]] && echo 0 || echo 1)
  rm -rf "$L/specs/architecture" "$L/tech-stack.md" "$L/specs/f/design.md" "$L/specs/product-brief.md"; echo b > "$L/specs/product-brief.md"
  (cd "$L" && vs >/dev/null); check "ladder: 02 present, 02.5 not reached yet (no 03) -> ok (silent mid-stage)" $?
  rm -rf "$L"
  # markers are read from specs/.pipeline-state/, not .claude/.state/
  rm -rf "$W/specs/f"; mkdir -p "$W/.claude/.state"; echo bogus-slug > "$W/.claude/.state/current-stage"
  (cd "$W" && vs | grep -q "not a known role slug"); check "legacy .claude/.state marker is ignored" $(( $? == 0 ? 1 : 0 ))
  echo bogus-slug > "$W/specs/.pipeline-state/current-stage"
  (cd "$W" && vs | grep -q "not a known role slug"); check "specs/.pipeline-state marker is validated" $?
  rm -rf "$W"
else
  echo "  SKIP  no working Python 3 on this machine (run-python.sh --probe failed) — 12 checks skipped"; SKIP=$((SKIP+12))
fi
# no Python at all: the hook mode must degrade to a non-blocking systemMessage, never a crash
NOPY="$(mktemp -d)"; mkdir -p "$NOPY/bin"
for t in bash cat; do ln -s "$(command -v $t)" "$NOPY/bin/$t" 2>/dev/null || cp "$(command -v $t)" "$NOPY/bin/$t"; done
out="$(echo '{}' | PATH="$NOPY/bin" "$(command -v bash)" "$HOOKS_DIR/run-python.sh" "$VS" --hook 2>/dev/null)"; rc=$?
check "run-python.sh: no interpreter → systemMessage + exit 0 in --hook mode" $([[ $rc -eq 0 && "$out" == *systemMessage* ]] && echo 0 || echo 1)
rm -rf "$NOPY"

# itinerary-events.sh is an OBSERVER (SubagentStart/SubagentStop → specs/.pipeline-state/events.jsonl):
# it must never block or fail the pipeline, and every line it writes must be valid JSON.
if [[ -f "$HOOKS_DIR/itinerary-events.sh" ]] && [[ -z "${TEST_FILTER:-}" || "itinerary-events" =~ $TEST_FILTER ]]; then
  echo "itinerary-events.sh (observer: always exit 0, silent, valid JSON lines)"
  IE="$HOOKS_DIR/itinerary-events.sh"
  jsonl_ok() {   # every line of $1 parses as JSON (jq, else python, else a shape check)
    if command -v jq >/dev/null 2>&1 && jq -e . "$1" >/dev/null 2>&1; then return 0; fi
    if bash "$HOOKS_DIR/run-python.sh" --probe >/dev/null 2>&1; then
      bash "$HOOKS_DIR/run-python.sh" -c 'import json,sys; [json.loads(l) for l in open(sys.argv[1], encoding="utf-8") if l.strip()]' "$1" 2>/dev/null
      return $?
    fi
    ! grep -qv '^{.*}$' "$1"
  }
  W="$(mktemp -d)"; mkdir -p "$W/specs/.pipeline-state"; echo S01 > "$W/specs/.pipeline-state/active-slice"
  EV="$W/specs/.pipeline-state/events.jsonl"
  out="$(printf '%s' '{"hook_event_name":"SubagentStop","agent_id":"x1","agent_type":"coder","last_assistant_message":"done \"quoted\"\nnext line","stop_hook_active":false}' \
        | CLAUDE_PROJECT_DIR="$W" ITINERARY_NO_REGEN=1 bash "$IE" stop 2>/dev/null)"; rc=$?
  check "itinerary-events: exit 0 and nothing on stdout" $([[ $rc -eq 0 && -z "$out" ]] && echo 0 || echo 1)
  check "itinerary-events: appends one valid JSON line (agent, event, slice)" \
        $([[ "$(wc -l < "$EV" 2>/dev/null)" -eq 1 ]] && jsonl_ok "$EV" && grep -q '"agent_type":"coder"' "$EV" && grep -q '"active_slice":"S01"' "$EV" && echo 0 || echo 1)
  mkdir -p "$W/fakebin"; printf '#!/bin/sh\nexit 127\n' > "$W/fakebin/jq"; chmod +x "$W/fakebin/jq"
  out="$(printf '%s' 'not json "agent_type":"x\" ; rm -rf / $(id)' \
        | PATH="$W/fakebin:$PATH" CLAUDE_PROJECT_DIR="$W" ITINERARY_NO_REGEN=1 bash "$IE" start 2>/dev/null)"; rc=$?
  check "itinerary-events: garbage payload + no jq → exit 0, still valid JSON" \
        $([[ $rc -eq 0 && -z "$out" && "$(wc -l < "$EV")" -eq 2 ]] && jsonl_ok "$EV" && echo 0 || echo 1)
  W2="$(mktemp -d)"
  printf '{}' | CLAUDE_PROJECT_DIR="$W2" bash "$IE" start >/dev/null 2>&1; rc=$?
  check "itinerary-events: project not bootstrapped → exit 0, creates nothing" $([[ $rc -eq 0 && ! -e "$W2/specs" ]] && echo 0 || echo 1)
  rm -rf "$W" "$W2"
  # the itinerary's stage catalogue must not drift from the pipeline (only where itinerary/ exists)
  for IT in "$HOOKS_DIR/../itinerary" "$HOOKS_DIR/../../itinerary"; do
    if [[ -f "$IT/build-state.py" ]] && bash "$HOOKS_DIR/run-python.sh" --probe >/dev/null 2>&1; then
      bash "$HOOKS_DIR/run-python.sh" "$IT/build-state.py" --check >/dev/null 2>&1
      check "itinerary: stages.json matches the pipeline (build-state.py --check)" $?
      break
    fi
  done
fi

echo
echo "RESULT: $PASS passed, $FAIL failed, $SKIP skipped"
[[ $FAIL -eq 0 ]]
