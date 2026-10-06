#!/usr/bin/env bash
# preflight-check.sh — verify the host has the command-line tools the pipeline's
# hooks and orchestrator depend on, BEFORE any hook fires and faceplants.
#
# Deliberately dependency-free: pure bash + `command -v`, NO jq, NO pipefail
# traps that could themselves abort confusingly. This is the one script that
# must run cleanly on a bare machine, so it makes no assumptions.
#
# Exit codes:
#   0 — all REQUIRED tools present (optional tools may still be missing; warned)
#   1 — at least one REQUIRED tool missing
#
# Required:  jq  (every gate hook parses its stdin payload with it; without it the hooks
#                 fall back to grepping the payload — degraded, hence "required"),
#            git (commits between stages, drift check).
# Required ONLY IF the product dimension is used (a product-map/ directory exists, or
#   PREFLIGHT_PRODUCT_MAP=1): a working Python 3 + PyYAML (product-map/validate-map.py).
# Optional:  python (validate-state.py — the SubagentStop state check; warned, never fatal
#                 otherwise), gh (Stage 10 critique issue; pipeline runs fine without).
#
# Python detection EXECUTES `-c` instead of trusting `command -v`: on Windows `python3` is often a
# Microsoft-Store stub that exists on PATH but runs nothing. Tries python3, python, `py -3`.

missing_required=""
missing_optional=""

have() { command -v "$1" >/dev/null 2>&1; }

have jq  || missing_required="$missing_required jq"
have git || missing_required="$missing_required git"
have gh  || missing_optional="$missing_optional gh"

PY=""
for cand in "python3" "python" "py -3"; do
  # shellcheck disable=SC2086
  if $cand -c 'import sys; sys.exit(0 if sys.version_info[0] >= 3 else 1)' </dev/null >/dev/null 2>&1; then PY="$cand"; break; fi
done
product_map=0
if [ "${PREFLIGHT_PRODUCT_MAP:-0}" = "1" ] || [ -d "${CLAUDE_PROJECT_DIR:-.}/product-map" ]; then product_map=1; fi
if [ -z "$PY" ]; then
  if [ "$product_map" = "1" ]; then missing_required="$missing_required python"
  else missing_optional="$missing_optional python"; fi
elif [ "$product_map" = "1" ]; then
  # shellcheck disable=SC2086
  $PY -c 'import yaml' </dev/null >/dev/null 2>&1 || missing_required="$missing_required pyyaml"
fi

hint() {
  case "$1" in
    jq)  echo "      jq:  macOS 'brew install jq'  ·  Debian/Ubuntu 'sudo apt-get install -y jq'  ·  https://jqlang.github.io/jq/download/" ;;
    git) echo "      git: macOS 'brew install git' ·  Debian/Ubuntu 'sudo apt-get install -y git' ·  https://git-scm.com/downloads" ;;
    python) echo "      python: Python 3 (python3, python, or the 'py -3' launcher must actually RUN — the Windows Store stub does not). https://www.python.org/downloads/" ;;
    pyyaml) echo "      pyyaml: '<python> -m pip install pyyaml' (needed by product-map/validate-map.py)" ;;
    gh)  echo "      gh:  macOS 'brew install gh'  ·  Debian/Ubuntu 'sudo apt-get install -y gh'  ·  https://cli.github.com/" ;;
  esac
}

if [ -n "$missing_required" ]; then
  echo "PREFLIGHT: missing required tool(s):$missing_required"
  echo "  The pipeline's safety hooks / product-map validator cannot run without these. Install, then retry:"
  for t in $missing_required; do hint "$t"; done
fi

if [ -n "$missing_optional" ]; then
  echo "PREFLIGHT: missing optional tool(s):$missing_optional"
  echo "  Not required to build. 'gh' is only used to submit the end-of-run"
  echo "  pipeline critique as a GitHub issue; without it that step is skipped."
  echo "  'python' runs validate-state.py (state check at each subagent stop); without it that"
  echo "  check is skipped with a warning."
  for t in $missing_optional; do hint "$t"; done
fi

if [ -n "$missing_required" ]; then
  exit 1
fi

if [ -z "$missing_optional" ]; then
  echo "PREFLIGHT: ok (jq, git, gh, python all present)."
else
  echo "PREFLIGHT: ok (required tools present; optional tools noted above)."
fi
exit 0
