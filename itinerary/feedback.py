"""Local testing feedback, frozen page context, and Granola's offline speech helper.

No model imports or inference at server startup. Recordings survive transcription failure.
All paths are server-owned; the browser supplies UUIDs, never filesystem paths.
"""
from __future__ import annotations

import base64
import hashlib
import html
import io
import json
import os
import re
import shutil
import subprocess
import tempfile
import threading
import uuid
import wave
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urlsplit

MAX_BODY = 22 * 1024 * 1024
MAX_AUDIO = 12 * 1024 * 1024
MAX_PAGE = 3 * 1024 * 1024
MAX_STATE = 5 * 1024 * 1024
MAX_PHOTO = 4 * 1024 * 1024
MAX_SECONDS = 120
_store_lock = threading.RLock()
_speech_lock = threading.Lock()


class FeedbackError(ValueError):
    pass


def _id(value):
    if not isinstance(value, str) or not re.fullmatch(r"[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}", value):
        raise FeedbackError("Invalid feedback ID.")
    return value


def _directory(root: Path, *parts) -> Path:
    root = root.resolve()
    candidate = root.joinpath(*parts)
    # Reject symlinks/junctions escaping the feedback store, including existing entries.
    try:
        candidate.resolve().relative_to(root)
    except (ValueError, OSError, RuntimeError):
        raise FeedbackError("Feedback path leaves its folder.") from None
    return candidate


def _json_bytes(value, limit):
    data = json.dumps(value, ensure_ascii=False, indent=2, allow_nan=False).encode("utf-8")
    if len(data) > limit:
        raise FeedbackError("Page context is too large; your draft is still in the panel.")
    return data


def _atomic_json(path: Path, value):
    temporary = path.with_name(path.name + ".tmp")
    temporary.write_bytes(_json_bytes(value, MAX_STATE))
    os.replace(temporary, path)


def _decode(value, limit, kind):
    if not isinstance(value, str) or len(value) > (limit + 2) // 3 * 4:
        raise FeedbackError(f"{kind} is too large or missing.")
    try:
        data = base64.b64decode(value, validate=True)
    except ValueError:
        raise FeedbackError(f"Invalid {kind} encoding.") from None
    if not data or len(data) > limit:
        raise FeedbackError(f"{kind} is too large or empty.")
    return data


def validate_wav(value):
    data = _decode(value, MAX_AUDIO, "Recording")
    try:
        with wave.open(io.BytesIO(data), "rb") as wav:
            if wav.getcomptype() != "NONE" or wav.getsampwidth() != 2 or wav.getnchannels() != 1:
                raise FeedbackError("Recordings must be mono, 16-bit PCM WAV.")
            rate, frames = wav.getframerate(), wav.getnframes()
            if not 8000 <= rate <= 96000 or not 0 < frames <= rate * MAX_SECONDS:
                raise FeedbackError("Recordings can be up to two minutes long.")
            if len(wav.readframes(frames)) != frames * 2:
                raise FeedbackError("The recording is incomplete.")
    except (wave.Error, EOFError):
        raise FeedbackError("Invalid WAV recording.") from None
    return data


def _snapshot(req, state_key):
    snapshot = req.get("snapshot")
    if not isinstance(snapshot, dict):
        raise FeedbackError("The page snapshot is missing.")
    context = snapshot.get("context")
    state = snapshot.get("state")
    page = snapshot.get("html")
    if not isinstance(context, dict) or not isinstance(state, dict) or not isinstance(page, str):
        raise FeedbackError("The page snapshot is incomplete.")
    url = context.get("url")
    if not isinstance(url, str) or len(url) > 4096:
        raise FeedbackError("The page URL is missing.")
    parsed = urlsplit(url)
    if parsed.scheme != "http" or parsed.hostname not in ("localhost", "127.0.0.1") or parsed.username or parsed.password:
        raise FeedbackError("Feedback must describe a local viewer page.")
    if not page.strip() or len(page.encode("utf-8")) > MAX_PAGE:
        raise FeedbackError("The page snapshot is empty or too large.")
    # Saved HTML is an inert inspection artifact, never served by the live application.
    # Prefix our policy before any client-supplied markup; deny script, network and forms.
    policy = '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; img-src data:; font-src data:; form-action \'none\'; base-uri \'none\'; script-src \'none\'">'
    page = "<!doctype html>\n" + policy + page.removeprefix("<!doctype html>")
    context = {**context, "state_file": state_key, "capture_source": "browser-reported frozen page"}
    return page.encode("utf-8"), _json_bytes(context, 100 * 1024), _json_bytes(state, MAX_STATE)


def _photo(req):
    raw = req.get("photo")
    if raw is None:
        return None
    data = _decode(raw, MAX_PHOTO, "Photo")
    if not data.startswith(b"\xff\xd8\xff") or not data.endswith(b"\xff\xd9"):
        raise FeedbackError("The photo must be a JPEG image.")
    return data


def _digest(req, state_key):
    return hashlib.sha256(_json_bytes({"request": req, "state": state_key}, MAX_BODY)).hexdigest()


def _record(root, recording_id):
    folder = _directory(root, ".recordings", _id(recording_id))
    try:
        metadata = json.loads((folder / "recording.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        raise FeedbackError("Saved recording not found; try recording again.") from None
    return folder, metadata


def record(root: Path, req, state_key):
    recording_id = _id(req.get("id"))
    audio = validate_wav(req.get("audio"))
    page, context, state = _snapshot(req, state_key)
    fingerprint = _digest(req, state_key)
    with _store_lock:
        destination = _directory(root, ".recordings", recording_id)
        if destination.exists():
            _, meta = _record(root, recording_id)
            if meta.get("request_hash") != fingerprint:
                raise FeedbackError("This recording ID already contains different audio or context.")
            return {"ok": True, "recording": recording_id, "status": "recorded"}
        destination.parent.mkdir(parents=True, exist_ok=True)
        temporary = Path(tempfile.mkdtemp(prefix=".pending-", dir=destination.parent))
        try:
            (temporary / "audio.wav").write_bytes(audio)
            (temporary / "page.html").write_bytes(page)
            (temporary / "context.json").write_bytes(context)
            (temporary / "state.json").write_bytes(state)
            _atomic_json(temporary / "recording.json", {"id": recording_id, "created_at": _now(),
                         "state_file": state_key, "request_hash": fingerprint, "status": "recorded"})
            os.rename(temporary, destination)
        finally:
            if temporary.exists():
                shutil.rmtree(temporary)
    return {"ok": True, "recording": recording_id, "status": "recorded"}


def _now():
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def speech_config(granola: Path | None):
    if granola is None:
        return {"available": False, "error": "Granola speech setup not found. Text feedback still works."}
    granola = granola.resolve()
    script = granola / "scripts/transcribe-local.py"
    python = Path(os.environ.get("MARGIN_PYTHON") or str(Path.home() / ".cache/codex-runtimes/codex-primary-runtime/dependencies/python/python.exe"))
    model_root = Path(os.environ.get("PARAKEET_MODELS_DIR") or str(Path.home() / ".cache/openwhispr/parakeet-models"))
    settings_file = Path(os.environ.get("ITINERARY_GRANOLA_DATA_DIR") or str(granola / "data")) / "workspace.json"
    try:
        if settings_file.stat().st_size > 64 * 1024 * 1024:
            raise FeedbackError("Granola settings file is too large.")
        settings = json.loads(settings_file.read_text(encoding="utf-8")).get("settings", {})
    except FileNotFoundError:
        settings = {}
    except (OSError, ValueError, AttributeError):
        return {"available": False, "error": "Could not read Granola speech settings. Text feedback still works."}
    model = settings.get("speechModel", "parakeet-tdt-0.6b-v3")
    if settings.get("speechProvider", "parakeet") != "parakeet":
        return {"available": False, "error": "Granola is not using offline Parakeet. This panel supports its local Parakeet setup."}
    if not isinstance(model, str) or not re.fullmatch(r"[\w.-]{1,150}", model) or model in (".", ".."):
        return {"available": False, "error": "Granola's speech model setting is invalid."}
    model_dir = model_root / model
    required = [python, script, granola / ".runtime/python-site/sherpa_onnx", *[
                model_dir / f for f in ("encoder.int8.onnx", "decoder.int8.onnx", "joiner.int8.onnx", "tokens.txt")]]
    if not all(p.exists() for p in required):
        return {"available": False, "error": "Granola's local speech helper or model files are missing. Text feedback still works."}
    return {"available": True, "model": model, "engine": "offline Parakeet", "python": python,
            "script": script, "model_dir": model_dir, "root": granola}


def speech_status(granola):
    return {k: v for k, v in speech_config(granola).items() if k in ("available", "model", "engine", "error")}


def transcribe(root, recording_id, state_key, granola):
    folder, metadata = _record(root, recording_id)
    if metadata.get("state_file") != state_key:
        raise FeedbackError("The recording belongs to a different project view.")
    output = folder / "transcription.json"
    if output.exists():
        result = json.loads(output.read_text(encoding="utf-8"))
        return {"ok": True, "recording": recording_id, **result}
    config = speech_config(granola)
    if not config["available"]:
        return {"ok": False, "recording": recording_id, "error": config["error"], "audio_saved": True}
    if not _speech_lock.acquire(blocking=False):
        return {"ok": False, "recording": recording_id, "error": "Another recording is transcribing. Retry in a moment.", "audio_saved": True}
    try:
        # Result is separate from diagnostic stdout. Avoid unbounded subprocess output in memory.
        with tempfile.TemporaryDirectory(prefix="jacquard-speech-") as work:
            result_path = Path(work) / "result.json"
            args = [str(config["python"]), "-B", str(config["script"]), "--audio", str(folder / "audio.wav"),
                    "--model-dir", str(config["model_dir"]), "--result-json", str(result_path)]
            kwargs = {"creationflags": subprocess.CREATE_NO_WINDOW} if os.name == "nt" else {}
            with (Path(work) / "diagnostic.txt").open("wb") as diagnostic:
                process = subprocess.run(args, cwd=config["root"], stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                                         stderr=diagnostic, timeout=180, **kwargs)
            if process.returncode != 0 or not result_path.exists():
                raise FeedbackError("Local transcription failed. Your audio is saved; retry or save a text note with it.")
            if result_path.stat().st_size > 1024 * 1024:
                raise FeedbackError("The speech helper returned an oversized result.")
            result = json.loads(result_path.read_text(encoding="utf-8"))
            if not isinstance(result.get("text"), str) or not result["text"].strip() or not isinstance(result.get("segments"), list):
                raise FeedbackError("No speech was detected. Your audio is saved.")
            result.update({"engine": config["engine"], "model": config["model"], "transcribed_at": _now()})
            with _store_lock:
                _atomic_json(output, result)
                _atomic_json(folder / "recording.json", {**metadata, "status": "transcribed"})
            return {"ok": True, "recording": recording_id, **result}
    except (OSError, ValueError, subprocess.TimeoutExpired) as error:
        message = str(error) if isinstance(error, FeedbackError) else "Local transcription did not finish. Your audio is saved; retry or save a text note with it."
        with _store_lock:
            _atomic_json(folder / "recording.json", {**metadata, "status": "error", "error": message})
        return {"ok": False, "recording": recording_id, "error": message, "audio_saved": True}
    finally:
        _speech_lock.release()


def save(root: Path, req, state_key):
    entry_id = _id(req.get("id"))
    text = req.get("text", "")
    if not isinstance(text, str) or len(text) > 16000:
        raise FeedbackError("Feedback can contain up to 16,000 characters.")
    recording_id = req.get("recording")
    recording = None
    if recording_id is not None:
        recording, recording_meta = _record(root, recording_id)
        if recording_meta.get("state_file") != state_key:
            raise FeedbackError("The recording belongs to a different project view.")
    if not text.strip() and recording is None:
        raise FeedbackError("Write a note or record your feedback first.")
    photo = _photo(req)
    photo_context = req.get("photo_context")
    if photo is not None and (not isinstance(photo_context, dict) or len(_json_bytes(photo_context, 16 * 1024)) > 16 * 1024):
        raise FeedbackError("The photo capture context is missing.")
    # A recording always keeps its original frozen page, even after navigation.
    if recording is None:
        page, context, state = _snapshot(req, state_key)
    else:
        page, context, state = [(recording / name).read_bytes() for name in ("page.html", "context.json", "state.json")]
    fingerprint = _digest(req, state_key)
    with _store_lock:
        destination = _directory(root, entry_id)
        if destination.exists():
            metadata = json.loads((destination / "feedback.json").read_text(encoding="utf-8"))
            if metadata.get("request_hash") != fingerprint:
                raise FeedbackError("This feedback ID was already saved with different content. Start a new note.")
            return {"ok": True, "id": entry_id, "folder": str(destination), "created_at": metadata["created_at"]}
        root.mkdir(parents=True, exist_ok=True)
        temporary = Path(tempfile.mkdtemp(prefix=".pending-", dir=root))
        try:
            files = {"page.html": page, "context.json": context, "state.json": state}
            if photo is not None:
                files["photo.jpg"] = photo
            if recording is not None:
                for name in ("audio.wav", "transcription.json", "recording.json"):
                    if (recording / name).exists():
                        files[name] = (recording / name).read_bytes()
            parsed_context = json.loads(context)
            created = _now()
            files["note.md"] = (f"# Testing feedback\n\nSaved: {created}\n\nPage: {parsed_context['url']}\n\n"
                                 + (text.strip() or "(Audio feedback; transcription unavailable.)") + "\n").encode("utf-8")
            for name, data in files.items():
                (temporary / name).write_bytes(data)
            _atomic_json(temporary / "feedback.json", {"schema_version": 1, "id": entry_id, "created_at": created,
                         "text": text, "state_file": state_key, "recording": recording_id, "request_hash": fingerprint,
                         "photo_context": photo_context if photo is not None else None,
                         "page_url": parsed_context["url"], "files": {name: {"bytes": len(data), "sha256": hashlib.sha256(data).hexdigest()}
                                                                     for name, data in files.items()}})
            os.rename(temporary, destination)
        finally:
            if temporary.exists():
                shutil.rmtree(temporary)
    return {"ok": True, "id": entry_id, "folder": str(destination), "created_at": created}


def history(root):
    if not root.exists():
        return []
    result = []
    with _store_lock:
        folders = sorted((p for p in root.iterdir() if p.is_dir() and not p.name.startswith(".")),
                         key=lambda p: p.stat().st_mtime, reverse=True)
        for folder in folders[:20]:
            try:
                _id(folder.name)
                folder = _directory(root, folder.name)
                path = folder / "feedback.json"
                if path.stat().st_size > 128 * 1024:
                    continue
                meta = json.loads(path.read_text(encoding="utf-8"))
                result.append({key: meta.get(key) for key in ("id", "created_at", "text", "page_url", "recording")})
            except (OSError, ValueError):
                continue
    return result
