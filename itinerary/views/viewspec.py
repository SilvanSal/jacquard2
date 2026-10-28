from __future__ import annotations

"""Strict validator for the problem-scoped view JSON described in prompts/view-composer.md.

Small renderer-facing extensions accepted here:
* sequence messages have integer ``order`` (ascending array order, contiguous from 1); an
  optional ``N:`` label prefix must agree with it;
* state transitions may expose parsed ``trigger``, ``guard`` and ``effect`` fields. If
  ``label`` is supplied, it must parse as ``trigger [guard] / effect`` and agree with
  those fields;
* sequence fragments use ``operands`` with inclusive ``from_order``/``to_order``
  message ranges and an optional ``guard``. ``alt``, ``opt`` and ``loop`` require guards;
  ``par`` operands may omit them.

The validator does not infer diagram content. Missing evidence on a diagram element or
edge is always an error; uncited hypotheses belong in the view's ``uncertainties``.
"""

import argparse
import glob
import json
import re
import sys
from pathlib import Path, PurePosixPath
from typing import Any

ELEMENT_KINDS = {
    "code.dependencies": {"file", "folder"},
    "uml.sequence": {"lifeline", "fragment"},
    "uml.state_machine": {"initial", "state", "final", "choice", "junction"},
    "uml.activity": {"initial", "activity_final", "flow_final", "action", "decision", "merge", "fork", "join", "object", "partition"},
    "uml.class": {"class", "interface", "enumeration"},
    "bpmn.process": {"pool", "lane", "start_event", "intermediate_event", "end_event", "task", "subprocess", "exclusive_gateway", "parallel_gateway", "inclusive_gateway", "event_based_gateway", "data_object", "data_store"},
    "er.diagram": {"entity"},
    "c4.deployment": {"deployment_node", "container_instance", "artifact"},
    "uml.deployment": {"deployment_node", "container_instance", "artifact"},
    "c4.container": {"person", "software_system", "container"},
    "c4.component": {"person", "software_system", "container", "component"},
    "lineage": {"source", "transform", "sink"},
    "research.network": {"question", "option", "finding", "source", "decision"},
}
EDGE_KINDS = {
    "code.dependencies": {"imports", "calls", "references"},
    "uml.sequence": {"message"},
    "uml.state_machine": {"transition"},
    "uml.activity": {"control_flow", "object_flow"},
    "uml.class": {"association", "aggregation", "composition", "generalization", "realization", "dependency"},
    "bpmn.process": {"sequence_flow", "message_flow", "association"},
    "er.diagram": {"relationship"},
    "c4.deployment": {"relationship"},
    "uml.deployment": {"communication_path"},
    "c4.container": {"relationship"},
    "c4.component": {"relationship"},
    "lineage": {"flows_to"},
    "research.network": {"investigates", "records", "cites", "informs", "selects"},
}
NOTATIONS = set(ELEMENT_KINDS)
_CONFIDENCE = {"low", "med", "high"}
_STATE_LABEL_RE = re.compile(r"^\s*(.*?)\s*(?:\[(.*?)\])?\s*(?:/\s*(.*?))?\s*$")
_SEQUENCE_PREFIX_RE = re.compile(r"^\s*(\d+)\s*:\s*(.+?)\s*$", re.S)


def _is_record(value: Any) -> bool:
    return isinstance(value, dict)


def _text(value: Any) -> bool:
    return isinstance(value, str) and bool(value.strip())


def _positive_int(value: Any) -> bool:
    return isinstance(value, int) and not isinstance(value, bool) and value > 0


def _string_list(value: Any) -> bool:
    return isinstance(value, list) and all(_text(item) for item in value)


def _facts_index(facts: Any) -> tuple[set[str], dict[str, dict[str, Any]]]:
    records = facts.get("facts") if isinstance(facts, dict) else None
    if not isinstance(records, list):
        return set(), {}
    by_id: dict[str, dict[str, Any]] = {}
    for record in records:
        if isinstance(record, dict) and _text(record.get("id")):
            by_id[record["id"]] = record
    return set(by_id), by_id


def _validate_fact_catalog(facts: Any) -> list[str]:
    if not isinstance(facts, dict) or not isinstance(facts.get("facts"), list):
        return ["facts: expected an object with a facts list"]
    errors: list[str] = []
    seen: set[str] = set()
    for index, fact in enumerate(facts["facts"]):
        at = f"facts[{index}]"
        if not isinstance(fact, dict):
            errors.append(f"{at}: expected an object")
            continue
        fact_id = fact.get("id")
        if not _text(fact_id):
            errors.append(f"{at}.id: expected a non-empty string")
        elif fact_id in seen:
            errors.append(f"{at}.id: duplicate fact id {fact_id!r}")
        else:
            seen.add(fact_id)
        if not _text(fact.get("kind")):
            errors.append(f"{at}.kind: expected a non-empty string")
        if not _relative_path(fact.get("path")):
            errors.append(f"{at}.path: expected a project-relative path")
        if not _positive_int(fact.get("line")):
            errors.append(f"{at}.line: expected a positive integer")
    return errors


def _relative_path(value: Any) -> bool:
    if not _text(value):
        return False
    path = value.replace("\\", "/")
    pure = PurePosixPath(path)
    return not pure.is_absolute() and not re.match(r"^[A-Za-z]:", path) and all(part not in {"", ".", ".."} for part in path.split("/"))


def _evidence(value: Any, where: str, errors: list[str], fact_ids: set[str], facts_given: bool, facts: Any) -> list[str]:
    """Validate evidence list; return project-relative paths resolvable from evidence."""
    paths: list[str] = []
    if not isinstance(value, list) or not value:
        errors.append(f"{where}.evidence: must be a non-empty list")
        return paths
    valid_count = 0
    for index, item in enumerate(value):
        at = f"{where}.evidence[{index}]"
        if isinstance(item, str):
            if not item.strip():
                errors.append(f"{at}: fact id must be a non-empty string")
            elif not facts_given:
                errors.append(f"{at}: fact ids require a readable facts catalog")
            elif facts_given and item not in fact_ids:
                errors.append(f"{at}: unknown fact id {item!r}")
            else:
                valid_count += 1
                record = next((r for r in (facts.get("facts", []) if isinstance(facts, dict) else []) if isinstance(r, dict) and r.get("id") == item), None)
                if record and _relative_path(record.get("path")):
                    paths.append(record["path"].replace("\\", "/"))
            continue
        if not isinstance(item, dict):
            errors.append(f"{at}: expected an inline citation or fact id")
            continue
        fact_id = item.get("fact_id", item.get("fact"))
        if fact_id is not None:
            if not _text(fact_id):
                errors.append(f"{at}: fact_id must be a non-empty string")
            elif not facts_given:
                errors.append(f"{at}: fact ids require a readable facts catalog")
            elif facts_given and fact_id not in fact_ids:
                errors.append(f"{at}: unknown fact id {fact_id!r}")
            else:
                valid_count += 1
                record = next((r for r in (facts.get("facts", []) if isinstance(facts, dict) else []) if isinstance(r, dict) and r.get("id") == fact_id), None)
                if record and _relative_path(record.get("path")):
                    paths.append(record["path"].replace("\\", "/"))
            continue
        path, line, snippet = item.get("path"), item.get("line"), item.get("snippet")
        ok = True
        if not _relative_path(path):
            errors.append(f"{at}: path must be project-relative and must not escape the project")
            ok = False
        if not _positive_int(line):
            errors.append(f"{at}: line must be a positive integer")
            ok = False
        if not _text(snippet):
            errors.append(f"{at}: snippet must be a non-empty string")
            ok = False
        elif len(snippet) > 500:
            errors.append(f"{at}: snippet must be short (500 characters or fewer)")
            ok = False
        if ok:
            valid_count += 1
            paths.append(path.replace("\\", "/"))
    if not valid_count:
        errors.append(f"{where}.evidence: at least one citation must be valid")
    return paths


def _sequence_message_order(message: dict[str, Any]) -> int | None:
    explicit = message.get("order")
    if _positive_int(explicit):
        return explicit
    label = message.get("label")
    if isinstance(label, str):
        match = _SEQUENCE_PREFIX_RE.fullmatch(label)
        if match:
            return int(match.group(1))
    return None


def _parse_transition_label(label: Any) -> tuple[bool, tuple[str, str, str], str]:
    if not isinstance(label, str) or not label.strip():
        return False, ("", "", ""), "label must be a non-empty string"
    text = label.strip()
    if text.count("[") != text.count("]") or text.count("[") > 1 or text.count("]") > 1:
        return False, ("", "", ""), "malformed guard brackets"
    if text.count("/") > 1:
        return False, ("", "", ""), "label may contain at most one effect separator '/'"
    match = _STATE_LABEL_RE.fullmatch(text)
    if not match:
        return False, ("", "", ""), "malformed transition label"
    trigger, guard, effect = (part.strip() if part else "" for part in match.groups())
    # Brackets and slash must occur in UML order, with no stray bracket characters.
    if "[" in text and (text.find("[") > (text.find("/") if "/" in text else len(text))):
        return False, ("", "", ""), "guard must precede the effect separator"
    if any(ch in trigger for ch in "[]/") or any(ch in guard for ch in "[]/") or any(ch in effect for ch in "[]/"):
        return False, ("", "", ""), "malformed transition label"
    if not (trigger or guard or effect):
        return False, ("", "", ""), "transition label must contain a trigger, guard or effect"
    return True, (trigger, guard, effect), ""


def _validate_parent_graph(elements: list[dict[str, Any]], notation: str, where: str, errors: list[str]) -> None:
    by_id = {e.get("id"): e for e in elements if isinstance(e.get("id"), str)}
    for element in elements:
        if not isinstance(element, dict) or "parent" not in element or element.get("parent") is None:
            continue
        parent = element.get("parent")
        at = f"{where}.elements[{element.get('id', '?')}].parent"
        if not _text(parent):
            errors.append(f"{at}: parent must be an element id")
            continue
        target = by_id.get(parent)
        if target is None:
            errors.append(f"{at}: unknown parent {parent!r}")
            continue
        allowed = {
            "uml.state_machine": {"state"},
            "uml.activity": {"partition"},
            "c4.container": {"software_system", "container"},
            "c4.component": {"software_system", "container", "component"},
            "bpmn.process": {"pool", "lane", "subprocess"},
            "c4.deployment": {"deployment_node"},
            "uml.deployment": {"deployment_node"},
        }.get(notation, set())
        parent_kind = target.get("kind")
        if notation == "uml.state_machine" and element.get("kind") not in {"initial", "state", "final", "choice", "junction"}:
            errors.append(f"{at}: only state-machine vertices can belong to a region")
        elif notation == "uml.activity" and element.get("kind") not in ELEMENT_KINDS[notation]:
            errors.append(f"{at}: unsupported activity partition member")
        elif notation in {"c4.container", "c4.component"} and element.get("kind") not in ELEMENT_KINDS[notation]:
            errors.append(f"{at}: unsupported C4 boundary member")
        elif notation == "bpmn.process" and element.get("kind") == "pool":
            errors.append(f"{at}: BPMN pools cannot be nested")
        elif notation in {"c4.deployment", "uml.deployment"} and element.get("kind") == "deployment_node":
            pass
        elif notation in {"c4.deployment", "uml.deployment"} and element.get("kind") not in {"container_instance", "artifact"}:
            errors.append(f"{at}: only deployment nodes can contain artifacts or instances")
        elif notation not in {"uml.state_machine", "uml.activity", "c4.container", "c4.component", "bpmn.process", "c4.deployment", "uml.deployment"}:
            errors.append(f"{at}: parent is not supported for {notation}")
        elif not isinstance(parent_kind, str) or parent_kind not in allowed:
            errors.append(f"{at}: {notation} parent must be one of {sorted(allowed)}")

    visited: set[str] = set()
    for origin in by_id:
        if origin in visited:
            continue
        chain: list[str] = []
        positions: dict[str, int] = {}
        current = origin
        while current in by_id and current not in visited:
            if current in positions:
                errors.append(f"{where}: parent links contain a cycle involving {current!r}")
                break
            positions[current] = len(chain)
            chain.append(current)
            parent = by_id[current].get("parent")
            if not isinstance(parent, str) or parent not in by_id:
                break
            current = parent
        visited.update(chain)


BPMN_FLOW_KINDS = {"start_event", "intermediate_event", "end_event", "task", "subprocess", "exclusive_gateway", "parallel_gateway", "inclusive_gateway", "event_based_gateway"}
BPMN_EVENT_TRIGGERS = {"none", "message", "timer", "error", "signal"}
ER_CARDINALITIES = {"one", "zero_or_one", "many", "one_or_many", "zero_or_many"}


def _bpmn_process_key(element: dict[str, Any], by_id: dict[str, dict[str, Any]]) -> tuple[str | None, str | None]:
    """Return enclosing pool and nearest enclosing subprocess for a BPMN element."""
    parent = element.get("parent")
    pool = element.get("id") if element.get("kind") == "pool" else None
    subprocess = None
    seen: set[str] = set()
    while isinstance(parent, str) and parent in by_id and parent not in seen:
        seen.add(parent)
        ancestor = by_id[parent]
        kind = ancestor.get("kind")
        if kind == "pool" and pool is None:
            pool = parent
        if kind == "subprocess" and subprocess is None:
            subprocess = parent
        parent = ancestor.get("parent")
    return pool, subprocess


def _validate_bpmn(elements: list[Any], edges: list[Any], element_map: dict[str, dict[str, Any]],
                   outgoing: dict[str, list[dict[str, Any]]], where: str, errors: list[str]) -> None:
    pools = {eid for eid, element in element_map.items() if element.get("kind") == "pool"}
    flow_nodes = {eid: e for eid, e in element_map.items() if isinstance(e.get("kind"), str) and e.get("kind") in BPMN_FLOW_KINDS}
    by_key: dict[tuple[str | None, str | None], set[str]] = {}
    starts: dict[tuple[str | None, str | None], list[str]] = {}
    ends: dict[tuple[str | None, str | None], set[str]] = {}
    for eid, element in element_map.items():
        kind = element.get("kind")
        if kind == "lane":
            parent = element.get("parent")
            if not isinstance(parent, str) or parent not in pools:
                errors.append(f"{where}.elements[{eid}].parent: a BPMN lane must belong directly to a pool")
        if isinstance(kind, str) and (kind in BPMN_FLOW_KINDS or kind in {"data_object", "data_store"}):
            pool, _ = _bpmn_process_key(element, element_map)
            if pool is None:
                errors.append(f"{where}.elements[{eid}]: BPMN flow and data objects must be nested in a pool")
        if isinstance(kind, str) and kind in {"start_event", "intermediate_event", "end_event"}:
            trigger = element.get("trigger")
            if not isinstance(trigger, str) or trigger not in BPMN_EVENT_TRIGGERS:
                errors.append(f"{where}.elements[{eid}].trigger: expected none, message, timer, error or signal")
            elif trigger == "timer" and kind == "end_event":
                errors.append(f"{where}.elements[{eid}].trigger: timer is not supported on end events")
            elif trigger == "error" and kind in {"start_event", "intermediate_event"}:
                errors.append(f"{where}.elements[{eid}].trigger: error is supported only on end events in this BPMN subset")
        if kind == "task" and (not isinstance(element.get("type"), str) or element.get("type") not in {"user", "service", "manual", "send", "receive", "script"}):
            errors.append(f"{where}.elements[{eid}].type: expected user, service, manual, send, receive or script")
        if isinstance(kind, str) and kind in BPMN_FLOW_KINDS:
            key = _bpmn_process_key(element, element_map)
            by_key.setdefault(key, set()).add(eid)
            if kind == "start_event":
                starts.setdefault(key, []).append(eid)
            if kind == "end_event":
                ends.setdefault(key, set()).add(eid)

    adjacency: dict[str, set[str]] = {eid: set() for eid in flow_nodes}
    for eid, element in flow_nodes.items():
        if element.get("kind") != "exclusive_gateway":
            continue
        branches = [edge for edge in outgoing.get(eid, []) if edge.get("kind") == "sequence_flow"]
        if len(branches) < 2:
            continue  # A merge gateway has incoming flows and a single outgoing flow.
        defaults = [edge for edge in branches if edge.get("default") is True]
        if len(defaults) != 1:
            errors.append(f"{where}.elements[{eid}]: an exclusive split requires exactly one default outgoing flow")
        for edge in branches:
            at = f"{where}.edges[{edge.get('id', '?')}]"
            if edge.get("default") is True:
                if _text(edge.get("guard")):
                    errors.append(f"{at}: a default flow cannot also have a guard")
            elif edge.get("default") not in (None, False):
                errors.append(f"{at}.default: expected a boolean")
            elif not _text(edge.get("guard")):
                errors.append(f"{at}: exclusive split flows need a condition or the default marker")

    for eid, element in flow_nodes.items():
        if element.get("kind") != "event_based_gateway":
            continue
        branches = [edge for edge in outgoing.get(eid, []) if edge.get("kind") == "sequence_flow"]
        if len(branches) < 2:
            errors.append(f"{where}.elements[{eid}]: event_based_gateway requires at least two outgoing sequence flows")
        for edge in branches:
            target_id = edge.get("to")
            target = element_map.get(target_id, {}) if isinstance(target_id, str) else {}
            target_kind = target.get("kind")
            valid_catch_event = target_kind == "intermediate_event" and target.get("trigger") in {"message", "timer", "signal"}
            valid_receive_task = target_kind == "task" and target.get("type") == "receive"
            if not (valid_catch_event or valid_receive_task):
                errors.append(f"{where}.edges[{edge.get('id', '?')}]: event_based_gateway branches must lead to message/timer/signal catch events or receive tasks")

    for edge in edges:
        if not isinstance(edge, dict):
            continue
        kind, source, target = edge.get("kind"), edge.get("from"), edge.get("to")
        if not isinstance(source, str) or not isinstance(target, str) or source not in element_map or target not in element_map:
            continue
        source_pool, source_sub = _bpmn_process_key(element_map[source], element_map)
        target_pool, target_sub = _bpmn_process_key(element_map[target], element_map)
        at = f"{where}.edges[{edge.get('id', '?')}]"
        if kind == "sequence_flow":
            if "default" in edge and not isinstance(edge.get("default"), bool):
                errors.append(f"{at}.default: expected a boolean")
            if element_map[source].get("kind") == "start_event" and any(e.get("kind") == "sequence_flow" and e.get("to") == source for e in edges if isinstance(e, dict)):
                errors.append(f"{at}: a start_event cannot have incoming sequence flows")
            if element_map[target].get("kind") == "end_event" and any(e.get("kind") == "sequence_flow" and e.get("from") == target for e in edges if isinstance(e, dict)):
                errors.append(f"{at}: an end_event cannot have outgoing sequence flows")
            if source not in flow_nodes or target not in flow_nodes:
                errors.append(f"{at}: sequence_flow endpoints must be BPMN flow objects")
                continue
            if source_pool is None or source_pool != target_pool:
                errors.append(f"{at}: sequence_flow endpoints must be in the same pool")
            if source_sub != target_sub:
                errors.append(f"{at}: sequence_flow endpoints must be in the same subprocess region")
            if source_pool == target_pool and source_sub == target_sub:
                adjacency.setdefault(source, set()).add(target)
        elif kind == "message_flow":
            if source_pool is None or target_pool is None or source_pool == target_pool:
                errors.append(f"{at}: message_flow endpoints must be in different pools")
            allowed_message_kinds = {"pool", "task", "subprocess", "start_event", "intermediate_event", "end_event"}
            if element_map[source].get("kind") not in allowed_message_kinds or element_map[target].get("kind") not in allowed_message_kinds:
                errors.append(f"{at}: message_flow endpoints must be pools, tasks, subprocesses or events")

    for key, node_ids in by_key.items():
        start_ids = starts.get(key, [])
        if len(start_ids) != 1:
            if not start_ids:
                errors.append(f"{where}: BPMN process {key!r} requires exactly one start event")
            elif not all(flow_nodes[sid].get("trigger") != "none" for sid in start_ids):
                errors.append(f"{where}: multiple starts in BPMN process {key!r} require an explicit non-none trigger and evidence on every start")
        ends_here = ends.get(key, set())
        if not ends_here:
            errors.append(f"{where}: BPMN process {key!r} has no end event")
        # Each node must be reachable from a start, and must have a path to an end.
        reachable: set[str] = set()
        todo = list(start_ids)
        while todo:
            node = todo.pop()
            if node in reachable:
                continue
            reachable.add(node)
            todo.extend(adjacency.get(node, set()) - reachable)
        reverse: dict[str, set[str]] = {node: set() for node in node_ids}
        for src in node_ids:
            for dst in adjacency.get(src, set()):
                if dst in node_ids:
                    reverse.setdefault(dst, set()).add(src)
        reaches_end: set[str] = set()
        todo = list(ends_here)
        while todo:
            node = todo.pop()
            if node in reaches_end:
                continue
            reaches_end.add(node)
            todo.extend(reverse.get(node, set()) - reaches_end)
        for node in sorted(node_ids):
            if node not in reachable:
                errors.append(f"{where}.elements[{node}]: BPMN flow object is unreachable from its process start")
            if node not in reaches_end:
                errors.append(f"{where}.elements[{node}]: BPMN flow object has no path to an end event")




def _validate_er(elements: list[Any], edges: list[Any], element_map: dict[str, dict[str, Any]], where: str,
                 errors: list[str], fact_ids: set[str], facts_given: bool, facts: Any) -> None:
    attrs: dict[tuple[str, str], dict[str, Any]] = {}
    for eid, element in element_map.items():
        raw_attrs = element.get("attributes", [])
        if not isinstance(raw_attrs, list):
            errors.append(f"{where}.elements[{eid}].attributes: expected a list")
            continue
        names: set[str] = set()
        for index, attribute in enumerate(raw_attrs):
            at = f"{where}.elements[{eid}].attributes[{index}]"
            if not isinstance(attribute, dict):
                errors.append(f"{at}: expected an object")
                continue
            name = attribute.get("name")
            if not _text(name):
                errors.append(f"{at}.name: expected a non-empty column name")
                continue
            if name in names:
                errors.append(f"{at}.name: duplicate attribute {name!r}")
            names.add(name)
            if "type" in attribute and not _text(attribute.get("type")):
                errors.append(f"{at}.type: expected a non-empty type when present")
            for flag in ("pk", "fk", "nullable"):
                if flag in attribute and not isinstance(attribute.get(flag), bool):
                    errors.append(f"{at}.{flag}: expected a boolean")
            _evidence(attribute.get("evidence"), at, errors, fact_ids, facts_given, facts)
            attrs[(eid, name)] = attribute

    for index, edge in enumerate(edges):
        if not isinstance(edge, dict) or edge.get("kind") != "relationship":
            continue
        at = f"{where}.edges[{edge.get('id', index)}]"
        source, target = edge.get("from"), edge.get("to")
        if isinstance(source, str) and source in element_map and element_map[source].get("kind") != "entity":
            errors.append(f"{at}.from: ER relationships must connect entities")
        if isinstance(target, str) and target in element_map and element_map[target].get("kind") != "entity":
            errors.append(f"{at}.to: ER relationships must connect entities")
        cardinality = edge.get("cardinality")
        if not isinstance(cardinality, dict):
            errors.append(f"{at}.cardinality: expected from/to cardinalities")
        else:
            for side in ("from", "to"):
                value = cardinality.get(side)
                if not isinstance(value, str) or value not in ER_CARDINALITIES:
                    errors.append(f"{at}.cardinality.{side}: expected one, zero_or_one, many, one_or_many or zero_or_many")
        if not _text(edge.get("label")):
            errors.append(f"{at}.label: expected a relationship description")
        fk_column = edge.get("fk_column")
        fk_attr: dict[str, Any] | None = None
        if not isinstance(fk_column, dict) or not _text(fk_column.get("entity")) or not _text(fk_column.get("attribute")):
            errors.append(f"{at}.fk_column: expected {{entity, attribute}} metadata for the foreign-key column")
        else:
            fk_entity, fk_name = fk_column["entity"], fk_column["attribute"]
            if not isinstance(source, str) or not isinstance(target, str) or fk_entity not in {source, target}:
                errors.append(f"{at}.fk_column.entity: must be one endpoint of the relationship")
            fk_attr = attrs.get((fk_entity, fk_name))
            if fk_attr is None:
                errors.append(f"{at}.fk_column: {fk_entity}.{fk_name} is not a displayed entity attribute")
            elif fk_attr.get("fk") is not True:
                errors.append(f"{at}.fk_column: referenced attribute must be marked fk=true with its own evidence")
        if "identifying" in edge:
            identifying = edge.get("identifying")
            if not isinstance(identifying, bool):
                errors.append(f"{at}.identifying: expected a boolean")
            elif identifying and (fk_attr is None or fk_attr.get("pk") is not True):
                errors.append(f"{at}.identifying: the evidenced FK column must also be marked pk=true")


def _validate_members(element: dict[str, Any], where: str, errors: list[str], fact_ids: set[str], facts_given: bool, facts: Any) -> None:
    """Class-member lists: strings, or objects with a name (and their own evidence when given)."""
    kind = element.get("kind")
    for key in ("attributes", "operations", "literals"):
        if key not in element:
            continue
        members = element[key]
        at = f"{where}.elements[{element.get('id', '?')}].{key}"
        if not isinstance(members, list):
            errors.append(f"{at}: expected a list")
        elif key == "literals" and kind != "enumeration":
            errors.append(f"{at}: only enumerations have literals")
        elif key == "operations" and kind == "enumeration":
            errors.append(f"{at}: enumerations list literals, not operations")
        else:
            for index, member in enumerate(members):
                if isinstance(member, str):
                    if not member.strip():
                        errors.append(f"{at}[{index}]: expected non-empty text")
                elif not isinstance(member, dict) or not _text(member.get("name")):
                    errors.append(f"{at}[{index}]: expected text or an object with a name")
                else:
                    if "evidence" in member:
                        _evidence(member["evidence"], f"{at}[{index}]", errors, fact_ids, facts_given, facts)
                    if "visibility" in member and member["visibility"] not in {"public", "private", "protected", "package"}:
                        errors.append(f"{at}[{index}].visibility: expected public, private, protected or package")


def _validate_class_edges(edges: list[Any], element_map: dict[str, dict[str, Any]], where: str, errors: list[str]) -> None:
    for edge in edges:
        if not isinstance(edge, dict):
            continue
        at = f"{where}.edges[{edge.get('id', '?')}]"
        for key in ("multiplicity", "roles"):
            value = edge.get(key)
            if value is None:
                continue
            if not isinstance(value, dict) or not value or any(side not in {"from", "to"} or not _text(text) for side, text in value.items()):
                errors.append(f"{at}.{key}: expected non-empty text for from and/or to")
        if "navigable" in edge and edge["navigable"] not in {"to", "from", "both"}:
            errors.append(f"{at}.navigable: expected to, from or both")
        kinds = (element_map.get(edge.get("from"), {}).get("kind"), element_map.get(edge.get("to"), {}).get("kind"))
        if edge.get("kind") == "realization" and kinds[1] not in (None, "interface"):
            errors.append(f"{at}: a realization points at the interface it realizes")
        if edge.get("kind") == "generalization" and (kinds[0] != kinds[1] or kinds[0] == "enumeration") and None not in kinds:
            errors.append(f"{at}: generalization connects two classes or two interfaces")
        if edge.get("kind") in {"aggregation", "composition"} and "enumeration" in kinds:
            errors.append(f"{at}: an enumeration cannot be the whole or the part of an {edge.get('kind')}")


def _validate_activity_like(notation: str, elements: list[Any], edges: list[Any], element_map: dict[str, dict[str, Any]],
                            where: str, errors: list[str]) -> None:
    """Activity nodes/flows and lineage steps share the activity vocabulary (lineage is drawn as an activity)."""
    for edge in edges:
        if not isinstance(edge, dict):
            continue
        at = f"{where}.edges[{edge.get('id', '?')}]"
        source, target = element_map.get(edge.get("from"), {}), element_map.get(edge.get("to"), {})
        sk, tk = source.get("kind"), target.get("kind")
        if notation == "uml.activity":
            if "partition" in (sk, tk):
                errors.append(f"{at}: partitions group nodes; flows connect nodes")
            if sk in {"activity_final", "flow_final"}:
                errors.append(f"{at}.from: a final node has no outgoing flow")
            if tk == "initial":
                errors.append(f"{at}.to: an initial node has no incoming flow")
            if edge.get("kind") == "control_flow" and "object" in (sk, tk):
                errors.append(f"{at}: control flows cannot touch object nodes; use an object_flow")
            if edge.get("kind") == "object_flow" and (sk in {"initial", "decision", "merge", "fork", "join"} and tk in {"initial", "decision", "merge", "fork", "join", "activity_final", "flow_final"}):
                errors.append(f"{at}: an object_flow carries data between actions or object nodes")
        elif notation == "lineage":
            if sk == "sink":
                errors.append(f"{at}.from: a sink has no outgoing flow; use a separate source for what is read back")
            if tk == "source":
                errors.append(f"{at}.to: a source has no incoming flow")
            order = {"source": 0, "transform": 1, "sink": 2}
            if sk in order and tk in order and order[sk] > order[tk]:
                errors.append(f"{at}: lineage must flow from source through transforms to sink")


def _validate_deployment(elements: list[Any], edges: list[Any], element_map: dict[str, dict[str, Any]],
                         notation: str, where: str, errors: list[str]) -> None:
    for eid, element in element_map.items():
        kind = element.get("kind")
        at = f"{where}.elements[{eid}]"
        if kind == "deployment_node":
            for field in ("technology", "environment"):
                if not _text(element.get(field)):
                    errors.append(f"{at}.{field}: deployment nodes require {field}")
        elif kind in {"container_instance", "artifact"}:
            parent = element.get("parent")
            if not isinstance(parent, str) or parent not in element_map or element_map[parent].get("kind") != "deployment_node":
                errors.append(f"{at}.parent: {kind} must belong to a deployment_node")
    for edge in edges:
        if not isinstance(edge, dict):
            continue
        at = f"{where}.edges[{edge.get('id', '?')}]"
        source, target = edge.get("from"), edge.get("to")
        if isinstance(source, str) and source in element_map and element_map[source].get("kind") not in {"deployment_node", "container_instance"}:
            errors.append(f"{at}.from: deployment links must start at a deployment node or container instance")
        if isinstance(target, str) and target in element_map and element_map[target].get("kind") not in {"deployment_node", "container_instance"}:
            errors.append(f"{at}.to: deployment links must end at a deployment node or container instance")
        if notation == "uml.deployment" and edge.get("kind") == "communication_path":
            protocol = edge.get("protocol")
            label = edge.get("label")
            if protocol is not None and not _text(protocol):
                errors.append(f"{at}.protocol: expected non-empty text when present")
            if not _text(protocol) and not _text(label):
                errors.append(f"{at}: communication_path needs a label or evidenced protocol")


def _validate_design_metadata(view, where, errors, fact_ids, facts_given, facts):
    perspective = view.get("perspective")
    if "perspective" in view and (not isinstance(perspective, str) or perspective not in {"planned", "implemented", "research"}):
        errors.append(f"{where}.perspective: expected planned, implemented or research")
    if perspective == "research" and view.get("notation") != "research.network":
        errors.append(f"{where}.perspective: research is reserved for research.network views")
    if "basis" in view or "perspective" in view:
        basis = view.get("basis")
        if not isinstance(basis, list) or not basis:
            errors.append(f"{where}.basis: expected non-empty source snapshots; run stage_views.py stamp")
        else:
            seen = set()
            for i, source in enumerate(basis):
                at = f"{where}.basis[{i}]"
                if not isinstance(source, dict) or not _relative_path(source.get("path")) or not re.fullmatch(r"[0-9a-f]{64}", str(source.get("sha256", ""))):
                    errors.append(f"{at}: expected project-relative path and SHA-256")
                elif source["path"] in seen:
                    errors.append(f"{at}: duplicate snapshot path")
                else:
                    seen.add(source["path"])
    if "comparison" not in view:
        return
    comparison = view["comparison"]
    if perspective != "implemented":
        errors.append(f"{where}.comparison: only implementation views can compare against a plan")
    if not isinstance(comparison, dict) or not _text(comparison.get("baseline")):
        errors.append(f"{where}.comparison: expected a planned baseline view_id and items")
        return
    items = comparison.get("items")
    if not isinstance(items, list) or not 1 <= len(items) <= 12:
        errors.append(f"{where}.comparison.items: expected 1 to 12 evidence-backed records")
        return
    for i, item in enumerate(items):
        at = f"{where}.comparison.items[{i}]"
        if not isinstance(item, dict):
            errors.append(f"{at}: expected an object")
            continue
        if not _text(item.get("planned_ref")) or "actual_ref" not in item or item["actual_ref"] is not None and not _text(item["actual_ref"]):
            errors.append(f"{at}: expected planned_ref and actual_ref (null when not established)")
        status = item.get("status")
        if not isinstance(status, str) or status not in {"implemented", "stubbed", "changed", "missing", "not_checked"}:
            errors.append(f"{at}.status: unsupported comparison result")
        if isinstance(status, str) and status in {"implemented", "stubbed", "changed"} and not _text(item.get("actual_ref")):
            errors.append(f"{at}.actual_ref: this result requires an implementation element")
        if not _text(item.get("reason")):
            errors.append(f"{at}.reason: expected a plain explanation of the result and its limits")
        _evidence(item.get("evidence"), at, errors, fact_ids, facts_given, facts)


def _validate_view(view: Any, index: int, errors: list[str], fact_ids: set[str], facts_given: bool, facts: Any,
                   basket_refs: set[str], basket_paths: set[str]) -> None:
    where = f"views[{index}]"
    if not isinstance(view, dict):
        errors.append(f"{where}: expected an object")
        return
    _validate_design_metadata(view, where, errors, fact_ids, facts_given, facts)
    if not _text(view.get("view_id")):
        errors.append(f"{where}.view_id: expected a non-empty string")
    if not _text(view.get("question")):
        errors.append(f"{where}.question: expected one plain-language question")
    if not _text(view.get("why_this_notation")):
        errors.append(f"{where}.why_this_notation: expected a short rationale")
    notation = view.get("notation")
    if not isinstance(notation, str) or notation not in NOTATIONS:
        errors.append(f"{where}.notation: unsupported notation {notation!r}")
        return
    elements = view.get("elements")
    edges = view.get("edges")
    if not isinstance(elements, list):
        errors.append(f"{where}.elements: expected a list")
        elements = []
    if not isinstance(edges, list):
        errors.append(f"{where}.edges: expected a list")
        edges = []
    if not elements:
        errors.append(f"{where}.elements: a view must contain at least one diagram element")
    if len(elements) > 12:
        errors.append(f"{where}: at most 12 diagram elements are allowed")
    element_ids: set[str] = set()
    element_map: dict[str, dict[str, Any]] = {}
    for n, element in enumerate(elements):
        at = f"{where}.elements[{n}]"
        if not isinstance(element, dict):
            errors.append(f"{at}: expected an object")
            continue
        element_id = element.get("id")
        if not _text(element_id):
            errors.append(f"{at}.id: expected a non-empty string")
        elif element_id in element_ids:
            errors.append(f"{at}.id: duplicate id {element_id!r}")
        else:
            element_ids.add(element_id)
            element_map[element_id] = element
        kind = element.get("kind")
        if not isinstance(kind, str) or kind not in ELEMENT_KINDS[notation]:
            errors.append(f"{at}.kind: {kind!r} is not allowed for {notation}")
        if notation in {"c4.container", "c4.component"} and kind == "container" or notation == "c4.component" and kind == "component":
            if not _text(element.get("technology")):
                errors.append(f"{at}.technology: C4 containers and components require a technology")
        if not _text(element.get("label")):
            errors.append(f"{at}.label: expected a non-empty string")
        ev_paths = _evidence(element.get("evidence"), at, errors, fact_ids, facts_given, facts)
        if _text(element.get("model_ref")) and isinstance(element.get("evidence"), list) and element["evidence"]:
            basket_refs.add(element["model_ref"])
        basket_paths.update(ev_paths)
        if "model_ref" in element and element["model_ref"] is not None and not _text(element["model_ref"]):
            errors.append(f"{at}.model_ref: expected a non-empty string when present")
        if element.get("inferred") is True:
            if not _text(element.get("reason")):
                errors.append(f"{at}: inferred elements require a reason")
            if not isinstance(element.get("confidence"), str) or element.get("confidence") not in _CONFIDENCE:
                errors.append(f"{at}: inferred elements require confidence low, med or high")
        elif element.get("inferred") not in (None, False):
            errors.append(f"{at}.inferred: expected a boolean")

    _validate_parent_graph(elements, notation, where, errors)
    edge_ids: set[str] = set()
    outgoing: dict[str, list[dict[str, Any]]] = {}
    messages: list[dict[str, Any]] = []
    state_edges: list[dict[str, Any]] = []
    for n, edge in enumerate(edges):
        at = f"{where}.edges[{n}]"
        if not isinstance(edge, dict):
            errors.append(f"{at}: expected an object")
            continue
        edge_id = edge.get("id")
        if not _text(edge_id):
            errors.append(f"{at}.id: expected a non-empty string")
        elif edge_id in edge_ids:
            errors.append(f"{at}.id: duplicate id {edge_id!r}")
        else:
            edge_ids.add(edge_id)
        kind = edge.get("kind")
        if not isinstance(kind, str) or kind not in EDGE_KINDS[notation]:
            errors.append(f"{at}.kind: {kind!r} is not allowed for {notation}")
        if isinstance(edge_id, str) and edge_id in element_ids:
            errors.append(f"{at}.id: edge and element ids must be unique within a view")
        source, target = edge.get("from"), edge.get("to")
        if not isinstance(source, str) or source not in element_ids:
            errors.append(f"{at}.from: unknown element id {source!r}")
        if not isinstance(target, str) or target not in element_ids:
            errors.append(f"{at}.to: unknown element id {target!r}")
        if isinstance(source, str):
            outgoing.setdefault(source, []).append(edge)
        _evidence(edge.get("evidence"), at, errors, fact_ids, facts_given, facts)
        if edge.get("inferred") is True:
            if not _text(edge.get("reason")):
                errors.append(f"{at}: inferred edges require a reason")
            if not isinstance(edge.get("confidence"), str) or edge.get("confidence") not in _CONFIDENCE:
                errors.append(f"{at}: inferred edges require confidence low, med or high")
        elif edge.get("inferred") not in (None, False):
            errors.append(f"{at}.inferred: expected a boolean")

        if notation == "uml.sequence" and kind == "message":
            messages.append(edge)
            if not isinstance(edge.get("sort"), str) or edge.get("sort") not in {"synch", "asynch", "reply", "create", "delete"}:
                errors.append(f"{at}.sort: expected synch, asynch, reply, create or delete")
            if isinstance(source, str) and source in element_ids and element_map[source].get("kind") != "lifeline":
                errors.append(f"{at}.from: sequence messages must start at a lifeline")
            if isinstance(target, str) and target in element_ids and element_map[target].get("kind") != "lifeline":
                errors.append(f"{at}.to: sequence messages must end at a lifeline")
            order = edge.get("order")
            has_order = "order" in edge
            if has_order and not _positive_int(order):
                errors.append(f"{at}.order: expected a positive integer when present")
            label = edge.get("label")
            if not _text(label):
                errors.append(f"{at}.label: expected a message description")
            else:
                prefixed = _SEQUENCE_PREFIX_RE.fullmatch(label)
                if re.match(r"^\s*\d+\s*:", label) and prefixed is None:
                    errors.append(f"{at}.label: malformed sequence number prefix")
                elif has_order and prefixed and _positive_int(order) and int(prefixed.group(1)) != order:
                    errors.append(f"{at}.label: number prefix must match order {order}")
                elif not has_order and prefixed is None:
                    errors.append(f"{at}: provide an explicit order or a numbered 'N: message' label")
        elif notation == "uml.state_machine" and kind == "transition":
            state_edges.append(edge)
            if isinstance(source, str) and source in element_ids and element_map[source].get("kind") == "final":
                errors.append(f"{at}.from: final states cannot have outgoing transitions")
            parts = [edge.get(part, "") for part in ("trigger", "guard", "effect")]
            if any(not isinstance(part, str) for part in parts):
                errors.append(f"{at}: trigger, guard and effect must be strings")
            label = edge.get("label")
            parsed = None
            if label is not None and _text(label):
                valid, parsed, message = _parse_transition_label(label)
                if not valid:
                    errors.append(f"{at}.label: {message}")
                else:
                    for field, value in zip(("trigger", "guard", "effect"), parsed):
                        if field in edge and edge[field] != value:
                            errors.append(f"{at}.{field}: does not match parsed transition label")
                    parts = list(parsed)
            elif label is not None and not isinstance(label, str):
                errors.append(f"{at}.label: expected a string")
            source_kind = element_map.get(source, {}).get("kind") if isinstance(source, str) else None
            if source_kind == "initial" and any(_text(part) for part in parts[:2]):
                errors.append(f"{at}: initial transition cannot have a trigger or guard")
            for field, part in zip(("trigger", "guard", "effect"), parts):
                if isinstance(part, str) and any(ch in part for ch in "[]/"):
                    errors.append(f"{at}.{field}: use parsed text without brackets or '/' separators")
            # A fully empty transition is a UML completion transition.
            if any(not isinstance(part, str) for part in parts):
                pass
        elif notation == "uml.activity" and kind == "control_flow" and isinstance(source, str) and source in element_ids and element_map[source].get("kind") == "decision":
            guard = edge.get("guard")
            label = edge.get("label")
            if not _text(guard) and not (_text(label) and re.search(r"\[[^\[\]]+\]", label)):
                errors.append(f"{at}: every outgoing decision branch needs a guard or [else]")
        elif notation.startswith("c4.") and kind == "relationship":
            description = edge.get("description", edge.get("label"))
            if not _text(description):
                errors.append(f"{at}: C4 relationships need a verb-phrase description")
        elif notation == "lineage" and kind == "flows_to" and not _text(edge.get("label")):
            errors.append(f"{at}.label: lineage flows_to edges need the value name")

    if "layout" in view and view["layout"] not in {"down", "right"}:
        errors.append(f"{where}.layout: expected down or right")
    if notation == "bpmn.process":
        _validate_bpmn(elements, edges, element_map, outgoing, where, errors)
    elif notation == "research.network":
        for i, element in enumerate(elements):
            if isinstance(element, dict) and "assessment" in element:
                errors.append(f"{where}.elements[{i}].assessment: reserved for checked runtime results, not saved view specs")
        pairs = {"investigates": ({"question"}, {"option"}), "records": ({"option"}, {"finding"}),
                 "cites": ({"finding", "option", "decision"}, {"source"}),
                 "informs": ({"finding", "option"}, {"decision"}), "selects": ({"decision"}, {"option"})}
        for i, element in enumerate(elements):
            if not isinstance(element, dict):
                continue
            at = f"{where}.elements[{i}]"
            if "summary" in element and not _text(element["summary"]):
                errors.append(f"{at}.summary: expected non-empty plain text")
            status = element.get("status")
            if element.get("kind") == "finding" and status is None:
                errors.append(f"{at}.status: findings need recorded, unverified or reasoning")
            if status is not None and (not isinstance(status, str) or status not in {"recorded", "unverified", "reasoning", "selected"}):
                errors.append(f"{at}.status: unsupported research status; a citation does not verify truth")
            if status == "selected" and element.get("kind") not in {"option", "decision"}:
                errors.append(f"{at}.status: only an option or decision can be selected")
            if "url" in element and (element.get("kind") != "source" or not isinstance(element["url"], str) or not re.fullmatch(r"https?://[^\s<>]+", element["url"])):
                errors.append(f"{at}.url: source URLs must use http or https")
            if "accessed" in element and (element.get("kind") != "source" or not isinstance(element["accessed"], str) or not re.fullmatch(r"\d{4}-\d{2}-\d{2}", element["accessed"])):
                errors.append(f"{at}.accessed: expected source access date YYYY-MM-DD")
        for i, edge in enumerate(edges):
            if not isinstance(edge, dict) or not isinstance(edge.get("kind"), str) or edge["kind"] not in pairs:
                continue
            a = element_map.get(edge["from"]) if isinstance(edge.get("from"), str) else None
            b = element_map.get(edge["to"]) if isinstance(edge.get("to"), str) else None
            if a and b and (a.get("kind") not in pairs[edge["kind"]][0] or b.get("kind") not in pairs[edge["kind"]][1]):
                errors.append(f"{where}.edges[{i}]: invalid research relation endpoints for {edge['kind']}")
            if not _text(edge.get("label")):
                errors.append(f"{where}.edges[{i}].label: explain the recorded research relationship")
    elif notation == "er.diagram":
        _validate_er(elements, edges, element_map, where, errors, fact_ids, facts_given, facts)
    elif notation == "uml.class":
        for element in element_map.values():
            _validate_members(element, where, errors, fact_ids, facts_given, facts)
        _validate_class_edges(edges, element_map, where, errors)
    elif notation in {"uml.activity", "lineage"}:
        _validate_activity_like(notation, elements, edges, element_map, where, errors)

    elif notation in {"c4.deployment", "uml.deployment"}:
        _validate_deployment(elements, edges, element_map, notation, where, errors)

    if notation == "uml.sequence":
        lifelines = sum(1 for e in elements if isinstance(e, dict) and e.get("kind") == "lifeline")
        if lifelines > 8:
            errors.append(f"{where}: sequence views allow at most 8 lifelines")
        if len(messages) > 20:
            errors.append(f"{where}: sequence views allow at most 20 messages")
        ordered = [_sequence_message_order(m) for m in messages]
        if all(_positive_int(order) for order in ordered):
            if ordered != sorted(ordered):
                errors.append(f"{where}.edges: sequence messages must be listed in ascending order")
            if ordered != list(range(1, len(ordered) + 1)):
                errors.append(f"{where}.edges: sequence message orders must be contiguous from 1")
        lifeline_ids = {e.get("id") for e in elements if isinstance(e, dict) and e.get("kind") == "lifeline" and isinstance(e.get("id"), str)}
        created_at: dict[str, int] = {}
        deleted_at: dict[str, int] = {}
        chronological = sorted((m for m in messages if _sequence_message_order(m) is not None), key=lambda m: _sequence_message_order(m) or 0)
        for message in chronological:
            order, source, target, sort = _sequence_message_order(message), message.get("from"), message.get("to"), message.get("sort")
            at = f"{where}.edges[{message.get('id', '?')}]"
            if sort == "create":
                if source == target:
                    errors.append(f"{at}: a lifeline cannot create itself")
                if target in created_at:
                    errors.append(f"{at}: a lifeline can be created at most once")
                if target in lifeline_ids:
                    previous = [m for m in chronological if (_sequence_message_order(m) or 0) < order and (m.get("from") == target or m.get("to") == target)]
                    if previous:
                        errors.append(f"{at}: a created lifeline cannot participate in earlier messages")
                if isinstance(target, str):
                    created_at[target] = order
            elif isinstance(target, str) and target in created_at and order < created_at[target]:
                errors.append(f"{at}: a lifeline cannot participate before its create message")
            if sort == "delete":
                if target in deleted_at:
                    errors.append(f"{at}: a lifeline can be deleted at most once")
                if isinstance(target, str):
                    deleted_at[target] = order
            for participant in (source, target):
                if isinstance(participant, str) and participant in deleted_at and deleted_at[participant] < order:
                    errors.append(f"{at}: no message may use a lifeline after it is deleted")
        all_fragment_ranges: list[tuple[int, int, str]] = []
        for n, element in enumerate(elements):
            if not isinstance(element, dict) or element.get("kind") != "fragment":
                continue
            at = f"{where}.elements[{n}]"
            operator = element.get("operator", element.get("fragment"))
            if not isinstance(operator, str) or operator not in {"alt", "opt", "loop", "par", "break"}:
                errors.append(f"{at}.operator: expected alt, opt, loop, par or break")
                continue
            operands = element.get("operands")
            if not isinstance(operands, list) or not operands:
                errors.append(f"{at}.operands: expected a non-empty list")
                continue
            if operator == "alt" and len(operands) < 2:
                errors.append(f"{at}.operands: alt requires at least two operands")
            ranges: list[tuple[int, int]] = []
            for oi, operand in enumerate(operands):
                op_at = f"{at}.operands[{oi}]"
                if not isinstance(operand, dict):
                    errors.append(f"{op_at}: expected an object")
                    continue
                start, end = operand.get("from_order"), operand.get("to_order")
                if not _positive_int(start) or not _positive_int(end) or start > end:
                    errors.append(f"{op_at}: from_order/to_order must be positive inclusive message ranges")
                elif end > len(messages):
                    errors.append(f"{op_at}: message range exceeds the sequence")
                else:
                    ranges.append((start, end))
                    all_fragment_ranges.append((start, end, str(element.get("id", n))))
                guard = operand.get("guard")
                if operator in {"alt", "opt", "loop"} and not _text(guard):
                    errors.append(f"{op_at}.guard: {operator} operands require guard text")
                elif guard is not None and not _text(guard):
                    errors.append(f"{op_at}.guard: expected non-empty text when present")
            ranges.sort()
            for (a, b), (c, d) in zip(ranges, ranges[1:]):
                if c <= b:
                    errors.append(f"{at}.operands: message ranges must not overlap")
        for i, (a, b, aid) in enumerate(all_fragment_ranges):
            for c, d, bid in all_fragment_ranges[i + 1:]:
                nested = (a <= c and d <= b) or (c <= a and b <= d)
                disjoint = d < a or b < c
                if not nested and not disjoint:
                    errors.append(f"{where}: fragment ranges {aid!r} and {bid!r} cross instead of nesting")

    if notation == "uml.state_machine":
        region_initials: dict[tuple[str | None, str], int] = {}
        region_has_nodes: set[tuple[str | None, str]] = set()
        region_names_by_parent: dict[str | None, set[str]] = {}
        for element in elements:
            if not isinstance(element, dict) or not isinstance(element.get("kind"), str) or element.get("kind") not in ELEMENT_KINDS[notation]:
                continue
            parent = element.get("parent") if isinstance(element.get("parent"), str) else None
            region_name = element.get("region", "default")
            if not isinstance(region_name, str) or not region_name.strip():
                errors.append(f"{where}.elements[{element.get('id', '?')}].region: expected a non-empty region name")
                region_name = "default"
            region_names_by_parent.setdefault(parent, set()).add(region_name)
            region = (parent, region_name)
            region_has_nodes.add(region)
            if element.get("kind") == "initial":
                region_initials[region] = region_initials.get(region, 0) + 1
        for parent, names in region_names_by_parent.items():
            if len(names) > 1:
                errors.append(f"{where}: renderer supports one region per {'composite ' + repr(parent) if parent else 'root'}; found {len(names)}")
        for parent, region_name in sorted(region_has_nodes, key=lambda pair: (pair[0] or "", pair[1])):
            count = region_initials.get((parent, region_name), 0)
            label = f"parent {parent!r}" if parent else "root region"
            if count != 1:
                errors.append(f"{where}: {label} requires exactly one initial pseudostate (found {count})")
        incoming: dict[str, list[dict[str, Any]]] = {}
        for edge in state_edges:
            src, dst = edge.get("from"), edge.get("to")
            if isinstance(dst, str):
                incoming.setdefault(dst, []).append(edge)
            source = element_map.get(src, {}) if isinstance(src, str) else {}
            target = element_map.get(dst, {}) if isinstance(dst, str) else {}
            if source.get("kind") == "initial" and (_text(edge.get("trigger")) or _text(edge.get("guard"))):
                errors.append(f"{where}.edges[{edge.get('id', '?')}]: initial transition cannot have a trigger or guard")
            if source.get("kind") == "initial" and _text(edge.get("label")):
                valid, parsed, message = _parse_transition_label(edge.get("label"))
                if not valid:
                    errors.append(f"{where}.edges[{edge.get('id', '?')}].label: {message}")
                elif parsed[0] or parsed[1]:
                    errors.append(f"{where}.edges[{edge.get('id', '?')}]: initial transition cannot have a trigger or guard")
        for element in elements:
            if not isinstance(element, dict):
                continue
            element_id, kind = element.get("id"), element.get("kind")
            outs = outgoing.get(element_id, []) if isinstance(element_id, str) else []
            if kind == "initial":
                if len(outs) != 1:
                    errors.append(f"{where}.elements[{element_id}]: initial pseudostate requires exactly one outgoing transition")
                if incoming.get(element_id):
                    errors.append(f"{where}.elements[{element_id}]: initial pseudostate cannot have incoming transitions")
            if kind == "final" and outs:
                errors.append(f"{where}.elements[{element_id}]: final state cannot have outgoing transitions")
            if kind == "choice":
                if len(outs) < 2:
                    errors.append(f"{where}.elements[{element_id}]: choice requires at least two outgoing transitions")
                for edge in outs:
                    if not _text(edge.get("guard")) and not (_text(edge.get("label")) and re.search(r"\[[^\[\]]+\]", edge["label"])):
                        errors.append(f"{where}.edges[{edge.get('id', '?')}]: every choice branch needs a guard or [else]")

    if notation == "uml.activity":
        for element in elements:
            if not isinstance(element, dict) or element.get("kind") != "decision":
                continue
            branches = [e for e in outgoing.get(element.get("id"), []) if e.get("kind") == "control_flow"]
            if len(branches) < 2:
                errors.append(f"{where}.elements[{element.get('id', '?')}]: decision requires at least two outgoing control_flow edges")

    # Highlight references must point into this view and carry their own evidence.
    highlights = view.get("highlight", [])
    if highlights is not None:
        if not isinstance(highlights, list):
            errors.append(f"{where}.highlight: expected a list")
        else:
            known_refs = element_ids | edge_ids
            for n, item in enumerate(highlights):
                at = f"{where}.highlight[{n}]"
                if not isinstance(item, dict):
                    errors.append(f"{at}: expected an object")
                    continue
                if not isinstance(item.get("ref"), str) or item.get("ref") not in known_refs:
                    errors.append(f"{at}.ref: must refer to a diagram element or edge")
                if not _text(item.get("reason")):
                    errors.append(f"{at}.reason: expected a non-empty string")
                _evidence(item.get("evidence"), at, errors, fact_ids, facts_given, facts)
    for key in ("excluded", "uncertainties"):
        records = view.get(key, [])
        if records is None:
            continue
        if not isinstance(records, list):
            errors.append(f"{where}.{key}: expected a list")
            continue
        for n, item in enumerate(records):
            at = f"{where}.{key}[{n}]"
            if not isinstance(item, dict):
                errors.append(f"{at}: expected an object")
                continue
            if not _text(item.get("what")):
                errors.append(f"{at}.what: expected a non-empty string")
            if not _text(item.get("why")):
                errors.append(f"{at}.why: expected a non-empty string")


def validate(spec: Any, facts: Any = None, allowed_ids: Any = None) -> list[str]:
    """Return validation errors for a decoded view spec; never raises on malformed input.

    `allowed_ids`: optional explicit allow-list of itinerary model ids (e.g. the problem's selected elements and
    their one-hop neighbours). `brief_basket` may name these in addition to the model_refs and cited paths of
    the elements; every other id is still rejected, so none can be invented."""
    errors: list[str] = []
    allowed = {i for i in (allowed_ids or ()) if isinstance(i, str) and i.strip()}
    try:
        if not isinstance(spec, dict):
            return ["spec: expected a JSON object"]
        if not _text(spec.get("problem")):
            errors.append("problem: expected a non-empty problem statement")
        hypotheses = spec.get("hypotheses")
        if not isinstance(hypotheses, list) or not 1 <= len(hypotheses) <= 3 or not _string_list(hypotheses):
            errors.append("hypotheses: expected 1 to 3 non-empty strings")
        views = spec.get("views")
        if not isinstance(views, list) or not 1 <= len(views) <= 3:
            errors.append("views: expected a list containing 1 to 3 views")
            views = views if isinstance(views, list) else []
        view_ids: set[str] = set()
        for i, view in enumerate(views):
            if isinstance(view, dict) and _text(view.get("view_id")):
                if view["view_id"] in view_ids:
                    errors.append(f"views[{i}].view_id: duplicate id {view['view_id']!r}")
                view_ids.add(view["view_id"])
        fact_ids, _ = _facts_index(facts)
        facts_given = facts is not None
        if facts_given:
            errors.extend(_validate_fact_catalog(facts))
        basket_refs: set[str] = set()
        basket_paths: set[str] = set()
        for i, view in enumerate(views):
            _validate_view(view, i, errors, fact_ids, facts_given, facts, basket_refs, basket_paths)
        basket = spec.get("brief_basket")
        if not _string_list(basket) or not basket:
            errors.append("brief_basket: expected at least one evidenced model_ref or cited project path")
        else:
            for i, ref in enumerate(basket):
                norm = ref.replace("\\", "/")
                cited = norm in basket_paths or (norm.startswith("file:") and norm[5:] in basket_paths)
                if ref not in basket_refs and not cited and ref not in allowed:
                    errors.append(f"brief_basket[{i}]: {ref!r} does not match a model_ref or evidence path on an evidenced "
                                  "element" + (", nor one of the allowed model ids" if allowed else ""))
        missing = spec.get("likely_missing")
        if not isinstance(missing, list):
            errors.append("likely_missing: expected a list of evidence-backed records (which may be empty)")
        else:
            for i, item in enumerate(missing):
                at = f"likely_missing[{i}]"
                if not isinstance(item, dict):
                    errors.append(f"{at}: expected an object")
                    continue
                if not _text(item.get("what")):
                    errors.append(f"{at}.what: expected a non-empty string")
                if not _text(item.get("why")):
                    errors.append(f"{at}.why: expected a non-empty string")
                _evidence(item.get("evidence"), at, errors, fact_ids, facts_given, facts)
        return errors
    except (TypeError, AttributeError, KeyError, ValueError) as exc:  # Malformed decoded JSON only.
        return errors + [f"spec: malformed value ({type(exc).__name__})"]


def validate_document(spec, facts=None, allowed_ids=None):
    """The CLI also accepts the same single-view files the shared loader accepts."""
    if isinstance(spec, dict) and "view_id" in spec and "views" not in spec:
        errors = _validate_fact_catalog(facts) if facts is not None else []
        fact_ids, _ = _facts_index(facts)
        try:
            _validate_view(spec, 0, errors, fact_ids, facts is not None, facts, set(), set())
        except (TypeError, AttributeError, KeyError, ValueError) as exc:
            errors.append(f"spec: malformed value ({type(exc).__name__})")
        return errors
    return validate(spec, facts, allowed_ids)


def _no_duplicate_keys(pairs: list[tuple[str, Any]]) -> dict[str, Any]:
    result: dict[str, Any] = {}
    for key, value in pairs:
        if key in result:
            raise ValueError(f"duplicate JSON key {key!r}")
        result[key] = value
    return result


def _reject_constant(value: str) -> None:
    raise ValueError(f"non-standard JSON constant {value!r}")


def _load_json(path: str) -> Any:
    with open(path, "r", encoding="utf-8") as handle:
        return json.load(handle, object_pairs_hook=_no_duplicate_keys, parse_constant=_reject_constant)


def _read_allow_ids(value: str) -> list[str]:
    """`--allow-ids`: a comma-separated id list, or `@file` (a JSON array of ids, or ids separated by commas/newlines)."""
    if value.startswith("@"):
        with open(value[1:], "r", encoding="utf-8") as handle:
            text = handle.read()
        try:
            data = json.loads(text)
            if isinstance(data, list):
                return [i.strip() for i in data if isinstance(i, str) and i.strip()]
        except ValueError:
            pass
        value = ",".join(text.splitlines())
    return [part.strip() for part in value.split(",") if part.strip()]


def _read_model_ids(path: str) -> list[str]:
    """`--allow-model`: every element id of an itinerary state (its `model.elements`) or a bare model file."""
    data = _load_json(path)
    model = data.get("model", data) if isinstance(data, dict) else {}
    elements = model.get("elements") if isinstance(model, dict) else None
    return [e["id"] for e in elements or [] if isinstance(e, dict) and isinstance(e.get("id"), str)]


def _posix(path: str) -> str:
    """Printed paths use forward slashes on every platform (glob returns backslashes on Windows)."""
    return path.replace("\\", "/")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Validate problem-scoped itinerary view specifications.")
    parser.add_argument("paths", nargs="+", help="JSON spec paths or glob patterns")
    parser.add_argument("--facts", help="optional facts JSON catalog with a facts array")
    parser.add_argument("--allow-ids", help="extra itinerary model ids brief_basket may name (comma-separated, or @file)")
    parser.add_argument("--allow-model", help="itinerary state.json: brief_basket may name any id in its model")
    args = parser.parse_args(argv)
    try:
        allowed = _read_allow_ids(args.allow_ids) if args.allow_ids else []
    except OSError as exc:
        print(f"--allow-ids: {exc}", file=sys.stderr)
        return 1
    try:
        allowed += _read_model_ids(args.allow_model) if args.allow_model else []
    except (OSError, ValueError) as exc:
        print(f"--allow-model: {exc}", file=sys.stderr)
        return 1
    try:
        facts = _load_json(args.facts) if args.facts else None
    except (OSError, ValueError) as exc:
        print(f"facts: {exc}", file=sys.stderr)
        return 1
    files: list[str] = []
    for pattern in args.paths:
        matches = sorted(glob.glob(pattern))
        if glob.has_magic(pattern):
            matches = [p for p in matches if Path(p).name != "facts.json"]
        files.extend(matches if matches else [pattern])
    status = 0
    for path in files:
        try:
            spec = _load_json(path)
        except (OSError, ValueError) as exc:
            print(f"{_posix(path)}: {exc}", file=sys.stderr)
            status = 1
            continue
        errors = validate_document(spec, facts, allowed)
        if errors:
            status = 1
            for error in errors:
                print(f"{_posix(path)}: {error}", file=sys.stderr)
        else:
            print(f"{_posix(path)}: valid")
    return status


if __name__ == "__main__":
    raise SystemExit(main())
