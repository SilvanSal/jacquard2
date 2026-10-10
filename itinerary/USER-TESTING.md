# Manual user checks

The current test server is at <http://127.0.0.1:8780/itinerary/>; substitute port 8780 in the example links below to use it.

Start another local viewer with `python itinerary/serve.py --testing` (`--testing` shows the bottom-right
**Feedback** panel for testing notes; without it the panel and the `/__feedback` route are off), then open
<http://localhost:8765/itinerary/>. These workflows check the current local demo; they are not claims that a
provider-driven build, first-time comprehension study, or end-to-end Claude handoff has succeeded.

- **Find your way around.** Ask someone unfamiliar with the page to locate the current phase and next step, open
  a file's evidence, switch List/Graph, change the map layout, and return to the overview. Repeat at a wide desktop
  size and a narrow phone-sized pane. Ask what they think each status means; record where labels or controls need
  explanation instead of coaching them through it.
- **Compare planned choices with the chosen design.** Open
  <http://localhost:8765/itinerary/?state=demo/state.json&view=graph&design=stage-architecture&pview=candidate-a>,
  then use the view switcher to inspect another candidate and `research-decision`. Follow evidence to a cited file,
  then open the separate chosen-architecture view. Check that the planned badge stays visible and that selection
  or approval is not confused with implemented behavior.
- **Read the skeleton comparison.** Open
  <http://localhost:8765/itinerary/?state=demo/state.json&view=graph&design=stage-skeleton&pview=skeleton-observed>.
  Compare it with `skeleton-plan`, inspect the comparison under **Scope and open questions**, and find the path
  marked **not checked**. Confirm that the view does not present that unsupported path as a reproduced runtime
  result.
- **Follow both research facets.** Open
  <http://localhost:8765/itinerary/?state=demo/state.json&view=graph&design=stage-architecture&pview=research-recipe-options>
  and switch to `research-decision`. Then inspect the slice companion at
  <http://localhost:8765/itinerary/?state=demo/state.json&view=graph&design=stage-research&pview=s02-date-research>.
  Follow a source and finding, and distinguish recorded, unverified, and reasoning labels. Check that a citation
  shows provenance without being presented as proof that a claim is true.
- **Investigate a concrete problem.** Open
  <http://localhost:8765/itinerary/?state=demo/state.json&view=graph&problem=items-saved-without-best-before>.
  Switch between the sequence and state-machine views, inspect a cited item, open its source file, and return to
  the map with **Back to map**. Also test Escape: it dismisses evidence first, then exits the diagram; a reload after closing must stay on the map. Ask whether the two views answer different questions and whether the evidence is easy to find.
- **Exercise Change's stale-preview guard locally.** Use a disposable copy of the demo and the server's
  `--demo-root` option. Open the A-02 Change flow, review its impact and preview, edit the cited answer file in that
  copy while the preview is open, and try Send. The page should refresh the preview and retain the draft; inspect
  it, then explicitly Send only if you intend to queue a local test action. This checks the isolated local bridge,
  not Claude consumption. A real Claude handoff and Change run remain unproven; a queued or consumer-reported
  receipt is not evidence that Claude acted on it.
- **Check the optional assessment boundary.** On the recipe research network, expand **Scope and open questions** and enable **Use Caramel checks for this research**. It should save the preference, retain it on reload and say **No bound results yet**, without changing the recorded/unverified statuses or launching research. Disable it again. Before a first companion exists, use the configure command in CARAMEL.md. For an actual assessment, use an explicitly bound real claim and Caramel's existing interpreter, then inspect its separate badge: failures, support passage, recorded entailment, reviewer relationship, task/scope and unchecked conditions. Change a bound input in a disposable project and confirm the result becomes stale. Missing provider, different claim, self-review or unchecked applicability must never turn into a universal truth claim. Research and later pipeline stages must remain usable with the option off.
- **Inspect deployment notation.** Open <http://localhost:8765/itinerary/views/> and choose **C4 and UML
  deployment symbols** under the synthetic notation checks. Switch between both views. Follow the nested host,
  container instance, artifact, connection, and UML self-loop; keyboard-focus items and press Enter to inspect
  evidence. The fixture is invented solely for renderer checks and does not describe the pantry demo or real
  infrastructure. Confirm long labels wrap fully and note any overlap or awkward connection routing.
