# Jacquard Sober

[![License: Apache 2.0](https://img.shields.io/badge/License-Apache_2.0-blue.svg)](LICENSE)

An AI coding pipeline for when **you already know what you want** — and the hard part is turning an
under-specified customer request into specs precise enough to build from, against the software and
business it actually lives in.

A fidelity-first fork of [Jacquard](https://github.com/SilvanSal/jacquard). Where Jacquard
*distrusts* your framing — researching the domain, triangulating the problem, challenging your
intent to make sure you're building the right thing — Jacquard Sober does the opposite. It **trusts
your intent and completes it**: it ingests the context, surfaces every assumption your request
leaves unspoken, confirms them with you, and only then writes specs and builds. No steering, no
second-guessing — just precise capture and disciplined execution.

---

## Who it's for

Teams automating the loop from **customer feedback → shipped software**. You (or the domain expert
at the keyboard) know what the change is. You don't want to be interviewed about whether it's the
right idea — you want the request turned into detailed, verifiable specs and built, with the
implicit parts made explicit so nothing is guessed.

**Not for** open-ended discovery, greenfield domains you don't yet understand, or "help me figure
out what to build" — that's what the original [Jacquard](https://github.com/SilvanSal/jacquard) is for.

---

## How it works

Open a Claude Code session in this folder and say `Go`. The orchestrator takes it from there.

### Phase 1 — Ingest context (scope first, then depth)
Before reading anything, a **scope assessment** decides which context this change actually needs —
and how deep. Then isolated subagents ingest only what scope calls for:
- **Code** — the codebase the change lands in: its data models, interfaces, contracts, conventions,
  and constraints.
- **Domain / business** — what the business is, the customer roles, and their workflows — pulled
  from wherever that knowledge lives (a Notion workspace, exported docs) and consolidated into one
  structured, sourced map. This is the knowledge the code doesn't contain and your feedback assumes.
- **Product / functionality** *(optional, built-in)* — how the SaaS actually works: pages,
  workflows, UI regions, and approved ergonomic patterns, mapped by the `product-mapper` via the
  UX Intelligence Map (`product-map/`). Its pattern rules and verification assertions flow into the
  specs and the end-of-feature browser QA. Runs when the change can't be specified without it; a map
  you already have is normalized instead of re-crawled.

### Phase 2 — Make the implicit explicit (the centerpiece)
Customer feedback is chronically under-specified. A **schema-drafter** interprets your request
against the ingested context and drafts the schema — what the software must **have** (structure)
and **perform** (behavior) — plus an **assumptions ledger**: every point your request left silent
that it had to assume to become concrete. You then confirm, correct, or fill each one in a short
back-and-forth. This is *intent-completing*, never *intent-challenging*: "your request implies X —
is that right?", not "are you sure you want this?" The loop converges when nothing high-impact is
left unconfirmed.

### Phase 3 — Detailed specs + contracts
The confirmed schema becomes the specs coding agents consume: requirements, design, an evaluation
spec with pass/fail gates, and a **formal contracts** layer (JSON Schema, API/CLI contracts, typed
invariants) for the parts that can be made machine-checkable. You confirm the specs capture what
you meant, then building begins.

### Phase 4 — Build, test-first
The usual disciplined pipeline: vertical slices, TDD **red/green**, parallel code + security review
that can block, plain-language handoffs. Contract-bound criteria become executable gates. Then an
eternal iteration loop — describe the next change and it triages and builds it — until you say `done`.

---

## What's different from Jacquard

| | Jacquard | Jacquard Sober |
|---|---|---|
| Premise | You might be building the wrong thing | You know what you want |
| Front half | Domain research + problem triangulation (distrust intent) | Context ingestion + assumption elicitation (complete intent) |
| Main interaction | "Which direction? A/B/C/D" | "Your request implies X — confirm/correct/fill" |
| Schema | Prose specs | Prose specs **+ formal machine-checkable contracts** |
| Context | Literature + codebase | Codebase **+ business/domain knowledge base** (+ optional product) |
| Build half | Slices → TDD red/green → gated review | **Identical** |

---

## Inherited from Jacquard, unchanged

Fresh context per stage with enforced read-lists; runtime hooks that gate tool calls (no code
without a step-spec, no `--no-verify`); TDD with risk-proportional review that can block;
touched-files drift detection; never-lose-your-place continuation; error-registry + hallucination-
traps memory. See the original project for the rationale behind these.

## License

Licensed under the [Apache License 2.0](LICENSE). A derivative of Jacquard © 2026 Silvan Salvatore;
see [NOTICE](NOTICE). The Apache-2.0 license does not grant rights to the "Jacquard" name or branding.
