# Itinerary × Caramel — domain-claim assessment

_2026-10-10. Research-only integration, authorized by the owner; Caramel itself remains unchanged. Based on the local `../../caramel/project/` checkout; older overview documents describe only P1–P3, while the checked code also contains scope, packet, report and gap-loop capabilities._

## 1. Current scope: optional checks during research only

_2026-10-10 owner decision: Caramel is optional during Jacquard research; its results should be visualized on relevant research statements. Do not extend it through the rest of the pipeline. The owner subsequently authorized the small integration for testing._

**Keep Caramel for the soundness and applicability of underlying domain claims, only within research.** A person can choose whether a research pass uses Caramel. Architecture technology research and Stage 06 per-slice research are the entry points. Default off; no mandatory assessment of every research file, and no provider/checker started by browser polling.

The existing research viewer shows recorded questions, options, findings, sources and decisions. Its `recorded`, `unverified` and `reasoning` labels describe the research document; these labels remain separate from Caramel results. The research opt-in, explicit local exporter and checked claim-specific overlay are implemented. The bundled Pantry Pal research has no bound Caramel claims; switching it on honestly shows no results yet.

The useful distinction is between “this document cites a source” and “this particular assertion has been assessed against that evidence, under these conditions.” Caramel can record support judgments, eligibility failures, reviewer provenance and remaining assumptions. A formula can be implemented faithfully while its assumptions fail for the intended inputs. A source link or deterministic checklist alone cannot settle that question.

**Outside scope:** automatic Caramel enrichment of Brief, coding context, Change impact, software behavior views, implementation gates, reviews, handoff or outcomes. Normal context selection can still carry a research document like any other file; that does not create a separate Caramel workflow downstream. The broader integration previously considered here is superseded by this research-only decision.

A person's preference or accepted intent is not an empirical assertion to certify. Bind only statements that actually need domain/evidence assessment. There is no reason to invent Caramel claims for the Pantry Pal demo merely to fill the UI.

## 2. Small visual integration

The control lives under **Scope and open questions** on a saved stage research network: **Use Caramel checks for this research**. Turning it on saves a stage-scoped preference for the next research pass. The orchestrator reads it through `prompts/research-assessment.md`, then performs the separate assessment/binding step in the normal agent session with the selected claims and task conditions. It does not authorize a new autonomous research service or a browser-launched model run. Turning it off leaves ordinary research and its views usable.

Show a small assessment badge only on an explicitly bound finding/statement card. Keep research provenance and Caramel assessment separate; never replace `unverified` merely because a source was cited or a stored status says `verified`. No whole-option, whole-decision or whole-stage “verified” colour.

Opening the badge should reveal:

- the exact assessed claim, corpus identity and finding ID, plus the exact local research statement it is bound to;
- the evidence/passages and recorded entailment judgment; current validation/eligibility results and their failure reasons;
- who checked it and whether that review was independent; absent review stays absent, self-check stays visible;
- applicability conditions for the selected research task, unevaluated conditions and remaining assumptions/gaps;
- assessment input/source versions and freshness. A changed claim, source, task or checker policy makes the result historical until rechecked.

Prefer labels such as **Caramel checks pass**, **Needs review**, **Outside selected scope**, **Applicability unassessed**, and **Assessment out of date**. Passing the checks describes those checks; it is not a universal truth verdict. “Not mechanically excluded” cannot become “applicable”, especially when task dimensions or free-text conditions are unevaluated. Display the review and applicability axes separately rather than compressing everything into one green marker.

The implementation is a read-only projection of results for **explicitly bound claims** into the existing research card/evidence panel. A real stored MCU claim was exercised in a disposable project, without adding unrelated hardware claims to Pantry Pal. Reuse Caramel's assessment logic in its own environment; Itinerary must not reimplement it. Use a small versioned local result artifact with claim/task/source/checker fingerprints and diagnostics. The normal Itinerary install remains independent of Caramel. Missing provider, unresolved binding, invalid result or stale inputs display unavailable/unassessed; they never supply a positive badge. A bare stored status or parsed report prose is insufficient to establish a current positive assessment.

Regression cases cover: passing checks with self-review visible; failed checks despite stored `verified`; absent/unevaluated applicability; changed source; unresolved binding; provider unavailable. No larger knowledge graph, downstream routing system or repair of Caramel's unrelated subsystems is implied.

## 3. Existing capabilities and observed integration risks

The following are observations about the checked checkout, not benchmark claims or a complete audit of Caramel.

### Available in the core

- `src/caramel/model.py`: findings, sources, support locators/hashes, derivations, explicit contradiction dispositions, implementation links, task bindings, coverage, reliability, scope/validity and verification records.
- `validate.py` and `gate.py`: deterministic validation and a separate verified-eligibility checklist. A valid draft is not automatically eligible for verified use.
- `propagate.py`: retraction and broken-evidence propagation through `derived_from` dependencies.
- `route.py` and `scope.py`: closure routing, applicable/adjacent distinctions, and exclusion by device family, silicon revision and date.
- `packet.py`: structured claim delivery plus JSON gap specifications.
- `report.py`: deterministic, readable knowledge reports, including scope, source overrides, warnings and verification records.
- `citegate.py`: declared symbol-to-finding citation/assumption coverage checks.
- `gaploop.py` and `askexpert.py`: bounded local rechecking and expert-answer capture. Resolution is an external boundary; the core does not autonomously research.

### Integration risks confirmed by read-only probes

Using the existing project environment, the MCU corpus and `knowledge/manifests/T1-core.md`:

| Check | Result on 2026-10-09 | Implication |
|---|---|---|
| Corpus load | 39 findings, 3 sources | This is an existing, nontrivial integration specimen. |
| Current dirty calculation | 0 dirty findings | Evidence hashes and retraction state alone do not cover all eligibility checks. |
| Current eligibility gate | 36 of 39 findings ineligible | Stored status and present support must not be treated as a computed eligibility verdict. |
| Revision-A route | 12 admitted findings; **11 of those fail the current eligibility gate** | The standard route path needs a unified validation boundary before its output is presented as eligible context. |
| Example `F-same70-001` | Stored confidence `high`; derived confidence `medium`; `confidence_mismatch` / `structurally_invalid` | A concrete corpus/core mismatch. This does not establish that the domain claim is false. |
| Revision-A exclusions | 20 adjacent, 3 scope-excluded; coverage incomplete | The existing distinctions are useful and must survive projection. |
| Revision-B route | 7 admitted, 8 scope-excluded | Scope already changes the packet; preserving it is essential. |
| Rendered revision-A packet | 17,420 characters | It already exceeds Itinerary's approximately 9,000-character shared handoff budget. |
| Unknown seed | Empty route, no flagged seed; coverage unassessed | The adapter must explicitly report unresolved IDs. An empty set is not successful resolution. |

Code inspection found further contract gaps:

- `_route_slice` in `cli.py` computes dirty state and routes; it does not run the complete validation/eligibility pipeline. `gaploop.py` adds a validation filter, so entry points do not currently enforce one identical policy.
- `verify_eligibility` and `validate` are not interchangeable: the latter also checks source reliability. Use both and expose their distinct results.
- `gate cite-or-flag` accepts manifest-adjacent quarantine and coverage, but does not accept the device/revision/date scope options used by packet routing. The integration must make route and gate consume the same task envelope.
- `load_corpus` stores findings in an ID-keyed dictionary; duplicate IDs within a corpus can overwrite earlier entries. `_closure_findings` filters to existing finding nodes. Detect duplicate IDs and unresolved references before this loses their diagnostic information.
- `Scope.condition` is free text; `scope.py` does not evaluate arbitrary conditions. Missing scope dimensions exclude nothing. “Not mechanically excluded” must not be rendered as “applicability established”.
- Apply-pass machinery, numeric grounding validators and requirement-trigger rules exist in demo-specific modules. They are useful designs and evidence of work, but they are not a generic core API. A numeric grounding pass is not proof that a derivation or implementation is semantically correct.

These are historical contract observations. The claim-level export below bypasses routing and runs validation/eligibility directly; route-policy alignment is not a prerequisite for that projection. They do not themselves create an Itinerary task to repair Caramel. Do not weaken a gate or silently rewrite a corpus's status/confidence. Preserve discrepancies for reviewed work in Caramel's own project.

## 4. Running the integration

`research_checks.py` uses only the standard library during ordinary build/serve. It imports Caramel only during an explicit `export` run in Caramel's existing interpreter. It does not launch a model, independently judge entailment, fetch sources, fix Caramel or route packets downstream. Research-stage instructions invoke `prompts/research-assessment.md` only when opted in, after the restricted researcher returns.

Before the first companion exists, set the preference explicitly (replace the project path):

```powershell
python itinerary/research_checks.py configure --project "C:/path/to/project" --collection stage-architecture --enabled true
```

Stage 06 uses `stage-research`. Once a saved network exists, the viewer checkbox saves the same preference. It is default off, applies to the stage's research passes, and does not queue an action or execute a check when changed.

Prepare a project-relative binding manifest. Its `view_id`/`element_id` must resolve one research finding. The full `summary` (or `label` when there is no summary) must exactly equal the Caramel finding's claim; shorter display titles can use `label` with the full claim in `summary`.

```json
{
  "schema": 1,
  "bindings": [{
    "view_file": "specs/architecture/views/research-topic.json",
    "view_id": "research-topic",
    "element_id": "claim-1",
    "claim_path": "knowledge/findings/F-domain-001.md",
    "corpus_dir": "knowledge/findings",
    "sources_dir": "knowledge/sources",
    "task": {"device_family": "the selected family", "silicon_revision": "A"}
  }]
}
```

Paths and task dimensions here are placeholders, not a new corpus or an assertion of support. Caramel currently supports device family, silicon revision and `as_of` dimensions; arbitrary task conditions remain unassessed. A generic software requirement must not be dressed up as an assessed hardware scope.

Run the explicit local export with the configured Caramel interpreter:

```powershell
& "C:/path/to/caramel/.venv/Scripts/python.exe" -B "C:/path/to/tools/itinerary/research_checks.py" export --project "C:/path/to/project" --caramel-root "C:/path/to/caramel" --bindings specs/research-bindings.json --output specs/.pipeline-state/itinerary-research-assessments.json
```

The **full manifest replaces** the saved results artifact; include every claim whose result should remain displayed. Export runs validation, verified-eligibility, dependency/dirty checks and scope exclusion against the exact claim. It retains support passages, recorded entailment verdicts, review provenance and diagnostics. Passing describes those checks only; stored entailment is not an independently re-established judgment.

The loader checks exact statement identity plus hashes of binding, saved view, claim/corpus/source Markdown, checker policy files, corpus/source directory inventories and the adapter itself. External input snapshots and the explicitly configured originals must both match. Changed, malformed, duplicate, unavailable or unbound inputs never receive a positive badge. Changing any part of a bound view conservatively requires export again. Provider paths and snapshots stay local, are ignored by Git and cannot be fetched from the page server. Results are local records, not cryptographically attested proof against an operator manually editing them.

The inspected Caramel checks read the passage material stored in `S-*.md`. They do not freshly retrieve linked PDFs/web pages or watch a remote source URL for changes. Missing provider/binding leaves ordinary research usable. No checks run on browser refresh.

Verification used actual `F-same70-001` from Caramel's existing MCU demo: current eligibility failed despite stored `verified`; revision B was excluded from its declared revision-A scope. A disposable stage-view project displayed the claim, exclusion, failures and support passage. This verifies the adapter behavior, not the hardware claim's truth or a new independent review.

## 5. Evidence and boundaries of the prior investigation

Local sources inspected:

- Caramel `README.md`; `docs/how-it-works.md` (older P1–P3 overview).
- `specs/current-decisions.md`, especially the 2026-07-07 open-core and integration directions.
- `specs/EXECUTION-TRACKER.md` §G; its staged Jacquard splice and demand-driven core graduation.
- Core modules named in §3, including the actual route, eligibility, scope and citation-gate code paths.
- MCU manifest/findings/sources and the existing T1 knowledge report.
- Demo-specific `scicode_flagship/infra/build_apply.py`, `validate_grounding.py`, and `loop_adapters.py`, plus the location of requirement-trigger/apply-pass modules.
- Itinerary `MODEL.md`, `actions.py`, `serve.py`, `actions-ui.js`, and `prompts/view-composer.md`.

The probes were read-only local calls to corpus loading, propagation, eligibility, routing and rendering. They did not alter Caramel, run research, call a subject model, execute counted benchmarks or validate every demo/worktree. Counts are a snapshot of the checked checkout on the stated date. These historical probes preceded the research-only adapter described above.

**The decisive boundary:** Caramel can make the grounds and limitations of a research claim inspectable. Itinerary visualizes that assessment at the relevant research statement. Whether those grounds are sufficient and applicable remains visible; the rest of the pipeline keeps its existing workflow.

Current competitor review: [CARAMEL-COMPETITORS.md](CARAMEL-COMPETITORS.md). This comparison proposes trials; it does not establish a better replacement or change the provider.
