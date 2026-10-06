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
  * sends no-cache headers and redirects / to /itinerary/.
The bundled demo is at /itinerary/?state=demo/state.json.
"""
from __future__ import annotations

import argparse
import functools
import importlib.util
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
        if str(path).endswith((".md", ".jsonl", ".txt", ".yaml", ".yml")):
            return "text/plain; charset=utf-8"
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
