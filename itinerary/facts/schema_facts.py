from __future__ import annotations

import ast
import hashlib
import io
import math
import re
import tokenize
from pathlib import Path
from typing import Iterable

# The deliberately small lexer keeps comments and quoted strings from masquerading
# as DDL. It retains coordinates so embedded SQL facts point into the host source.
_TOKEN = re.compile(r"""\s+|--[^\r\n]*|/\*[\s\S]*?\*/|'(?:''|\\.|[^'])*'|"(?:""|\\.|[^""])*"|`(?:``|[^`])*`|\[(?:\]\]|[^\]])*\]|[A-Za-z_$][\w$]*|\d+(?:\.\d+)?|.""")
_SQL_SUFFIXES = {".sql"}
_PY_SUFFIXES = {".py"}
_JS_SUFFIXES = {".js", ".jsx", ".mjs", ".cjs", ".ts", ".tsx", ".mts", ".cts"}


def _stable_id(kind: str, path: str, line: int, column: int, name: str) -> str:
    key = f"{kind}\0{path}\0{line}\0{column}\0{name}".encode("utf-8")
    return f"schema-{kind}-{hashlib.sha256(key).hexdigest()[:12]}"


def _unquote(value: str) -> str:
    if len(value) >= 2 and value[0] == value[-1] and value[0] in "\"'`":
        return value[1:-1].replace(value[0] * 2, value[0])
    if value.startswith("[") and value.endswith("]"):
        return value[1:-1].replace("]]", "]")
    return value


def _lex(source: str):
    # Reject unterminated lexical units instead of returning a plausible partial catalog.
    state = None
    start_line = 1
    line = 1
    i = 0
    while i < len(source):
        ch = source[i]
        if state == "line_comment":
            if ch == "\n": state = None
        elif state == "block_comment":
            if source.startswith("*/", i): state = None; i += 1
        elif state:
            if ch == "\\": i += 1
            elif ch == state:
                if state in {"'", '"', "`", "]"} and i + 1 < len(source) and source[i + 1] == state: i += 1
                else: state = None
        elif source.startswith("--", i): state = "line_comment"
        elif source.startswith("/*", i): state = "block_comment"; start_line = line; i += 1
        elif ch in "'\"`[": state = "]" if ch == "[" else ch; start_line = line
        if ch == "\n": line += 1
        i += 1
    if state not in (None, "line_comment"):
        raise ValueError(f"unterminated SQL {('block comment' if state == 'block_comment' else 'quoted token')} at line {start_line}")
    line = 1
    column = 0
    out = []
    for match in _TOKEN.finditer(source):
        raw = match.group(0)
        start_line, start_col = line, column
        line += raw.count("\n")
        column = (len(raw.rsplit("\n", 1)[-1]) if "\n" in raw else column + len(raw))
        if raw.isspace() or raw.startswith("--") or raw.startswith("/*"):
            continue
        out.append((raw, start_line, start_col))
    return out


def _ident(token: str) -> bool:
    return bool(token) and (token[0].isalpha() or token[0] in "_`\"[$")


def _join(tokens) -> str:
    out = ""
    previous = ""
    for token, _, _ in tokens:
        left_word = bool(previous) and (previous[-1].isalnum() or previous[-1] in "_`]\"'")
        right_word = token[0].isalnum() or token[0] in "_`[\"'"
        if out and previous and left_word and right_word:
            out += " "
        out += token
        previous = token
    return out.strip()


def _qualified(tokens, start=0):
    parts = []
    i = start
    if i < len(tokens) and _ident(tokens[i][0]):
        parts.append(_unquote(tokens[i][0])); i += 1
        while i + 1 < len(tokens) and tokens[i][0] == "." and _ident(tokens[i + 1][0]):
            parts.append(_unquote(tokens[i + 1][0])); i += 2
    return ".".join(parts), i


def _split_top(tokens, delimiter=","):
    chunks, current, depth = [], [], 0
    for token in tokens:
        raw = token[0]
        if raw in ("(", "["):
            depth += 1
        elif raw in (")", "]"):
            depth = max(0, depth - 1)
        if raw == delimiter and depth == 0:
            chunks.append(current)
            current = []
        else:
            current.append(token)
    if current:
        chunks.append(current)
    return chunks


def _statements(tokens):
    current = []
    for token in tokens:
        if token[0] == ";":
            if current:
                yield current
            current = []
        else:
            current.append(token)
    if current:
        yield current


def _matching_paren(tokens, start):
    depth = 0
    for i in range(start, len(tokens)):
        if tokens[i][0] == "(": depth += 1
        elif tokens[i][0] == ")":
            depth -= 1
            if depth == 0: return i
    raise StopIteration


def _base_fact(kind, rel, line, column, name, snippet, **extra):
    return {"id": _stable_id(kind, rel, line, column, name), "kind": kind,
            "path": rel, "line": line, "column": column, "name": name,
            "snippet": snippet.strip()[:240], **extra}


def _parse_ddl(source: str, rel: str, snippets: list[str]):
    facts = []
    for statement in _statements(_lex(source)):
        words = [t[0].upper() for t in statement]
        if len(words) >= 3 and words[0] == "CREATE" and words[1] == "TABLE":
            i = 2
            if words[i] == "IF":
                while i < len(words) and words[i] != "EXISTS": i += 1
                i += 1
            if i >= len(statement) or not _ident(statement[i][0]):
                continue
            name_token = statement[i]
            table, i = _qualified(statement, i)
            # Only parse inline columns when the body immediately follows the name.
            # CREATE TABLE ... AS SELECT may contain unrelated parentheses later.
            open_i = i if i < len(statement) and statement[i][0] == "(" else None
            if open_i is None: continue
            depth, close_i = 0, None
            for j in range(open_i, len(statement)):
                if statement[j][0] == "(": depth += 1
                if statement[j][0] == ")":
                    depth -= 1
                    if depth == 0: close_i = j; break
            if close_i is None: continue
            line, col = name_token[1], name_token[2]
            snippet = snippets[line - 1] if line <= len(snippets) else ""
            facts.append(_base_fact("table", rel, line, col, table, snippet, table=table))
            for part in _split_top(statement[open_i + 1:close_i]):
                if not part: continue
                upper = [t[0].upper() for t in part]
                start = 0
                if upper[0] in {"CONSTRAINT", "PRIMARY", "FOREIGN", "UNIQUE", "CHECK"}:
                    kind = None
                    if upper[0] == "PRIMARY" and len(upper) > 1 and upper[1] == "KEY": kind = "primary_key"
                    elif upper[0] == "FOREIGN": kind = "foreign_key"
                    elif upper[0] == "UNIQUE": kind = "unique"
                    elif upper[0] == "CONSTRAINT":
                        try:
                            key_i = next(i for i, v in enumerate(upper) if v in {"PRIMARY", "FOREIGN", "UNIQUE"})
                            kind = {"PRIMARY": "primary_key", "FOREIGN": "foreign_key", "UNIQUE": "unique"}[upper[key_i]]
                            start = key_i
                        except StopIteration: pass
                    if kind:
                        cname = _unquote(part[1][0]) if upper[0] == "CONSTRAINT" and len(part) > 1 else table
                        attrs = {}
                        if kind in {"primary_key", "unique"}:
                            key = "columns"
                            try:
                                p = upper.index("(")
                                end = next(j for j in range(p + 1, len(part)) if part[j][0] == ")")
                                attrs[key] = [_unquote(t[0]) for t in part[p + 1:end] if _ident(t[0]) and t[0].upper() not in {"ASC", "DESC"}]
                            except (ValueError, StopIteration): attrs["unresolved"] = True
                        if kind == "foreign_key":
                            try:
                                p = upper.index("("); end = next(j for j in range(p + 1, len(part)) if part[j][0] == ")")
                                attrs["columns"] = [_unquote(t[0]) for t in part[p + 1:end] if _ident(t[0])]
                                ref = upper.index("REFERENCES", end)
                                attrs["target_table"], ref_end = _qualified(part, ref + 1)
                                p2 = next(j for j in range(ref_end, len(part)) if part[j][0] == "(")
                                e2 = next(j for j in range(p2 + 1, len(part)) if part[j][0] == ")")
                                attrs["target_columns"] = [_unquote(t[0]) for t in part[p2 + 1:e2] if _ident(t[0])]
                            except (ValueError, StopIteration, IndexError): attrs["unresolved"] = True
                        facts.append(_base_fact(kind, rel, part[0][1], part[0][2], f"{table}.{cname}", snippets[part[0][1]-1] if part[0][1] <= len(snippets) else "", table=table, **attrs))
                        continue
                    if upper[0] == "CONSTRAINT": continue
                if upper[0] in {"CHECK"}: continue
                if not _ident(part[0][0]): continue
                col_name = _unquote(part[0][0]); ci = 1
                type_tokens = []
                while ci < len(part) and upper[ci] not in {"NOT", "NULL", "DEFAULT", "PRIMARY", "REFERENCES", "UNIQUE", "CHECK", "COLLATE", "CONSTRAINT", "GENERATED", "AUTO_INCREMENT", "AUTOINCREMENT"}:
                    type_tokens.append(part[ci]); ci += 1
                typ = _join(type_tokens) or None
                nullable, default, pk, unique = None, None, False, False
                foreign = None
                j = ci
                while j < len(part):
                    word = upper[j]
                    if word == "NOT" and j + 1 < len(part) and upper[j + 1] == "NULL": nullable = False; j += 2
                    elif word == "NULL": nullable = True; j += 1
                    elif word == "DEFAULT":
                        j += 1; vals=[]; depth=0
                        while j < len(part) and not (depth == 0 and upper[j] in {"NOT", "PRIMARY", "REFERENCES", "UNIQUE", "CHECK", "CONSTRAINT", "COLLATE"}):
                            if part[j][0] == "(": depth += 1
                            elif part[j][0] == ")": depth = max(0, depth - 1)
                            vals.append(part[j]); j += 1
                        default = _join(vals) if vals else None
                    elif word == "PRIMARY" and j + 1 < len(part) and upper[j+1] == "KEY": pk=True; j+=2
                    elif word == "UNIQUE": unique=True; j+=1
                    elif word == "REFERENCES" and j+1 < len(part):
                        target, j = _qualified(part, j + 1)
                        target_col = None
                        if j < len(part) and part[j][0] == "(":
                            j+=1
                            if j < len(part): target_col = _unquote(part[j][0]); j+=1
                            while j < len(part) and part[j][0] != ")": j+=1
                            j+=int(j < len(part))
                        foreign = (target, target_col)
                    else: j += 1
                line, source_column = part[0][1], part[0][2]
                snip = snippets[line-1] if line <= len(snippets) else ""
                facts.append(_base_fact("column", rel, line, source_column, f"{table}.{col_name}", snip, table=table, column_name=col_name, type=typ, nullable=nullable, default=default, unresolved=typ is None))
                if pk:
                    facts.append(_base_fact("primary_key", rel, line, source_column, f"{table}.{col_name}", snip, table=table, columns=[col_name]))
                if unique:
                    facts.append(_base_fact("unique", rel, line, source_column, f"{table}.{col_name}", snip, table=table, columns=[col_name]))
                if foreign:
                    target, target_col = foreign
                    facts.append(_base_fact("foreign_key", rel, line, source_column, f"{table}.{col_name}", snip, table=table, columns=[col_name], target_table=target, target_columns=[target_col] if target_col else [], unresolved=target_col is None))
        elif words[:2] == ["CREATE", "INDEX"] or words[:3] == ["CREATE", "UNIQUE", "INDEX"]:
            i = 2 if words[1] == "INDEX" else 3
            if i < len(statement) and words[i] == "IF":
                while i < len(statement) and words[i] != "EXISTS": i += 1
                i += 1
            if i >= len(statement): continue
            idx = _unquote(statement[i][0]); on = next((j for j,v in enumerate(words) if v == "ON"), None)
            if on is None or on+1 >= len(statement): continue
            table, after_table = _qualified(statement, on + 1); cols=[]
            try:
                p = next(j for j in range(after_table,len(statement)) if statement[j][0] == "(")
                e = _matching_paren(statement,p)
                for expr in _split_top(statement[p+1:e]):
                    if len(expr) == 1 and _ident(expr[0][0]):
                        cols.append(_unquote(expr[0][0]))
                    elif len(expr) == 2 and _ident(expr[0][0]) and expr[1][0].upper() in {"ASC", "DESC"}:
                        cols.append(_unquote(expr[0][0]))
                    else:
                        cols.append(_join(expr))
            except StopIteration: pass
            t=statement[i]; snip=snippets[t[1]-1] if t[1]<=len(snippets) else ""
            expressions = [c for c in cols if c not in {""} and (not re.fullmatch(r"(?:[A-Za-z_$][\w$]*|`[^`]+`|\"[^\"]+\"|\[[^\]]+\])", c))]
            facts.append(_base_fact("index", rel,t[1],t[2],idx,snip,index=idx,table=table,columns=[c for c in cols if c not in expressions],expressions=expressions,unique="UNIQUE" in words[:3],unresolved=bool(expressions) or not bool(cols)))
        elif words[:2] == ["ALTER", "TABLE"]:
            try:
                add = words.index("ADD")
                table, table_end = _qualified(statement, 2)
                if table_end != add: continue
                j=add+1
                if words[j] == "CONSTRAINT": cname=_unquote(statement[j+1][0]); j+=2
                else: cname=table
                kindword=words[j]
                if kindword not in {"PRIMARY","FOREIGN","UNIQUE"}: continue
                kind={"PRIMARY":"primary_key","FOREIGN":"foreign_key","UNIQUE":"unique"}[kindword]
                fake=[statement[j]]+[statement[k] for k in range(j+1,len(statement))]
                fake_words=[x[0].upper() for x in fake]
                attrs={"table":table}
                p=next(k for k,x in enumerate(fake) if x[0]=="("); e=next(k for k in range(p+1,len(fake)) if fake[k][0]==")")
                attrs["columns"]=[_unquote(x[0]) for x in fake[p+1:e] if _ident(x[0])]
                if kind=="foreign_key":
                    ref=fake_words.index("REFERENCES",e); attrs["target_table"],ref_end=_qualified(fake,ref+1); p2=next(k for k in range(ref_end,len(fake)) if fake[k][0]=="("); e2=next(k for k in range(p2+1,len(fake)) if fake[k][0]==")"); attrs["target_columns"]=[_unquote(x[0]) for x in fake[p2+1:e2] if _ident(x[0])]
                t=statement[0]; facts.append(_base_fact(kind,rel,t[1],t[2],f"{table}.{cname}",snippets[t[1]-1] if t[1]<=len(snippets) else "",**attrs))
            except (ValueError, StopIteration, IndexError):
                continue
    return facts


def _python_literal_map(source: str, value: ast.Constant, tokens):
    """Map decoded adjacent Python string literals back to source coordinates."""
    source_lines = source.splitlines(keepends=True)
    line_offsets=[]; offset=0
    for line in source_lines:
        line_offsets.append(offset); offset += len(line)
    def offset_at(line, col):
        return line_offsets[line - 1] + col if 1 <= line <= len(line_offsets) else len(source)
    def ast_char_col(line, byte_col):
        raw = source_lines[line - 1].encode("utf-8")[:byte_col]
        return len(raw.decode("utf-8", errors="ignore"))
    start=(value.lineno, ast_char_col(value.lineno, value.col_offset))
    end=(value.end_lineno or value.lineno, ast_char_col(value.end_lineno or value.lineno, value.end_col_offset or value.col_offset))
    start_offset=offset_at(*start); end_offset=offset_at(*end)
    selected=[]
    for token in tokens:
        if token.type != tokenize.STRING: continue
        token_start=offset_at(token.start[0], token.start[1]); token_end=offset_at(token.end[0], token.end[1])
        if start_offset <= token_start and token_end <= end_offset:
            selected.append((token, token_start, token_end))
    decoded=[]; mapped=[]
    for token, token_start, token_end in selected:
        raw=source[token_start:token_end]
        try: token_value=ast.literal_eval(raw)
        except (ValueError, SyntaxError): return None
        if not isinstance(token_value,str): return None
        quote_at=next((i for i,ch in enumerate(raw) if ch in "'\""),len(raw))
        quote=raw[quote_at:quote_at+(3 if raw[quote_at:quote_at+3] in {"'''",'"""'} else 1)]
        body_start=quote_at+len(quote); body=raw[body_start:-len(quote)] if quote and raw.endswith(quote) else ""
        prefix=raw[:quote_at]
        absolute_body=token_start+body_start
        physical_line=source.count("\n",0,absolute_body)+1
        last_newline=source.rfind("\n",0,absolute_body)
        physical_col=absolute_body-last_newline-1
        token_map=[]; decoded_chars=[]; i=0
        raw_mode="r" in prefix.lower()
        while i<len(body):
            current_line,current_col=physical_line,physical_col
            if body[i]=="\\" and not raw_mode and i+1<len(body):
                if body[i+1]=="\n":
                    i+=2; physical_line+=1; physical_col=0; continue
                if body[i+1]=="\r":
                    step=3 if i+2<len(body) and body[i+2]=="\n" else 2
                    i+=step; physical_line+=1; physical_col=0; continue
                esc=body[i+1]
                if esc=="x": count=4
                elif esc=="u": count=6
                elif esc=="U": count=10
                elif esc=="N" and i+2<len(body) and body[i+2]=="{":
                    close=body.find("}",i+3); count=(close-i+1) if close>=0 else 2
                elif esc in "01234567":
                    count=2
                    while count<4 and i+count<len(body) and body[i+count] in "01234567": count+=1
                else: count=2
                seq=body[i:min(i+count,len(body))]
                try: piece=ast.literal_eval(prefix+quote+seq+quote)
                except (ValueError,SyntaxError): piece=seq
                if not isinstance(piece,str): return None
                for n,char in enumerate(piece):
                    decoded_chars.append(char)
                    token_map.append((current_line,current_col + min(n,len(seq)-1)))
                consumed=body[i:i+len(seq)]; physical_line += consumed.count("\n")
                physical_col=(len(consumed.rsplit("\n",1)[-1]) if "\n" in consumed else physical_col+len(consumed))
                i+=len(seq); continue
            char=body[i]
            decoded_chars.append(char); token_map.append((current_line,current_col))
            if char=="\n": physical_line+=1; physical_col=0
            else: physical_col+=1
            i+=1
        if "".join(decoded_chars)!=token_value:
            return None
        decoded.append(token_value); mapped.extend(token_map)
    if "".join(decoded)!=value.value or not mapped:
        return None
    return mapped


def _python_embedded(path: Path, rel: str):
    with tokenize.open(path) as stream:
        source = stream.read()
    lines = source.splitlines()
    tree = ast.parse(source, filename=rel)
    facts = []
    py_tokens = list(tokenize.generate_tokens(io.StringIO(source).readline))
    for node in ast.walk(tree):
        if not isinstance(node, (ast.Call, ast.Assign, ast.AnnAssign)):
            continue
        values = []
        if isinstance(node, ast.Call):
            # Any constant string argument is data; project code is never imported or run.
            values.extend(arg for arg in node.args if isinstance(arg, ast.Constant) and isinstance(arg.value, str))
            values.extend(k.value for k in node.keywords if isinstance(k.value, ast.Constant) and isinstance(k.value.value, str))
        else:
            value = node.value
            if isinstance(value, ast.Constant) and isinstance(value.value, str): values.append(value)
        for value in values:
            text = value.value
            if not re.search(r"\b(?:CREATE\s+TABLE|ALTER\s+TABLE|CREATE\s+(?:UNIQUE\s+)?INDEX)\b", text, re.I):
                continue
            source_map = _python_literal_map(source, value, py_tokens)
            if source_map is None:
                continue
            sql_lines = text.splitlines(keepends=True)
            sql_offsets=[]; offset=0
            for sql_line in sql_lines:
                sql_offsets.append(offset); offset += len(sql_line)
            for fact in _parse_ddl(text, rel, text.splitlines()):
                local_line = fact["line"]
                local_offset = sql_offsets[min(local_line - 1, len(sql_offsets) - 1)] + fact["column"]
                source_line, source_column = source_map[min(local_offset, len(source_map) - 1)]
                fact["line"] = source_line
                fact["column"] = source_column
                fact["snippet"] = lines[source_line - 1].strip()[:240] if source_line <= len(lines) else ""
                fact["id"] = _stable_id(fact["kind"], rel, fact["line"], fact["column"], fact["name"])
                facts.append(fact)
    return facts


def _js_embedded(source: str, rel: str):
    """Map supported static JS literals to physical source, without executing code."""
    from .js_facts import tokenize, _Lexer

    lines = source.splitlines()
    tokens, error = tokenize(source)
    if error:
        raise ValueError(f"{error} at line {error.line}")
    found = []
    for token in tokens:
        if token.kind not in {"string", "template"}:
            continue
        raw = source[token.offset:token.end]
        body = raw[1:-1]
        value = token.value
        if not re.search(r"\b(?:CREATE\s+TABLE|ALTER\s+TABLE|CREATE\s+(?:UNIQUE\s+)?INDEX)\b", value, re.I):
            continue
        # Dynamic templates are not emitted as literal tokens by the shared lexer.
        # Verify every decoded character's provenance, including physical line
        # continuations, escaped newlines, tabs and Unicode escapes.
        mapped, decoded = [], []
        line, column = token.line, token.column + 1
        i = 0
        while i < len(body):
            if body[i] != "\\":
                piece, count = body[i], 1
            else:
                if i + 1 >= len(body): break
                escaped = body[i + 1]
                if escaped == "u" and i + 2 < len(body) and body[i + 2] == "{":
                    close = body.find("}", i + 3)
                    count = close - i + 1 if close >= 0 else 2
                elif escaped == "u": count = 6
                elif escaped == "x": count = 4
                elif escaped == "\r" and i + 2 < len(body) and body[i + 2] == "\n": count = 3
                else: count = 2
                piece = _Lexer._decode_js_string(body[i:i + count])
                if piece is None: break
            decoded.extend(piece)
            mapped.extend((line, column) for _ in piece)
            consumed = body[i:i + count]
            if "\n" in consumed:
                line += consumed.count("\n")
                column = len(consumed.rsplit("\n", 1)[-1])
            else:
                column += count
            i += count
        if "".join(decoded) != value or not mapped:
            continue
        offsets, offset = [], 0
        for sql_line in value.splitlines(keepends=True):
            offsets.append(offset)
            offset += len(sql_line)
        for fact in _parse_ddl(value, rel, value.splitlines()):
            local_offset = offsets[fact["line"] - 1] + fact["column"]
            source_line, source_column = mapped[local_offset]
            fact["line"], fact["column"] = source_line, source_column
            fact["snippet"] = lines[source_line - 1].strip()[:240]
            fact["id"] = _stable_id(fact["kind"], rel, source_line, source_column, fact["name"])
            found.append(fact)
    return found


def _files(root: Path, paths: Iterable[str | Path] | None) -> list[Path]:
    selected = [root] if paths is None else [Path(p) if Path(p).is_absolute() else root / p for p in paths]
    found: set[Path] = set()
    for item in selected:
        resolved = item.resolve()
        if not resolved.is_relative_to(root):
            raise ValueError(f"path is outside extraction root: {item}")
        candidates = resolved.rglob("*") if resolved.is_dir() else [resolved]
        for file in candidates:
            if not file.is_file() or file.suffix.lower() not in _SQL_SUFFIXES | _PY_SUFFIXES | _JS_SUFFIXES:
                continue
            target = file.resolve()
            if not target.is_relative_to(root):
                raise ValueError(f"schema source resolves outside extraction root: {file}")
            found.add(target)
    return sorted(found, key=lambda p: p.relative_to(root).as_posix())


def _orm_facts(source: str, rel: str, lines: list[str]):
    """Best-effort declarative model extraction. Unknown metadata remains explicit."""
    tree = ast.parse(source, filename=rel)
    aliases = {}
    for node in ast.walk(tree):
        if isinstance(node, ast.ImportFrom):
            for alias in node.names:
                aliases[alias.asname or alias.name] = f"{node.module or ''}.{alias.name}".strip(".")
        elif isinstance(node, ast.Import):
            for alias in node.names:
                aliases[alias.asname or alias.name.split(".")[0]] = alias.name
    result=[]
    for cls in (n for n in ast.walk(tree) if isinstance(n, ast.ClassDef)):
        bases=[ast.unparse(b) for b in cls.bases]
        if not any(b.endswith(("Base", "DeclarativeBase", "Model")) or b.endswith("models.Model") or b.endswith("db.Model") for b in bases):
            continue
        table = None
        table_declaration = None
        for stmt in cls.body:
            if isinstance(stmt, ast.Assign) and any(isinstance(t, ast.Name) and t.id == "__tablename__" for t in stmt.targets):
                try:
                    candidate = ast.literal_eval(stmt.value)
                    if isinstance(candidate, str) and candidate.strip():
                        table = candidate
                        table_declaration = (stmt, next(t for t in stmt.targets if isinstance(t, ast.Name) and t.id == "__tablename__"))
                    else:
                        table = None; table_declaration = None
                except (ValueError, TypeError): table = None; table_declaration = None
            if isinstance(stmt, ast.ClassDef) and stmt.name == "Meta":
                for meta_stmt in stmt.body:
                    if isinstance(meta_stmt, ast.Assign) and any(isinstance(t, ast.Name) and t.id == "db_table" for t in meta_stmt.targets):
                        try:
                            candidate = ast.literal_eval(meta_stmt.value)
                            if isinstance(candidate, str) and candidate.strip():
                                table = candidate
                                table_declaration = (meta_stmt, next(t for t in meta_stmt.targets if isinstance(t, ast.Name) and t.id == "db_table"))
                            else:
                                table = None; table_declaration = None
                        except (ValueError, TypeError): table = None; table_declaration = None
        if table:
            decl, decl_target = table_declaration
            line=getattr(decl,"lineno",1); col=getattr(decl_target,"col_offset",0); snip=lines[line-1].strip()[:240] if line<=len(lines) else ""
            result.append(_base_fact("table",rel,line,col,table,snip,table=table,source="orm",unresolved=False))
        else:
            line=getattr(cls,"lineno",1); col=getattr(cls,"col_offset",0); snip=lines[line-1].strip()[:240] if line<=len(lines) else ""
            result.append(_base_fact("model_candidate",rel,line,col,cls.name,snip,model=cls.name,table=None,source="orm",unresolved=True))
        for stmt in cls.body:
            if not isinstance(stmt, (ast.Assign, ast.AnnAssign)): continue
            targets = stmt.targets if isinstance(stmt, ast.Assign) else [stmt.target]
            value = stmt.value
            for target in targets:
                if not isinstance(target, ast.Name): continue
                col_name=target.id; line=getattr(stmt,"lineno",1); column=getattr(target,"col_offset",0)
                snip=lines[line-1].strip()[:240] if line<=len(lines) else ""
                callname=ast.unparse(value.func) if isinstance(value,ast.Call) else ""
                field_type=callname.rsplit(".",1)[-1]
                field_type=aliases.get(field_type,field_type).rsplit(".",1)[-1]
                if field_type == "ManyToManyField":
                    continue  # A relation does not declare a scalar column or its join table.
                is_field=field_type in {"Column","mapped_column","IntegerField","CharField","TextField","BooleanField","DateField","DateTimeField","EmailField","FloatField","DecimalField","ForeignKey","OneToOneField","ManyToManyField"}
                annotated=isinstance(stmt, ast.AnnAssign)
                mapped_annotation = False
                if annotated:
                    annotation = stmt.annotation
                    if isinstance(annotation, ast.Subscript):
                        mapped_annotation = ast.unparse(annotation.value).rsplit(".",1)[-1] in {"Mapped", "DynamicMapped"}
                    elif isinstance(annotation, (ast.Name, ast.Attribute)):
                        mapped_annotation = ast.unparse(annotation).rsplit(".",1)[-1] in {"Mapped", "DynamicMapped"}
                if not is_field and not mapped_annotation: continue
                args=list(value.args) if isinstance(value,ast.Call) else []
                kwargs={k.arg:k.value for k in value.keywords if k.arg}
                typ=ast.unparse(stmt.annotation) if annotated else None
                physical_name = col_name
                physical_known = True
                type_arg = 0
                if field_type in {"Column", "mapped_column"} and args:
                    if isinstance(args[0], ast.Constant) and isinstance(args[0].value, str):
                        physical_name = args[0].value
                        type_arg = 1
                    else:
                        first = args[0]
                        type_expr = first.func if isinstance(first, ast.Call) else first
                        type_name = ast.unparse(type_expr).rsplit(".", 1)[-1]
                        type_name = aliases.get(type_name, type_name).rsplit(".", 1)[-1]
                        known_types = {"Integer", "SmallInteger", "BigInteger", "String", "Text", "Unicode", "UnicodeText",
                                       "Boolean", "Float", "Numeric", "DECIMAL", "Date", "DateTime", "Time", "LargeBinary",
                                       "JSON", "ARRAY", "Enum", "Uuid", "UUID"}
                        if type_name in known_types:
                            typ = typ or ast.unparse(first)
                        elif type_name == "ForeignKey":
                            type_arg = len(args)  # This argument declares a constraint, not a type.
                        else:
                            physical_name = None
                            physical_known = False
                            type_arg = 1
                if field_type in {"Column", "mapped_column"} and "name" in kwargs:
                    try:
                        dbname = ast.literal_eval(kwargs["name"])
                        if isinstance(dbname, str) and dbname.strip(): physical_name = dbname
                        else: physical_name = None; physical_known = False
                    except (ValueError, TypeError): physical_name = None; physical_known = False
                if (field_type.endswith("Field") or field_type in {"ForeignKey", "OneToOneField", "ManyToManyField"}) and "db_column" in kwargs:
                    try:
                        dbname = ast.literal_eval(kwargs["db_column"])
                        if dbname is None:
                            physical_name = None if field_type in {"ForeignKey", "OneToOneField"} else col_name
                            physical_known = physical_name is not None
                        elif isinstance(dbname, str) and dbname.strip(): physical_name = dbname
                        else: physical_name = None; physical_known = False
                    except (ValueError, TypeError): physical_name = None; physical_known = False
                if field_type in {"ForeignKey", "OneToOneField", "ManyToManyField"} and "db_column" not in kwargs:
                    physical_name = None; physical_known = False
                if typ is None and len(args) > type_arg and field_type in {"Column", "mapped_column"}: typ=ast.unparse(args[type_arg])
                elif typ is None and field_type not in {"Column","mapped_column","ForeignKey","OneToOneField","ManyToManyField"}: typ=field_type or None
                def literal(key, expected=None):
                    if key not in kwargs:return None,False
                    try:
                        value=ast.literal_eval(kwargs[key])
                        if expected and not isinstance(value, expected): return None,False
                        def json_safe(v):
                            if v is None or isinstance(v,(str,bool,int)): return True
                            if isinstance(v,float): return math.isfinite(v)
                            if isinstance(v,list): return all(json_safe(item) for item in v)
                            if isinstance(v,dict): return all(isinstance(k,str) and json_safe(item) for k,item in v.items())
                            return False
                        return (value,True) if json_safe(value) else (None,False)
                    except (ValueError,TypeError):return None,False
                nullable, has_nullable=literal("nullable",bool)
                if not has_nullable: nullable,has_nullable=literal("null",bool)
                default,has_default=literal("default")
                pk,pk_known=literal("primary_key",bool); unique,unique_known=literal("unique",bool)
                pk=pk is True; unique=unique is True
                foreign_target=None; foreign_declared=False
                django_relation = field_type in {"ForeignKey", "OneToOneField", "ManyToManyField"}
                for child in ast.walk(value) if isinstance(value, ast.AST) else ():
                    if not isinstance(child, ast.Call):
                        continue
                    foreign_name = ast.unparse(child.func).rsplit(".", 1)[-1]
                    foreign_name = aliases.get(foreign_name, foreign_name).rsplit(".", 1)[-1]
                    if foreign_name in {"ForeignKey", "OneToOneField"}:
                        foreign_declared = True
                        if child.args and isinstance(child.args[0], ast.Constant) and isinstance(child.args[0].value, str):
                            foreign_target = child.args[0].value
                pk_unresolved = "primary_key" in kwargs and not pk_known
                unique_unresolved = "unique" in kwargs and not unique_known
                dynamic=any(k in kwargs and (not isinstance(kwargs[k],ast.Constant) or (k in {"primary_key","unique"} and not isinstance(kwargs[k].value,bool))) for k in ("nullable","null","default","primary_key","unique"))
                unresolved=typ is None or dynamic or not has_nullable or not has_default or not bool(table) or not physical_known
                model_prefix=table or cls.name
                default_extra={"default_expression":ast.unparse(kwargs["default"])} if "default" in kwargs and not has_default else {}
                result.append(_base_fact("column",rel,line,column,f"{model_prefix}.{physical_name or col_name}",snip,table=table,model=cls.name,field_name=col_name,column_name=physical_name,column_name_unresolved=not physical_known,type=typ,nullable=nullable,nullable_unresolved=not has_nullable,default=default,default_unresolved=not has_default,primary_key_unresolved=pk_unresolved,unique_unresolved=unique_unresolved,source="orm",unresolved=bool(unresolved),**default_extra))
                if pk: result.append(_base_fact("primary_key",rel,line,column,f"{model_prefix}.{physical_name or col_name}",snip,table=table,model=cls.name,columns=[physical_name or col_name],source="orm",unresolved=not bool(table) or not physical_known))
                if unique: result.append(_base_fact("unique",rel,line,column,f"{model_prefix}.{physical_name or col_name}",snip,table=table,model=cls.name,columns=[physical_name or col_name],source="orm",unresolved=not bool(table) or not physical_known))
                if foreign_target and django_relation:
                    result.append(_base_fact("foreign_key",rel,line,column,f"{model_prefix}.{physical_name or col_name}",snip,table=table,model=cls.name,columns=[physical_name or col_name],target_table=None,target_columns=[],target_model=foreign_target,source="orm",unresolved=True))
                elif foreign_target:
                    target_table,target_col=(foreign_target.rsplit(".",1) if "." in foreign_target else (foreign_target,""))
                    result.append(_base_fact("foreign_key",rel,line,column,f"{model_prefix}.{physical_name or col_name}",snip,table=table,model=cls.name,columns=[physical_name or col_name],target_table=target_table,target_columns=[target_col] if target_col else [],source="orm",unresolved=not bool(target_col) or not bool(table) or not physical_known))
                elif foreign_declared:
                    result.append(_base_fact("foreign_key",rel,line,column,f"{model_prefix}.{physical_name or col_name}",snip,table=table,model=cls.name,columns=[physical_name or col_name],target_table=None,target_columns=[],source="orm",unresolved=True))
    return result


def extract(root: str | Path, paths: Iterable[str | Path] | None = None) -> dict[str, list[dict]]:
    """Extract deterministic SQL DDL and best-effort Python ORM schema facts.

    SQL, Python and JS/TS files beneath root are considered. Static literals and
    Python ORM declarations are inspected as data. Unsupported syntax is omitted
    or retained as unresolved metadata; project code is never imported or executed.
    """
    base=Path(root).resolve()
    if not base.is_dir(): raise NotADirectoryError(str(root))
    facts=[]; errors=[]
    for path in _files(base,paths):
        rel=path.relative_to(base).as_posix()
        try:
            if path.suffix.lower()==".sql":
                with tokenize.open(path) as stream: source=stream.read()
                lines=source.splitlines(); facts.extend(_parse_ddl(source,rel,lines))
            elif path.suffix.lower() in _PY_SUFFIXES:
                with tokenize.open(path) as stream: source=stream.read()
                lines=source.splitlines()
                facts.extend(_python_embedded(path,rel))
                facts.extend(_orm_facts(source,rel,lines))
            else:
                source=path.read_text(encoding="utf-8")
                facts.extend(_js_embedded(source,rel))
        except (OSError, UnicodeError, SyntaxError, tokenize.TokenError, LookupError, ValueError) as exc:
            error_line = getattr(exc, "lineno", None)
            if isinstance(exc, ValueError):
                match = re.search(r"at line (\d+)", str(exc))
                if match: error_line = int(match.group(1))
            if isinstance(exc, tokenize.TokenError) and isinstance(exc.args, tuple) and len(exc.args) > 1:
                error_line = exc.args[1][0]
            errors.append({"path":rel,"message":str(exc),"line":error_line})
    # Some SQLAlchemy declarations place several fields in a class. Collapse table
    # declarations while preserving the earliest source evidence for the model.
    unique={fact["id"]:fact for fact in facts}
    ordered=sorted(unique.values(),key=lambda f:(f["path"],f["line"],f["kind"],f["id"]))
    return {"facts":ordered,"errors":sorted(errors,key=lambda e:(e["path"],e.get("line") or 0,e["message"]))}
