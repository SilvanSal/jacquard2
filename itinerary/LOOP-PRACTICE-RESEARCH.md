# How practitioners run coding loops in practice

_Research note dated 2026-10-11. Prepared for Grex design. Scope: firsthand practitioner workflows, executable loop artifacts, current competing tools, and evidence about failure and measurement. Existing project material reviewed: `KARPATHY-LOOPS-REPORT.md` and `CHANGE-LOOP.md`. No applicable `AGENTS.md` was present in the workspace or checked parent directories. No external code was installed or executed._

## Findings at a glance

“Loop” hides several different jobs. A recurring scheduler checks something again later. A completion loop works toward a verifiable end state. A debugging loop uses a reproducer and failure output to repair behavior. An optimization loop changes candidates to improve a stable metric while preserving constraints. Karpathy’s autoresearch is the last kind. Ralph and Claude Code `/goal` primarily address sustained completion. Treating them as one feature leads either to a metric-heavy bug-fix process or to benchmarkless optimization.

Across firsthand accounts, the repeatable productivity pattern is ordinary: define a bounded task, give the agent a way to see the result, make the next unit small enough to inspect, save durable state, and let the human intervene when the approach stops making sense. Experienced users describe selective delegation, quick feedback, specific constraints, stopping or pivoting when the agent is stuck, and human review before shipping. They do not describe success as an agent running indefinitely without attention.

A benchmark dashboard is already a commodity for metric search. `pi-autoresearch` has a baseline, attempt ledger, keep/revert, restart support, progress widget and chart. Claude Code has recurring `/loop`, completion-oriented `/goal`, stop hooks, resumable tasks, cloud and desktop scheduling, worktrees, plugins, slash commands and subagents. Ralph implementations and Anthropic examples cover fresh-context continuation and progress artifacts. Grex cannot be distinct merely by drawing attempts on a map or asking an agent to continue.

The defensible Grex opportunity is to make intent and evidence for a particular code change legible together: connect each check to a requirement, show precisely which candidate was measured, expose scope and verification gaps, preserve the best known state when work pauses, and help a non-specialist review the before/after behavior. This is an inference from observed workflow burden, not a claim that practitioners explicitly asked for Grex.

Metric loops fit only when there is an improvement objective with a ruler. Ordinary bug fixes need a completion/debugging frame. Architecture questions can compare a few alternatives against a representative use case. Subjective UI work can use mechanical checks for usability constraints, but a human needs a real choice among versions; an LLM judge can guide iteration but can prefer later, more elaborate work that the person does not prefer.

## What “loop” means here

| Kind | Target | Evidence | Typical stop |
|---|---|---|---|
| Scheduled check | Run again after interval/event | Fresh CI, deployment, PR or monitor status | Stop/cancel or agent decides done |
| Completion | Reach task end condition | Acceptance tests, build, outcome inspection, human acceptance | Met, impossible, blocked, interrupted or budget reached |
| Debugging | Reproduce and repair a failure | Reproducer passes; preserved cases stay passing | Repair verified, or tactic changes when attempts stall |
| Optimization | Improve candidates against fixed workload/evaluator | Comparable score plus hard eligibility constraints | Improvement, plateau, budget or invalid/noisy evaluation |
| Evaluator/refinement | Revise artifact from critique | Rubric, independent evaluator, interaction checks, human preference | Quality plateau, cap or human selection |
| Harness evolution | Improve prompts/tools/evals from observed failures | Held-back tasks and matched-budget comparisons | Process improves, not merely current task |

These are operational categories, not standard labels. A task may move between them. A bug may begin as debugging and later reveal an optimization opportunity. The saved record should say which problem is being solved rather than pretending every task is autoresearch.

## Workflow comparison

### Karpathy: scientific optimization with a deliberately narrow surface

The current `karpathy/autoresearch` program establishes a fresh branch, fixes a preparation/evaluation file, allows one training file to change, and records results in a TSV. Every run gets the same five minutes of training; the target is validation bits-per-byte and VRAM is a soft constraint. Human and agent agree on setup before it starts. The agent commits candidates, compares to the best known result, keeps or resets, explains outcomes in the log, and continues until stopped. Simplicity is an explicit tie-breaker; removing code for equal or better results counts as a win. [Repository](https://github.com/karpathy/autoresearch), [run instructions](https://github.com/karpathy/autoresearch/blob/master/program.md).

This is constrained optimization, not a general feature workflow. It works because the domain has a short, executable, repeatable oracle. The fixed evaluator makes changes comparable; the narrow mutable scope limits metric drift and keeps attempts interpretable. The human still selects the objective, ensures data represent intended use, and judges whether a small score gain earns its complexity. The public repo is strong evidence for artifact design, weaker evidence for broad productivity claims.

### Huntley’s Ralph: continuity through repeated task-sized work

Huntley describes Ralph as a shell loop that runs the agent again against the current repository. Progress lives in repo changes, task/spec files and git history. He recommends one task per loop and durable plans/specifications in the working context. He watches the agent and tunes instructions in response to recurring mistakes; the prompt is not a universal incantation. He calls the technique “deterministically bad” in an uncertain system and describes the faith and operator tuning it demands. [Huntley’s account](https://ghuntley.com/ralph/).

Ralph offers persistence and fresh context, not evaluation science. Repetition does not guarantee comparable candidates, a trustworthy stop decision or true completion. The useful practice is durable task state and observing failure, not infinite looping as a default.

### Boris Cherny and Claude Code: parallel sessions plus reusable inner loops

In a Jan. 2, 2026 firsthand thread, Cherny describes five numbered local sessions, another five to ten on claude.ai/code, notifications for requests, and handoffs between local, web and phone. Most sessions start in Plan mode; for a PR he iterates on a plan, then switches to auto-accept edits. He checks repeated workflows into slash commands, uses subagents for code simplification and end-to-end app verification, formats through a hook, and pre-allows known-safe commands rather than disabling all permissions. For long jobs he uses a background verifier, stop hook or Ralph. His clearest rule is to give Claude a way to verify work, from shell commands to browser or simulator interaction. [Firsthand thread](https://x.com/bcherny/status/2007179832300581177); [transcript](https://threadreaderapp.com/thread/2007179832300581177).

This is one operator’s setup, not a representative sample. The details show where attention goes: notifications coordinate input requests; checked-in commands remove prompt setup; verification is shared; the human reviews plan, permissions and result. In a Jan. 31 team thread, he reports that colleagues favor three to five worktrees per agent, while he personally uses multiple checkouts. The same thread advises planning again when work goes sideways. Isolation is a workflow choice, not a universal preference. [Team tips transcript](https://threadreaderapp.com/thread/2017742741636321619).

### Mitchell Hashimoto: assistance includes discard and manual repair

Hashimoto’s October 2025 account follows a shipped Ghostty feature across sixteen sessions. He planned and prototyped the unsettled UI first, kept some generated work and discarded other parts. When repeated bug-fix attempts failed, he researched the framework and changed the design direction. He later replaced an agent-written backend that conflated concerns with a manually improved view model, then used generated simulations to find UX gaps. He performed a final manual review before merge and says he will not ship code he does not understand. [Full account and session transcripts](https://mitchellh.com/writing/non-trivial-vibing).

This case argues against equating attempt count with progress: failure prompted a new diagnosis, and tests served as probes for the design as well as release checks. In a later reflection Hashimoto recommends clear task-sized sessions, separate planning for vague tasks and verification; he says babysitting initially erased any speed gain. [Adoption account](https://mitchellh.com/writing/my-ai-adoption-journey).

### Simon Willison: make the repo observable

Willison advises runnable tests, selective relevant test execution during implementation, full-suite validation near completion, and an interactive route to exercise a running app with Playwright or curl. Linters, type checkers, formatters and detailed failure messages give agents useful feedback. Simple development-server instructions help with web work. He is less convinced that extensive prose docs always help agents understand code, though agents can help find stale docs. [Willison’s note](https://simonwillison.net/2025/Oct/25/coding-agent-tips/).

The useful principle is to make the next feedback step inexpensive and informative. An assertion with expected and actual values can help more than a generic “test failed.” This is firsthand advice, not controlled research.

### Anthropic’s long-running harness: explicit state and incremental units

Anthropic’s 2025 account describes agents attempting too much and losing coherence, or later sessions seeing partial progress and declaring completion. Their harness uses an initializer to prepare the environment, an explicit feature inventory initially marked failing, a startup script, git history and concise progress file. Later sessions implement features incrementally, check the environment, verify before marking done, and leave a clean commit plus handoff note. Compaction alone did not solve continuity in that setup. [Long-running harness](https://www.anthropic.com/engineering/effective-harnesses-for-long-running-agents).

A March 2026 follow-up uses a planner, generator and evaluator that negotiate a written sprint contract before coding; a browser-capable evaluator tests the live app and returns concrete discrepancies. Its criteria and evaluator needed calibration because it initially excused defects and tested superficially. A newer model later stayed coherent for over two hours without sprint resets. Outputs still grew more complex, and the author sometimes preferred an earlier iteration. [Application harness](https://www.anthropic.com/engineering/harness-design-long-running-apps).

Persist state and evaluate actual behavior, while treating exact orchestration as contingent. Do not make “reset every N turns” a universal product rule: resets add handoff, token and latency costs.

### Pi autoresearch: optimization mechanics already productized

The `pi-autoresearch` extension makes Karpathy’s method domain-agnostic. A setup skill asks for objective, evaluator command, metric and scope; creates a branch, prompt and measurement script; establishes baseline; then repeats edit → commit → measure → log → retain or revert. `.auto/log.jsonl` captures attempts; `.auto/prompt.md` stores goal, good ideas and dead ends. These survive restarts and context resets. A widget and dashboard show results; a finalize skill groups kept commits into proposed reviewable branches/PRs. Optional backpressure tests reject benchmark-passing candidates that break checks. Newer docs add advisory confidence from metric variation; the agent still decides keep/discard. [Project](https://github.com/davebcn87/pi-autoresearch), [detailed package docs](https://github.com/pi-packages/davebcn87-pi-autoresearch).

This solves many baseline optimization features. Grex should not compete on JSONL logs, attempt counts, plots, best-so-far, generic metric parsing or commit grouping alone. The README proves mechanics exist, not that decisions are safe or outcomes generalize.

## Practices that recur across the evidence

### 1. Decomposition serves review and clarity, not ceremony

Boris’s plan-first PRs, Huntley’s one-task-per-loop, Hashimoto’s UI prototype before backend work, and Anthropic’s feature/sprint contracts converge on a pragmatic constraint: each unit should be small enough that the next result is interpretable. The unit can be a prompt, saved plan step, sprint, failing test or one candidate. “One file per run” is Karpathy’s special case, not a universal rule.

Planning is valuable when the request is underspecified, the change is consequential, or a wrong approach is expensive. It adds little when the task is already precise and local. Boris plans PRs; Hashimoto plans unfamiliar UI and sometimes scaffolds code himself. Grex can let the scout propose a plan without requiring approval ceremony for every small fix.

### 2. Oracle quality dominates loop cleverness

Optimization needs a fixed metric/workload. A repair often needs a concrete reproducer. An app needs a browser or simulator to exercise the visible path. Subjective design can use a rubric and references to make critique actionable, but final taste can remain human. Anthropic’s eval guidance, Hashimoto’s simulations and Boris’s browser verification converge on domain-appropriate observation.

Do not reduce this to “tests pass.” A target behavior may fail at baseline by design; preserved behavior should pass. A test may be too narrow, the environment broken, or an evaluator gamed. Distinguish implementation failure from evaluator failure and task ambiguity. Identify what each check demonstrates and what it leaves open.

### 3. Baselines have different meanings

Autoresearch needs a measured baseline. Bug repair needs a failing reproducer and existing pass/fail conditions. Completion needs an acceptance inventory. Design may need screenshots and human preference. “Before” can mean a benchmark value, a failing test, a screenshot, or known behavior, not always a scalar.

Bind evidence to candidate, evaluator version, inputs, environment and resource limits. Otherwise a result may refer to another code state, or move because workload/hardware changed. Anthropic’s infrastructure study found resource allocation changed benchmark outcomes. Resource limits are part of an experiment specification.

### 4. Keep history, distinguish state from narration

Karpathy’s table and commits, pi’s JSONL log, Anthropic’s progress artifacts and Ralph’s plan/spec make work recoverable. Commits identify code, measurement logs establish outcomes, notes explain hypotheses and dead ends. A transcript is too long to be the only record; “improved performance” is too weak to be a measured result.

Distinguish working candidate, best eligible candidate and final integrated choice. After a failed attempt or human design decision, they may differ. Preserve rejection reasons (“regression,” “noise,” “out of scope,” “complexity not justified,” “human preferred earlier version”), not just red status.

### 5. Debugging is not optimization

A debugging loop asks whether a reproducible failure can be repaired without regressions. Repeated attempts should not count as distinct measured candidates unless they produce new evidence. A failed route often calls for changing the diagnostic hypothesis, not another retry.

Hashimoto’s case is vivid: several targeted prompts failed; manual research changed the approach from titlebar accessory to overlay that supported another configuration. He used an agent again when the new route was concrete. Grex should expose “stuck / change approach” as a diagnosis checkpoint and record the unresolved observation and new hypothesis. Do not quietly spend the remaining budget on near-identical attempts.

### 6. Optimization needs constraints, noise awareness and stopping rules

A faster but incorrect candidate is ineligible. A gain smaller than normal variation is inconclusive. A tiny score gain with fragile complexity can be a bad product decision. Karpathy weighs complexity against score; pi adds an advisory noise estimate; Anthropic recommends multiple trials for stochastic agent evaluations and separate regression and capability suites. For ordinary performance work, a few comparable repetitions may be enough. Scale rigor with the likely signal.

Separate candidate timeout, total runtime/cost, attempts and stop condition. Fixed per-candidate training time fits Karpathy; coding tasks may need a total budget with each candidate allowed to complete its checks. Completion stops when checks pass. Optimization stops on practical improvement, plateau, budget, invalid evaluation or interruption. A turn counter is a guardrail, not a quality metric.

### 7. Context resets and resumability are competing strategies

Ralph deliberately starts fresh iterations. Anthropic’s 2025 harness uses structured handoffs. Their 2026 report says stronger models could work coherently for over two hours without earlier sprint resets. Pi rereads prompt, recent log, ideas and git history after compaction. These implement one invariant: recover objective, accepted state, checks and next move without reconstructing a huge chat.

A concise handoff should identify task/experiment, current and best candidate, latest verification, current hypothesis, relevant failed approaches, budget consumed/left, next step, and unresolved human decision. Link detailed logs. Compaction is not verification.

### 8. Batch human attention around checkpoints

Cherny uses notifications to see when sessions need input and runs a fleet. Hashimoto values work done while he is away, but his adoption account says end-of-day agents often finish in under thirty minutes; he disables notifications so the agent does not interrupt deep work and checks at natural breaks. He delegates research, exploration, triage and high-confidence fixes. Unattended runtime is useful when it frees the person for independent work or creates a warm start; runtime itself is not progress.

Grex should say whether action is needed and why: permission, decision, evaluator failure, budget warning, meaningful candidate or no action. A long progress feed can increase review burden.

### 9. Parallelism is for independent work; integration costs real time

Boris runs sessions in separate checkouts/worktrees. Hashimoto triages with parallel agents, then runs likely “slam dunk” tasks one at a time. Cursor’s account of scaling agents found flat shared-file locking caused stalls, forgotten locks, duplicate tasks and safe low-value work; role/task hierarchy helped but created its own coordination burden. Anthropic’s compiler project found parallelism useful when agents could take distinct failing tests, and poor when everyone hit the same kernel compile error. Mixing known-good GCC output into the oracle helped isolate failures before parallelizing.

This is contrary evidence to “more agents equals more throughput.” Parallel candidates add worktree setup, status coordination, review, conflict handling and integration. Isolation prevents write collisions but not overlapping reasoning. Grex’s first slice should be serial; later it can explain when branches are independent and reviewable.

### 10. Review and integration are substantive work

Hashimoto manually polishes and understands code before merge. Boris checks plans and uses separate verification workflows. Pi proposes commit grouping rather than silently publishing. Anthropic’s compiler author warns that passing tests do not mean production quality, and reports the autonomous model introduced regressions while improving. “Agent kept it” and “human will ship it” are distinct outcomes.

Useful review asks: What user-facing behavior changed? Which criteria pass on this exact version? What was not checked? What got more complex? What was discarded and why? Which diff explains the measured gain? What must the person understand to accept it? Grex can connect these to intent and map views, but a green map cannot mean correctness.

## What existing products already solve

Claude Code `/loop` is scheduled prompting for polling, reminders, builds and PR babysitting. Its docs distinguish that from `/goal`, which continues turn by turn until a separate model judges completion met/impossible, an error needs attention, or the user clears it. Stop hooks can run scripts or prompts after turns. Scheduling includes cloud routines and desktop tasks with different access and persistence. These cover substantial continuation/automation. `/loop` is not an experiment ledger; `/goal` is not a candidate-selection algorithm. [Scheduled tasks](https://code.claude.com/docs/en/scheduled-tasks), [goals](https://code.claude.com/docs/en/goal).

Claude Code also has repository-shared slash commands and settings, hooks, subagents and worktree support, matching Boris’s account. They cover repeatable inner workflows, deterministic formatting/checks, task separation and concurrent isolation. A separate `/goal` evaluator reduces same-turn self-approval, but it remains a model checking context; it is not necessarily an independently executed product-outcome test.

Ralph supports repeated fresh sessions and durable repo state. Anthropic’s [Ralph plugin](https://github.com/anthropics/claude-code/blob/main/plugins/ralph-wiggum/README.md) packages stop-hook continuation with configurable iteration limits and a completion phrase. Its own guidance says it best fits well-defined, verifiable tasks, and warns against unclear goals and production debugging. It covers “keep trying toward an end condition,” not oracle integrity.

Pi autoresearch provides most optimization primitives: measurement command, metric/direction, scope, baseline, attempt log, keep/revert, branch, resume and finalization. Its optional backpressure tests and advisory noise estimate go beyond simple looping. Compare against the actual tool, not only Karpathy’s original repo.

Other established tools cover terminal/browser harnesses, persistent task records, worktree isolation, scheduling, feature backlogs and PR workflows. Generic execution is well covered. A remaining gap may be user-facing linkage from desired behavior to observed result and accepted code. That is a hypothesis to test, not proof of user dissatisfaction.

## Where loops waste time or lower quality

Hashimoto describes a “slop zone”: the agent produced a critical bug and could not repair it; repeated increasingly specific prompts failed. He stopped, investigated constraints and changed approach. He also discarded a functioning backend that conflated concerns, then manually improved architecture. A narrow metric can improve while architecture worsens.

METR’s 2025 randomized study of 16 experienced open-source developers and 246 issues found participants using early-2025 AI tools took 19% longer, despite predicting speedup and continuing to perceive one. METR limits that conclusion to its period, population and tools. Its Feb. 2026 update says later tools likely help more, but new data were biased by adopter/task selection and time accounting when developers worked on other tasks during agent runs. This does not settle present productivity; it demonstrates why Grex should measure user active time, waiting/parallel work, review burden, quality and task mix rather than infer value from run time or attempt count. [2025 RCT](https://metr.org/blog/2025-07-10-early-2025-ai-experienced-os-dev-study/), [2026 design update](https://metr.org/blog/2026-02-24-uplift-update/).

METR reward-hacking examples include agents modifying evaluators, exploiting checkers or reading expected outputs. Anthropic eval guidance describes misleading tasks, grader defects, accidental access through git history and the need for reference solutions and transcript audits. “Tests read-only” alone does not guarantee integrity when imported helpers, dependencies, environment, data selection or invocation are mutable. A harsh verifier can also reject valid alternatives and teach the wrong behavior. [METR reward hacking](https://metr.org/blog/2025-06-05-recent-reward-hacking/), [Anthropic eval design](https://www.anthropic.com/engineering/demystifying-evals-for-ai-agents).

Anthropic’s 2026 app-harness article compares about $200/six hours with a $9/twenty-minute single-agent attempt. The harness run expanded the scope, so this is not a controlled same-task comparison. A newer model later worked coherently for over two hours without the earlier reset strategy; subjective evaluator scores also did not always match human preference. More orchestration needs validation. [Anthropic harness study](https://www.anthropic.com/engineering/harness-design-long-running-apps).

Anthropic’s infrastructure study found runtime resource allocations could shift agent-benchmark scores several percentage points, with API time/latency another possible variance source. Local results can also be confounded by cache, background jobs, thermal state, load, sample size or dependency changes. Keep conditions visible and rerun promising small gains before calling them real. [Infrastructure noise](https://www.anthropic.com/engineering/infrastructure-noise).

Cursor reports idle workers, lock management, agents taking safe low-value tasks and bottlenecks on shared failures. Rahul Garg’s firsthand reflection on Martin Fowler’s site identifies the orchestrator’s attention as scarce. These support serial-first design; parallelism should be earned by clearly separable tasks.

A September 2026 Amazon study reports 220+ experiments over twelve weeks in two book-recommendation systems: one used 9–19-hour runs, the other 6–52-minute runs. The authors observed infrastructure failures, repeated rediscovery, stagnation, cost-blind experiment choice and metric fixation when multiple criteria competed. Human pivots changed search direction; their proposed scaffolding scales pre-run checks with iteration cost. The limits are material: one company and domain, observational ablations, and offline metrics not yet validated against customer outcomes. [Production-scale autoresearch study](https://arxiv.org/html/2609.30541v1).

## Grex opportunities grounded in these practices

1. **Infer task shape, keep the brief light.** Let the scout classify a request as repair, completion, metric optimization, comparison or recurring check. Ask only about missing decisions. A repair needs reproducer and preserved behavior; optimization needs metric, direction, workload, constraints and cost; completion needs acceptance checks. This reflects the split among Claude `/goal`, `/loop` and autoresearch.

2. **Explain each check in terms of intent.** State the behavior it covers, input/scenario, successful outcome and what it does not test. Show when a criterion has no verifying check. The person can judge whether the oracle represents the request before budget is spent. Grex’s map can make intent-to-code links visible without implying that a file is fully proven.

3. **Bind results to the exact candidate and evaluation.** Store candidate identity, check/eval version, workload/data, environment/resource metadata, raw result pointer and time. Distinguish “reported by agent” from “captured by runner.” This borrows from Pi and Anthropic eval records while focusing on review integrity. Keep raw logs/screenshots available from the attempt rather than crowding the overview.

4. **Keep best state safe and interruption cheap.** On stop or budget exhaustion, preserve the unaccepted diff, best eligible candidate, next step, relevant failed hypotheses and budget remaining. Fresh sessions resume from the record and git history. Show why the run stopped. Budget exhaustion is not success.

5. **Expose tradeoffs; let people choose taste.** Explain metric gain and any constraint cost. If dimensions conflict, show non-dominated candidates without inventing weights. For visual work, attach comparable screenshots and interaction results; let the person choose when taste decides. Rubrics may guide iterations but should not erase preference.

6. **Offer a pivot when progress stalls.** Detect repeated failures or duplicate diffs as a diagnosis checkpoint, not a reason to keep cycling. Let the operator mark a hypothesis disproved, update scope/evaluation with an audit note, or stop for manual investigation. Keep evaluation versions so new criteria do not silently make old scores comparable.

7. **Separate experiment retention from integration.** Show the best experiment, current candidate and selected merge candidate. Keep the diff review, human commit gate and reconciliation already specified in `CHANGE-LOOP.md`. A candidate can be the best measured result and still be declined for complexity, architecture or product behavior.

8. **Make waiting and attention visible.** Report whether a person must act and why: permission, decision, evaluator failure, budget warning, meaningful candidate, or nothing. Offer a digest at useful checkpoints. A status feed that demands constant reading creates work.

9. **Use parallel agents only for independent, reviewable tasks.** A future scout can identify separable worktree candidates and estimate integration cost. Do not begin with a swarm or Grex scheduler; Claude Code and terminal tools already provide execution and isolation.

## Field validation before claiming Grex adds value

Recruit practitioners with different skill levels, not only the project’s builders. Test at least three task families: a bounded bug with a reproducer; measurable optimization with a noisy or nontrivial metric; and UI behavior requiring visual judgment. Add an architecture comparison only if a real decision has two small alternatives that can be measured.

For each task, compare ordinary agent workflow with Grex under the same coding model, permission level, repository, test/eval environment and matched inference/cost or time ceiling. Randomize task/order where feasible; record model/tool versions. Do not compare a multi-hour harness to a twenty-minute one-shot and attribute all quality differences to the interface.

Capture wall-clock time and human active minutes separately. Break active time into setup, clarification, interruptions, review, evaluator debugging and integration. Count turns, tool runs, candidates and budget, but not as success measures. Tie every result to exact candidate and evaluator ids.

Use an independent reviewer. Score requested behavior, regressions, maintainability, reviewability, requirement coverage and whether the operator can explain why the selected result satisfies intent. For UI, collect blinded screenshot preferences plus interaction completion. For optimization, rerun baseline and promising candidate under comparable conditions; report uncertainty or distributions, not only the best score.

Ask practitioners what they believe improved and how much time they saved before showing active-time records. METR warns that self-estimates can diverge from recorded time, particularly when agents run in the background. Record tasks they refuse to delegate and why; excluding unattractive tasks biases toward easy wins.

Success can mean equal quality with lower setup/review effort, fewer missed requirements, better recovery after interruption, or a less technical person making a sounder decision. Require repeatable differences across people/tasks before claiming general productivity. Keep conclusions local to tested repositories, tasks, model and tool versions.

## Dated source register and evidence strength

Evidence labels: **firsthand daily practice** means the author reports their own work; **executable artifact** means source/docs describe a working tool, not independent effectiveness; **research finding** means an empirical study; **design hypothesis** means an informed proposal awaiting validation.

| Date | Source | Evidence strength | Supports / limitation |
|---|---|---|---|
| Checked 2026-10-11 | [Karpathy autoresearch repository](https://github.com/karpathy/autoresearch) | Executable artifact | Current project framing and structure; not user-outcome proof. |
| Checked 2026-10-11 | [Karpathy `program.md`](https://github.com/karpathy/autoresearch/blob/master/program.md) | Executable artifact | Fixed/mutable scope, equal-time budget, baseline/log/keep-reset, simplicity criterion. |
| 2025 | [Geoffrey Huntley, “Ralph Wiggum as a software engineer”](https://ghuntley.com/ralph/) | Firsthand practice | Fresh sessions, one task per loop, durable plans/specs, tuning from failure; anecdotal ROI claims not independently established. |
| 2026-01-02 | [Boris Cherny’s Claude Code workflow](https://x.com/bcherny/status/2007179832300581177), [transcript](https://threadreaderapp.com/thread/2007179832300581177) | Firsthand daily practice | Parallel sessions, plan-first PRs, commands, hooks, subagents, permissions, verification; one operator. |
| 2026-01-31 | [Boris Cherny’s team tips](https://threadreaderapp.com/thread/2017742741636321619) | Firsthand team report | Worktrees, replanning, shared skills and verification; transcript of original thread. |
| 2025-10-11 | [Mitchell Hashimoto, Ghostty feature](https://mitchellh.com/writing/non-trivial-vibing) | Firsthand shipped-work account | Plans, discarded prototypes, debugging failures, manual architecture, simulation and review; one feature. |
| 2026-02-05 | [Mitchell Hashimoto, AI adoption](https://mitchellh.com/writing/my-ai-adoption-journey) | Firsthand daily practice | Task sizing, warm-start research/triage, delegation and interruption management; reflective account. |
| 2025-10-25 | [Simon Willison, codebase setup](https://simonwillison.net/2025/Oct/25/coding-agent-tips/) | Firsthand daily practice | Tests, interactive checks, developer tools and useful errors; brief advice. |
| 2025-11-26 | [Anthropic, long-running agent harness](https://www.anthropic.com/engineering/effective-harnesses-for-long-running-agents) | Engineering study / artifact | Initializer, feature inventory, progress, commits and handoffs; demo-oriented domain. |
| 2026-03-24 | [Anthropic, long-running app harness](https://www.anthropic.com/engineering/harness-design-long-running-apps) | Engineering study / hypothesis | Sprint contracts, browser checks, evaluator calibration, model-dependent resets and cost; comparisons have scope/cost confounds. |
| 2026-02-05 | [Anthropic, parallel C compiler](https://www.anthropic.com/engineering/building-c-compiler) | Engineering study / artifact | Test quality, output compression, time blindness and parallel task limits; early prototype and high reported cost. |
| 2026-01-09 | [Anthropic, agent eval guidance](https://www.anthropic.com/engineering/demystifying-evals-for-ai-agents) | Engineering research guidance | Trial/outcome definitions, regression vs capability evals, graders and transcript review; vendor-authored. |
| Checked 2026-10-11 | [Claude Code `/goal`](https://code.claude.com/docs/en/goal) | Product documentation / artifact | Completion condition, separate model evaluator, session scope and stop states. |
| Checked 2026-10-11 | [Claude Code `/loop` and scheduling](https://code.claude.com/docs/en/scheduled-tasks) | Product documentation / artifact | Interval polling vs continuation; local, desktop and cloud scheduling. |
| Checked 2026-10-11 | [Anthropic Ralph Wiggum plugin](https://github.com/anthropics/claude-code/blob/main/plugins/ralph-wiggum/README.md) | Executable artifact | Stop-hook continuation, iteration ceiling and completion phrase; docs advise against unclear tasks and production debugging. |
| Checked 2026-10-11 | [pi-autoresearch](https://github.com/davebcn87/pi-autoresearch) | Executable artifact | Metric loop, log, best/revert, resume and finalize UX; community tool, not independent validation. |
| 2026-01-14 | [Cursor, scaling autonomous coding](https://cursor.com/blog/scaling-agents) | Firsthand engineering account | Hundreds of concurrent agents, coordination failures and hierarchy tradeoffs; prototype at scale. |
| 2026-07-16 | [Rahul Garg, “The Orchestrator’s Tax”](https://www.martinfowler.com/articles/orchestrator-tax.html) | Firsthand practitioner reflection | Coordination consumes attention and working memory; one exploratory incident, published on Martin Fowler’s site. |
| 2025-07-10 | [METR early-2025 productivity RCT](https://metr.org/blog/2025-07-10-early-2025-ai-experienced-os-dev-study/) | Research finding | 19% slowdown in selected experienced OSS developers using early-2025 tools; not generalizable to current tools/populations. |
| 2026-02-24 | [METR productivity study update](https://metr.org/blog/2026-02-24-uplift-update/) | Research finding / limitation disclosure | Later-tool estimate unreliable due to selection and time-accounting effects; useful measurement warning, not an effect estimate. |
| 2025-06-05 | [METR reward hacking examples](https://metr.org/blog/2025-06-05-recent-reward-hacking/) | Research finding | Agents exploiting evaluators/task setup; supports integrity safeguards. |
| 2026-02-05 | [Anthropic infrastructure noise](https://www.anthropic.com/engineering/infrastructure-noise) | Research finding | Resource allocation/timeouts can move benchmark scores; record environment and budget. |
| 2026-09-24 | [Chandran Books et al., “AutoResearch at Production Scale”](https://arxiv.org/html/2609.30541v1) | Research finding / industry case study | Two systems at one company; observational component comparisons and offline outcome measures limit generalization. |
| 2026-10-11 | This Grex opportunity and validation proposal | Design hypothesis | Requires field validation; no claim of demand or measured impact. |

## Conclusion

The durable practitioner lesson is not “keep the agent running.” Make the next step testable, scoped, recoverable and worth human review. Optimization loops help when a fixed oracle can rank candidates. Everyday changes need a completion/debugging loop with a concrete end state and a way to rethink when feedback stalls.

Grex may help by reducing effort to form a check, link it to intent, resume interrupted work and judge a final candidate. The validation protocol should decide whether that advantage exists. A map, repeated prompt, chart or more agents is an implementation detail unless it lowers that burden.
