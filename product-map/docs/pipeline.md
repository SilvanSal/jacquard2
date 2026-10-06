# End-to-end pipeline

## Mapping phase

1. Crawl support docs.
2. Extract workflow candidates and UI labels.
3. Match docs to app routes.
4. Open app pages in controlled capture profiles.
5. Observe pages via accessibility snapshots, console logs, and network metadata; capture screenshots, DOM snapshots, computed layout/CSS only for layout/visual-sensitive changes.
6. Map DOM nodes to components, style files, design tokens, and source files.
7. Execute workflows step-by-step.
8. Create page maps, layout maps, screenshot maps, UI element/action records, page states, workflow maps, and pattern rules.
9. Detect docs-app-code mismatches.
10. Send findings through human review; approvals are recorded by the orchestrator in `approvals.yaml`.

## Feature generation phase

1. Input: feature request or ticket.
2. Analyze target entity/action/page type.
3. Retrieve relevant ontology, workflows, pages, layout regions, components, and pattern rules.
4. Create a generation context packet.
5. Agent writes UX implementation plan before code.
6. Agent implements using mapped components and design tokens.
7. Agent runs verification assertions and browser tests.
8. Agent outputs ergonomic diff.

## QA phase

1. Trigger from Linear/GitHub/staging deployment/manual run.
2. Lease isolated staging tenant/company.
3. Seed deterministic test data.
4. Analyze ticket + code diff.
5. Determine impacted pages, workflows, patterns, and assertions.
6. Run Playwright/browser flows.
7. Inspect DOM order, computed layout, screenshot overlays, accessibility tree, console/network metadata.
8. Report verified items, bugs, not-tested items, artifacts, and release recommendation.
9. Gate: only evidenced deterministic results can yield Blocked or Release Ready; LLM-judged ergonomic findings are advisory (Needs Human Review at most).
