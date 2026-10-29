"""Local project registry. Opening a project reads it; indexes live in the app cache."""
from __future__ import annotations

import hashlib
import json
import os
import shutil
import subprocess
import sys
import threading
from datetime import datetime, timezone
from pathlib import Path


class ProjectError(ValueError):
    pass


def default_store() -> Path:
    return Path(os.environ.get("LOCALAPPDATA") or Path.home() / ".local/share") / "Grex" / "projects"


class Store:
    def __init__(self, directory: Path):
        self.directory = Path(directory)
        self.lock = threading.RLock()

    def records(self) -> list[dict]:
        try:
            data = json.loads((self.directory / "projects.json").read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return []
        return [r for r in data if isinstance(r, dict) and isinstance(r.get("path"), str)
                and r.get("id") == self.project_id(Path(r["path"]))] if isinstance(data, list) else []

    @staticmethod
    def project_id(root: Path) -> str:
        return hashlib.sha256(os.path.normcase(str(root.resolve())).encode("utf-8")).hexdigest()[:24]

    def register(self, raw: str) -> dict:
        if not isinstance(raw, str) or not raw.strip() or len(raw) > 2048 or "\0" in raw:
            raise ProjectError("Choose a software folder or enter its absolute path.")
        path = Path(raw.strip().strip('"')).expanduser()
        if not path.is_absolute():
            raise ProjectError("Enter an absolute folder path.")
        try:
            path = path.resolve(strict=True)
            if not path.is_dir():
                raise ProjectError("Choose a folder, not a file.")
            # Verify directory access without reading or executing any source.
            next(path.iterdir(), None)
        except OSError:
            raise ProjectError("That folder cannot be read or no longer exists.") from None
        if path == Path(path.anchor):
            raise ProjectError("Choose the software's folder rather than an entire drive.")
        record = {"id": self.project_id(path), "name": path.name, "path": str(path),
                  "opened": datetime.now(timezone.utc).isoformat()}
        with self.lock:
            records = [r for r in self.records() if r["id"] != record["id"]]
            records.insert(0, record)
            self.directory.mkdir(parents=True, exist_ok=True)
            temp = self.directory / "projects.json.tmp"
            temp.write_text(json.dumps(records[:30], ensure_ascii=False, indent=2), encoding="utf-8")
            temp.replace(self.directory / "projects.json")
        return record

    def state_path(self, record: dict) -> Path:
        return self.directory / record["id"] / "state.json"

    def create(self, raw: str, idea: str, framework: Path) -> dict:
        if not isinstance(raw, str) or not raw.strip() or "\0" in raw:
            raise ProjectError("Enter the absolute path for a new project folder.")
        path = Path(raw.strip().strip('"')).expanduser()
        if not path.is_absolute() or not path.parent.is_dir():
            raise ProjectError("Choose a new folder inside an existing parent folder.")
        if not isinstance(idea, str) or not idea.strip() or len(idea) > 16000:
            raise ProjectError("Describe what you want to build (up to 16,000 characters).")
        if not (framework / "00-START-HERE.md").is_file():
            raise ProjectError("The Jacquard framework entry point is missing from this installation.")
        try:
            path.mkdir(exist_ok=False)
        except FileExistsError:
            raise ProjectError("That folder already exists. Use Open software folder for an existing project, or choose a new folder name.") from None
        path = path.resolve()
        (path / "input").mkdir()
        (path / "input/idea.md").write_text(idea.strip() + "\n", encoding="utf-8")
        (path / "specs").mkdir()
        (path / "specs/grex-workspace.json").write_text(json.dumps({"version": 1, "kind": "jacquard-new-project",
            "framework": str(framework.resolve())}, indent=2), encoding="utf-8")
        (path / "CLAUDE.md").write_text(
            "# New Jacquard project\n\nThis directory is the target project, not the framework checkout.\n"
            f"Read the orchestrator entry point at `{framework.resolve() / '00-START-HERE.md'}`.\n"
            f"Resolve its pipeline, bootstrap and template references against `{framework.resolve()}`; write project outputs here.\n"
            "Read `input/idea.md` for the person's idea. Follow the new-project welcome and all normal gates.\n"
            "No stage has run, no architecture has been chosen, and no implementation has been approved.\n",
            encoding="utf-8")
        return self.register(str(path))

    @staticmethod
    def state_key(record: dict) -> str:
        return f"itinerary/projects/{record['id']}/state.json"


def pick_folder(initial: str | None = None) -> str | None:
    """Explicit user-invoked native picker, in a separate UI process."""
    if sys.platform != "win32":
        raise ProjectError("Enter the folder path below. The native picker currently supports Windows.")
    bundled = Path(sys.executable).resolve().parents[1] / "native/powershell/pwsh.exe"
    runtime = str(bundled) if bundled.is_file() else shutil.which("pwsh.exe")
    if not runtime:
        raise ProjectError("The modern folder chooser needs PowerShell 7. Enter or paste the folder path instead.")
    env = os.environ.copy()
    env.pop("GREX_PICKER_INITIAL", None)
    if isinstance(initial, str) and len(initial) < 2048:
        candidate = Path(initial).expanduser()
        if candidate.is_absolute() and candidate.is_dir():
            env["GREX_PICKER_INITIAL"] = str(candidate.resolve())
    script = """$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName PresentationFramework
$picker = [Microsoft.Win32.OpenFolderDialog]::new()
$picker.Title = 'Choose software folder · Grex'
$picker.Multiselect = $false
$picker.ClientGuid = [Guid]'d6b7164b-bf41-46e8-998a-46623a3f63a0'
if ($env:GREX_PICKER_INITIAL) { $picker.InitialDirectory = $env:GREX_PICKER_INITIAL }
if ($picker.ShowDialog()) { [Console]::Write($picker.FolderName) }
"""
    try:
        # The desktop launcher hides its console. Override its inherited show state
        # for the common dialog; CREATE_NO_WINDOW still suppresses a console window.
        startup = subprocess.STARTUPINFO()
        startup.dwFlags |= subprocess.STARTF_USESHOWWINDOW
        startup.wShowWindow = 1  # SW_SHOWNORMAL
        result = subprocess.run([runtime, "-NoProfile", "-STA", "-Command", script],
                                capture_output=True, timeout=180, creationflags=subprocess.CREATE_NO_WINDOW,
                                startupinfo=startup, env=env)
    except (OSError, subprocess.TimeoutExpired):
        raise ProjectError("The folder picker could not open. Enter the folder path instead.") from None
    if result.returncode:
        raise ProjectError("The folder picker could not open. Enter the folder path instead.")
    return result.stdout.decode("utf-8-sig").strip() or None
