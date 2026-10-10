# Problem-scoped views — Layer C groundwork

This is a standalone, read-only foundation for `VIEWS-TASK.md`. It adds no controls to the main itinerary page, makes no provider calls, and never changes application code. A person or future view composer selects evidenced facts; the renderer draws a specification, not an automatically invented diagram of the whole software.

## Try it

From the repository root, using Python 3.10+:

```text
python -B itinerary/views/preview.py --port 8766
```

Open `http://localhost:8766/views/`. The preview server binds only to loopback and serves the new views, their saved demo facts and the two existing Geist fonts. It does not regenerate state, expose repository files or accept write actions. It is independent of the itinerary server on port 8765. Stop it with Ctrl+C.

Choose the persistence sequence or constructor-validation state machine. Hover or focus an item for its citation; click or press Enter to expand Evidence. Inference is marked quietly and never alters standard UML line meanings: when every element of a view is inferred, one note under the diagram says so and nothing is recoloured; in a mixed view inferred items are blue and nodes carry a small "inferred" tag. Highlights are amber, drawn as an underlay that never covers another line. Large diagrams scroll inside the white sheet, preserving readable labels in a narrow pane. Scope, open questions and local JSON loading stay collapsed. A problem containing several views adds a view selector only when needed.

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
- Deployment nodes carry `technology` and `environment`; instances/artifacts belong to deployment nodes. C4 relationships have a description; UML communication paths use their own kind. Protocols are optional when not evidenced.

## Renderer and examples

Sequence and state machine are the primary renderers. Sequence supports typed synchronous/asynchronous/reply/create/delete arrows, lifelines, activations, self messages and alt/opt/loop/par/break frames. Activation durations and diagram positions are schematic. Omitted replies are not invented; an unpaired synchronous activation ends before the sender's next event or at the view boundary. A create message starts the receiving lifeline; deletion ends it with the UML cross.

State machines support initial/choice/junction symbols, rounded states with optional entry/do/exit compartments, final bullseyes, transition syntax and nested single-region composite states. Simple C4 container/component boxes also render. Activity, class, ER and deployment rendering remains future work even though their specifications can be validated. The renderer rejects unsupported notations rather than substituting misleading symbols.

The BPMN renderer adds pools, lanes, black-box participants, standard task markers, event circles and trigger markers, gateways, collapsed subprocesses, data objects/stores, sequence flows, inter-pool message flows and undirected data associations. The default branch has its own source port and slash marker; routes that skip another node use a lane margin channel. The optional `throwing: true` on an intermediate message/signal event controls the filled throw marker; catching markers are hollow. Unsupported boundary/error-catch contexts, expanded subprocess drawing, and multiple-start rendering are rejected explicitly. The validator can accept evidenced expanded subprocesses and triggered alternative starts; rendering those remains future work.

Its tests and `fixtures/bpmn-notation.json` are synthetic notation checks, separate from real application views. Import the fixture through Open a local view specification to inspect it. The demo contains no evidenced cross-role business process, so none is invented for it.

`examples/add-item.json` starts with an already constructed item and Connection. It shows the test's call, date serialization, INSERT and commit; receiver types based on annotations are marked inferred. It does not claim that the write succeeded or invent return messages.

`examples/construct-item.json` models conceptual constructor-validation states grounded in the two explicit checks in `PantryItem.__post_init__`. All such state interpretations are labelled. The demo has no status field, enum or persisted item lifecycle. The final symbol terminates the validation region, not the item. Quantity and runtime date-type validation are explicitly outside the observed checks.

Layout rules measured by the renderer (reported as diagnostics, covered by `test_render.cjs`, and re-checked against real glyph extents in the browser): overlapping node boxes (excluding ancestor containment); sequence message labels must not touch any lifeline (each label is centred above its arrow within the span between the source and the next lifeline, lifeline gaps widen to the longest label that must fit, long labels wrap, and a white text halo is a last-resort fallback); state/C4 edges get distinct ports per node side and a least-conflicting orthogonal route, so no two edge paths run parallel closer than 6 px, and labels avoid nodes, other labels and lines. They do not establish optimal routing or zero crossings for every possible spec. Browser verification checks the provided examples, evidence interaction and scrolling; it does not substitute for first-time user legibility evaluation.

## Verification

From the repository root:

```text
python -B -m unittest discover -s itinerary/facts -v
python -B -m unittest discover -s itinerary/views -v
node --test itinerary/views/test_render.cjs itinerary/views/test_bpmn.cjs
node --check itinerary/views/page.js
```

No third-party Python or JavaScript packages are required. Tests cover deterministic/source-confined facts, conservative resolution, invalid notation shapes, evidence references, standard SVG semantics and example consistency. Existing itinerary, bridge, Change intent and main-page chrome are untouched. Integrating saved investigations and their Brief baskets comes later through selection and depth on demand.
Verified on 2026-10-10: Python suite (115 tests) and `node --test` renderer/BPMN tests (29) pass; layout-quality tests were added for label clearance, edge corridors, underlay highlights and inferred marking. Both real examples validate against the freshly extracted 71 demo facts; the synthetic BPMN fixture validates independently. Browser checks covered the two real views at desktop and 600 × 800, keyboard evidence selection, internal diagram scrolling, local JSON loading and the BPMN fixture's task markers/branch labels. No warning/error console entries were observed. These are functional and geometric checks, not first-time comprehension studies.
