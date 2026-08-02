# Stage 02 — Schema Definition + Assumption-Elicitation Loop

**Run by:** Orchestrator, dispatching the `schema-drafter` and running the elicitation relay with
the operator. Replaces jacquard's Conception (03).
**Reads (orchestrator, to set up + relay):** the Stage-01 maps, `specs/constitution.md`.
**Produces:** `specs/[feature]/schema.md` (HAVE + PERFORM) and `specs/[feature]/assumptions.md`
(the ledger). Sets the `[feature]` slug.

## Purpose

Turn the operator's known-but-under-specified feedback into a **precise, verifiable schema** — and
do it by **making the feedback's implicit assumptions explicit** so the operator (the domain
expert at the keyboard) can confirm, correct, or fill each. This is the load-bearing stage of
jacquard_sober: deriving detailed specs from raw feedback alone is not enough, because feedback is
chronically under-specified. The back-and-forth here is what renders the tacit intent into an
unambiguous spec.

**Posture (critical):** this is **intent-completing**, not **intent-challenging**. jacquard's
Conception distrusts the operator's framing and offers alternative directions (A/B/C/D "which do
you want?"). jacquard_sober does the opposite — it assumes the intent is authoritative and asks
only *"your request implies X — is that right?"*. No alternatives, no steering, no problem-reframing.

## Flow

```
             ┌──────────────── elicitation loop ────────────────┐
schema-drafter (Phase A)        orchestrator (Phase B)          │
draft schema + assumptions ─→ relay unresolved, high-impact ─→ operator confirms/corrects/fills
      ▲                                                          │
      └──── re-dispatch: fold answers, spawn follow-ups ◄────────┘
                                   │ (converged: no high-impact unconfirmed)
                                   ▼
                        schema.md final ─→ proceed to Stage 03
```

### Round 1 — draft (Schema-Drafter, Phase A)
Write `.claude/.state/current-stage` = `schema-drafter`; dispatch. It reads the Stage-01 maps and
produces a draft `schema.md` plus an `assumptions.md` cataloguing every implicit assumption
(gap · assumption stated plainly · provisional interpretation · grounding · impact · confidence ·
affected schema element). Sets the `[feature]` slug.

### Each round — elicit (orchestrator, Phase B; the relay)
Per `00-START-HERE.md` § "Human-gate relay":
1. From `assumptions.md`, present the **unresolved** entries to the operator, **high impact + low
   confidence first**, each as *"your request implies X (my read: Y) — confirm / correct / fill?"*.
   Render each in full. Phrase per `00-START-HERE.md` § "Operator-facing behavior".
2. Record the operator's verbatim resolution into each entry's "Operator resolution" slot and set
   its `Status`.
3. Re-dispatch the Schema-Drafter (incorporate-answers mode) to fold resolutions into `schema.md`,
   update statuses, and **spawn any new assumptions a correction reveals**.
4. Repeat until the convergence rule is met.

### Convergence rule
At least **one** answered round, AND **no `impact: high` assumption remains `unconfirmed`**.
Medium/low-impact assumptions may be accepted with the drafter's interpretation (marked
`accepted-as-interpreted`, logged — never silently dropped). Mirror of jacquard Stage-01's floor:
round 0 alone can never converge.

## "Go" gate
When converged, present a summary:

> Here's what I now understand you want, made fully explicit: the core change, the [N] implicit
> assumptions in your request and how you resolved each, and the resulting structure and behavior.
> Next I'll turn this into detailed specs and contracts for the coding agents. Respond with **"Go"**
> to proceed, or correct anything.

Do not dispatch Stage 03 until the operator says **"Go"**. (A "Go" here is confirmation of
*fidelity* — "yes, that's what I meant" — not approval of an architecture.)

## Dispatch prompt (Schema-Drafter — copy verbatim)
> You are the Schema-Drafter. Fresh context. Read `specs/feedback-brief.md`, `specs/context-map.md`
> and `specs/domain-context.md` (whichever exist), any operator-provided product map, and
> `specs/constitution.md`. On re-dispatch also read the current `specs/[feature]/assumptions.md`
> (with recorded answers) and `specs/[feature]/schema.md`.
>
> Phase A: draft `specs/[feature]/schema.md` (HAVE + PERFORM, per `templates/schema.md`) and, in
> `specs/[feature]/assumptions.md` (per `templates/assumptions.md`), an explicit entry for **every**
> point the feedback left silent that you had to assume — be exhaustive about high-impact silences.
> Frame each as intent-completing ("your request implies X — confirm/correct/fill"), never as an
> alternative direction. Set each entry's impact/confidence honestly; a high-impact low-confidence
> silence must be a ledger entry, never a buried guess.
>
> On re-dispatch: fold each recorded resolution into `schema.md`, update entry statuses, spawn any
> follow-up assumptions a correction reveals, and update the convergence status.
>
> Do NOT design architecture, pick a stack, or write tests/contracts (Stage 03). Set the `[feature]`
> slug. Output the file paths + convergence status. Stop — do not try to talk to the operator.

## Stop condition
`specs/[feature]/schema.md` exists with resolved HAVE + PERFORM and links to the ledger; every
`impact: high` assumption in `specs/[feature]/assumptions.md` is resolved (`confirmed`/`corrected`/
`filled`); the loop shows ≥1 answered round; the operator has typed "Go"; the `[feature]` slug is
recorded in `specs/constitution.md`.
