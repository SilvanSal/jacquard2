# Stage 00 — Constitution

**Run by:** Orchestrator (no subagent; short enough to stay in main context)
**Reads:** the user's initial idea (verbal description, requirements doc, or prompt)
**Produces:** `specs/constitution.md` in the target project

## Purpose

Pin down the few non-negotiable rules for this project before any research or design. The constitution is **short** — a handful of questions, one screen of answers — and load-bearing. It is NOT a requirements document, NOT an architecture, and NOT intake: what the software should do is captured at Stage 01 (product brief); architecture drivers are decided at Stage 02.5. **Do not ask the same thing twice** — whatever the operator already said in their opening message, record and move on; anything better captured at intake (users, purpose, domain sources, a product to emulate) is left to Stage 01.

**Model check (do this first, silently).** The orchestrator session coordinates every stage, relays every gate and judges every handoff, so it should run on the strongest model (Opus). If this session is not on Opus, tell the operator in plain language before continuing: _"This project goes best if I run on the most capable model, because I coordinate the whole build and the decisions along the way. You can switch with the `/model` command (pick Opus) — or tell me to carry on as is."_ Record their choice; do not block on it.

**Questions use the recommendation convention** (`00-START-HERE.md` § "Operator interaction convention"): every multiple-choice question lists A/B/C(/D), marks exactly one `(recommended)` with a one-line reason, and accepts "go with your recommendations".

## What goes in the constitution

Copy `templates/constitution.md` into `specs/constitution.md` and fill in — **four items, a handful of questions at most**:

1. **Project identity** — one paragraph: what it is and who it is for (infer from the operator's opening message; ask only if missing).
2. **Operator profile** (technical profile). jacquard_sober assumes the operator is the authority on what to build, so there is no domain-expert-vs-operator split to elicit. Do NOT ask in jargon. Ask behaviorally, e.g.: _"So I can talk to you the right way — which sounds most like you? (A) I'm not a programmer; keep everything in plain language and handle the technical machinery for me **(recommended — it works for everyone; you can always ask for more detail)**. (B) I've written some scripts, but I don't manage code projects or version control. (C) I'm a developer; talk to me in technical terms and I may drive some tooling myself."_ Map A→`non-technical`, B→`some-scripting`, C→`developer`. Default `non-technical` if unanswered. Record as **Operator technical profile**. Mode is always `greenfield`: no target codebase exists.

   **Set your own communication mode from the answer immediately.** From this point on, everything you say to a `non-technical` or `some-scripting` operator follows the jargon discipline and silent-version-control rules in `00-START-HERE.md` § "Operator-facing behavior" — including the rest of this very stage (e.g. the closing "commit the constitution" mechanics happen silently; you do not tell a non-technical operator to commit anything). See `templates/constitution.md` § "Human profile".
3. **Hard non-negotiables and locks** — "Is there anything this absolutely must or must never do, or any technology you have already decided on?" Record 0 to 5 rules that cannot be traded off (each testable or auditable — "high quality" is not one; e.g. "works offline", "no paid external APIs", "accessible to screen readers") and any **tech-stack locks** (a hard lock the Architect must respect literally). If there are none, say so and leave the sections empty — the stack is researched, compared with the operator and pinned at Stage 02.5, and `tech-stack.md` stays `_TBD — pinned at Stage 02.5 by the Architect_` until then.
4. **Non-goals** — "What is this explicitly NOT?" Anti-features. ("We are NOT building multi-tenant." "We do NOT support IE11.")

**Collaboration (ask once, recommendation-style; not a numbered item above).** _"Do you want me to keep a private shared copy of the project on GitHub, so that if you ever run out of Claude time (or want a friend to help) someone else can pick it up exactly where we are? (A) Yes — keep a private shared copy **(recommended — it is the safety net; nothing is public)**. (B) No — keep it only on this computer."_ Record in the constitution as `Collaboration — shared remote: yes | no`. If yes: from here on the orchestrator pushes after every commit (silently for `non-technical`/`some-scripting` operators; see `00-START-HERE.md` § "Operator-facing behavior"), never force-pushes, and if `gh`/the remote isn't set up it helps set it up (private repo) or skips without nagging.

**Only if the operator brings them up (or their message clearly implies them) — never prompt for them:** compliance/legal constraints (GDPR, HIPAA, data residency, licenses) and integration context (systems or file formats it must connect to / coexist with). Where the product will run, how much load, and what quality attributes matter most are NOT constitution questions: the Architect works those out at Stage 02.5. Domain-knowledge sources and a reference product to emulate are asked at Stage 01 intake.

## Gates

- **Ask only for what can't be inferred** from the operator's message — items 2–4 above are the whole list. Offer lettered options with one `(recommended)` for any multiple-choice constitution question with 3+ reasonable answers (this is project setup, not intent-steering).
- **Do not proceed to stage 01 until the constitution is saved (committed)** in the target project. For a `developer` operator, a message like `chore: project constitution` is fine to mention. For `non-technical` / `some-scripting`, the orchestrator performs this save itself and does not mention commits — see `00-START-HERE.md` § "Operator-facing behavior".

## Pipeline invariants carried into every constitution

These are not project-specific choices — they're non-negotiables of the pipeline itself. The orchestrator copies them into `specs/constitution.md` so downstream stages see them without having to re-read this playbook.

1. **Context & specs before code.** No `Write`/`Edit` on application code before the stages 01–05 artifacts (context maps, schema, architecture, triad, slice-plan) are committed.
2. **Fresh context per stage.** Every stage runs in a new subagent with a narrow read-list.
3. **Sub-agent nesting cap: depth ≤ 1.** A pipeline-stage subagent (Coder, Spec-Author, Step-Researcher, etc.) may spawn **at most one** level of further subagents, and only a general-purpose `Explore` agent for read-only lookups. Forbidden: a Coder spawning a Spec-Author; a Step-Researcher spawning a Coder; any two-deep chain (`stage-agent → spawn → spawn`). Rationale: Claude Code allows subagents to spawn subagents (3 layers by default); this pipeline caps it lower — `CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH=2` in `.claude/settings.json`, plus omitting `Agent` from every agent's `tools:` — because its stages already carry fresh-context isolation: deeper nesting is almost always a sign the stage is wrong, not that the task needs more agents. Violating this wastes tokens on re-reading context that the calling stage already holds.
4. **Sub-agent return = final artifact path + one-paragraph delta, not a running commentary.** The parent only sees the child's final text, not its tool trace. If the parent needs detail, it comes from the committed artifact, not from the child's transcript.
5. **Commit between stages, auto-advance.** Each stage commits before returning. The orchestrator auto-advances to the next stage — no manual intervention required except at human gates.

The Spec-Author and Slice-Planner do not get to trade these off. The constitution may add project-specific rules on top; it may not weaken these.

## Rules for this stage

- Constitution fits on one to two screens. If it's longer, you're writing requirements. Stop.
- No feature list. No user stories. No architecture or architecture drivers. Those come later (Stage 02.5 for architecture).
- Every rule in "Non-negotiables" must be testable or auditable. A rule nobody can check is noise.
- If you cannot fill a section honestly, write `_TBD — to be revisited at a later stage_` and move on. Do not invent.

## Stop condition

File `specs/constitution.md` exists in the target repo, committed, and contains at minimum: project identity, operator profile, collaboration (shared remote yes/no), and non-goals (non-negotiables and locks if the operator has any). Locks, compliance and integration context are optional.

## After this stage

The orchestrator transitions to **Bootstrap Phase A** (`bootstrap/generate-claude-scaffolding.md`; see `00-START-HERE.md` § "Bootstrap — two phases"), which installs the agents and hooks and ends with the one planned session restart, and then to Stage 01 (Ingest Context). Before starting Phase A, tell the user in plain language:

> "Great — your project foundation is set. Next I'll set up the project's tooling (this needs **one restart** of this session — I'll tell you when), and then write down exactly what you want to build and work out how much background I need to read before writing specs. If you have materials — notes, mockups, examples of products you like, exported docs, anything describing the business or the idea — drop them in the `input/` folder. Say **'Ready'** when you want to continue."

Create `input/` with `input/README.md` if it doesn't exist. Wait for "Ready", run Phase A, and after the restart resume from `specs/.pipeline-state/continue.md` (kept current from here on — `00-START-HERE.md` § "Resume pointer") into Stage 01 (Ingest Context).
