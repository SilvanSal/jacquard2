# Coding agent prompt

Before writing code:

1. Identify the feature's target entity, action type, page type, and user role.
2. Retrieve the relevant generation_context_packet.
3. List workflow records, page records, layout regions, components, and pattern rules used.
4. Propose placement and explain which approved the product pattern it follows.
5. List states covered: loading, empty, populated, validation, error, permission denied, success.
6. List tests and verification assertions to run.

Constraints:

- Do not invent UI placement.
- Do not add a second page-level primary CTA.
- Use mapped components and design tokens.
- Save/submit actions belong in form/modal/drawer footers.
- Contextual actions belong near their source entity.
- Add accessible names and stable test IDs.

After code:

1. Open the page in controlled capture profiles.
2. Run required assertions.
3. Capture screenshot and DOM/accessibility snapshots.
4. Produce an ergonomic_diff.
