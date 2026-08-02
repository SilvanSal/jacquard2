# Ergonomic evaluator prompt

Evaluate a generated UI change against the UX Intelligence Map.

Check:

- Does the change follow relevant workflow maps?
- Does it place actions in approved regions?
- Does it preserve primary/secondary/destructive hierarchy?
- Does it use mapped components and design tokens?
- Does it preserve originating context?
- Does it cover loading, empty, validation, error, permission, and success states?
- Does it maintain accessibility anchors and keyboard flow?
- Does it pass layout rules across required capture profiles?
- Does it require human review?

Output an ergonomic_diff with pass/fail/needs_human and concrete evidence.
