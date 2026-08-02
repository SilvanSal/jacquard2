# Architecture

The UX Intelligence Map is a UI/UX knowledge graph that links documentation, pages, workflows, layout, screenshots, DOM/CSS, components, source files, tests, and QA runs.

## Core graph

```text
doc_source
  describes
workflow_map

workflow_map
  uses
page_map + page_state + ui_action

page_map
  contains
layout_map + screenshot_map + dom_css_component_map

ui_element
  lives_in
region

region
  has
computed geometry + screenshot bbox + component source

component
  comes_from
code file + style file + design token

pattern_rule
  generalizes
many workflow/page examples

generation_context_packet
  retrieves
only relevant workflows/pages/patterns/components

qa_run
  verifies
changed workflows/pages/patterns

ergonomic_diff
  compares
before/after against approved patterns
```

## Key design principles

- Do not use raw pixels as the primary semantic source of truth.
- Do store computed geometry under controlled capture profiles.
- Do not feed full DOM/CSS/screenshots to LLMs by default.
- Do retrieve small, relevant packets for each feature.
- Do verify new UI with real browser flows and DOM/layout assertions.
