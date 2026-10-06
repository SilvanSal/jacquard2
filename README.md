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
  UX Intelligence Map (`product-map/`). Lean core by default (only the records the change needs).
  Agents only *propose* ergonomic patterns; a pattern counts as approved only when you approve it
  in chat and the orchestrator records it in a human-written **approval ledger**. Approved patterns
  and verification assertions flow into the specs and the optional end-of-feature browser QA, whose
  **release gate is deterministic** (evidenced test results decide Blocked / Release Ready; the
  LLM's ergonomic judgments are advisory and can at most ask for human review). Runs when the change
  can't be specified without it; a map you already have is normalized instead of re-crawled.

### Phase 2 — Make the implicit explicit (the centerpiece)
Customer feedback is chronically under-specified. Two **schema-drafter** runs interpret your
request independently against the ingested context (then a reconcile pass merges them and marks
every point where they read it differently) and draft the schema — what the software must **have**
(structure) and **perform** (behavior) — plus an **assumptions ledger**: every point your request
left silent that had to be assumed to become concrete. You resolve them in short rounds of **at most
5 questions**, divergent and high-impact first, each as an item-specific choice: "your best reading
is A, another plausible reading is B — which, or something else?". Where your request contradicts
the mapped code, domain, or product, that is raised as a fact to resolve. This is *intent-completing*,
never *intent-challenging* — both options are readings of *your* request, never alternative
directions. The loop converges when nothing high-impact is left unconfirmed.

### Phase 3 — Detailed specs + contracts
The confirmed schema becomes the specs coding agents consume: requirements, design, an evaluation
spec with pass/fail gates, and a **formal contracts** layer (JSON Schema, API/CLI contracts, typed
invariants) for the parts that can be made machine-checkable. Anything resting on an
assumption you only accepted "as interpreted" is flagged **provisional** and shown to you. You
confirm the specs capture what you meant, then building begins.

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
| Main interaction | "Which direction? A/B/C/D" | "Your request leaves X open — best reading A, or B?" (≤5 per round) |
| Schema | Prose specs | Prose specs **+ formal machine-checkable contracts** |
| Context | Literature + codebase | Codebase **+ business/domain knowledge base** (+ optional product) |
| Build half | Slices → TDD red/green → gated review | **Identical** |

---

## Inherited from Jacquard, unchanged

Fresh context per stage with guardrail read-lists (Read tool only); runtime hooks that gate tool calls (no code
without a step-spec, no `--no-verify`); TDD with risk-proportional review that can block;
touched-files drift detection; never-lose-your-place continuation; error-registry + hallucination-
traps memory. See the original project for the rationale behind these.

## License

Licensed under the [Apache License 2.0](LICENSE). A derivative of Jacquard © 2026 Silvan Salvatore;
see [NOTICE](NOTICE). The Apache-2.0 license does not grant rights to the "Jacquard" name or branding.
