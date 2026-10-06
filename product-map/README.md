# UX Intelligence Map v0.3

A linked schema system for helping coding agents generate frontend UI that matches the product's real workflows and ergonomics, and for helping QA agents verify changes in a real browser before release.

## What is mechanically enforced vs. agent-driven

Be precise about which rules are *checked by code* and which are *conventions agents follow*. Code checks **shape and logic, not truth**: a well-formed record can still describe the product wrongly.

| Concern | Enforcement | How / limits |
|---|---|---|
| Record shape / enums / required fields | **Mechanical** | `schemas/*.schema.yaml` are formal JSON Schema (draft 2020-12); `validate-map.py` validates every `*.yaml`/`*.yml` record. It does not check that the content is *true*. |
| Pattern approval before agent use | **Mechanical, human-gated** | An id is approved only if it is in the **human approval ledger** `specs/product-map/approvals.yaml` (schema `22`). Recorded only by the main-thread orchestrator after the operator approves in chat; a hook denies subagent writes to that path. `validate-map.py --check-approval <packet>` fails on any cited id missing from the ledger, and errors on a record that claims `approved`/`human_reviewed` itself (plain validation WARNs). The `status` string in a record is never approval. Limit: the validator cannot tell who wrote the ledger; that protection is the hook (it must cover every write path, including Bash). |
| Release gate (Ready / Needs Human / Blocked) | **Mechanical, deterministic inputs only** | `validate-map.py --gate <qa-run.yaml> [ergonomic-diff.yaml]`. Blocked/Ready come only from evidenced deterministic results (assertion pass/fail, axe, visual-snapshot diffs, console/network, required workflows executed). LLM-judged findings (ergonomic diff, unevidenced results, stated verdicts) are advisory: they can only raise Needs Human Review. Limit: it cannot prove the recorded results/evidence refs are honest. Spec: `qa/release_gate.yaml`. |
| Referential closure of a record set | **Mechanical (opt-in)** | `validate-map.py --strict-refs` turns dangling id references into errors. |
| Retrieval / ranking, lean-core selection, `product-map.md` size budget | **Agent-driven** | `retrieval/retrieval_policy.yaml` and the mapping prompt are policies the agents apply; there is no scorer, index or line-count check in this bundle. |
| Freshness / staleness | **Agent-driven** | `governance/privacy_and_staleness_policy.yaml` states the rules; agents honor them. |

Run the full self-test (validates all schemas + the bundled example instances):

```bash
python3 validate-map.py     # use `python` where python3 is a Store stub (Windows)
```

> ## Role in jacquard_sober
>
> This is the **product / functionality context** dimension of jacquard_sober's Stage 01
> (Ingest Context) — the third dimension alongside code (`context-map.md`) and domain/business
> (`domain-context.md`). When the scope assessment marks `product: reference-product`, the `product-mapper`
> agent (`agents/product-mapper.md`) runs the **mapping phase** below against the reference product's
> docs + running app, producing structured records plus a distilled `specs/product-map.md`. Its
> **pattern rules** and **verification assertions** then flow downstream: the `spec-author`
> (Stage 03) cites approved patterns and turns assertions into `eval-spec.md` UI criteria, and the
> `browser-verifier` (end-of-feature UI verification) runs the QA phase and emits a `qa_run` +
> `ergonomic_diff` (YAML) gated by `qa/release_gate.yaml`; the ergonomic diff is advisory only.
>
> ### Parameterizing it for a product (the schemas are generic; the records are yours)
> `schemas/` holds **generic definitions** — no product data. A real product is described by
> **records** (instances that validate against those schemas). The `examples/` directory is one
> worked, illustrative slice (a task-management product); a real run writes its own records into
> `specs/product-map/**`. To point the map at a real product, the operator (once) or the
> `product-mapper` (drafted from `constitution.md` § "Target context") fills at least three records:
> - a `product_ontology` record — the product's id/name, entities, page types, roles.
> - a `mapping_job` record — the docs base URL, app base URL, and app repo to map.
> - a `test_environment_profile` record — the staging URL + seeded test roles for QA.
>
> **Lean core by default.** Fill only what the change needs: setup = those three; content =
> `page_map`, `page_state`, `ui_element`, `ui_action`, `workflow_map`, `pattern_rule`,
> `verification_assertion`. Fill the heavy evidence types (`layout_map`, `screenshot_map`,
> `dom_css_component_map`, `docs_app_code_alignment`, `global_ux_contract`,
> `generation_context_packet`) only when the change is layout/visual-sensitive or the operator asks.
> Prefer component info from code (component library, Storybook, design tokens) and observe pages
> on demand via accessibility snapshots over storing raw DOM/screenshots.
>
> **Retrieval.** Agents fetch records by id on demand and never load the whole map.
> `specs/product-map.md` has a ~150-line budget: pointers plus the few approved patterns and
> assertions the change touches.
>
> **Approval.** Agents write patterns as `proposed`. After the operator approves in chat, the
> orchestrator appends `{object_id, approved_by, approved_at, note}` to
> `specs/product-map/approvals.yaml` (see `examples/approvals.yaml`). Subagents never write it.
>
> Validate them with `python3 validate-map.py --records specs/product-map` (the ledger is picked up from that dir, or pass `--approvals FILE`). If the operator already
> has a product map (their own tool's output), drop it in `input/product/` and the `product-mapper`
> ingests/normalizes it instead of crawling from scratch.

The system separates three layers:

1. **Raw evidence**: screenshots, DOM snapshots, accessibility trees, computed CSS/layout, browser traces, console/network metadata.
2. **Extracted structure**: docs, pages, regions, elements, actions, states, workflows, code/component mappings.
3. **Approved conventions**: reusable ergonomic pattern rules and verification assertions that agents are allowed or required to follow.

Coding agents should primarily follow approved conventions, use extracted structure for placement and component decisions, and inspect raw evidence only when visual/layout-sensitive changes require it.

## Included schema modules

Each `NN_*.schema.yaml` is a formal JSON Schema validating one record type. `00` is the
object-type **registry** (the authoritative list of the 21 types), not a per-record schema.
`22` is an ancillary schema (the approval ledger), not a record type.

- `schemas/00_core_object_model.yaml`  *(registry)*
- `schemas/01_product_ontology.schema.yaml`
- `schemas/02_capture_profile.schema.yaml`
- `schemas/03_mapping_job.schema.yaml`
- `schemas/04_doc_source.schema.yaml`
- `schemas/05_page_map.schema.yaml`
- `schemas/06_layout_map.schema.yaml`
- `schemas/07_screenshot_map.schema.yaml`
- `schemas/08_dom_css_component_map.schema.yaml`
- `schemas/09_ui_element.schema.yaml`
- `schemas/10_ui_action.schema.yaml`
- `schemas/11_page_state.schema.yaml`
- `schemas/12_workflow_map.schema.yaml`
- `schemas/13_pattern_rule.schema.yaml`
- `schemas/14_docs_app_code_alignment.schema.yaml`
- `schemas/15_verification_assertion.schema.yaml`
- `schemas/16_test_environment_profile.schema.yaml`
- `schemas/17_qa_run.schema.yaml`
- `schemas/18_generation_context_packet.schema.yaml`
- `schemas/19_ergonomic_diff.schema.yaml`
- `schemas/20_governance_record.schema.yaml`
- `schemas/21_global_ux_contract.schema.yaml`
- `schemas/22_approval_ledger.schema.yaml`  *(ancillary: human approval ledger)*

## Recommended pipeline

```text
1. Crawl docs.example.com
   → doc_source records
   → workflow candidates

2. Discover app routes and pages
   → page_map drafts

3. Open each corresponding page in controlled capture profiles
   → (layout/visual-sensitive changes only: layout_map, screenshot_map, dom_css_component_map)
   → ui_element records
   → ui_action records
   → page_state records

4. Execute workflows from docs
   → workflow_map records
   → verification_assertions

5. Inspect codebase
   → route/component/style/test source mapping

6. Compare docs ↔ app ↔ code
   → alignment records
   → mismatch tickets

7. Human product/design/engineering review
   → operator approves in chat; orchestrator records it in approvals.yaml
   → approved pattern rules / workflow maps

8. During feature creation
   → retrieve generation_context_packet
   → coding agent plans placement and implementation
   → coding agent writes code

9. During QA
   → qa_run opens isolated staging
   → runs impacted workflows
   → inspects DOM/layout/screenshots/console/network
   → outputs ergonomic_diff
   → release gate (deterministic results only) says ready/blocked/needs human
```

## Agent rule

Coding agents may not directly invent UI placement.

They must:

1. Identify target entity/action/page type.
2. Retrieve relevant workflow and page maps.
3. Retrieve applicable pattern rules.
4. Propose placement and cite the pattern.
5. Implement using mapped components.
6. Run QA against verification assertions.
7. Produce an ergonomic diff.
