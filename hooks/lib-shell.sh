#!/usr/bin/env bash
# lib-shell.sh — SOURCED by the two Bash gates (no-bypass-hooks.sh, guard-bash.sh). A small,
# quote-aware command splitter/tokenizer plus a "does this segment WRITE to <protected path>"
# heuristic.
#
# HONEST SCOPE: this is a HEURISTIC over command TEXT, not a sandbox. It cannot see through
# variables (`d=.claude; rm -r $d/hooks`), scripts that do the write internally (`node x.js`),
# symlinks, or encodings. It exists to stop the casual / accidental / prompt-injected form of
# the action and to leave a loud, auditable denial — the hard boundary for application code is
# the Write/Edit gates; the hard boundary for the OS is not this repo's job.
# Bash-3.2-safe (no ${x,,}, no negative indices, no mapfile).

HL_SEG=(); HL_NSEG=0    # segments of the last hl_split
HL_T=();   HL_N=0       # tokens of the last hl_tokenize (quotes removed)

# Split on ; & && | || newline ( ) ` outside quotes. `&` right after/before > or < is a
# redirect (2>&1, &>f), not a separator.
hl_split() {
  local s="$1" i=0 c n=${#1} q="" cur="" prev="" next=""
  HL_SEG=(); HL_NSEG=0
  while [[ $i -lt $n ]]; do
    c="${s:$i:1}"
    if [[ -n "$q" ]]; then
      cur="$cur$c"
      if [[ "$q" == "'" ]]; then
        [[ "$c" == "'" ]] && q=""
      elif [[ "$c" == "\\" ]]; then
        i=$((i+1)); cur="$cur${s:$i:1}"
      elif [[ "$c" == '"' ]]; then
        q=""
      fi
      i=$((i+1)); prev="$c"; continue
    fi
    case "$c" in
      "\\") cur="$cur$c"; i=$((i+1)); cur="$cur${s:$i:1}" ;;
      "'"|'"') q="$c"; cur="$cur$c" ;;
      ";"|"|"|$'\n'|"("|")"|'`') HL_SEG[$HL_NSEG]="$cur"; HL_NSEG=$((HL_NSEG+1)); cur="" ;;
      "&")
        next="${s:$((i+1)):1}"
        if [[ "$prev" == ">" || "$prev" == "<" || "$next" == ">" ]]; then cur="$cur$c"
        else HL_SEG[$HL_NSEG]="$cur"; HL_NSEG=$((HL_NSEG+1)); cur=""; fi ;;
      *) cur="$cur$c" ;;
    esac
    prev="$c"; i=$((i+1))
  done
  HL_SEG[$HL_NSEG]="$cur"; HL_NSEG=$((HL_NSEG+1))
}

# Whitespace tokenizer that removes quotes (a quoted message stays ONE token, so a `-n` inside
# `-m "fix -n handling"` is never mistaken for a flag).
hl_tokenize() {
  local s="$1" i=0 c n=${#1} q="" tok="" have=0
  HL_T=(); HL_N=0
  while [[ $i -lt $n ]]; do
    c="${s:$i:1}"
    if [[ -n "$q" ]]; then
      if [[ "$q" == "'" ]]; then
        if [[ "$c" == "'" ]]; then q=""; else tok="$tok$c"; fi
      elif [[ "$c" == "\\" ]]; then
        i=$((i+1)); tok="$tok${s:$i:1}"
      elif [[ "$c" == '"' ]]; then q=""
      else tok="$tok$c"; fi
      i=$((i+1)); continue
    fi
    case "$c" in
      "\\") i=$((i+1)); tok="$tok${s:$i:1}"; have=1 ;;
      "'"|'"') q="$c"; have=1 ;;
      " "|$'\t'|$'\n'|$'\r')
        if [[ $have -eq 1 ]]; then HL_T[$HL_N]="$tok"; HL_N=$((HL_N+1)); tok=""; have=0; fi ;;
      *) tok="$tok$c"; have=1 ;;
    esac
    i=$((i+1))
  done
  if [[ $have -eq 1 ]]; then HL_T[$HL_N]="$tok"; HL_N=$((HL_N+1)); fi
}

# Normalize a token/path for matching: forward slashes, lowercase, no leading ./
hl_pnorm() {
  local p="${1//\\//}"
  p=$(printf '%s' "$p" | tr '[:upper:]' '[:lower:]')
  while [[ "$p" == ./* ]]; do p="${p#./}"; done
  printf '%s' "$p"
}

# Index of the command word in HL_T after leading VAR=val assignments and transparent wrappers.
# Sets HL_CMD_I (== HL_N if none) and HL_ASSIGN (space-joined assignments seen).
hl_cmd_index() {
  local i=0 t base
  HL_ASSIGN=""
  while [[ $i -lt $HL_N ]]; do
    t="${HL_T[$i]}"
    if [[ "$t" =~ ^[A-Za-z_][A-Za-z0-9_]*= ]]; then HL_ASSIGN="$HL_ASSIGN $t"; i=$((i+1)); continue; fi
    base="${t##*/}"
    case "$base" in
      '{'|'}'|'!'|if|then|else|elif|do|while|until|time|command|builtin|exec|nohup|nice|sudo|env|stdbuf)
        i=$((i+1))
        # wrapper options (env -i, sudo -E, env -u NAME …): skip dash-words; -u/-g take a value
        while [[ $i -lt $HL_N && "${HL_T[$i]}" == -* ]]; do
          case "${HL_T[$i]}" in -u|-g|-C|-n) i=$((i+1)) ;; esac
          i=$((i+1))
        done
        continue ;;
    esac
    break
  done
  HL_CMD_I=$i
}

# Command base name, lowercased, .exe stripped.
hl_cmd_name() {
  local t="${HL_T[$1]}"
  t="${t##*/}"; t="${t##*\\}"
  t=$(printf '%s' "$t" | tr '[:upper:]' '[:lower:]'); t="${t%.exe}"
  printf '%s' "$t"
}

# hl_seg_writes_to <raw-segment> <regex>: 0 if the segment (already tokenized into HL_T) looks
# like it WRITES to / deletes / moves / chmods a path matching <regex> (matched on the
# lowercased, slash-normalized token). Reads (cat, grep, ls, git diff ...) are not matches.
hl_seg_writes_to() {
  local raw="$1" re="$2" i j c name rest tgt tn t prev="" last="" haveflag=0 sub rx sq="'" dq='"' whole=""
  # 1. redirections: `> p`, `>> p`, `>| p`, `&> p`, `2> p` -- the TARGET must match
  rx=">>?[|&]?[[:space:]]*[${sq}${dq}]?([^[:space:]${sq}${dq}<>|&;]+)"
  rest=$(hl_pnorm "$raw")
  while [[ "$rest" =~ $rx ]]; do
    tgt="${BASH_REMATCH[1]}"; whole="${BASH_REMATCH[0]}"   # saved: the next =~ clobbers BASH_REMATCH
    [[ "$tgt" =~ $re ]] && return 0
    rest="${rest#*"$whole"}"
  done
  hl_cmd_index
  c=$HL_CMD_I
  [[ $c -ge $HL_N ]] && return 1
  name=$(hl_cmd_name "$c")
  # 2. command-specific. Arguments are scanned once; `last` remembers a matching argument.
  i=$((c+1))
  while [[ $i -lt $HL_N ]]; do
    t="${HL_T[$i]}"; tn=$(hl_pnorm "$t")
    case "$name" in
      tee|rm|unlink|rmdir|mv|truncate|shred|touch|chmod|chown|chattr|mkdir)
        [[ "$tn" =~ $re ]] && return 0 ;;
      dd)
        [[ "$tn" == of=* && "${tn#of=}" =~ $re ]] && return 0 ;;
      cp|install|rsync|scp|ln)
        # only the DESTINATION counts (copying FROM a protected path is a read)
        if [[ "$tn" =~ $re ]]; then
          last="$tn"
          [[ "$prev" == -t || "$prev" == --target-directory || "$tn" == --target-directory=* ]] && return 0
        fi ;;
      sed|perl|ruby|awk|gawk|sd)
        if [[ "$t" =~ ^-[A-Za-z]*i || "$t" == --in-place* || "$t" == inplace ]]; then haveflag=1; fi
        [[ "$tn" =~ $re ]] && last="$tn" ;;
      curl|wget)
        case "$t" in -o|-O|--output|--output-document|-o*|--output=*|--output-document=*) haveflag=1 ;; esac
        [[ "$tn" =~ $re ]] && last="$tn" ;;
      find)
        case "$t" in -delete|-exec|-execdir|-ok|-fprint|-fprintf|-fls) haveflag=1 ;; esac
        [[ "$tn" =~ $re ]] && last="$tn" ;;
      python|python2|python3|py|node|nodejs|deno|bun|php|pwsh|powershell|cmd|osascript)
        # inline code (-c/-e/-Command ...) can write anything; naming the protected path in an
        # argument (the code string or a path) is treated as a write attempt
        [[ "$tn" =~ $re ]] && return 0 ;;
      git)
        # working-tree-modifying subcommand + a path argument naming the protected path
        if [[ "$tn" =~ $re ]]; then
          j=$((c+1))
          while [[ $j -lt $i ]]; do
            case "${HL_T[$j]}" in
              checkout|restore|reset|stash|clean|rm|mv|apply|am|cherry-pick|revert|merge|rebase|pull|switch|update-index|sparse-checkout) return 0 ;;
            esac
            j=$((j+1))
          done
        fi ;;
    esac
    prev="$t"; i=$((i+1))
  done
  case "$name" in
    cp|install|rsync|scp|ln) [[ -n "$last" && "$last" == "$(hl_pnorm "${HL_T[$((HL_N-1))]}")" ]] && return 0 ;;
    sed|perl|ruby|awk|gawk|sd|curl|wget|find) [[ $haveflag -eq 1 && -n "$last" ]] && return 0 ;;
  esac
  return 1
}

# hl_git_sub <cmd-index>: HL_T[<cmd-index>] is `git`. Skips git's GLOBAL options (-c k=v, -C dir,
# --git-dir=…, --no-pager …) and sets HL_GIT_SUB (the subcommand, "" if none) and HL_GIT_SUBI
# (its index). Sets HL_GIT_HOOKSPATH=1 when a global option smuggles in core.hooksPath.
hl_git_sub() {
  local j=$(($1+1)) t lt
  HL_GIT_SUB=""; HL_GIT_SUBI=$HL_N; HL_GIT_HOOKSPATH=0
  while [[ $j -lt $HL_N ]]; do
    t="${HL_T[$j]}"; lt=$(printf '%s' "$t" | tr '[:upper:]' '[:lower:]')
    case "$t" in
      -c)
        j=$((j+1)); lt=$(printf '%s' "${HL_T[$j]:-}" | tr '[:upper:]' '[:lower:]')
        [[ "$lt" == core.hookspath* ]] && HL_GIT_HOOKSPATH=1
        j=$((j+1)); continue ;;
      -C|--git-dir|--work-tree|--namespace|--exec-path|--super-prefix|--config-env) j=$((j+2)); continue ;;
      -*) [[ "$lt" == *core.hookspath* ]] && HL_GIT_HOOKSPATH=1; j=$((j+1)); continue ;;
    esac
    HL_GIT_SUB="$t"; HL_GIT_SUBI=$j
    return 0
  done
  return 0
}

# hl_inline_cmds <cmd-index>: shell/pwsh interpreters whose `-c <string>` (or cmd /c) argument is itself a
# command line. Prints the argument string(s) to recurse into, one per line (empty if none).
hl_inline_cmds() {
  local c="$1" name i t
  [[ $c -ge $HL_N ]] && return 0
  name=$(hl_cmd_name "$c")
  case "$name" in
    bash|sh|zsh|dash|ksh|ash)
      i=$((c+1))
      while [[ $i -lt $HL_N ]]; do
        t="${HL_T[$i]}"
        if [[ "$t" == -c || "$t" =~ ^-[A-Za-z]*c$ ]]; then printf '%s\n' "${HL_T[$((i+1))]:-}"; return 0; fi
        i=$((i+1))
      done ;;
    eval) i=$((c+1)); t=""; while [[ $i -lt $HL_N ]]; do t="$t ${HL_T[$i]}"; i=$((i+1)); done; printf '%s\n' "$t" ;;
    pwsh|powershell)
      i=$((c+1))
      while [[ $i -lt $HL_N ]]; do
        t=$(printf '%s' "${HL_T[$i]}" | tr '[:upper:]' '[:lower:]')
        if [[ "$t" == -c || "$t" == -command || "$t" == -commandwithargs ]]; then printf '%s\n' "${HL_T[$((i+1))]:-}"; return 0; fi
        i=$((i+1))
      done ;;
    cmd)
      i=$((c+1))
      while [[ $i -lt $HL_N ]]; do
        t=$(printf '%s' "${HL_T[$i]}" | tr '[:upper:]' '[:lower:]')
        if [[ "$t" == "/c" || "$t" == "/k" ]]; then
          t=""; i=$((i+1)); while [[ $i -lt $HL_N ]]; do t="$t ${HL_T[$i]}"; i=$((i+1)); done
          printf '%s\n' "$t"; return 0
        fi
        i=$((i+1))
      done ;;
  esac
  return 0
}
