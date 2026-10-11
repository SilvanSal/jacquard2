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

# itinerary actions: POST /__action (serve.py) + actions.py (context composer) + itinerary-inbox.sh (UserPromptSubmit).
# The hook is an adder of context, never a gate: it must exit 0, print nothing on any problem, deliver once.
if [[ -f "$HOOKS_DIR/itinerary-inbox.sh" ]] && [[ -z "${TEST_FILTER:-}" || "itinerary-inbox actions" =~ $TEST_FILTER ]]; then
  echo "itinerary-inbox.sh + actions.py (queue -> UserPromptSubmit context, delivered once, never blocks)"
  II="$HOOKS_DIR/itinerary-inbox.sh"
  ITDIR=""
  for IT in "$HOOKS_DIR/../itinerary" "$HOOKS_DIR/../../itinerary"; do [[ -f "$IT/actions.py" ]] && { ITDIR="$(cd "$IT" && pwd)"; break; }; done
  if [[ -n "$ITDIR" ]] && bash "$HOOKS_DIR/run-python.sh" --probe >/dev/null 2>&1; then
    rpy() { bash "$HOOKS_DIR/run-python.sh" "$@"; }
    W="$(mktemp -d)"; S="$W/specs/.pipeline-state"; mkdir -p "$S"; INB="$S/inbox.jsonl"
    # python helper: write inbox lines (entry N has created = minute N), and judge a hook output
    cat > "$W/h.py" <<'PY'
import json, shlex, sys
from pathlib import Path
import re
mode = sys.argv[1]
if mode == "write":                       # h.py write INBOX COUNT [CONTEXT_CHARS]
    n = int(sys.argv[3]); size = int(sys.argv[4]) if len(sys.argv) > 4 else 0
    with open(sys.argv[2], "w", encoding="utf-8", newline="\n") as f:
        for i in range(1, n + 1):
            ctx = "## From the itinerary map — Brief\n\nmarker-%d\n" % i + ("x" * size)
            f.write(json.dumps({"id": "act-t%d" % i, "created": "2026-10-09T10:%02d:00Z" % i, "verb": "brief",
                                "elements": ["a", "b"], "text": "t", "proposal": "", "context_md": ctx,
                                "delivered": False}, separators=(",", ":")) + "\n")
elif mode == "check":                     # h.py check OUTFILE marker... : valid hook JSON containing the markers
    packets = [json.loads(line) for line in open(sys.argv[2], encoding="utf-8") if line.strip()]
    d = packets[0]
    h = d["hookSpecificOutput"]
    ok = h["hookEventName"] == "UserPromptSubmit" and isinstance(d.get("systemMessage"), str) and d["systemMessage"]
    ctx = "\n".join(packet["hookSpecificOutput"]["additionalContext"] for packet in packets)
    ok = ok and all(len(packet["hookSpecificOutput"]["additionalContext"]) <= 9000 for packet in packets)
    # The packet can contain complete inline context or an explicit full-context attachment.
    complete = ctx
    for ref in re.findall(r"REQUIRED READ: `([^`]+)`", ctx):
        complete += "\n" + Path(shlex.split(ref)[0]).read_text(encoding="utf-8")
    ok = ok and "Got your" in ctx and all(m in complete for m in sys.argv[3:])
    sys.exit(0 if ok else 1)
elif mode == "count":                     # h.py count INBOX -> delivered:true / false counts
    t = f = 0
    for ln in open(sys.argv[2], encoding="utf-8"):
        try: o = json.loads(ln)
        except ValueError: continue
        if o.get("delivered") is True: t += 1
        elif o.get("delivered") is False: f += 1
    print(t, f)
PY
    runhook() { CLAUDE_PROJECT_DIR="$W" bash "$II" < /dev/null > "$W/out" 2> "$W/err"; echo $?; }
    rpy "$W/h.py" write "$INB" 1
    rc="$(runhook)"
    check "inbox hook: exit 0 and valid UserPromptSubmit JSON (additionalContext + systemMessage + announce line)" \
          $([[ $rc -eq 0 ]] && rpy "$W/h.py" check "$W/out" "marker-1" && echo 0 || echo 1)
    check "inbox hook: marks the action delivered (rewritten, nothing left pending)" $([[ "$(rpy "$W/h.py" count "$INB")" == "1 0" ]] && echo 0 || echo 1)
    rc="$(runhook)"
    check "inbox hook: second prompt -> nothing printed (delivered once), exit 0" $([[ $rc -eq 0 && ! -s "$W/out" ]] && echo 0 || echo 1)
    rpy "$W/h.py" write "$INB" 5
    rc="$(runhook)"
    check "inbox hook: at most 3 actions per prompt, oldest first" \
          $([[ $rc -eq 0 ]] && rpy "$W/h.py" check "$W/out" marker-1 marker-2 marker-3 && ! grep -q 'marker-4' "$W/out" && [[ "$(rpy "$W/h.py" count "$INB")" == "3 2" ]] && echo 0 || echo 1)
    rc="$(runhook)"
    check "inbox hook: the rest follows with the next prompt" \
          $([[ $rc -eq 0 ]] && rpy "$W/h.py" check "$W/out" marker-4 marker-5 && [[ "$(rpy "$W/h.py" count "$INB")" == "5 0" ]] && echo 0 || echo 1)
    rpy "$W/h.py" write "$INB" 2 30000
    rc="$(runhook)"
    check "inbox hook: huge context stays complete in explicit attachments under the packet cap" \
          $([[ $rc -eq 0 ]] && rpy "$W/h.py" check "$W/out" marker-1 && echo 0 || echo 1)
    printf 'not json at all\n{{{\n{"delivered":false}\n' > "$INB"; cp "$INB" "$W/garbage"
    rc="$(runhook)"
    check "inbox hook: garbage inbox -> exit 0, prints nothing" $([[ $rc -eq 0 && ! -s "$W/out" ]] && echo 0 || echo 1)
    rm -f "$INB"; rc="$(runhook)"
    check "inbox hook: no inbox -> exit 0, prints nothing, creates nothing" $([[ $rc -eq 0 && ! -s "$W/out" && ! -e "$INB" ]] && echo 0 || echo 1)
    rpy "$W/h.py" write "$INB" 1; : > "$INB.lock"
    rc="$(runhook)"
    check "inbox hook: inbox locked by a writer -> exit 0, prints nothing, action stays pending" \
          $([[ $rc -eq 0 && ! -s "$W/out" && "$(rpy "$W/h.py" count "$INB")" == "0 1" ]] && echo 0 || echo 1)
    rm -f "$INB.lock"
    # no interpreter at all: still exit 0 and silent
    NOPY="$(mktemp -d)"; mkdir -p "$NOPY/bin"
    for t in bash cat grep dirname; do ln -s "$(command -v $t)" "$NOPY/bin/$t" 2>/dev/null || cp "$(command -v $t)" "$NOPY/bin/$t"; done
    out="$(CLAUDE_PROJECT_DIR="$W" PATH="$NOPY/bin" "$(command -v bash)" "$II" < /dev/null 2>/dev/null)"; rc=$?
    check "inbox hook: no Python -> exit 0, prints nothing" $([[ $rc -eq 0 && -z "$out" ]] && echo 0 || echo 1)
    rm -rf "$NOPY"

    # composer + server need the bundled demo (pipeline repo only)
    if [[ -f "$ITDIR/demo/specs/constitution.md" ]]; then
      cat > "$W/t.py" <<'PY'
import http.client, importlib.util, json, os, socket, subprocess, sys, tempfile, time
from pathlib import Path
IT = Path(sys.argv[1]); WORK = Path(sys.argv[2])
sys.dont_write_bytecode = True
def load(name, f):
    sp = importlib.util.spec_from_file_location(name, IT / f); m = importlib.util.module_from_spec(sp); sp.loader.exec_module(m); return m
A = load("actions", "actions.py"); BS = load("bs", "build-state.py")
def res(name, ok): print(("PASS  " if ok else "FAIL  ") + name, flush=True)

demo = IT / "demo"; state_path = WORK / "state.json"
BS.build(demo, state_path)
state = json.loads(state_path.read_text(encoding="utf-8"))
basket = ["decision:A-02", "criterion:E-03.1", "file:src/pantry/expiry.py"]
def comp(verb="brief", ids=basket, text="Expired items should be removable", proposal="Add a thrown-away list"):
    return A.compose(state, demo, verb, ids, text, proposal)
c1, c2 = comp(), comp()
res("actions.py: the composed context is deterministic (same selection -> identical Markdown)", c1["context_md"] == c2["context_md"])
md = c1["context_md"]
res("actions.py: header, the person's text first, then elements / likely missing / excerpts",
    md.startswith("## From the itinerary map — Brief") and 0 < md.index("Expired items should be removable") < md.index("### Selected elements")
    < md.index("### Likely missing") < md.index("### File excerpts"))
res("actions.py: element facts (kind, state, defined_at) and relation evidence (path:line) are in", all(s in md for s in (
    "`decision:A-02` — decision", "state: done", "specs/pantry-tracker/assumptions.md:29", "[trace", "specs/pantry-tracker/eval-spec.md:5")))
res("actions.py: the file excerpt of a decision is its section", "### A-02\n- **Category:** edge/failure" in md)
lm = c1["likely_missing"]; ids = {m["id"]: m for m in lm}
res("actions.py: likely_missing is non-empty, every item has a reason and none is in the basket",
    len(lm) >= 3 and all(m["reason"] and m["id"] not in basket for m in lm))
res("actions.py: a neighbour one relation away is found (the test file that imports expiry.py)", "file:tests/test_expiry.py" in ids)
res("actions.py: a stale file is flagged (test_expiry.py written before expiry.py changed)", "stale" in ids.get("file:tests/test_expiry.py", {}).get("rules", []))
res("actions.py: an ask has no likely-missing section", comp("ask")["likely_missing"] == [] and "Likely missing" not in comp("ask")["context_md"])
fake = {"model": {"elements": [
    {"id": "decision:A-09@specs/f/a.md", "kind": "decision", "label": "x", "defined_at": {"path": "specs/f/a.md", "line": 1}},
    {"id": "decision:A-09@specs/f/b.md", "kind": "decision", "label": "x", "defined_at": {"path": "specs/f/b.md", "line": 4}}],
    "relations": [], "index": {"by_path": {}, "by_ref": {}}}}
cm = A.compose(fake, WORK, "brief", ["decision:A-09@specs/f/a.md"], "t", "")["likely_missing"]
res("actions.py: same-feature duplicate IDs are multiple definitions, not assessed conflicts", len(cm) == 1 and cm[0]["rules"] == ["contradiction"] and "b.md:4" in cm[0]["reason"] and "no conflict has been assessed" in cm[0]["reason"])
fit = A.fit_context(md + "\n#### z\n\n" + "y" * 20000, 3000)
res("actions.py: fit_context cuts to the limit, drops excerpts first, keeps the head", len(fit) <= 3000 and "### Selected elements" in fit and "size cap" in fit)
secret = WORK / ".env"; secret.write_text("TOKEN=1", encoding="utf-8")
res("actions.py: hidden / secret-looking files are never excerpted", A.confine(WORK, ".env") is None and A.confine(WORK, "../x") is None)

# --- the server ---
s = socket.socket(); s.bind(("127.0.0.1", 0)); port = s.getsockname()[1]; s.close()
inbox = WORK / "srv-inbox.jsonl"
srv = subprocess.Popen([sys.executable, str(IT / "serve.py"), "--port", str(port), "--inbox", str(inbox)],
                       stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
def call(method, path, body=None, headers=None, raw=None):
    h = {"Content-Type": "application/json"}; h.update(headers or {})
    c = http.client.HTTPConnection("127.0.0.1", port, timeout=20)
    try:
        c.putrequest(method, path, skip_host="Host" in h, skip_accept_encoding=True)
        data = raw if raw is not None else (json.dumps(body).encode() if body is not None else b"")
        for k, v in h.items(): c.putheader(k, v)
        c.putheader("Content-Length", str(len(data))); c.endheaders(data)
        r = c.getresponse(); t = r.read()
        try: return r.status, json.loads(t)
        except ValueError: return r.status, {}
    except (ConnectionError, OSError):
        return -1, {}
    finally:
        c.close()
try:
    tok = None
    for _ in range(100):
        try:
            code, d = call("GET", "/__config")
            if code == 200: tok = d["token"]; break
        except Exception: pass
        time.sleep(0.3)
    res("serve.py: starts and hands out a token", bool(tok))
    T = {"X-Itinerary-Token": tok or ""}
    ok = {"verb": "brief", "elements": basket, "text": "Expired items should be removable", "proposal": "Add a thrown-away list", "state": "demo/state.json"}
    def lines(): return [json.loads(l) for l in inbox.read_text(encoding="utf-8").splitlines()] if inbox.exists() else []
    code, d = call("POST", "/__action", ok, {"X-Itinerary-Token": "wrong"})
    res("/__action: bad token -> 403, nothing queued", code == 403 and not lines())
    code, d = call("POST", "/__action", ok, {"X-Itinerary-Token": ""})
    res("/__action: missing token -> 403", code == 403)
    code, d = call("POST", "/__action", ok, dict(T, Origin="http://evil.example"))
    res("/__action: foreign Origin (even with the token) -> 403", code == 403 and not lines())
    code, d = call("POST", "/__action", ok, dict(T, Host="evil.example:%d" % port))
    res("/__action: foreign Host (DNS rebinding) -> 403", code == 403 and not lines())
    code, d = call("POST", "/__action", ok, dict(T, **{"Content-Type": "text/plain"}))
    res("/__action: not JSON content type -> 415", code == 415)
    code, d = call("POST", "/__action", raw=b"{not json", headers=T)
    res("/__action: unparseable body -> 400", code == 400)
    code, d = call("POST", "/__action", dict(ok, verb="delete"), T)
    res("/__action: unknown verb -> 400", code == 400 and "verb" in d.get("error", ""))
    code, d = call("POST", "/__action", dict(ok, elements=["decision:A-02", "decision:NOPE-99"]), T)
    res("/__action: unknown element id -> 400 naming it", code == 400 and d.get("unknown") == ["decision:NOPE-99"])
    code, d = call("POST", "/__action", dict(ok, elements=[]), T)
    res("/__action: no elements -> 400", code == 400)
    code, d = call("POST", "/__action", dict(ok, text="x" * 4001), T)
    res("/__action: text over 4000 chars -> 400", code == 400)
    code, d = call("POST", "/__action", dict(ok, text="x" * 40000), T)
    res("/__action: body over 32 KB -> rejected (413)", code in (413, -1) and not lines())
    code, d = call("POST", "/__action", dict(ok, verb="ask", text="  "), T)
    res("/__action: an ask without a question -> 400", code == 400)
    code, d = call("POST", "/__action", dict(ok, state="../../etc/passwd"), T)
    res("/__action: unknown state file -> 400", code == 400)
    code, d = call("POST", "/__action", dict(ok, preview=True), T)
    res("/__action: preview returns the composed context and queues nothing",
        code == 200 and d.get("context_md") == md and d["summary"].startswith("Brief ·") and not lines())
    code, d = call("POST", "/__action", dict(ok, verb="ask", elements=["decision:A-02"], text="Why a separate list?", proposal=""), T)
    res("/__action: ask -> ok, id, one-line summary", code == 200 and d["ok"] and d["id"].startswith("act-") and d["summary"].startswith("Ask queued"))
    code, d = call("POST", "/__action", ok, T)
    res("/__action: brief -> ok with a summary naming the likely-missing count", code == 200 and "likely missing" in d["summary"] and d["likely_missing"] == len(lm))
    L = lines()
    res("/__action: inbox has both entries (oldest first, delivered:false, context_md = the composed Markdown)",
        len(L) == 2 and [e["verb"] for e in L] == ["ask", "brief"] and all(e["delivered"] is False for e in L)
        and L[1]["context_md"] == md and L[1]["elements"] == basket and L[1]["text"] == ok["text"] and L[1]["proposal"] == ok["proposal"]
        and all(e["id"] and e["created"] for e in L))
    # end to end: the hook delivers what the server queued (a throw-away project that only holds the inbox)
    proj = WORK / "proj"; (proj / "specs" / ".pipeline-state").mkdir(parents=True)
    (proj / "specs" / ".pipeline-state" / "inbox.jsonl").write_text(inbox.read_text(encoding="utf-8"), encoding="utf-8", newline="\n")
    print("INBOX " + str(proj), flush=True)
finally:
    srv.terminate()
    try: srv.wait(timeout=5)
    except Exception: srv.kill()
PY
      rpy "$W/t.py" "$ITDIR" "$W" > "$W/t.out" 2> "$W/t.err"
      while IFS= read -r line; do
        case "$line" in
          "PASS  "*) echo "  PASS  ${line#PASS  }"; PASS=$((PASS+1));;
          "FAIL  "*) echo "  FAIL  ${line#FAIL  }"; FAIL=$((FAIL+1));;
        esac
      done < "$W/t.out"
      if ! grep -q '^INBOX ' "$W/t.out"; then echo "  FAIL  itinerary actions test script did not finish: $(tail -n 3 "$W/t.err" | tr '\n' ' ')"; FAIL=$((FAIL+1))
      else
        P="$W/proj"
        out="$(CLAUDE_PROJECT_DIR="$P" ITINERARY_INBOX="$W/srv-inbox.jsonl" bash "$II" < /dev/null 2>/dev/null)"; rc=$?
        printf '%s\n' "$out" > "$W/e2e"
        # Whole packets may need a second chat message; the first is never shortened to fit.
        rest="$(CLAUDE_PROJECT_DIR="$P" ITINERARY_INBOX="$W/srv-inbox.jsonl" bash "$II" < /dev/null 2>/dev/null)"
        [[ -z "$rest" ]] || printf '%s\n' "$rest" >> "$W/e2e"
        check "end to end: the hook attaches the Ask and the Brief the server queued (valid JSON, both elements' ids)" \
              $([[ $rc -eq 0 ]] && rpy "$W/h.py" check "$W/e2e" "Why a separate list?" "Expired items should be removable" "Likely missing" && echo 0 || echo 1)
        check "end to end: both handoffs attempted, receipt still unconfirmed" $([[ "$(rpy "$W/h.py" count "$W/srv-inbox.jsonl")" == "2 0" ]] && echo 0 || echo 1)
      fi
    else
      echo "  SKIP  composer/server tests need itinerary/demo (pipeline repo only) — 33 checks skipped"; SKIP=$((SKIP+33))
    fi
    rm -rf "$W"
  else
    echo "  SKIP  itinerary/actions.py or a working Python 3 not available — inbox/actions checks skipped"; SKIP=$((SKIP+12))
  fi
fi

# change-guard.sh: PreToolUse GATE while a change loop runs (specs/changes/active.json; itinerary/CHANGE-LOOP.md).
# Main thread and subagents alike; no active.json => no-op; fails closed when active and the helper cannot run.
if [[ -f "$HOOKS_DIR/change-guard.sh" ]] && [[ -z "${TEST_FILTER:-}" || "change-guard" =~ $TEST_FILTER ]]; then
  echo "change-guard.sh (frozen paths and check files are read-only while a change loop runs)"
  if bash "$HOOKS_DIR/run-python.sh" --probe >/dev/null 2>&1; then
    CG=change-guard.sh
    setup_change() { mkdir -p specs/changes; printf '%s' '{"change":"demo-1","frozen":["src/core.py","vendor/"],"checks":["tests/test_core.py"]}' > specs/changes/active.json; }
    setup_change_win() { setup_change; setup_winroot; }
    setup_change_bad() { mkdir -p specs/changes; printf 'not json' > specs/changes/active.json; }
    setup_change_nohelper() { setup_change; mkdir -p hk; cp "$HOOKS_DIR"/*.sh hk/; export HOOKS_RUN_DIR="$PWD/hk"; }
    cgb() { printf '{"tool_name":"Bash","tool_input":{"command":%s}}' "$(printf '%s' "$1" | jq -Rs .)"; }
    cge() { printf '{"tool_name":"%s","tool_input":{"file_path":"%s"}}' "$1" "$2"; }
    assert "change-guard: no active change → frozen edit allowed (no-op)" $CG "$(cge Edit src/core.py)" allow
    assert "change-guard: Edit frozen file DENIED"            $CG "$(cge Edit src/core.py)" deny setup_change
    assert "change-guard: Write check file DENIED"            $CG "$(cge Write tests/test_core.py)" deny setup_change
    assert "change-guard: absolute path DENIED"               $CG "$(cge MultiEdit @ROOT@/src/core.py)" deny setup_change
    assert "change-guard: Windows path DENIED"                $CG '{"tool_name":"Edit","tool_input":{"file_path":"@WIN@\\src\\core.py"}}' deny setup_change_win
    assert "change-guard: inside a frozen folder DENIED"      $CG "$(cge Write vendor/lib/a.js)" deny setup_change
    assert "change-guard: NotebookEdit frozen DENIED"         $CG '{"tool_name":"NotebookEdit","tool_input":{"notebook_path":"src/core.py"}}' deny setup_change
    assert "change-guard: Edit change record DENIED"          $CG "$(cge Edit specs/changes/demo-1/scope.json)" deny setup_change
    assert "change-guard: Edit other file allowed"            $CG "$(cge Edit src/other.py)" allow setup_change
    assert "change-guard: Bash redirect into frozen DENIED"   $CG "$(cgb 'echo x > src/core.py')" deny setup_change
    assert "change-guard: Bash sed -i on check DENIED"        $CG "$(cgb 'sed -i s/a/b/ tests/test_core.py')" deny setup_change
    assert "change-guard: Bash rm -rf folder with check DENIED" $CG "$(cgb 'rm -rf tests')" deny setup_change
    assert "change-guard: Bash git checkout frozen DENIED"    $CG "$(cgb 'git checkout -- src/core.py')" deny setup_change
    assert "change-guard: Bash inline python write DENIED"    $CG "$(cgb "python -c \"open('src/core.py','w')\"")" deny setup_change
    assert "change-guard: Bash bash -c redirect DENIED"       $CG "$(cgb 'bash -c "echo x > vendor/a.js"')" deny setup_change
    assert "change-guard: Bash rm active.json DENIED"         $CG "$(cgb 'rm specs/changes/active.json')" deny setup_change
    assert "change-guard: Bash running the check allowed"     $CG "$(cgb 'python -m pytest tests/test_core.py -q')" allow setup_change
    assert "change-guard: Bash reading frozen allowed"        $CG "$(cgb 'cat src/core.py | head -5')" allow setup_change
    assert "change-guard: Bash copying FROM frozen allowed"   $CG "$(cgb 'cp src/core.py /tmp/backup')" allow setup_change
    assert "change-guard: Bash progress CLI allowed"          $CG "$(cgb 'python itinerary/changes.py progress demo-1 --step 1 --turn 1 --check t=pass --diff-lines 3 --diff-files 1 --touched src/core.py')" allow setup_change
    assert "change-guard: malformed active.json → DENIED (fail closed)" $CG "$(cge Edit src/other.py)" deny setup_change_bad
    assert_rc "change-guard: helper missing → exit 2 (fail closed)" $CG "$(cge Edit src/other.py)" 2 setup_change_nohelper
  else
    echo "  SKIP  no working Python 3 — change-guard checks skipped"; SKIP=$((SKIP+22))
  fi
fi

echo
echo "RESULT: $PASS passed, $FAIL failed, $SKIP skipped"
[[ $FAIL -eq 0 ]]
