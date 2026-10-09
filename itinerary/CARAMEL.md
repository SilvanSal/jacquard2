# Itinerary × Caramel — domain-claim assessment

_2026-10-09. Conditional design, not an implemented integration or authorization to modify Caramel. Updated after the owner's clarification: retain Caramel only for assessing underlying domain claims, and build it only when a concrete task needs it. Based on the local `../../caramel/project/` checkout; older overview documents describe only P1–P3, while the checked code also contains scope, packet, report and gap-loop capabilities._

## 1. Recommendation and the reason for it

**Keep Caramel for assessing the underlying domain claims on which the software relies. Build an integration only when a real task demonstrates that need.** This replaces the earlier broad recommendation for a general knowledge/warrant layer. Ordinary file references, imports, requirement-to-test links, decisions, context selection and progress belong to Itinerary's own model. Architectural compatibility alone does not justify another subsystem. The full software-understanding and intent-steering ambition and manual selection remain intact.

The useful distinction is between “the code follows this requirement” and “the requirement rests on a sound, applicable domain claim.” A calculation can faithfully implement a formula whose assumptions do not hold for the intended inputs; a driver can follow an erratum for a different hardware revision. Itinerary reveals the recorded dependency. Caramel can help assess the claim's grounds, conditions and unresolved assumptions. Neither a citation nor a deterministic gate proves semantic truth by itself.

There is no reason to add Caramel to the Pantry Pal demo merely because it contains a knowledge file. A person's preference is intent, not a domain assertion requiring verification. Integration starts from a concrete claim and task conditions that ordinary references cannot adequately assess.

The two projects have complementary responsibilities:

- **Itinerary:** what is happening, what the software does, what depends on what, what the person intends, and what changed.
- **Caramel:** which domain claims the work relies on, where their support comes from, what checks currently license their use, where they apply, and which assumptions or knowledge gaps remain.
- **Jacquard / the normal agent session:** carries an authorized request into work, runs gates and reviews, and produces an outcome.

The combined interaction can answer: **“I want to change this behaviour. What rules and decisions govern it, why should I rely on them here, what becomes affected, and what was actually checked afterward?”** This makes the knowledge layer useful across the existing layers A–C, rather than a detached future knowledge browser.

The sections below preserve the source investigation and a conditional design for that specific domain role. They are not a build queue. The checked Caramel routing path and eligibility gate disagree on real demo data (§3); importing stored `verified` labels would make Itinerary's trust problem worse.

## 2. What the combination can do

Every row applies only when a selected software element depends on an explicitly bound domain claim. It is not a proposal to put all project evidence, decisions or dependencies into Caramel. **Simple surface, depth on demand:** expose the domain basis from the relevant element's details/lens; no permanent Caramel panel or global trust colour. With no domain binding, the normal interface stays as it is.

| Itinerary capability | Caramel contribution | Necessary qualification |
|---|---|---|
| Document lens | A requirement or symbol can lead to a claim, its supporting passage, derivations, applicability decision and verification record. | A recorded link establishes provenance; it does not prove the implementation honours the claim. |
| Brief | Attach the selected task's eligible claims, applicable procedures, constraints, explicit assumptions and gaps as a reproducible packet. | Seed selection and applicability still require judgment; a routed closure is not a complete domain model. |
| Likely missing | Separate nearby context from declared missing knowledge, incomplete coverage and required supporting evidence. | Caramel cannot infer every absent requirement from arbitrary code. Unassessed coverage stays unassessed. |
| Change intent / impact preview | Follow support changes into dependent findings and declared code/test links; compare predicted impact with the resulting diff and checks. | Show declared and discovered impact separately. Missing links are a coverage limitation, not evidence of no impact. |
| Problem-scoped software views | Annotate a relevant calculation, transition or interaction with the constraint it implements and the evidence for that constraint. | Runtime sequence and state-machine edges still need code facts/traces; Caramel does not extract those for Itinerary. |
| Handoff / outcome | Show which claims were used, withheld or flagged, why a gate passed/failed, and what the review tested. | A cite-or-flag pass establishes declared citation coverage, not semantic correctness of the whole product. |

A substantial opportunity is **change impact over evidence**, not only over files. An amended rule can invalidate a finding's support, then identify a checker, test or component whose declared basis needs review. The code can remain syntactically unchanged while its justification has become invalid. That is information a process-progress view alone cannot supply.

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

These are prerequisites if a concrete domain task warrants integration. They do not themselves create an Itinerary task to repair Caramel. Do not weaken a gate or silently rewrite a corpus's status/confidence. Preserve discrepancies for reviewed work in Caramel's own project.

## 4. The architecture: separate ownership, one inspectable projection

```mermaid
flowchart LR
    R[Project files and code facts] --> I[Itinerary base model]
    K[Claims, sources and task manifests] --> C[Caramel checks and routing]
    C --> X[Versioned local snapshot]
    X --> I
    I --> V[Map, lens and software views]
    V --> B[Selected context and Brief preview]
    B --> A[Normal agent session]
    A --> G[Tests, reviews and knowledge gates]
    G --> O[Outcome and support changes]
    O --> I
```

Three integration approaches were considered:

| Approach | Benefit | Cost / weakness | Assessment |
|---|---|---|---|
| Import Caramel throughout the Itinerary builder/server | Direct access to rich objects | Couples Itinerary's standard-library setup, runtime version and release cycle to proprietary provider code | Avoid as the engine boundary. |
| Read only generated packet/report Markdown | Easy way to expose existing work | Loses typed meaning; can reuse stale output; parsing prose for trust states is fragile | Useful as a readable artifact, insufficient as the authority contract. |
| Optional provider adapter emitting a versioned JSON snapshot | Keeps provider logic separate, preserves diagnostics and enables caching and capability negotiation | Requires an export/compile contract | **Recommended.** |

The adapter runs in Caramel's own installed environment. Itinerary consumes ordinary JSON with no Caramel imports in its default engine. Use a subprocess argument array and a bounded read-only request; do not interpolate shell text or accept an executable path from a browser action. Today the CLI has Markdown/report/verdict/gap outputs, but no unified typed export endpoint. The proposed export is new work, not an existing command.

By default, corpora and manifests belong to the target project. A shared corpus can be configured as an explicit read root with its own identity and version; this must not broaden the local HTTP server's static file root. Private corpus content stays private to the configured project/session. This also respects Caramel's recorded open-core split: preserve the optional integration contract in Itinerary and keep Caramel implementation and corpora separately distributed.

## 5. The model boundary

### Keep distinct kinds of knowledge distinct

There are four connected but different structures:

1. Process flow: steps, runs, gates and pieces.
2. Software structure/behaviour: files, symbols, calls, routes, entities and tests.
3. Support: claims, sources/passages, derivations, contradictions and supersession.
4. Task applicability: which claims apply to a specific task and why; assessed coverage and residual assumptions.

Join them through explicit links. Do not reinterpret a process arrow as a dependency, a textual mention as an implementation link, or a citation as proof of behaviour.

**Lifecycle and warrant are independent axes.** A completed implementation may rely on a disputed claim. A verified claim may be inapplicable to the selected task. Imported findings should normally have lifecycle `state: null`; their declared status, computed eligibility, invalidated support, verification provenance and task applicability belong in separate metadata/assessment objects. Keep the existing lifecycle vocabulary and visual language.

### Stable identities and evidence

- Namespace every provider identity from the first import, e.g. `finding:caramel/<corpus-id>/F-001`. Do not add a namespace only after a collision: that would break saved selections when a second corpus appears.
- Give corpus identity an explicit stable key. Repository location, source URL, filename and local short ID are attributes, not interchangeable identities.
- Preserve source editions and passage locators. Two sources with the same URL can have different text, versions and validity.
- Preserve relation meaning/direction: `supported_by` (finding → passage), `derived_from` (finding → finding), `implemented_by` (finding → symbol), `supersedes_source` (finding → passage), and `contradicts` with its recorded disposition. Generic “draws on” wording is inadequate for these relations.
- Every projected declaration cites its actual metadata path, field/line and snippet. A support edge additionally carries its passage locator and hash; an applicability edge cites its manifest binding and reason.
- Imported contradictions are recorded assessments, not contradictions independently discovered by Itinerary. Derived dirty/eligibility assessments cite the input records, check IDs and provider version that produced them.
- Do not create an evidenced code edge when the declared symbol cannot be resolved. Preserve it as a missing target with a diagnostic.

The current model needs a versioned extension for typed provider metadata and assessments. Unknown kinds already have a generic fallback, but new metadata, relation semantics and references require validation. Keep inferred view-composer interpretations outside the deterministic base model; a person/agent's hypothesis is not promoted by rendering it.

### Proposed provider response

Use a typed response with these groups, rather than parsing terminal prose:

- `schema_version`, provider version/code fingerprint and capability list.
- Stable corpus/task identities, selection-to-manifest mapping and task scope.
- A content fingerprint of findings, source passages, manifest/bindings, relevant code/declared symbols and policy configuration.
- Typed elements/relations with original evidence locations.
- Per-finding declared status, validation errors/warnings, eligibility checklist, dirty reasons and verification provenance.
- Routing classifications: included, flagged/withheld, adjacent, scope-excluded and unresolved, each with reasons.
- Coverage declaration, who/what adjudicated it, coverage note and explicit gap records. Preserve `unassessed`; “complete” describes the declared assessment for this task, not universal completeness.
- Structured delivery blocks with required dependencies, qualifications and evidence references; packet/report representations and their hashes.
- Explicit gate/results references tied to the relevant inputs. A gate result for another code revision is historical, not current.

A failing provider/schema/validation pass produces an unavailable or needs-review assessment. A previous snapshot can remain inspectable as history, but its positive assessments must not silently remain current.

## 6. Brief composition and delivery

The person keeps selecting elements and choosing Ask, Brief, Comment or Change. The adapter enriches that workflow when a selection has explicit knowledge bindings.

1. Resolve selected elements to a **task-local manifest**, preserving feature/piece identity. A stage alone does not uniquely identify the task.
2. Obtain seeds from explicit bindings and selected findings. Additional candidates may be proposed and explained; the system does not silently label all neighbouring claims applicable.
3. Validate, assess applicability and route under the same scope. Report absent dimensions and unresolved bindings.
4. Present separate groups: selected context, eligible applicable knowledge, necessary support, warnings/assumptions, declared gaps and optional related candidates. Show why required support accompanies a selected claim.
5. Compose a packet that keeps each claim with its conditions, validity, caveats and evidence. A first-40-lines file excerpt is insufficient for a structured finding.
6. Freeze the final submission and its input/content hashes. Validate again at use time; changed inputs invalidate the earlier assessment rather than silently rewriting an approved submission.

Transport must respect [REVIEW.md R3](REVIEW.md#r3-make-preview-and-delivery-a-reliable-contract). The measured packet is too large for the current hook budget. Fit whole packets before final preview, defer them intact across turns, or deliver a frozen project-confined artifact plus its hash and a required read acknowledgement. If artifact delivery is used, distinguish the exact inline handoff from the file the agent must read. Never claim that rendering a path ensures the file was read.

Essential qualifications and gap warnings are not optional trimming material. If the transport cannot carry a complete claim block, visibly defer that block or mark knowledge context unavailable. Keep the person's request intact. Preserve action ID, submitted payload and receipt state, so a model response or retry can be reconciled with a particular Brief.

## 7. Change, investigation and the gap loop

### Change impact

For a selected rule or source change, show two distinct outputs:

- **Known support impact:** dependent findings from recorded justification edges; declared symbols/tests whose support needs rechecking.
- **Possible implementation impact:** code-extracted links and labelled investigation hypotheses, with explicit coverage limits.

A source hash change or retraction invalidates support. An arbitrary file's later timestamp creates a review suggestion. They deserve different labels. Do not propagate invalidity indiscriminately over `reads`, `contains`, `flow` or every mention.

After the normal agent session applies the authorized delta, show the actual changed files/symbols, regenerated support assessments, test/review outcomes and unresolved assumptions. Keep the earlier basis as history. A passing citation check is reported in its own terms; semantic conformity needs appropriate tests, review or domain-specific validators.

### Decisions and empirical claims

A person choosing “keep discarded-item history for 90 days” is expressing intent. Record it as an accepted decision with provenance; do not require it to masquerade as an empirically verified claim. A statement about a framework limitation or an external rule needs supporting evidence and applicability assessment. An expert attestation records who asserted what; it is not independent proof merely because the answer was captured.

Likewise, Comment writes feedback, not automatically a finding. A proposed knowledge extraction starts as a draft, with its source and review requirements intact. Promotion and applicability are explicit assessments; the extracting agent cannot silently certify its own interpretation.

### Gap resolution

Use Caramel's coverage notes and gap specifications to show what is missing. Expose the existing bounded-loop results (`fixpoint`, `stalled`, `budget_exhausted`) with their unresolved gaps. A fixpoint does not prove completeness.

“Ask the person” and “research this gap” can route through the existing action primitive and normal authorized agent session. The page's polling/building only reads and checks local artifacts. It never starts an LLM, research run or paid provider call on its own. Keep the chosen scope, sources, budget and resulting drafts inspectable.

The trigger-rule / apply-pass work can eventually improve requirement discovery and delivery. Import it behind declared provider capabilities after it becomes a supported contract. Do not advertise the demo's domain-specific validators as general software verification.

## 8. Conditional sequence — only after a demonstrated domain need

**Ask/Brief comes first; its saved UI is now completed (see [CONTINUE.md](CONTINUE.md)). Reliable handoff and task-relevant context follow, before Comment, Change and product views.** Caramel is not next merely because it was discussed. A real domain investigation may pull it forward: record the claim, task conditions and uncertainty; try the existing lens/Brief; identify what those cannot carry or assess. Build only the provider boundary required to close that demonstrated gap.

If that trigger is met, the following dependency sequence applies; it does not reduce Itinerary's product goal:

1. **Unify Caramel's assessment boundary.** Strict loading, unresolved-ID diagnostics, validation plus eligibility, invalidity propagation, and one task envelope shared by route and citation gate. Resolve corpus/core mismatches through Caramel's own reviewed work.
2. **Specify and implement the provider export.** Version/capability negotiation, typed diagnostics, immutable input fingerprints, source evidence locations and deterministic JSON output. Keep the default Itinerary install independent of Caramel.
3. **Project knowledge into the model/lens.** Stable corpus-scoped IDs, typed relations, separate warrant/lifecycle/applicability axes, source passage inspection and useful reasons.
4. **Connect selection and Brief.** Task-local binding, explicit recommended context, complete claim blocks, transport planning, exact final previews and receipt history.
5. **Connect Change and outcomes.** Support impact before changes, actual implementation/support results afterward, and knowledge-aware gates alongside tests/reviews.
6. **Connect software views and gap resolution.** Cite applicable rules at relevant code facts, trace an investigation through the shared model, and incorporate supported requirement-discovery/apply-pass capabilities.

These steps line up with Caramel's recorded Jacquard splice direction (research → findings; coder context → warranted delivery; gates/review → cited outcomes). Itinerary can supply the common inspection and steering surface without duplicating the provider's rules.

## 9. Acceptance cases for the integration

- A stored `verified` finding with a failing current gate is withheld and its precise failure remains inspectable; invalid support propagates to derived findings.
- A claim true for device revision A is excluded from a revision-B packet **and** from revision-B citation coverage. Generic unevaluated conditions remain visible.
- Duplicate IDs in one corpus are errors; the same local ID in two named corpora remains distinct. Missing seeds/parents/symbols produce diagnostics.
- An incomplete or unassessed manifest cannot appear as complete because the loop stopped or the selected graph has no neighbours.
- A selected active piece retrieves its explicit applicable knowledge rather than another piece's equally connected material. The person retains control of optional additions.
- Hash changes between preview and use invalidate the assessment. A final delivered body matches its preview/hash, with no clipped claim qualifications.
- A completed step can simultaneously show invalidated support. Lifecycle appearance never supplies a trust verdict.
- A changed source leads to supported impact links with coverage limits; an unlinked component is not asserted unaffected.
- A citation-only gate pass is not displayed as a semantic implementation pass. Gate scope and code/input fingerprint are visible.
- A missing or unavailable Caramel provider leaves ordinary Itinerary navigation/actions usable while clearly marking knowledge assessment unavailable.
- Every research/answer/change remains attached to an explicit action in the normal session; polling causes no autonomous agent or network activity.

## 10. Evidence and boundaries of this assessment

Local sources inspected:

- Caramel `README.md`; `docs/how-it-works.md` (older P1–P3 overview).
- `specs/current-decisions.md`, especially the 2026-07-07 open-core and integration directions.
- `specs/EXECUTION-TRACKER.md` §G; its staged Jacquard splice and demand-driven core graduation.
- Core modules named in §3, including the actual route, eligibility, scope and citation-gate code paths.
- MCU manifest/findings/sources and the existing T1 knowledge report.
- Demo-specific `scicode_flagship/infra/build_apply.py`, `validate_grounding.py`, and `loop_adapters.py`, plus the location of requirement-trigger/apply-pass modules.
- Itinerary `MODEL.md`, `actions.py`, `serve.py`, `actions-ui.js`, and `prompts/view-composer.md`.

The probes were read-only local calls to corpus loading, propagation, eligibility, routing and rendering. They did not alter Caramel, run research, call a subject model, execute counted benchmarks or validate every demo/worktree. Counts are a snapshot of the checked checkout on the stated date. No integration code has been shipped by this assessment.

**The decisive boundary:** Caramel can make the grounds and limitations of a claim inspectable. Itinerary can connect them to the person's intent and the software's observed structure. The remaining judgment—whether the grounds are semantically sound, sufficient and applicable—must stay visible rather than being hidden behind a green node.
