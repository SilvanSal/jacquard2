# Constitution: [Project Name]

_Created: [YYYY-MM-DD] · Last updated: [YYYY-MM-DD]_
_Active feature slug: [feature-slug — updated each time a new feature begins; used as `[feature]` token across all pipeline stages]_

## Project identity

[One paragraph. What the app is. Who the user is. What it is NOT.]

## Pipeline invariants (carried from playbook — do not edit)

1. Context & specs before code: no Write/Edit on application code before the stages 01–05 artifacts (context maps, schema, triad, slice-plan) are committed.
2. Fresh context per stage: every stage runs in a new subagent with a narrow read-list.
3. Sub-agent nesting cap: depth ≤ 1. A pipeline-stage subagent may spawn at most one level of further subagents, and only a read-only `Explore` for lookups. No `stage-agent → spawn → spawn` chains.
4. Sub-agent return = final artifact path + one-paragraph delta, not a running commentary.
5. Commit between stages, auto-advance. The orchestrator auto-chains stages — no manual `/clear` or continue needed except at human gates.

## Human profile

jacquard_sober (greenfield) assumes the **operator is the authority** on what to build — the person (or the domain expert they speak for) at the keyboard. There is no separate intent-discovery or challenge track: the operator's idea is trusted, and it is *completed* — its implicit assumptions surfaced and confirmed — via the Stage-02 assumption-elicitation loop, and then built on an architecture the operator chooses at Stage 02.5.

- **Operator technical profile:** _[non-technical / some-scripting / developer]_ — how the orchestrator talks to and acts for the person at the keyboard.
  - `non-technical` — no comfort with git, terminals, or reading code. The orchestrator hides all such mechanics, runs version control itself, and speaks only in plain language. **Assumed default when the field is blank or unset.**
  - `some-scripting` — has written scripts (e.g. Python for analysis) but does not manage git/build tooling or review diffs. Treated like `non-technical` for all version-control and recovery actions; light technical vocabulary is acceptable when it genuinely helps.
  - `developer` — comfortable with git, terminals, code review, and technical vocabulary. May opt to drive git themselves.
  - Governs every operator-facing message and all version-control behavior (and how architecture options are explained at Stage 02.5). See `00-START-HERE.md` § "Operator-facing behavior".

## Target context

- **Mode:** `greenfield` — net-new software, no existing target codebase. The stack is chosen at Stage 02.5 by the Architect; `tech-stack.md` stays `_TBD — pinned at Stage 02.5 by the Architect_` until then.
- **Collaboration:** _shared remote: [yes — private GitHub copy, pushed after every commit, never force-pushed / no — local only]_. _Operators: [original operator + profile; additional operators are appended here when someone picks the project up — never overwrite the original]._
- **Domain knowledge sources / reference product to emulate:** _[filled at Stage 01 intake — e.g. "Notion workspace X", "exported into `input/`", "emulate product Y", or "none"]. See `bootstrap/domain-source-adapters.md`, `product-map/`._

## Non-negotiables (project-specific; may be none)

Rules that cannot be traded off during design or execution. Each must be testable or auditable. These add to the pipeline invariants above — they may not weaken them.

1. [Rule] — _auditable via: [how]_
2. [Rule] — _auditable via: [how]_
3. [Rule] — _auditable via: [how]_

## Integration context (optional — only if the operator raised it)

What the app must connect to (NOT how it will be hosted or scaled — that is Stage 02.5).

- **Upstream data sources:** _[What systems, files, or APIs feed data INTO this app? e.g., "SAP exports CSV nightly", "REST API from lab instruments", "manual Excel uploads" — or "standalone, no upstream"]_
- **Downstream consumers:** _[What reads this app's output? e.g., "regulatory submission portal", "BI dashboard queries the DB directly", "downstream microservice via message queue" — or "end-user only, no downstream"]_
- **Data formats / types:** _[Key data formats the app must ingest or produce. e.g., "HL7 FHIR bundles", "IFC/BIM files", "CSV with ISO 8601 timestamps", "PDF reports for auditors" — or "standard web I/O only"]_
- **Existing systems it must coexist with:** _[e.g., "runs alongside legacy Oracle DB that cannot be modified", "must integrate with company SSO (Azure AD)", "shares infrastructure with [X]" — or "greenfield, no coexistence constraints"]_

## Tech-stack locks (optional)

Specific tech the operator has **already committed to** (a hard lock the Architect must respect literally). Leave empty if the Architect is free to choose — the stack is researched, compared and pinned at Stage 02.5.

- Language / runtime: _none / [lang + version]_
- Framework: _none / [framework + version]_
- Database: _none / [db + version]_
- Hosting / deployment target: _none / [target]_
- Other must-use / must-avoid tech: _none / […]_

## Compliance / legal constraints (optional — only if the operator raised it)

[GDPR, HIPAA, license compatibility, data residency — or "none identified" with reasoning.]

## Non-goals

Explicit anti-features. The app will NOT do these, and Stages 02.5 and 03 will not design for them.

- [Anti-feature]
- [Anti-feature]

## Revision history

| Date | Change | Reason |
|---|---|---|
| [YYYY-MM-DD] | Initial | Stage 00 |
