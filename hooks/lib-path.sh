#!/usr/bin/env bash
# lib-path.sh — SOURCED by the hooks (never executed). Shared plumbing so the gates agree
# on three things the individual hooks used to each get slightly wrong:
#   1. FAIL-CLOSED crash handling (hl_guard): a hook that dies with exit 1/127/… is a
#      NON-BLOCKING error to Claude Code — the tool call proceeds. So every GATE hook arms
#      an EXIT trap: if it ends without a deliberate hl_allow/hl_deny, it exits 2 (block).
#   2. Payload parsing that works WITHOUT jq (grep fallback) and JSON output that needs no jq.
#   3. Path normalization: backslashes→slashes, drive-letter forms (C:/x, /c/x, /cygdrive/c/x,
#      /mnt/c/x), ./ and ../ collapsed, project-root prefix stripped. Exemptions are matched
#      against the REPO-RELATIVE result, so `src/components/input/x.ts` is not `input/`.
#
# Bash-3.2-safe on purpose (macOS /bin/bash): no ${x,,}, no negative indices, no mapfile.

HL_NAME="hook"
HL_DONE=0
HL_INPUT=""
HL_REL=""        # repo-relative canonical path (set by hl_rel)
HL_ROOT_RAW=""   # project root, forward slashes, usable for file tests (set by hl_init_root)

hl_on_exit() {
  local rc=$?
  if [[ $HL_DONE -ne 1 ]]; then
    echo "$HL_NAME: internal error (exit $rc) — failing CLOSED (exit 2). The gate could not reach a decision; fix the hook (bash hooks/test-hooks.sh) before retrying." >&2
    exit 2
  fi
}
# Arm after `set -euo pipefail`. GATE hooks: anything unexpected → exit 2 (block).
hl_guard() { HL_NAME="$1"; HL_DONE=0; trap hl_on_exit EXIT; }

# GUARDRAIL hooks (restrict-reads): a crash must not be a silent non-0/2 exit. Choose to stay
# permissive (exit 0) but SAY SO via systemMessage so the operator sees isolation was skipped.
hl_on_exit_open() {
  local rc=$?
  if [[ $HL_DONE -ne 1 ]]; then
    printf '{"systemMessage":"%s: internal error (exit %s) — this guardrail did NOT run for this call (failing open by design; it is not a hard boundary)."}\n' "$HL_NAME" "$rc"
    exit 0
  fi
}
hl_guard_open() { HL_NAME="$1"; HL_DONE=0; trap hl_on_exit_open EXIT; }

hl_allow() { HL_DONE=1; exit 0; }

hl_json_escape() {
  local s="$1"
  s=${s//\\/\\\\}; s=${s//\"/\\\"}; s=${s//$'\n'/\\n}; s=${s//$'\r'/\\r}; s=${s//$'\t'/\\t}
  # other control chars would make the JSON invalid → a malformed-JSON deny is NON-blocking
  printf '%s' "$s" | tr -d '\001-\010\013\014\016-\037'
}

# Deny via documented JSON (exit 0). Pure bash: works with jq missing.
hl_deny() {
  local r; r=$(hl_json_escape "$1")
  printf '{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"deny","permissionDecisionReason":"%s"}}\n' "$r"
  HL_DONE=1
  exit 0
}

hl_read_input() { HL_INPUT=$(cat) || HL_INPUT=""; }

# hl_json_get '<jq filter>' <key> [<key2>] — jq when it works; ONLY if jq itself fails
# (missing/broken/garbage payload) fall back to a grep of the raw payload. We deliberately do
# not fall back when jq succeeded with an empty result: that would let text inside a file's
# CONTENT (e.g. a literal "agent_type") be mistaken for a payload field.
hl_json_get() {
  local filter="$1" k v=""
  if v=$(jq -r "$filter" <<< "$HL_INPUT" 2>/dev/null); then
    printf '%s' "${v//$'\r'/}"
    return 0
  fi
  v=""
  for k in "${@:2}"; do
    v=$(printf '%s' "$HL_INPUT" | grep -oE "\"$k\"[[:space:]]*:[[:space:]]*\"([^\"\\\\]|\\\\.)*\"" 2>/dev/null | head -1 | sed -E 's/^[^:]*:[[:space:]]*"(.*)"$/\1/') || v=""
    [[ -n "$v" ]] && break
  done
  v=${v//\\\\/$'\x01'}; v=${v//\\\"/\"}; v=${v//\\\//\/}; v=${v//\\n/$'\n'}; v=${v//\\t/$'\t'}; v=${v//$'\x01'/\\}
  printf '%s' "${v//$'\r'/}"
}

# Write target. NotebookEdit carries `notebook_path`, not `file_path` (the `Write|Edit`
# matcher is an unanchored regex and also matches NotebookEdit/MultiEdit).
hl_get_path()  { hl_json_get '.tool_input.file_path // .tool_input.notebook_path // empty' file_path notebook_path; }
# Present ONLY inside a subagent (absent on main-thread/orchestrator calls).
hl_get_agent() { hl_json_get '.agent_type // empty' agent_type; }
hl_get_command() { hl_json_get '.tool_input.command // empty' command; }

# ---- path normalization ---------------------------------------------------------------------
hl_lower() { printf '%s' "$1" | tr '[:upper:]' '[:lower:]'; }

# canonical slash form; drive letters → /c/… (lowercase drive); duplicate slashes collapsed
hl_canon() {
  local p="${1//\\//}" d
  p=${p//$'\r'/}
  if [[ "$p" =~ ^([A-Za-z]):(/.*)?$ ]]; then
    d=$(hl_lower "${BASH_REMATCH[1]}"); p="/$d${BASH_REMATCH[2]}"
  elif [[ "$p" =~ ^/(cygdrive|mnt)/([A-Za-z])(/.*)?$ ]]; then
    d=$(hl_lower "${BASH_REMATCH[2]}"); p="/$d${BASH_REMATCH[3]}"
  fi
  while [[ "$p" == *//* ]]; do p=${p//\/\//\/}; done
  printf '%s' "$p"
}

# resolve . and .. lexically (no symlink resolution — documented limitation)
hl_collapse() {
  local p="$1" lead="" rest seg st=""
  [[ "$p" == /* ]] && lead="/"
  rest="$p/"
  while [[ -n "$rest" ]]; do
    seg=${rest%%/*}; rest=${rest#*/}
    case "$seg" in
      ""|.) ;;
      ..) if [[ -n "$st" && "${st##*/}" != ".." ]]; then st=${st%/*}; elif [[ -z "$lead" ]]; then st="$st/.."; fi ;;
      *) st="$st/$seg" ;;
    esac
  done
  if [[ -n "$lead" ]]; then printf '%s' "${st:-/}"; else printf '%s' "${st#/}"; fi
}

HL_ROOTS=""      # newline-separated canonical roots (project dir, cwd, cwd in Windows form)
HL_PWD=""
hl_init_root() {
  local r="${CLAUDE_PROJECT_DIR:-}" w=""
  [[ -z "$r" ]] && r="$PWD"
  HL_ROOT_RAW="${r//\\//}"
  [[ "$HL_ROOT_RAW" != "/" ]] && HL_ROOT_RAW="${HL_ROOT_RAW%/}"
  HL_ROOTS=$(hl_canon "$r")
  HL_ROOTS="${HL_ROOTS%/}"
  HL_PWD=$(hl_canon "$PWD"); HL_PWD="${HL_PWD%/}"
  [[ "$HL_PWD" != "${HL_ROOTS}" ]] && HL_ROOTS="$HL_ROOTS"$'\n'"$HL_PWD"
  # msys/cygwin: $PWD may be /tmp/… while the harness/Claude hands us C:\… — add the Windows form
  if w=$(pwd -W 2>/dev/null); then
    w=$(hl_canon "$w"); w="${w%/}"
    if [[ -n "$w" && "$w" != "$HL_PWD" && "$w" != "${HL_ROOTS%%$'\n'*}" ]]; then HL_ROOTS="$HL_ROOTS"$'\n'"$w"; fi
  fi
  return 0   # a trailing false `&&` list must not make `set -e` treat init as failed
}

# hl_rel <path>: sets HL_REL. Returns 0 if the path is inside the project root (HL_REL is then
# repo-relative, e.g. `src/a.ts`), 1 if outside (HL_REL = canonical absolute path).
hl_rel() {
  local p lp lr root rest
  p=$(hl_canon "$1")
  [[ -z "$p" ]] && { HL_REL=""; return 1; }
  [[ "$p" != /* ]] && p="$HL_PWD/$p"
  p=$(hl_collapse "$p")
  lp=""
  [[ "$p" =~ ^/[a-z]/ ]] && lp=$(hl_lower "$p")   # drive-style path ⇒ Windows ⇒ case-insensitive
  while IFS= read -r root; do
    [[ -z "$root" ]] && continue
    if [[ "$p" == "$root" ]]; then HL_REL=""; return 0; fi
    if [[ "$p" == "$root"/* ]]; then HL_REL="${p#"$root"/}"; return 0; fi
    if [[ -n "$lp" ]]; then
      lr=$(hl_lower "$root")
      if [[ "$lp" == "$lr"/* ]]; then HL_REL="${p:$((${#root}+1))}"; return 0; fi
    fi
  done <<< "$HL_ROOTS"
  HL_REL="$p"
  return 1
}

# Paths the code-write gates never block: pipeline artifacts / tooling, NOT application code.
# Matched against the REPO-RELATIVE path, ONLY at the repo root — so `src/components/input/x.tsx`
# and `tests/specs/login.spec.ts` are application code, while `input/x.md` and `specs/f/x.md`
# are not. A path outside the project root never reaches here as "relative" (hl_rel returns 1)
# and is therefore never exempt.
hl_is_exempt() {
  case "$1" in
    specs/*|input/*|spikes/*|reports/*|product-map/*|PIPELINE_IMPROVEMENT_CRITIQUE/*) return 0 ;;
    .claude/*) return 0 ;;   # bootstrap writes here; subagents are fenced off by restrict-writes.sh
    CLAUDE.md|tech-stack.md|code-style.md|best-practices.md) return 0 ;;
  esac
  return 1
}

# ---- pipeline-state markers (specs/.pipeline-state/, NOT the protected .claude/) -----------------
hl_state_dir() { printf '%s' "$HL_ROOT_RAW/specs/.pipeline-state"; }
hl_marker() {   # trimmed content of a marker, empty if absent
  local f; f="$(hl_state_dir)/$1"
  [[ -f "$f" ]] && tr -d '[:space:]' < "$f" || true
}

# Stage 04.7 (walking skeleton) writes real, kept code BEFORE any slice-plan/step-spec exists.
# The orchestrator opens that window by writing the `walking-skeleton` marker. It is honoured
# only for the Coder (or the main thread): other subagents (spec-author, handoff-writer …)
# must not ride the open gate. Subagents cannot write the marker (restrict-writes/guard-bash).
hl_skeleton_open() {
  local a
  [[ "$(hl_marker current-stage)" == "walking-skeleton" ]] || return 1
  a=$(hl_get_agent)
  case "$a" in ""|coder|walking-skeleton) return 0 ;; esac
  return 1
}
