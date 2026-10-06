#!/usr/bin/env bash
# no-bypass-hooks.sh — PreToolUse (Bash). GATE: no command may skip or disable the project's git
# hooks. A bare grep over the command text got this wrong both ways (missed `git commit -m wip -n`,
# `HUSKY=0 git commit`, `rm .git/hooks/pre-commit`; blocked `grep -rn "--no-verify" docs/`), so
# the command is split into segments (; && || | & newline, $( ), quote-aware) and ONLY segments
# that actually run git — or set a hook-skipping env var, or delete hook files — are judged.
#
# HEURISTIC over command text, not a sandbox (see lib-shell.sh): it cannot see through variables,
# scripts that run git internally, or aliases. It stops the casual / accidental / injected form.
# FAIL-CLOSED: internal error → exit 2; unparseable payload → scan the raw payload.
set -euo pipefail
trap 'echo "no-bypass-hooks: could not load libs — failing CLOSED (exit 2)." >&2; exit 2' EXIT
HL_DIR="${BASH_SOURCE[0]%/*}"; [[ "$HL_DIR" == "${BASH_SOURCE[0]}" ]] && HL_DIR="."
. "$HL_DIR/lib-path.sh"
. "$HL_DIR/lib-shell.sh"
hl_guard no-bypass-hooks

BYPASS=""   # reason, set by nb_seg on a hit

# git subcommands that run hooks / accept the bypass flags
NB_GIT_SUBS=" commit push merge rebase pull cherry-pick revert am tag "
HOOKFILES_RE='(^|/)(\.git/hooks|\.husky)(/|$)'

nb_env_flag() {   # $1 = text holding assignments ("HUSKY=0 SKIP=lint")
  case " $1 " in
    *" HUSKY=0 "*|*" HUSKY_SKIP_HOOKS="*|*" SKIP="*|*" GIT_CONFIG_PARAMETERS="*)
      BYPASS="a hook-skipping environment variable (HUSKY=0 / HUSKY_SKIP_HOOKS / SKIP= / GIT_CONFIG_PARAMETERS)"; return 0 ;;
  esac
  return 1
}

# commit's short flags: a cluster like -nv / -anm contains -n (= --no-verify). Value-taking letters
# (m F C c t) swallow the rest of the cluster / the next token, so `-m "fix -n"` is NOT a hit.
nb_commit_flags() {   # $1 = first token index after the subcommand
  local k=$1 t cl ch rest skip=0
  while [[ $k -lt $HL_N ]]; do
    t="${HL_T[$k]}"; k=$((k+1))
    if [[ $skip -eq 1 ]]; then skip=0; continue; fi
    [[ "$t" == "--" ]] && return 1
    case "$t" in
      --message|--file|--author|--date|--template|--reuse-message|--reedit-message|--fixup|--squash|--cleanup|--trailer|--pathspec-from-file) skip=1; continue ;;
      --*) continue ;;
      -?*)
        cl="${t#-}"
        while [[ -n "$cl" ]]; do
          ch="${cl:0:1}"; rest="${cl:1}"
          if [[ "$ch" == "n" ]]; then BYPASS="git commit -n (short for --no-verify)"; return 0; fi
          case "$ch" in
            m|F|C|c|t) [[ -z "$rest" ]] && skip=1; break ;;
            S|u) break ;;   # optional attached argument
          esac
          cl="$rest"
        done ;;
    esac
  done
  return 1
}

nb_seg() {   # HL_T/HL_N hold the tokenized segment
  local c name j t lt re="$HOOKFILES_RE" tn prev
  hl_cmd_index; c=$HL_CMD_I
  name=""; [[ $c -lt $HL_N ]] && name=$(hl_cmd_name "$c")

  # -- environment-variable bypass: `HUSKY=0 git commit`, `export HUSKY=0`, `env SKIP=x git …`
  case "$name" in
    export|declare|typeset|readonly|set|setx|setenv)
      j=$((c+1)); while [[ $j -lt $HL_N ]]; do nb_env_flag "${HL_T[$j]}" && return 0; j=$((j+1)); done ;;
  esac
  [[ $c -ge $HL_N ]] && nb_env_flag "$HL_ASSIGN" && return 0
  if [[ "$name" == '$env:'* ]]; then   # PowerShell: $env:HUSKY=0
    t=$(printf '%s' "${HL_T[$c]}" | tr '[:lower:]' '[:upper:]'); t="${t#\$ENV:}"
    nb_env_flag "$t" && return 0
  fi

  # -- git: bypass flags / hooksPath
  if [[ "$name" == "git" ]]; then
    nb_env_flag "$HL_ASSIGN" && return 0
    hl_git_sub "$c"
    if [[ $HL_GIT_HOOKSPATH -eq 1 ]]; then BYPASS="git -c core.hooksPath=… (disables hooks)"; return 0; fi
    j=$((HL_GIT_SUBI+1))
    case "$HL_GIT_SUB" in
      config)
        while [[ $j -lt $HL_N ]]; do
          lt=$(printf '%s' "${HL_T[$j]}" | tr '[:upper:]' '[:lower:]')
          [[ "$lt" == *core.hookspath* ]] && { BYPASS="git config core.hooksPath (disables hooks)"; return 0; }
          j=$((j+1))
        done ;;
      rm|mv)
        : ;;   # handled by the hook-file deletion check below
    esac
    if [[ "$NB_GIT_SUBS" == *" $HL_GIT_SUB "* ]]; then
      while [[ $j -lt $HL_N ]]; do
        t="${HL_T[$j]}"; j=$((j+1))
        [[ "$t" == "--" ]] && break
        case "$t" in
          --no-hooks|--no-verify|--no-gpg-sign) BYPASS="git $HL_GIT_SUB $t"; return 0 ;;
          --no-v*) [[ ${#t} -ge 6 && "--no-verify" == "$t"* ]] && { BYPASS="git $HL_GIT_SUB $t (abbreviated --no-verify)"; return 0; } ;;
          --no-g*) [[ ${#t} -ge 6 && "--no-gpg-sign" == "$t"* ]] && { BYPASS="git $HL_GIT_SUB $t (abbreviated --no-gpg-sign)"; return 0; } ;;
        esac
      done
      [[ "$HL_GIT_SUB" == "commit" ]] && nb_commit_flags $((HL_GIT_SUBI+1)) && return 0
    fi
  fi

  # -- deleting / moving / truncating hook files (.git/hooks/*, .husky/*)
  j=$((c+1))
  case "$name" in
    rm|unlink|rmdir|mv|truncate|shred|del|erase|rd|remove-item|ri|move-item|mi|rename-item|rni)
      while [[ $j -lt $HL_N ]]; do
        tn=$(hl_pnorm "${HL_T[$j]}"); [[ "$tn" =~ $re ]] && { BYPASS="removing/moving git hook files ($name ${HL_T[$j]})"; return 0; }
        j=$((j+1))
      done ;;
    find)
      t=" ${HL_T[*]:-} "
      if [[ "$t" == *" -delete "* ]]; then
        while [[ $j -lt $HL_N ]]; do tn=$(hl_pnorm "${HL_T[$j]}"); [[ "$tn" =~ $re ]] && { BYPASS="find -delete over git hook files"; return 0; }; j=$((j+1)); done
      fi ;;
    git)
      if [[ "$HL_GIT_SUB" == "rm" || "$HL_GIT_SUB" == "mv" || "$HL_GIT_SUB" == "clean" ]]; then
        j=$((HL_GIT_SUBI+1))
        while [[ $j -lt $HL_N ]]; do tn=$(hl_pnorm "${HL_T[$j]}"); [[ "$tn" =~ $re ]] && { BYPASS="git $HL_GIT_SUB on git hook files"; return 0; }; j=$((j+1)); done
      fi ;;
    ":"|true|">"*)
      # `: > .husky/pre-commit` / `> .git/hooks/x` truncates the hook to empty
      j=$c
      while [[ $j -lt $HL_N ]]; do
        t="${HL_T[$j]}"; tn=$(hl_pnorm "${t#>}")
        prev=""; [[ $j -gt 0 ]] && prev="${HL_T[$((j-1))]}"
        if [[ "$tn" =~ $re && ( "$t" == ">"* && "$t" != ">>"* || "$prev" == ">" ) ]]; then
          BYPASS="truncating git hook files"; return 0
        fi
        j=$((j+1))
      done ;;
  esac
  return 1
}

# Judge a whole command line (recursing into `bash -c "…"` / eval / pwsh -Command, depth ≤ 3).
nb_check() {   # $1 = command text, $2 = depth
  local cmd="$1" depth="$2" i n sub s c
  local -a S=()
  hl_split "$cmd"
  n=$HL_NSEG
  for ((i=0; i<n; i++)); do S[$i]="${HL_SEG[$i]}"; done
  for ((i=0; i<n; i++)); do
    hl_tokenize "${S[$i]}"
    [[ $HL_N -eq 0 ]] && continue
    nb_seg && return 0
    if [[ $depth -lt 3 ]]; then
      hl_cmd_index; c=$HL_CMD_I
      while IFS= read -r sub; do
        [[ -z "$sub" ]] && continue
        nb_check "$sub" $((depth+1)) && return 0
      done < <(hl_inline_cmds "$c")
    fi
  done
  return 1
}

hl_read_input
cmd=$(hl_get_command)

if [[ -z "$cmd" ]]; then
  # F3 (fail CLOSED): jq (or the grep fallback) gave us no command — never wave it through.
  # Scan the RAW payload for the bypass vocabulary; a clean payload still passes.
  if printf '%s' "$HL_INPUT" | grep -Eiq -- '(--no-verify|--no-gpg-sign|--no-hooks|core\.hookspath|HUSKY=0|HUSKY_SKIP_HOOKS|[^A-Za-z_]SKIP=|\.git/hooks|\.husky)'; then
    hl_deny "Hook-bypass vocabulary found in a payload this hook could not parse (failing closed). Fix the underlying issue instead of bypassing hooks."
  fi
  hl_allow
fi

if nb_check "$cmd" 0; then
  hl_deny "Hook bypass is not allowed: $BYPASS. Fix the underlying issue (failing test, lint error, signing config) instead of skipping the hooks."
fi
hl_allow
