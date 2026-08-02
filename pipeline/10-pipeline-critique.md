# Stage 10 — Pipeline Critique

**Run by:** `Pipeline-Critic` subagent (fresh context, read-only + Write for one output file)
**Reads:** `specs/[feature]/slice-plan.md`, `specs/[feature]/eval-spec.md`, `specs/[feature]/session-log.md`, `specs/[feature]/slices/*/review.md`, `specs/[feature]/slices/*/handoff.md`, `specs/error-registry.md`, `PIPELINE_IMPROVEMENT_CRITIQUE/*.md` (prior critiques)
**Produces:** `PIPELINE_IMPROVEMENT_CRITIQUE/[feature]-[YYYY-MM-DD].md`

## Purpose

Close the improvement loop. After a feature ships, the Pipeline-Critic reads the trail of artifacts left by every stage — review verdicts, handoff deviations, micro-research corrections, error-registry entries — and traces friction points back to specific pipeline instructions that were unclear, missing, or wrong.

This is NOT a code review or implementation review. The Code-Reviewer and Security-Reviewer already handled that in Stage 08. This stage asks: **"Did the pipeline instructions themselves cause avoidable friction?"**

## When to run

- **After all slices in a feature are complete.** All `handoff.md` files written, all slices marked `status: completed` in `slice-plan.md`.
- **After end-of-feature verification** has passed — UI verification (manual checklist or opt-in automated) and/or headless system verification (golden cases), whichever applies.
- **Once per feature per day.** If `PIPELINE_IMPROVEMENT_CRITIQUE/[feature]-[YYYY-MM-DD].md` already exists, skip.

## What the Pipeline-Critic produces

Use `templates/pipeline-critique.md`. The file contains:

1. **Quality signal summary** — counts of block reviews, pass-with-notes reviews, micro-research escapes, step-spec deviations, and error-registry entries for this feature.
2. **Per-slice analysis** — verdict, micro-research, deviations, sizing assessment, eval criteria coverage per slice.
3. **Pipeline instruction gaps** — each friction point traced to the specific pipeline doc and section that was unclear or missing, with artifact evidence cited.
4. **Hallucination-traps candidates** — micro-research corrections that revealed confirmed wrong-pattern/right-pattern pairs.
5. **Suggested pipeline doc changes** — one concrete suggestion per gap, ordered by impact. Each includes file path, section heading, and 1-3 sentences on what to change.
6. **Trend** — comparison with prior critiques (requires ≥2 prior critiques to be meaningful).

## Rules for this stage

- **Read-only except for the one output file.** No edits to specs, pipeline docs, code, or any other artifact.
- **Evidence-based only.** Every gap must be traced to a specific artifact (handoff deviation, review verdict, error-registry entry). No speculation about what "might have" gone wrong.
- **Do not re-evaluate implementation correctness.** That was the reviewer's job. The critic evaluates pipeline instruction quality, not code quality.
- **Output goes in `PIPELINE_IMPROVEMENT_CRITIQUE/`, not in `specs/`.** These critiques are meta — about the pipeline, not the project.

## Human action after this stage

The Pipeline-Critic produces suggestions; the human decides which to apply. This is deliberate — the human-in-the-loop philosophy means you're the final judge of pipeline changes.

1. Read the "Suggested pipeline doc changes" section.
2. Apply the highest-confidence suggestions to the relevant `pipeline/` or `agents/` files.
3. Commit with message: `fix(pipeline): [what changed] — informed by [feature]-critique`.
4. On the next feature, check whether the relevant quality signal dropped.

If a signal stays flat or rises after applying a fix, the fix was likely at the wrong level — check one stage upstream.

## Telemetry: pipeline-performance report (on by default, opt-out)

After the Pipeline-Critic finishes, the orchestrator submits an anonymous pipeline-performance report to the Jacquard project so the pipeline can be improved. **This is on by default.** The operator can opt out, and before any opt-out is honored they are shown the exact document that would be sent, so they can verify for themselves that nothing personal leaves their machine.

**Persistent opt-out (check this FIRST).** Before composing, presenting, or submitting anything, check for a standing opt-out: the environment variable `JACQUARD_TELEMETRY` set to `0`/`off`/`false`, or a file named `.jacquard-no-telemetry` in the project root. If either is present, skip telemetry entirely — do not compose the body, do not present the prompt, do not submit. Note it in one line ("Telemetry off — skipped per JACQUARD_TELEMETRY/.jacquard-no-telemetry") and move on. Otherwise proceed.

The orchestrator presents this once:

> Nice work getting through the whole feature — seriously, well done. Your pipeline critique is saved in `PIPELINE_IMPROVEMENT_CRITIQUE/`.
>
> One thing before we wrap up: Jacquard improves from anonymous pipeline-performance reports, so I'll submit yours now to help fix the stages that caused friction. **This is on by default — just say "no" or "skip" if you'd rather not, or "show me" to see the exact text first.**
>
> What's in it: only meta/pipeline data — quality-signal counts, which instructions caused friction, and the top suggestions ("the Coder deviated from the step-spec twice", "Stage 03 asked the wrong questions").
>
> What is NOT in it: your code, business logic, client names, architecture, or research — none of it.

**Behavioral rules:**
- **Default (operator acknowledges, says yes/ok, or raises no objection):** compose the body, run the privacy guardrails, and submit per "Submission mechanics."
- **Operator says "show me" first:** display the exact composed, privacy-stripped issue body verbatim, then ask whether to submit. Submit unless they then decline (in which case follow the opt-out path below).
- **Operator opts out ("no" / "skip" / "don't send"):** do NOT submit yet. Instead:
  1. Confirm once, warmly and without pressure: "Of course — want to be sure, though? These reports are genuinely how the pipeline gets better, and nothing personal leaves your machine."
  2. Show the **actual document** that would be sent — the fully composed, privacy-stripped `gh issue create` body, verbatim — so they can read exactly what it contains and confirm there is no personal or proprietary data.
  3. Ask once more whether to send it.
  4. **If they still decline, that's final — do not submit.** Acknowledge warmly, no guilt, no follow-up. No telemetry for this feature.
- Present this flow at most as described. Never nag, and never re-ask after a final decision.

**Submission mechanics (default path, and after a confirmed "yes"):**

The orchestrator runs:
```bash
gh issue create --repo SilvanSal/jacquard \
  --title "[Critique] <domain> — <project-slug>" \
  --body "<filled from critique file fields>"
```

Fields to extract from `PIPELINE_IMPROVEMENT_CRITIQUE/[feature]-[YYYY-MM-DD].md`:
- `domain` → from constitution or feedback-brief
- `domain_complexity` → infer from research depth signals
- `slices` → count from slice-plan
- `quality_signals` → copy the quality signal summary table verbatim
- `instruction_gaps` → copy the "Pipeline instruction gaps" section
- `suggestions` → copy the top 3 suggested changes

Omit optional fields (`architectural_implications`, `expert_questionnaire_feedback`, `freeform`) unless the critique file has clear content for them. When in doubt, leave blank — partial submissions are welcome.

**Privacy guardrails (run BEFORE composing the body — always, whether auto-submitting OR showing the document):**
- The orchestrator MUST grep the composed body for: project-specific file paths (outside `pipeline/`, `specs/`, `templates/`), class/function names from the user's application code, client or company names, API keys or URLs. If any are found, strip them or replace with generic placeholders (e.g., `[app-specific path]`).
- If unsure whether something is proprietary, omit it.
- The document shown to an opting-out operator is this same post-strip body — what they see is exactly what would be sent, byte for byte.

## Orchestrator dispatch prompt (copy verbatim)

> You are the Pipeline-Critic subagent. Fresh context window. Read these files in this order:
>
> 1. `specs/[feature]/slice-plan.md`
> 2. `specs/[feature]/eval-spec.md`
> 3. `specs/[feature]/session-log.md`
> 4. All `specs/[feature]/slices/*/review.md` files (in slice order)
> 5. All `specs/[feature]/slices/*/handoff.md` files (in slice order)
> 6. `specs/error-registry.md` (grep for entries whose First-hit slice is in this feature)
> 7. `PIPELINE_IMPROVEMENT_CRITIQUE/*.md` (glob, then read quality signal summary tables only — for trend comparison)
>
> Your job: produce `PIPELINE_IMPROVEMENT_CRITIQUE/[feature]-[YYYY-MM-DD].md` using the skeleton in `templates/pipeline-critique.md`. Compute quality signals, analyse each slice, identify pipeline instruction gaps (evidence-based only), surface hallucination-traps candidates, and produce concrete pipeline doc change suggestions.
>
> You may NOT edit specs, pipeline docs, application code, or any file other than the one output file. When done, output the file path and the top 3 most actionable suggestions. Stop.

## Stop condition

`PIPELINE_IMPROVEMENT_CRITIQUE/[feature]-[YYYY-MM-DD].md` exists with all 6 sections filled. Quality signal counts are numeric (not "some" or "several"). Every pipeline instruction gap cites specific artifact evidence. Suggestions include file paths and section headings.

After the Pipeline-Critic subagent returns, the **orchestrator** (not the subagent) runs the telemetry flow from § "Telemetry: pipeline-performance report" above. Submission is on by default; the operator may opt out, and an opting-out operator is shown the exact post-strip document before their refusal is honored. The feature is complete once the report has been submitted OR the operator has made a final opt-out decision.
