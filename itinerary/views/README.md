# Problem-scoped views — Layer C groundwork

This is a standalone, read-only foundation for `VIEWS-TASK.md`. It adds no controls to the main itinerary page, makes no provider calls, and never changes application code. A person or future view composer selects evidenced facts; the renderer draws a specification, not an automatically invented diagram of the whole software.

## Try it

From the repository root, using Python 3.10+:

```text
python -B itinerary/views/preview.py --port 8766
```

Open `http://localhost:8766/views/`. The preview server binds only to loopback and serves the new views, their saved demo facts and the two existing Geist fonts. It does not regenerate state, expose repository files or accept write actions. It is independent of the itinerary server on port 8765. Stop it with Ctrl+C.

Choose a view in Explore: the two original demo views, the four notations added below (activity, ER, class, lineage) or, under "Notation checks", the synthetic fixtures. Hover or focus an item for its citation; click or press Enter to expand Evidence. Inference is marked quietly and never alters standard UML line meanings: when every element of a view is inferred, one note under the diagram says so and nothing is recoloured; in a mixed view inferred items are blue and nodes carry a small "inferred" tag. Highlights are amber, drawn as an underlay that never covers another line. Large diagrams scroll inside the white sheet, preserving readable labels in a narrow pane. Scope, open questions and local JSON loading stay collapsed. A problem containing several views adds a view selector only when needed.

Local view JSON is read in the browser and stays local. Load the matching facts catalog when using fact references. Run the Python validator first: the page checks the supported drawing shape and fact references, not every semantic constraint checked by `viewspec.py`.

## Python code facts

```text
python -B itinerary/facts/python_facts.py itinerary/demo src tests
```

The CLI emits JSON to stdout and exits with 1 when per-file read/parse errors occurred; valid files are still included. `extract(root, paths=None)` returns `{facts: [...], errors: [...]}` and parses without executing or importing application code. Paths, including symlink targets, must remain within the extraction root. Evidence paths are relative to that root. The conventional leading `src/` is stripped for import names only; evidence retains it.

Facts include modules, imports, functions/classes, calls, route-decorator candidates, Enum members, state-like string assignments (including attributes), conditions, raises and explicit returns. Each fact has an ID, kind, path, positive line and source snippet. Call facts also include an AST column, caller, callee and either an exact statically indexed target or `target: null, unresolved: true`. Dynamic receivers, external library calls and shadowed bindings remain unresolved. Source positions are part of IDs, so moving a definition can change its fact ID; these are source anchors, not persistent entity IDs.

The saved `facts/demo-facts.json` is checked against fresh extraction by the tests. Regenerate it intentionally when the demo sources change. Route decorators record syntax candidates, not proof of framework registration. The extractor is a conservative source index, not complete Python name resolution, a runtime call graph or an execution-order trace. Import roots beyond the documented `src` convention, runtime mutation, metaprogramming and dynamically registered routes need further evidence. Snippets are capped at 240 characters; the source reference still identifies the full statement.

## View specification contract

`validate(spec, facts=None)` returns error strings. Pass a catalog to check that fact IDs exist. Without a catalog, fact references are syntactically accepted but unresolved; inline citations must still have a confined relative path, positive line and nonempty snippet. Validation checks citation shape and references, not whether arbitrary inline prose proves a semantic claim. The examples use extracted facts and an additional source/citation consistency test.

```text
python -B itinerary/views/viewspec.py "itinerary/views/examples/*.json" --facts itinerary/facts/demo-facts.json
```

The validator accepts the notation kinds in `prompts/view-composer.md`, including sequence, state machine (also screen flows), activity, class, C4 container/component/deployment, UML deployment, BPMN 2.0, ER crow's-foot and lineage. Unevidenced ideas belong only in `uncertainties`, never in diagram elements or edges. Inferred items require `reason` and `confidence` (`low`, `med`, `high`). Size limits, unique IDs, valid endpoints, containment and the notation-specific rules are checked. JSON files with duplicate keys or nonfinite numbers are rejected.

Small explicit extensions remove ambiguous drawing inputs:

- Sequence messages are in ascending contiguous order, supplied by integer `order` or the canonical `N: description` label. If both are present they must agree. Rendering and validation leave the original specification unchanged. Fragments use `operator` and `operands: [{guard, from_order, to_order}]` with inclusive message ranges. `alt`, `opt`, `loop` require guards; parallel operands can be unguarded. Crossing fragment ranges are rejected.
- State transitions can carry parsed `trigger`, `guard`, `effect` strings or a well-formed UML label; if both are given, they must agree. Completion transitions can be empty. An initial transition has no trigger or guard; an evidenced effect is allowed. Each root or composite region needs one initial pseudostate. Only one region per parent is supported by this foundation. Screen-flow states use the same notation and user actions as triggers.
- BPMN uses pool/lane containment and the nearest subprocess as process scope. Sequence flows stay in that scope and pool; message flows cross pools. Exclusive split flows carry a `guard`, with exactly one `default: true` branch under the prompt's contract. Multiple start events need evidenced non-`none` alternative triggers. Every flow object must be able to reach an end event; this is graph reachability, not proof that runtime loops terminate.
- ER attributes carry their own evidence. Relationship `cardinality: {from, to}` uses the prompt's vocabulary; `fk_column: {entity, attribute}` points to an evidenced `fk: true` attribute. Key markers and optional identifying semantics are explicit, not guessed from column names.
- Class members are text or objects with a name (own evidence when given); `multiplicity` and `roles` are `{from, to}` text, `navigable` is `to`, `from` or `both`; a realization points at an interface, a generalization joins two classes or two interfaces, and an enumeration is never a whole or a part. Activity control flows never touch object nodes, initial nodes have no incoming and final nodes no outgoing flow, partitions are never connected; lineage sources have no incoming and sinks no outgoing flow. `layout` is `down` or `right`; ER attributes may add `nullable` (boolean).
- Deployment nodes carry `technology` and `environment`; instances/artifacts belong to deployment nodes. C4 relationships have a description; UML communication paths use their own kind. Protocols are optional when not evidenced.

## Renderer and examples

Sequence and state machine are the primary renderers. Sequence supports typed synchronous/asynchronous/reply/create/delete arrows, lifelines, activations, self messages and alt/opt/loop/par/break frames. Activation durations and diagram positions are schematic. Omitted replies are not invented; an unpaired synchronous activation ends before the sender's next event or at the view boundary. A create message starts the receiving lifeline; deletion ends it with the UML cross.

State machines support initial/choice/junction symbols, rounded states with optional entry/do/exit compartments, final bullseyes, transition syntax and nested single-region composite states. Simple C4 container/component boxes also render. Deployment rendering remains future work even though its specifications can be validated; the renderer rejects unsupported notations rather than substituting misleading symbols. 

The BPMN renderer adds pools, lanes, black-box participants, standard task markers, event circles and trigger markers, gateways, collapsed subprocesses, data objects/stores, sequence flows, inter-pool message flows and undirected data associations. The default branch has its own source port and slash marker; routes that skip another node use a lane margin channel. The optional `throwing: true` on an intermediate message/signal event controls the filled throw marker; catching markers are hollow. Unsupported boundary/error-catch contexts, expanded subprocess drawing, and multiple-start rendering are rejected explicitly. The validator can accept evidenced expanded subprocesses and triggered alternative starts; rendering those remains future work.

### ER, class, activity and lineage (`diagrams.js`)

These four notations share one deterministic layered layout (`ItineraryDiagrams`, loaded before `render.js`, which dispatches to it): cycle breaking, longest-path layers, dummy nodes for edges that span layers, barycentre ordering, least-squares coordinates, ports spread along node sides, and orthogonal routes whose horizontal runs get their own track in the gap between two layers. Direction is `down` (ER, class, activity) or `right` (lineage); a view may set `"layout": "down" | "right"`.

- **er.diagram (crow's foot).** Entities are boxes with a header and attribute rows: PK/FK markers, name (primary keys bold), type, optional `"nullable": false` shown as `NOT NULL`. Each row is inspectable and cites its own evidence. Relationships take `cardinality: {from, to}`, the symbol at that end: `one` (two bars), `zero_or_one` (bar and circle), `many` (crow's foot), `one_or_many` (foot and bar), `zero_or_many` (foot and circle). `identifying: false` draws a dashed line, `true` or absent a solid one. Hovering a relationship shows its evidence plus the FK column (`fk_column`) with the column's own evidence; the label is the verb. The `one` side sits above the `many` side; a relationship from an entity to itself is a loop on its right side.
- **uml.class.** `class`, `interface` («interface»), `enumeration` («enumeration», `literals`). Members are strings or objects: attributes `{name, type, visibility, default, evidence}`, operations `{name, params, returns, visibility, evidence}`; `abstract: true` italicises the name; optional `stereotype`. Compartments are drawn when any member is listed (suppressed otherwise, which UML allows). Edges: `association` (plain line; `navigable: "to" | "from" | "both"` adds an open arrowhead), `aggregation` (hollow diamond) and `composition` (filled diamond), both running from the whole (`from`) to the part, `generalization` (hollow triangle at the general class; `from` is the specific one), `realization` (dashed, hollow triangle at the interface), `dependency` (dashed, open arrowhead at the supplier). Any edge may carry `multiplicity: {from, to}`, `roles: {from, to}` and a `label`.
- **uml.activity.** `initial` (filled circle), `activity_final` (bull's-eye), `flow_final` (circled X), `action` (rounded rectangle), `decision` (diamond; its label is the question, shown beside it) and `merge` (diamond), `fork`/`join` (bars, widened to the number of branches), `object` (rectangle), `partition` (swimlane; nodes join it through `parent`; unpartitioned nodes follow a neighbour). `control_flow` and `object_flow` are solid lines with an open arrowhead; guards (`guard` or an `[...]` label) stand on edges leaving a decision. Object flows that join two actions directly are drawn between pins. Branches of a decision or merge leave/enter by the side vertices when the way is clear; a flow that returns to an earlier node runs around the outside of the node column and enters at the side.
- **lineage** is drawn as a UML activity, not a second notation: `source` and `sink` are object nodes («source»/«sink»), `transform` is an action, `flows_to` is an object flow labelled with the value's name (pins where two transforms meet). A stored column that is both written and read is two nodes (a sink, then a separate source), as `viewspec.py` requires.

Geometry is checked when a view is drawn and re-checked against measured glyph extents in the browser: overlapping nodes, edges that run through a node, edges that share a corridor closer than 6 px, labels that touch a node, another label or a line, and text wider than its box. If a label cannot be placed clear, the layout is retried with wider ports and gaps (up to four times). Dense random graphs (up to 12 nodes, about 3 edges per node) still produce an occasional diagnostic, which the page reports instead of hiding it.

Real examples (all cited from the demo code; interpretations are marked inferred): `examples/items-table.json` (ER: the one `items` table with NOT NULL columns; no keys or relationships exist, so none are drawn), `examples/pantry-item-class.json` (class: `PantryItem`, its `date` association and its dependency on `ValueError`), `examples/construct-item-activity.json` (activity: the two constructor checks and their three endings) and `examples/best-before-lineage.json` (lineage: the best-before date from the item through the check and `isoformat()` into the column). They are renderer examples; they are not added to the demo problem's views because that problem already has a sequence and a state machine answering its two questions and each of these answers a neighbouring one. `fixtures/er-notation.json`, `fixtures/class-notation.json` and `fixtures/activity-notation.json` (partitions with fork/join and object flows, a loop with decision/merge/flow final, and a lineage) are synthetic symbol checks like the BPMN one.

Its tests and `fixtures/bpmn-notation.json` are synthetic notation checks, separate from real application views. Import the fixture through Open a local view specification to inspect it. The demo contains no evidenced cross-role business process, so none is invented for it.

`examples/add-item.json` starts with an already constructed item and Connection. It shows the test's call, date serialization, INSERT and commit; receiver types based on annotations are marked inferred. It does not claim that the write succeeded or invent return messages.

`examples/construct-item.json` models conceptual constructor-validation states grounded in the two explicit checks in `PantryItem.__post_init__`. All such state interpretations are labelled. The demo has no status field, enum or persisted item lifecycle. The final symbol terminates the validation region, not the item. Quantity and runtime date-type validation are explicitly outside the observed checks.

Layout rules measured by the renderer (reported as diagnostics, covered by `test_render.cjs`, and re-checked against real glyph extents in the browser): overlapping node boxes (excluding ancestor containment); sequence message labels must not touch any lifeline (each label is centred above its arrow within the span between the source and the next lifeline, lifeline gaps widen to the longest label that must fit, long labels wrap, and a white text halo is a last-resort fallback); state/C4 edges get distinct ports per node side and a least-conflicting orthogonal route, so no two edge paths run parallel closer than 6 px, and labels avoid nodes, other labels and lines. They do not establish optimal routing or zero crossings for every possible spec. Browser verification checks the provided examples, evidence interaction and scrolling; it does not substitute for first-time user legibility evaluation.

## Verification

From the repository root:

```text
python -B -m unittest discover -s itinerary/facts -v
python -B -m unittest discover -s itinerary/views -v
node --test itinerary/views/test_render.cjs itinerary/views/test_bpmn.cjs itinerary/views/test_diagrams.cjs
node --check itinerary/views/page.js
node --check itinerary/views/diagrams.js
```

No third-party Python or JavaScript packages are required. Tests cover deterministic/source-confined facts, conservative resolution, invalid notation shapes, evidence references, standard SVG semantics and example consistency. Existing itinerary, bridge, Change intent and main-page chrome are untouched. Integrating saved investigations and their Brief baskets comes later through selection and depth on demand.
Verified on 2026-10-10: Python suite (135 tests, from `itinerary/`) and `node --test` renderer/BPMN/diagram tests (55) pass. All four real examples validate against the freshly extracted demo facts (inline citations are checked to quote the cited line verbatim); the synthetic fixtures validate independently. Browser checks covered every example and fixture view with measured label/text extents (no diagnostics), evidence on click for ER rows, the main page loading `diagrams.js` and rendering through `ItineraryViews.render`, and an empty console. These are functional and geometric checks, not first-time comprehension studies.
