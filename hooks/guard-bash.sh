#!/usr/bin/env bash
# guard-bash.sh — PreToolUse (Bash). GATE for SUBAGENTS only (payload `agent_type` present; the
# main-thread orchestrator is never judged here). Two rules:
#
#  1. PROTECTED CONTROL FILES. Deny commands that name the pipeline's control files together
#     with a write-ish operation (redirect, tee, cp/mv/rm/ln …, sed -i, git checkout/restore,
#     inline python/node code …). Same list restrict-writes.sh protects for Write/Edit — without
#     this a subagent could `echo walking-skeleton > specs/.pipeline-state/current-stage` and
#     open the code gate through the shell.
#
#  2. READ-ONLY REVIEWERS. code-reviewer / security-reviewer may only run read-only git
#     inspection (diff/log/show/…). Their agent frontmatter grants bare `Bash` — the docs do NOT
#     document specifiers like `Bash(git diff:*)` in a subagent `tools:` list — so this hook is
#     the only enforcement of read-only.
#
# HONEST SCOPE: a HEURISTIC over command text, not a sandbox (lib-shell.sh). It cannot see
# through variables (`d=.claude; rm -r $d/hooks`), `cd .claude && rm settings.json`, scripts that
# write internally, or symlinks. It catches the casual / accidental / prompt-injected form and
# leaves a loud denial; permission prompts and code review are the other layers.
# FAIL-CLOSED: internal error → exit 2.
set -euo pipefail
trap 'echo "guard-bash: could not load libs — failing CLOSED (exit 2)." >&2; exit 2' EXIT
HL_DIR="${BASH_SOURCE[0]%/*}"; [[ "$HL_DIR" == "${BASH_SOURCE[0]}" ]] && HL_DIR="."
. "$HL_DIR/lib-path.sh"
. "$HL_DIR/lib-shell.sh"
hl_guard guard-bash

# lower-cased, slash-normalized; deliberately NOT end-anchored so `python -c "open('.claude/settings.json','w')"` matches
PROT_RE='(specs/\.pipeline-state|\.claude/(hooks|agents|\.state)|\.claude/settings[a-z0-9._-]*\.json|specs/product-map/approvals\.yaml)'
REVIEWER_GIT=" diff log show status blame ls-files rev-parse cat-file rev-list shortlog describe merge-base grep name-rev show-ref ls-tree diff-tree "
REVIEWER_FILTERS=" head tail wc sort uniq cut tr nl "
GB_REASON=""

gb_seg() {   # $1 = raw segment, HL_T tokenized; $2 = agent
  local seg="$1" agent="$2" c name j t stripped
  hl_seg_writes_to "$seg" "$PROT_RE" && { GB_REASON="writes to a pipeline control file (markers, hooks, settings, agents, approvals ledger)"; return 0; }
  case "$agent" in
    code-reviewer|security-reviewer)
      hl_cmd_index; c=$HL_CMD_I
      [[ $c -ge $HL_N ]] && return 1
      name=$(hl_cmd_name "$c")
      # any redirect other than to /dev/null or fd-dups is a write
      stripped="${seg//2>&1/}"; stripped="${stripped//&>\/dev\/null/}"; stripped="${stripped//>\/dev\/null/}"; stripped="${stripped//>&2/}"
      if [[ "$stripped" == *">"* ]]; then GB_REASON="reviewers are read-only; output redirection is not allowed"; return 0; fi
      if [[ "$name" == "git" ]]; then
        hl_git_sub "$c"
        if [[ "$REVIEWER_GIT" != *" $HL_GIT_SUB "* ]]; then GB_REASON="reviewers may only run read-only git inspection (diff/log/show/…), not 'git $HL_GIT_SUB'"; return 0; fi
        j=$((HL_GIT_SUBI+1))
        while [[ $j -lt $HL_N ]]; do
          t="${HL_T[$j]}"; j=$((j+1))
          case "$t" in --output|--output=*|--ext-diff|--textconv|-O*|--open-files-in-pager*) GB_REASON="reviewers may not use git option $t"; return 0 ;; esac
        done
        return 1
      fi
      if [[ "$REVIEWER_FILTERS" == *" $name "* ]]; then return 1; fi
      GB_REASON="reviewers' Bash is limited to read-only git inspection (diff/log/show/…); '$name' is not allowed — use the Read/Grep/Glob tools"
      return 0 ;;
  esac
  return 1
}

gb_check() {   # $1 = command, $2 = agent, $3 = depth
  local cmd="$1" agent="$2" depth="$3" i n c sub
  local -a S=()
  hl_split "$cmd"; n=$HL_NSEG
  for ((i=0; i<n; i++)); do S[$i]="${HL_SEG[$i]}"; done
  for ((i=0; i<n; i++)); do
    hl_tokenize "${S[$i]}"
    [[ $HL_N -eq 0 ]] && continue
    gb_seg "${S[$i]}" "$agent" && return 0
    if [[ $depth -lt 3 ]]; then
      hl_cmd_index; c=$HL_CMD_I
      while IFS= read -r sub; do
        [[ -z "$sub" ]] && continue
        gb_check "$sub" "$agent" $((depth+1)) && return 0
      done < <(hl_inline_cmds "$c")
    fi
  done
  return 1
}

hl_read_input
agent=$(hl_get_agent)
[[ -z "$agent" ]] && hl_allow          # main thread / orchestrator: not judged here

cmd=$(hl_get_command)
if [[ -z "$cmd" ]]; then
  # cannot read the command inside a subagent → fail closed if the payload names a control file
  if printf '%s' "$HL_INPUT" | grep -Eiq -- '(\.pipeline-state|\.claude/(hooks|agents|settings)|approvals\.yaml)'; then
    hl_deny "guard-bash: could not parse the command and the payload names a pipeline control file (failing closed)."
  fi
  hl_allow
fi

if gb_check "$cmd" "$agent" 0; then
  hl_deny "guard-bash: agent $agent — $GB_REASON. Only the main-thread orchestrator edits those; raise it instead. (Heuristic guard, not a sandbox.)"
fi
hl_allow
