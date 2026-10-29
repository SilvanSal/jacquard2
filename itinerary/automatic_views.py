"""Small, deterministic projections of extracted facts; no agent or target-code execution."""
from collections import Counter, defaultdict
import hashlib
from pathlib import Path

from views import viewspec


def _key(value):
    return hashlib.sha256(value.encode()).hexdigest()[:12]


def class_relationships(facts):
    """Only resolved declarations and calls; type use does not imply ownership."""
    classes = {f["qualified_name"]: f for f in facts if f.get("kind")=="class" and f.get("qualified_name")}
    records = {}
    def link(source, target, kind, label, evidence):
        if target not in classes:
            return
        key=(source,target,kind)
        record=records.setdefault(key,{"id":"class-edge-"+_key("|".join(key)),"kind":kind,
            "from":classes[source]["id"],"to":classes[target]["id"],"evidence":[],"uses":[]})
        for item in evidence:
            if item not in record["evidence"]:
                record["evidence"].append(item)
        if label and label not in record["uses"]:
            record["uses"].append(label)
    for name, fact in classes.items():
        for parent in fact.get("resolved_bases",[]):
            link(name,parent,"generalization","",[fact["id"]])
        for key, prefix in (("attributes","field "),("operations","method ")):
            for member in fact.get(key,[]):
                for target in member.get("type_targets",[]):
                    link(name,target,"dependency",prefix+member["name"],member["evidence"])
    names=sorted(classes,key=lambda n:(-len(n),n))
    for fact in facts:
        if fact.get("kind")!="call" or not fact.get("target"):
            continue
        source=next((n for n in names if fact.get("caller","").startswith(n+".")),None)
        if source and fact["target"] in classes:
            link(source,fact["target"],"dependency","constructs",[fact["id"]])
        elif source:
            owner=next((n for n in names if fact["target"].startswith(n+".")),None)
            if owner and owner!=source:
                link(source,owner,"dependency","calls "+fact["target"].rsplit(".",1)[-1],[fact["id"]])
    for record in records.values():
        uses=record.pop("uses")
        if uses:
            record["label"]=" · ".join(uses[:2])+(f" (+{len(uses)-2})" if len(uses)>2 else "")
    return classes, sorted(records.values(),key=lambda r:r["id"])


def class_pages(primary, classes, edges, limit=8):
    """Cover every regional relationship, repeating boundary nodes as context."""
    primary_ids={f["id"] for f in primary}
    by_id={f["id"]:f for f in classes.values()}
    relevant=[e for e in edges if e["from"] in primary_ids]
    pending=list(relevant)
    pages=[]
    seen=set()
    rank={f["id"]:i for i,f in enumerate(primary)}
    def order(eid):
        return (rank.get(eid,len(rank)),by_id[eid]["path"],by_id[eid]["line"])
    while pending:
        degree=Counter(eid for e in pending for eid in (e["from"],e["to"]))
        seed=min(degree,key=lambda eid:(-degree[eid],order(eid)))
        ids={seed}
        while True:
            candidates=[e for e in pending if (e["from"] in ids or e["to"] in ids) and len(ids|{e["from"],e["to"]})<=limit]
            if not candidates:
                break
            edge=min(candidates,key=lambda e:(-int(e["from"] in ids and e["to"] in ids),order(e["from"]),order(e["to"]),e["id"]))
            ids.update((edge["from"],edge["to"]))
            pending.remove(edge)
        shown=[e for e in relevant if e["from"] in ids and e["to"] in ids]
        pages.append(([by_id[eid] for eid in sorted(ids,key=order)],shown))
        seen.update(ids)
    unconnected=[f for f in primary if f["id"] not in seen]
    for start in range(0,len(unconnected),limit):
        pages.append((unconnected[start:start+limit],[]))
    return pages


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
                "notation": notation, "why_this_notation": {"code.dependencies": "Each box is a source file or folder. A → B means A imports, calls or references B; this is not an execution timeline.", "uml.class": "Hollow triangle: inherits from. Dashed arrow: uses a declared type, constructs a class or calls a resolved class member. No ownership or lifetime is inferred. Related classes repeat across pages so links remain visible.", "er.diagram": "Tables, columns and primary keys explicitly declared in SQL."}[notation],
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
    all_classes, all_class_edges = class_relationships(facts)
    for region, ids in sorted(by_region.items()):
        label = regions.get(region, {}).get("label") or region.removeprefix("region:")
        group = collection(region, label + " · local")
        group["region"] = region.removeprefix("region:")
        selected_files = {eid: files[eid] for eid in ids}
        group["file_count"] = len(selected_files)
        # Keep standalone functions discoverable without pretending they are class methods.
        group["functions"] = [{key: f[key] for key in ("id", "name", "qualified_name", "path", "line", "snippet") if key in f}
                              for f in facts if f.get("kind") == "function" and "file:"+f["path"] in selected_files]
        group["functions"].sort(key=lambda f: (f["path"], f["line"]))
        links = [r for r in relations if r["from"] in selected_files and r["to"] in selected_files]
        if links:
            dependencies(group, "dependencies", "Source dependencies", selected_files, links)
        classes = [f for f in class_facts if "file:"+f["path"] in selected_files]
        ordered = sorted(classes, key=lambda f: ("tests" in Path(f["path"]).parts or Path(f["path"]).name.startswith("test_"), f["path"], f["line"]))
        pages=class_pages(ordered,all_classes,all_class_edges)
        for page, (chosen,edges) in enumerate(pages):
            nodes = [{"id": f["id"],"kind":"class","label":f["name"],"model_ref":"file:"+f["path"],"evidence":[f["id"]],
                      "attributes": f.get("attributes", [])[:12], "operations": f.get("operations", [])[:12]} for f in chosen]
            member_omissions = sum(max(0,len(f.get(k,[]))-12) for f in chosen for k in ("attributes","operations"))
            suffix = f" · {page+1} of {len(pages)}" if len(pages)>1 else ""
            title=("Class relationships" if edges else "Class declarations")+suffix
            add(group,"classes" if not page else "classes-"+str(page+1),title,"uml.class",nodes,edges,max(0,len(classes)-len(chosen))+member_omissions,
                f"{title} · {label}")
            spec=group["views"][-1]["spec"]
            spec["why_this_notation"] += f" {len(classes)} indexed classes in this folder; this page shows {len(nodes)} classes and {len(edges)} relationships."
            spec["why_this_notation"] += " Methods appear below fields; properties appear as fields. Classes without declared methods have an empty methods compartment. Standalone functions are available in Diagrams → Browse functions & methods."
            if not edges:
                spec["why_this_notation"] += " No resolved inheritance, annotated type use or class construction connects these declarations."
            if len(pages)>1:
                spec["excluded"].append({"what": "Other classes and relationships", "why": "Use the class page selector. Related boundary classes repeat on pages to retain every resolved regional relationship; up to 12 fields and 12 methods are shown per class."})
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
    return [group for group in output if group["views"] or group.get("functions")]
