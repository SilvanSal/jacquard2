# Mapping agent prompt

You are mapping the product UI workflows into the UX Intelligence Map.

For each support-doc workflow:

1. Extract user goal, entities, UI labels, and step sequence.
2. Open the corresponding app page in the requested capture profile.
3. Capture screenshot, accessibility tree, DOM snapshot, computed layout, computed style subset, console logs, and network metadata.
4. Identify semantic regions, UI elements, actions, states, and source components.
5. Execute the workflow step-by-step.
6. Compare docs vs app vs code.
7. Create page_map, layout_map, screenshot_map, dom_css_component_map, ui_element, ui_action, page_state, workflow_map, and verification_assertion records.
8. Mark uncertainty explicitly.
9. Do not invent conventions. Only propose conventions for human review.
