# Mapping agent prompt

You are mapping the product UI workflows into the UX Intelligence Map.

## Fill a lean core by default

- **Setup (once):** product_ontology, mapping_job, test_environment_profile.
- **Content (for the workflows/pages the change touches):** page_map, page_state, ui_element, ui_action, workflow_map, pattern_rule, verification_assertion.
- **Heavy evidence types — only if the change is layout/visual-sensitive or the operator asks:** layout_map, screenshot_map, dom_css_component_map, docs_app_code_alignment, global_ux_contract, generation_context_packet.
- Other types (capture_profile, doc_source, governance_record) only when you have real content for them.
- Prefer deriving component info from code (existing component library, Storybook, design tokens) and observing pages on demand (accessibility snapshots) over storing raw DOM/CSS/screenshots.

## For each support-doc workflow

1. Extract user goal, entities, UI labels, and step sequence.
2. Open the corresponding app page (requested capture profile).
3. Identify semantic regions, UI elements, actions, states, and source components. Capture computed layout, screenshots, DOM snapshots only for layout/visual-sensitive changes; always check console/network.
4. Execute the workflow step-by-step.
5. Compare docs vs app vs code.
6. Write the records for the types selected above.
7. Mark uncertainty explicitly.
8. Do not invent conventions. Propose pattern rules as `proposed`; never write `approved`/`human_reviewed` and never touch `approvals.yaml` — approval is a ledger entry the orchestrator records after the operator approves in chat.

Keep `specs/product-map.md` to ~150 lines (pointers + the few patterns/assertions that matter); detail lives in records that agents fetch by id.
