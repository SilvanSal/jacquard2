# Jacquard Sober — Greenfield

[![License: Apache 2.0](https://img.shields.io/badge/License-Apache_2.0-blue.svg)](LICENSE)

An AI coding pipeline for when **you know what you want to build** and are starting from scratch.
It turns your idea into a precise spec, works out the best-fit architecture with you, and builds it
test-first.

A fidelity-first fork of [Jacquard](https://github.com/SilvanSal/jacquard). It **trusts your intent
and completes it**: it captures your idea, surfaces every assumption it leaves unspoken, confirms
them with you, and only then designs and builds. No steering, no second-guessing of *what* you want —
the one place it offers directions is *how to build it*, where it recommends and you confirm.

Open a Claude Code session in this folder and say `Go`. The orchestrator takes it from there (run it on
Opus — it will tell you how if you aren't).

**Hand it off:** the resume pointer (`specs/.pipeline-state/continue.md`) is kept current and committed at every step, so if you run out of Claude time you push the repo, your friend clones it, opens Claude Code in the folder and says `Go` — they continue exactly where you stopped (decisions already made are never re-asked; they only add their own API keys, per `.env.example`). Stage 00 asks once whether to keep a private shared copy on GitHub; say yes and the pushes happen automatically. Only one person drives at a time: the resume pointer records who (`Driving:`), and a second session asks before taking over instead of colliding.

---

## The stages

| # | Stage | What happens |
|---|---|---|
| 00 | **Constitution** | A handful of questions: what it is, how you like to work, hard rules, non-goals. |
| 01 | **Intake** | Your idea is written down in your own words (`product-brief`); only the background it needs is read — business/domain knowledge, existing assets or APIs you must use, a product you want to emulate. |
| 02 | **Schema + assumptions** | Two independent drafts of what the software must *have* and *do*, reconciled. Everything your idea left silent becomes a short question (≤5 per round): "best reading A, or B?". |
| 02.5 | **Architecture** | The Architect infers what the system must be good at, researchers gather current evidence per layer, and it proposes ≥3 genuinely different candidates with a best-fit pick. **Gate A** (drivers) is optional and tiny — only if an answer would change the pick. **Gate B** always: you confirm the pick, with the alternatives shown and why they lose. Every choice is recorded as an ADR; the stack is pinned with sources. |
| 03 | **Specs + contracts** | Requirements, design (conforming to the architecture), an evaluation spec with pass/fail gates, and formal machine-checkable contracts. Anything resting on an assumption you only accepted "as interpreted" is flagged **provisional**. |
| 04 | **Plan + skeleton** | Phases (user-visible milestones), a walking skeleton that proves the chosen architecture end to end, then vertical slices. |
| 05+ | **Build, test-first** | Per slice: research → TDD red/green → parallel code + security review that can block → plain-language handoff. Then an iteration loop — describe the next thing; it triages and builds it — until you say `done`. |

**Every question is a recommendation.** Options A/B/C, one marked `(recommended)` with a one-line why.
At any gate you can say **"go with your recommendations"** to accept them all at once.

Details: [`00-START-HERE.md`](00-START-HERE.md) (orchestrator) and [`pipeline/README.md`](pipeline/README.md) (stage map, gates, artifacts).

---

## Sibling variants

| Variant | For |
|---|---|
| [Jacquard](https://github.com/SilvanSal/jacquard) | Discovery / research-heavy: "help me figure out what to build" |
| Jacquard Sober (`master` / `review-fixes` branches) | Turning **customer feedback on existing software** into specs and changes |
| **Jacquard Sober — Greenfield** (this branch) | **Creating new software from scratch** when you know what you want |

---

## Inherited, unchanged

Fresh context per stage with guardrail read-lists; runtime hooks that gate tool calls (no code without a
step-spec, no `--no-verify`, per-agent write confinement); TDD with risk-proportional review that can
block; drift detection; an always-current, committed resume pointer (anyone can continue the project); error-registry + hallucination-traps memory;
the optional UX Intelligence Map (`product-map/`) for emulating a reference product, with a
human-written approval ledger.

## License

Licensed under the [Apache License 2.0](LICENSE). A derivative of Jacquard © 2026 Silvan Salvatore;
see [NOTICE](NOTICE). The Apache-2.0 license does not grant rights to the "Jacquard" name or branding.
