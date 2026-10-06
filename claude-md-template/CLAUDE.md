# CLAUDE.md — [Project Name]

> This is the top-level pointer every Claude Code session reads first. It is deliberately short. It points to the three files that carry the project's conventions: `tech-stack.md`, `code-style.md`, `best-practices.md`.
>
> This project was bootstrapped from the Agentic Coding Pipeline. The pipeline's rules (research before code, vertical slices, fresh context per step, handoff-not-transcript) are backed by `.claude/` agents and hooks: the write-side gates (no application code before a plan and the active slice's step-spec; no hook bypass; no subagent edits to the pipeline's control files) are hard gates that fail closed; the read-side lists are a best-effort guardrail.

## For every session, before writing code

Read, in this order:
1. This file (`CLAUDE.md`).
2. `tech-stack.md` — what you're allowed to use.
3. `code-style.md` — how to write.
4. `best-practices.md` — how "done" is defined.

Then read the current slice's step-spec, knowledge.md, and previous slice's handoff.md as directed by the orchestrator prompt. The chosen system architecture (`specs/architecture/architecture.md` + the ADRs in `specs/architecture/adr/`) is the design context the step-spec was written against: read it only when your step-spec points at it — the step-spec is your contract, and it already carries what you need from the architecture. If the code you are about to write would contradict the architecture or an ADR, stop and raise it to the orchestrator (an architecture change goes through Stage 02.5 amend mode, never a local decision).

## Read-access lists (guardrail)

Your role determines what you read. Do not read outside your list. If you need something outside the list, stop and ask the orchestrator. A hook blocks the most common accidental `Read` of a forbidden file, but it covers only the `Read` tool (not Grep/Glob/shell) — the lists below are the contract, not the hook.

Each agent's full read-list lives in its own `.claude/agents/[name].md` definition (the `Reads` / `Does not read` / `Grep-only` sections). Short version:

- **Researchers** read constitution + research artifacts. Not best-practices or code-style.
- **Coders** read step-spec + knowledge + handoff + triad (tech-stack / code-style / best-practices). Not domain research, not prior slices' knowledge.
- **Reviewers** read only what their review needs. Code-Reviewer sees the diff, not the design.

## Hard rules for every session

1. **Never write application code without a step-spec.** If there isn't one, stop and raise it. (Write/Edit are blocked by a hook until a slice-plan and the active slice's step-spec exist; do not route around it through the shell.)
2. **Never skip the review cluster.** Every slice goes through code + security review, and end-of-feature UI verification if UI-visible (manual checklist by default; automated browser verification opt-in).
3. **The orchestrator auto-advances after each slice's handoff.md is written.** No manual session restart needed — the orchestrator continues to the next slice (or stage 10 if final). The only exceptions are context overflow and a change of person/machine, both resumed from the always-current `specs/.pipeline-state/continue.md`.
4. **No backwards-compat shims, no "just in case" code, no `// removed` comments, no dead flags.** Delete decisively.
5. **Commit after every sub-task** with the message format in `best-practices.md`.
6. **Pin versions.** Never silently upgrade a dependency past what `tech-stack.md` lists.
7. **Never modify the pipeline's control files** (`specs/.pipeline-state/`, `.claude/hooks/`, `.claude/settings*.json`, `.claude/agents/`, `specs/product-map/approvals.yaml`) and **never bypass git hooks** (`--no-verify`, `-n`, `HUSKY=0`, `core.hooksPath`, deleting hook files). Only the orchestrator edits control files; if a gate blocks you, raise it instead.

## Project-specific overrides

[Any project-specific rule that overrides a default in the triad. Keep this list short — if it grows, move the rule into the relevant triad file.]

- [Override, if any]

## Links

- Constitution: `specs/constitution.md`
- Tech stack: `tech-stack.md` (pinned at Stage 02.5; rationale in `specs/architecture/adr/`)
- Code style: `code-style.md`
- Best practices: `best-practices.md`
- Features: `specs/[feature]/...`
