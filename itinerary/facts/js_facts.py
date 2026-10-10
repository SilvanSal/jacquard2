"""Deterministic, non-executing JavaScript and TypeScript fact extraction.

This is deliberately a lexical index rather than a JavaScript parser. It records
only relationships that can be tied to exact tokens and marks the rest as
unresolved or as route candidates.
"""
from __future__ import annotations

import argparse
from bisect import bisect_right
import hashlib
import json
import math
import posixpath
import re
import sys
from dataclasses import dataclass
from pathlib import Path
from typing import Iterable

_EXTENSIONS = {".js", ".jsx", ".mjs", ".cjs", ".ts", ".tsx", ".mts", ".cts"}
_ROUTE_METHODS = {"get", "post", "put", "patch", "delete", "head", "options", "all", "route"}
_CONTROL = {"if", "for", "while", "switch", "catch", "function", "with", "typeof", "void", "new", "return", "throw", "case", "import", "export", "super"}


@dataclass(frozen=True)
class Token:
    value: str
    kind: str
    offset: int
    end: int
    line: int
    column: int


def _op(token: Token, value: str) -> bool:
    return token.kind == "punct" and token.value == value


def _kw(token: Token, value: str) -> bool:
    return token.kind == "id" and token.value == value


class LexError(ValueError):
    def __init__(self, message: str, line: int):
        super().__init__(message)
        self.line = line


class _Lexer:
    def __init__(self, source: str):
        self.source = source
        self.line_starts = [0] + [i + 1 for i, c in enumerate(source) if c == "\n"]
        self.tokens: list[Token] = []
        self.error: LexError | None = None

    def _pos(self, offset: int) -> tuple[int, int]:
        index = bisect_right(self.line_starts, offset) - 1
        return index + 1, offset - self.line_starts[index]

    def _emit(self, value: str, kind: str, start: int, end: int) -> None:
        line, col = self._pos(start)
        self.tokens.append(Token(value, kind, start, end, line, col))

    @staticmethod
    def _ident_start(c: str) -> bool:
        return c == "_" or c == "$" or c.isalpha() or ord(c) >= 128

    @staticmethod
    def _ident_part(c: str) -> bool:
        return _Lexer._ident_start(c) or c.isdigit()

    @staticmethod
    def _decode_js_string(raw: str) -> str | None:
        out: list[str] = []
        i = 0
        simple = {"n": "\n", "r": "\r", "t": "\t", "b": "\b", "f": "\f", "v": "\v", "0": "\0", "\\": "\\", "'": "'", '"': '"', "/": "/", "`": "`", "$": "$"}
        while i < len(raw):
            if raw[i] != "\\":
                out.append(raw[i]); i += 1; continue
            i += 1
            if i >= len(raw): return None
            c = raw[i]
            if c in "\r\n":
                if c == "\r" and i + 1 < len(raw) and raw[i + 1] == "\n": i += 1
                i += 1
            elif c in simple:
                out.append(simple[c]); i += 1
            elif c == "x" and i + 2 < len(raw):
                try: out.append(chr(int(raw[i + 1:i + 3], 16)))
                except ValueError: return None
                i += 3
            elif c == "u":
                if i + 1 < len(raw) and raw[i + 1] == "{":
                    close = raw.find("}", i + 2)
                    if close < 0: return None
                    try:
                        code = int(raw[i + 2:close], 16)
                        if code > 0x10FFFF or 0xD800 <= code <= 0xDFFF: return None
                        out.append(chr(code))
                    except (ValueError, OverflowError): return None
                    i = close + 1
                elif i + 4 < len(raw):
                    try:
                        code = int(raw[i + 1:i + 5], 16)
                        if 0xD800 <= code <= 0xDFFF: return None
                        out.append(chr(code))
                    except ValueError: return None
                    i += 5
                else: return None
            else:
                # Legacy octal and implementation-defined escapes are not guessed.
                return None
        return "".join(out)

    def run(self) -> tuple[list[Token], LexError | None]:
        try:
            self._code(0, False, 0, False)
        except LexError as exc:
            self.error = exc
        return self.tokens, self.error

    def _code(self, i: int, interpolation: bool, brace_depth: int, jsx_text: bool = False) -> int:
        s = self.source
        n = len(s)
        previous: Token | None = self.tokens[-1] if self.tokens else None
        jsx_depth = 0
        while i < n:
            c = s[i]
            if interpolation and c == "}" and brace_depth == 0:
                return i + 1
            if jsx_text:
                if c == "<" or c == "{":
                    jsx_text = False
                else:
                    i += 1
                    continue
            if c.isspace():
                i += 1
                continue
            if s.startswith("//", i):
                end = s.find("\n", i + 2)
                i = n if end < 0 else end + 1
                continue
            if s.startswith("/*", i):
                start = i
                end = s.find("*/", i + 2)
                if end < 0:
                    line, _ = self._pos(start)
                    raise LexError("unterminated block comment", line)
                i = end + 2
                continue
            if c in "'\"":
                quote, start = c, i
                i += 1
                while i < n:
                    if s[i] == "\\":
                        i += 2
                    elif s[i] == quote:
                        i += 1
                        break
                    elif s[i] in "\r\n":
                        line, _ = self._pos(start)
                        raise LexError("newline in string literal", line)
                    else:
                        i += 1
                else:
                    line, _ = self._pos(start)
                    raise LexError("unterminated string literal", line)
                raw = s[start + 1:i - 1]
                value = self._decode_js_string(raw) if "\\" in raw else raw
                self._emit(value if value is not None else raw, "string" if value is not None else "string_unresolved", start, i)
                previous = self.tokens[-1]
                continue
            if c == "`":
                start = i
                i += 1
                has_interpolation = False
                while i < n:
                    if s[i] == "\\":
                        i += 2
                        continue
                    if s[i] == "`":
                        i += 1
                        break
                    if s.startswith("${", i):
                        has_interpolation = True
                        i = self._code(i + 2, True, 0)
                        previous = self.tokens[-1] if self.tokens else previous
                        continue
                    i += 1
                else:
                    line, _ = self._pos(start)
                    raise LexError("unterminated template literal", line)
                # Static templates are useful to schema scanners and are safe to
                # expose as a literal token. Dynamic templates retain only their
                # interpolation code tokens, never their quasi text.
                if not has_interpolation:
                    self._emit(s[start + 1:i - 1], "template", start, i)
                    previous = self.tokens[-1]
                else:
                    previous = Token("<template>", "template", start, i, *self._pos(start))
                continue
            if c == "/":
                after_control = False
                if previous is not None and _op(previous, ")"):
                    p = len(self.tokens) - 1
                    depth = 0
                    while p >= 0:
                        if _op(self.tokens[p], ")"): depth += 1
                        elif _op(self.tokens[p], "("):
                            depth -= 1
                            if depth == 0:
                                after_control = p > 0 and self.tokens[p - 1].kind == "id" and self.tokens[p - 1].value in {"if", "while", "for", "switch", "catch", "with"}
                                break
                        p -= 1
                can_start = previous is None or after_control or previous.kind == "punct" and previous.value in {
                    "(", "[", "{", "=", ":", ",", ";", "!", "?", "&&", "||", "??", "=>",
                } or previous.kind == "id" and previous.value in {"return", "throw", "case", "delete", "void", "typeof", "instanceof", "in"}
                if can_start:
                    start = i
                    i += 1
                    in_class = False
                    closed = False
                    while i < n:
                        if s[i] == "\\":
                            i += 2
                        elif s[i] == "[":
                            in_class = True
                            i += 1
                        elif s[i] == "]":
                            in_class = False
                            i += 1
                        elif s[i] == "/" and not in_class:
                            closed = True
                            i += 1
                            while i < n and s[i].isalpha():
                                i += 1
                            break
                        elif s[i] in "\r\n":
                            line, _ = self._pos(start)
                            raise LexError("unterminated regular expression", line)
                        else:
                            i += 1
                    if not closed:
                        line, _ = self._pos(start)
                        raise LexError("unterminated regular expression", line)
                    self._emit("<regex>", "regex", start, i)
                    previous = self.tokens[-1]
                    continue
            if self._ident_start(c):
                start = i
                i += 1
                while i < n and self._ident_part(s[i]):
                    i += 1
                self._emit(s[start:i], "id", start, i)
                previous = self.tokens[-1]
                continue
            if c.isdigit():
                start = i
                i += 1
                while i < n and (s[i].isalnum() or s[i] in "._"):
                    i += 1
                self._emit(s[start:i], "number", start, i)
                previous = self.tokens[-1]
                continue
            if c == "<" and i + 1 < n and (s[i + 1].isalpha() or s[i + 1] in "_$/>"):
                # JSX tags are recognized only where an expression can begin.
                can_jsx = jsx_depth > 0 or previous is None or previous.kind == "jsx" or previous.kind == "punct" and previous.value in {"=", "(", "{", ",", ":", "=>", "["} or previous.kind == "id" and previous.value == "return"
                if can_jsx:
                    start = i
                    closing = s.startswith("</", i)
                    j = i + (2 if closing else 1)
                    while j < n and s[j] not in ">\r\n":
                        if s[j] in "'\"`":
                            q = s[j]
                            j += 1
                            while j < n and s[j] != q:
                                j += 2 if s[j] == "\\" else 1
                            if j < n:
                                j += 1
                        elif s[j] == "{":
                            self._emit("<", "punct", i, i + 1)
                            i = self._code(j + 1, True, 0)
                            j = i
                        else:
                            j += 1
                    if j < n and s[j] == ">":
                        self._emit("<jsx>", "jsx", start, j + 1)
                        i = j + 1
                        previous = self.tokens[-1]
                        self_closing = s[start:j].rstrip().endswith("/")
                        if closing:
                            jsx_depth = max(0, jsx_depth - 1)
                        elif not self_closing:
                            jsx_depth += 1
                        jsx_text = jsx_depth > 0
                        continue
            if c == "{" and interpolation:
                brace_depth += 1
            elif c == "}" and interpolation:
                brace_depth -= 1
            # Longest punctuation first, preserving enough structure for matching.
            op = next((v for v in ("===", "!==", ">>>", "...", "=>", "==", "!=", "<=", ">=", "++", "--", "&&", "||", "??", "?.", "**", "+=", "-=", "*=", "/=", "<<", ">>") if s.startswith(v, i)), c)
            self._emit(op, "punct", i, i + len(op))
            previous = self.tokens[-1]
            i += len(op)
        if interpolation:
            line, _ = self._pos(max(0, n - 1))
            raise LexError("unterminated template interpolation", line)
        return i


def tokenize(source: str) -> tuple[list[Token], LexError | None]:
    """Expose the shared lexical stream for downstream code-embedded language scans."""
    return _Lexer(source).run()


def _stable_id(kind: str, path: str, line: int, column: int, name: str) -> str:
    key = f"{kind}\0{path}\0{line}\0{column}\0{name}".encode("utf-8")
    return f"js-{kind}-{hashlib.sha256(key).hexdigest()[:12]}"


def _snippet(lines: list[str], line: int) -> str:
    return lines[line - 1].strip()[:240] if 1 <= line <= len(lines) else ""


def _files(root: Path, paths: Iterable[str | Path] | None) -> list[Path]:
    root = root.resolve()
    selected = [root] if paths is None else [Path(p) if Path(p).is_absolute() else root / p for p in paths]
    result: set[Path] = set()
    for candidate in selected:
        resolved = candidate.resolve()
        if not resolved.is_relative_to(root):
            raise ValueError(f"path is outside extraction root: {candidate}")
        found = resolved.rglob("*") if resolved.is_dir() else (resolved,)
        for file in found:
            if file.is_file() and file.suffix.lower() in _EXTENSIONS:
                target = file.resolve()
                if not target.is_relative_to(root):
                    raise ValueError(f"JavaScript file resolves outside extraction root: {file}")
                result.add(target)
    return sorted(result, key=lambda p: p.relative_to(root).as_posix())


def _matching(tokens: list[Token]) -> dict[int, int]:
    pairs: dict[int, int] = {}
    stack: list[tuple[str, int]] = []
    closes = {")": "(", "]": "[", "}": "{"}
    for i, token in enumerate(tokens):
        if token.kind == "punct" and token.value in "([{":
            stack.append((token.value, i))
        elif token.kind == "punct" and token.value in closes and stack and stack[-1][0] == closes[token.value]:
            _, j = stack.pop()
            pairs[j] = i
            pairs[i] = j
    return pairs


def _split_expressions(tokens: list[Token]) -> list[list[Token]]:
    """Split comma-separated expressions without treating nested commas as edges."""
    parts, begin, depth = [], 0, 0
    for i, token in enumerate(tokens):
        if token.kind == "punct":
            if token.value in {"(", "[", "{"}:
                depth += 1
            elif token.value in {")", "]", "}"}:
                depth -= 1
            elif token.value == "," and depth == 0:
                parts.append(tokens[begin:i])
                begin = i + 1
    parts.append(tokens[begin:])
    return parts


def _literal(token: Token | None) -> str | None:
    return token.value if token and token.kind in {"string", "template"} else None


def _value(token: Token | None) -> tuple[object, bool]:
    if token is None: return None, False
    if token.kind == "string_unresolved": return None, True
    if token.kind in {"string", "template"}: return token.value, False
    if token.kind != "number": return None, True
    raw = token.value.replace("_", "")
    if raw.endswith("n"): raw = raw[:-1]
    try:
        if re.fullmatch(r"0[xX][0-9a-fA-F]+|0[bB][01]+|0[oO][0-7]+", raw):
            return int(raw, 0), False
        if re.fullmatch(r"\d+", raw): return int(raw, 10), False
        value = float(raw)
        return (value, False) if math.isfinite(value) else (None, True)
    except (ValueError, OverflowError):
        return None, True


def _direct_arrow(tokens: list[Token], pairs: dict[int, int], eq: int) -> int | None:
    """Return => only when a variable's whole initializer begins with an arrow head."""
    j = eq + 1
    if j < len(tokens) and _kw(tokens[j], "async"): j += 1
    if j >= len(tokens): return None
    if tokens[j].kind == "id":
        return j + 1 if j + 1 < len(tokens) and _op(tokens[j + 1], "=>") else None
    if not _op(tokens[j], "(") or j not in pairs: return None
    close = pairs[j]
    k = close + 1
    while k < len(tokens) and k < close + 80:
        if _op(tokens[k], "=>"): return k
        if tokens[k].kind == "punct" and tokens[k].value in {";", "=", ","}: return None
        if _op(tokens[k], "{") and k in pairs:
            k = pairs[k] + 1
        else:
            k += 1
    return None


def _specifier_target(spec: str, current: Path, modules: dict[str, str]) -> str | None:
    if not spec.startswith("."):
        return None
    base = posixpath.normpath((current.parent / spec).as_posix())
    if base == ".." or base.startswith("../") or base.startswith("/"):
        return None
    candidates = [base] + [base + ext for ext in sorted(_EXTENSIONS)] + [base + "/index" + ext for ext in sorted(_EXTENSIONS)]
    for candidate in candidates:
        normalized = Path(candidate).as_posix()
        if normalized in modules.values():
            return normalized
    return None


def extract(root: str | Path, paths: Iterable[str | Path] | None = None) -> dict:
    root_path = Path(root).resolve()
    files = _files(root_path, paths)
    sources: dict[str, tuple[str, list[str], list[Token], LexError | None, dict[int, int]]] = {}
    errors: list[dict] = []
    for file in files:
        rel = file.relative_to(root_path).as_posix()
        try:
            source = file.read_text(encoding="utf-8-sig")
        except (OSError, UnicodeError) as exc:
            errors.append({"path": rel, "line": None, "message": f"cannot read UTF-8 source: {exc.__class__.__name__}"})
            continue
        tokens, lex_error = tokenize(source)
        lines = source.splitlines()
        sources[rel] = (source, lines, tokens, lex_error, _matching(tokens))
        if lex_error:
            errors.append({"path": rel, "line": lex_error.line, "message": str(lex_error)})

    modules = {Path(rel).with_suffix("").as_posix(): rel for rel in sources}
    facts: list[dict] = []
    declarations: dict[str, set[str]] = {}
    callables: dict[str, set[str]] = {}
    exported: dict[str, set[str]] = {}
    export_map: dict[str, dict[str, str]] = {}
    imports_by_file: dict[str, dict[str, tuple[str, str | None]]] = {}

    # Index top-level declarations and exports in every file before resolving imports.
    for rel, (_, _, ts, _, pairs) in sources.items():
        module = Path(rel).with_suffix("").as_posix()
        declarations[module], callables[module], exported[module], export_map[module] = set(), set(), set(), {}
        brace_depth = 0
        for i, t in enumerate(ts):
            if brace_depth == 0:
                if _kw(t, "function") and i + 1 < len(ts) and ts[i + 1].kind == "id" and (i == 0 or not (_op(ts[i - 1], "=") or _op(ts[i - 1], "(") or _op(ts[i - 1], ":") or _kw(ts[i - 1], "return"))):
                    declarations[module].add(ts[i + 1].value)
                    callables[module].add(ts[i + 1].value)
                elif _kw(t, "class") and i + 1 < len(ts) and ts[i + 1].kind == "id":
                    declarations[module].add(ts[i + 1].value)
                elif t.kind == "id" and t.value in {"const", "let", "var"} and i + 2 < len(ts) and ts[i + 1].kind == "id" and _op(ts[i + 2], "="):
                    if _direct_arrow(ts, pairs, i + 2) is not None:
                        declarations[module].add(ts[i + 1].value)
                        callables[module].add(ts[i + 1].value)
                if _kw(t, "export") and i + 1 < len(ts):
                    n = i + 2 if ts[i + 1].kind == "id" and ts[i + 1].value in {"default", "function", "class", "const", "let", "var", "enum", "interface", "type"} else i + 1
                    if n < len(ts) and ts[n].kind == "id" and ts[n].value in declarations[module]:
                        exported[module].add(ts[n].value)
                        export_map[module][ts[n].value] = ts[n].value
                    elif n < len(ts) and _op(ts[n], "{") and n in pairs:
                        after = pairs[n] + 1
                        if after < len(ts) and _kw(ts[after], "from"):
                            continue
                        j = n + 1
                        while j < pairs[n]:
                            if ts[j].kind == "id" and ts[j].value not in {"as", "type"}:
                                local = ts[j + 2].value if j + 2 < pairs[n] and _kw(ts[j + 1], "as") else ts[j].value
                                exported[module].add(local)
                                export_map[module][local] = ts[j].value
                                j += 3 if local != ts[j].value else 1
                            else: j += 1
            if _op(t, "{"): brace_depth += 1
            elif _op(t, "}"): brace_depth = max(0, brace_depth - 1)

    for rel, (_, _, ts, _, pairs) in sources.items():
        module = Path(rel).with_suffix("").as_posix()
        for i, t in enumerate(ts[:-1]):
            if not _kw(t, "export"): continue
            nxt = ts[i + 1].value
            if nxt == "default":
                exported[module].add("default")
                if i + 2 < len(ts) and _kw(ts[i + 2], "function") and i + 3 < len(ts) and ts[i + 3].kind == "id":
                    export_map[module]["default"] = ts[i + 3].value
                elif i + 2 < len(ts) and ts[i + 2].kind == "id" and ts[i + 2].value in callables[module]:
                    export_map[module]["default"] = ts[i + 2].value
            elif nxt in {"function", "class", "const", "let", "var", "enum", "interface", "type"} and i + 2 < len(ts):
                exported[module].add(ts[i + 2].value)
                export_map[module][ts[i + 2].value] = ts[i + 2].value
            elif nxt == "{" and i + 1 in pairs:
                after = pairs[i + 1] + 1
                if after < len(ts) and _kw(ts[after], "from"):
                    continue
                j = i + 2
                while j < pairs[i + 1]:
                    if ts[j].kind == "id" and ts[j].value not in {"as", "type"}:
                        local = ts[j + 2].value if j + 2 < pairs[i + 1] and _kw(ts[j + 1], "as") else ts[j].value
                        exported[module].add(local)
                        export_map[module][local] = ts[j].value
                        j += 3 if local != ts[j].value else 1
                    else: j += 1

    for rel, (source, lines, ts, lex_error, pairs) in sources.items():
        module = Path(rel).with_suffix("").as_posix()
        declarations.setdefault(module, set())
        callables.setdefault(module, set())
        exported.setdefault(module, set())
        export_map.setdefault(module, {})
        imports_by_file[rel] = {}
        scope_defs: list[dict] = []
        definition_parens: set[int] = set()
        arrow_bindings: dict[int, str] = {}

        # Brace depth before each token, computed once (was rescanned per declaration: quadratic in big files).
        depth_before: list[int] = []
        depth = 0
        for tok in ts:
            depth_before.append(depth)
            if _op(tok, "{"): depth += 1
            elif _op(tok, "}"): depth = max(0, depth - 1)
        depth_before.append(depth)

        def in_module_scope(pos: int) -> bool:
            return depth_before[min(max(pos, 0), len(ts))] == 0

        # The close of the innermost matched bracket around each token. Matched pairs nest properly (one stack),
        # so this equals the smallest close among all enclosing brackets.
        enclosing_close: list[int | None] = []
        open_stack: list[int] = []
        for k, tok in enumerate(ts):
            while open_stack and pairs[open_stack[-1]] <= k:
                open_stack.pop()
            enclosing_close.append(pairs[open_stack[-1]] if open_stack else None)
            if tok.kind == "punct" and tok.value in "([{" and k in pairs and pairs[k] > k:
                open_stack.append(k)

        def param_names(open_i: int, close_i: int) -> set[str]:
            return {ts[j].value for j in range(open_i + 1, close_i)
                    if ts[j].kind == "id" and (j == open_i + 1 or ts[j - 1].kind == "punct" and ts[j - 1].value in {",", "..."})}
        def add(kind: str, token: Token, stable_name: str, **fields) -> dict:
            fact = {"id": _stable_id(kind, rel, token.line, token.column, stable_name), "kind": kind,
                    "path": rel, "line": token.line, **fields, "snippet": _snippet(lines, token.line)}
            if "column" in fields:
                fact["column"] = fields["column"]
            facts.append(fact)
            return fact

        add("module", ts[0] if ts else Token(module, "id", 0, 0, 1, 0), module, name=module)
        # Imports and re-exports are static declarations only.
        i = 0
        while i < len(ts):
            t = ts[i]
            if _kw(t, "import") and i + 1 < len(ts) and not _op(ts[i + 1], "("):
                end = i + 1
                while end < len(ts) and not _op(ts[end], ";") and end - i < 100:
                    if end > i + 1 and ts[end].line > ts[end - 1].line and ts[end].kind == "id" and ts[end].value in {"import", "export", "const", "let", "var", "function", "class", "return"}:
                        break
                    if ts[end].kind == "string": break
                    end += 1
                chunk = ts[i + 1:end + (1 if end < len(ts) and ts[end].kind == "string" else 0)]
                string = next((x for x in chunk if x.kind in {"string", "string_unresolved"}), None)
                if string:
                    spec = string.value
                    resolved = _specifier_target(spec, Path(rel), modules) if string.kind == "string" else None
                    names = []
                    if chunk and chunk[0].kind == "id":
                        names.append((chunk[0].value, "default"))
                    for a, token in enumerate(chunk):
                        if _op(token, "*") and a + 2 < len(chunk) and _kw(chunk[a + 1], "as"):
                            names.append((chunk[a + 2].value, "*"))
                        if _op(token, "{") and a + 1 < len(chunk):
                            j = a + 1
                            while j < len(chunk) and not _op(chunk[j], "}"):
                                if chunk[j].kind == "id" and chunk[j].value not in {"as", "type"}:
                                    orig = chunk[j].value
                                    local = chunk[j + 2].value if j + 2 < len(chunk) and _kw(chunk[j + 1], "as") else orig
                                    names.append((local, orig))
                                    j += 3 if local != orig else 1
                                else:
                                    j += 1
                    for local, orig in names:
                        imports_by_file[rel][local] = (spec, None if orig == "*" else orig)
                        add("import", t, f"{local}:{spec}:{orig}", name=local, module=spec, imported=orig,
                            resolved_path=resolved, unresolved=resolved is None,
                            column=t.column)
                    if not names:
                        add("import", t, f"*:{spec}", name="*", module=spec, imported="*",
                            resolved_path=resolved, unresolved=resolved is None, column=t.column)
                i = max(i + 1, end)
            elif _kw(t, "export") and i + 1 < len(ts):
                export_begin = len(facts)
                if _kw(ts[i + 1], "default"):
                    exported[module].add("default")
                    add("export", t, "default", name="default", source=None, imported=None, column=t.column)
                elif ts[i + 1].kind == "id" and ts[i + 1].value in {"function", "class", "const", "let", "var", "enum", "interface", "type"} and i + 2 < len(ts):
                    exported[module].add(ts[i + 2].value)
                    add("export", t, ts[i + 2].value, name=ts[i + 2].value, source=None, imported=ts[i + 2].value, column=t.column)
                elif _op(ts[i + 1], "{") and i + 1 in pairs:
                    j = i + 2
                    while j < pairs[i + 1]:
                        if ts[j].kind == "id" and ts[j].value not in {"as", "type"}:
                            original = ts[j].value
                            local = ts[j + 2].value if j + 2 < pairs[i + 1] and _kw(ts[j + 1], "as") else original
                            exported[module].add(local)
                            add("export", ts[j], local, name=local, source=None, imported=original, column=ts[j].column)
                            j += 3 if local != original else 1
                        else: j += 1
                # Re-export source (export { x } from "./module").
                spec_token = None
                if _op(ts[i + 1], "{") and i + 1 in pairs:
                    after = pairs[i + 1] + 1
                    if after + 1 < len(ts) and _kw(ts[after], "from") and ts[after + 1].kind == "string":
                        spec_token = ts[after + 1]
                if spec_token:
                    resolved = _specifier_target(spec_token.value, Path(rel), modules)
                    for fact in facts[export_begin:]:
                        if fact["kind"] == "export":
                            fact["source"] = spec_token.value
                            fact["resolved_path"] = resolved
                            fact["unresolved"] = resolved is None
            elif (_kw(t, "import") or _kw(t, "require")) and i + 1 < len(ts) and _op(ts[i + 1], "("):
                close = pairs.get(i + 1)
                argument = ts[i + 2:close] if close is not None else []
                spec_token = argument[0] if len(argument) == 1 else None
                spec = _literal(spec_token)
                resolved = _specifier_target(spec, Path(rel), modules) if spec is not None else None
                dynamic = _kw(t, "import")
                extra = {"dynamic": True} if dynamic else {}
                add("import", t, f"{t.value}:{spec or '<dynamic>'}",
                    name="<dynamic>" if dynamic else "<require>", module=spec,
                    imported=None, resolved_path=resolved, unresolved=resolved is None,
                    column=t.column, **extra)
            i += 1

        # Function/class and assigned-arrow declarations.
        class_ranges: list[tuple[int, int, str]] = []
        for i, t in enumerate(ts):
            if _kw(t, "function"):
                j = i + 1
                if j < len(ts) and _op(ts[j], "*"): j += 1
                if j < len(ts) and ts[j].kind == "id" and (i == 0 or not (_op(ts[i - 1], "=") or _op(ts[i - 1], "(") or _op(ts[i - 1], ":") or _kw(ts[i - 1], "return"))):
                    name_t = ts[j]
                    if in_module_scope(i): declarations[module].add(name_t.value)
                    add("function", name_t, name_t.value, name=name_t.value,
                        qualified_name=f"{module}.{name_t.value}", column=name_t.column)
                    paren = next((k for k in range(j + 1, min(len(ts), j + 40)) if _op(ts[k], "(")), None)
                    if paren is not None and paren in pairs:
                        definition_parens.add(paren)
                        body = next((k for k in range(pairs[paren] + 1, min(len(ts), pairs[paren] + 40)) if _op(ts[k], "{")), None)
                        if body is not None and body in pairs:
                            scope_defs.append({"lo": body, "hi": pairs[body], "name": f"{module}.{name_t.value}",
                                               "params": param_names(paren, pairs[paren])})
            elif _kw(t, "class") and i + 1 < len(ts) and ts[i + 1].kind == "id":
                name_t = ts[i + 1]
                if in_module_scope(i): declarations[module].add(name_t.value)
                body = next((j for j in range(i + 2, min(len(ts), i + 100)) if _op(ts[j], "{")), None)
                if body is not None and body in pairs:
                    class_ranges.append((body, pairs[body], name_t.value))
                add("class", name_t, name_t.value, name=name_t.value,
                    qualified_name=f"{module}.{name_t.value}", column=name_t.column)
            elif t.kind == "id" and t.value in {"const", "let", "var"} and i + 2 < len(ts):
                name_t = ts[i + 1]
                eq = i + 2
                if name_t.kind == "id" and ( _op(ts[eq], "=") or _op(ts[eq], ":")):
                    arrow = _direct_arrow(ts, pairs, eq)
                    if arrow is not None and _op(ts[arrow], "=>"):
                        arrow_bindings[arrow] = name_t.value
                        if in_module_scope(i): declarations[module].add(name_t.value)
                        add("function", name_t, name_t.value, name=name_t.value,
                            qualified_name=f"{module}.{name_t.value}", function_style="arrow", column=name_t.column)
                        op = arrow - 1
                        if op >= 0 and _op(ts[op], ")") and op in pairs:
                            paren = pairs[op]
                            definition_parens.add(paren)
                            params = param_names(paren, op)
                        elif op >= 0 and ts[op].kind == "id":
                            paren = None
                            params = {ts[op].value}
                        else:
                            paren, params = None, set()
                        body = arrow + 1
                        if body < len(ts) and _op(ts[body], "{") and body in pairs:
                            scope_defs.append({"lo": body, "hi": pairs[body], "name": f"{module}.{name_t.value}", "params": params})

        # Class methods: name followed by a parameter list and body inside class braces.
        for lo, hi, class_name in class_ranges:
            j = lo + 1
            while j < hi:
                if ts[j].kind == "id" and ts[j].value not in {"get", "set", "static", "async", "constructor"} and j + 1 < hi and _op(ts[j + 1], "(") and j + 1 in pairs:
                    close = pairs[j + 1]
                    body = close + 1
                    if body < hi and _op(ts[body], "{") and body in pairs:
                        add("method", ts[j], f"{class_name}.{ts[j].value}", name=ts[j].value,
                            owner=f"{module}.{class_name}", qualified_name=f"{module}.{class_name}.{ts[j].value}", column=ts[j].column)
                        definition_parens.add(j + 1)
                        scope_defs.append({"lo": body, "hi": pairs[body], "name": f"{module}.{class_name}.{ts[j].value}",
                                           "params": param_names(j + 1, close)})
                        j = pairs[body] + 1
                        continue
                j += 1

        # Anonymous callbacks and expression-bodied arrows still introduce lexical
        # bindings. Keep those scopes even when they have no named function fact.
        for i, t in enumerate(ts):
            if _op(t, "=>"):
                if i and _op(ts[i - 1], ")") and i - 1 in pairs:
                    open_paren = pairs[i - 1]
                    params = param_names(open_paren, i - 1)
                    definition_parens.add(open_paren)
                elif i and ts[i - 1].kind == "id":
                    params = {ts[i - 1].value}
                else:
                    params = set()
                body = i + 1
                if body < len(ts) and _op(ts[body], "{") and body in pairs:
                    hi = pairs[body]
                else:
                    limit = enclosing_close[i] if enclosing_close[i] is not None else len(ts)
                    hi = body
                    while hi < limit:
                        if ts[hi].kind == "punct" and ts[hi].value in "([{":
                            hi = pairs.get(hi, hi) + 1
                            continue
                        if ts[hi].kind == "punct" and ts[hi].value in {",", ";", "}"}:
                            break
                        hi += 1
                name = f"{module}.{arrow_bindings[i]}" if i in arrow_bindings else f"{module}.<anonymous:{t.line}:{t.column}>"
                scope_defs.append({"lo": i, "hi": max(i + 1, hi), "name": name, "params": params})

            if _kw(t, "function"):
                paren = next((k for k in range(i + 1, min(len(ts), i + 40)) if _op(ts[k], "(")), None)
                if paren is not None and paren in pairs:
                    body = next((k for k in range(pairs[paren] + 1, min(len(ts), pairs[paren] + 40)) if _op(ts[k], "{")), None)
                    if body is not None and body in pairs:
                        definition_parens.add(paren)
                        name = f"{module}.<anonymous:{t.line}:{t.column}>"
                        scope_defs.append({"lo": body, "hi": pairs[body], "name": name,
                                           "params": param_names(paren, pairs[paren])})

        # Calls. A direct call resolves only to a uniquely indexed local declaration
        # or a local imported symbol whose destination module is present.
        reassigned = set()
        for k in range(1, len(ts) - 1):
            if ts[k].kind == "id" and _op(ts[k + 1], "=") and not (ts[k - 1].kind == "id" and ts[k - 1].value in {"const", "let", "var", "function", "class"}):
                reassigned.add(ts[k].value)
        for i, t in enumerate(ts):
            if not _op(t, "(") or i == 0 or i not in pairs:
                continue
            prev = ts[i - 1]
            if prev.kind != "id" or prev.value in _CONTROL:
                continue
            if i in definition_parens:
                continue
            if i >= 2 and ts[i - 2].kind == "id" and ts[i - 2].value in {"function", "new"}:
                continue
            # Reconstruct only simple dotted callees; computed/member chains remain dynamic.
            start = i - 1
            while start >= 2 and _op(ts[start - 1], ".") and ts[start - 2].kind == "id":
                start -= 2
            callee = ".".join(x.value for x in ts[start:i] if not _op(x, "."))
            chained_after_call = start >= 2 and ts[start - 1].kind == "punct" and ts[start - 1].value in {".", "?."} and _op(ts[start - 2], ")")
            if chained_after_call:
                callee = "<dynamic>"
            if start > 0 and ts[start - 1].kind == "id" and ts[start - 1].value in {"function", "catch"}:
                continue
            containing = [s for s in scope_defs if s["lo"] < i < s["hi"]]
            scope = min(containing, key=lambda s: s["hi"] - s["lo"]) if containing else None
            caller = scope["name"] if scope else module
            shadowed: set[str] = set()
            for owner_scope in containing:
                shadowed.update(owner_scope["params"])
                if "decls" not in owner_scope:      # once per scope (was rescanned for every call inside it)
                    owner_scope["decls"] = {ts[k + 1].value for k in range(owner_scope["lo"] + 1, owner_scope["hi"])
                                            if ts[k].kind == "id" and ts[k].value in {"const", "let", "var", "function", "class"}
                                            and k + 1 < owner_scope["hi"] and ts[k + 1].kind == "id"}
                shadowed.update(owner_scope["decls"])
            target = None
            unresolved = True
            simple = "." not in callee
            if simple and callee not in shadowed and callee not in reassigned and callee in declarations[module]:
                target, unresolved = f"{module}.{callee}", False
            elif simple and callee not in shadowed and callee not in reassigned and callee in imports_by_file[rel]:
                spec, imported = imports_by_file[rel][callee]
                path = _specifier_target(spec, Path(rel), modules)
                dest_module = Path(path).with_suffix("").as_posix() if path else None
                local_export = export_map.get(dest_module, {}).get(imported) if path and imported else None
                if path and local_export and local_export in callables.get(dest_module, set()):
                    target, unresolved = f"{dest_module}.{local_export}", False
            tok = ts[start]
            add("call", tok, f"{caller}:{callee}", column=tok.column, caller=caller,
                callee=callee, target=target, unresolved=unresolved)

        # Route registrations are candidates because lexical evidence cannot prove
        # that the receiver is a live framework router.
        for i in range(2, len(ts) - 2):
            if ts[i].kind != "id" or ts[i].value not in _ROUTE_METHODS or ts[i - 1].kind != "punct" or ts[i - 1].value not in {".", "?."} or not _op(ts[i + 1], "("):
                continue
            open_i = i + 1
            if open_i not in pairs: continue
            close = pairs[open_i]
            args = _split_expressions(ts[open_i + 1:close])
            route = _literal(args[0][0]) if args and len(args[0]) == 1 else None
            route_method = ts[i].value.upper()
            receiver_start = i - 2
            while receiver_start >= 2 and _op(ts[receiver_start - 1], "."): receiver_start -= 2
            receiver = ".".join(x.value for x in ts[receiver_start:i - 1] if not _op(x, "."))
            handler = None
            if _kw(ts[i], "route"):
                route_method = None
                if args and args[0] and _op(args[0][0], "{") and _op(args[0][-1], "}"):
                    for prop in _split_expressions(args[0][1:-1]):
                        if len(prop) < 3 or prop[0].kind not in {"id", "string"} or not _op(prop[1], ":"):
                            continue
                        key, value = prop[0].value, prop[2:]
                        literal = _literal(value[0]) if len(value) == 1 else None
                        if key in {"url", "path"}:
                            route = literal
                        elif key == "method":
                            route_method = literal.upper() if literal is not None else None
                        elif key == "handler":
                            handler = value[0].value if len(value) == 1 and value[0].kind == "id" else None
                            if any(_op(x, "=>") for x in value) or value and _kw(value[0], "function"):
                                handler = "<inline>"
            if len(args) > 1 and args[-1]:
                h = args[-1]
                if len(h) == 1 and h[0].kind == "id": handler = h[0].value
                elif len(h) >= 3 and _op(h[0], "(") and h[1].kind == "id": handler = "<inline>"
                elif any(_op(x, "=>") for x in h): handler = "<inline>"
            receiver_head = receiver.split(".", 1)[0].lower()
            framework_receiver = (receiver_head in {"app", "router", "api", "server", "fastify", "express"}
                                  or any(part in receiver_head for part in ("router", "route", "fastify", "express", "server", "app")))
            if not framework_receiver:
                continue
            add("route", ts[i], f"{receiver}.{ts[i].value}:{route or '<dynamic>'}",
                column=ts[i].column, receiver=receiver, method=route_method, route=route,
                handler=handler, registration="candidate", unresolved=route is None or handler is None or route_method is None)

        # Next pages/api files are endpoint candidates based on repository path.
        p = Path(rel).as_posix()
        if re.search(r"(?:^|/)(?:pages|src/pages)/api/", p):
            endpoint = "/api/" + p.split("/api/", 1)[1].rsplit(".", 1)[0]
            if endpoint.endswith("/index"): endpoint = endpoint[:-6]
            if endpoint == "/api/index": endpoint = "/api"
            add("route", ts[0] if ts else Token(endpoint, "id", 0, 0, 1, 0),
                f"next:{endpoint}", column=0, receiver="Next.js pages/api", method="ANY",
                route=endpoint, handler=module, registration="candidate", unresolved=False)
        app_route = re.search(r"(?:^|/)(?:app|src/app)/api/(.+?)/route\.[^.]+$", p)
        if app_route:
            endpoint = "/api/" + app_route.group(1)
            for i, t in enumerate(ts[:-2]):
                if _kw(t, "export") and _kw(ts[i + 1], "function") and ts[i + 2].kind == "id" and ts[i + 2].value.upper() in _ROUTE_METHODS:
                    method_name = ts[i + 2].value.upper()
                    add("route", ts[i + 2], f"next-app:{method_name}:{endpoint}", column=ts[i + 2].column,
                        receiver="Next.js app/api", method=method_name, route=endpoint,
                        handler=f"{module}.{ts[i + 2].value}", registration="candidate", unresolved=False)

        # TS enum declarations, `as const` literal properties, and state-like fields.
        for i, t in enumerate(ts):
            if _kw(t, "enum") and i + 2 < len(ts) and ts[i + 1].kind == "id" and _op(ts[i + 2], "{") and i + 2 in pairs:
                end = pairs[i + 2]
                j = i + 3
                while j < end:
                    if ts[j].kind == "id":
                        member = ts[j]
                        val, unresolved = None, False
                        k = j + 1
                        if k < end and _op(ts[k], "="):
                            k += 1
                            if k < end and ts[k].kind in {"string", "string_unresolved", "number"} and (k + 1 == end or _op(ts[k + 1], ",")):
                                val = ts[k]
                            else:
                                unresolved = True
                        literal_value, bad_literal = _value(val)
                        add("enum_member", ts[j], f"{ts[i + 1].value}.{ts[j].value}",
                            column=member.column, name=member.value, enum=f"{module}.{ts[i + 1].value}",
                            value=literal_value, unresolved=unresolved or bad_literal or val is None)
                        j = k
                        while j < end and not _op(ts[j], ","): j += 1
                    j += 1
            if _kw(t, "as") and i + 1 < len(ts) and _kw(ts[i + 1], "const"):
                close = i - 1
                if close >= 0 and _op(ts[close], "}") and close in pairs:
                    op = pairs[close]
                    for prop in _split_expressions(ts[op + 1:close]):
                        if len(prop) < 3 or prop[0].kind not in {"id", "string"} or not _op(prop[1], ":"):
                            continue
                        name, value = prop[0], prop[2:]
                        literal_value, bad_literal = _value(value[0]) if len(value) == 1 else (None, True)
                        add("enum_member", name, f"as_const:{name.value}", name=name.value,
                            column=name.column, enum=f"{module}.<as const>", value=literal_value,
                            unresolved=bad_literal)
                elif close >= 0 and _op(ts[close], "]") and close in pairs:
                    op = pairs[close]
                    for value in _split_expressions(ts[op + 1:close]):
                        if not value:
                            continue
                        token = value[0]
                        literal_value, bad_literal = _value(token) if len(value) == 1 else (None, True)
                        name = str(literal_value) if literal_value is not None else "<unknown>"
                        add("enum_member", token, f"as_const_array:{name}", name=name,
                            column=token.column, enum=f"{module}.<as const>", value=literal_value,
                            unresolved=bad_literal)

            if _kw(t, "type") and i + 2 < len(ts) and ts[i + 1].kind == "id" and _op(ts[i + 2], "="):
                j = i + 3
                choices = []
                while j < len(ts) and ts[j].kind in {"string", "string_unresolved", "template"}:
                    choices.append(ts[j])
                    if j + 1 >= len(ts) or not _op(ts[j + 1], "|"): break
                    j += 2
                if choices:
                    complete = j + 1 >= len(ts) or ts[j + 1].kind == "punct" and ts[j + 1].value in {";", ",", "}"}
                    for choice in choices:
                        literal_value, bad_literal = _value(choice) if complete else (None, True)
                        add("enum_member", choice, f"type_union:{ts[i + 1].value}:{choice.value}",
                            name=choice.value, column=choice.column, enum=f"{module}.{ts[i + 1].value}",
                            value=literal_value, unresolved=bad_literal)
            if _op(t, ":") and i >= 1 and i + 1 < len(ts) and ts[i - 1].kind == "id":
                field = ts[i - 1]
                val = ts[i + 1]
                if re.search(r"(?:^|_)(?:status|state|phase|lifecycle)(?:$|_)", field.value, re.I) and val.kind in {"string", "string_unresolved", "template"}:
                    union_values = [val]
                    k = i + 2
                    while k + 1 < len(ts) and _op(ts[k], "|") and ts[k + 1].kind in {"string", "string_unresolved"}:
                        union_values.append(ts[k + 1]); k += 2
                    complete = k >= len(ts) or ts[k].kind == "punct" and ts[k].value in {",", ";", "}", ")"}
                    enclosing = [o for o in pairs if o < i < pairs[o] and _op(ts[o], "{")]
                    brace = max(enclosing, default=None)
                    type_context = False
                    if brace is not None and brace >= 2:
                        type_context = (_kw(ts[brace - 2], "interface") or brace >= 3 and _kw(ts[brace - 3], "type"))
                    if len(union_values) > 1 or type_context:
                        for choice in union_values:
                            literal_value, bad_literal = _value(choice) if complete else (None, True)
                            add("enum_member", choice, f"{field.value}:{choice.value}", name=choice.value,
                                column=choice.column, enum=f"{module}.{field.value}", value=literal_value,
                                unresolved=bad_literal, source_field=field.value)
                    else:
                        literal_value, bad_literal = _value(val) if complete else (None, True)
                        add("state_field", field, f"{field.value}:{val.value}", name=field.value,
                            column=field.column, target=field.value, value=literal_value,
                            unresolved=bad_literal)
            if _op(t, "=") and i >= 1 and i + 1 < len(ts) and ts[i - 1].kind == "id":
                field, val = ts[i - 1], ts[i + 1]
                if re.search(r"(?:^|_)(?:status|state|phase|lifecycle)(?:$|_)", field.value, re.I) and val.kind in {"string", "string_unresolved", "template"}:
                    complete = i + 2 == len(ts) or ts[i + 2].kind == "punct" and ts[i + 2].value in {",", ";", "}"}
                    literal_value, bad_literal = _value(val) if complete else (None, True)
                    add("state_field", field, f"{field.value}:{val.value}", name=field.value,
                        column=field.column, target=field.value,
                        value=literal_value, unresolved=bad_literal)

    facts.sort(key=lambda f: (f["path"], f["line"], f["kind"], f["id"]))
    errors.sort(key=lambda e: (e["path"], e["line"] or 0, e["message"]))
    return {"facts": facts, "errors": errors}


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Extract deterministic JavaScript/TypeScript source facts.")
    parser.add_argument("root", type=Path)
    parser.add_argument("paths", nargs="*")
    args = parser.parse_args(argv)
    result = extract(args.root, args.paths or None)
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8", errors="strict")
    sys.stdout.write(json.dumps(result, ensure_ascii=False, indent=2, allow_nan=False) + "\n")
    return 1 if result["errors"] else 0


if __name__ == "__main__":
    raise SystemExit(main())
