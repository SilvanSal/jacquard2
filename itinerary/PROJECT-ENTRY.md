# Project entry and understanding/building navigation

Implemented 2026-10-28 after the product review exposed the missing path from the desktop shortcut to real software.
Follow-up work the same day fixes nested Python imports, adds automatic code diagrams, and aligns the new controls with the existing UI.

## Browser review · 29 October 2026

The subsequent whole-app QA and UML relationship correction are recorded in `QA-2026-10-29.md`. Automatic UML now resolves type use and class construction/member calls, groups pages around relationships, and repeats boundary nodes so links are not lost at page breaks. The report also records and tests the external-project agent-tool path fix and separates provider/microphone checks from the completed local tests.

The user review exposed failures that the earlier renderer geometry checks missed:

- Dense dependency fan-out could put ports outside their source/target boxes. The isotonic port allocator now constrains positions in separation-adjusted coordinates. A new regression checks that both ends of every dense dependency route touch the appropriate box border.
- Restoring a `region` underneath a deep-linked `pview` called the ordinary cell-focus callback and closed the diagram. Initial navigation restoration now preserves the diagram; subsequent deliberate map navigation still closes it.
- Focusing a region heading faded all files and could move the camera to the heading. Headings now preserve the whole-map emphasis and fit. List/Graph switches retain an explicitly selected software region.
- The homepage was unreachable because the previously managed server had stopped. It was restarted with the existing hidden background launch mechanism; a Home link now makes project entry explicit inside the viewer.
- Workflow was an unexplained disabled control. On folders without Jacquard records it now opens an explanation with links to diagrams and project entry. It does not invent completed development stages or confuse them with application execution.
- Python UML projections now include directly declared class fields, instance assignments, properties and methods, with per-member source citations. Annotation types are displayed as written; unknown types stay unspecified. Nested helpers, assignments on other receivers and synthesized/inherited methods are not presented as declared members.
- All indexed classes are reachable on numbered pages of up to 8, with application classes before tests. Each class shows at most 12 fields and 12 methods, with omissions disclosed. Pages share one compact UML selector. Disconnected boxes use a shelf grid, and initial zoom keeps member text readable; Fit remains available.

The inspected `phase3_compliance_execution` folder has 92 indexed Python class declarations. The earlier 8-name diagram was an incomplete projection, not evidence that the source had no members.

**Still a product gap:** the default force-layout network explains file connectivity only. It is not a business architecture map, control-flow diagram or execution log. Fixing fading and framing does not solve semantic comprehension of a 215-file folder. The next substantial map improvement should introduce navigable package/subfolder structure and purpose-focused views, rather than add more undifferentiated dots. Activity/sequence/state/BPMN renderers already exist, but automatic behaviour extraction/investigation and runtime-log ingestion need explicit source/trace contracts. The diagram library now states these availability boundaries. Do not describe runtime logging as implemented, or describe static imports as observed execution.

## User path

1. Open Grex: choose a software folder, reopen a recent folder, start a new Jacquard workspace, or explicitly explore the demo.
2. An existing folder opens its Software map. The scan reads source; it never executes application code or invokes an LLM.
3. Software and Workflow are separate visible controls. A plain repository has no workflow progress to invent.
4. Diagrams is one library across saved problem investigations and Jacquard stage collections. It retains source evidence, freshness refusal and the existing standards renderers.
5. A behaviour question can become a reviewed Claude investigation. Local analysis/AI help explains which actions use Claude and checks authentication separately from hook configuration.
6. A new project creates only a workspace, the person's idea and framework entry instructions. It starts no agent and bypasses no Jacquard welcome, research, architecture or implementation gate.

## Implementation and boundaries

- `projects.py` keeps a per-user registry and cache outside inspected projects. IDs derive from canonical folder paths. Recent records are restored at server startup; indexing happens on demand.
- `serve.py` registers a separate state key for each folder. Existing action, change, comments, problem and research endpoints already route by that key. Open/reveal now uses it too.
- Selected-project source URLs are confined to that root, reject private paths and escaping symlinks, and return source text rather than executable same-origin HTML/scripts. Native folder picking is explicit and Windows-only; a typed absolute path works independently.
- `home.html` / `projects-ui.js` provide entry, recent projects, visible workspace navigation, the library, AI setup help, and new-workspace setup instructions.
- Folder switching is the project-name button: it opens recent projects, highlights the current one and offers a native chooser or typed path without returning Home. Software/Workflow reuses the List/Graph segmented style. Questions are managed inside the diagram library, with a contextual header control only while active.
- `automatic_views.py` projects the current index into code dependency views (10 nodes, 36 edges), class declarations/resolved inheritance (8 classes), and supported SQL tables/columns/primary keys (8 tables, 12 columns per table). Omissions are disclosed. No LLM, application execution, guessed call ordering, FK cardinalities or business-process inference is involved. Custom `code.dependencies` notation stays distinct from UML/C4.
- Automatic collections are derived state, separate from saved stage-design and problem records. They use the same validator, renderer, evidence panel and shared diagram library. The current region is prioritised in the library.
- The library now starts at folder overview → selected folder → diagram type. UML pages share one entry; saved questions/designs are a separate disclosure. Partial-index coverage is explicit. See `DIAGRAM-STRUCTURE-RESEARCH.md` for the research, implementation and remaining limitations.
- Function-only folders remain discoverable through an indexed source-definition browser. Module functions are not invented as UML methods. Dense class views collapse members initially; Members restores compartments and class selection keeps its member list/source evidence.
- Home separates opening software, recent projects and starting a new workspace. `project-loading.js` / `project-entry.css` provide a local procedural Menger-sponge dissolve/reform indicator during scanning and initial loading. Reduced-motion preferences disable movement; no fabricated percentage is displayed.
- Native choosing uses PowerShell 7's modern WPF `OpenFolderDialog`, with initial paths passed as environment data. If that runtime is unavailable, typed paths remain usable. The inherited hidden-console show state is overridden. Actual native-window visibility remains a manual acceptance check; successful process startup is not treated as a verified picker interaction.
- Python imports in nested multi-project workspaces resolve through local package/project roots. Duplicate package aliases remain unresolved outside a disambiguating project context. Canonical symbol identities and evidence paths retain their workspace-qualified form.
- Code-map folder changes skip the opacity fade; transition cleanup uses `finally`. A completed scan starts its cache interval at completion, so the next page load reuses it. Server startup serves the chooser immediately and indexes projects on demand.
- `specs/grex-workspace.json` is an explicit new-workspace mode marker, not a completion marker. Once normal Jacquard records exist they take precedence. A new workspace does not receive copied credentials or a preconfigured `.claude` harness; the normal bootstrap owns that work.
- Claude investigations can be copied from their full frozen preview. Inbox delivery still depends on the normal Claude Code hook/session. The app does not claim that a successful login check means a running or connected agent.
- No API-key provider or automatic runtime instrumentation was added. Source extraction remains Python AST, limited JS/TS lexical facts and supported schema extraction. Rendering a saved UML/BPMN/ER/C4 view is deterministic; composing an arbitrary explanatory view is not thereby deterministic or guaranteed correct.

## Next work after user testing

- Improve Claude session onboarding/launch and show real delivery acknowledgements prominently. Do not label a queued inbox request as running work.
- Extend direct projections only with supported evidence: class members, FK cardinalities and actual traces each need their own extraction/semantic contract. Do not label file dependencies as an inferred business architecture or static calls as an execution sequence.
- Add runtime trace/log ingestion only with a defined format, source provenance and privacy boundary. Static paths must not be labelled observed execution.
- Offer optional provider configuration only if needed; opening a repository and reading existing diagrams must remain independent of an AI subscription or API key.
- Exercise the new-workspace-to-first-Jacquard-gate journey with a real interactive Claude session. Workspace creation and no-false-completion are covered; no billable agent run was started during implementation.

## Verification

`test_projects.py` exercises read-only indexing, separate roots in concurrent tabs, source serving and confinement,
recent-project persistence, authentication/origin guards, reveal confinement, new workspace refusal to overwrite,
absence of fabricated completed stages and separation of authentication/handoff setup. Existing server, structure,
workflow, stage-view, problem, navigation and feedback checks are also run. Browser verification covers opening a
selected folder, Software/Workflow switching, the shared diagram library and evidence labels, and the AI setup panel.

Follow-up verification includes automatic-view generation/refresh/read-only tests, nested-package/ambiguity tests,
dependency renderer geometry, all existing notation fixtures, and the existing structure-map geometry sweep.
