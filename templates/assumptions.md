# Assumptions Ledger: [Feature Name]

_Feature ID: [feature-slug] · Loop opened: [YYYY-MM-DD] · Status: open / converged_

> **The centerpiece artifact of jacquard_sober.** Customer feedback is chronically
> under-specified: to turn it into a concrete schema, the `schema-drafter` must *assume* things
> the feedback left silent. This ledger makes every one of those implicit assumptions **explicit**
> so the operator (the domain expert at the keyboard) can resolve it — the "back-and-forth" that
> renders the tacit content of the feedback into a precise spec. This is **not**
> intent-challenging ("are you sure you want this?"); it is **intent-completing** ("your request
> doesn't say X — is it reading A or reading B?"). Both readings are interpretations of *their*
> request, never alternative features or goals.
>
> **Detection is by divergence, not self-confidence.** Round 1 is two independent drafts reconciled;
> wherever they interpreted the feedback differently the entry is `Divergent: yes`. Self-rated
> confidence is poorly calibrated, so it is only a tiebreaker.
>
> Each round: the orchestrator relays at most 5 unresolved entries (priority order below); answers
> are recorded verbatim; the drafter re-runs on the deltas (a resolved assumption can reveal a new
> one). **Convergence:** at least one answered round AND no `impact: high` entry left
> `unconfirmed`. Med/low may be accepted as interpreted (recorded, not silently dropped).

## Convergence status

- **Draft mode:** dual draft + reconcile / single draft (skipped — [criterion met]) · **Divergent entries:** [count]
- **Rounds completed:** [N]
- **High-impact assumptions:** [count] total — [count] confirmed, **[count] unconfirmed** (must be 0 to converge)
- **Accepted-as-interpreted (med/low):** [count]
- **Converged:** yes / no — [date if yes]

## How to read an entry

- **Category:** data-shape · scope-boundary · edge/failure · integration · non-functional · behavioral-default · backward-compat · domain/workflow · **context-conflict** (the request contradicts the ingested code/domain/product context — always high impact)
- **Reading A / Reading B:** A = the drafter's best interpretation; B = a runner-up *reading of the same request* (for `context-conflict`: A = what the request presupposes, B = what the context shows).
- **Example:** a concrete artifact that makes A vs B visible — a sample payload/record, a CLI invocation, a before/after of a screen (product map), or an input→output pair. One example showing both.
- **Impact:** high / med / low, **justified by what changes downstream if B were true** — which schema elements, contracts, tests, golden cases. high = a contract shape, scope boundary, or golden-case output changes; med = an edge/failure behavior or named test changes; low = defaults/wording only.
- **Divergent:** `yes` (the two drafts interpreted it differently — say how) · `no` · `n/a` (single draft)
- **Confidence:** the drafter's self-rated confidence — **tiebreaker only**.
- **Status:** `unconfirmed` → `confirmed` / `corrected` / `filled` / `accepted-as-interpreted` (never explicitly confirmed — everything depending on it is `provisional` downstream)
- **Order of asking (max 5 per round, related entries bundled):** (1) `Divergent: yes` + high impact, (2) high impact, (3) everything else; within a tier, lower confidence first. `context-conflict` entries are tier 1.

## Ledger

### A-01
- **Category:** [category]
- **Feedback is silent on:** [the gap — what the request didn't say]
- **Reading A (best):** [the drafter's interpretation]
- **Reading B (runner-up):** [another plausible reading of the same request]
- **Example:** [A → …; B → … — payload / CLI call / screen before-after / input→output]
- **Grounded in:** [context-map / domain-context / product-map ref, or "no source — pure gap"]
- **Impact:** high / med / low — [if B were true: schema elements / contracts / tests that change]
- **Divergent:** yes / no / n/a — [if yes: draft A assumed …; draft B assumed …]
- **Confidence (tiebreaker):** high / med / low
- **Schema element it affects:** [HAVE/PERFORM ref, e.g. §1.2 op X / B-3 / INV-1]
- **Status:** unconfirmed
- **Operator resolution:** _[verbatim — A / B / the correction / the filled value; blank until answered]_

### A-02
- **Category:**
- **Feedback is silent on:**
- **Reading A (best):**
- **Reading B (runner-up):**
- **Example:**
- **Grounded in:**
- **Impact:**
- **Divergent:**
- **Confidence (tiebreaker):**
- **Schema element it affects:**
- **Status:** unconfirmed
- **Operator resolution:** _______

## Round log

Append one block per elicitation round (audit trail of how the intent was completed).

### Round 1 — [YYYY-MM-DD]
- **Relayed (≤5):** [A-IDs put to the operator]
- **Resolved:** [A-IDs → confirmed/corrected/filled]
- **Rolled to next round:** [A-IDs not asked for lack of budget]
- **New assumptions spawned by answers:** [A-IDs]
- **Still unconfirmed (high-impact):** [A-IDs, or "none → converged"]
- **Fatigue offer made / accepted:** [no / yes → A-IDs accepted-as-interpreted]

## Links

- Schema (updated as entries resolve): `specs/[feature]/schema.md`
- Independent drafts (audit trail): `specs/[feature]/drafts/a/`, `specs/[feature]/drafts/b/`
- Feedback brief: `specs/feedback-brief.md`
