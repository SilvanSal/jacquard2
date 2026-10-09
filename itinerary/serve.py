#!/usr/bin/env python3
"""serve.py — tiny local server for the itinerary page (pure standard library).

    python itinerary/serve.py              # then open http://localhost:8765/itinerary/
    python itinerary/serve.py --port 9000

Serves the project folder (the parent of itinerary/) on 127.0.0.1 only, so the page can show the
project's own files. Compared with plain `python -m http.server` it:
  * regenerates state.json on demand when the page polls it (at most every ~2 s), so the page is
    live even between hook events (new files, an updated resume note, recorded answers);
  * refuses hidden paths (.env, .git/, .claude/ …) except specs/.pipeline-state/ — the page never
    needs secrets, and nothing should hand them to a browser tab;
  * sends no-cache headers and redirects / to /itinerary/;
  * lets the page open a project file or folder on this computer: POST /__open {path, action: "reveal" | "open"}
    shows a file selected in the file manager (reveal) or opens it with its default app (open); a folder
    (the graph view's folder nodes) is opened in the file manager for either action.
The bundled demo is at /itinerary/?state=demo/state.json.

/__open is guarded: 127.0.0.1 only; Host (and Origin, when sent) must be localhost / 127.0.0.1 on this
port; a random per-process token (handed to the page by GET /__config, which other sites cannot read —
no CORS headers) must be sent as X-Itinerary-Token; JSON body only; the path must resolve to an existing
file or folder inside the project folder (not the project folder itself) and not be hidden (.env, .git/,
.claude/ …); nothing goes through a shell.
"""
from __future__ import annotations

import argparse
import functools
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

_spec = importlib.util.spec_from_file_location("itinerary_build_state", HERE / "build-state.py")
bs = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(bs)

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
            bs.build(repo, ROOT / rel)
        except Exception as e:  # never break serving; the old state.json stays
            sys.stderr.write(f"itinerary: state rebuild failed: {e!r}\n")


class Handler(SimpleHTTPRequestHandler):
    def _rel(self) -> str:
        return unquote(urlsplit(self.path).path).lstrip("/")

    def _hidden(self, rel: str) -> bool:
        parts = [p for p in rel.replace("\\", "/").split("/") if p]
        for i, p in enumerate(parts):
            if p.startswith(".") and not (p == ".pipeline-state" and i > 0 and parts[i - 1] == "specs"):
                return True
        return False

    def do_GET(self):
        rel = self._rel()
        if rel == "__config":
            self._config()
            return
        if rel in ("", "index.html"):
            self.send_response(302)
            self.send_header("Location", "/itinerary/")
            self.end_headers()
            return
        if self._hidden(rel) or ".." in rel.split("/"):
            self.send_error(404, "Not served (hidden path)")
            return
        if rel in TARGETS:
            regenerate(rel)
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
        self.wfile.write(body)

    def _config(self):
        if not self._local_host():
            self._json(403, {"ok": False, "error": "local pages only"})
            return
        self._json(200, {"token": TOKEN, "platform": platform_name(), "actions": ["reveal", "open"],
                         "folders": True, "editor": bool(shutil.which("code"))})

    def _resolve(self, raw: str) -> Path | None:
        """An existing, non-hidden file or folder inside the project folder (not the folder itself) — else None."""
        if not isinstance(raw, str) or not raw or "\x00" in raw or len(raw) > 1024:
            return None
        cand = Path(raw)
        if not cand.is_absolute():
            cand = ROOT / raw.lstrip("/\\")
        try:
            target = cand.resolve(strict=True)
            rel = target.relative_to(ROOT.resolve()).as_posix()
        except (OSError, ValueError, RuntimeError):
            return None
        if rel in ("", ".") or not (target.is_file() or target.is_dir()) or self._hidden(rel):
            return None
        return target

    def do_POST(self):
        if self._rel() != "__open":
            self.send_error(405)
            return
        if not self._local_host():
            self._json(403, {"ok": False, "error": "local pages only"})
            return
        if not hmac.compare_digest(self.headers.get("X-Itinerary-Token") or "", TOKEN):
            self._json(403, {"ok": False, "error": "bad or missing token (reload the page)"})
            return
        if not (self.headers.get("Content-Type") or "").lower().startswith("application/json"):
            self._json(415, {"ok": False, "error": "JSON only"})
            return
        try:
            n = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            n = -1
        if n <= 0 or n > MAX_BODY:
            self._json(400, {"ok": False, "error": "bad request"})
            return
        try:
            req = json.loads(self.rfile.read(n).decode("utf-8"))
        except (ValueError, UnicodeDecodeError):
            self._json(400, {"ok": False, "error": "bad request"})
            return
        action = req.get("action") if isinstance(req, dict) else None
        if action not in ("reveal", "open"):
            self._json(400, {"ok": False, "error": "unknown action"})
            return
        target = self._resolve(req.get("path"))
        if target is None:
            self._json(403, {"ok": False, "error": "not a file or folder inside this project"})
            return
        try:
            launch(target, action, "code" if req.get("editor") == "code" else None)
        except OSError as e:
            self._json(500, {"ok": False, "error": f"could not start the {'file manager' if action == 'reveal' else 'app'} ({e.__class__.__name__})"})
            return
        self._json(200, {"ok": True, "action": action, "kind": "folder" if target.is_dir() else "file"})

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
    args = ap.parse_args()
    handler = functools.partial(Handler, directory=str(ROOT))
    try:
        srv = ThreadingHTTPServer(("127.0.0.1", args.port), handler)
    except OSError as e:
        print(f"itinerary: cannot listen on port {args.port} ({e}). Already running? Try --port 8766.", file=sys.stderr)
        return 1
    for rel in TARGETS:
        if rel == "itinerary/state.json" or (ROOT / rel).parent.is_dir():
            regenerate(rel)
            _last.pop(rel, None)
    print(f"Itinerary: http://localhost:{args.port}/itinerary/   (project: {ROOT})   Ctrl+C to stop", flush=True)
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass
    return 0


if __name__ == "__main__":
    sys.exit(main())
