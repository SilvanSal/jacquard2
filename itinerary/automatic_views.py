"""Small, deterministic projections of extracted facts; no agent or target-code execution."""
from collections import Counter, defaultdict
import hashlib
from pathlib import Path

from views import viewspec


def _key(value):
    return hashlib.sha256(value.encode()).hexdigest()[:12]


def collect(root, structure, catalog):
    root = Path(root)
    facts = catalog.get("facts", [])
    files = {e["id"]: e for e in structure.get("elements", []) if e.get("kind") == "file"}
    regions = {e["id"]: e for e in structure.get("elements", []) if e.get("kind") == "region"}
    relations = [r for r in structure.get("relations", []) if r.get("evidence")]
    citation_cache = {}

    def citation(path):
        if path not in citation_cache:
            citation_cache[path] = None
            try:
                with (root / path).open(encoding="utf-8", errors="replace") as source:
                    for number in range(1, 81):
                        line = source.readline(4096)
                        if not line:
                            break
                        if line.strip():
                            citation_cache[path] = {"path": path, "line": number, "snippet": line.strip()[:240]}
                            break
            except OSError:
                pass
        return citation_cache[path]

    def region_of(path):
        candidates = [(key, e.get("path") or "") for key, e in regions.items()]
        return next((key for key, prefix in sorted(candidates, key=lambda p: -len(p[1]))
                     if prefix in ("", ".", "./") or path.startswith(prefix.rstrip("/") + "/")), "region:.")

    file_regions = {key: region_of(e["path"]) for key, e in files.items()}
    by_region = defaultdict(list)
    for key, region in file_regions.items():
        by_region[region].append(key)
    output = []

    def collection(key, title):
        result = {"id": "auto-" + _key(key), "kind": "automatic", "automatic": True,
                  "title": title, "description": "Generated locally from source facts. No AI call or execution.",
                  "readonly": True, "views": [], "facts": {f["id"]: f for f in facts}, "composer": [], "errors": []}
        output.append(result)
        return result

    def add(group, key, title, notation, nodes, edges, omitted=0, explanation=""):
        if not nodes:
            return
        spec = {"view_id": key, "title": title, "question": explanation or title,
                "notation": notation, "why_this_notation": {"code.dependencies": "Each box is a source file or folder. A → B means A imports, calls or references B; this is not an execution timeline.", "uml.class": "UML classes with declared fields, properties, methods and resolved inheritance. Types appear only when annotated in source.", "er.diagram": "Tables, columns and primary keys explicitly declared in SQL."}[notation],
                "elements": nodes, "edges": edges,
                "excluded": ([{"what": f"{omitted} other items", "why": "Kept small for readability. Use the Software map and other region views to explore the rest."}] if omitted else []),
                "uncertainties": [{"what": "Runtime behaviour and dynamic dependencies", "why": "Static extraction does not run the application or establish which path executes."}]}
        if structure.get("truncated"):
            spec["uncertainties"].append({"what": "Analysis coverage", "why": "The index has explicit extraction or evidence limits; some items or evidence are not included."})
        errors = viewspec.validate_document(spec, catalog)
        group["views"].append({"id": f"view:{group['id']}/{key}", "view_id": key, "title": title,
            "question": spec["question"], "notation": notation, "notation_name": {"code.dependencies": "File dependencies", "uml.class": "UML class diagram", "er.diagram": "ER diagram"}[notation],
            "automatic": True, "valid": not errors, "errors": errors, "error_count": len(errors),
            "file": "local analysis", "line": 1, "spec": spec})

    def dependencies(group, key, title, candidates, links, folder=False):
        degree = Counter()
        for r in links:
            degree[r["from"]] += 1
            degree[r["to"]] += 1
        chosen = sorted(candidates, key=lambda eid: (-degree[eid], eid))[:10]
        nodes = []
        for eid in chosen:
            item = candidates[eid]
            path = item.get("path", "")
            evidence = next((citation(files[f]["path"]) for f in by_region.get(eid, []) if citation(files[f]["path"])), None) if folder else citation(path)
            if not evidence:
                continue
            label = (item.get("label") or path) if folder else (Path(path).name + ("\n" + Path(path).parent.name if Path(path).parent != Path(".") else ""))
            nodes.append({"id": eid, "kind": "folder" if folder else "file", "label": label,
                          "model_ref": eid, "evidence": [evidence]})
        ids = {n["id"] for n in nodes}
        relevant = sorted([r for r in links if r["from"] in ids and r["to"] in ids], key=lambda r: (r["from"], r["to"], r["type"]))
        edges = [{"id": "edge-" + str(i), "kind": r["type"], "from": r["from"], "to": r["to"],
                  "label": r["type"], "evidence": r["evidence"][:3]} for i, r in enumerate(relevant[:36])]
        add(group, key, title, "code.dependencies", nodes, edges, len(candidates)-len(nodes)+max(0,len(relevant)-36),
            "Which static imports, calls and file references connect these " + ("folders?" if folder else "source files?"))

    overview = collection("overview", "Project overview · local")
    aggregate = {}
    for r in relations:
        a, b = file_regions.get(r["from"]), file_regions.get(r["to"])
        if a and b and a != b:
            record = aggregate.setdefault((a,b,r["type"]), {"from": a,"to": b,"type": r["type"],"evidence": []})
            record["evidence"].extend(r["evidence"][:1])
    dependencies(overview, "folders", "Folder dependencies", regions, list(aggregate.values()), folder=True)
    class_facts = [f for f in facts if f.get("kind") == "class" and f.get("qualified_name")]
    for region, ids in sorted(by_region.items()):
        label = regions.get(region, {}).get("label") or region.removeprefix("region:")
        group = collection(region, label + " · local")
        group["region"] = region.removeprefix("region:")
        selected_files = {eid: files[eid] for eid in ids}
        links = [r for r in relations if r["from"] in selected_files and r["to"] in selected_files]
        if links:
            dependencies(group, "dependencies", "Source dependencies", selected_files, links)
        classes = [f for f in class_facts if "file:"+f["path"] in selected_files]
        ordered = sorted(classes, key=lambda f: ("tests" in Path(f["path"]).parts or Path(f["path"]).name.startswith("test_"), f["path"], f["line"]))
        for offset in range(0, len(ordered), 8):
            chosen = ordered[offset:offset+8]
            by_name = {f["qualified_name"]: f for f in chosen}
            nodes = [{"id": f["id"],"kind":"class","label":f["name"],"model_ref":"file:"+f["path"],"evidence":[f["id"]],
                      "attributes": f.get("attributes", [])[:12], "operations": f.get("operations", [])[:12]} for f in chosen]
            edges = []
            for f in chosen:
                for parent in f.get("resolved_bases", []):
                    if parent in by_name:
                        edges.append({"id":"base-"+_key(f["id"]+parent),"kind":"generalization","from":f["id"],"to":by_name[parent]["id"],"evidence":[f["id"]]})
            member_omissions = sum(max(0,len(f.get(k,[]))-12) for f in chosen for k in ("attributes","operations"))
            suffix = f" · {offset+1}–{offset+len(chosen)} of {len(ordered)}" if len(ordered)>8 else ""
            add(group,"classes" if not offset else "classes-"+str(offset//8+1),"Classes & members"+suffix,"uml.class",nodes,edges,len(classes)-len(chosen)+member_omissions,
                f"Classes & members{suffix} · {label}")
            if len(ordered)>8:
                group["views"][-1]["spec"]["excluded"].append({"what": "Other classes and inheritance outside this page", "why": "Open the other numbered UML class diagrams in this collection. Each page shows up to 8 classes; up to 12 fields and 12 methods per class."})
        tables = [f for f in facts if f.get("kind")=="table" and "file:"+f["path"] in selected_files]
        chosen_tables = sorted(tables,key=lambda f:(f["path"],f["name"]))[:8]
        nodes=[]
        omitted_columns=0
        for table in chosen_tables:
            columns=[f for f in facts if f.get("kind")=="column" and f["path"]==table["path"] and f.get("table")==table.get("table")]
            pk_facts=[f for f in facts if f.get("kind")=="primary_key" and f["path"]==table["path"] and f.get("table")==table.get("table")]
            pks={col for f in pk_facts for col in f.get("columns",[])}
            omitted_columns+=max(0,len(columns)-12)
            nodes.append({"id":table["id"],"kind":"entity","label":table["name"],"model_ref":"file:"+table["path"],"evidence":[table["id"]],
                          "attributes":[{"name":c["column_name"],"type":c.get("type") or "unknown","pk":c["column_name"] in pks,"evidence":[c["id"]]+[f["id"] for f in pk_facts if c["column_name"] in f.get("columns",[])]} for c in columns[:12]]})
        add(group,"tables","Declared database tables","er.diagram",nodes,[],len(tables)-len(chosen_tables)+omitted_columns,
            "Which SQL tables, columns and primary keys are explicitly declared? Foreign-key cardinalities are not inferred in this view.")
    for group in output:
        referenced={e for v in group["views"] for item in v["spec"]["elements"]+v["spec"]["edges"] for e in item.get("evidence",[]) if isinstance(e,str)}
        # Column evidence is nested in attributes.
        referenced.update(e for v in group["views"] for item in v["spec"]["elements"] for a in item.get("attributes",[]) for e in a.get("evidence",[]) if isinstance(e,str))
        group["facts"]={key:value for key,value in group["facts"].items() if key in referenced}
    return [group for group in output if group["views"]]
