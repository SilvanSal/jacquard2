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

jacquard_sober assumes the **operator is the authority** on what to build — the domain expert (or the person who speaks for them) at the keyboard. There is no separate intent-discovery or challenge track: the operator's feedback is trusted, and it is *completed* — its implicit assumptions surfaced and confirmed — via the Stage-02 assumption-elicitation loop.

- **Operator technical profile:** _[non-technical / some-scripting / developer]_ — how the orchestrator talks to and acts for the person at the keyboard.
  - `non-technical` — no comfort with git, terminals, or reading code. The orchestrator hides all such mechanics, runs version control itself, and speaks only in plain language. **Assumed default when the field is blank or unset.**
  - `some-scripting` — has written scripts (e.g. Python for analysis) but does not manage git/build tooling or review diffs. Treated like `non-technical` for all version-control and recovery actions; light technical vocabulary is acceptable when it genuinely helps.
  - `developer` — comfortable with git, terminals, code review, and technical vocabulary. May opt to drive git themselves.
  - Governs every operator-facing message and all version-control behavior. See `00-START-HERE.md` § "Operator-facing behavior".

## Target context

What software does this run act on? Sets brownfield vs greenfield for Stage 01 (Ingest Context).

- **Mode:** _[brownfield / greenfield]_
  - `brownfield` — an existing codebase the change lands in. Give its path below; the `context-mapper` reads it.
  - `greenfield` — net-new software; no code yet. The `context-mapper` works from reference docs in `input/`, and `tech-stack.md` is researched at Stage 03.
- **Target repo path:** _[path, or "n/a — greenfield"]_
- **Domain knowledge sources:** _[where the business/domain context lives — e.g. "Notion workspace X (connector configured)", "exported into `input/`", or "none — code only"]. See `bootstrap/domain-source-adapters.md`._
- **Product / functionality map:** _[if the operator has their own product map, its path in `input/product/`, or "n/a"]_ — when scope marks product `needed`, the built-in `product-mapper` (see `product-map/`) maps it; an operator-provided map is normalized instead of crawled. For deep browser capture, note whether the browser capability is available (same opt-in as the Browser-Verifier).

## Non-negotiables (project-specific)

Rules that cannot be traded off during design or execution. Each must be testable or auditable. These add to the pipeline invariants above — they may not weaken them.

1. [Rule] — _auditable via: [how]_
2. [Rule] — _auditable via: [how]_
3. [Rule] — _auditable via: [how]_

## Integration context

The app rarely exists in a vacuum. What surrounds it?

- **Upstream data sources:** _[What systems, files, or APIs feed data INTO this app? e.g., "SAP exports CSV nightly", "REST API from lab instruments", "manual Excel uploads" — or "standalone, no upstream"]_
- **Downstream consumers:** _[What reads this app's output? e.g., "regulatory submission portal", "BI dashboard queries the DB directly", "downstream microservice via message queue" — or "end-user only, no downstream"]_
- **Data formats / types:** _[Key data formats the app must ingest or produce. e.g., "HL7 FHIR bundles", "IFC/BIM files", "CSV with ISO 8601 timestamps", "PDF reports for auditors" — or "standard web I/O only"]_
- **Existing systems it must coexist with:** _[e.g., "runs alongside legacy Oracle DB that cannot be modified", "must integrate with company SSO (Azure AD)", "shares infrastructure with [X]" — or "greenfield, no coexistence constraints"]_
- **Deployment environment:** _[e.g., "on-prem Windows Server behind corporate firewall", "AWS eu-west-1, Kubernetes", "user's local machine (offline-capable)" — or "TBD"]_

## Tech-stack locks

Specific tech the user has already committed to. Leave empty if the Spec-Author is free to choose.

- Language: _TBD / [lang + version]_
- Runtime: _TBD / [runtime + version]_
- Framework: _TBD / [framework + version]_
- Database: _TBD / [db + version]_
- Deployment target: _TBD / [target]_

## Compliance / legal constraints

[GDPR, HIPAA, license compatibility, data residency — or "none identified" with reasoning.]

## Non-goals

Explicit anti-features. The app will NOT do these, and stage 03 (spec authoring) will not design for them.

- [Anti-feature]
- [Anti-feature]

## Revision history

| Date | Change | Reason |
|---|---|---|
| [YYYY-MM-DD] | Initial | Stage 00 |
