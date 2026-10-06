# Architecture Drivers: Pantry Pal

_Written by the Architect (Stage 02.5, Phase 1) · Created: 2026-10-02 · Gate A: closed — 2026-10-02_

## Drivers

| ID | Driver | Value | Source | Status |
|---|---|---|---|---|
| D-01 | **Top priority** | Never lose or silently change pantry data | A-02 | inferred |
| D-02 | Priority 2 | Expiry list is always correct for "today" | schema §2.3 | stated |
| D-04 | Scale / load | One household, fewer than 500 items | brief | inferred |
| D-05 | Platform | Runs on the operator's laptop, used in a browser | constitution | answered |
| D-06 | Hard integrations / locks | Public recipe API with the operator's free key; no paid hosting | constitution | locked |

## Questions (Gate A) — 0 to 3

### Q-01 — Phone access _(drives: D-05; would change the pick between: local-only and sync candidates)_
- **Context:** Should the app also be usable from your phone in the kitchen, or only on the laptop?
- **A (recommended) —** Laptop only for now. _Why:_ matches "runs on my laptop"; nothing to host or secure.
- **B —** Phone too, on the home Wi-Fi. _Outcome:_ the laptop must stay on and be reachable.
- **C —** Phone anywhere. _Outcome:_ needs hosting, which the ground rules rule out.
- **Status:** answered
- **Answer:** A — laptop only, I'll check it before shopping.

## Resolved values

D-05: laptop only, browser UI — answered (Q-01 = A)
