# Assumptions Ledger: [Feature Name]

_Feature ID: [feature-slug] · Loop opened: [YYYY-MM-DD] · Status: open / converged_

> **The centerpiece artifact of jacquard_sober.** Customer feedback is chronically
> under-specified: to turn it into a concrete schema, the `schema-drafter` must *assume* things
> the feedback left silent. This ledger makes every one of those implicit assumptions **explicit**
> so the operator (the domain expert at the keyboard) can confirm, correct, or fill it — the
> "back-and-forth" that renders the tacit content of the feedback into a precise spec. This is
> **not** intent-challenging ("are you sure you want this?"); it is **intent-completing** ("your
> request silently assumes X — is that right?").
>
> Each round: the drafter adds/updates entries; the orchestrator relays the unresolved ones to
> the operator high-impact-first; answers are recorded verbatim; the drafter re-runs on the
> deltas (a resolved assumption can reveal a new one). **Convergence:** at least one answered
> round AND no `impact: high` entry left `unconfirmed`. Med/low may be accepted with the drafter's
> interpretation (recorded, not silently dropped).

## Convergence status

- **Rounds completed:** [N]
- **High-impact assumptions:** [count] total — [count] confirmed, **[count] unconfirmed** (must be 0 to converge)
- **Accepted-as-interpreted (med/low):** [count]
- **Converged:** yes / no — [date if yes]

## How to read an entry

- **Category:** data-shape · scope-boundary · edge/failure · integration · non-functional · behavioral-default · backward-compat · domain/workflow
- **Impact:** how wrong the result is if the drafter's interpretation is wrong (low / med / high)
- **Confidence:** how sure the drafter is of its interpretation (low / med / high)
- **Status:** `unconfirmed` → `confirmed` / `corrected` / `filled` / `accepted-as-interpreted`
- **Order of asking:** high impact + low confidence first.

## Ledger

### A-01
- **Category:** [category]
- **Feedback is silent on:** [the gap — what the request didn't say]
- **Implicit assumption (stated explicitly):** [the assumption the drafter must make to proceed]
- **Drafter's provisional interpretation:** [what it will assume absent an answer]
- **Grounded in:** [context-map / domain-context ref, or "no source — pure gap"]
- **Impact:** high / med / low · **Confidence:** high / med / low
- **Schema element it affects:** [HAVE/PERFORM ref, e.g. §1.2 op X / B-3 / INV-1]
- **Status:** unconfirmed
- **Operator resolution:** _[verbatim — confirm / the correction / the filled value; blank until answered]_

### A-02
- **Category:**
- **Feedback is silent on:**
- **Implicit assumption (stated explicitly):**
- **Drafter's provisional interpretation:**
- **Grounded in:**
- **Impact:** · **Confidence:**
- **Schema element it affects:**
- **Status:** unconfirmed
- **Operator resolution:** _______

## Round log

Append one block per elicitation round (audit trail of how the intent was completed).

### Round 1 — [YYYY-MM-DD]
- **Relayed:** [A-IDs put to the operator]
- **Resolved:** [A-IDs → confirmed/corrected/filled]
- **New assumptions spawned by answers:** [A-IDs]
- **Still unconfirmed (high-impact):** [A-IDs, or "none → converged"]

## Links

- Schema (updated as entries resolve): `specs/[feature]/schema.md`
- Feedback brief: `specs/feedback-brief.md`
