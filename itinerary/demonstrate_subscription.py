"""Opt-in live subscription smoke test, entirely in a disposable Git project.

Run explicitly: python -B itinerary/demonstrate_subscription.py
Consumes subscription usage, never API credentials. Keeps a small nonsecret outcome
on stdout; the temporary project/session artifacts are removed by Python afterward.
"""
import json
import shutil
import sys
import time
from pathlib import Path

import changes
import loop_checks as checks
import loop_runner as runner
from test_loop_runtime import MeasuredLoop


def main():
    case = MeasuredLoop()
    case.setUp()
    try:
        case.approve()
        root, cid = case.root, case.cid
        hooks = root / ".claude/hooks"
        hooks.mkdir(parents=True)
        guard = Path(__file__).parent.parent / "hooks/change-guard.py"
        shutil.copy2(guard, hooks / guard.name)
        command = '"' + Path(sys.executable).as_posix() + '" "' + (hooks / guard.name).as_posix() + '"'
        (root / ".claude/settings.json").write_text(json.dumps({"hooks": {"PreToolUse": [
            {"matcher": "Write|Edit|Bash", "hooks": [{"type": "command", "command": command}]}]}}))
        (root / "core.py").write_text("VALUE = 2\n")
        receipt = checks.run_check(root, cid, "repro", "final")
        run = runner.start(root, cid, Path(__file__).parent.parent,
                           prompt="This is a subscription authentication smoke test in a disposable project. "
                                  "Do not use tools or change any file. Reply exactly GREX_SUBSCRIPTION_OK.")
        deadline = time.monotonic() + 90
        while time.monotonic() < deadline:
            run = runner.state(root)
            if run["status"] == "stopped":
                break
            time.sleep(0.2)
        else:
            runner.stop(root, cid)
            raise RuntimeError("subscription smoke test timed out")
        log = (changes.change_dir(root, cid) / "claude.log").read_text(encoding="utf-8", errors="replace")
        diagnostic = []
        reply_ok = False
        for line in log.splitlines():
            try:
                event = json.loads(line)
                if event.get("type") == "result":
                    reply_ok = event.get("subtype") == "success" and not event.get("is_error") and str(event.get("result", "")).strip() == "GREX_SUBSCRIPTION_OK"
                    diagnostic.append({k: event[k] for k in ("subtype", "errors", "result") if k in event})
            except ValueError:
                diagnostic.append(line[:400])
        print(json.dumps({"subscription": run["auth"], "status": run["status"], "reason": run["reason"],
                          "reply_verified": reply_ok,
                          "session_captured": bool(run.get("session_id")),
                          "receipt_passed": receipt["exit"] == 0,
                          "resume_survived": bool(checks.read_resume(root, cid)),
                          "api_used": False, "diagnostic": diagnostic}, indent=2))
        return 0 if reply_ok and run["reason"] == "done" else 1
    finally:
        case.tearDown()


if __name__ == "__main__":
    raise SystemExit(main())
