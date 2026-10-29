# Diagram organisation · 29 October 2026

## What the current project exposed

The selected Caramel repository originally produced 45 automatic views in a flat library. Its demo, source and test folders each contributed many class pages. Opening all of these at the same level hides the distinction between an overview, code detail and an explanation of behaviour. Many class members also make a fitted diagram illegible even when its boxes and arrows have correct geometry.

The scan is partial: 500 of 17,783 discovered files were retained, with three fact-extraction errors in the inspected state. File counts describe this bounded index. Absence of a declaration or connection is not proof that it is absent from the repository.

## Research and implications

- [C4 static structure diagrams](https://c4model.com/diagrams) separate context, containers, components and code into levels of zoom, selected according to audience and value. Grex should offer progressive scope, rather than treat every generated picture as a peer. This does **not** justify renaming source folders as C4 containers: deployable units and responsibilities require their own evidence.
- [C4 component diagrams](https://c4model.com/diagrams/component) focus on one container, with neighbouring elements as context. The transferable principle here is to choose a bounded scope and retain only the neighbouring context needed to understand its relationships. Related classes may repeat across pages to preserve boundary relationships; the page must explain this.
- [C4 code diagrams](https://c4model.com/diagrams/code) treat code detail as optional and generated on demand, showing members that serve the explanation. Grex should distinguish a relationship overview from full class compartments. A function index must include module functions without pretending they are class methods.

These are design inferences from those sources, not a claim that a folder dependency graph is an automatically recovered architecture.

## Implemented first step

1. One project folder-dependency overview.
2. A folder selector, initially respecting the selected region and otherwise preferring source.
3. Within that folder: file dependencies, one UML entry with its existing page selector, supported SQL tables, and a searchable function/method source index. Dozens of class pages no longer flood the library.
4. Saved questions and planned stage designs remain under an explicit disclosure. Behaviour investigations remain separate from source-derived diagrams.
5. Dense automatic UML pages initially collapse fields/methods; a Members toggle restores them. Selecting a class retains its declared members and source evidence. Smaller class pages still show members initially.
6. Concise legends stay above the drawing; full reading rules, omissions and uncertainty move into Scope. Partial scan coverage is visible before choosing a diagram.

## What this does not solve yet

- A bounded static index and a force-directed file map are not a domain or business architecture. The next substantial step is navigable package/subfolder scopes, explicit scan controls and reviewed responsibilities/deployment boundaries.
- Some large dependency diagrams still require zoom/scroll. An audit of the previous cached 45 views reported one shared-route diagnostic on a top-level source view. This pass changes browsing and member density; it does not claim to repair every routing case or introduce a new layout engine.
- Import/call/reference edges can produce redundant visual routes between the same pair. A future relation filter or bundled connection must preserve the exact constituent evidence and labels.
- Activity, sequence and BPMN need a selected behaviour plus source/trace evidence. Runtime logs require a real import contract. Static calls must never be presented as observed execution.

The useful next acceptance test is a developer finding one real subsystem, following its boundary dependencies, then asking one concrete behaviour question and checking the resulting explanation against source. Counting rendered diagrams is not a comprehension test.
