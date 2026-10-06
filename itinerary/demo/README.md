# Demo project (fake) — "Pantry Pal"

A small, **made-up** target project frozen in the middle of the pipeline, used to develop and
screenshot the itinerary page. Nothing here is real research; links and versions are illustrative.

State: ground rules → idea → details (4 assumptions answered) → architecture chosen at Gate B (ADR-001,
three technology research files) → specs → milestones → skeleton → slice plan; piece **S01 is done**
(knowledge, tests, reviews, handoff), piece **S02 is being built** (the builder agent is running).

View it: from the repository root run `python itinerary/serve.py` and open
<http://localhost:8765/itinerary/?state=demo/state.json>. The demo state is evaluated at a fixed clock
(`demo-clock.txt`) so the "running" agent stays running in screenshots.

File dates come from `file-times.json` (not from git or checkout mtimes, which belong to the pipeline
repository and would contradict the story), so every helper run lands on the right step.
