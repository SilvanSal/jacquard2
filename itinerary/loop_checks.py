"""Measured change checks. Standard library; never resets a checkout, index or stash.

Recipe v1: commands maps names to {command: argv | shell text, cwd?, timeout?,
category?, paths?, transient?}. setup/fixtures/fast/full are lists of names;
start and readiness are optional command names. Approval is saved on change.json.
Candidate refs are local refs/grex/candidates/<change>/<n>; only these refs are cleaned.
"""
from __future__ import annotations

import hashlib
import json
import os
import re
import subprocess
import sys
import tempfile
import time
import weakref
from pathlib import Path

import actions
import changes

RECIPE = ".grex/recipe.json"
NAME = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.-]{0,79}$")
STOP_REASONS = {"done", "budget", "turns", "no progress", "environment trouble", "provider limit",
                "permission needed", "invalid evaluator", "stopped by person"}
EXCLUDES = ("specs/changes", ".grex/runtime", "itinerary/feedback")


class CommandLock:
    """OS-released lock, not an age-based inbox lock: checks may run longer than ten seconds."""
    def __init__(self, path):
        self.path = Path(path)
    def __enter__(self):
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self.stream = self.path.open("a+b")
        if self.stream.tell() == 0:
            self.stream.write(b"0"); self.stream.flush()
        self.stream.seek(0)
        try:
            if os.name == "nt":
                import msvcrt
                msvcrt.locking(self.stream.fileno(), msvcrt.LK_NBLCK, 1)
            else:
                import fcntl
                fcntl.flock(self.stream.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError:
            self.stream.close()
            raise changes.ChangeError("another check or launch is already in progress") from None
        return self
    def __exit__(self, *args):
        self.stream.seek(0)
        if os.name == "nt":
            import msvcrt
            msvcrt.locking(self.stream.fileno(), msvcrt.LK_UNLCK, 1)
        else:
            import fcntl
            fcntl.flock(self.stream.fileno(), fcntl.LOCK_UN)
        self.stream.close()


def digest(data):
    return hashlib.sha256(json.dumps(data, sort_keys=True, ensure_ascii=False,
                                    separators=(",", ":"), allow_nan=False).encode()).hexdigest()


def recipe(root, required=True):
    path = Path(root) / RECIPE
    if not path.exists() and not required:
        return None
    try:
        path.resolve().relative_to(Path(root).resolve())
        if path.stat().st_size > 128 * 1024:
            raise ValueError("too large")
        data = json.loads(path.read_text(encoding="utf-8"), object_pairs_hook=changes._no_duplicate_keys,
                          parse_constant=changes._reject_constant)
        if not isinstance(data, dict) or data.get("version") != 1:
            raise ValueError("expected version 1")
        commands = data.get("commands")
        if not isinstance(commands, dict) or not commands or len(commands) > 50:
            raise ValueError("commands must name 1 to 50 commands")
        for name, spec in commands.items():
            if not NAME.fullmatch(name) or not isinstance(spec, dict):
                raise ValueError("invalid named command")
            cmd = spec.get("command")
            if not (isinstance(cmd, str) and cmd.strip() and len(cmd) <= 8000 or
                    isinstance(cmd, list) and cmd and all(isinstance(x, str) and "\0" not in x for x in cmd)):
                raise ValueError(f"{name}: command must be shell text or an argv list")
            cwd = spec.get("cwd", ".")
            if not isinstance(cwd, str) or not (Path(root) / cwd).resolve().is_relative_to(Path(root).resolve()):
                raise ValueError(f"{name}: cwd must stay in the project")
            timeout = spec.get("timeout", 120)
            if isinstance(timeout, bool) or not isinstance(timeout, (int, float)) or not 0 < timeout <= 3600:
                raise ValueError(f"{name}: timeout must be 0..3600 seconds")
            if spec.get("category", "logic") not in ("logic", "environment", "evaluator"):
                raise ValueError(f"{name}: unknown failure category")
            if not isinstance(spec.get("paths", []), list) or any(
                    changes.clean_path(p, root) is None for p in spec.get("paths", [])):
                raise ValueError(f"{name}: invalid evaluator paths")
        for group in ("setup", "fixtures", "fast", "full"):
            values = data.get(group, [])
            if not isinstance(values, list) or any(v not in commands for v in values):
                raise ValueError(f"{group}: name existing commands")
        for group in ("start", "readiness"):
            if data.get(group) is not None and data[group] not in commands:
                raise ValueError(f"{group}: name an existing command")
        if data.get("start") and not data.get("readiness"):
            raise ValueError("start needs a readiness command")
    except (OSError, ValueError, TypeError, RuntimeError) as exc:
        raise changes.ChangeError(f"repository recipe is unavailable or invalid: {exc}") from None
    return {"data": data, "version": digest(data)}


def approved_recipe(root, required=True):
    rec = recipe(root, required)
    if rec is None:
        return None
    if not any(c.get("recipe_approval", {}).get("version") == rec["version"]
               for c in changes.list_changes(root)):
        raise changes.ChangeError("review and approve the repository recipe once before running commands")
    active = changes.read_active(root)
    if active and active.get("recipe_version") and active["recipe_version"] != rec["version"]:
        raise changes.ChangeError("recipe changed while the loop was active; stop and review the new evaluator")
    return rec


def approve_recipe(root, cid, revision):
    rec = recipe(root)
    if changes.read_active(root):
        raise changes.ChangeError("stop the active loop before approving a changed recipe")
    def update(c):
        c["recipe_approval"] = {"version": rec["version"], "at": changes._now_iso()}
    return changes._mutate(root, cid, revision, update)


def evaluator_paths(root, rec):
    paths = {RECIPE}
    for spec in rec["data"]["commands"].values():
        paths.update(spec.get("paths", []))
        cmd = spec["command"]
        paths.update(changes._command_paths(cmd if isinstance(cmd, str) else " ".join(cmd), root))
    expanded = set()
    for rel in paths:
        path = Path(root) / rel
        if not path.resolve().is_relative_to(Path(root).resolve()):
            raise changes.ChangeError("evaluator path leaves the project")
        if path.is_dir():
            for file in path.rglob("*"):
                if file.is_file():
                    if not file.resolve().is_relative_to(Path(root).resolve()):
                        raise changes.ChangeError("evaluator path leaves the project")
                    expanded.add(file.relative_to(root).as_posix())
        else:
            expanded.add(rel)
    return sorted(expanded)


def evaluator_version(root, rec):
    files = {}
    for p in evaluator_paths(root, rec):
        path = Path(root) / p
        files[p] = hashlib.sha256(path.read_bytes()).hexdigest() if path.is_file() else None
    return digest({"recipe": rec["version"], "files": files})


def protected_hashes(root, active):
    paths = {}
    for rel in active.get("frozen", []) + active.get("checks", []):
        target = Path(root) / rel
        files = list(target.rglob("*"))[:1000] if target.is_dir() else [target]
        for path in files:
            if path.is_file() and path.resolve().is_relative_to(Path(root).resolve()):
                paths[path.relative_to(root).as_posix()] = hashlib.sha256(path.read_bytes()).hexdigest()
    return paths


def protected_changed(root, active):
    changed = []
    expected_hashes = active.get("protected_hashes", {})
    current = protected_hashes(root, active)
    for rel in set(expected_hashes) | set(current):
        expected = expected_hashes.get(rel)
        path = Path(root) / rel
        actual = hashlib.sha256(path.read_bytes()).hexdigest() if path.is_file() else None
        if actual != expected:
            changed.append(rel)
    return changed


def git(root, args, env=None, input=None):
    result = subprocess.run(["git", "-C", str(root), *args], env=env, input=input,
                            stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=120)
    if result.returncode:
        raise changes.ChangeError("Git candidate capture failed: " + result.stderr.decode(errors="replace")[:400])
    return result.stdout


def working_tree(root):
    """Temporary index starts at HEAD and stages the working tree, including non-ignored untracked files."""
    root = Path(root).resolve()
    top = Path(git(root, ["rev-parse", "--show-toplevel"]).decode().strip()).resolve()
    if top != root:
        raise changes.ChangeError("run measured checks from the Git project root")
    with tempfile.TemporaryDirectory(prefix="grex-index-") as directory:
        env = dict(os.environ, GIT_INDEX_FILE=str(Path(directory) / "index"))
        # Also supports an initial repository with no commits.
        head = subprocess.run(["git", "-C", str(root), "rev-parse", "--verify", "HEAD"],
                              capture_output=True, timeout=15)
        git(root, ["read-tree", "HEAD"] if head.returncode == 0 else ["read-tree", "--empty"], env)
        git(root, ["rm", "--cached", "-r", "--ignore-unmatch", "--", *EXCLUDES], env)
        git(root, ["add", "-A", "--", ".", *[f":(exclude){p}/**" for p in EXCLUDES]], env)
        return git(root, ["write-tree"], env).decode().strip()


def snapshot(root, cid, tree=None):
    changes.read_change(root, cid)
    tree = tree or working_tree(root)
    prefix = f"refs/grex/candidates/{cid}/"
    with actions.InboxLock(changes.change_dir(root, cid) / "candidate.json"):
        refs = git(root, ["for-each-ref", "--format=%(refname)", prefix]).decode().splitlines()
        number = max([int(r.rsplit("/", 1)[-1]) for r in refs if r.rsplit("/", 1)[-1].isdigit()] or [0]) + 1
        env = dict(os.environ, GIT_AUTHOR_NAME="Grex", GIT_AUTHOR_EMAIL="grex@localhost",
                   GIT_COMMITTER_NAME="Grex", GIT_COMMITTER_EMAIL="grex@localhost")
        commit = git(root, ["commit-tree", tree], env, b"Grex local candidate\n").decode().strip()
        ref = prefix + str(number)
        git(root, ["update-ref", ref, commit])
    return {"ref": ref, "commit": commit, "tree": tree}


def cleanup(root, cid):
    changes.read_change(root, cid)
    if changes.read_active(root):
        raise changes.ChangeError("stop the loop before removing candidate refs")
    prefix = f"refs/grex/candidates/{cid}/"
    refs = git(root, ["for-each-ref", "--format=%(refname)", prefix]).decode().splitlines()
    for ref in refs:
        if ref.startswith(prefix):
            git(root, ["update-ref", "-d", ref])
    return len(refs)


def read_receipts(root, cid):
    path = changes.change_dir(root, cid) / "receipts.jsonl"
    if not path.exists():
        return []
    out = []
    for line in path.read_text(encoding="utf-8", errors="replace").splitlines()[-2000:]:
        try:
            r = json.loads(line)
            if (isinstance(r, dict) and re.fullmatch(r"r-\d+", str(r.get("id", "")))
                    and isinstance(r.get("candidate"), dict)
                    and all(re.fullmatch(r"[a-f0-9]{40,64}", str(r["candidate"].get(k, ""))) for k in ("tree", "commit"))
                    and isinstance(r.get("check"), str) and NAME.fullmatch(r["check"])
                    and all(re.fullmatch(r"[a-f0-9]{64}", str(r.get(k, ""))) for k in ("recipe_version", "evaluator_version"))
                    and isinstance(r.get("command"), (str, list))
                    and isinstance(r.get("output"), str)
                    and r.get("category") in ("pass", "logic", "environment", "evaluator")
                    and r.get("phase") in ("baseline", "step", "final")
                    and (r.get("exit") is None or type(r["exit"]) is int)):
                out.append(r)
        except ValueError:
            continue
    return out


def terminate(process):
    """Terminate only a process tree started by this server/helper, including child checks."""
    job = getattr(process, "_grex_job", None)
    if job:
        job[0].TerminateJobObject(job[1], 1)
        job[2]()  # close our job handle; never enumerate or kill unrelated processes
        process._grex_job = None
    if process.poll() is not None:
        return
    if os.name == "nt":
        if not job:
            subprocess.run(["taskkill", "/PID", str(process.pid), "/T", "/F"], capture_output=True, timeout=15,
                           creationflags=subprocess.CREATE_NO_WINDOW)
        if process.poll() is None:
            process.kill()  # exact process handle also works when process enumeration is denied
    else:
        import signal
        try:
            os.killpg(process.pid, signal.SIGTERM)
        except ProcessLookupError:
            pass
        try:
            process.wait(timeout=3)
        except subprocess.TimeoutExpired:
            os.killpg(process.pid, signal.SIGKILL)
    process.wait(timeout=15)


def spawn(command, **kwargs):
    flags = {"creationflags": subprocess.CREATE_NO_WINDOW | subprocess.CREATE_NEW_PROCESS_GROUP} if os.name == "nt" else {"start_new_session": True}
    process = subprocess.Popen(command, **kwargs, **flags)
    if os.name == "nt":
        _own_windows_job(process)
    return process


def _own_windows_job(process):
    """A Windows job owns this child's descendants without relying on taskkill permissions."""
    import ctypes as c
    from ctypes import wintypes as w
    class Limits(c.Structure):
        _fields_ = [("process_time", c.c_longlong), ("job_time", c.c_longlong), ("flags", w.DWORD),
                    ("min_working", c.c_size_t), ("max_working", c.c_size_t), ("active", w.DWORD),
                    ("affinity", c.c_size_t), ("priority", w.DWORD), ("scheduling", w.DWORD)]
    class IO(c.Structure):
        _fields_ = [(name, c.c_ulonglong) for name in ("read", "write", "other", "read_bytes", "write_bytes", "other_bytes")]
    class Extended(c.Structure):
        _fields_ = [("limits", Limits), ("io", IO), ("process_memory", c.c_size_t),
                    ("job_memory", c.c_size_t), ("peak_process", c.c_size_t), ("peak_job", c.c_size_t)]
    api = c.WinDLL("kernel32", use_last_error=True)
    api.CreateJobObjectW.argtypes = [c.c_void_p, w.LPCWSTR]; api.CreateJobObjectW.restype = w.HANDLE
    api.SetInformationJobObject.argtypes = [w.HANDLE, c.c_int, c.c_void_p, w.DWORD]
    api.AssignProcessToJobObject.argtypes = [w.HANDLE, w.HANDLE]
    api.TerminateJobObject.argtypes = [w.HANDLE, w.UINT]
    api.CloseHandle.argtypes = [w.HANDLE]
    handle = api.CreateJobObjectW(None, None)
    info = Extended(); info.limits.flags = 0x2000  # JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
    if handle and api.SetInformationJobObject(handle, 9, c.byref(info), c.sizeof(info)) and api.AssignProcessToJobObject(handle, int(process._handle)):
        process._grex_job = (api, handle, weakref.finalize(process, api.CloseHandle, handle))
    elif handle:
        api.CloseHandle(handle)


def run_check(root, cid, name, phase="step", expect=None, *, process_owner=None):
    root = Path(root).resolve()
    change = changes.read_change(root, cid)
    if change["status"] in ("done", "abandoned"):
        raise changes.ChangeError("this change is closed")
    rec = approved_recipe(root)
    spec = rec["data"]["commands"].get(name)
    if not spec:
        raise changes.ChangeError("unknown recipe command: " + str(name))
    if phase not in ("baseline", "step", "final") or expect not in (None, "fail", "pass"):
        raise changes.ChangeError("invalid check phase or expectation")
    if phase == "baseline" and change.get("feedback") and expect != "fail":
        raise changes.ChangeError("a feedback reproduction baseline must expect failure")
    folder = changes.change_dir(root, cid)
    with CommandLock(folder / "measurement.lock"):
        ev = evaluator_version(root, rec)
        active = changes.read_active(root)
        if active and active.get("change") == cid and (protected_changed(root, active) or
                active.get("evaluator_version") and active["evaluator_version"] != ev):
            write_resume(root, cid, stop_reason="invalid evaluator")
            raise changes.ChangeError("a frozen file or evaluator changed; stop and review it")
        candidate = snapshot(root, cid)
        if phase == "baseline" and change.get("feedback"):
            baseline = read_resume(root, cid).get("base")
            if baseline:
                changed = git(root, ["diff", "--name-only", baseline, candidate["tree"]]).decode().splitlines()
                allowed = set(evaluator_paths(root, rec))
                if any(p not in allowed and not p.startswith(".grex/") for p in changed):
                    raise changes.ChangeError("the reproduction baseline must run before changing application code")
        previous = read_receipts(root, cid)
        number = max([int(r["id"][2:]) for r in previous if re.fullmatch(r"r-\d+", r["id"])] or [0]) + 1
        rid = f"r-{number}"
        output = folder / "receipts" / f"{number}.log"
        output.parent.mkdir(exist_ok=True)
        started = time.monotonic()
        category, code = "logic", None
        attempts = 0
        with output.open("wb") as log:
            while attempts < (2 if spec.get("transient") and spec.get("category") == "environment" else 1):
                attempts += 1
                proc = None
                try:
                    cmd = spec["command"]
                    proc = spawn(cmd, cwd=root / spec.get("cwd", "."), shell=isinstance(cmd, str),
                                 stdout=log, stderr=subprocess.STDOUT,
                                 env=dict(os.environ, PYTHONDONTWRITEBYTECODE="1"))
                    if process_owner is not None:
                        process_owner["check_process"] = proc
                        if process_owner["stop"].is_set():
                            terminate(proc)
                    code = proc.wait(timeout=spec.get("timeout", 120))
                    environment_names = rec["data"].get("setup", []) + rec["data"].get("fixtures", []) + [rec["data"].get("start"), rec["data"].get("readiness")]
                    category = "pass" if code == 0 else "environment" if name in environment_names else spec.get("category", "logic")
                except subprocess.TimeoutExpired:
                    terminate(proc)
                    category = "environment"
                    log.write(b"\nGrex: command timed out.\n")
                except OSError as exc:
                    category = "environment"
                    log.write((f"\nGrex: command could not start ({exc.__class__.__name__}).\n").encode())
                finally:
                    if proc is not None and proc.poll() is not None:
                        terminate(proc)
                    if process_owner is not None:
                        process_owner.pop("check_process", None)
                if category != "environment":
                    break
        # Never associate a command which changed code/checks with the pre-command candidate's success.
        after = working_tree(root)
        after_ev = evaluator_version(root, rec)
        valid = after == candidate["tree"] and after_ev == ev
        if not valid:
            category = "evaluator"
        receipt = {"id": rid, "at": changes._now_iso(), "candidate": candidate,
                   "check": name, "recipe_version": rec["version"], "evaluator_version": ev,
                   "command": spec["command"], "cwd": spec.get("cwd", "."), "exit": code,
                   "duration_ms": round((time.monotonic() - started) * 1000),
                   "output": f"specs/changes/{cid}/receipts/{number}.log", "category": category,
                   "attempts": attempts, "phase": phase, "expect": expect, "valid": valid}
        with (folder / "receipts.jsonl").open("a", encoding="utf-8", newline="\n") as stream:
            stream.write(json.dumps(receipt, ensure_ascii=False) + "\n")
        active = changes.read_active(root)
        if valid and active and active.get("change") == cid:
            active["checks"] = sorted(set(active.get("checks", [])) | {p for p in evaluator_paths(root, rec) if (root / p).is_file()})
            active["evaluator_version"] = ev
            active["protected_hashes"] = protected_hashes(root, active)
            changes._write_json(changes.active_path(root), active)
        write_resume(root, cid, current=candidate, latest=[rid],
                     stop_reason="invalid evaluator" if not valid else
                     "environment trouble" if category == "environment" else None)
        return receipt


def current_results(root, cid, tree=None):
    receipts = read_receipts(root, cid)
    if not receipts:
        return [], None
    try:
        rec = recipe(root)
        ev = evaluator_version(root, rec)
        tree = tree or working_tree(root)
    except changes.ChangeError:
        return [], None
    return [r for r in receipts if r.get("valid") and r.get("candidate", {}).get("tree") == tree
            and r.get("recipe_version") == rec["version"] and r.get("evaluator_version") == ev], tree


def measured_checks(root, cid, ids):
    current, tree = current_results(root, cid)
    valid = {r["id"]: r for r in current}
    checks = []
    for rid in ids:
        r = valid.get(rid)
        if r is None:
            raise changes.ChangeError(f"receipt {rid} is absent, invalid, or belongs to older code/evaluator")
        checks.append({"check": r["check"], "status": "pass" if r["exit"] == 0 else
                       "error" if r["category"] in ("environment", "evaluator") else "fail",
                       "receipt": rid, "source": "measured", "candidate": r["candidate"]["tree"]})
    return checks, tree


def read_resume(root, cid):
    try:
        value = json.loads((changes.change_dir(root, cid) / "resume.json").read_text(encoding="utf-8"))
        return value if isinstance(value, dict) else {}
    except (OSError, ValueError):
        return {}


def write_resume(root, cid, **fields):
    with actions.InboxLock(changes.change_dir(root, cid) / "resume.json"):
        return _write_resume(root, cid, **fields)


def _write_resume(root, cid, *, current=None, latest=None, hypothesis=None, next_action=None, stop_reason=None,
                  provider_turns=None, base=None, restart=False):
    change = changes.read_change(root, cid)
    old = read_resume(root, cid)
    lines, _ = changes.read_progress(root, cid)
    review = changes.read_review(root, cid)
    budget = changes.final_budget(change, review)
    provider_turns = max(old.get("provider_turns", 0), provider_turns or 0)
    turn = max([e["turn"] for e in lines] + [old.get("consumed", {}).get("turns", 0), provider_turns])
    diff = lines[-1]["diff"]["lines"] if lines else old.get("consumed", {}).get("lines", 0)
    receipts = read_receipts(root, cid)
    if old.get("base"):
        diff = actual_diff(root, cid, (current or {}).get("tree"))["lines"]
    verified = old.get("last_verified_candidate")
    if receipts and receipts[-1].get("phase") == "final" and not review_summary(root, cid)["open"]:
        verified = receipts[-1]["candidate"]
    failed = old.get("failed_approaches", [])[-9:]
    if lines and lines[-1].get("note") and any(c["status"] != "pass" for c in lines[-1]["checks"]):
        note = lines[-1]["note"]
        if note not in failed:
            failed.append(note)
    ack = len(receipts) if restart else old.get("failure_ack_count", 0)
    recent = receipts[ack:][-3:]
    pivot = old.get("pivot")
    if len(recent) == 3 and len({(r["check"], r["category"], r.get("evaluator_version")) for r in recent}) == 1 and all(r["exit"] != 0 and r.get("expect") != "fail" for r in recent):
        pivot = "The same check failed three times. Reconsider the diagnosis before another attempt."
        next_action = next_action or pivot
        stop_reason = stop_reason or "no progress"
    packet = {"task": {"id": cid, "intent": change["intent"], "done_when": change["done_when"]},
              "constraints": {"frozen": change["frozen"], "tests_read_only": change["tests_read_only"]},
              "current_candidate": current or old.get("current_candidate"), "last_verified_candidate": verified,
              "latest_receipts": latest if latest is not None else [r["id"] for r in receipts[-10:]],
              "hypothesis": hypothesis if hypothesis is not None else old.get("hypothesis", ""),
              "failed_approaches": failed, "consumed": {"turns": turn, "lines": diff},
              "remaining": {"turns": max(0, budget["turns"] - turn), "lines": max(0, budget["lines"] - diff)},
              "next_action": next_action if next_action is not None else old.get("next_action", "continue the next unverified step"),
              "stop_reason": stop_reason, "pivot": pivot, "at": changes._now_iso()}
    packet["provider_turns"] = provider_turns
    packet["failure_ack_count"] = ack
    if packet["stop_reason"] is None and not restart:
        packet["stop_reason"] = "budget" if diff > budget["lines"] else "turns" if turn >= budget["turns"] else None
    for key in ("base",):
        if key in old:
            packet[key] = old[key]
    if "base" not in packet and current:
        packet["base"] = current["commit"]
    if base:
        packet["base"] = base
    changes._write_json(changes.change_dir(root, cid) / "resume.json", packet)
    return packet


def actual_diff(root, cid, tree=None):
    baseline = read_resume(root, cid).get("base")
    if not baseline:
        baseline = git(root, ["rev-parse", "HEAD"]).decode().strip()
    tree = tree or working_tree(root)
    raw = git(root, ["diff", "--numstat", baseline, tree]).decode(errors="replace")
    paths, lines = [], 0
    for line in raw.splitlines():
        a, b, path = line.split("\t", 2)
        if path.startswith((".grex/", "specs/changes/")):
            continue
        paths.append(path)
        lines += (int(a) if a.isdigit() else 1) + (int(b) if b.isdigit() else 1)
    return {"lines": lines, "files": len(paths), "touched": paths}


def review_summary(root, cid, *, current=None):
    change = changes.read_change(root, cid)
    receipts = read_receipts(root, cid)
    current, tree = current if current is not None else current_results(root, cid)
    latest = {r["check"]: r for r in current}
    rec = recipe(root, False)
    names = (rec["data"].get("full") or rec["data"].get("fast", [])) if rec else []
    required = list(dict.fromkeys([d["value"] for d in change["done_when"] if d["kind"] != "proposed"] + names))
    def matches(name, r):
        return r["check"] == name or r["command"] == name or name in (r["command"] if isinstance(r["command"], list) else [])
    groups = [{"check": name, "receipts": [r for r in latest.values() if matches(name, r)]} for name in required]
    open_checks = [g["check"] for g in groups if not any(r["exit"] == 0 and r["phase"] == "final" for r in g["receipts"])]
    if not required:
        open_checks.append("no named acceptance checks have been approved")
    feedback = change.get("feedback")
    if feedback and not feedback.get("intermittent"):
        repro = feedback.get("reproduction")
        baseline = next((r for r in receipts if r["check"] == repro and r.get("phase") == "baseline"
                         and r.get("expect") == "fail" and r.get("valid") and r.get("exit") not in (None, 0)
                         and r.get("category") == "logic"), None)
        final = latest.get(repro)
        if not baseline or not final or final["exit"] != 0 or final["phase"] != "final" or baseline["evaluator_version"] != final["evaluator_version"]:
            open_checks.append("reproduction: prove the same check fails before the fix and passes afterward")
    elif feedback and not feedback.get("confirmed"):
        open_checks.append("intermittent observation: human confirmation is still needed")
    try:
        diff = actual_diff(root, cid, tree)
    except changes.ChangeError:
        diff = None
    return {"request": change["intent"], "groups": groups, "open": open_checks,
            "candidate": tree, "receipts": receipts[-50:], "diff": diff}


def from_feedback(root, store, fid, state_key, intermittent=False):
    import feedback
    fid = feedback._id(fid)
    folder = feedback._directory(Path(store), fid)
    try:
        meta = json.loads((folder / "feedback.json").read_text(encoding="utf-8"))
    except (ValueError, OSError):
        raise changes.ChangeError("saved feedback not found") from None
    if meta.get("state_file") != state_key:
        raise changes.ChangeError("this feedback belongs to another project")
    text = meta.get("text", "").strip()
    if not text:
        raise changes.ChangeError("transcribe or describe the feedback before making a change")
    # Repeat clicks return the same task; no accidental task multiplication.
    for item in changes.list_changes(root):
        if item.get("feedback", {}).get("id") == fid:
            return item
    item = changes.create_change(root, intent=text[:changes.MAX_INTENT],
                                 done_when=[{"kind": "proposed", "value": "Claude proposes a reproduction check"}])
    def update(c):
        c["feedback"] = {"id": fid, "page_url": meta.get("page_url"), "intermittent": bool(intermittent),
                         "observation": text, "reproduction": None}
    result = changes._mutate(root, item["id"], None, update, required=False)
    candidate = snapshot(root, item["id"])
    write_resume(root, item["id"], current=candidate)
    return result


def set_reproduction(root, cid, name):
    rec = approved_recipe(root)
    if name not in rec["data"]["commands"]:
        raise changes.ChangeError("reproduction must name a recipe command")
    def update(c):
        if not c.get("feedback"):
            raise changes.ChangeError("this is not a feedback task")
        c["feedback"]["reproduction"] = name
        c["done_when"] = [{"kind": "command", "value": name}]
    return changes._mutate(root, cid, None, update, required=False)
