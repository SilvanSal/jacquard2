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
# Required:  jq  (every gate hook parses its stdin payload with it),
#            git (commits between stages, drift check).
# Optional:  gh  (only used at Stage 10 to submit the pipeline critique as a
#                 GitHub issue on the user's behalf — pipeline runs fine without).

missing_required=""
missing_optional=""

have() { command -v "$1" >/dev/null 2>&1; }

have jq  || missing_required="$missing_required jq"
have git || missing_required="$missing_required git"
have gh  || missing_optional="$missing_optional gh"

hint() {
  case "$1" in
    jq)  echo "      jq:  macOS 'brew install jq'  ·  Debian/Ubuntu 'sudo apt-get install -y jq'  ·  https://jqlang.github.io/jq/download/" ;;
    git) echo "      git: macOS 'brew install git' ·  Debian/Ubuntu 'sudo apt-get install -y git' ·  https://git-scm.com/downloads" ;;
    gh)  echo "      gh:  macOS 'brew install gh'  ·  Debian/Ubuntu 'sudo apt-get install -y gh'  ·  https://cli.github.com/" ;;
  esac
}

if [ -n "$missing_required" ]; then
  echo "PREFLIGHT: missing required tool(s):$missing_required"
  echo "  The pipeline's safety hooks cannot run without these. Install, then retry:"
  for t in $missing_required; do hint "$t"; done
fi

if [ -n "$missing_optional" ]; then
  echo "PREFLIGHT: missing optional tool(s):$missing_optional"
  echo "  Not required to build. 'gh' is only used to submit the end-of-run"
  echo "  pipeline critique as a GitHub issue; without it that step is skipped."
  for t in $missing_optional; do hint "$t"; done
fi

if [ -n "$missing_required" ]; then
  exit 1
fi

if [ -z "$missing_optional" ]; then
  echo "PREFLIGHT: ok (jq, git, gh all present)."
else
  echo "PREFLIGHT: ok (required tools present; optional tools noted above)."
fi
exit 0
