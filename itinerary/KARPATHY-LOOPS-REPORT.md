# Karpathy loops in Grex — research and integration proposal

_Researched 2026-10-11. This is a proposal, not an assertion that the proposed experiment subsystem is implemented. Read alongside CHANGE-LOOP.md, which Claude is currently building. Existing implementation work was not edited. Sources were inspected, not installed or benchmarked._

## Recommendation

Build this capability into the existing change workflow. A well-defined experiment loop is a strong match for Grex: the person defines intent and tradeoffs, the agent explores implementations, and Grex makes the resulting evidence and choices understandable.

Grex should own the experiment's objective, preserved behavior, comparable measurements, candidate history and relationship to the software's intent. Claude Code can continue supplying the coding agent and the mechanism that keeps it working. The useful ambition is to make autonomous improvement understandable and steerable by someone who cannot inspect every patch.

The initial implementation can be small. Extend the change record with an experiment specification, baseline, measured attempts and a best eligible candidate. Show those in the existing change detail and map. Avoid a separate general-purpose research platform or another chat interface.

## 1. What the term means here

I interpret “Karpathy loops” as the autoresearch pattern rather than every repeated coding prompt. Karpathy's original setup gives the agent one editable training script, a fixed evaluation, equal training-time budgets and a validation metric. The human changes the agent's instructions. [Original repository](https://github.com/karpathy/autoresearch).

Its instructions establish a baseline, commit experimental candidates, evaluate them, log outcomes and keep improvements while resetting rejected candidates. The original run continues until interrupted, with experiment timeout handling; it also values simplification when considering marginal gains. [Experiment instructions](https://github.com/karpathy/autoresearch/blob/master/program.md).

The transferable mechanism is a controlled search over candidate implementations. Its essential questions are: what may vary, what is measured, what stays fixed, how candidates are compared, and what is retained. Merely telling an agent to keep working does not answer those questions.

There are several related mechanisms with different purposes:

| Mechanism | What it provides | Grex implication |
|---|---|---|
| Repeated prompt on a schedule | A trigger at an interval | Useful for monitoring; does not define experiment selection |
| Completion loop | Continued work toward a named condition | Appropriate for fixing a bug or completing a feature |
| Optimization loop | Candidate search against a stable measurement and acceptance policy | Appropriate for latency, memory, layout quality or task accuracy |
| Evaluator/refinement loop | Feedback used to revise an artifact | Useful for explanations and design, with calibrated judgment |

Claude Code already provides scheduled `/loop` prompts and a separate completion mechanism. [Scheduling documentation](https://code.claude.com/docs/en/scheduled-tasks). `/goal` continues across turns using a separate model that judges the condition from the conversation; that evaluator does not independently run commands or inspect files. Turn/time clauses are judged from surfaced conversation evidence. [Goal documentation](https://code.claude.com/docs/en/goal).

Grex should represent completion and optimization as two behaviors of the same change workflow. “Fix saving without a date” has a finish condition. “Make saving faster while preserving behavior” requires comparing eligible candidates. The interface can infer a draft mode from the request and let the person correct it, without requiring them to know the terminology.

## 2. What already exists elsewhere

Running an agent repeatedly, giving it a metric and plotting progress is already available. The `uditgoenka/autoresearch` project documents a generalized metric loop with scope, verification command, optional guard, result history and keep/revert decisions. Its setup guide also describes a goal-oriented orchestrator. [Loop guide](https://github.com/uditgoenka/autoresearch/blob/master/guide/autoresearch.md), [setup guide](https://github.com/uditgoenka/autoresearch/blob/master/guide/getting-started.md).

`pi-autoresearch` provides experiment execution/logging tools, a live widget and terminal/browser dashboards, plus a finalization workflow. This makes a chart of attempts useful but insufficient as a distinctive Grex feature. [Project documentation](https://github.com/davebcn87/pi-autoresearch).

Ralph demonstrates another useful ingredient: fresh agent contexts with persistent progress and task records. That helps long-running feature work, but fresh contexts alone do not ensure correct evaluation or meaningful optimization. [Ralph repository](https://github.com/snarktank/ralph).

My conclusion is a product judgment: Grex can add value through accessible objective definition, semantic connections to intent, independent measurement records and informed selection among candidates. A capable Claude user could assemble these pieces manually. Grex's advantage must be reducing that assembly and review burden consistently, not claiming an exclusive ability to loop or a smarter underlying model.

## 3. Specific use cases worth supporting

### Existing software: make an observable behavior better

Example: “Searching is slow with a large pantry. Improve it without losing matches.”

The scout identifies the relevant route and implementation, proposes a representative dataset and measures the initial behavior. The person reviews a plain description: latency on the stated workload, preserved result ordering/content, memory limit and total experiment budget. The agent then tries indexes, query changes or algorithms within that brief.

Grex shows the fastest eligible candidate and explains rejected alternatives in product terms: “faster, but loses partial matches,” not just “guard exited 1.” The winning change stays connected to the search use case, criterion, measured workload and code diff.

This is a very good initial application because meaningful signals are often inexpensive and repeatable.

### Existing software: repair a bug until the requested behavior holds

Example: “An item saved without a best-before date disappears after reload.”

Here completion is more meaningful than maximizing a score. Create a reproducing scenario, preserve already-working cases and iterate until the requested behavior is demonstrated. A lower count of failed tests can guide work, but it should not become the product objective: one missing persistence check may matter more than several cosmetic checks.

Grex's value is explaining the reproduced behavior and the evidence that it changed. A simple successful patch can end after one attempt; the feature should not manufacture experiments merely to look autonomous.

### Jacquard: compare architecture choices with executable skeletons

Example: “Can the simpler architecture meet our expected workload?”

Use the same narrow end-to-end scenario, workload and relevant constraints for two skeletons. Record latency, failure behavior, deployment assumptions and implementation burden. Show each candidate architecture with its own measured result. Keep all design constraints visible: a faster candidate that requires an unacceptable service is ineligible under the existing brief.

This connects pre-build architecture views to empirical results. It can give the person a reason to choose a design beyond an agent's written recommendation. The loop fits inside Jacquard's architecture/skeleton work; an experiment does not itself approve an architecture or replace the stage's decision process.

Do not require every architecture decision to become a benchmark contest. Experiments are useful when they can resolve a consequential uncertainty cheaply.

### Grex itself: improve map/diagram layout

This is the best first internal pilot. Grex already has fixtures, geometry diagnostics and layout checks.

Optimize a selected layout algorithm on fixed cases. Candidate signals might include collisions, unreadable/clipped labels, crossings, occupied area and layout time at named viewport sizes. Treat essential legibility and interaction invariants as constraints, then improve a clear metric such as crossings or occupied area. Include held-back cases for final validation.

The before/after view lets the owner judge whether a mechanically improved layout is also easier to read. A score can be improved by shrinking text excessively or hiding nodes; label-size and completeness checks make those invalid shortcuts visible.

This pilot simultaneously produces a useful improvement and exercises the loop in a domain the team understands.

### Prompt/retrieval or agent configuration improvement

Example: improve a view composer's correctness on a fixed set of real investigation questions while maintaining evidence fidelity and an inference budget.

This is a possible later application, with fresh validation questions and comparable budgets. It should not be the first demonstration: the scoring is harder, and gains can come from extra attempts or memorizing cases rather than a better reusable configuration.

An October 2026 revision of a harness-evolution study reports limited benefit over matched-budget search on its coding benchmark, while finding improvements in long-horizon game settings. This supports testing where the loop helps rather than treating self-improvement as a universal result. [Research paper, v4](https://arxiv.org/abs/2607.12227v4).

### Visual design preferences

The loop can generate a small number of eligible UI variants and present comparable screenshots. Mechanical checks can reject broken navigation or overflow; the person chooses among the remaining variants. That preference becomes explicit feedback for the next round.

An LLM beauty score is a weak primary objective for this owner. Use automation to explore and check; use the person's preference where taste determines “better.” Do not collapse that preference into a falsely objective number.

## 4. The strongest Grex-specific contributions

### A. Translate intent into observable success

The initial surface should ask what to improve and what must remain true. The scout uses existing requirements, criteria, problem views and linked tests to propose concrete checks, explaining each in ordinary language.

For each check, Grex should be able to answer: which part of the user's intent does it test; what input or scenario does it use; what result would count as success; what does it leave unanswered? The person reviews examples and outcomes, not a collection of commands they cannot interpret.

This reuses Grex's strongest existing asset: the connection between intent and implementation. It also makes missing checks visible before the agent starts optimizing.

The experimental evaluation should be established before candidate editing. A new behavior can legitimately need new tests. Scout/cover work can propose them, establish a reproducing baseline and then freeze the evaluation version for the loop. “Existing tests read-only” must not imply that missing behavior cannot receive a new test.

### B. Make candidates understandable as alternatives

Show each meaningful attempt as an experiment card: hypothesis, changed behavior/mechanism, measurements, preserved checks, decision and evidence. Connect it to its parent candidate and affected intent. Hide repetitive failed retries by default, while retaining them in history.

A metrics plot helps answer whether progress is occurring. The cards and software views answer what changed and why the result matters. The file map answers where the changes occurred. These should be linked views of the same attempt.

Do not permanently fill the overview with every experiment node. Start with a compact active-change summary; reveal candidate history on demand. An experiment graph is useful when there are real alternative branches or combinations, not because everything deserves a graph.

### C. Preserve tradeoffs instead of concealing them in one score

Begin with one primary metric and explicit constraints. For example, reduce search latency while preserving exact result sets and staying below a memory ceiling.

If two eligible candidates trade speed against memory or complexity and neither is clearly preferable, show both. More advanced users can inspect the non-dominated alternatives—a candidate is dominated when another is at least as good on all selected dimensions and better on one. An automatically invented weighted score would hide the owner's preferences.

Example results below are illustrative, not measurements:

| Attempt | Search latency | Memory | Result checks | Outcome |
|---|---:|---:|---|---|
| Baseline | 240 ms | 80 MB | Pass | Starting point |
| Query index | 130 ms | 85 MB | Pass | Best eligible |
| Cache everything | 75 ms | 210 MB | Pass | Exceeds 120 MB limit |
| Prefix shortcut | 100 ms | 80 MB | Fails partial matching | Rejected |

The product explanation is “45.8% faster on this workload; results preserved; memory rose by 5 MB.” This is more useful than congratulating the agent for the fastest number.

### D. Keep a measured record separate from agent commentary

The agent can propose hypotheses and summarize results. A deterministic runner should capture the actual evaluator invocation, candidate version, exit status, raw output, parsed measurements, check results and duration. The acceptance decision should be reproducible from that record.

An agent-authored progress line remains a report. If that is all the first implementation has, show it as reported. Do not silently turn it into measured success.

Bind measurements to the exact candidate and evaluation specification. A test result on a previous commit must not turn the latest code green. A test importing a file does not establish that every behavior in that file is verified. Attach results to named scenarios/criteria; file-level summaries should explain which observations they aggregate.

This is a concrete improvement over judging completion solely from a conversation. It can be implemented with small local tools, without a second coding-agent framework.

### E. Make interrupted work resumable without rediscovery

Keep the best eligible candidate, current attempt, evaluation version, consumed budget and relevant failed ideas in a durable local record. A fresh agent gets a concise packet with links to the full history, rather than a growing transcript containing every log.

Failed experiments are knowledge about a particular setup, not universal prohibitions. “Cache exceeded the memory cap on workload A” is reusable context. “Caching is bad” is not.

## 5. How this extends Claude's current change-loop design

CHANGE-LOOP.md already provides a good outer workflow: intent, completion checks, frozen paths, budgets, read-only scouting, a scope proposal, small steps, progress, review and reconciliation. Keep that workflow and its existing UI. Structured field edits remain a useful special case.

The additional concepts needed for optimization are:

| Existing foundation | Addition for experiments |
|---|---|
| Intent and done-when checks | Objective with unit/direction or a completion predicate; named preserved behaviors |
| Scout and scope proposal | Evaluation setup, baseline, mutable search space and expected measurement cost |
| Plan/progress | Candidate identity, parent, hypothesis and measured attempt record |
| Frozen checks | Evaluation specification and its dependencies/data version |
| Running/stopped/done | Stop reason distinct from outcome: achieved, budget exhausted, plateau, interrupted, invalid evaluation |
| Final review and reconciliation | Best eligible candidate and validation on the selected final version |

Avoid making all six additions mandatory for a simple bug fix. A boolean goal needs no trend chart or Pareto comparison.

A turn is not an experiment: an attempt can span several turns and tool calls. Distinguish maximum attempts, candidate timeout and total run budget. A line budget can prevent scope drift, but it is not a quality metric and should be adjustable for tasks that require more code. Prefer a total wall-time budget initially; consume measured usage when the runtime exposes it. Do not invent unavailable costs.

The record should separate the agent's current branch position, the best eligible candidate and the candidate chosen for final integration. The most recent attempt may be worse than the best. “Kept in the experiment” and “accepted into the product” are different events.

If evaluation criteria change during the run, start a new evaluation version. Previous scores remain historical and may not be directly comparable. When practical, measure the retained candidate under the new criteria before continuing.

## 6. A practical architecture

### Experiment record

Extend a change with a versioned experiment section rather than creating another top-level workflow:

```text
experiment:
  mode: achieve | optimize
  objective: metric + unit + direction | completion criteria
  preserved_behavior: named criteria and evaluators
  evaluation: version, commands, inputs, workload, environment identity
  mutable_scope: reviewed paths/components
  budget: attempts, candidate_timeout, total_wall_time
  baseline_candidate, best_eligible_candidate
  stop_reason, outcome
```

Each attempt needs an ID and parent, candidate commit/content fingerprint, proposed hypothesis, evaluator identity, raw result artifact, parsed measurements, preserved-check results, acceptance decision/reason and resource use. Timestamps make this a record of a run; building the viewer model should project the saved records consistently rather than invent new events on refresh.

These fields are proposed semantics, not a requirement to store everything inline. Raw logs and screenshots can live beside the record and open on demand. Preserve rejected candidate snapshots in recoverable refs/artifacts; repeatedly resetting an experiment worktree should not make its explanations impossible to inspect later.

### Execution

Use an isolated experiment checkout so discarding candidates cannot remove Claude's concurrent work or the user's current edits. Grex's page can prepare a run through the existing reviewed bridge. The experiment helper can execute evaluators and record decisions while Claude proposes and implements the next candidate.

The existing bridge plus Claude's continuation mechanism is sufficient for the first version. Automatic browser-triggered agent launch is a separate capability, and still conflicts with DESIGN.md's current non-goal. Explicitly initiating a bounded run from Claude can provide unattended experiments without adding a background service. If the owner later wants browser Start/Pause/Stop to control execution directly, add a small runtime adapter and revise that non-goal deliberately.

Claude Code exposes programmatic execution and structured/streaming output, so a later adapter need not simulate the terminal UI. The installed client's supported version/features still need checking. [Programmatic usage](https://code.claude.com/docs/en/headless).

### Evaluation integrity

Preserve the evaluator and the relevant input data. Read-only test files alone are insufficient: a candidate can change imported scoring helpers, dependencies, environment or how the benchmark is called. A write hook is useful feedback, but not a general sandbox against arbitrary shell operations.

At minimum, compare evaluator/input fingerprints, capture measurements through a runner outside the candidate's editable files, and reject incomparable runs. Controlled inputs/environment make comparisons meaningful. Stronger isolation is appropriate when the task needs it; do not advertise a prompt or hook as stronger enforcement than it provides.

This is not hypothetical metric gaming: METR documented agents exploiting scoring implementations and timing/equality behavior in coding/research evaluations. It does not prove every practical loop will cheat, but it explains why success should be measured independently of the candidate's own report. [METR examples](https://metr.org/blog/2025-06-05-recent-reward-hacking/).

### Budget and interruption

Permit routine attempts to proceed within the approved run. Interrupt for a changed objective, required scope expansion or an actual blocking condition—not to ask whether every next idea is acceptable.

Measure cumulative budget in the experiment record across resumed sessions. Budget exhaustion is a successful stop mechanism but may leave the objective unmet. Pause/Stop should preserve the best known eligible state; it should not silently integrate an unfinished candidate. Live UI updates can come from the saved progress records already polled by Grex.

## 7. Measurement rules that keep the loop useful

Separate correctness constraints from the optimization metric. A faster incorrect candidate is ineligible. For bug repair, the target scenario can fail at baseline; preserved cases should be distinguished from the behavior being repaired. Pre-existing failures need explicit classification, not silently waived checks or an impossible demand that unrelated failures disappear.

For noisy timing, rerun promising candidates against the baseline under comparable conditions. Use the same declared workload and a modest practical-improvement threshold; record warm/cold cache behavior and enough repetitions for the task. A single tiny timing advantage is weak evidence. Do not require elaborate statistical machinery before a first useful run.

Preserve an extra workload or scenario for final validation where generalization matters. If it influences candidate selection repeatedly, it has become part of the search feedback rather than an untouched final test. Show failures rather than quietly searching against that set while continuing to call it held out.

Start with local or replayable fixtures. Live-service latency is confounded by load, network and service changes and may incur unrelated actions/cost. It needs a different declared experiment setup.

Choose acceptance to match the problem. Greedy retention is simple and useful initially, but some improvements require an intermediate regression or coordinated changes. Represent candidate parentage now so later comparison of a few alternative branches is possible; do not build a large parallel search scheduler before one serial loop works.

Anthropic's evaluation guidance distinguishes outcomes from an agent's narrative and discusses stable isolated trials, balanced tasks and calibration of model graders. Its long-running-agent work also uses persistent progress and user-level testing to support continuity. These reinforce the proposed measurement and handoff design. [Evaluation guidance](https://www.anthropic.com/engineering/demystifying-evals-for-ai-agents), [long-running harness](https://www.anthropic.com/engineering/effective-harnesses-for-long-running-agents).

## 8. Jacquard and Caramel integration

Jacquard can supply acceptance criteria, architecture constraints, research context and existing tests as the draft experiment specification. Place measured results in the relevant stage's evidence, with a comparison between planned behavior and observed runs. After selection, update the affected design/view evidence from the integrated candidate rather than from a discarded branch. The experiment result informs the pipeline decision; it does not silently make it.

For ordinary repositories, the scout creates a small local behavior/evaluation record without imposing Jacquard's whole pipeline.

Keep Caramel in its authorized research-only role. It can help inspect an underlying domain assertion used to justify a research experiment—for example whether an algorithm's assumptions fit the intended inputs. It is not the experiment runner, a performance oracle or a replacement for software behavior tests. A successful experiment does not independently validate its underlying domain assumptions, and a supported claim does not prove the implementation works.

Research need not become an endless source-collection loop. A useful research experiment names the unresolved question, proposes a discriminating test and records whether the observation changes the decision. Caramel can remain optional within that research stage.

## 9. What to build first

### First slice: extend the current change loop

1. Add an optional metric/evaluation version and establish a saved baseline.
2. Add an attempt ledger with candidate version, actual evaluator outputs and keep/discard reasons.
3. Retain the best eligible candidate through failures, interruption and resumed sessions.
4. Show baseline versus best, preserved checks, budget and the stop reason in change details; connect them to criteria/map selections.
5. Finish with fresh validation and the existing human review of integration.

Use one serial agent. Do not add agent swarms, automatic harness evolution, a generic knowledge graph or an unconditional Caramel pass to this slice. This is an implementation recommendation, not an instruction to pause Claude's current work.

### First pilot

Run a bounded loop against Grex's layout on a fixed selection of known problematic cases. Require readable labels and full node/navigation preservation; optimize a measured layout property or time. Compare visible before/after results and validate on additional cases.

Then run an application-performance example and a bug-repair example. Those test whether the same core works outside Grex's own geometry and whether completion mode stays lightweight.

### What would establish value beyond vanilla Claude Code?

Give the same agent comparable time/inference budgets and the same task in two conditions: normal Claude workflow and Grex-assisted experiments. Use known representative tasks and some new tasks. Measure final behavior/performance, preserved constraints, cost/time and human review effort. For the intended non-specialist audience, also ask whether they can explain why the chosen candidate was accepted and identify an unmet condition.

The useful advantage may be equal coding quality with much less human setup/review burden. It need not be a dramatic increase in the model's coding score. Extra attempts alone are not evidence that Grex's design is better; matched-budget comparison matters.

## Final assessment

This feature is worth building now as an extension of the active change loop. Grex can make autonomous experiments a practical way for a person to steer software, particularly for measurable behavior, architecture uncertainties and the viewer's own layouts.

Its distinctive role is to preserve the connection between what the person wants, how improvement is measured, which alternatives were tried and why the selected change deserves to become part of the software. Keeping that connection legible is a stronger product than a button that makes Claude continue or a graph that merely counts attempts.
