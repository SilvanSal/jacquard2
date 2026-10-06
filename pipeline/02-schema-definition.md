# Stage 02 — Schema Definition + Assumption-Elicitation Loop

**Run by:** Orchestrator, dispatching the `schema-drafter` (draft ×2 → reconcile → incorporate-answers)
and running the elicitation relay with the operator. Replaces jacquard's Conception (03).
**Reads (orchestrator, to set up + relay):** the Stage-01 maps, `specs/scope-assessment.md`,
`specs/constitution.md`.
**Produces:** `specs/[feature]/schema.md` (HAVE + PERFORM) and `specs/[feature]/assumptions.md`
(the ledger); the two independent drafts are kept under `specs/[feature]/drafts/{a,b}/` as audit
trail. The orchestrator sets the `[feature]` slug (before Round 1, so parallel drafts share a path)
and records it in `specs/constitution.md`.

## Purpose

Turn the operator's known-but-under-specified product brief into a **precise, verifiable schema** — and
do it by **making the brief's implicit assumptions explicit** so the operator (the domain
expert at the keyboard) can resolve each. This is the load-bearing stage of jacquard_sober:
deriving detailed specs from a raw brief alone is not enough, because a brief is chronically
under-specified. The back-and-forth here is what renders the tacit intent into an unambiguous spec.

**Posture (critical):** this is **intent-completing**, not **intent-challenging**. jacquard's
Conception distrusts the operator's framing and offers alternative directions (A/B/C/D "which do
you want?"). jacquard_sober assumes the intent is authoritative and asks only *what their request
means where it is silent*. **No alternative directions, no steering, no problem-reframing —
but competing readings of the request are fine and required:** reading B must be a different
plausible interpretation of the *same request*, never a different feature or goal.

**Why divergence, not confidence.** An LLM's self-rated confidence is poorly calibrated — it is
overconfident and misses confident systematic errors. The primary detection signal is therefore
**functional disagreement between two independent drafts** (ClarifyGPT-style); self-rated
confidence is only a tiebreaker. Each entry carries two readings and a concrete example
(TiCoder-style) so the operator picks between visible outcomes rather than rubber-stamping a
leading yes/no.

## Flow

```
              ┌── Round 1 ──┐
 schema-drafter (draft A) ─┐
 schema-drafter (draft B) ─┴→ schema-drafter (reconcile) ─→ schema.md + assumptions.md (Divergent: marked)
 (parallel, fresh contexts)                                          │
             ┌───────────────── elicitation loop ◄──────────────────┘
orchestrator relays ≤5 entries, divergent+high first ─→ operator picks A / B / something else
      ▲                                                          │
      └─ re-dispatch (incorporate-answers): fold, spawn follow-ups ◄┘
                                   │ (converged: ≥1 answered round, no high-impact unconfirmed)
                                   ▼
                        schema.md final ─→ "Go" ─→ Stage 03
```

### Round 1 — draft ×2, then reconcile (Schema-Drafter)
Fix the `[feature]` slug. (No marker write: Round 1 runs two drafters in parallel, so a shared marker would mean nothing; the hooks key on each subagent's `agent_type`.)
1. **Dual draft.** Dispatch **two** `schema-drafter` runs **in parallel** (fresh contexts, same
   inputs, mode `draft`) writing to `specs/[feature]/drafts/a/` and `.../b/`. Neither reads the other.
2. **Reconcile.** When both return, dispatch one `schema-drafter` in mode `reconcile`: it merges
   them into the canonical `schema.md` + `assumptions.md` and marks every point where the drafts
   interpreted the brief differently `Divergent: yes`.

**Skip the dual draft** (single `draft` run straight to the canonical files, entries `Divergent: n/a`)
only when the request is trivially small: `specs/scope-assessment.md` has every dimension
`none`/`shallow` (product not `reference-product`) **and** `product-brief.md` describes a single small product/feature. State
the criterion and that it was met in the ledger header. *Cost: the dual draft is ~2× drafter cost
plus a reconcile pass — spend it where silences are likely, skip it where they aren't.*

### Each round — elicit (orchestrator; the relay)
Per `00-START-HERE.md` § "Human-gate relay":
1. **Prioritize** unresolved entries: (1) `Divergent: yes` + high impact, (2) high impact,
   (3) the rest; self-rated confidence only breaks ties within a tier. `context-conflict` entries
   are always tier 1. **Ask at most 5 questions per round** (bundle closely related entries into
   one question), highest priority first; the remainder roll to the next round.
2. **Relay each as an item-specific choice**, never a yes/no leading question:
   > *"Your request doesn't say [X]. My best reading: [A] (e.g. [example]). Another plausible
   > reading: [B] (e.g. [example]). Which is it — A, B, or something else?"*

   Render each in full with its example; phrase per `00-START-HERE.md` § "Operator-facing
   behavior". For `context-conflict`: *"Your request assumes [X]; [source] shows [Y]. Which holds?"*
   **B must be a reading of the same request — never a suggestion of a different feature or goal.**
3. Record the operator's verbatim resolution into each entry's "Operator resolution" slot and set
   its `Status`.
4. Re-dispatch the Schema-Drafter (mode `incorporate-answers`, single run) to fold resolutions into
   `schema.md`, update statuses, and **spawn any new assumptions a correction reveals**.
5. Repeat until the convergence rule is met.

### Fatigue rule
After **3 rounds**, or as soon as the operator starts answering "fine" / "whatever you think",
offer to accept the remaining **med/low** entries as interpreted (status `accepted-as-interpreted`,
logged) and keep asking only high-impact ones. High-impact entries are never waved through.

### Convergence rule
At least **one** answered round, AND **no `impact: high` assumption remains `unconfirmed`**.
Med/low-impact assumptions may be accepted with the drafter's interpretation (marked
`accepted-as-interpreted`, logged — never silently dropped; Stage 03 marks everything depending on
them `provisional`). Mirror of jacquard Stage-01's floor: round 0 alone can never converge.

## "Go" gate
When converged, present a summary:

> Here's what I now understand you want, made fully explicit: the core change, the [N] points your
> request left open and how you resolved each, [M] I went ahead with my best reading on (you didn't
> explicitly confirm these — tell me if any matter), and the resulting structure and behavior. Next
> I'll choose the architecture with you, then turn this into detailed specs and contracts for the coding agents. Respond with **"Go"** to
> proceed, or correct anything.

Do not dispatch Stage 02.5 until the operator says **"Go"**. (A "Go" here is confirmation of
*fidelity* — "yes, that's what I meant" — not approval of an architecture; that is the next stage, 02.5. The recommendation convention applies: each question's reading A is the recommended one, and "go with your recommendations" accepts all A's.)

## Dispatch prompts (Schema-Drafter — copy verbatim)

**Draft** (Round 1; dispatch twice in parallel, once with output dir `specs/[feature]/drafts/a/`, once `.../b/`; or once with `specs/[feature]/` if the dual draft is skipped):
> You are the Schema-Drafter, mode **draft**. Fresh context. Feature slug: `[feature]`. Output dir:
> `[dir]`. Read `specs/product-brief.md`, `specs/context-map.md`, `specs/domain-context.md` and
> `specs/product-map.md` (whichever exist), and `specs/constitution.md`. Do NOT read any other
> draft or existing `schema.md`/`assumptions.md` — interpret the brief naturally and
> independently; do not hedge to create disagreement.
>
> Write `[dir]/schema.md` (HAVE + PERFORM, per `templates/schema.md`) and `[dir]/assumptions.md`
> (per `templates/assumptions.md`): an explicit entry for **every** point the brief left silent
> that you had to assume — be exhaustive about high-impact silences. Each entry: your best reading
> (A), a runner-up (B) that is a different plausible reading of the **same request** (never a
> different feature/goal), a concrete example making A vs B visible (payload / CLI call / screen
> before-after / input→output), and an impact justified by what changes downstream if B were true
> (schema elements, contracts, tests). Check every field/role/screen/workflow/rule the request
> presupposes against the maps; any contradiction is a `context-conflict` entry, always high impact.
> Never bury a high-impact guess in the schema. Self-rated confidence is a tiebreaker only.
>
> Do NOT design architecture, pick a stack, or write tests/contracts (architecture is Stage 02.5; contracts Stage 03). Output the file
> paths + entry count. Stop — do not try to talk to the operator.

**Reconcile** (after both drafts return):
> You are the Schema-Drafter, mode **reconcile**. Fresh context. Feature slug: `[feature]`. Read the
> two independent drafts in `specs/[feature]/drafts/a/` and `.../b/`, plus `specs/product-brief.md`,
> the maps (`specs/context-map.md`, `specs/domain-context.md`, `specs/product-map.md` — whichever
> exist), and `specs/constitution.md`. Write the canonical `specs/[feature]/schema.md` and
> `specs/[feature]/assumptions.md`. Where the drafts agree, take it; where they differ, the
> better-grounded reading is A and the other B. Compare the **schemas, not just the ledgers**: mark
> `Divergent: yes` (and say what each draft assumed) wherever the drafts interpreted the brief in
> a way that would change a schema element, contract, behavior or golden-case output — including a
> silence one draft ledgered and the other quietly decided, or one noticed and the other missed.
> Wording-only differences are not divergence. Dedupe the union of both ledgers, keep every entry
> either draft raised, and complete each entry's reading B, example and downstream-impact
> justification. Do not add alternative directions. Leave the drafts in place. Output the file
> paths, entry count and divergent count. Stop.

**Incorporate answers** (Rounds 2+, single run):
> You are the Schema-Drafter, mode **incorporate-answers**. Fresh context. Feature slug: `[feature]`.
> Read `specs/product-brief.md`, the maps, `specs/constitution.md`, and the current
> `specs/[feature]/assumptions.md` (with the operator's recorded answers) and `specs/[feature]/schema.md`.
> Fold each recorded resolution into `schema.md` literally, update each entry's `Status`, spawn any
> follow-up assumptions a correction reveals (same entry format: readings A/B, example, justified
> impact, `Divergent: n/a`; a newly found context contradiction is a `context-conflict`), and update
> the convergence status. Do NOT design architecture, pick a stack, or write tests/contracts. Output the file paths
> + convergence status (rounds done; high-impact unconfirmed count). Stop — do not try to talk to
> the operator.

## Stop condition
`specs/[feature]/schema.md` exists with resolved HAVE + PERFORM and links to the ledger; every
`impact: high` assumption in `specs/[feature]/assumptions.md` is resolved (`confirmed`/`corrected`/
`filled`); the loop shows ≥1 answered round; every round asked ≤5 questions; the operator has typed
"Go"; the `[feature]` slug is recorded in `specs/constitution.md`.
