#!/usr/bin/env python3
"""change-guard.py — the decision behind hooks/change-guard.sh (PreToolUse; CHANGE-LOOP.md).

While a change loop runs, `specs/changes/active.json` = {change, frozen: [paths], checks: [paths]} names what the
loop must not modify ('dir/' entries cover a folder). This helper reads the PreToolUse payload on stdin and prints a
documented deny for:
  * Write / Edit / MultiEdit / NotebookEdit of a frozen path, a check file, or the change's own records
    (active.json, change.json, scope.json, review.json — written only through itinerary/changes.py);
  * Bash commands that obviously write those paths: redirections (> >> &> 2>), tee, rm/rmdir/unlink/mv/truncate/
    shred/touch/chmod/chown, cp/install/rsync/ln destinations, dd of=, sed/perl/ruby -i, curl/wget -o, find -delete/
    -exec, git checkout/restore/rm/mv/clean with such a path, formatters (black, ruff --fix/format, prettier --write,
    eslint --fix, gofmt -w …) on such a path or a folder holding one, inline code (python -c, node -e, pwsh -Command)
    naming one, and the same inside bash -c / sh -c / eval. Running tests (`pytest tests/test_a.py`) is a read.
Otherwise it prints nothing (allow). HONEST SCOPE: a heuristic over the command text, like hooks/guard-bash.sh — it
cannot see through variables or scripts that write internally; the progress records report frozen_touched as well.

    python change-guard.py --root DIR [--root DIR2 …] [--root-raw=DIR] < payload.json
Exit 0 with or without a deny; exit 2 (block) only on an internal error (the wrapper fails closed).
"""
from __future__ import annotations

import fnmatch
import json
import os
import re
import shlex
import sys

WRAPPERS = {"sudo", "env", "command", "builtin", "exec", "nohup", "nice", "time", "stdbuf", "xargs", "then", "do",
            "else", "if", "while", "until", "!", "{", "}"}
WRITE_ANY = {"tee", "rm", "unlink", "rmdir", "mv", "truncate", "shred", "touch", "chmod", "chown", "chattr", "mkdir",
             "del", "erase", "rd", "move", "ren", "rename"}
DESTRUCTIVE = {"rm", "rmdir", "mv", "shred", "del", "erase", "rd", "move"}
COPY_DEST = {"cp", "install", "rsync", "scp", "ln", "copy", "xcopy", "robocopy"}
INPLACE = {"sed", "perl", "ruby", "awk", "gawk", "sd"}
INTERP = {"python", "python2", "python3", "py", "node", "nodejs", "deno", "bun", "php", "ruby", "perl", "osascript"}
SHELLS = {"bash", "sh", "zsh", "dash", "ksh", "ash"}
PWSH = {"pwsh", "powershell"}
PWSH_WRITE = re.compile(r"(set-content|add-content|out-file|remove-item|move-item|copy-item|new-item|clear-content|"
                        r"rename-item|\bsc\b|\bac\b|\bri\b|\bmi\b|\bdel\b|\brm\b|>)", re.I)
GIT_WRITE = {"checkout", "restore", "rm", "mv", "clean", "reset"}
FORMATTERS = {"black", "isort", "autopep8", "yapf", "ruff", "prettier", "eslint", "gofmt", "goimports", "clang-format",
              "rustfmt", "standard", "biome", "dprint"}
FORMAT_FLAGS = {"--write", "-w", "--fix", "format", "-i", "--in-place", "fmt"}
ALWAYS_FORMAT = {"black", "isort", "yapf", "rustfmt"}
REDIRECT = re.compile(r"(?:^|[^<>&|0-9])(?:[0-9]?|&)>>?\|?\s*(\"[^\"]*\"|'[^']*'|[^\s<>|&;]+)")


def canon(p: str) -> str:
    """Forward slashes, lower case (over-matching is the safe direction), drive forms unified, . and .. collapsed."""
    p = p.strip().strip("\"'").replace("\\", "/").lower()
    m = re.match(r"^([a-z]):(/.*)?$", p)
    if m:
        p = "/" + m.group(1) + (m.group(2) or "")
    m = re.match(r"^/(?:cygdrive|mnt)/([a-z])(/.*)?$", p)
    if m:
        p = "/" + m.group(1) + (m.group(2) or "")
    lead = p.startswith("/")
    parts: list[str] = []
    for seg in p.split("/"):
        if seg in ("", "."):
            continue
        if seg == "..":
            if parts and parts[-1] != "..":
                parts.pop()
            elif not lead:
                parts.append("..")
            continue
        parts.append(seg)
    return ("/" if lead else "") + "/".join(parts)


class Guard:
    def __init__(self, roots: list[str], active: dict, cwd: str | None):
        self.roots = [r for r in dict.fromkeys(canon(r) for r in roots if r) if r]
        self.change = str(active.get("change") or "")
        self.frozen = [canon(p) + ("/" if p.endswith("/") else "") for p in active.get("frozen") or [] if isinstance(p, str)]
        self.checks = [canon(p) + ("/" if p.endswith("/") else "") for p in active.get("checks") or [] if isinstance(p, str)]
        rec = "specs/changes/"
        self.records = [rec + "active.json"]
        if re.fullmatch(r"[a-z0-9-]{1,64}", self.change):
            self.records += [f"{rec}{self.change}/{n}" for n in ("change.json", "scope.json", "review.json")]
        self.cwd = canon(cwd) if cwd else (self.roots[0] if self.roots else "")
        self.held: str | None = None     # the protected entry a glob or a folder argument covers

    # ---- paths ----
    def rel(self, raw: str) -> tuple[str, bool]:
        """(path relative to the project if inside it, else canonical absolute; inside?)."""
        p = canon(raw)
        if not p.startswith("/") and self.cwd:
            p = canon(self.cwd + "/" + p)
        for r in self.roots:
            if p == r:
                return "", True
            if p.startswith(r + "/"):
                return p[len(r) + 1:], True
        return p, False

    def _hit(self, rel: str, inside: bool, entry: str) -> bool:
        if entry.endswith("/"):
            d = entry[:-1]
            if inside:
                return rel == d or rel.startswith(entry)
            return rel.endswith("/" + d) or ("/" + entry) in rel
        return rel == entry if inside else rel.endswith("/" + entry)

    def what(self, raw: str, ancestors: bool = False) -> str | None:
        """Why `raw` is protected ('frozen' | 'check' | 'record'), or None. A glob matches by pattern; with
        `ancestors`, a folder holding a protected path counts too (rm -r, mv, formatters)."""
        if not raw or raw.startswith("-") or raw in ("/dev/null", "nul"):
            return None
        rel, inside = self.rel(raw)
        self.held = None
        for kind, entries in (("frozen", self.frozen), ("check", self.checks), ("record", self.records)):
            for e in entries:
                if any(c in raw for c in "*?[") and inside:
                    if fnmatch.fnmatchcase(e.rstrip("/"), rel) or fnmatch.fnmatchcase(e, rel):
                        self.held = e.rstrip("/")
                        return kind
                    continue
                if self._hit(rel, inside, e):
                    return kind
                if ancestors and inside and (rel == "" or e.startswith(rel.rstrip("/") + "/")):
                    self.held = e.rstrip("/")
                    return kind
        return None

    def reason(self, kind: str, raw: str, how: str) -> str:
        shown = self.rel(raw)[0] or raw
        what = {"frozen": f"is frozen by change {self.change} (must not change)",
                "check": f"is a check file of change {self.change} (read-only while it runs)",
                "record": "is a change record (written only through itinerary/changes.py)"}[kind]
        if self.held and self.held != shown:
            shown = f"{self.held} (under `{raw}`)"
        return (f"change-guard: {shown} {what}; {how} would modify it. Leave it as it is; if the change really needs "
                "it, stop and ask the person (python itinerary/changes.py deactivate ends the loop).")

    # ---- Bash ----
    @staticmethod
    def split(cmd: str) -> list[str]:
        segs, cur, q, i, n = [], "", "", 0, len(cmd)
        while i < n:
            c = cmd[i]
            if q:
                cur += c
                if q == "'" and c == "'":
                    q = ""
                elif q == '"' and c == "\\" and i + 1 < n:
                    cur += cmd[i + 1]
                    i += 1
                elif q == '"' and c == '"':
                    q = ""
                i += 1
                continue
            if c == "\\" and i + 1 < n:
                cur += c + cmd[i + 1]
                i += 2
                continue
            if c in "'\"":
                q = c
                cur += c
            elif c in ";|\n()`":
                segs.append(cur)
                cur = ""
            elif c == "&":
                prev = cmd[i - 1] if i else ""
                nxt = cmd[i + 1] if i + 1 < n else ""
                if prev in "<>" or nxt == ">":
                    cur += c
                else:
                    segs.append(cur)
                    cur = ""
            elif c == "$" and i + 1 < n and cmd[i + 1] == "(":
                segs.append(cur)
                cur = ""
                i += 1
            else:
                cur += c
            i += 1
        segs.append(cur)
        return [s for s in segs if s.strip()]

    @staticmethod
    def tokens(seg: str) -> list[str]:
        s = seg.replace("\\", "/")
        try:
            return shlex.split(s, posix=True)
        except ValueError:
            return s.split()

    def check_bash(self, cmd: str, depth: int = 0) -> str | None:
        for seg in self.split(cmd):
            why = self.check_segment(seg, depth)
            if why:
                return why
        return None

    def check_segment(self, seg: str, depth: int) -> str | None:
        for m in REDIRECT.finditer(seg.replace("\\", "/")):
            target = m.group(1).strip("\"'")
            if target.startswith("&"):
                continue
            kind = self.what(target)
            if kind:
                return self.reason(kind, target, "the redirection")
        t = self.tokens(seg)
        i = 0
        while i < len(t) and (re.match(r"^[A-Za-z_][A-Za-z0-9_]*=", t[i]) or t[i].rsplit("/", 1)[-1] in WRAPPERS):
            i += 1
            while i < len(t) and t[i].startswith("-") and t[i - 1].rsplit("/", 1)[-1] in WRAPPERS:
                i += 1
        if i >= len(t):
            return None
        name = t[i].rsplit("/", 1)[-1].lower()
        if name.endswith(".exe"):
            name = name[:-4]
        args = t[i + 1:]
        plain = [a for a in args if not a.startswith("-")]
        if name in WRITE_ANY:
            for a in plain:
                kind = self.what(a, ancestors=name in DESTRUCTIVE)
                if kind:
                    return self.reason(kind, a, f"`{name}`")
        if name in COPY_DEST:
            dest = None
            for j, a in enumerate(args):
                if a in ("-t", "--target-directory") and j + 1 < len(args):
                    dest = args[j + 1]
                elif a.startswith("--target-directory="):
                    dest = a.split("=", 1)[1]
            dest = dest or (plain[-1] if len(plain) >= 2 else None)
            if dest:
                kind = self.what(dest)
                if kind:
                    return self.reason(kind, dest, f"`{name}`")
        if name == "dd":
            for a in args:
                if a.startswith("of="):
                    kind = self.what(a[3:])
                    if kind:
                        return self.reason(kind, a[3:], "`dd`")
        if name in INPLACE and any(re.match(r"^-[A-Za-z]*i", a) or a.startswith("--in-place") or a == "inplace" for a in args):
            for a in plain:
                kind = self.what(a)
                if kind:
                    return self.reason(kind, a, f"`{name} -i`")
        if name in ("curl", "wget"):
            for j, a in enumerate(args):
                target = None
                if a in ("-o", "-O", "--output", "--output-document") and j + 1 < len(args):
                    target = args[j + 1]
                elif a.startswith(("--output=", "--output-document=")):
                    target = a.split("=", 1)[1]
                if target:
                    kind = self.what(target)
                    if kind:
                        return self.reason(kind, target, f"`{name}`")
        if name == "find" and any(a in ("-delete", "-exec", "-execdir", "-ok", "-fprint") for a in args):
            for a in plain:
                kind = self.what(a, ancestors=True)
                if kind:
                    return self.reason(kind, a, "`find` with -delete/-exec")
        if name == "git":
            sub = next((a for a in args if not a.startswith("-")), "")
            if sub in GIT_WRITE:
                for a in plain[1:]:
                    kind = self.what(a, ancestors=sub in ("rm", "mv", "clean"))
                    if kind:
                        return self.reason(kind, a, f"`git {sub}`")
        if name in FORMATTERS or (name in ("npx", "pnpm", "yarn", "bunx", "uvx", "pipx") and plain
                                  and plain[0].rsplit("/", 1)[-1] in FORMATTERS):
            tool = name if name in FORMATTERS else plain[0].rsplit("/", 1)[-1]
            dry = any(a in ("--check", "--diff", "--dry-run", "-l", "--list-different") for a in args)
            if not dry and (tool in ALWAYS_FORMAT or any(a in FORMAT_FLAGS for a in args)):
                for a in plain:
                    kind = self.what(a, ancestors=True)
                    if kind:
                        return self.reason(kind, a, f"`{tool}`")
        if name in INTERP:
            for j, a in enumerate(args):
                if a in ("-c", "-e", "--eval", "-E", "-r") and j + 1 < len(args):
                    for word in re.findall(r"[\w./\\:~-]+", args[j + 1]):
                        kind = self.what(word)
                        if kind:
                            return self.reason(kind, word, f"inline `{name}` code")
        if name in PWSH:
            joined = " ".join(args)
            if PWSH_WRITE.search(joined):
                for word in re.findall(r"[\w./\\:~-]+", joined):
                    kind = self.what(word)
                    if kind:
                        return self.reason(kind, word, f"`{name}`")
        if depth < 3:
            inner = None
            if name in SHELLS:
                for j, a in enumerate(args):
                    if (a == "-c" or re.fullmatch(r"-[A-Za-z]*c", a)) and j + 1 < len(args):
                        inner = args[j + 1]
                        break
            elif name == "eval":
                inner = " ".join(args)
            elif name in PWSH:
                for j, a in enumerate(args):
                    if a.lower() in ("-c", "-command") and j + 1 < len(args):
                        inner = args[j + 1]
                        break
            elif name == "cmd":
                for j, a in enumerate(args):
                    if a.lower() in ("/c", "/k"):
                        inner = " ".join(args[j + 1:])
                        break
            if inner:
                return self.check_bash(inner, depth + 1)
        return None


def decide(payload: dict, roots: list[str], active: dict) -> str | None:
    """The deny reason for this tool call, or None to allow."""
    ti = payload.get("tool_input") if isinstance(payload.get("tool_input"), dict) else {}
    guard = Guard(roots, active, payload.get("cwd") if isinstance(payload.get("cwd"), str) else None)
    command = ti.get("command")
    if isinstance(command, str) and (payload.get("tool_name") in (None, "Bash") or not ti.get("file_path")):
        return guard.check_bash(command)
    path = ti.get("file_path") or ti.get("notebook_path")
    if isinstance(path, str) and path:
        kind = guard.what(path)
        if kind:
            return guard.reason(kind, path, f"`{payload.get('tool_name') or 'this edit'}`")
    return None


def deny(reason: str) -> None:
    print(json.dumps({"hookSpecificOutput": {"hookEventName": "PreToolUse", "permissionDecision": "deny",
                                             "permissionDecisionReason": reason}}))


def main(argv: list[str]) -> int:
    roots = [argv[i + 1] for i, a in enumerate(argv[:-1]) if a == "--root"]
    roots += [a.split("=", 1)[1] for a in argv if a.startswith("--root-raw=")]   # compared as text only
    if not roots:
        roots = [os.environ.get("CLAUDE_PROJECT_DIR") or os.getcwd()]
    raw = sys.stdin.read()
    active = None
    for r in roots:
        try:
            with open(os.path.join(r, "specs", "changes", "active.json"), encoding="utf-8") as fh:
                active = json.load(fh)
            break
        except FileNotFoundError:
            continue
        except (OSError, ValueError):
            active = "bad"
            break
    if active is None:
        return 0                                     # no change is running
    if not isinstance(active, dict) or not isinstance(active.get("change"), str):
        deny("change-guard: specs/changes/active.json is not a valid guard record, so this write cannot be judged "
             "(failing closed). Fix it or end the loop: python itinerary/changes.py deactivate.")
        return 0
    try:
        payload = json.loads(raw)
    except ValueError:
        payload = None
    if not isinstance(payload, dict):
        # an unreadable payload: fail closed only if it names a protected path
        guard = Guard(roots, active, None)
        for word in re.findall(r"[\w./\\:~-]+", raw):
            kind = guard.what(word)
            if kind:
                deny(guard.reason(kind, word, "this call (unparsable payload)"))
                return 0
        return 0
    reason = decide(payload, roots, active)
    if reason:
        deny(reason)
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main(sys.argv[1:]))
    except Exception as exc:  # noqa: BLE001 — a gate must not crash open
        print(f"change-guard: internal error ({exc.__class__.__name__}: {exc})", file=sys.stderr)
        sys.exit(2)
