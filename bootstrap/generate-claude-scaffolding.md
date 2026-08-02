# Bootstrap — Generate `.claude/` Scaffolding

**Run by:** Orchestrator, ONCE per target project, after stage 01 (Ingest Context) has produced the triad (brownfield). For greenfield, run it after stage 03 pins `tech-stack.md`.
**Reads:** `claude-md-template/`, `pipeline/*.md`, `templates/*.md`, the target project's existing state.
**Produces:** a `.claude/` directory in the target project root with subagents, settings, and hook scripts.

## Purpose

Turn the playbook (these files) into *target-project-native* Claude Code scaffolding, so subsequent sessions in the target project don't need to re-read this pipeline directory. Each subagent role becomes an `.claude/agents/` entry. Each gate becomes a hook.

## What to produce in the target project

```
<target-project>/
├── CLAUDE.md                        # already written in stage 01
├── tech-stack.md                    # already written in stage 01
├── code-style.md                    # already written in stage 01
├── best-practices.md                # already written in stage 01
├── specs/                           # already written / will be written by stages 03+
│   └── ...
└── .claude/
    ├── settings.json                # permissions + hooks
    ├── agents/
    │   ├── scope-assessor.md
    │   ├── context-mapper.md
    │   ├── domain-context-mapper.md
    │   ├── product-mapper.md
    │   ├── schema-drafter.md
    │   ├── spec-author.md
    │   ├── phase-planner.md
    │   ├── slice-planner.md
    │   ├── step-researcher.md
    │   ├── coder.md
    │   ├── code-reviewer.md
    │   ├── security-reviewer.md
    │   ├── browser-verifier.md
    │   ├── system-verifier.md
    │   ├── handoff-writer.md
    │   └── pipeline-critic.md
    ├── hooks/
    │   ├── require-step-spec.sh     # PreToolUse: block Write/Edit outside specs/ without a step-spec
    │   ├── require-plan.sh          # PreToolUse: block Write if no slice-plan.md exists
    │   ├── no-bypass-hooks.sh       # PreToolUse: block --no-verify / --no-gpg-sign
    │   ├── restrict-reads.sh        # PreToolUse: enforce per-agent read-lists per current stage marker
    │   ├── stop-after-handoff.sh    # Stop: remind session to end after handoff.md is written
    │   ├── preflight-check.sh       # standalone: verify jq/git/gh present (run once at bootstrap; no jq dependency itself)
    │   ├── validate-state.py        # standalone: deterministic check that pipeline bookkeeping is consistent (run at session-start + each slice boundary)
    │   └── test-hooks.sh            # standalone: smoke test asserting each gate hook's deny/allow decision
    └── .state/
        └── current-stage            # single-line marker: orchestrator writes this before each subagent dispatch
```

## Agents are pre-authored — copy, don't distill

Subagent definitions live at `agents/[name].md`. **Copy them into `.claude/agents/` in the target project.** Do NOT re-derive them from `pipeline/*.md` — the pre-authored versions are the source of truth and are designed to stay consistent across projects.

### Agents to copy (16)
```
agents/scope-assessor.md
agents/context-mapper.md
agents/domain-context-mapper.md
agents/product-mapper.md
agents/schema-drafter.md
agents/spec-author.md
agents/phase-planner.md
agents/slice-planner.md
agents/step-researcher.md
agents/coder.md
agents/code-reviewer.md
agents/security-reviewer.md
agents/browser-verifier.md
agents/system-verifier.md
agents/handoff-writer.md
agents/pipeline-critic.md
```

### Per-project substitutions
The pre-authored files are almost project-agnostic. Only these tokens vary and must be substituted during copy:

| Token | Substitute with | Source |
|---|---|---|
| `[feature]` / `[N]` / `[ID]` / `[SHAs]` / `[URL]` | runtime values | left as literal in the agent; the orchestrator fills them at dispatch time |
| `tools: ... Bash` in `coder.md` / `code-reviewer.md` / `security-reviewer.md` / `handoff-writer.md` | scoped Bash allowlist | `tech-stack.md` |

**Do not narrow tool lists beyond the pinned tech-stack.** If `tech-stack.md` pins `pytest`, add `Bash(pytest*)`; if it doesn't, omit.

### Model overrides
Default is `sonnet`. The **critical-thinking stages are pinned to `opus`** — they make structural judgments downstream stages cannot revisit cheaply, or are the place where getting it wrong is most expensive:
- `schema-drafter` (Stage 02) — interprets under-specified feedback against the context and surfaces the implicit assumptions; the single most reasoning-heavy point in jacquard_sober (the analog of the discovery pipeline's Conception).
- `spec-author` (Stage 03) and `slice-planner` (Stage 05) — structural decisions downstream stages inherit.

Keep the reviewers, the coder, and the mechanical stages (scope-assessor, context-mapper, domain-context-mapper, phase-planner, step-researcher, handoff-writer, verifiers, pipeline-critic) on `sonnet` — they execute against already-settled structure or gather/relay, and the reviewers' parallel dispatch benefits from faster, cheaper runs. The agent frontmatter is the source of truth for each; this note just records the rationale.

### Constraints that must survive the copy
- **All reviewers are read-only.** No Write/Edit in `tools:`.
- **Browser-Verifier runs end-of-feature only, never per slice.** The skill description and agent description already say this — do not edit it out.
- **Coder gets path-scoped Write/Edit/Bash via `settings.json`**, not via narrowed `tools:` in its frontmatter.
- **Handoff-Writer's `Write` is scoped to `specs/**/handoff.md`** via `settings.json` (the agent file lists Write generally; `settings.json` scopes it).

## `.claude/settings.json`

```json
{
  "permissions": {
    "defaultMode": "default",
    "allow": [
      "Read(**)",
      "Grep(**)",
      "Glob(**)",
      "WebSearch",
      "WebFetch",
      "Bash(git status)",
      "Bash(git diff*)",
      "Bash(git log*)",
      "Bash(git add*)",
      "Bash(git commit*)",
      "Write(specs/**)",
      "Write(.claude/**)",
      "Edit(specs/**)"
    ],
    "ask": [
      "Write(src/**)",
      "Edit(src/**)",
      "Bash(npm*)",
      "Bash(pnpm*)",
      "Bash(pytest*)",
      "Bash(cargo*)"
    ],
    "deny": [
      "Bash(rm -rf*)",
      "Bash(git push --force*)",
      "Bash(git reset --hard*)",
      "Bash(*--no-verify*)",
      "Bash(*--no-gpg-sign*)",
      "Write(.env*)",
      "Edit(.env*)"
    ]
  },
  "hooks": {
    "PreToolUse": [
      {
        "matcher": "Write|Edit",
        "hooks": [
          { "type": "command", "command": ".claude/hooks/require-step-spec.sh" },
          { "type": "command", "command": ".claude/hooks/require-plan.sh" }
        ]
      },
      {
        "matcher": "Bash",
        "hooks": [
          { "type": "command", "command": ".claude/hooks/no-bypass-hooks.sh" }
        ]
      },
      {
        "matcher": "Read",
        "hooks": [
          { "type": "command", "command": ".claude/hooks/restrict-reads.sh" }
        ]
      }
    ],
    "Stop": [
      {
        "hooks": [
          { "type": "command", "command": ".claude/hooks/stop-after-handoff.sh" }
        ]
      }
    ]
  }
}
```

Replace the `Bash(npm*)` / `Bash(pytest*)` / etc. lines with whatever test/build tool `tech-stack.md` pins for this project. Delete the ones that don't apply. Don't leave unused entries — the ask list is load-bearing (every entry is an extra permission prompt otherwise).

## Hook scripts

**`hooks/` is the single source of truth — copy, don't re-type.** All hook scripts are
pre-authored in the pipeline repo's `hooks/` directory. Copy each one **verbatim** into
`.claude/hooks/` (same rule as `agents/`), then `chmod +x`. Do NOT paste them from memory
or re-derive them from the prose here — that is exactly how the two copies drifted before
(this doc used to embed full code that fell out of sync with `hooks/`). If anything in this
doc disagrees with a file in `hooks/`, **the file wins.**

| Hook | Registered as | What it does |
|---|---|---|
| `require-step-spec.sh` | PreToolUse `Write\|Edit` | Blocks application-code writes when no `step-spec.md` exists for the **active** slice. Always allows writes under `specs/`, `.claude/`, `input/`, `spikes/`, and the triad root files. |
| `require-plan.sh` | PreToolUse `Write\|Edit` | Blocks application-code writes when no `slice-plan.md` exists for any feature. Same path exclusions. |
| `no-bypass-hooks.sh` | PreToolUse `Bash` | Blocks any Bash command passing `--no-verify` / `--no-gpg-sign` / `--no-hooks`. |
| `restrict-reads.sh` | PreToolUse `Read` | Enforces the load-bearing "must not read" rules from each agent's read-list, keyed on the current-stage marker. |
| `stop-after-handoff.sh` | Stop | Reminder only (does not block): nudges the orchestrator to auto-advance after a handoff commit. |
| `preflight-check.sh` | standalone (run once at bootstrap) | Verifies `jq` + `git` (required) and `gh` (optional) are present. Dependency-free — no `jq`, no `set -e`. |
| `validate-state.py` | standalone (session start + each slice boundary) | Deterministic check that pipeline bookkeeping is internally consistent. |
| `test-hooks.sh` | standalone (dev/CI) | Smoke test: pipes fixture JSON through each gate hook and asserts its deny/allow decision. |

**All four PreToolUse gate hooks read their payload from STDIN** (`input=$(cat)`), NOT from
an environment variable, and parse it defensively (`jq … 2>/dev/null || true`) so malformed
input degrades to permissive. This matters: Claude Code treats a hook exiting non-zero as a
*non-blocking* error and lets the tool call through — i.e. a crashing hook **fails open**, so
a gate hook must never crash. After any change to a hook, run `bash hooks/test-hooks.sh`
(it asserts every deny/allow case, including the ones that would silently regress if the
stdin wiring broke again).

**Convention — stage marker (`restrict-reads.sh`):** before dispatching any subagent, the
orchestrator writes the subagent's role slug to `.claude/.state/current-stage`. The hook
consults this marker; if it's missing or holds `orchestrator`, the hook is permissive (the
orchestrator is allowed broad reads). The `00-START-HERE.md` hard rules require this write —
a missing marker is an orchestrator bug, not a permission bug.

**Orchestrator responsibilities (for `restrict-reads.sh`):**
- Before each subagent dispatch, `Write(.claude/.state/current-stage)` with the agent's role slug.
- During slice execution, also `Write(.claude/.state/active-slice)` with the slice ID in `S0N` form (e.g. `S01`, `S02a`) so the Coder deny rule can scope to the active slice.
- After a subagent returns, either leave the markers (next dispatch overwrites) or clear them back to `orchestrator`.

**What `restrict-reads.sh` does NOT enforce:** grep-only discipline, and reads that go through `Grep` / `Bash(cat …)` / `Glob` (only the `Read` tool is hooked). It is a guardrail against accidental context pollution, not a hard boundary. The matrix marks some cells grep-only (e.g. the Coder on `error-registry.md` / `hallucination-traps.md`); a cover-to-cover `Read` of those can be added to the Coder deny list if that discipline slips — left out of the default to avoid false positives on small files.

## Rules for this bootstrap step

- **Run once per project.** If `.claude/` already exists in the target, do not overwrite. Instead, diff the existing files against the expected structure and surface mismatches to the user.
- **Copy pre-authored agents verbatim.** Do not distill or re-derive them from `pipeline/*.md`. The pre-authored versions in `agents/` are the source of truth.
- **Substitute only the documented tokens.** Bash allowlists from `tech-stack.md`; runtime tokens like `[feature]` / `[N]` stay literal (orchestrator fills them at dispatch).
- **Pin the tool allowlist to this project's actual tech stack.** Read `tech-stack.md` to decide which `Bash(xxx*)` entries to include.
- **Do not write into `specs/`.** Specs are the output of stages 03+, not of bootstrap.
- **After scaffolding is generated, stop.** The orchestrator does not immediately proceed to stage 03. The bootstrapped `.claude/` must be loaded by the current session's context before stage 03 can proceed — this is the one exception where the orchestrator pauses for the user to start a fresh session so the new `.claude/` hooks and settings take effect.

## Orchestrator dispatch prompt (this stage)

> You are the Bootstrap subagent. Read `tech-stack.md` from the target project root (it must exist and not be `_TBD_` — if it's missing, stop and report that stage 01 is incomplete; if it's `_TBD_`, this is greenfield — run bootstrap after stage 03 pins the stack).
>
> Your job:
> 1. Copy every file under the pipeline's `agents/` to `.claude/agents/` in the target project.
> 2. Substitute per-project tokens per the "Per-project substitutions" table in `bootstrap/generate-claude-scaffolding.md` (only Bash allowlists vary — everything else stays verbatim).
> 3. Write `.claude/settings.json` per the template in this file. Copy every hook script **verbatim** from the pipeline repo's `hooks/` directory into `.claude/hooks/` — do NOT re-type or re-derive them; `hooks/` is the single source of truth (same rule as `agents/`). Create an empty `.claude/.state/` directory (markers are created on demand by the orchestrator, not at bootstrap).
> 4. Pin Bash allowlist entries in `settings.json` to match `tech-stack.md`. Delete unused entries — do not leave placeholders. Make all hook scripts executable (`chmod +x`). Then run `bash .claude/hooks/test-hooks.sh`; every deny/allow assertion must pass before proceeding (this confirms the copied gate hooks actually fire and didn't lose their stdin wiring in the copy).
> 5. Copy `hooks/preflight-check.sh` to `.claude/hooks/preflight-check.sh`, make it executable, and run it once. It checks that `jq` and `git` (required by the gate hooks) and `gh` (optional, Stage-10 issue submission) are installed. If it exits non-zero (a required tool is missing), surface its output to the user in plain language and STOP — the hooks will faceplant otherwise. Do not proceed to stage 03 until required tools are present.
> 6. Copy `hooks/validate-state.py` to `.claude/hooks/validate-state.py`, make it executable. It is a standalone (not a registered Claude Code hook) deterministic state-consistency checker the orchestrator runs at session-start and at each slice boundary; see `00-START-HERE.md`. No need to run it now (no slices exist yet).
> 7. Copy the pipeline's `product-map/` directory verbatim into the target project root as `product-map/` (the `product-mapper` and `browser-verifier` read its schemas/prompts/governance at runtime). Skip only if the operator has confirmed the product dimension will never be used.
>
> Do NOT re-derive agents from `pipeline/*.md`. The `agents/` directory is the source of truth.
>
> When done, output the file tree under `.claude/` and a note that the user should start a fresh session so the new `.claude/` hooks and settings take effect before stage 03. Stop.

## Stop condition

`.claude/` exists in the target project with settings.json, all 16 agent files, and **8 hook scripts (executable)** — the 5 registered hooks (`require-step-spec.sh`, `require-plan.sh`, `no-bypass-hooks.sh`, `restrict-reads.sh`, `stop-after-handoff.sh`) plus the 3 standalones (`preflight-check.sh`, `validate-state.py`, `test-hooks.sh`) — all copied verbatim from the pipeline repo's `hooks/`, a `.state/` directory, and a final message to the user to start a fresh session so the bootstrapped `.claude/` is active for stage 03. `preflight-check.sh` has been run and reports all **required** tools (`jq`, `git`) present; `test-hooks.sh` has been run and all assertions pass; any missing required tool was surfaced and resolved before proceeding.
