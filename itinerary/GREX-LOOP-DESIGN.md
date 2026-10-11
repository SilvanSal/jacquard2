# Grex: engineering work that is runnable, recoverable and reviewable

_Design proposal, 2026-10-11. Written after the practitioner research in [LOOP-PRACTICE-RESEARCH.md](LOOP-PRACTICE-RESEARCH.md), inspection of the current change-loop implementation, and additional primary-source research. This proposes the next product direction; it does not change approved requirements or claim that the proposed functions already exist. Claude's implementation was changing concurrently during inspection. The earlier [KARPATHY-LOOPS-REPORT.md](KARPATHY-LOOPS-REPORT.md) remains the first proposal; this document broadens its emphasis from optimization mechanics to everyday engineering._

## Product judgment

The opportunity is substantial, but a loop dashboard by itself is weak differentiation. A competent engineer can already give Claude a plan, checks and a continuation condition. Existing autoresearch tools already preserve candidates and plot scores. Grex should make the work around delegated coding substantially easier: get from an observed problem to a runnable task, give the agent informative feedback, preserve useful work across failures, and make the final result understandable enough to accept.

The main unit should be **an engineering task with executable evidence**, not an agent conversation or a benchmark chart. A task connects the original observation or requirement, the relevant system behavior, a reproducible before state, candidate changes, their checks, and the decision about what to integrate. An engineer should be able to leave it running, return, and answer: what happened, what is actually established, what needs my judgment, and can I safely continue?

This fits both Grex modes. For existing software, a task starts from feedback, a failing test, a code-map selection or a change request. For Jacquard construction, it starts from a requirement, stage deliverable or architecture uncertainty. Both use the same execution, evidence, recovery and review machinery. Architecture diagrams become useful views of a decision under investigation rather than illustrations added after construction.

The design below is ambitious in outcome. Its initial implementation should complete a coherent workflow rather than add many shallow controls.

## Research changes the emphasis

Published practitioner accounts support bounded work, runnable feedback, saved state and deliberate review. They also show different preferences about notifications, planning and parallelism. These are accounts from notable practitioners, not a representative survey or a ranking of the best engineers. The detailed source register and contrary evidence are in the research report.

Two findings particularly constrain this design. First, the current [Claude `/goal` documentation](https://code.claude.com/docs/en/goal) describes a completion evaluator that reads the conversation rather than independently running checks. Its session counters reset on resume. Grex can use continuation while maintaining its own durable measurement receipts and cumulative run accounting. Second, [pi-autoresearch](https://github.com/davebcn87/pi-autoresearch) already supplies baseline/log/retain-or-revert/resume/finalize mechanics. Reimplementing these is a compatibility choice, not product novelty.

Additional production evidence is suggestive rather than conclusive. A [September 2026 Amazon Books paper](https://arxiv.org/html/2609.30541v1) reports 220+ experiments across two systems, with cost-dependent prevention/recovery and strategic pivots. Its authors explicitly limit the evidence to one organization/domain, observational component changes and offline metrics without validated customer impact. The useful design inference is proportional overhead and visible tradeoffs, not that a specific agent team is proven best for software engineering.

Another important inference is that context strategy belongs to the adapter and workload. [Anthropic's application-harness account](https://www.anthropic.com/engineering/harness-design-long-running-apps) changed its orchestration as models improved. Grex needs reliable handoff artifacts whether execution continues, compacts or starts fresh; it should not mandate context resets after every attempt.

## The most useful first experience

An engineer tests the app and records: “Closing the architecture diagram sometimes leaves the page stuck.” Grex already has feedback capture; extend that into this workflow:

1. **Capture the observation.** Keep the original text/audio, page location, relevant state and screenshot. A screenshot is context, not a passing test.
2. **Make the failure reproducible.** An agent examines the relevant route and proposes or writes a small scenario: open the diagram, close it with its control, check the overlay disappears and the underlying page responds. Run it against the starting version. If the failure is intermittent, retain the observed conditions and uncertainty instead of inventing a deterministic reproduction.
3. **Prepare the task.** The engineer sees the desired behavior, how it will be checked, the important preserved behavior and any real ambiguity. Repository setup, existing checks and a suggested budget are reused. A precise local fix can proceed under the person's standing authorization; an unresolved product choice needs input.
4. **Work and measure.** The native coding agent edits small units. Grex captures check executions against identified code states. If a check fails, the next prompt contains the relevant failure and current hypothesis, not an entire transcript.
5. **Recover when needed.** A provider limit or crashed session leaves the task intact. Restart recovers the current candidate, last verified state, failed approaches and remaining budget. A repeated failure changes the diagnostic approach rather than silently buying another identical attempt.
6. **Review the result.** Show the original observation, before/after replay or screenshots, acceptance results, preserved-behavior results, remaining uncertainty and the actual diff. The engineer can inspect code directly. They should not need to read the conversation to discover what changed.
7. **Integrate and retain the lesson.** Run final relevant checks against the integrated version. Keep the regression scenario and link the resolved feedback to the change. If a setup mistake repeatedly caused trouble, propose a small reusable repository instruction or script.

This is a stronger demonstration than a live animation of agents writing code. It closes an existing Grex use case and gives the engineer a useful artifact even when the agent cannot finish.

## Different tasks need different evidence

Avoid asking users to choose a taxonomy before they can act. Infer the task shape and let them correct it when necessary. The visible request remains ordinary language.

| Work | Before state | Evidence during work | Useful completion |
|---|---|---|---|
| Repair a bug | Reproduction or documented intermittent observation | Repair scenario plus relevant preserved behavior | The repair is verified, with uncertainty exposed |
| Build a feature or migrate an API | Existing behavior and missing acceptance cases | Acceptance inventory, compatibility checks and real interaction | Requested behavior works on the integrated version |
| Refactor | Current behavior, API and representative cases | Characterization tests, structural checks, focused diff | Behavior preserved; intended structural change reviewed |
| Improve performance/cost | Representative workload and measured baseline | Comparable repeated measurements plus correctness/resource limits | A useful improvement survives confirmation and integration |
| Improve visual interaction | Comparable starting UI and interaction problems | Screenshots/replays plus mechanical usability checks | Human selects a version; behavior remains usable |
| Decide architecture | Specific uncertainty, workload and constraints | Small alternative skeletons, runtime observations and tradeoffs | A justified decision or an explicit unresolved question |

Some tasks legitimately change tests, APIs or acceptance criteria. Preparation can add or revise checks. Once a comparison begins, version its evaluator and inputs. A later criterion change starts a new comparison epoch; old evidence remains visible but should not be ranked as if the ruler were unchanged. Freezing test files during execution is helpful, but it is not a complete guarantee that behavior is preserved.

## The features that earn their place

### 1. Reusable repository setup

Most tasks should not make an agent rediscover how to install dependencies, launch the app, seed test data or run its relevant checks. Save a small repository recipe using the project's existing tooling. It identifies setup, startup/readiness, fixtures, cleanup, fast checks and final checks, with links to their real scripts.

Each execution records which recipe and environment it used. Worktrees need separate ports and explicit database/service/fixture handling; filesystem isolation alone does not isolate shared external state. Start by supporting local setups already used by this project. Containers and remote execution can be adapters later, rather than a prerequisite for every small task.

This investment improves every subsequent loop and new-agent session. Let repeated failures propose updates to the recipe. Have a person approve consequential environment changes once, instead of adding a permission round-trip to each normal test run.

### 2. Requirements connected to checks and code

For each important acceptance criterion, show what observation supports it, the candidate that observation belongs to, and what remains untested. Reuse existing Jacquard requirement IDs and evidence links where available. Plain repositories must work with an ordinary task brief and cases; do not require a full Jacquard model first.

The map can highlight the requested behavior, touched code and possible affected areas. Inferred dependencies are advice, not proof that untouched neighbors cannot regress. “This case passed” must not become “this whole file is correct.” Planned architecture, extracted code relationships, measured runtime behavior and agent interpretation need distinguishable presentation.

When a requirement changes, Grex can point to related checks that may need revision. When a candidate passes checks but the original request has uncovered criteria, review should say that plainly. That is a more useful graph interaction than coloring every touched node green.

### 3. Measurements independent of narration

Current progress can report what the agent says it ran. Add a local evaluation helper that actually runs named checks and saves receipts. Each receipt identifies candidate content, task/evaluator versions, inputs/fixtures, relevant environment, invocation, exit status, duration and raw output. Metrics are parsed from that output with explicit validity rules.

Capture the candidate used, not whichever commit happens to be HEAD when the screen refreshes. For dirty candidates, create a content snapshot or another stable identity that includes relevant untracked files. Verify important protected files from actual filesystem/Git state. A separate check process is useful accountability; it is not automatically a secure sandbox or an independent oracle.

The UI should distinguish **agent reported**, **runner measured** and **human reviewed**. A model reviewer may interpret evidence, but should not manufacture execution receipts. Interrupted or invalid measurements remain visible without qualifying a candidate for acceptance.

### 4. Useful failure handling

A failed acceptance test, a server that never started, an unavailable provider and a questionable evaluator require different next actions. Persist a failure category and supporting output; model-generated diagnoses remain hypotheses.

Retry transient execution failures within a small bound. When the same meaningful failure recurs without new evidence, prepare a pivot: current hypothesis, observations against it, an alternative diagnostic action, and any decision the person must make. Do not make a universal “five failures means ask” rule. Thresholds should reflect check cost and observed progress.

Give cheap feedback frequently. Run broader regression checks at meaningful milestones and final integration. Expensive suites, migrations and GPU experiments can justify pre-execution review. Running every available check after every edit or calling several reviewers for a tiny fix can consume the productivity Grex is supposed to create.

### 5. Review organized around changed behavior

The default review answers: what was requested; what changed; what demonstrated it; what could still be wrong; what decision is needed. Attach exact diffs, commands, logs and code navigation one level deeper, accessible immediately for an engineer.

For UI tasks, include comparable before/after states and a replay of the relevant interaction. For API changes, include example requests/responses. For performance, show workload, baseline, candidate distribution, correctness checks and complexity cost. For architecture, show the competing skeletons, observed constraints and reasons for the decision.

Group evidence by acceptance criterion or user behavior where useful, while preserving the ordinary file diff. Generated explanations should cite code/check artifacts and flag uncertainty. Automatically compressing a diff into a persuasive story can hide a defect; the original diff must remain easy to inspect.

### 6. Interruption without reconstruction

Persist a concise resumption packet: original task, approved constraints, current candidate, last verified candidate, best candidate if relevant, latest results, current hypothesis, significant failed approaches, consumed/remaining budget and next action. Link full logs instead of importing them into every prompt.

Resume should first check whether code, evaluator or environment changed. If so, revalidate the appropriate baseline rather than assuming old results still apply. Native provider sessions can continue when useful; the durable task should outlive any one session or model.

Stopping must preserve useful work. It must also say what happened: requested stop, task completed, budget reached, provider unavailable, permission needed, invalid evaluator or no useful progress. Those outcomes must not collapse into one “done” state.

### 7. A serious optimization mode

For measurable search, preserve the working candidate, best eligible candidate and final selected candidate separately. Record each meaningful hypothesis, its parent, result and retention decision. Failed candidates should not accidentally replace the best result; keep recoverable references with a documented storage/cleanup policy.

Start from a valid measured baseline. Compare on a versioned workload with correctness and resource constraints. Repeat promising improvements when variation could explain the gain. Prefer a simpler candidate when performance is effectively equal. A result that is faster on an unrepresentative benchmark remains a benchmark result.

When objectives conflict, expose the alternatives and their tradeoffs. Do not silently turn latency, memory, correctness and maintainability into one invented score. An engineer can choose among eligible alternatives or revise the objective. A plateau can be a useful finding about constraints, not a reason to keep spending indefinitely.

Candidate selection belongs to an explicit policy with recorded evidence. Existing autoresearch engines could produce compatible records; Grex need not force every user onto a homegrown optimizer.

### 8. Manage attention, then parallelism

A compact task overview should surface work needing a decision, work ready for review and execution trouble. Ongoing routine activity can stay quiet. Allow notifications or review at natural breaks according to the person's preference. A constant progress feed is available on demand, not the main experience.

Initially, make one task work reliably. Later allow independent tasks in separate execution environments, with ownership and integration expectations. Use the graph to suggest likely overlap, not declare independence from missing edges. Related tasks that share the same system understanding may be better kept together.

After separate branches succeed, test the combined result. Parallel green results do not establish that their combination works. More agents are justified by a specific bottleneck or independent work, not an arbitrary team diagram. [Rahul Garg's exploratory account](https://www.martinfowler.com/articles/orchestrator-tax.html) is a useful warning about coordination and context costs, not proof of a universal agent-count limit.

## Integrating with Jacquard before building

Turn an architecture uncertainty into a task: “Can this separation support offline edits and later synchronization without losing conflicts?” Grex's planned view explains the alternatives. The execution builds only enough of each walking skeleton to exercise a representative end-to-end path. Results connect to the design assumption: sync behavior, failure handling, rough resource cost and operational complexity.

The person reviews the diagram alongside observed behavior and code. The accepted decision feeds the architecture stage; later implementation checks can reuse the scenario. If the skeleton cannot establish the assumption, preserve it as unresolved rather than turning a nice diagram into approval.

The same principle applies elsewhere: research produces claims and unresolved questions; specification produces acceptance cases; implementation produces candidates; validation supplies observations; integration confirms the assembled result. One task/evidence system carries these links across stages. Different stages can use different views without separate competing ledgers.

Caramel remains optional research-domain claim checking. It can inform whether an external premise is supported, but passing a Caramel check is not evidence that a candidate implements a requirement. Neither coding-loop progress nor runtime receipts need Caramel.

## Execution architecture and records

Reuse the existing change record as the outer task. Extend it with versioned artifacts rather than introducing a second unrelated “experiment project.” The exact filenames below are proposals to reconcile with the implementation, not a new mandatory schema.

| Record | Responsibility |
|---|---|
| Task specification | Intent, source feedback/requirement, acceptance cases, constraints, scope policy and budget; revisioned |
| Run | Execution episode, adapter/capabilities, runtime status and cumulative accounting across episodes |
| Candidate | Exact content identity, base/parent, patch or commit reference, hypothesis and relevant artifacts |
| Evaluation | Candidate/spec/evaluator/input/environment identities, captured outcomes and raw artifact references |
| Decision | Retain, discard, pivot, select or integrate; reason, policy/person and supporting evaluations |
| Event history | Durable ordered changes from which current task summaries and views are projected |

Task lifecycle, execution activity and verification are different axes. For example: an approved task can have a rate-limited run and a valid older candidate. A paused task can have failing acceptance but passing preserved-behavior checks. Store this information explicitly instead of stretching one status field.

Use append-safe, recoverable records and validated references. Keep logs out of default graph projections. Semantic task/criterion/candidate links matter; every shell invocation does not need a map node. Preserve malformed/incomplete records diagnostically rather than treating partial writes as final success.

Two execution integrations can coexist:

* **Observe an existing agent session.** Continue using the inbox bridge; provide commands for evaluation and progress capture. Grex can request stop, but must not claim it has stopped an agent it cannot control. A queued message is not a started run.
* **Manage an explicitly launched session.** A later native-agent adapter can start/monitor/cancel a process, capture structured events and enforce supported resource limits. Capability detection determines available controls. This needs an explicit update to the current non-goal of automatic launching; it must not arrive disguised as a UI change.

Separate advisory budgets from enforceable limits. A persisted attempt/time counter is straightforward; a strict provider spend cap depends on provider accounting and cancellation capabilities. Report whether cost is observed, estimated or unavailable. Resume must not grant a fresh full budget unnoticed.

The evaluation helper executes repository-defined recipes, records results and handles process cleanup. Avoid inventing a browser endpoint that accepts arbitrary shell text merely for convenience. An independent check can still be misleading if its inputs, fixtures, helper imports or invocation changed; record those dependencies and raise relevant changes. Complete hermetic isolation is a later option for tasks that justify it, not a prerequisite for ordinary engineering usefulness.

## Relationship to the implementation being built now

The inspected `CHANGE-LOOP.md` and working `changes.py` already supply useful foundations: task briefs, scouting, reviewed scope, protected paths, budgets, baseline checking, progress, a final reviewer and reconciliation. Baseline execution is already requested in the current preamble. Preserve that work.

At inspection time, the progress interface accepted agent-provided check outcomes, touched paths and diff counts. The guard explicitly documents heuristic limits on shell writes. These are legitimate first mechanisms, but future captured measurements and actual candidate identities should support stronger claims. The budget's “turn” is currently a plan-step/retry reporting unit, so the UI should not equate it with a provider turn or infer exact cost.

The current loop asks for all checks after each step/retry. Evolve this into fast relevant feedback plus milestone/final checks for larger tasks. Proposed fixed checks need a preparation/versioning path when a feature necessarily adds or changes tests. Existing scope review remains valuable when uncertainty or consequences warrant it; do not require a second approval ritual for every ordinary edit inside authorized work.

Do not rebuild Claude's implementation under it. Agree on additive record/adaptor seams after the working change flow lands. No implementation files were edited for this proposal.

## Build order

### First release: one complete engineering task

Finish the current change workflow and connect feedback to a reproducible case. Add stable candidate identity, actual check receipts, interruption/resumption and a useful final behavior/diff review. Exercise a real bug in Grex itself from observation through integrated regression test. These functions belong together; a decorative attempt list is not a substitute.

Support an engineer entering directly from a task description or a failing check as well as from the map. Reuse repository setup and existing permission configuration. Show the extra details only when relevant. Test cancellation, provider limits and invalid checks alongside the happy path before calling this ready for unattended use.

### Next: one real optimization workflow

Use a representative application bottleneck, such as large-map layout or state-generation latency, rather than a contrived score. Add best-candidate retention, comparable measurements, validity/noise handling and explicit selection. Demonstrate that the fastest eligible version still satisfies the relevant behavior and remains fast after integration.

Where an existing optimization engine supplies this more cheaply, integrate its output. Grex's unique layer should remain the task, criteria, review and system context.

### Then: repeated use and architecture decisions

Make repeated tasks reuse setup and failure lessons. Add a walking-skeleton comparison in a real Jacquard architecture stage. Support multiple independent tasks once serial recovery and integration work. Add extra agent roles only when measured bottlenecks justify them. Preserve the broad product ambition without making every task traverse every stage.

## Acceptance scenarios that actually matter

* A test receipt belongs to candidate A. Candidate B is edited afterward. The UI does not show A's success as B's verified result.
* A feature adds legitimate tests during preparation. Freezing/versioning then protects the comparison; changing the evaluator later preserves history without comparing incompatible scores.
* A run is killed or hits a provider limit mid-attempt. Prior verified work and any best candidate remain recoverable; restart retains consumed budget and explains unfinished work.
* A server/fixture failure is identified as execution trouble. The agent does not repeatedly change application logic to repair an environment problem.
* A noisy faster sample does not automatically replace a stable candidate. A correct but slower alternative remains inspectable when a person prefers its simplicity.
* A candidate violates a preserved behavior despite improving the target metric. It is ineligible, with the concrete regression shown.
* Two tasks use distinct ports and fixtures; their individual checks pass. Integration then runs on the combined version and exposes any interaction.
* A dirty user checkout exists before execution. Task cleanup/revert does not remove unrelated work, and candidate capture includes relevant untracked changes.
* The bridge queues work but no agent consumes it. Status stays queued; stop does not falsely report process cancellation.
* An architecture skeleton provides no evidence about an important failure path. The design assumption remains unverified even though the skeleton builds.

These are end-to-end scenarios. They should drive implementation checks; avoid adding tests merely to mirror a record's field names.

## How to know whether the product helps

Compare against a competent native-agent workflow with the same repository setup, checks, coding model, permissions and comparable time/cost budget. Otherwise a win may come from giving one condition a better prompt or far more compute.

Use several engineers and realistic bug, feature/refactor, UI and performance tasks. Record human active time separately from elapsed time and useful parallel work. Break it into task setup, clarification, interruptions, failure diagnosis, review and integration. Independent outcome review should check requested behavior, regressions, maintainability and whether the engineer understands the accepted change.

Ask users to resume interrupted tasks and review plausible-but-incomplete results. These cases test the specific benefits Grex promises. Capture tasks they decline to delegate; excluding them would hide the boundaries. Counterbalance task/order where feasible, record tool versions, and keep results local to the tested population and workloads.

The practical target is equal or better delivered quality with less engineer effort, particularly setup, recovery and review. A high attempt count, long unattended runtime, green diagram or stronger self-reported confidence is not itself success. The [METR productivity study and follow-up](https://metr.org/blog/2026-02-24-uplift-update/) illustrate why present-day productivity cannot be inferred from older tools or subjective time estimates.

Run this validation alongside a working release, not as an excuse to postpone building. If the interface adds forms or review work without saving reconstruction and diagnosis, simplify it. If users repeatedly need the same omitted detail to judge results, add it at the appropriate depth.

## Final recommendation

Build Grex around the whole life of a delegated engineering task: observation, reproduction, execution, recovery, review and integration. Add optimization as a first-class specialization and use the same system to test Jacquard decisions before full construction. The feature earns its place when engineers can understand and resume useful work with less effort while retaining control over consequential choices.

The product's differentiation can be the connection between intent, executable behavior and accepted code, made practical through repository setup and review. Its graphs help explain those connections. Its value should survive with the graph closed.
