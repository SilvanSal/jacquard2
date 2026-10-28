#!/usr/bin/env python3
"""serve.py — tiny local server for the itinerary page (pure standard library).

    python itinerary/serve.py              # then open http://localhost:8765/itinerary/
    python itinerary/serve.py --port 9000

Serves the project folder (the parent of itinerary/) on 127.0.0.1 only, so the page can show the
project's own files. Compared with plain `python -m http.server` it:
  * regenerates state.json on demand when the page polls it (at most every ~2 s), so the page is
    live even between hook events (new files, an updated resume note, recorded answers);
  * refuses hidden paths (.env, .git/, .claude/ …) except public specs/.pipeline-state/ data; action inboxes
    and frozen attachments remain private — the page never
    needs secrets, and nothing should hand them to a browser tab;
  * sends no-cache headers and redirects / to /itinerary/;
  * lets the page open a project file or folder on this computer: POST /__open {path, action: "reveal" | "open"}
    shows a file selected in the file manager (reveal) or opens it with its default app (open); a folder
    (the graph view's folder nodes) is opened in the file manager for either action.
  * queues an action from the map for Claude: POST /__action {verb: "ask" | "brief", elements: [element ids],
    text, proposal?, state?, preview?, preview_hash?, source_fingerprint?} composes a context block and frozen
    handoff body from the model (actions.py) and appends it to
    <project>/specs/.pipeline-state/inbox.jsonl, from where the UserPromptSubmit hook (hooks/itinerary-inbox.sh)
    attaches it to the person's next chat message. With preview: true nothing is queued or written; the exact
    body, complete context and hashes are returned. Reviewed sends revalidate full source fingerprints.
  * provides guarded message history/detail/retry through POST /__actions and persistent annotations through
    POST /__comments. Pinning a note never queues an action or alters the deterministic model.
  * problems (problems.py): POST /__problems {operation: list | create | update | resolve | reopen} saves UI-owned
    records under <project>/specs/problems/<id>/problem.json (same guards, atomic, revision-checked). POST /__action
    {verb: "investigate", problem: <id>, preview?…} queues, through the same reviewed bridge, the task of composing and
    validating that problem's views (prompts/view-composer.md); the selection comes from the problem record.
  * Change intent (CHANGE.md, intent.py): POST /__change {operation: "targets", elements: [one id]} lists the
    selected element's editable intent field(s) or explains why it has none (fallback: Brief); POST /__action
    {verb: "change", elements: [id], target_id, replacement, reason?, preview?} returns a complete patch preview
    with evidence-bearing impact paths, and a reviewed Send (preview_hash, source_fingerprint, base_hash) queues
    the frozen request through the same bridge. A stale target or evidence file returns 409 with a refreshed
    preview. POST /__change {operation: "reconcile", id} compares the actual files with a queued change. The
    server never writes a project file: Claude applies the change in its normal session under the normal gates.
  * change loop (CHANGE-LOOP.md, changes.py): POST /__changes {operation: list | create | update | status | review |
    abandon} saves the change records under <project>/specs/changes/<id>/ (same guards, atomic, 409 on a stale
    revision). POST /__action {verb: "scout" | "loop", change: <id>, preview?…} queues, through the same reviewed bridge,
    the fixed scout task (read-only; write and validate scope.json) or the loop task (the approved scope as a goal-style
    condition, progress records, guard on/off, fresh-context review, stop for approval). The server never edits code.
The bundled demo is at /itinerary/?state=demo/state.json.

/__open is guarded: 127.0.0.1 only; Host (and Origin, when sent) must be localhost / 127.0.0.1 on this
port; a random per-process token (handed to the page by GET /__config, which other sites cannot read —
no CORS headers) must be sent as X-Itinerary-Token; JSON body only; the path must resolve to an existing
file or folder inside the project folder (not the project folder itself) and not be hidden (.env, .git/,
.claude/ …); nothing goes through a shell.
/__action has the same guards (Host/Origin, token, JSON only; body <= 32 KB) and in addition: the verb must be known,
every element id must exist in the current model (state rebuilt once if an id is unknown), the text is capped at
4000 chars, and the inbox is capped at 30 undelivered actions. Nothing is executed - it only queues text.
"""
from __future__ import annotations

import argparse
import functools
import hashlib
import hmac
import importlib.util
import json
import os
import secrets
import shutil
import subprocess
import sys
import threading
import time
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlsplit

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
sys.dont_write_bytecode = True     # no __pycache__/ inside itinerary/

import changes
import comments
import intent
import problems
import research_checks
import feedback
import projects
import loop_checks
import loop_runner

_spec = importlib.util.spec_from_file_location("itinerary_build_state", HERE / "build-state.py")
bs = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(bs)
_aspec = importlib.util.spec_from_file_location("itinerary_actions", HERE / "actions.py")
actions = importlib.util.module_from_spec(_aspec)
_aspec.loader.exec_module(actions)

_lock = threading.Lock()
_last: dict[str, float] = {}
MIN_INTERVAL = 2.0

# state file (path under the served root) -> project it describes
TARGETS = {
    "itinerary/state.json": ROOT,
    "itinerary/demo/state.json": HERE / "demo",
}


TOKEN = secrets.token_urlsafe(32)          # per process: a page from an older server run cannot use it
MAX_BODY = 4096
MAX_ACTION_BODY = 32 * 1024
INBOX_OVERRIDE: Path | None = None         # --inbox FILE (tests): where /__action writes instead of the project's inbox
COMMENTS_ROOT_OVERRIDE: Path | None = None # --comments-root DIR (tests): isolated annotation project root
STATE_FILES: dict[str, Path] = {}          # --demo-root DIR (tests): a state key built from / into a project copy
FEEDBACK_ROOT = HERE / "feedback"         # central viewer feedback, including testing the demo
TESTING = False                            # --testing: the page shows the testing-feedback panel; /__feedback accepts
PROJECTS = None                            # local registry; selected roots are never a process-global active project
_picker_lock = threading.Lock()
GRANOLA_ROOT = Path(os.environ.get("ITINERARY_GRANOLA_ROOT") or str(ROOT.parent.parent / "GRANOLA_VIBECODED"))
MAX_CHANGE_TARGET_ID = 2000


def state_file(rel: str) -> Path:
    return STATE_FILES.get(rel, ROOT / rel)


def project_store():
    global PROJECTS
    if PROJECTS is None:
        PROJECTS = projects.Store(projects.default_store())
    return PROJECTS


def register_target(record):
    store = project_store()
    key = store.state_key(record)
    with _lock:
        TARGETS[key] = Path(record["path"])
        STATE_FILES[key] = store.state_path(record)
    return key


def platform_name() -> str:
    return "windows" if sys.platform.startswith("win") else "mac" if sys.platform == "darwin" else "linux"


def launch(target: Path, action: str, editor: str | None = None) -> None:
    """Show `target` in the file manager (reveal) or open it with its default app (open). No shell.
    A folder is opened in the file manager, whatever the action."""
    plat = platform_name()
    popen = dict(stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, close_fds=True)
    if target.is_dir():
        if plat == "windows":
            os.startfile(str(target))      # noqa: S606 — Explorer at that folder (ShellExecute, no command line to parse)
        elif plat == "mac":
            subprocess.Popen(["open", str(target)], **popen)
        else:
            subprocess.Popen(["xdg-open", str(target)], **popen)
        return
    if action == "open" and editor == "code" and shutil.which("code"):
        subprocess.Popen([shutil.which("code"), "-g", str(target)], **popen)
    elif action == "reveal":
        if plat == "windows":
            subprocess.Popen(["explorer", "/select," + str(target)], **popen)   # explorer exits 1 even on success
        elif plat == "mac":
            subprocess.Popen(["open", "-R", str(target)], **popen)
        else:
            subprocess.Popen(["xdg-open", str(target.parent)], **popen)
    else:
        if plat == "windows":
            os.startfile(str(target))      # noqa: S606 — the file's registered default app, no shell string
        elif plat == "mac":
            subprocess.Popen(["open", str(target)], **popen)
        else:
            subprocess.Popen(["xdg-open", str(target)], **popen)


def regenerate(rel: str):
    repo = TARGETS.get(rel)
    if repo is None:
        return
    with _lock:
        if time.time() - _last.get(rel, 0) < MIN_INTERVAL:
            return
        _last[rel] = time.time()
        try:
            data = bs.build(repo, state_file(rel))
            if rel.startswith("itinerary/projects/"):
                project_id = rel.split("/")[2]
                data["root"] = f"/__project_files/{project_id}/"
                data["project_path"] = str(repo)
                bs.write_atomic(state_file(rel), data)
        except Exception as e:  # never break serving; the old state.json stays
            sys.stderr.write(f"itinerary: state rebuild failed: {e!r}\n")
            return False
        return True


def source_fingerprint(state: dict, project: Path, ids: list[str]) -> str:
    """Hash relevant declarations and complete source files, including material beyond excerpts."""
    model = actions.Model(state)
    relevant = set(ids)
    relations = []
    for relation in model.rels:
        if relation["from"] in ids or relation["to"] in ids:
            relations.append(relation)
            relevant.update((relation["from"], relation["to"]))
    relevant.update(item["id"] for item in actions.likely_missing(model, ids))
    current_piece = model.current_piece()
    if current_piece:
        relevant.add(current_piece)
    elements = [model.by_id[eid] for eid in sorted(relevant) if eid in model.by_id]
    declaration = {"elements": elements, "relations": sorted(relations, key=lambda r: json.dumps(r, sort_keys=True)),
                   "feature": model.feature, "current_piece": current_piece}
    digest = hashlib.sha256(json.dumps(declaration, sort_keys=True, ensure_ascii=False).encode("utf-8"))
    paths = set()
    for element in elements:
        for path in (element.get("path"), (element.get("defined_at") or {}).get("path")):
            if path:
                paths.add(path)
    for relation in relations:
        paths.update(ev["path"] for ev in relation.get("evidence", []) if ev.get("path"))
    for rel in sorted(paths):
        digest.update(rel.encode("utf-8") + b"\0")
        target = actions.confine(project, rel)
        if target is None:
            digest.update(b"unavailable\0")
            continue
        file_hash = hashlib.sha256()
        try:
            with target.open("rb") as source:
                for block in iter(lambda: source.read(65536), b""):
                    file_hash.update(block)
        except OSError:
            digest.update(b"unreadable\0")
        else:
            digest.update(file_hash.digest())
    return digest.hexdigest()


class Handler(SimpleHTTPRequestHandler):
    def _rel(self) -> str:
        return unquote(urlsplit(self.path).path).lstrip("/")

    def _hidden(self, rel: str) -> bool:
        if rel.replace("\\", "/").strip("/") == "itinerary/feedback" or rel.replace("\\", "/").startswith("itinerary/feedback/"):
            return True
        parts = [p for p in rel.replace("\\", "/").split("/") if p]
        if "changes" in parts and "specs" in parts and parts[-1].endswith(".log"):
            return True  # Raw command/conversation logs are available only through the token-guarded endpoint.
        for i, p in enumerate(parts):
            if p == ".pipeline-state" and i > 0 and parts[i - 1] == "specs":
                rest = parts[i + 1:]
                if rest and (rest[0] == "actions" or rest[0].startswith("inbox.jsonl")
                             or rest[0].startswith("itinerary-research-") or rest[0] == "research-inputs"):
                    return True
            if p.startswith(".") and not (p == ".pipeline-state" and i > 0 and parts[i - 1] == "specs"):
                return True
        return False

    def do_GET(self):
        rel = self._rel()
        if rel in ("itinerary/", "itinerary/index.html") and not urlsplit(self.path).query:
            self.send_response(302)
            self.send_header("Location", "/itinerary/home.html")
            self.end_headers()
            return
        if rel.startswith("__project_files/"):
            self._project_file(rel)
            return
        if rel == "__config":
            self._config()
            return
        if rel in ("", "index.html"):
            self.send_response(302)
            self.send_header("Location", "/itinerary/home.html")
            self.end_headers()
            return
        if self._hidden(rel) or ".." in rel.split("/"):
            self.send_error(404, "Not served (hidden path)")
            return
        if rel in TARGETS:
            if not TARGETS[rel].is_dir():
                self.send_error(404, "The project folder is no longer available")
                return
            regenerate(rel)
            if rel in STATE_FILES:          # a test copy: its state lives outside the served folder
                try:
                    body = STATE_FILES[rel].read_bytes()
                except OSError:
                    self.send_error(404)
                    return
                self.send_response(200)
                self.send_header("Content-Type", "application/json; charset=utf-8")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)
                return
        super().do_GET()

    # ── local actions ──
    def _local_host(self) -> bool:
        port = self.server.server_address[1]
        ok = {f"127.0.0.1:{port}", f"localhost:{port}"}
        if (self.headers.get("Host") or "").lower() not in ok:
            return False
        origin = self.headers.get("Origin")
        return origin is None or origin.lower() in {"http://" + h for h in ok}

    def _json(self, code: int, data: dict):
        body = json.dumps(data).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        try:
            self.wfile.write(body)
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
            pass  # A cancelled preview has no client waiting for its response.

    def _config(self):
        if not self._local_host():
            self._json(403, {"ok": False, "error": "local pages only"})
            return
        self._json(200, {"token": TOKEN, "platform": platform_name(), "actions": ["reveal", "open"],
                         "folders": True, "editor": bool(shutil.which("code")), "testing": TESTING,
                         "projects": True})

    def _project_file(self, rel):
        if not self._local_host():
            self.send_error(403)
            return
        parts = rel.split("/", 2)
        if len(parts) != 3:
            self.send_error(404)
            return
        key = f"itinerary/projects/{parts[1]}/state.json"
        root = TARGETS.get(key)
        path = parts[2]
        target = actions.confine(root, path) if root and not self._hidden(path) else None
        if target is None or not target.is_file():
            self.send_error(404)
            return
        try:
            body = target.read_bytes()
        except OSError:
            self.send_error(404)
            return
        self.send_response(200)
        # Project source is data, never active same-origin HTML or JavaScript.
        self.send_header("Content-Type", "text/plain; charset=utf-8")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _resolve(self, raw: str, project_root=None) -> Path | None:
        """An existing, non-hidden file or folder inside the project folder (not the folder itself) — else None."""
        if not isinstance(raw, str) or not raw or "\x00" in raw or len(raw) > 1024:
            return None
        base = Path(project_root or ROOT).resolve()
        cand = Path(raw)
        if not cand.is_absolute():
            cand = base / raw.lstrip("/\\")
        try:
            target = cand.resolve(strict=True)
            rel = target.relative_to(base).as_posix()
        except (OSError, ValueError, RuntimeError):
            return None
        if rel in ("", ".") or not (target.is_file() or target.is_dir()) or self._hidden(rel):
            return None
        return target

    def _drain(self, cap: int = 256 * 1024):
        """Read (and drop) an unread request body, so a rejected client sees the answer instead of a reset (Windows)."""
        try:
            left = min(int(self.headers.get("Content-Length") or 0), cap)
        except ValueError:
            return
        while left > 0:
            chunk = self.rfile.read(min(left, 65536))
            if not chunk:
                break
            left -= len(chunk)

    def _guarded_json(self, limit: int):
        """Host/Origin, token, JSON content type, size cap, parse. Sends the error itself; returns the parsed body or None."""
        if not self._local_host():
            self._drain()
            self._json(403, {"ok": False, "error": "local pages only"})
            return None
        if not hmac.compare_digest(self.headers.get("X-Itinerary-Token") or "", TOKEN):
            self._drain()
            self._json(403, {"ok": False, "error": "bad or missing token (reload the page)"})
            return None
        if not (self.headers.get("Content-Type") or "").lower().startswith("application/json"):
            self._drain()
            self._json(415, {"ok": False, "error": "JSON only"})
            return None
        try:
            n = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            n = -1
        if n <= 0:
            self._json(400, {"ok": False, "error": "bad request"})
            return None
        if n > limit:
            left = min(n, 256 * 1024)          # read (and drop) some of it so the client sees the answer, not a reset
            while left > 0:
                chunk = self.rfile.read(min(left, 65536))
                if not chunk:
                    break
                left -= len(chunk)
            self._json(413, {"ok": False, "error": f"body too large (max {limit} bytes)"})
            return None
        try:
            return json.loads(self.rfile.read(n).decode("utf-8"))
        except (ValueError, UnicodeDecodeError):
            self._json(400, {"ok": False, "error": "bad request"})
            return None

    def do_POST(self):
        route = self._rel()
        if route == "__projects":
            self._projects()
            return
        if route == "__action":
            self._action()
            return
        if route == "__actions":
            self._actions()
            return
        if route == "__comments":
            self._comments()
            return
        if route == "__change":
            self._change()
            return
        if route == "__problems":
            self._problems()
            return
        if route == "__changes":
            self._changes()
            return
        if route == "__research_checks":
            self._research_checks()
            return
        if route == "__feedback":
            self._feedback()
            return
        if route != "__open":
            self.send_error(405)
            return
        req = self._guarded_json(MAX_BODY)
        if req is None:
            return
        action = req.get("action") if isinstance(req, dict) else None
        if action not in ("reveal", "open"):
            self._json(400, {"ok": False, "error": "unknown action"})
            return
        key = self._state_key(req.get("state"))
        if key is None:
            self._json(400, {"ok": False, "error": "unknown project"})
            return
        target = self._resolve(req.get("path"), TARGETS[key])
        if target is None:
            self._json(403, {"ok": False, "error": "not a file or folder inside this project"})
            return
        try:
            launch(target, action, "code" if req.get("editor") == "code" else None)
        except OSError as e:
            self._json(500, {"ok": False, "error": f"could not start the {'file manager' if action == 'reveal' else 'app'} ({e.__class__.__name__})"})
            return
        self._json(200, {"ok": True, "action": action, "kind": "folder" if target.is_dir() else "file"})

    def _projects(self):
        req = self._guarded_json(MAX_ACTION_BODY)
        if req is None:
            return
        if not isinstance(req, dict):
            self._json(400, {"ok": False, "error": "expected an object"})
            return
        store = project_store()
        try:
            op = req.get("operation")
            if op == "ai-status":
                key = self._state_key(req.get("state"))
                if key is None:
                    raise projects.ProjectError("Unknown project.")
                root = TARGETS[key]
                hook = False
                for settings in (root / ".claude/settings.json", root / ".claude/settings.local.json",
                                 Path.home() / ".claude/settings.json"):
                    try:
                        hook = hook or "itinerary-inbox" in json.dumps(json.loads(settings.read_text(encoding="utf-8")).get("hooks", {}))
                    except (OSError, ValueError, AttributeError):
                        pass
                try:
                    loop_runner.auth(root)
                    login = "Claude Code subscription login verified."
                except changes.ChangeError as exc:
                    login = str(exc)
                self._json(200, {"ok": True, "inbox_hook": hook, "message": login + " " + (
                    "An inbox hook is configured. Requests are consumed on your next message in that project's Claude Code session; this check does not establish a live connection."
                    if hook else "No Grex inbox hook was found. Copy the reviewed investigation request into Claude, or configure the inbox hook. Local analysis needs no AI login or API key.")})
                return
            if op == "list":
                records = [{**r, "available": Path(r["path"]).is_dir()} for r in store.records()]
                self._json(200, {"ok": True, "projects": records})
                return
            if op == "pick":
                if not _picker_lock.acquire(blocking=False):
                    raise projects.ProjectError("A folder picker is already open.")
                try:
                    path = projects.pick_folder()
                finally:
                    _picker_lock.release()
                self._json(200, {"ok": True, "path": path, "cancelled": path is None})
                return
            if op not in ("open", "create"):
                raise projects.ProjectError("Unknown project operation.")
            record = store.create(req.get("path"), req.get("idea"), ROOT) if op == "create" else store.register(req.get("path"))
            key = register_target(record)
            _last.pop(key, None)
            if regenerate(key) is False:
                raise projects.ProjectError("The local scan failed. Check that the folder is readable.")
            self._json(200, {"ok": True, "project": record, "state": key.removeprefix("itinerary/"),
                             "url": "/itinerary/?state=" + key.removeprefix("itinerary/") + "&view=graph" + ("" if op == "create" else "&map=code")})
        except (projects.ProjectError, OSError) as exc:
            self._json(400, {"ok": False, "error": str(exc)})

    def _feedback(self):
        if not TESTING:
            self._json(403, {"ok": False, "error": "testing feedback is off (start the page server with --testing)"})
            return
        req = self._guarded_json(feedback.MAX_BODY)
        if req is None:
            return
        if not isinstance(req, dict):
            self._json(400, {"ok": False, "error": "bad request"})
            return
        operation = req.get("operation")
        key = self._state_key(req.get("state"))
        if key is None:
            self._json(400, {"ok": False, "error": "unknown state file"})
            return
        try:
            if operation == "status":
                result = {"ok": True, "speech": feedback.speech_status(GRANOLA_ROOT), "folder": str(FEEDBACK_ROOT),
                          "history": feedback.history(FEEDBACK_ROOT)}
            elif operation == "record":
                result = feedback.record(FEEDBACK_ROOT, req, key)
            elif operation == "transcribe":
                result = feedback.transcribe(FEEDBACK_ROOT, req.get("recording"), key, GRANOLA_ROOT)
            elif operation == "save":
                result = feedback.save(FEEDBACK_ROOT, req, key)
            elif operation == "open":
                FEEDBACK_ROOT.mkdir(parents=True, exist_ok=True)
                launch(FEEDBACK_ROOT, "open")
                result = {"ok": True}
            else:
                raise feedback.FeedbackError("Unknown feedback operation.")
        except (ValueError, TypeError) as error:
            self._json(400, {"ok": False, "error": str(error)})
            return
        except OSError:
            self._json(500, {"ok": False, "error": "Could not save feedback locally. Your draft is still in the panel."})
            return
        self._json(200, result)

    # ── the action primitive: POST /__action ──
    @staticmethod
    def _state_key(raw) -> str | None:
        """'demo/state.json' (as in the page's ?state=) or 'itinerary/demo/state.json' -> a key of TARGETS."""
        if raw in (None, ""):
            return "itinerary/state.json"
        if not isinstance(raw, str) or len(raw) > 200:
            return None
        k = raw.replace("\\", "/").lstrip("/")
        for cand in (k, "itinerary/" + k):
            if cand in TARGETS:
                return cand
        return None

    def _load_model_state(self, rel: str, force: bool = False) -> dict | None:
        if force:
            _last.pop(rel, None)
        rebuilt = regenerate(rel)
        if force and rebuilt is False:
            return None  # A send must not quietly use cached declarations after a failed rebuild.
        for _ in range(3):                      # state.json is replaced atomically, but a Windows reader can still collide
            try:
                st = json.loads(state_file(rel).read_text(encoding="utf-8"))
                return st if isinstance(st.get("model"), dict) else None
            except (OSError, ValueError):
                time.sleep(0.05)
        return None

    def _action(self):
        req = self._guarded_json(MAX_ACTION_BODY)
        if req is None:
            return
        if not isinstance(req, dict):
            self._json(400, {"ok": False, "error": "bad request"})
            return
        verb = req.get("verb")
        if verb == "change":
            self._change_action(req)
            return
        if verb in ("scout", "loop"):
            self._change_loop_action(req, verb)
            return
        if verb not in ("ask", "brief", "investigate"):
            self._json(400, {"ok": False, "error": "unknown verb (ask | brief | change | investigate | scout | loop)"})
            return
        problem, preamble = None, ""
        if verb == "investigate":
            # The problem record supplies the selection and the fixed task; the page sends only its id.
            key = self._state_key(req.get("state"))
            if key is None:
                self._json(400, {"ok": False, "error": "unknown state file"})
                return
            try:
                problem = problems.read_problem(TARGETS[key], req.get("problem"))
            except problems.ProblemError as e:
                self._json(404 if "not found" in str(e) else 400, {"ok": False, "error": str(e)})
                return
            except OSError as e:
                self._json(500, {"ok": False, "error": f"could not read the problem ({e.__class__.__name__})"})
                return
            if req.get("proposal") or req.get("elements") not in (None, []):
                self._json(400, {"ok": False, "error": "an investigation takes its selection from the problem record"})
                return
            req = dict(req, elements=["problem:" + problem["id"]] + list(problem["elements"]),
                       text=problem["description"] or problem["title"])
        els = req.get("elements")
        if (not isinstance(els, list) or not els or len(els) > actions.MAX_ELEMENTS
                or not all(isinstance(i, str) and 0 < len(i) <= 300 for i in els)):
            self._json(400, {"ok": False, "error": f"elements: 1 to {actions.MAX_ELEMENTS} element ids"})
            return
        text, proposal = req.get("text", ""), req.get("proposal", "")
        if (not isinstance(text, str) or not isinstance(proposal, str)
                or len(text) > actions.MAX_TEXT or len(proposal) > actions.MAX_TEXT):
            self._json(400, {"ok": False, "error": f"text and proposal must be strings of at most {actions.MAX_TEXT} characters"})
            return
        if "\x00" in text or "\x00" in proposal:
            self._json(400, {"ok": False, "error": "bad text"})
            return
        if proposal.strip() and verb != "brief":
            self._json(400, {"ok": False, "error": "a proposal belongs to a brief"})
            return
        preview = req.get("preview") is True
        if verb == "ask" and not text.strip() and not preview:
            self._json(400, {"ok": False, "error": "an ask needs a question"})
            return
        key = self._state_key(req.get("state"))
        if key is None:
            self._json(400, {"ok": False, "error": "unknown state file"})
            return
        reviewed = req.get("preview_hash"), req.get("source_fingerprint")
        if any(value is not None for value in reviewed) and not all(
                isinstance(value, str) and len(value) == 64 and all(c in "0123456789abcdef" for c in value)
                for value in reviewed):
            self._json(400, {"ok": False, "error": "preview hash and source fingerprint must both be supplied"})
            return
        state = self._load_model_state(key, force=not preview)
        if state is None:
            self._json(503, {"ok": False, "error": "the model is not available yet - try again in a moment"})
            return
        if not all(i in actions.Model(state).by_id for i in els):          # stale? rebuild once, then judge
            state = self._load_model_state(key, force=True) or state
        model = actions.Model(state)
        if problem is not None:
            # Elements that left the model since the problem was saved are named in the text, not sent as ids.
            gone = [i for i in els[1:] if i not in model.by_id]
            if gone:
                els = [i for i in els if i not in gone]
                text = text.rstrip() + "\n\n(Selected earlier but no longer in the model: " + ", ".join(gone) + ")"
        unknown = [i for i in els if i not in model.by_id]
        if unknown:
            self._json(400, {"ok": False, "error": "unknown element ids", "unknown": [u[:80] for u in unknown[:5]]})
            return
        project = TARGETS[key]
        if problem is not None:
            preamble = problems.investigate_preamble(problem, project, ROOT, state)
        inbox = INBOX_OVERRIDE or actions.inbox_path(project)
        # Detect changes during composition as well as changes since the person's preview.
        fingerprint = source_fingerprint(state, project, els)
        composed = actions.compose(state, project, verb, els, text, proposal, preamble)
        if fingerprint != source_fingerprint(state, project, els):
            self._json(409, {"ok": False, "error": "Project files changed while preparing the message. Review the preview and try again."})
            return
        plan = actions.prepare_delivery(composed, project, inbox)
        summary = actions.summary_line(verb, len(composed["elements"]), len(composed["likely_missing"]))
        prepared = {"ok": True, "preview": True, "summary": summary.replace(" queued", "", 1),
                    **plan, "source_fingerprint": fingerprint,
                    "likely_missing": composed["likely_missing"], "chars": len(composed["context_md"])}
        if preview:
            self._json(200, prepared)
            return
        if reviewed[0] is not None and reviewed != (plan["delivery_hash"], fingerprint):
            self._json(409, {**prepared, "ok": False,
                             "error": "Project files or context changed. Review the refreshed preview and Send again."})
            return
        try:
            entry = actions.new_entry(verb, composed["elements"], text, proposal, composed, key, plan=plan)
            entry["source_fingerprint"] = fingerprint
            entry["preview_verified"] = reviewed[0] is not None
            actions.append_inbox(inbox, entry)
        except ValueError as e:
            self._json(429 if "limit" in str(e) else 409, {"ok": False, "error": str(e)})
            return
        except (OSError, TimeoutError) as e:
            self._json(500, {"ok": False, "error": f"could not write the inbox ({e.__class__.__name__})"})
            return
        if problem is not None:
            try:            # the page then says "Views being prepared..."; the queued request stands either way
                problems.mark_investigation(project, problem["id"], entry["id"])
                _last.pop(key, None)
            except (problems.ProblemError, OSError, TimeoutError) as e:
                sys.stderr.write(f"itinerary: could not mark the investigation: {e!r}\n")
        self._json(200, {"ok": True, "id": entry["id"], "summary": summary,
                         "delivery_status": "queued", "delivery_hash": entry["delivery_hash"],
                         "likely_missing": len(composed["likely_missing"])})

    # ── Change intent (CHANGE.md): verb "change" through the same reviewed bridge; /__change for targets and
    # reconciliation. Nothing here writes a project file: Claude applies the reviewed request in its session.
    @staticmethod
    def _hex64(value) -> bool:
        return isinstance(value, str) and len(value) == 64 and all(c in "0123456789abcdef" for c in value)

    def _change_state(self, key: str, element_id: str, force: bool) -> dict | None:
        state = self._load_model_state(key, force=force)
        if state is not None and element_id not in actions.Model(state).by_id:
            state = self._load_model_state(key, force=True) or state
        return state

    def _change_action(self, req: dict):
        els = req.get("elements")
        if not isinstance(els, list) or len(els) != 1 or not isinstance(els[0], str) or not 0 < len(els[0]) <= 300:
            self._json(400, {"ok": False, "fallback": "brief",
                             "error": "Change works on exactly one selected element; use Brief for several."})
            return
        target_id, replacement, reason = req.get("target_id"), req.get("replacement"), req.get("reason", "")
        if not isinstance(target_id, str) or not 0 < len(target_id) <= MAX_CHANGE_TARGET_ID or "\x00" in target_id:
            self._json(400, {"ok": False, "error": "choose a change target"})
            return
        if (not isinstance(replacement, str) or not isinstance(reason, str)
                or len(replacement) > actions.MAX_TEXT or len(reason) > actions.MAX_TEXT):
            self._json(400, {"ok": False, "error": f"the new value and the reason are at most {actions.MAX_TEXT} characters"})
            return
        preview = req.get("preview") is True
        reviewed = req.get("preview_hash"), req.get("source_fingerprint"), req.get("base_hash")
        if not preview and not all(self._hex64(v) for v in reviewed):
            self._json(400, {"ok": False, "error": "Review the change preview (patch, impact and hashes) before sending."})
            return
        key = self._state_key(req.get("state"))
        if key is None:
            self._json(400, {"ok": False, "error": "unknown state file"})
            return
        state = self._change_state(key, els[0], force=not preview)
        if state is None:
            self._json(503, {"ok": False, "error": "the model is not available yet - try again in a moment"})
            return
        if els[0] not in actions.Model(state).by_id:
            self._json(400, {"ok": False, "error": "unknown element ids", "unknown": [els[0][:80]]})
            return
        project = TARGETS[key]
        inbox = INBOX_OVERRIDE or actions.inbox_path(project)

        def prepare():
            result = intent.prepare_change(state, project, target_id, replacement, reason)
            if result["target"]["source_element_id"] != els[0]:
                raise intent.IntentError("the change target does not belong to the selected element")
            fp = hashlib.sha256((source_fingerprint(state, project, els) + result["impact_fingerprint"])
                                .encode("utf-8")).hexdigest()
            return result, fp

        try:
            result, fingerprint = prepare()
            # Detect a file change during composition as well as since the person's preview.
            again, fingerprint_again = prepare()
        except intent.IntentError as e:
            self._json(400, {"ok": False, "error": str(e), "fallback": "brief"})
            return
        except OSError as e:
            self._json(500, {"ok": False, "error": f"could not read the target ({e.__class__.__name__})"})
            return
        if fingerprint != fingerprint_again or result["context_md"] != again["context_md"]:
            self._json(409, {"ok": False, "error": "Project files changed while preparing the change. Review it again."})
            return
        composed = {"context_md": result["context_md"], "likely_missing": [], "elements": list(els)}
        plan = actions.prepare_delivery(composed, project, inbox)
        label = result["target"]["label"]
        change = {k: result[k] for k in ("target", "before_value", "after_value", "before_text", "after_text",
                                         "patch_md", "patch_hash", "after_hash", "target_hash", "impacts",
                                         "summary", "gaps", "supporting_hashes")}
        prepared = {"ok": True, "preview": True, "verb": "change", "summary": f"Change · {label}", **plan,
                    "source_fingerprint": fingerprint, "likely_missing": [], "chars": len(result["context_md"]),
                    "change": change}
        if preview:
            self._json(200, prepared)
            return
        if reviewed[2] != result["target_hash"]:
            self._json(409, {**prepared, "ok": False, "stale": True,
                             "error": "The target changed since your preview. Review the refreshed current value "
                                      "and patch, then Send again."})
            return
        if reviewed[:2] != (plan["delivery_hash"], fingerprint):
            self._json(409, {**prepared, "ok": False,
                             "error": "Project files or impact evidence changed. Review the refreshed preview and Send again."})
            return
        try:
            entry = actions.new_entry("change", list(els), reason, "", composed, key, plan=plan)
            entry["source_fingerprint"] = fingerprint
            entry["preview_verified"] = True
            entry["change"] = intent.snapshot(result, state, project)
            actions.append_inbox(inbox, entry)
        except ValueError as e:
            self._json(429 if "limit" in str(e) else 409, {"ok": False, "error": str(e)})
            return
        except (OSError, TimeoutError) as e:
            self._json(500, {"ok": False, "error": f"could not write the inbox ({e.__class__.__name__})"})
            return
        self._json(200, {"ok": True, "id": entry["id"], "summary": f"Change queued · {label}",
                         "delivery_status": "queued", "delivery_hash": entry["delivery_hash"]})

    def _change(self):
        req = self._guarded_json(MAX_BODY)
        if req is None:
            return
        if not isinstance(req, dict) or req.get("operation") not in ("targets", "reconcile"):
            self._json(400, {"ok": False, "error": "unknown change operation"})
            return
        key = self._state_key(req.get("state"))
        if key is None:
            self._json(400, {"ok": False, "error": "unknown state file"})
            return
        project = TARGETS[key]
        if req["operation"] == "targets":
            els = req.get("elements")
            if not isinstance(els, list) or not els or not all(isinstance(i, str) and 0 < len(i) <= 300 for i in els):
                self._json(400, {"ok": False, "error": "elements: one element id"})
                return
            state = self._change_state(key, els[0], force=False)
            if state is None:
                self._json(503, {"ok": False, "error": "the model is not available yet - try again in a moment"})
                return
            try:
                targets = intent.discover(state, project, els)
                impact = intent.impact_for(state, project, els[0])
            except intent.IntentError as e:
                self._json(400, {"ok": False, "error": str(e), "fallback": "brief"})
                return
            except OSError as e:
                self._json(500, {"ok": False, "error": f"could not read the target ({e.__class__.__name__})"})
                return
            self._json(200, {"ok": True, "targets": targets, "impact": impact})
            return
        action_id = req.get("id")
        inbox = INBOX_OVERRIDE or actions.inbox_path(project)
        entry = next((o for _, o in actions._read_entries(inbox)
                      if o and o.get("id") == action_id and o.get("state", "") in ("", key)), None)
        if not isinstance(action_id, str) or entry is None:
            self._json(404, {"ok": False, "error": "message not found"})
            return
        if entry.get("verb") != "change" or not isinstance(entry.get("change"), dict):
            self._json(400, {"ok": False, "error": "this message is not a change request"})
            return
        state = self._load_model_state(key, force=True)
        if state is None:
            self._json(503, {"ok": False, "error": "the model could not be rebuilt - try again in a moment"})
            return
        try:
            report = intent.reconcile(state, project, entry["change"])
        except intent.IntentError as e:
            self._json(400, {"ok": False, "error": str(e)})
            return
        self._json(200, {"ok": True, "id": action_id, "reconciliation": report})

    def _actions(self):
        """Read receipts and retry through the same local-page boundary as queueing."""
        req = self._guarded_json(MAX_BODY)
        if req is None:
            return
        if not isinstance(req, dict) or req.get("operation") not in ("history", "detail", "retry"):
            self._json(400, {"ok": False, "error": "unknown message operation"})
            return
        key = self._state_key(req.get("state"))
        if key is None:
            self._json(400, {"ok": False, "error": "unknown state file"})
            return
        inbox = INBOX_OVERRIDE or actions.inbox_path(TARGETS[key])
        rows = [o for _, o in actions._read_entries(inbox) if o and o.get("state", "") in ("", key)]
        allowed = {o.get("id") for o in rows}
        operation = req["operation"]
        if operation == "history":
            self._json(200, {"ok": True, "entries": [o for o in actions.action_history(inbox)
                                                     if o.get("id") in allowed][-100:][::-1]})
            return
        action_id = req.get("id")
        if not isinstance(action_id, str) or len(action_id) > 120 or action_id not in allowed:
            self._json(404, {"ok": False, "error": "message not found"})
            return
        if operation == "detail":
            entry = next(o for o in rows if o.get("id") == action_id)
            entry.setdefault("delivery_status", "uncertain" if entry.get("delivered") else "queued")
            self._json(200, {"ok": True, "entry": entry})
            return
        entry = next(o for o in rows if o.get("id") == action_id)
        if entry.get("delivery_status") not in ("uncertain", "failed", "handed_over"):
            self._json(409, {"ok": False, "error": "only an unconfirmed or failed handoff can be retried"})
            return
        try:
            result = actions.retry(inbox, action_id)
        except ValueError as e:
            self._json(429 if "limit" in str(e) else 409, {"ok": False, "error": str(e)})
            return
        except (OSError, TimeoutError) as e:
            self._json(500, {"ok": False, "error": f"could not save retry ({e.__class__.__name__})"})
            return
        self._json(200, {"ok": True, **result})

    def _comments(self):
        req = self._guarded_json(MAX_ACTION_BODY)
        if req is None:
            return
        if not isinstance(req, dict) or req.get("operation") not in ("list", "create", "resolve", "reopen"):
            self._json(400, {"ok": False, "error": "unknown note operation"})
            return
        key = self._state_key(req.get("state"))
        if key is None:
            self._json(400, {"ok": False, "error": "unknown state file"})
            return
        project = COMMENTS_ROOT_OVERRIDE or TARGETS[key]
        operation = req["operation"]
        try:
            if operation == "list":
                notes = comments.list_comments(project, req.get("elements"))
                self._json(200, {"ok": True, "comments": notes})
                return
            if operation == "create":
                elements = comments._validate_elements(req.get("elements"))
                state = self._load_model_state(key, force=True)
                if state is None:
                    self._json(503, {"ok": False, "error": "the model is not available yet"})
                    return
                model = actions.Model(state)
                unknown = [eid for eid in elements if eid not in model.by_id]
                if unknown:
                    self._json(400, {"ok": False, "error": "unknown note anchors", "unknown": unknown})
                    return
                note = comments.create_comment(project, elements, req.get("text"))
            else:
                change = comments.resolve_comment if operation == "resolve" else comments.reopen_comment
                note = change(project, req.get("id"), req.get("revision"))
        except comments.CommentConflict as e:
            self._json(409, {"ok": False, "error": str(e)})
            return
        except comments.CommentError as e:
            self._json(400, {"ok": False, "error": str(e)})
            return
        except (OSError, TimeoutError) as e:
            self._json(500, {"ok": False, "error": f"could not access notes ({e.__class__.__name__})"})
            return
        self._json(200, {"ok": True, "comment": note})

    def _research_checks(self):
        """Save a research preference. Browser requests never import or execute a checker."""
        req = self._guarded_json(MAX_BODY)
        if req is None:
            return
        if not isinstance(req, dict) or type(req.get("enabled")) is not bool:
            self._json(400, {"ok": False, "error": "expected a research collection and enabled boolean"})
            return
        key = self._state_key(req.get("state"))
        if key is None:
            self._json(400, {"ok": False, "error": "unknown state file"})
            return
        state = self._load_model_state(key, force=True)
        if state is None:
            self._json(503, {"ok": False, "error": "the model is not available yet"})
            return
        collection = next((c for c in state.get("design_views", [])
                           if c.get("id") == req.get("collection") and c.get("research_checks", {}).get("available")), None)
        if collection is None:
            self._json(400, {"ok": False, "error": "choose a stage with a saved research network"})
            return
        try:
            research_checks.set_enabled(TARGETS[key], collection["id"], req["enabled"])
        except ValueError as exc:
            self._json(400, {"ok": False, "error": str(exc)})
            return
        except (OSError, TimeoutError):
            self._json(500, {"ok": False, "error": "could not save research preference"})
            return
        _last.pop(key, None)
        self._json(200, {"ok": True, "enabled": req["enabled"]})

    def _problems(self):
        """Problem records (problems.py): create / update / resolve / reopen. Views are written by Claude, never here."""
        req = self._guarded_json(MAX_ACTION_BODY)
        if req is None:
            return
        if not isinstance(req, dict) or req.get("operation") not in ("list", "create", "update", "resolve", "reopen"):
            self._json(400, {"ok": False, "error": "unknown problem operation"})
            return
        key = self._state_key(req.get("state"))
        if key is None:
            self._json(400, {"ok": False, "error": "unknown state file"})
            return
        project = TARGETS[key]
        operation = req["operation"]
        try:
            if operation == "list":
                self._json(200, {"ok": True, "problems": problems.list_problems(project)})
                return
            elements = req.get("elements")
            if elements is not None and operation in ("create", "update"):
                elements = problems._validate_elements(elements)
                if elements:
                    state = self._load_model_state(key, force=True)
                    if state is None:
                        self._json(503, {"ok": False, "error": "the model is not available yet"})
                        return
                    model = actions.Model(state)
                    unknown = [eid for eid in elements if eid not in model.by_id]
                    if unknown:
                        self._json(400, {"ok": False, "error": "unknown element ids", "unknown": unknown[:5]})
                        return
            if operation == "create":
                item = problems.create_problem(project, req.get("title"), req.get("description") or "", elements)
            elif operation == "update":
                item = problems.update_problem(project, req.get("id"), req.get("revision"), title=req.get("title"),
                                               description=req.get("description"), elements=elements)
            else:
                change = problems.resolve_problem if operation == "resolve" else problems.reopen_problem
                item = change(project, req.get("id"), req.get("revision"))
        except problems.ProblemConflict as e:
            self._json(409, {"ok": False, "error": str(e)})
            return
        except problems.ProblemError as e:
            self._json(404 if "not found" in str(e) else 400, {"ok": False, "error": str(e)})
            return
        except (OSError, TimeoutError) as e:
            self._json(500, {"ok": False, "error": f"could not save the problem ({e.__class__.__name__})"})
            return
        _last.pop(key, None)        # the next poll rebuilds state.json with the new record
        self._json(200, {"ok": True, "problem": item})

    # ── the change loop (CHANGE-LOOP.md): records through /__changes; scout / loop through the reviewed bridge ──
    def _change_loop_action(self, req: dict, verb: str):
        """verb scout | loop: the change record supplies the brief, the pointers and the fixed task; the page sends
        only the change id (plus the reviewed preview hashes on Send)."""
        key = self._state_key(req.get("state"))
        if key is None:
            self._json(400, {"ok": False, "error": "unknown state file"})
            return
        if req.get("elements") not in (None, []) or req.get("proposal") or req.get("text"):
            self._json(400, {"ok": False, "error": f"a {verb} takes its brief and pointers from the change record"})
            return
        project = TARGETS[key]
        try:
            change = changes.read_change(project, req.get("change"))
        except changes.ChangeError as e:
            self._json(404 if "not found" in str(e) else 400, {"ok": False, "error": str(e)})
            return
        except OSError as e:
            self._json(500, {"ok": False, "error": f"could not read the change ({e.__class__.__name__})"})
            return
        preview = req.get("preview") is True
        reviewed = req.get("preview_hash"), req.get("source_fingerprint")
        if any(value is not None for value in reviewed) and not all(self._hex64(value) for value in reviewed):
            self._json(400, {"ok": False, "error": "preview hash and source fingerprint must both be supplied"})
            return
        state = self._load_model_state(key, force=not preview)
        if state is None:
            self._json(503, {"ok": False, "error": "the model is not available yet - try again in a moment"})
            return
        known = changes.known_ids(state)

        def prepare():
            if verb == "scout":
                changes.check_can_scout(change)
                preamble = changes.scout_preamble(change, project, ROOT, state)
            else:
                preamble = changes.loop_preamble(change, project, ROOT, state, known)
            model = actions.Model(state)
            els = [p for p in change.get("pointers") or [] if p in model.by_id]
            fp = hashlib.sha256((source_fingerprint(state, project, els) + changes.record_fingerprint(project, change["id"]))
                                .encode("utf-8")).hexdigest()
            return els, actions.compose(state, project, verb, els, change["intent"], "", preamble), fp

        try:
            els, composed, fingerprint = prepare()
            # Detect a change during composition as well as since the person's preview.
            _, again, fingerprint_again = prepare()
        except changes.ChangeConflict as e:
            self._json(409, {"ok": False, "error": str(e), "change": change})
            return
        except changes.ChangeError as e:
            self._json(400, {"ok": False, "error": str(e), "change": change})
            return
        except OSError as e:
            self._json(500, {"ok": False, "error": f"could not read the change ({e.__class__.__name__})"})
            return
        if fingerprint != fingerprint_again or composed["context_md"] != again["context_md"]:
            self._json(409, {"ok": False, "error": "Project files changed while preparing the message. Review the preview and try again."})
            return
        inbox = INBOX_OVERRIDE or actions.inbox_path(project)
        plan = actions.prepare_delivery(composed, project, inbox)
        summary = actions.summary_line(verb, len(els), 0)
        prepared = {"ok": True, "preview": True, "verb": verb, "summary": summary.replace(" queued", "", 1), **plan,
                    "source_fingerprint": fingerprint, "likely_missing": [], "chars": len(composed["context_md"]),
                    "change": change}
        if preview:
            self._json(200, prepared)
            return
        if reviewed[0] is not None and reviewed != (plan["delivery_hash"], fingerprint):
            self._json(409, {**prepared, "ok": False,
                             "error": "The change record or project files changed. Review the refreshed preview and Send again."})
            return
        try:
            entry = actions.new_entry(verb, els, change["intent"], "", composed, key, plan=plan)
            entry["source_fingerprint"] = fingerprint
            entry["preview_verified"] = reviewed[0] is not None
            entry["change_id"] = change["id"]
            actions.append_inbox(inbox, entry)
        except ValueError as e:
            self._json(429 if "limit" in str(e) else 409, {"ok": False, "error": str(e)})
            return
        except (OSError, TimeoutError) as e:
            self._json(500, {"ok": False, "error": f"could not write the inbox ({e.__class__.__name__})"})
            return
        try:        # the page then says "Scouting…" / "Loop queued"; the queued request stands either way
            change = changes.mark_queued(project, change["id"], verb, entry["id"])
            _last.pop(key, None)
        except (changes.ChangeError, OSError, TimeoutError) as e:
            sys.stderr.write(f"itinerary: could not mark the change request: {e!r}\n")
        self._json(200, {"ok": True, "id": entry["id"], "summary": summary, "delivery_status": "queued",
                         "delivery_hash": entry["delivery_hash"], "likely_missing": 0, "change": change})

    def _changes(self):
        """Change records (changes.py): list / create / update / status / review / abandon. Revision-checked; scope.json
        and progress.jsonl are written by Claude through changes.py, never here."""
        req = self._guarded_json(MAX_ACTION_BODY)
        if req is None:
            return
        operations = ("list", "create", "update", "status", "review", "abandon", "feedback-change",
                      "approve-recipe", "run", "stop", "check", "review-result", "evidence", "quick-review", "confirm-observation")
        if not isinstance(req, dict) or req.get("operation") not in operations:
            self._json(400, {"ok": False, "error": "unknown change operation (" + " | ".join(operations) + ")"})
            return
        key = self._state_key(req.get("state"))
        if key is None:
            self._json(400, {"ok": False, "error": "unknown state file"})
            return
        project = TARGETS[key]
        operation = req["operation"]
        result: dict = {}
        try:
            if operation in ("feedback-change", "approve-recipe", "run", "stop", "check", "review-result", "evidence", "quick-review", "confirm-observation"):
                if operation == "feedback-change":
                    item = loop_checks.from_feedback(project, FEEDBACK_ROOT, req.get("feedback"), key,
                                                     req.get("intermittent") is True)
                else:
                    item = changes.read_change(project, req.get("id"))
                    if operation not in ("review-result", "evidence", "stop") and req.get("revision") != item["revision"]:
                        raise changes.ChangeConflict("the change changed; reload before continuing")
                    if operation == "approve-recipe":
                        item = loop_checks.approve_recipe(project, item["id"], item["revision"])
                    elif operation == "confirm-observation":
                        def confirm(c):
                            if not c.get("feedback", {}).get("intermittent"):
                                raise changes.ChangeError("this observation is not intermittent")
                            c["feedback"]["confirmed"] = changes._now_iso()
                        item = changes._mutate(project, item["id"], item["revision"], confirm)
                    elif operation == "quick-review":
                        state = self._load_model_state(key, force=True)
                        scope = changes.validate_scope(project, item["id"], changes.known_ids(state), item)
                        if not changes.tiny_scope(scope.get("scope")):
                            raise changes.ChangeError("this change needs scope review")
                        item, _ = changes.review_change(project, item["id"], item["revision"],
                                                        budget={"lines": min(12, item["budget"]["lines"]),
                                                                "turns": item["budget"]["turns"]},
                                                        known=changes.known_ids(state))
                    elif operation == "run":
                        result["run"] = loop_runner.start(project, item["id"], ROOT,
                                                          use_subscription=req.get("use_subscription") is True)
                        item = changes.read_change(project, item["id"])
                    elif operation == "stop":
                        result.update(loop_runner.stop(project, item["id"]))
                        item = changes.read_change(project, item["id"])
                    elif operation == "check":
                        result["receipt"] = loop_checks.run_check(project, item["id"], req.get("name"),
                                                                  req.get("phase", "final"), req.get("expect"))
                    elif operation == "review-result":
                        result["verification"] = loop_checks.review_summary(project, item["id"])
                    elif operation == "evidence":
                        if req.get("receipt"):
                            receipt = next((r for r in loop_checks.read_receipts(project, item["id"])
                                            if r["id"] == req["receipt"]), None)
                            if not receipt:
                                raise changes.ChangeError("receipt not found")
                            path = project / receipt["output"]
                            if not path.resolve().is_relative_to(changes.change_dir(project, item["id"]).resolve()):
                                raise changes.ChangeError("invalid receipt output path")
                            result["text"] = path.read_text(encoding="utf-8", errors="replace")[-128000:]
                        elif req.get("kind") == "run":
                            path = changes.change_dir(project, item["id"]) / "claude.log"
                            if not path.resolve().is_relative_to(changes.change_dir(project, item["id"]).resolve()):
                                raise changes.ChangeError("invalid session output path")
                            result["text"] = path.read_text(encoding="utf-8", errors="replace")[-128000:] if path.exists() else "No local session output yet."
                        else:
                            resume = loop_checks.read_resume(project, item["id"])
                            base = resume.get("base") or "HEAD"
                            tree = loop_checks.working_tree(project)
                            result["text"] = loop_checks.git(project, ["diff", "--no-ext-diff", base, tree]).decode(errors="replace")[:128000]
                _last.pop(key, None)
                self._json(200, {"ok": True, "change": item, **result})
                return
            if operation == "list":
                self._json(200, {"ok": True, "changes": changes.list_changes(project)})
                return
            known = None
            if operation in ("create", "update", "review"):
                state = self._load_model_state(key, force=True)
                if state is None:
                    self._json(503, {"ok": False, "error": "the model is not available yet"})
                    return
                known = changes.known_ids(state)
            if operation == "create":
                item = changes.create_change(project, intent=req.get("intent"), title=req.get("title"),
                                             done_when=req.get("done_when"), frozen=req.get("frozen"),
                                             tests_read_only=req.get("tests_read_only", True),
                                             budget=req.get("budget"), pointers=req.get("pointers"), known=known)
            elif operation == "update":
                fields = {k: req[k] for k in changes.EDITABLE if k in req}
                item = changes.update_change(project, req.get("id"), req.get("revision"), known=known, **fields)
            elif operation == "status":
                item = changes.set_status(project, req.get("id"), req.get("status"), req.get("revision"),
                                          reason=req.get("reason") if isinstance(req.get("reason"), str) else None)
            elif operation == "review":
                item, review = changes.review_change(project, req.get("id"), req.get("revision"),
                                                     promote=req.get("promote"), demote=req.get("demote"),
                                                     budget=req.get("budget"), cover=req.get("cover"),
                                                     scope_hash=req.get("scope_hash"), known=known)
                result["review"] = review
            else:
                run = loop_runner.state(project)
                if run.get("change") == req.get("id") and run.get("status") in ("starting", "running", "stopping"):
                    raise changes.ChangeError("stop this page's Claude process before abandoning the change")
                item = changes.abandon_change(project, req.get("id"), req.get("revision"))
        except changes.ChangeConflict as e:
            self._json(409, {"ok": False, "error": str(e), "change": getattr(e, "current", None)})
            return
        except changes.ChangeError as e:
            body = {"ok": False, "error": str(e)}
            if getattr(e, "unknown", None):
                body["unknown"] = e.unknown
            self._json(404 if "not found" in str(e) else 400, body)
            return
        except (OSError, TimeoutError) as e:
            self._json(500, {"ok": False, "error": f"could not save the change ({e.__class__.__name__})"})
            return
        _last.pop(key, None)        # the next poll rebuilds state.json with the new record
        self._json(200, {"ok": True, "change": item, **result})

    def do_HEAD(self):
        if self._hidden(self._rel()):
            self.send_error(404)
            return
        super().do_HEAD()

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def guess_type(self, path):
        t = super().guess_type(path)
        # documents and source code are shown as text (a .py / .ts would otherwise download or be run as a script)
        if str(path).endswith((".md", ".jsonl", ".txt", ".yaml", ".yml", ".py", ".ts", ".tsx", ".jsx", ".go", ".rs",
                               ".java", ".kt", ".rb", ".cs", ".swift", ".sh", ".toml")):
            return "text/plain; charset=utf-8"
        if str(path).endswith((".woff", ".woff2")):   # the page's self-hosted face (fonts/)
            return "font/woff2" if str(path).endswith(".woff2") else "font/woff"
        return t

    def log_message(self, fmt, *args):  # quiet: the page polls every few seconds
        if args and str(args[1]).startswith(("4", "5")) and "state.json" not in str(args[0]):
            super().log_message(fmt, *args)


def main() -> int:
    ap = argparse.ArgumentParser(description="Serve the itinerary page for this project (localhost only).")
    ap.add_argument("--port", type=int, default=8765)
    ap.add_argument("--inbox", default=None, help="write /__action entries to this file instead of the project's "
                                                  "specs/.pipeline-state/inbox.jsonl (tests)")
    ap.add_argument("--comments-root", default=None, help="save notes under this isolated project directory (tests)")
    ap.add_argument("--demo-root", default=None, help="serve ?state=demo/state.json from this copy of itinerary/demo, "
                                                      "with its state.json kept inside the copy (tests)")
    ap.add_argument("--feedback-root", default=None, help="save testing feedback in this folder (default itinerary/feedback)")
    ap.add_argument("--granola-root", default=None, help="reuse this Granola project's offline Parakeet transcription setup")
    ap.add_argument("--testing", action="store_true", help="show the testing-feedback panel")
    ap.add_argument("--project-store", default=None, help="local project registry and analysis cache directory")
    args = ap.parse_args()
    global INBOX_OVERRIDE, COMMENTS_ROOT_OVERRIDE, FEEDBACK_ROOT, GRANOLA_ROOT, TESTING, PROJECTS
    PROJECTS = projects.Store(Path(args.project_store) if args.project_store else projects.default_store())
    for record in PROJECTS.records():
        if Path(record["path"]).is_dir():
            register_target(record)
    TESTING = args.testing
    if args.feedback_root:
        FEEDBACK_ROOT = Path(args.feedback_root).resolve()
    if args.granola_root:
        GRANOLA_ROOT = Path(args.granola_root).resolve()
    if args.inbox:
        INBOX_OVERRIDE = Path(args.inbox).resolve()
    if args.comments_root:
        COMMENTS_ROOT_OVERRIDE = Path(args.comments_root).resolve()
    if args.demo_root:
        copy_root = Path(args.demo_root).resolve()
        if not copy_root.is_dir():
            print(f"itinerary: --demo-root {copy_root} is not a folder", file=sys.stderr)
            return 1
        TARGETS["itinerary/demo/state.json"] = copy_root
        STATE_FILES["itinerary/demo/state.json"] = copy_root / "state.json"
    handler = functools.partial(Handler, directory=str(ROOT))
    try:
        srv = ThreadingHTTPServer(("127.0.0.1", args.port), handler)
    except OSError as e:
        print(f"itinerary: cannot listen on port {args.port} ({e}). Already running? Try --port 8766.", file=sys.stderr)
        return 1
    for rel in TARGETS:
        if rel.startswith("itinerary/projects/"):
            continue  # Recent projects are indexed on demand, not all at startup.
        if rel == "itinerary/state.json" or (ROOT / rel).parent.is_dir():
            regenerate(rel)
            _last.pop(rel, None)
    print(f"Grex: http://localhost:{args.port}/itinerary/   (project: {ROOT})   Ctrl+C to stop", flush=True)
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        loop_runner.shutdown()
        srv.server_close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
