"""Own one local Claude Code subscription process per project; no SDK or API calls."""
from __future__ import annotations

import atexit
import json
import os
import re
import shutil
import subprocess
import threading
import time
from pathlib import Path

import actions
import changes
import loop_checks as checks

AUTH_DOC = "https://code.claude.com/docs/en/authentication#authentication-precedence"
BILLING_ENV = {"ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_BASE_URL", "ANTHROPIC_PROFILE",
               "CLAUDE_CODE_USE_BEDROCK", "CLAUDE_CODE_USE_VERTEX", "CLAUDE_CODE_USE_FOUNDRY",
               "ANTHROPIC_BEDROCK_BASE_URL", "CLAUDE_CODE_AWS_PROFILE", "AWS_BEARER_TOKEN_BEDROCK",
               "ANTHROPIC_VERTEX_PROJECT_ID", "ANTHROPIC_FOUNDRY_API_KEY", "ANTHROPIC_CUSTOM_HEADERS"}
_lock = threading.RLock()
_owned = {}


def runtime_file(root):
    path = Path(root) / ".grex/runtime/process.json"
    if not path.resolve().is_relative_to(Path(root).resolve()):
        raise changes.ChangeError("runtime folder leaves the project")
    return path


def state(root):
    with _lock:
        owned = _owned.get(str(Path(root).resolve()))
        if owned:
            return dict(owned["record"])
    try:
        rec = json.loads(runtime_file(root).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {"status": "idle", "owned": False}
    if rec.get("status") in ("starting", "running", "stopping"):
        # This server cannot claim ownership of a session started by a previous instance.
        rec = dict(rec, status="interrupted", owned=False,
                   note="The previous page server ended. Verified work remains; this server does not own that session.")
    return rec


def subscription_env(root, use_subscription=False, env=None):
    inherited = dict(os.environ if env is None else env)
    present = sorted(k for k, value in inherited.items() if k.upper() in BILLING_ENV and value)
    if present and not use_subscription:
        raise changes.ChangeError("Claude was not started: API/provider billing settings are present (" +
                                  ", ".join(present) + "). Choose ‘use my subscription’ to remove them for this run.")
    if use_subscription:
        for key in list(inherited):
            if key.upper() in BILLING_ENV:
                inherited.pop(key, None)
    # Settings can reintroduce credentials after process launch. Never run a helper to test it.
    cfg = Path(inherited.get("CLAUDE_CONFIG_DIR") or Path.home() / ".claude")
    files = [cfg / "settings.json", Path(root) / ".claude/settings.json", Path(root) / ".claude/settings.local.json"]
    if os.name == "nt":
        files.append(Path(os.environ.get("ProgramFiles", "C:/Program Files")) / "ClaudeCode/managed-settings.json")
    else:
        files.append(Path("/etc/claude-code/managed-settings.json"))
    for file in files:
        if not file.exists():
            continue
        try:
            data = json.loads(file.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            raise changes.ChangeError("could not verify Claude authentication settings; check " + file.name) from None
        if (data.get("apiKeyHelper") or data.get("forceLoginMethod") in ("console", "gateway") or
                data.get("forceLoginGatewayUrl") or any(data.get("env", {}).get(k) for k in BILLING_ENV)):
            raise changes.ChangeError("Claude was not started: its settings select API/provider authentication. "
                                      "Remove that configuration and log in with your subscription first.")
    inherited["PYTHONDONTWRITEBYTECODE"] = "1"
    return inherited


def auth(root, use_subscription=False, executable=None, env=None):
    safe_env = subscription_env(root, use_subscription, env)
    exe = executable or shutil.which("claude")
    if not exe:
        raise changes.ChangeError("Claude Code is not installed. Install it and log in with your Claude subscription.")
    try:
        result = subprocess.run([exe, "auth", "status"], cwd=root, env=safe_env, capture_output=True,
                                timeout=20, creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0)
        data = json.loads(result.stdout)
    except (OSError, ValueError, subprocess.TimeoutExpired):
        raise changes.ChangeError("could not verify the Claude subscription login; run claude auth status") from None
    if (result.returncode or not data.get("loggedIn") or data.get("authMethod") not in ("claude.ai", "oauth_token")
            or data.get("apiProvider", "firstParty") != "firstParty"
            or data.get("subscriptionType") not in ("pro", "max", "team", "enterprise")):
        raise changes.ChangeError("Claude was not started: a logged-in Pro/Max/Team/Enterprise subscription could not be verified.")
    return exe, safe_env


def result_reason(event, text):
    lower = text.lower()
    if any(s in lower for s in ("usage limit", "rate_limit", "rate limit", "hit your limit", "out of extra usage", "credit balance")):
        return "provider limit"
    if any(s in lower for s in ("permission denied", "permission needed", "permission request", "not allowed to use")):
        return "permission needed"
    if isinstance(event, dict) and event.get("subtype") == "error_max_turns":
        return "turns"
    return None


def start(root, cid, session_root, *, use_subscription=False, executable=None, prompt=None):
    root = Path(root).resolve()
    key = str(root)
    with _lock:
        prior = _owned.get(key)
        if prior and (prior["process"].poll() is None or not prior["finished"].is_set()):
            raise changes.ChangeError("one Claude process is already running for this project")
        # A disk lock closes the race between two page-server instances.
        with checks.CommandLock(runtime_file(root).with_suffix(".launch.lock")):
            old = state(root)
            pid = old.get("pid")
            if old.get("status") == "interrupted" and pid:
                try:
                    os.kill(pid, 0)
                except OSError:
                    pass
                else:
                    raise changes.ChangeError("a previous server's Claude process may still be running; stop it there before starting another")
            exe, env = auth(root, use_subscription, executable)
            change = changes.read_change(root, cid)
            ready = changes.loop_ready(root, change)
            checks.approved_recipe(root)
            resume = checks.read_resume(root, cid)
            if resume.get("remaining", {}).get("turns") == 0:
                raise changes.ChangeError("the turn budget is exhausted; review the budget before continuing")
            if not changes.guard_installed(root):
                raise changes.ChangeError("install the project's change guard before running Claude from this page")
            text = prompt or changes.loop_preamble(change, root, Path(session_root))
            args = [exe, "-p", "--output-format", "stream-json", "--verbose",
                    "--max-turns", str(max(1, resume.get("remaining", {}).get("turns", changes.final_budget(change, ready["review"])["turns"])))]
            session_id = change.get("run", {}).get("session_id") or (old.get("session_id") if old.get("change") == cid else None)
            if session_id:
                args += ["--resume", session_id]
            # No --bare: subscription credentials and project hooks must be loaded.
            # No bypass flag: use the person's project permissions; denied tools pause visibly.
            baseline = resume.get("base") or checks.snapshot(root, cid)["commit"]
            changes.activate(root, cid)
            packet = checks.write_resume(root, cid, base=baseline, restart=True)
            try:
                proc = checks.spawn(args, cwd=root, env=env, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                    stderr=subprocess.STDOUT)
            except OSError:
                changes.deactivate(root, cid, "environment trouble")
                raise changes.ChangeError("Claude Code could not start") from None
            record = {"change": cid, "pid": proc.pid, "status": "running", "owned": True,
                      "started": changes._now_iso(), "auth": "Claude subscription · local CLI", "reason": None,
                      "provider_base": packet.get("provider_turns", 0), "observed_turns": 0}
            owned = {"record": record, "process": proc, "stop": threading.Event(), "finished": threading.Event(), "services": []}
            _owned[key] = owned
            changes._write_json(runtime_file(root), record)
            def update(c):
                c["run"] = record
            changes._mutate(root, cid, None, update, required=False)
            threading.Thread(target=_watch, args=(root, cid, owned, text), daemon=True).start()
            threading.Thread(target=_budget_watch, args=(root, cid, owned), daemon=True).start()
            return dict(record)


def _budget_watch(root, cid, owned):
    """Enforce STOP receipts even if the agent ignores the helper's exit code."""
    while not owned["finished"].wait(0.5):
        try:
            packet = checks.read_resume(root, cid)
            reason = packet.get("stop_reason")
            if reason in ("budget", "turns", "no progress", "invalid evaluator", "environment trouble"):
                with _lock:
                    if owned["process"].poll() is None:
                        owned["forced_reason"] = reason
                        checks.terminate(owned["process"])
                return
        except (OSError, changes.ChangeError):
            continue


def _watch(root, cid, owned, prompt):
    process = owned["process"]
    rec = owned["record"]
    reason, session, last_result = None, None, None
    messages = set()
    log = changes.change_dir(root, cid) / "claude.log"
    try:
        # Prepare the repository using its approved commands before Claude changes application code.
        recipe = checks.approved_recipe(root)["data"]
        for name in recipe.get("setup", []) + recipe.get("fixtures", []):
            receipt = checks.run_check(root, cid, name, process_owner=owned)
            if receipt["exit"] != 0 or not receipt["valid"]:
                owned["forced_reason"] = "invalid evaluator" if not receipt["valid"] else "environment trouble"
                raise changes.ChangeError("repository preparation failed")
        if recipe.get("start"):
            spec = recipe["commands"][recipe["start"]]
            service_log = (changes.change_dir(root, cid) / "service.log").open("ab")
            command = spec["command"]
            try:
                service = checks.spawn(command, cwd=root / spec.get("cwd", "."), shell=isinstance(command, str),
                                       stdout=service_log, stderr=subprocess.STDOUT, stdin=subprocess.DEVNULL,
                                       env=dict(os.environ, PYTHONDONTWRITEBYTECODE="1"))
            except OSError:
                service_log.close()
                raise
            owned["services"].append((service, service_log))
            receipt = checks.run_check(root, cid, recipe["readiness"], process_owner=owned)
            if service.poll() is not None or receipt["exit"] != 0 or not receipt["valid"]:
                owned["forced_reason"] = "invalid evaluator" if not receipt["valid"] else "environment trouble"
                raise changes.ChangeError("repository service was not ready")
        if owned["stop"].is_set():
            raise changes.ChangeError("stopped during preparation")
        process.stdin.write(prompt.encode("utf-8"))
        process.stdin.close()
        with log.open("ab") as stream:
            for raw in iter(process.stdout.readline, b""):
                stream.write(raw); stream.flush()
                try:
                    event = json.loads(raw)
                except ValueError:
                    # Plain error output is retained. Never infer a provider limit from tool/assistant text.
                    if raw.startswith((b"Error:", b"You've hit", b"Usage limit")):
                        reason = result_reason(None, raw.decode(errors="replace")) or reason
                    continue
                if event.get("type") == "system" and event.get("subtype") == "init":
                    session = event.get("session_id")
                    rec["session_id"] = session
                if event.get("type") == "assistant":
                    message = event.get("message", {}).get("id")
                    if message and message not in messages:
                        messages.add(message)
                        rec["observed_turns"] = len(messages)
                        checks.write_resume(root, cid, provider_turns=rec["provider_base"] + len(messages))
                if event.get("type") == "rate_limit_event":
                    info = event.get("rate_limit_info", {})
                    if info.get("status") == "rejected":
                        reason = "provider limit"
                        rec["reset_at"] = info.get("resetsAt") or info.get("resets_at")
                if event.get("type") == "result":
                    last_result = event
                    reason = result_reason(event, str(event.get("result", "")) + " " + str(event.get("errors", ""))) or reason
                    if event.get("permission_denials"):
                        reason = "permission needed"
                changes._write_json(runtime_file(root), rec)
        process.wait()
        if owned.get("forced_reason"):
            reason = owned["forced_reason"]
        elif owned["stop"].is_set():
            reason = "stopped by person"
        if reason is None:
            summary = checks.review_summary(root, cid)
            reason = "done" if process.returncode == 0 and not summary["open"] else "invalid evaluator" if process.returncode == 0 else "environment trouble"
    except Exception as exc:
        reason = "stopped by person" if owned["stop"].is_set() else owned.get("forced_reason", "environment trouble")
        rec["note"] = f"The local process ended unexpectedly ({exc.__class__.__name__}); verified work is preserved."
        if process.poll() is None:
            checks.terminate(process)
    finally:
        checks.terminate(process)
        if process.stdout:
            process.stdout.close()
        for service, stream in owned["services"]:
            checks.terminate(service)
            stream.close()
        with _lock:
            rec.update(status="stopped", reason=reason, ended=changes._now_iso())
            if session:
                rec["session_id"] = session
            def update(c):
                c["run"] = dict(rec)
            changes._mutate(root, cid, None, update, required=False)
            changes.deactivate(root, cid, reason)
            turns = last_result.get("num_turns", 0) if last_result else 0
            checks.write_resume(root, cid, stop_reason=reason, current=checks.snapshot(root, cid),
                                provider_turns=rec["provider_base"] + max(rec["observed_turns"], turns if type(turns) is int else 0))
            changes._write_json(runtime_file(root), rec)
            owned["finished"].set()


def stop(root, cid):
    with _lock:
        owned = _owned.get(str(Path(root).resolve()))
        if not owned or owned["record"]["change"] != cid or owned["process"].poll() is not None:
            return {"cancelled": False, "message": "No running process owned by this page server. An inbox request is only queued."}
        owned["stop"].set()
        owned["record"]["status"] = "stopping"
        checks.terminate(owned["process"])
        if owned.get("check_process"):
            checks.terminate(owned["check_process"])
        for service, _ in owned["services"]:
            checks.terminate(service)
        return {"cancelled": True, "message": "Stopped the Claude process started by this page."}


def shutdown():
    for key, owned in list(_owned.items()):
        if owned["process"].poll() is None:
            stop(Path(key), owned["record"]["change"])
    for owned in list(_owned.values()):
        owned["finished"].wait(5)


atexit.register(shutdown)
