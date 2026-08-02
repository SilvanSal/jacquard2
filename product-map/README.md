# UX Intelligence Map v0.3

A linked schema system for helping coding agents generate frontend UI that matches the product's real workflows and ergonomics, and for helping QA agents verify changes in a real browser before release.

> ## Role in jacquard_sober
>
> This is the **product / functionality context** dimension of jacquard_sober's Stage 01
> (Ingest Context) — the third dimension alongside code (`context-map.md`) and domain/business
> (`domain-context.md`). When the scope assessment marks `product: needed`, the `product-mapper`
> agent (`agents/product-mapper.md`) runs the **mapping phase** below against the target product's
> docs + running app, producing structured records plus a distilled `specs/product-map.md`. Its
> **pattern rules** and **verification assertions** then flow downstream: the `spec-author`
> (Stage 03) cites approved patterns and turns assertions into `eval-spec.md` UI criteria, and the
> `browser-verifier` (end-of-feature UI verification) runs the QA phase and emits an
> `ergonomic_diff` gated by `qa/release_gate.yaml`.
>
> ### Parameterizing it for a product (nothing here is product-specific)
> Every value in `schemas/` is a **generic placeholder**. Point it at a real product by filling
> exactly three records — the operator does this once, or the `product-mapper` drafts them from
> `constitution.md` § "Target context":
> - `schemas/01_product_ontology.schema.yaml` — the product's id/name, entities, page types, roles.
> - `schemas/03_mapping_job.schema.yaml` — the docs base URL, app base URL, and app repo to map.
> - `schemas/16_test_environment_profile.schema.yaml` — the staging URL + seeded test roles for QA.
>
> If the operator already has a product map (their own tool's output), drop it in `input/product/`
> and the `product-mapper` ingests/normalizes it instead of crawling from scratch.

The system separates three layers:

1. **Raw evidence**: screenshots, DOM snapshots, accessibility trees, computed CSS/layout, browser traces, console/network metadata.
2. **Extracted structure**: docs, pages, regions, elements, actions, states, workflows, code/component mappings.
3. **Approved conventions**: reusable ergonomic pattern rules and verification assertions that agents are allowed or required to follow.

Coding agents should primarily follow approved conventions, use extracted structure for placement and component decisions, and inspect raw evidence only when visual/layout-sensitive changes require it.

## Included schema modules

- `schemas/00_core_object_model.yaml`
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
- `schemas/21_global_ux_contract.yaml`

## Recommended pipeline

```text
1. Crawl docs.example.com
   → doc_source records
   → workflow candidates

2. Discover app routes and pages
   → page_map drafts

3. Open each corresponding page in controlled capture profiles
   → layout_map
   → screenshot_map
   → dom_css_component_map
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
   → approved pattern rules
   → approved workflow maps

8. During feature creation
   → retrieve generation_context_packet
   → coding agent plans placement and implementation
   → coding agent writes code

9. During QA
   → qa_run opens isolated staging
   → runs impacted workflows
   → inspects DOM/layout/screenshots/console/network
   → outputs ergonomic_diff
   → release gate says pass/fail/needs human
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
