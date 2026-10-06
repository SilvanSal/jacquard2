# Resume pointer

_Orchestrator-only. Rewritten and committed at EVERY stage transition, every gate opening, and after each batch of recorded operator answers — so a stranger (or a fresh session after a context overflow, a token cut-off or the Phase-A restart) can continue from exactly here. Keep it to a few lines; facts only, no prose._

- **Driving:** [git `user.name` of the person whose session is running the pipeline, since YYYY-MM-DD HH:MM — or `nobody` when the session ended cleanly] _(see 00-START-HERE "Who's driving")_
- **Updated:** [YYYY-MM-DD HH:MM]
- **Stage:** [e.g. 02 schema-definition / 02.5 architecture — Gate B / 07 execute-step]
- **Feature slug:** [feature-slug]
- **Slice:** [S0N / pre-slice] _(this value is also what `active-slice` must contain)_
- **Walking-skeleton window open:** [yes / no] _(yes ⇒ recreate `current-stage` = `walking-skeleton`)_
- **Loop state:** [pipeline / iteration (track: Patch|Enhancement|New Feature) / none]
- **Pending gate:** [none / gate name — operator has NOT answered yet]
- **Unanswered question IDs:** [none / e.g. A-07, A-09 in `specs/[feature]/assumptions.md`; AQ-1 in `specs/architecture/drivers.md`]
- **Last committed artifact:** [path]
- **Next dispatch:** [exact: agent `name` + mode/step + the one-line prompt — or "relay Gate B to the operator, then re-dispatch `architect` finalize"]
- **Needs on a new machine:** [env var NAMES from `.env.example` actually required so far — never values; or none]
