#!/usr/bin/env bash
# run-python.sh — run a Python 3 script with whichever interpreter ACTUALLY works.
#   run-python.sh <script.py> [args…]     run it (stdin passes through)
#   run-python.sh --probe                 print the working interpreter command, exit 0 / 1
#
# WHY: `python3` is often absent, or on Windows a Microsoft-Store stub that exits non-zero without
# running anything (while `python` or the `py -3` launcher works). We try python3, python, `py -3`
# and EXECUTE a trivial `-c` to skip stubs. If none works:
#   • with `--hook` among the args (SubagentStop use) → print a non-blocking systemMessage
#     warning and exit 0, so a missing Python never wedges the pipeline but is not silent either;
#   • otherwise → message on stderr, exit 127.
set -u

rp_find() {
  local cand
  for cand in "python3" "python" "py -3"; do
    # shellcheck disable=SC2086
    if $cand -c 'import sys; sys.exit(0 if sys.version_info[0] >= 3 else 1)' </dev/null >/dev/null 2>&1; then
      printf '%s' "$cand"; return 0
    fi
  done
  return 1
}

if [[ "${1:-}" == "--probe" ]]; then
  rp_find && { echo; exit 0; }
  exit 1
fi

if py=$(rp_find); then
  # shellcheck disable=SC2086
  exec $py "$@"
fi

msg="run-python: no working Python 3 found (tried python3, python, py -3). The pipeline's state check (validate-state.py) did NOT run. Install Python 3 — see hooks/preflight-check.sh."
for a in "$@"; do
  if [[ "$a" == "--hook" ]]; then
    printf '{"systemMessage":"%s"}\n' "$msg"
    exit 0
  fi
done
echo "$msg" >&2
exit 127
