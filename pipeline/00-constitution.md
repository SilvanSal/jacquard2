# Stage 00 — Constitution

**Run by:** Orchestrator (no subagent; short enough to stay in main context)
**Reads:** the user's initial project brief (verbal description, requirements doc, or prompt)
**Produces:** `specs/constitution.md` in the target project

## Purpose

Pin down the non-negotiable rules for this project before any research or design. The constitution is short, load-bearing, and referenced by almost every downstream stage. It is NOT a requirements document. It does not describe features.

## What goes in the constitution

Copy `templates/constitution.md` into `specs/constitution.md` and fill in:

1. **Project identity** — one paragraph. What the app is. Who the user is. What it is NOT (scope exclusions).
2. **Human profile + target context.** jacquard_sober assumes the operator is the authority on what to build, so there is no domain-expert-vs-operator split to elicit. Ask only:
   - **How the person at the keyboard wants to work with you (operator technical profile).** Do NOT ask in jargon. Ask behaviorally, e.g.: _"So I can talk to you the right way — which sounds most like you? (A) I'm not a programmer; keep everything in plain language and handle the technical machinery for me. (B) I've written some scripts, but I don't manage code projects or version control. (C) I'm a developer; talk to me in technical terms and I may drive some tooling myself."_ Map A→`non-technical`, B→`some-scripting`, C→`developer`. Default `non-technical` if unanswered. Record as **Operator technical profile**.
   - **Target context.** Is there existing software this change acts on (brownfield — get the repo path), or is it net-new (greenfield)? And where does the business/domain knowledge live — a Notion/Confluence/Docs workspace, exported files in `input/`, or code-only? Record under `templates/constitution.md` § "Target context"; it sets brownfield/greenfield for Stage 01 and the domain-source adapters.
   Set your own communication mode immediately from the technical profile. See `templates/constitution.md` §§ "Human profile"/"Target context" and `00-START-HERE.md` § "Operator-facing behavior".

   **Set your own communication mode from the answer immediately.** From this point on, everything you say to a `non-technical` or `some-scripting` operator follows the jargon discipline and silent-version-control rules in `00-START-HERE.md` § "Operator-facing behavior" — including the rest of this very stage (e.g. the closing "commit the constitution" mechanics happen silently; you do not tell a non-technical operator to commit anything).
3. **Non-negotiables** — 3 to 7 rules that cannot be traded off during design or execution. Examples: "all user data encrypted at rest", "works offline", "no external paid APIs", "accessible to screen readers". Be specific. "High quality" is not a non-negotiable.
4. **Integration context** — the app rarely exists in a vacuum. Ask the user:
   - What systems, files, or APIs feed data into this app? (upstream sources)
   - What reads the app's output? (downstream consumers)
   - Are there specific data formats the app must ingest or produce? (HL7, IFC, CSV schemas, PDF reports, etc.)
   - Does the app need to coexist with existing systems it cannot modify? (legacy DBs, company SSO, shared infrastructure)
   - Where will it run? (cloud, on-prem, local machine, offline-capable)
   If the user says "standalone / greenfield / not sure yet," record that explicitly. The Spec-Author and Context-Mapper both need to know whether integration constraints exist.
5. **Tech-stack locks** — only if the user has already committed to specific tech. If they haven't, leave this section empty; the stack gets pinned at Stage 01 (brownfield — read from the code) or Stage 03 (greenfield — researched by the Spec-Author).
6. **Compliance / legal constraints** — GDPR, HIPAA, license compatibility, data residency. Empty is OK if none apply.
7. **Non-goals** — explicit anti-features. "We are NOT building multi-tenant." "We do NOT support IE11."

## Gates

- **Stop and ask the user** for any of the above that can't be inferred from the brief. Offer numbered options for any multiple-choice constitution question with 3+ reasonable answers (this is project setup, not intent-steering).
- **Do not proceed to stage 01 until the constitution is saved (committed)** in the target project. For a `developer` operator, a message like `chore: project constitution` is fine to mention. For `non-technical` / `some-scripting`, the orchestrator performs this save itself and does not mention commits — see `00-START-HERE.md` § "Operator-facing behavior".

## Pipeline invariants carried into every constitution

These are not project-specific choices — they're non-negotiables of the pipeline itself. The orchestrator copies them into `specs/constitution.md` so downstream stages see them without having to re-read this playbook.

1. **Context & specs before code.** No `Write`/`Edit` on application code before the stages 01–05 artifacts (context maps, schema, triad, slice-plan) are committed.
2. **Fresh context per stage.** Every stage runs in a new subagent with a narrow read-list.
3. **Sub-agent nesting cap: depth ≤ 1.** A pipeline-stage subagent (Coder, Spec-Author, Step-Researcher, etc.) may spawn **at most one** level of further subagents, and only a general-purpose `Explore` agent for read-only lookups. Forbidden: a Coder spawning a Spec-Author; a Step-Researcher spawning a Coder; any two-deep chain (`stage-agent → spawn → spawn`). Rationale: Claude Code allows subagents to spawn subagents (3 layers by default); this pipeline caps it lower — `CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH=2` in `.claude/settings.json`, plus omitting `Agent` from every agent's `tools:` — because its stages already carry fresh-context isolation: deeper nesting is almost always a sign the stage is wrong, not that the task needs more agents. Violating this wastes tokens on re-reading context that the calling stage already holds.
4. **Sub-agent return = final artifact path + one-paragraph delta, not a running commentary.** The parent only sees the child's final text, not its tool trace. If the parent needs detail, it comes from the committed artifact, not from the child's transcript.
5. **Commit between stages, auto-advance.** Each stage commits before returning. The orchestrator auto-advances to the next stage — no manual intervention required except at human gates.

The Spec-Author and Slice-Planner do not get to trade these off. The constitution may add project-specific rules on top; it may not weaken these.

## Rules for this stage

- Constitution fits on two screens. If it's longer, you're writing requirements. Stop.
- No feature list. No user stories. No architecture. Those come later.
- Every rule in "Non-negotiables" must be testable or auditable. A rule nobody can check is noise.
- If you cannot fill a section honestly, write `_TBD — to be revisited at a later stage_` and move on. Do not invent.

## Stop condition

File `specs/constitution.md` exists in the target repo, committed, and contains at minimum: project identity, non-negotiables, and non-goals. Tech-stack-locks and compliance may be deferred.

## After this stage

The orchestrator transitions to **Bootstrap Phase A** (`bootstrap/generate-claude-scaffolding.md`; see `00-START-HERE.md` § "Bootstrap — two phases"), which installs the agents and hooks and ends with the one planned session restart, and then to Stage 01 (Ingest Context). Before starting Phase A, tell the user in plain language:

> "Great — your project foundation is set. Next I'll set up the project's tooling (this needs **one restart** of this session — I'll tell you when), and then look at the software this change is about and the business context around it, working out exactly how much I need to read before writing specs. If you have materials — exported docs, a product map, anything describing the business or the feature — drop them in the `input/` folder. Say **'Ready'** when you want to continue."

Create `input/` with `input/README.md` if it doesn't exist. Wait for "Ready", run Phase A, and after the restart resume from `specs/.pipeline-state/continue.md` into Stage 01 (Ingest Context).
