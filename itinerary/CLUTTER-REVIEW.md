# Itinerary — default-surface clutter review

Source-based UX review of the current graph view and its relationship to the list view. These are proposals for a design decision, not user-testing findings. They preserve the map, both layouts, manual selection, and the wider product scope in `DESIGN.md`.

| Control or detail | Current placement | Proposal | Rationale and tradeoff |
|---|---|---|---|
| Project name | Header | Keep in the header. | Establishes where the person is; keep it visually dominant. |
| List / Graph | Header beside live status | Keep visible as a compact view switch. | This chooses the main way of reading the project and is easy to discover. Keep its accessible group name and pressed state. |
| Current phase / waiting status | Header, with a direct link when a response is needed | Keep visible. | Answers “where are we?” and makes the next required response actionable. Preserve the waiting link rather than hiding it in a menu. |
| Project feature subtitle and explanatory notes | Under project name / below status when present | Keep only when it adds project-specific context; allow long supporting notes to open on demand. | Helpful identity can orient newcomers, while occasional explanatory text should not permanently lengthen the map header. Ensure a collapsed note has an obvious disclosure label. |
| Organic / Linear switch | Header row in Graph mode | Keep readily reachable, but consider moving into a small map-view menu alongside other map preferences. | Layout is a meaningful alternate reading of the same graph, so do not bury it in global settings. A menu can reclaim header width; the cost is one extra action and reduced discovery. If moved, label the menu “Map view” and expose the selected layout in its trigger. |
| State legend | Persistent strip along map bottom; detailed motion / relations / file key behind `?` | Keep a compact, persistent state key, with secondary explanations behind the existing disclosure. Consider shorter labels or a “Key” disclosure for the full seven-state list on narrow screens. | The visual states are distinctive and central to interpretation; removing the key entirely risks making the map opaque. A compact key saves canvas height, but closed details become less discoverable and need keyboard and screen-reader access. Keep the detailed key's plain language, not icon-only meanings. |
| Zoom out / in, centre on current work, Fit | Persistent map corner controls | Keep zoom in/out and Fit visible; consider putting “centre on current work” in a small map menu if corner space is tight. | Zoom and Fit are direct navigation actions; visible buttons support pointer, touch, and people who do not know wheel or keyboard shortcuts. Centre-on-current is useful but more situational. Retain labelled buttons and keyboard shortcuts. |
| Theme / Look selector | Rendered with page details, not in the graph header | Keep out of the default map header; offer under a clearly named appearance/preferences entry. | Appearance choice is a personal preference, not a project task. The current placement avoids persistent chrome; if people cannot find it, provide a small “Appearance” entry in a general menu. Theme changes affect the surrounding page while the map stays a white sheet, so clarify that scope. |
| Connection lens, basket, Brief preview, likely-missing context | Selection/detail flows, per `DESIGN.md` | Continue revealing from a selected element or action. | These tools support deeper work and should remain reachable from the context where they matter. Manual selection remains an intentional first-class path; disclosure should clarify how to enter these flows rather than replace selection with automatic gathering. |

## Suggested default hierarchy

Keep the project identity, List/Graph switch, current status or required response, and map navigation visible. Treat layout as a nearby map preference, keep a legible state key available, and place appearance and explanatory material one level deeper. On narrow screens, prioritize map canvas and preserve an explicit route to every displaced control.

Before deciding whether to collapse the full legend or move layout, compare the map at the intended desktop and narrow viewport sizes. Verify that a first-time reader can find the current state key, change layout, restore Fit, and reach appearance using pointer, keyboard, and touch. This is a proposed evaluation checklist, not a claim that such testing has happened.

## Implemented (graph view; reversible, placement only)

The suggested hierarchy is in place. Nothing was removed and no behaviour changed beyond where controls live.

| Control | Now |
|---|---|
| Project name, List / Graph switch, live status, phase bar, current phase / "Waiting for your answer" link | Unchanged, still visible. |
| Zoom −/+ and Fit | Still visible, bottom right. |
| Organic / Linear switch | Inside the **Map view** menu: one small button next to the zoom buttons whose label is the layout in use ("Organic ▾"). Accessible name "Map view: Organic layout", `aria-expanded`, `aria-controls`. `&layout=` and the remembered choice work as before. |
| Centre on current work | Moved from the zoom group into the Map view menu (it is situational). |
| State legend and the "?" detailed key | The persistent bottom strip and the "?" are gone; both are one **Key** section of the Map view menu. A one-line key was not kept: the seven labelled states need about 650 px, which does not fit beside the dock at 800 px without wrapping. |
| Appearance (theme) | One level deeper: **Map view → Appearance**, with a note that it changes the list and step panels while the map stays white. Previously it was only reachable from the list's footer. The list footer is unchanged. |
| Header notes (the pipeline note, "helper runs never reported back") | In graph view they sit behind a labelled disclosure ("Note" / "Notes (n)", closed by default, state kept across redraws). The list view still shows them inline. |
| Narrow screens (under 640 px) | The List / Graph switch and the live line stack at the right of the project name instead of wrapping under it, and the map keeps the freed height. Every displaced control is a real button in the Map view panel, reachable by touch, pointer and keyboard (Tab / Enter / Space; Esc closes and returns focus to the button). |

The map's fit area measures the dock (Map view button plus zoom buttons) instead of a key strip, so it follows any change in the bottom chrome.

Measured on the demo (`demo/state.json`, graph view, header height before to after): 1400 × 850 and 800 × 600 gain about 2.5 px of canvas (the header's status row no longer carries a segmented control); 375 × 812 gains about 32 px (the toggle stacking above) and the strip along the bottom left of the map, about 24 px high and 650 px wide on desktop, is no longer covered by the legend. The larger win is clutter, not pixels: the default screen has one fewer row of controls and no legend strip.

Open questions this leaves for a real first-time reader: whether the key is discoverable enough behind "Map view" (a persistent compact key is the alternative if people cannot read the states), and whether the phase bar itself (about 106 px tall on narrow screens) should be compacted in graph view, which was out of scope here.
