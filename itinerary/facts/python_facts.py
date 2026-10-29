from __future__ import annotations

import ast
import argparse
import hashlib
import json
import math
import re
import sys
import tokenize
from pathlib import Path
from typing import Iterable

_STATE_NAME = re.compile(r"(?:^|_)(?:status|state|phase|lifecycle)(?:$|_)", re.I)
_ROUTE_METHODS = {"get", "post", "put", "patch", "delete", "head", "options", "route"}


def _annotation_targets(node, resolve, depth=0):
    """Resolve annotation names, including quoted forward refs; never evaluate them."""
    if node is None or depth > 4:
        return []
    if isinstance(node, ast.Constant):
        if isinstance(node.value, str):
            try:
                return _annotation_targets(ast.parse(node.value, mode="eval").body, resolve, depth+1)
            except (SyntaxError, ValueError, RecursionError):
                pass
        return []
    if isinstance(node, (ast.Name, ast.Attribute)):
        target = resolve(_dotted(node))
        return [target] if target else []
    if isinstance(node, ast.Subscript):
        name = _dotted(node.value).rsplit(".",1)[-1]
        if name == "Literal":
            return []
        part = node.slice.elts[0] if name == "Annotated" and isinstance(node.slice, ast.Tuple) else node.slice
        return sorted(set(_annotation_targets(node.value, resolve, depth)+_annotation_targets(part, resolve, depth)))
    return sorted({target for child in ast.iter_child_nodes(node) for target in _annotation_targets(child, resolve, depth)})


def _class_members(node: ast.ClassDef, rel: str, lines: list[str], resolve) -> dict:
    """Declared members only: no execution, inferred types or inherited copies."""
    attributes, operations = {}, []
    def evidence(item):
        return [{"path": rel, "line": item.lineno, "snippet": _snippet(lines, item.lineno)}]
    def field(item, target, instance=False):
        if isinstance(target, ast.Name) and not instance:
            name = target.id
        elif instance and isinstance(target, ast.Attribute) and isinstance(target.value, ast.Name) and target.value.id == instance:
            name = target.attr
        else:
            return
        member = {"name": name, "evidence": evidence(item)}
        if isinstance(item, ast.AnnAssign):
            member["type"] = ast.unparse(item.annotation)
            member["type_targets"] = _annotation_targets(item.annotation, resolve)
        if name not in attributes or "type" in member:
            attributes[name] = member
    def assignments(items, receiver):
        for item in items:
            if isinstance(item, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef, ast.Lambda)):
                continue
            if isinstance(item, (ast.Assign, ast.AnnAssign)):
                for target in item.targets if isinstance(item, ast.Assign) else [item.target]:
                    field(item, target, receiver)
            assignments(ast.iter_child_nodes(item), receiver)
    for item in node.body:
        if isinstance(item, (ast.Assign, ast.AnnAssign)):
            for target in item.targets if isinstance(item, ast.Assign) else [item.target]:
                field(item, target)
        elif isinstance(item, (ast.FunctionDef, ast.AsyncFunctionDef)):
            decorators = {_dotted(d) for d in item.decorator_list}
            if decorators & {"property", "functools.cached_property", "cached_property"}:
                attributes[item.name] = {"name": item.name, "evidence": evidence(item),
                    **({"type": ast.unparse(item.returns), "type_targets": _annotation_targets(item.returns, resolve)} if item.returns else {})}
            elif not any(d.endswith((".setter", ".deleter")) for d in decorators):
                params = ast.unparse(item.args)
                if "staticmethod" not in decorators:
                    params = re.sub(r"^(?:self|cls)(?:\s*,\s*|$)", "", params)
                annotations = [a.annotation for a in item.args.posonlyargs+item.args.args+item.args.kwonlyargs]
                annotations += [a.annotation for a in (item.args.vararg,item.args.kwarg) if a]
                annotations.append(item.returns)
                operations.append({"name": item.name, "params": params, "evidence": evidence(item),
                    "type_targets": sorted({target for a in annotations for target in _annotation_targets(a,resolve)}),
                    **({"returns": ast.unparse(item.returns)} if item.returns else {})})
            positional = item.args.posonlyargs + item.args.args
            if positional and not decorators & {"staticmethod", "classmethod"}:
                assignments(item.body, positional[0].arg)
    return {"attributes": list(attributes.values()), "operations": operations}


def _stable_id(kind: str, path: str, line: int, column: int, name: str) -> str:
    key = f"{kind}\0{path}\0{line}\0{column}\0{name}".encode("utf-8")
    return f"py-{kind}-{hashlib.sha256(key).hexdigest()[:12]}"


def _dotted(node: ast.AST) -> str:
    parts: list[str] = []
    while isinstance(node, ast.Attribute):
        parts.append(node.attr)
        node = node.value
    if isinstance(node, ast.Name):
        parts.append(node.id)
    else:
        return "<dynamic>"
    return ".".join(reversed(parts))


def _snippet(lines: list[str], line: int) -> str:
    if not 1 <= line <= len(lines):
        return ""
    return lines[line - 1].strip()[:240]


def _module_name(rel: str, root: Path) -> str:
    """Name modules by import name; a leading `src/` is a source-root convention."""
    parts = list(Path(rel).with_suffix("").parts)
    if parts and parts[0] == "src":
        parts.pop(0)
    if parts and parts[-1] == "__init__":
        parts.pop()
    return ".".join(parts) or root.name


def _files(root: Path, paths: Iterable[str | Path] | None) -> list[Path]:
    candidates: set[Path] = set()
    selected = [root] if paths is None else [Path(p) if Path(p).is_absolute() else root / p for p in paths]
    for candidate in selected:
        resolved = candidate.resolve()
        if not resolved.is_relative_to(root):
            raise ValueError(f"path is outside extraction root: {candidate}")
        if resolved.is_dir():
            found = resolved.rglob("*.py")
        elif resolved.is_file() and resolved.suffix == ".py":
            found = (resolved,)
        else:
            continue
        for file in found:
            if not file.is_file():
                continue
            target = file.resolve()
            if not target.is_relative_to(root):
                raise ValueError(f"Python file resolves outside extraction root: {file}")
            candidates.add(target)
    return sorted(candidates, key=lambda p: p.relative_to(root).as_posix())


def _relative_import_target(module: str, level: int, current_module: str, is_package: bool) -> str:
    if not level:
        return module
    current_parts = current_module.split(".") if current_module else []
    package_parts = current_parts if is_package else current_parts[:-1]
    keep = max(0, len(package_parts) - level + 1)
    prefix = package_parts[:keep]
    if module:
        prefix.extend(module.split("."))
    return ".".join(prefix)


def _module_for_name(name: str, modules: dict[str, str]) -> str | None:
    """Return an exact module or the module owning a dotted symbol name."""
    if name in modules:
        return name
    matches = [module for module in modules if name.startswith(module + ".")]
    return max(matches, key=len) if matches else None


def _targets(node: ast.expr) -> list[tuple[str, str]]:
    """Return (name, target-expression) pairs, including attributes such as self.status."""
    if isinstance(node, ast.Name):
        return [(node.id, node.id)]
    if isinstance(node, ast.Attribute):
        return [(node.attr, _dotted(node))]
    if isinstance(node, (ast.Tuple, ast.List)):
        return [pair for elt in node.elts for pair in _targets(elt)]
    return []


def _bound_names(function: ast.FunctionDef | ast.AsyncFunctionDef) -> set[str]:
    bound = {arg.arg for arg in (*function.args.posonlyargs, *function.args.args, *function.args.kwonlyargs)}
    if function.args.vararg:
        bound.add(function.args.vararg.arg)
    if function.args.kwarg:
        bound.add(function.args.kwarg.arg)

    def visit(node: ast.AST, root: bool = False) -> None:
        if not root and isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef, ast.Lambda)):
            if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
                bound.add(node.name)
            return
        if isinstance(node, ast.Name) and isinstance(node.ctx, ast.Store):
            bound.add(node.id)
        elif isinstance(node, (ast.Import, ast.ImportFrom)):
            for alias in node.names:
                bound.add(alias.asname or (alias.name.split(".")[0] if isinstance(node, ast.Import) else alias.name))
        elif isinstance(node, ast.ExceptHandler) and node.name:
            bound.add(node.name)
        for child in ast.iter_child_nodes(node):
            visit(child)

    for statement in function.body:
        visit(statement)
    return bound


def _ambiguous_names(function: ast.FunctionDef | ast.AsyncFunctionDef) -> set[str]:
    counts: dict[str, int] = {}

    def bind(name: str) -> None:
        counts[name] = counts.get(name, 0) + 1

    for arg in (*function.args.posonlyargs, *function.args.args, *function.args.kwonlyargs):
        bind(arg.arg)
    if function.args.vararg:
        bind(function.args.vararg.arg)
    if function.args.kwarg:
        bind(function.args.kwarg.arg)

    def visit(node: ast.AST, root: bool = False) -> None:
        if not root and isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef, ast.Lambda)):
            if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
                bind(node.name)
            return
        if isinstance(node, ast.Name) and isinstance(node.ctx, ast.Store):
            bind(node.id)
        elif isinstance(node, (ast.Import, ast.ImportFrom)):
            for alias in node.names:
                bind(alias.asname or (alias.name.split(".")[0] if isinstance(node, ast.Import) else alias.name))
        elif isinstance(node, ast.ExceptHandler) and node.name:
            bind(node.name)
        for child in ast.iter_child_nodes(node):
            visit(child)

    for statement in function.body:
        visit(statement)
    return {name for name, count in counts.items() if count > 1}


def extract(root: str | Path, paths: Iterable[str | Path] | None = None) -> dict[str, list[dict]]:
    """Extract deterministic Python source facts under ``root``.

    Paths can be files or directories relative to root or absolute. A leading ``src/``
    directory is stripped when deriving importable module names, while evidence paths
    retain it. Files are read with Python's encoding-cookie support and never executed.
    The JSON-ready result contains ``facts`` and per-file ``errors`` arrays.
    """
    base = Path(root).resolve()
    if not base.is_dir():
        raise NotADirectoryError(str(root))
    files = _files(base, paths)
    facts: list[dict] = []
    errors: list[dict] = []
    modules: dict[str, str] = {}
    parsed: list[tuple[Path, str, str, list[str], ast.Module]] = []

    for file in files:
        rel = file.relative_to(base).as_posix()
        mod = _module_name(rel, base)
        try:
            with tokenize.open(file) as source_file:
                source = source_file.read()
            lines = source.splitlines()
            tree = ast.parse(source, filename=rel)
        except (OSError, SyntaxError, UnicodeError, LookupError) as exc:
            errors.append({"path": rel, "line": getattr(exc, "lineno", None), "message": str(exc)})
            continue
        modules[mod] = rel
        parsed.append((file, rel, mod, lines, tree))

    for file, rel, mod, lines, tree in parsed:
        facts.append({"id": _stable_id("module", rel, 1, 0, mod), "kind": "module", "path": rel,
                      "line": 1, "name": mod, "snippet": _snippet(lines, 1)})

    # A selected workspace can contain several independent Python projects.
    # Keep canonical workspace-qualified identities, but resolve import spelling
    # within its own package/project root. Never pick between duplicate aliases.
    scopes: dict[str, str] = {}
    scoped_aliases: dict[str, dict[str, str | None]] = {}
    global_aliases: dict[str, str | None] = {}
    for file, _rel, mod, _lines, _tree in parsed:
        package = file.parent
        while package != base and (package / "__init__.py").is_file():
            package = package.parent
        project = next((parent for parent in file.parents if parent.is_relative_to(base) and
                        any((parent / marker).is_file() for marker in ("pyproject.toml", "setup.py", "setup.cfg"))), None)
        scope = str(project or package)
        scopes[mod] = scope
        import_root = package if package != file.parent else (project or base)
        parts = list(file.relative_to(import_root).with_suffix("").parts)
        if parts and parts[0] == "src":
            parts.pop(0)
        if parts and parts[-1] == "__init__":
            parts.pop()
        alias = ".".join(parts)
        if not alias:
            continue
        for index in (scoped_aliases.setdefault(scope, {}), global_aliases):
            if alias not in index:
                index[alias] = mod
            elif index[alias] != mod:
                index[alias] = None

    def canonical_import(name: str, source: str) -> str:
        local = scoped_aliases.get(scopes[source], {})
        for index in (local, global_aliases):
            matches = [alias for alias in index if name == alias or name.startswith(alias + ".")]
            if matches:
                alias = max(matches, key=len)
                return index[alias] + name[len(alias):] if index[alias] else name
        return name

    # Index exact definitions before resolving imports and calls. Only direct module
    # definitions are bare globals; methods and nested functions keep qualified names.
    definitions: set[str] = set()
    module_globals: dict[str, dict[str, str]] = {}
    module_imports: dict[str, dict[str, str]] = {}
    module_packages: dict[str, bool] = {}
    module_shadowed: dict[str, set[str]] = {}

    def index_scope(node: ast.AST, module: str, scope: tuple[str, ...] = (), top: bool = False) -> None:
        for child in ast.iter_child_nodes(node):
            if isinstance(child, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
                qualified_parts = (*scope, child.name)
                qualified = ".".join(qualified_parts)
                definitions.add(f"{module}.{qualified}")
                if top:
                    module_globals.setdefault(module, {})[child.name] = f"{module}.{qualified}"
                index_scope(child, module, qualified_parts, False)
            else:
                index_scope(child, module, scope, top)

    for file, rel, mod, _lines, tree in parsed:
        module_globals.setdefault(mod, {})
        module_imports.setdefault(mod, {})
        module_shadowed.setdefault(mod, set())
        module_packages[mod] = file.name == "__init__.py"
        seen_bindings: set[str] = set()

        def bind(name: str) -> None:
            if name in seen_bindings:
                module_shadowed[mod].add(name)
            seen_bindings.add(name)

        for node in tree.body:
            if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
                qualified = f"{mod}.{node.name}"
                definitions.add(qualified)
                module_globals[mod][node.name] = qualified
                bind(node.name)
                index_scope(node, mod, (node.name,), False)
            elif isinstance(node, ast.Import):
                for alias in node.names:
                    local = alias.asname or alias.name.split(".")[0]
                    module_imports[mod][local] = canonical_import(alias.asname and alias.name or local, mod)
                    bind(local)
            elif isinstance(node, ast.ImportFrom):
                target_module = _relative_import_target(node.module or "", node.level, mod, module_packages[mod])
                for alias in node.names:
                    if alias.name != "*":
                        local = alias.asname or alias.name
                        module_imports[mod][local] = canonical_import(f"{target_module}.{alias.name}".strip("."), mod)
                        bind(local)
            else:
                for candidate in ast.walk(node):
                    if isinstance(candidate, ast.Name) and isinstance(candidate.ctx, ast.Store):
                        module_shadowed[mod].add(candidate.id)

    def resolve_call(callee: str, module: str, function_scope: str | None,
                     class_scope: str | None, shadowed: set[str], ambiguous: set[str]) -> str | None:
        if callee == "<dynamic>":
            return None
        if "." not in callee:
            if callee in module_shadowed.get(module, set()):
                return None
            if function_scope:
                lexical = f"{function_scope}.{callee}"
                if lexical in definitions:
                    return None if callee in ambiguous else lexical
            if callee in shadowed:
                return None
            target = module_globals.get(module, {}).get(callee)
            if target in definitions:
                return target
            imported = module_imports.get(module, {}).get(callee)
            if imported in definitions:
                return imported
            return None

        head, *suffix = callee.split(".")
        if head in module_shadowed.get(module, set()):
            return None
        if function_scope and head in shadowed:
            return None
        imported = module_imports.get(module, {}).get(head)
        if imported:
            target = ".".join([imported, *suffix])
            return target if target in definitions else None
        # A dotted local class reference is only resolved when the complete member
        # exists in the symbol index. Arbitrary attributes and dynamic receivers stay unresolved.
        local = module_globals.get(module, {}).get(head)
        if local:
            target = ".".join([local, *suffix])
            return target if target in definitions else None
        return None

    def route_data(node: ast.Call) -> tuple[str | None, str | None, list[str] | None]:
        route_path = None
        if node.args and isinstance(node.args[0], ast.Constant) and isinstance(node.args[0].value, str):
            route_path = node.args[0].value
        route_methods = None
        for keyword in node.keywords:
            if keyword.arg == "methods" and isinstance(keyword.value, (ast.List, ast.Tuple)):
                values = [elt.value.upper() for elt in keyword.value.elts
                          if isinstance(elt, ast.Constant) and isinstance(elt.value, str)]
                route_methods = values or None
        return route_path, None, route_methods

    def append_route(node: ast.Call, rel: str, lines: list[str], handler: str) -> None:
        expr = _dotted(node.func)
        method_name = expr.rsplit(".", 1)[-1].lower()
        route_path, _, route_methods = route_data(node)
        method = method_name.upper() if method_name != "route" else None
        facts.append({"id": _stable_id("route", rel, node.lineno, node.col_offset, f"{expr}:{handler}"),
                      "kind": "route", "path": rel, "line": node.lineno, "handler": handler,
                      "decorator": expr, "method": method, "methods": route_methods,
                      "route": route_path, "registration": "candidate",
                      "snippet": _snippet(lines, node.lineno)})

    def assignment_fact(node: ast.Assign | ast.AnnAssign, rel: str, lines: list[str],
                        module: str, class_scope: str | None, function_scope: str | None,
                        enum_class: bool) -> None:
        value = node.value
        if value is None:
            return
        targets = node.targets if isinstance(node, ast.Assign) else [node.target]
        expression = ast.unparse(value)
        literal = value.value if isinstance(value, ast.Constant) and isinstance(value.value, (str, int, float, bool, type(None))) else None
        literal_unresolved = isinstance(literal, float) and not math.isfinite(literal)
        if literal_unresolved:
            literal = None
        if enum_class:
            for target in targets:
                for name, target_expr in _targets(target):
                    facts.append({"id": _stable_id("enum_member", rel, node.lineno, node.col_offset, f"{class_scope}:{name}"),
                                  "kind": "enum_member", "path": rel, "line": node.lineno,
                                  "name": name, "owner": class_scope, "value": literal,
                                  "literal_unresolved": literal_unresolved,
                                  "expression": expression, "snippet": _snippet(lines, node.lineno)})
            return
        if not isinstance(value, ast.Constant) or not isinstance(value.value, str):
            return
        for target in targets:
            for name, target_expr in _targets(target):
                if not _STATE_NAME.search(name):
                    continue
                facts.append({"id": _stable_id("state_field", rel, node.lineno, node.col_offset, target_expr),
                              "kind": "state_field", "path": rel, "line": node.lineno,
                              "name": name, "target": target_expr,
                              "owner": function_scope or class_scope or module,
                              "value": value.value, "snippet": _snippet(lines, node.lineno)})

    for file, rel, mod, lines, tree in parsed:
        def visit(node: ast.AST, function_scope: str | None = None,
                  class_scope: str | None = None, shadowed: set[str] | None = None,
                  ambiguous: set[str] | None = None, enum_class: bool = False) -> None:
            shadowed = shadowed or set()
            ambiguous = ambiguous or set()
            if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
                parent = function_scope or class_scope or mod
                qualified = f"{parent}.{node.name}"
                kind = "class" if isinstance(node, ast.ClassDef) else "function"
                facts.append({"id": _stable_id(kind, rel, node.lineno, node.col_offset, qualified),
                              "kind": kind, "path": rel, "line": node.lineno, "name": node.name,
                              "qualified_name": qualified, "snippet": _snippet(lines, node.lineno),
                              **({"bases": [_dotted(b) for b in node.bases],
                                  "resolved_bases": [resolve_call(_dotted(b), mod, None, None, set(), set()) for b in node.bases],
                                  **_class_members(node, rel, lines, lambda name: resolve_call(name, mod, None, qualified, set(), set()))} if kind == "class" else {})})
                is_enum = kind == "class" and any(
                    _dotted(base).split(".")[-1] in {"Enum", "IntEnum", "StrEnum", "Flag", "IntFlag"}
                    for base in node.bases
                )
                next_class = qualified if kind == "class" else class_scope
                next_function = qualified if kind == "function" else function_scope
                next_shadowed = _bound_names(node) if kind == "function" else set()
                next_ambiguous = _ambiguous_names(node) if kind == "function" else set()
                if kind == "function":
                    for decorator in node.decorator_list:
                        if isinstance(decorator, ast.Call) and _dotted(decorator.func).rsplit(".", 1)[-1].lower() in _ROUTE_METHODS:
                            append_route(decorator, rel, lines, qualified)
                for child in ast.iter_child_nodes(node):
                    visit(child, next_function, next_class, next_shadowed, next_ambiguous, is_enum if kind == "class" else False)
                return

            if isinstance(node, (ast.Import, ast.ImportFrom)):
                if isinstance(node, ast.Import):
                    entries = [(a.name, a.asname, 0, None) for a in node.names]
                else:
                    target_module = _relative_import_target(node.module or "", node.level, mod, module_packages[mod])
                    entries = [(a.name, a.asname, node.level, target_module) for a in node.names]
                for imported_name, alias, level, target_module in entries:
                    if imported_name == "*":
                        continue
                    local = alias or (imported_name.split(".")[0] if target_module is None else imported_name)
                    imported_module = imported_name if target_module is None else target_module
                    resolved_module = _module_for_name(canonical_import(imported_module, mod), modules)
                    facts.append({"id": _stable_id("import", rel, node.lineno, node.col_offset, f"{local}:{imported_module}"),
                                  "kind": "import", "path": rel, "line": node.lineno,
                                  "name": local, "module": imported_module, "alias": alias,
                                  "level": level, "resolved_path": modules.get(resolved_module),
                                  "unresolved": resolved_module is None, "snippet": _snippet(lines, node.lineno)})
                return

            if isinstance(node, ast.Call):
                callee = _dotted(node.func) if isinstance(node.func, (ast.Name, ast.Attribute)) else "<dynamic>"
                resolved = resolve_call(callee, mod, function_scope, class_scope, shadowed, ambiguous)
                caller = function_scope or mod
                facts.append({"id": _stable_id("call", rel, node.lineno, node.col_offset, f"{caller}:{callee}"),
                              "kind": "call", "path": rel, "line": node.lineno,
                              "column": node.col_offset, "caller": caller, "callee": callee,
                              "target": resolved, "unresolved": resolved is None,
                              "snippet": _snippet(lines, node.lineno)})

            if isinstance(node, ast.If):
                expression = ast.unparse(node.test)
                facts.append({"id": _stable_id("condition", rel, node.lineno, node.col_offset, expression),
                              "kind": "condition", "path": rel, "line": node.lineno,
                              "expression": expression, "snippet": _snippet(lines, node.lineno)})

            if isinstance(node, ast.Raise):
                expression = ast.unparse(node.exc) if node.exc is not None else None
                facts.append({"id": _stable_id("raise", rel, node.lineno, node.col_offset, expression or "bare"),
                              "kind": "raise", "path": rel, "line": node.lineno,
                              "exception": expression, "snippet": _snippet(lines, node.lineno)})

            if isinstance(node, ast.Return):
                expression = ast.unparse(node.value) if node.value is not None else None
                facts.append({"id": _stable_id("return", rel, node.lineno, node.col_offset, expression or "none"),
                              "kind": "return", "path": rel, "line": node.lineno,
                              "expression": expression, "snippet": _snippet(lines, node.lineno)})

            if isinstance(node, (ast.Assign, ast.AnnAssign)):
                assignment_fact(node, rel, lines, mod, class_scope, function_scope,
                                enum_class and function_scope is None)

            for child in ast.iter_child_nodes(node):
                visit(child, function_scope, class_scope, shadowed, ambiguous, enum_class)

        visit(tree)

    facts.sort(key=lambda f: (f["path"], f["line"], f["kind"], f["id"]))
    errors.sort(key=lambda e: (e["path"], e["line"] or 0, e["message"]))
    return {"facts": facts, "errors": errors}


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Extract deterministic Python source facts as JSON.")
    parser.add_argument("root", type=Path, help="source root used to confine extraction and evidence paths")
    parser.add_argument("paths", nargs="*", help="files or directories under root; defaults to all Python files")
    args = parser.parse_args(argv)
    result = extract(args.root, args.paths or None)
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8", errors="strict")
    sys.stdout.write(json.dumps(result, ensure_ascii=False, indent=2, allow_nan=False) + "\n")
    return 1 if result["errors"] else 0


if __name__ == "__main__":
    raise SystemExit(main())
