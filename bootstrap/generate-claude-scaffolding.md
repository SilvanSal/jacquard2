# Bootstrap — Generate `.claude/` Scaffolding

**Run by:** Orchestrator, ONCE per target project, in **two phases**:

- **Phase A — after Stage 00, before Stage 01.** Installs everything that must exist *before the first subagent is dispatched*: the 19 agents, the hooks (+ their libs), `settings.json` (hooks, base permissions, env), and verifies them. Ends with **the one session restart** (a newly created `.claude/agents/` is only loaded at session start; hooks and settings are also snapshotted at start).
- **Phase B — right after Stage 02.5 (Architecture), once the Architect has pinned `tech-stack.md`** (until then it is `_TBD — pinned at Stage 02.5 by the Architect_`; this is greenfield, so there is no earlier path). Pins the tech-stack-dependent parts: test/build `Bash(...)` permission entries and the per-project agent substitutions. Phase B touches **only `permissions` and agent bodies** — never `hooks` — so it needs **no restart**.

Why split: Stage 01 already dispatches named agents (`scope-assessor`, the mappers) and relies on hook-enforced read isolation. Those exist in the target only after bootstrap, so the old "after Stage 01" ordering left Stage 01 with neither. Only the tech-stack-dependent bits genuinely have to wait for Stage 02.5, when the stack is pinned.

**Reads:** `claude-md-template/`, `agents/`, `hooks/`, `product-map/`, `templates/*.md`, the target project's existing state.
**Produces:** a `.claude/` directory in the target project root with subagents, settings, and hook scripts; `specs/.pipeline-state/`.

## Purpose

Turn the playbook (these files) into *target-project-native* Claude Code scaffolding, so subsequent sessions in the target project don't need to re-read this pipeline directory. Each subagent role becomes a `.claude/agents/` entry. Each gate becomes a hook.

## What to produce in the target project

```
<target-project>/
├── .env.example                     # TRACKED: required env var NAMES only, never values (Phase A creates; Phase B updates)
├── CLAUDE.md                        # skeleton written in stage 01
├── tech-stack.md                    # skeleton in stage 01 (`_TBD`); pinned by the Architect at stage 02.5
├── code-style.md                    # skeleton written in stage 01
├── best-practices.md                # skeleton written in stage 01
├── product-map/                     # copied verbatim from the pipeline repo (Phase A; unless the product dimension is never used)
├── itinerary/                       # optional visual progress page, copied verbatim (Phase A); see itinerary/README.md
├── specs/
│   ├── .pipeline-state/             # Phase A creates it. Orchestrator-owned: markers + continue.md (see "Markers")
│   └── ...                          # written by stages 00+
└── .claude/
    ├── settings.json                # permissions + hooks + env
    ├── agents/                      # 19 files, copied verbatim (Phase A)
    └── hooks/
        ├── lib-path.sh              # SOURCED: fail-closed trap, jq-free payload parsing, path normalization
        ├── lib-shell.sh             # SOURCED: quote-aware command splitter/tokenizer for the Bash guards
        ├── require-step-spec.sh     # PreToolUse GATE: no application code without a step-spec for the ACTIVE slice
        ├── require-plan.sh          # PreToolUse GATE: no application code before a slice-plan.md exists
        ├── restrict-writes.sh       # PreToolUse GATE: subagents can't touch control files; per-agent write confinement
        ├── no-bypass-hooks.sh       # PreToolUse GATE (Bash): no --no-verify / -n / HUSKY=0 / hooksPath / hook-file deletion
        ├── guard-bash.sh            # PreToolUse GATE (Bash, subagents only): control-file writes via shell; read-only reviewers
        ├── restrict-reads.sh        # PreToolUse GUARDRAIL (Read): per-agent read-lists, keyed on payload agent_type
        ├── change-guard.sh          # PreToolUse GATE (writes + Bash) while a grex change loop runs: frozen paths and checks stay read-only
        ├── change-guard.py          # its decision helper (run through run-python.sh)
        ├── stop-after-handoff.sh    # Stop: reminder after a handoff commit
        ├── run-python.sh            # launcher: first WORKING of python3 / python / py -3 (skips the Windows Store stub)
        ├── validate-state.py        # SubagentStop (--hook) + standalone: bookkeeping consistency check
        ├── itinerary-events.sh      # SubagentStart/SubagentStop observer: agent-run log for the itinerary page (never blocks)
        ├── itinerary-inbox.sh       # UserPromptSubmit: attaches the actions queued from the itinerary map to the person's next message (never blocks)
        ├── preflight-check.sh       # standalone: jq / git / python (/ PyYAML) / gh present?
        └── test-hooks.sh            # standalone: regression suite asserting each hook's decision
```

(There is no `.claude/.state/` any more: the markers moved to `specs/.pipeline-state/`, see "Markers".)

## Agents are pre-authored — copy, don't distill

Subagent definitions live at `agents/[name].md`. **Copy them into `.claude/agents/` in the target project.** Do NOT re-derive them from `pipeline/*.md` — the pre-authored versions are the source of truth and are designed to stay consistent across projects.

> The repo-root `agents/` directory is **not** loaded by Claude Code; only `.claude/agents/` (project) or a plugin are. Until Phase A has run **and the session has been restarted**, `subagent_type: "scope-assessor"` etc. do not resolve.

### Agents to copy (19)
```
agents/scope-assessor.md
agents/context-mapper.md
agents/domain-context-mapper.md
agents/product-mapper.md
agents/schema-drafter.md
agents/architect.md
agents/stack-researcher.md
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
agents/report-writer.md
agents/pipeline-critic.md
```

### Per-project substitutions (Phase B)
The pre-authored files are almost project-agnostic. Only these vary and are resolved in **Phase B**:

| Token | Substitute with | Source |
|---|---|---|
| `[feature]` / `[N]` / `[ID]` / `[SHAs]` / `[URL]` | runtime values | left as literal in the agent; the orchestrator fills them at dispatch time |
| Test/build `Bash` entries for the Coder / Handoff-Writer | scoped `Bash(<tool>*)` entries added to **`settings.json` `permissions.allow`** (not to the agent's `tools:`; see below) | `tech-stack.md` |
| `mcp__BROWSER_MCP__*` in `browser-verifier.md` | the wildcard for the browser-automation MCP server actually configured in the target project, e.g. `mcp__playwright__*` (run `/mcp` to get the server name; the prefix is `mcp__<server>__`) | the project's configured MCP servers |

**Do not narrow tool lists beyond the pinned tech-stack.** If `tech-stack.md` pins `pytest`, add `Bash(pytest*)` to `permissions.allow` (or `ask`); if it doesn't, omit.

**Where Bash scoping can and cannot live.** The subagent `tools:` field is an allowlist of *tool names*; the Claude Code docs do **not** document command specifiers there — a specifier such as `Bash(git push *)` in `tools`/`disallowedTools` applies to (removes/grants) the **whole** `Bash` tool, and the docs point to `permissions` rules for command-level scoping. Two consequences:
1. That is why the reviewers and the Browser-Verifier declare a **bare `Bash`** in their frontmatter — a `Bash(git diff:*)`-style specifier there is not a reliable scoping mechanism. (The Browser-Verifier's "validator only" Bash use is a prompt rule; `guard-bash.sh` fences it only against control-file writes.) The read-only restriction is enforced by `guard-bash.sh`, which, for `agent_type` `code-reviewer` / `security-reviewer`, allows only read-only `git` inspection (diff/log/show/status/blame/…) plus trivial filters, and denies redirects. Do **not** widen it with tech-stack test runners; reviewers inspect the diff, they do not run the suite.
2. Command-level allow/ask/deny lives in `settings.json` `permissions` — which is **session-wide**, not per-agent.

If `browser-verifier.md`'s `mcp__BROWSER_MCP__*` is left unsubstituted it silently resolves to no browser tools — either substitute the real server prefix or do not bootstrap that agent.

### Model overrides
Default is `sonnet`. The **critical-thinking stages are pinned to `opus`** — they make structural judgments downstream stages cannot revisit cheaply, or are the place where getting it wrong is most expensive:
- `schema-drafter` (Stage 02) — interprets the under-specified product brief against the context and surfaces the implicit assumptions; the single most reasoning-heavy point in jacquard_sober (the analog of the discovery pipeline's Conception).
- `architect` (Stage 02.5) — chooses the system architecture (drivers → candidates → decision matrix → ADRs). The most expensive decision to reverse, since every feature, phase and slice inherits it.
- `spec-author` (Stage 03), `phase-planner` (Stage 04.5) and `slice-planner` (Stage 05) — structural decisions downstream stages inherit (phase ordering fixes what ships first and which architecture components come online when).

Keep the reviewers, the coder, and the mechanical stages (scope-assessor, context-mapper, domain-context-mapper, product-mapper, **stack-researcher**, step-researcher, handoff-writer, verifiers, pipeline-critic) on `sonnet` — they execute against already-settled structure or gather/relay evidence (the stack-researchers are a parallel web-research fan-out that reports sourced evidence and recommends nothing, so the cheaper tier is the right one), and the reviewers' parallel dispatch benefits from faster, cheaper runs. The agent frontmatter is the source of truth for each; this note just records the rationale.

`report-writer` runs on `haiku`: it only turns finished artifacts into a short plain-language summary — no judgment, so the cheapest tier is enough.

**Aliases vs pinned model IDs (a conscious choice).** The agents use the floating aliases `sonnet` / `opus` rather than dated full IDs. Claude Code's `model` field accepts either an alias (`sonnet`, `opus`, `haiku`, `fable`) or a full ID (e.g. `claude-opus-5`). Aliases are chosen deliberately here for **portability** — a project bootstrapped today keeps tracking the current best model in each tier without editing 19 files each model generation. The tradeoff is **reproducibility**: an alias can silently resolve to a newer model over time, so two runs months apart are not guaranteed to use the same weights. If a target project needs strict reproducibility (e.g. an audited pipeline), substitute the full model ID for each agent's `model:` at bootstrap and record the pin in `tech-stack.md`. Default to aliases unless the project asks for pinning.

### Constraints that must survive the copy
- **All reviewers are read-only.** No Write/Edit in `tools:`; Bash confined by `guard-bash.sh` (above).
- **Browser-Verifier runs end-of-feature only, never per slice.** The skill description and agent description already say this — do not edit it out.
- **The Coder's code writes are gated by hooks, not by a narrowed `tools:` list** (the `tools:` field is tool-level, not path-level). `require-plan.sh` + `require-step-spec.sh` refuse application-code `Write`/`Edit` until a plan and the active slice's step-spec exist; the `settings.json` `ask` entries add a human confirmation on top. These rules are **session-wide**, not per-agent (per the Claude Code subagents docs) — which is fine, because the Coder is the only agent that writes application code.
- **Per-agent write confinement is a hook, NOT `settings.json`.** `settings.json` permissions are session-wide, so a "handoff.md-only" rule would restrict *every* agent — there is no per-agent path scope in `settings.json` or in `tools:`. `restrict-writes.sh` keys on payload `agent_type`: it confines the Handoff-Writer to `specs/*/slices/*/handoff.md` + `specs/*/session-log.md`, the Stack-Researcher to `specs/architecture/landscape/**`, the Architect to `specs/architecture/**` **excluding `landscape/**`** + the root `tech-stack.md`, and denies **every** subagent writes to the pipeline's control files (below). Do not claim `settings.json` scopes anything per-agent — it does not.

## Markers and identity (read this before touching the hooks)

**`agent_type` is the identity.** Claude Code puts `agent_type` (and `agent_id`) in a PreToolUse payload **only when the call fires inside a subagent**; main-thread (orchestrator) calls have neither (unless the session was started with `--agent`). Every hook keys on it: per call, race-free under parallel fan-out, and not dependent on the orchestrator remembering anything. "No `agent_type`" therefore means "the orchestrator".

**Markers live in `specs/.pipeline-state/`** (not `.claude/.state/`). `.claude/` is a protected path — writes there are never auto-approved, so the old location made *every* orchestrator marker write a permission prompt. `specs/**` is covered by the normal `Edit(specs/**)` allow rule.

| Marker | Written by | Status |
|---|---|---|
| `specs/.pipeline-state/current-stage` = `walking-skeleton` | orchestrator, before dispatching the Stage 04.7 Coder; **reset to `orchestrator` when 04.7 ends** | **REQUIRED.** Opens the code-write gate for the Coder (and the main thread) before any slice-plan exists. Subagents cannot write it, and the window is honoured only for `agent_type` `coder`/absent. |
| `specs/.pipeline-state/active-slice` (`S01`, `S02a`, …) | orchestrator, at the start of each slice | **REQUIRED** during slice execution: scopes `require-step-spec.sh` to *that* slice's step-spec and the Coder's read-list to that slice. A malformed value (not `S0N`) makes the gate deny rather than be used as a glob. |
| `specs/.pipeline-state/current-stage` = a role slug | orchestrator, before a dispatch | **OPTIONAL fallback** identity for old Claude Code builds that don't send `agent_type`. A stale value can mis-confine the orchestrator (e.g. a left-over `handoff-writer`) — if you write it, reset it to `orchestrator` after the subagent returns. |
| `specs/.pipeline-state/continue.md` | orchestrator, **at every stage transition, gate opening and recorded answer batch** (template `templates/continue.md`); also on overflow / the Phase-A restart | **TRACKED** resume pointer — always current, so a different person/machine/account can continue (`00-START-HERE.md` § "Picking up someone else's project"). The two markers above are git-ignored; a resumer recreates them from this file. |

**Protected control files — a subagent can never write these.** `restrict-writes.sh` (Write/Edit/MultiEdit/NotebookEdit) and `guard-bash.sh` (Bash) deny, for any call carrying `agent_type`: `specs/.pipeline-state/**`, `.claude/hooks/**`, `.claude/settings*.json`, `.claude/agents/**`, and `specs/product-map/approvals.yaml` (the human-approval ledger: only the main-thread orchestrator writes it, and only after the human approves *in chat*). Without this an agent could write `walking-skeleton` into the marker and open its own code gate, or edit the hooks that fence it. Main-thread writes are unaffected.

**Honest limits.** The Write/Edit side is exact (normalized-path match). The Bash side is a **heuristic over command text, not a sandbox**: it splits the command quote-aware and looks for a control-file path together with a write-ish operation (redirect, `tee`, `cp`/`mv`/`rm`/`ln`, `sed -i`, `git checkout|restore|…`, inline `python -c`/`node -e` naming the path). It cannot see through variables (`d=.claude; rm -r $d/hooks`), `cd .claude && rm settings.json`, scripts that write internally, or symlinks. It stops the casual, accidental, or prompt-injected form and leaves a loud, auditable denial. It also does not stop a subagent from writing application code through the shell (`echo > src/x.ts`) — the code gates hook the file-editing tools; the `ask` list and review are the other layers.

## `.claude/settings.json`

```json
{
  "env": {
    "CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH": "2"
  },
  "permissions": {
    "defaultMode": "default",
    "allow": [
      "WebSearch",
      "WebFetch",
      "Bash(git status*)",
      "Bash(git diff*)",
      "Bash(git log*)",
      "Bash(git add*)",
      "Bash(git commit*)",
      "Edit(specs/**)",
      "Edit(input/**)",
      "Edit(reports/**)"
    ],
    "ask": [
      "Edit(**/src/**)",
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
      "Bash(*--no-hooks*)",
      "Bash(*core.hooksPath*)",
      "Edit(**/.env)",
      "Edit(**/.env.local)",
      "Edit(**/.env.production)"
    ]
  },
  "hooks": {
    "PreToolUse": [
      {
        "matcher": "Write|Edit|MultiEdit|NotebookEdit",
        "hooks": [
          { "type": "command", "command": "\"$CLAUDE_PROJECT_DIR\"/.claude/hooks/require-step-spec.sh" },
          { "type": "command", "command": "\"$CLAUDE_PROJECT_DIR\"/.claude/hooks/require-plan.sh" },
          { "type": "command", "command": "\"$CLAUDE_PROJECT_DIR\"/.claude/hooks/restrict-writes.sh" },
          { "type": "command", "command": "\"$CLAUDE_PROJECT_DIR\"/.claude/hooks/change-guard.sh" }
        ]
      },
      {
        "matcher": "Bash",
        "hooks": [
          { "type": "command", "command": "\"$CLAUDE_PROJECT_DIR\"/.claude/hooks/no-bypass-hooks.sh" },
          { "type": "command", "command": "\"$CLAUDE_PROJECT_DIR\"/.claude/hooks/guard-bash.sh" },
          { "type": "command", "command": "\"$CLAUDE_PROJECT_DIR\"/.claude/hooks/change-guard.sh" }
        ]
      },
      {
        "matcher": "Read",
        "hooks": [
          { "type": "command", "command": "\"$CLAUDE_PROJECT_DIR\"/.claude/hooks/restrict-reads.sh" }
        ]
      }
    ],
    "Stop": [
      {
        "hooks": [
          { "type": "command", "command": "\"$CLAUDE_PROJECT_DIR\"/.claude/hooks/stop-after-handoff.sh" }
        ]
      }
    ],
    "SubagentStop": [
      {
        "hooks": [
          { "type": "command", "command": "\"$CLAUDE_PROJECT_DIR\"/.claude/hooks/run-python.sh \"$CLAUDE_PROJECT_DIR\"/.claude/hooks/validate-state.py --hook" }
        ]
      },
      {
        "hooks": [
          { "type": "command", "command": "\"$CLAUDE_PROJECT_DIR\"/.claude/hooks/itinerary-events.sh stop", "async": true, "timeout": 30 }
        ]
      }
    ],
    "SubagentStart": [
      {
        "hooks": [
          { "type": "command", "command": "\"$CLAUDE_PROJECT_DIR\"/.claude/hooks/itinerary-events.sh start", "async": true, "timeout": 30 }
        ]
      }
    ],
    "UserPromptSubmit": [
      {
        "hooks": [
          { "type": "command", "command": "\"$CLAUDE_PROJECT_DIR\"/.claude/hooks/itinerary-inbox.sh", "timeout": 15 }
        ]
      }
    ]
  }
}
```

Why each part is the way it is:

- **`Edit(...)`, never `Write(...)`, for path rules.** Claude Code accepts `Write(path)` rules but **never consults them**; only `Edit(path)` / `Read(path)` rules are evaluated, and an `Edit` rule covers *all* built-in file-editing tools (Write, Edit, MultiEdit, NotebookEdit). A `Write(src/**)` rule would silently do nothing.
- **No `Write(.claude/**)` / `Read(**)` allows.** `.claude/` (except `.claude/worktrees`) is a *protected path*: writes there are never auto-approved whatever the allow list says (prompt in `default`/`acceptEdits`, classifier in `auto`), so such a rule is pointless — expect a one-time batch of prompts when Phase A writes `.claude/`, and approve them. Reads (and Grep/Glob) need no permission in `default` mode, so `Read(**)` is noise.
- **Path scoping.** Allow/ask/deny paths are **cwd-relative** (`specs/**` means `<cwd>/specs/**`; the session is assumed to run from the project root). `**/src/**` matches a `src` directory at any depth. **Adapt `Edit(**/src/**)` to the project's real source layout** (`app/`, `lib/`, `packages/*/src/`, …) — the hooks gate code by *exclusion* (anything not under `specs/`, `input/`, … is code), but this rule is the human-confirmation layer, and it only fires where it matches. Move it to `allow` once you trust the loop; keep it in `ask` for the interactive-confirmation posture.
- **`"$CLAUDE_PROJECT_DIR"/.claude/hooks/…`**, quoted — the documented way to reference project hooks regardless of the cwd Claude happens to be in (and safe for paths with spaces). Hooks must be executable (`chmod +x`); on Windows they run through Git Bash.
- **Matcher is an unanchored regex on the tool name.** `Write|Edit|MultiEdit|NotebookEdit` is spelled out so intent is explicit (note `Write|Edit` alone would also match `NotebookEdit`). `NotebookEdit` carries `notebook_path`, not `file_path`; every hook treats it as the write target. The `Read` matcher does **not** cover Grep, Glob, or Bash reads.
- **`CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH: "2"`.** Subagents can nest (3 layers by default). The constitution's rule is depth ≤ 1 below a stage agent: *orchestrator → stage agent → at most one Explore-style helper*. Depth `2` allows exactly that and stops a stage agent's helper from fanning out further (each layer re-reads context and multiplies cost). Raise it only deliberately.
- **`SubagentStop` → `run-python.sh … validate-state.py --hook`.** `python3` is often missing (or the Windows Store stub); `run-python.sh` finds a *working* interpreter (`python3`, `python`, `py -3`, verified by executing a trivial `-c`) and, if none exists, emits a non-blocking `systemMessage` instead of failing silently. `--hook` mode is silent when consistent and, on ERRORs, prints JSON with `systemMessage` (shown to the user) and `hookSpecificOutput.additionalContext` (fed back to Claude). See the table below for what this does and doesn't guarantee.
- **`SubagentStart` / `SubagentStop` → `itinerary-events.sh` (optional; the itinerary page).** An observer, never a gate: it appends one JSON line per subagent start/stop to `specs/.pipeline-state/events.jsonl` (tracked: the run history travels with the repo) and rebuilds `itinerary/state.json` in the background; it always exits 0 and prints nothing (a `SubagentStop` exit 2 / `decision` would keep the subagent running). `async: true` keeps it off the critical path. If you leave the itinerary out, omit these two entries and the script.
- **`change-guard.sh` in both `PreToolUse` groups (optional; grex's change loop).** Listed after the other gates so their decisions are unchanged. It exits before reading the payload unless `specs/changes/active.json` exists, so it costs nothing outside a change loop. In a repository bootstrapped without these entries (or a plain repository viewed with grex), the Scout request tells Claude to hand the person the one `settings.json` snippet that enables it (`{"matcher": "Write|Edit|MultiEdit|NotebookEdit|Bash", …}`), and `state.json` reports whether the guard appears installed (`change_guard.installed`).
- **`UserPromptSubmit` → `itinerary-inbox.sh` (optional; the itinerary page's Ask/Brief actions).** The page queues an action in `specs/.pipeline-state/inbox.jsonl`; this hook adds the oldest undelivered ones (max 3, ≤ ~9,000 characters — Claude Code caps an injected string at 10,000) to the person's next message as `hookSpecificOutput.additionalContext` (plus a `systemMessage` the person sees) and marks them delivered. It adds context only: it always exits 0 (exit 2 would block the person's prompt) and prints nothing on any problem. **Not** `async` — the context must be in place before Claude reads the prompt; the fast path (no pending action) returns before Python starts. If you leave the itinerary out, omit this entry and the script.
- **`Edit(**/.env)` etc. are listed explicitly, not as `.env*`,** so the real secret files stay un-editable by the agents while the tracked, value-free `.env.example` remains writable by the orchestrator.
- **The `deny` Bash rules are defense in depth** for the hook-bypass flags; `no-bypass-hooks.sh` is the real check (a permission pattern can't see `-n` or `HUSKY=0`).

**Spike caveat.** The optional Stage-02.5 architecture spike runs the Coder (throwaway, `spikes/architecture/`) *before* the stack is pinned, so its `Bash` commands are not yet in `permissions` — expect permission prompts, or run Phase B early for the chosen candidate and re-run it after Stage 02.5 finalizes.

Replace the `Bash(npm*)` / `Bash(pytest*)` / etc. lines with whatever test/build tool `tech-stack.md` pins for this project — that is the Phase B step. Delete the ones that don't apply. Don't leave unused entries — the ask list is load-bearing (every entry is an extra permission prompt otherwise).

## Hook scripts

**`hooks/` is the single source of truth — copy, don't re-type.** All hook scripts are pre-authored in the pipeline repo's `hooks/` directory. Copy each one **verbatim** — including the two sourced libs and `run-python.sh` — into `.claude/hooks/`, then `chmod +x`. Do NOT paste them from memory or re-derive them from the prose here. If anything in this doc disagrees with a file in `hooks/`, **the file wins.**

| Hook | Registered as | What it does |
|---|---|---|
| `lib-path.sh` | sourced | Fail-closed `EXIT` trap, jq-free payload parsing (grep fallback), JSON deny output, **path normalization** (backslashes, `C:\`/`/c/`/`/mnt/c/`, `./` `../`, repo-root strip), root-anchored exemptions, marker readers. |
| `lib-shell.sh` | sourced | Quote-aware command splitter/tokenizer + "does this segment write to path X" heuristic, shared by the two Bash guards. |
| `require-step-spec.sh` | PreToolUse `Write\|Edit\|MultiEdit\|NotebookEdit` | **Gate.** Blocks application-code writes when no `step-spec.md` exists for the **active** slice. Exempt (at the **repo root only**, after normalization): `specs/`, `input/`, `spikes/`, `reports/`, `product-map/`, `PIPELINE_IMPROVEMENT_CRITIQUE/`, `.claude/`, and the root files `CLAUDE.md` / `tech-stack.md` / `code-style.md` / `best-practices.md`. `src/components/input/x.tsx`, `tests/specs/x.ts`, and paths outside the project are **not** exempt. Open during Stage 04.7 (marker, Coder only). |
| `require-plan.sh` | same | **Gate.** Blocks application-code writes when no `slice-plan.md` exists for any feature. Same exemptions and skeleton window. |
| `restrict-writes.sh` | same | **Gate.** For any call with `agent_type`: denies the protected control files (above). Also per-agent confinement keyed on `agent_type` (fallback: optional marker) — the Handoff-Writer may write only `handoff.md` / `session-log.md`; the Stack-Researcher only `specs/architecture/landscape/**`; the Architect only `specs/architecture/**` (not `landscape/**`) + the root `tech-stack.md`. The Spec-Author is not confined (it writes `architecture-deviation.md`); `spikes/**` stays exempt from the code gates. Main thread unaffected. |
| `no-bypass-hooks.sh` | PreToolUse `Bash` | **Gate.** Splits the command on `; && \|\| \| & newline $( )` (quote-aware) and judges only segments that run `git commit/push/merge/rebase/…` (allowing leading `VAR=…` and `git -c …`), set a hook-skipping env var, or delete/move/truncate hook files. Flags: `--no-verify` (and abbreviations), `--no-gpg-sign`, `--no-hooks`, `-n` in any short-flag cluster of `git commit` (`-nm`, `-an`, …; **not** inside a quoted `-m` value), `HUSKY=0`, `HUSKY_SKIP_HOOKS`, `SKIP=…`, `core.hooksPath` (config or `-c`), `rm`/`mv`/`truncate`/`find -delete`/`git rm` on `.git/hooks/*` or `.husky/*`. `grep -rn "--no-verify" docs/` is fine. Recurses into `bash -c "…"`. Unparseable payload → scans the raw payload (fail-closed). |
| `guard-bash.sh` | PreToolUse `Bash` | **Gate, subagents only.** Denies control-file writes through the shell, and confines `code-reviewer`/`security-reviewer` to read-only `git` inspection. Heuristic, not a sandbox (see "Honest limits"). |
| `change-guard.sh` (+ `change-guard.py`) | PreToolUse `Write\|Edit\|MultiEdit\|NotebookEdit` and `Bash` | **Gate while a change loop runs (optional, grex).** No-op unless `specs/changes/active.json` exists (written by `python itinerary/changes.py activate <id>`, removed by `deactivate`; see `itinerary/CHANGE-LOOP.md`). While it exists — for the main thread and subagents alike — it denies writes to the change's frozen paths, its check files (existing tests are read-only by default) and its own records (`active.json`, `change.json`, `scope.json`, `review.json`), with a short reason: edits by path, Bash by obvious writes (redirections, `tee`, `rm`/`mv`, `cp` destinations, `sed -i`, `git checkout/restore`, formatters, inline `python -c` …). Running the checks is allowed. The decision is in `change-guard.py` (via `run-python.sh`); fails **closed** (exit 2) while a change is active and the helper cannot run. Heuristic over the command text, like `guard-bash.sh`; the loop's progress records (`frozen_touched`) are the second line. Omit both entries if you leave grex out. |
| `restrict-reads.sh` | PreToolUse `Read` | **Guardrail.** Enforces the load-bearing "must not read" rules from each agent's read-list, keyed on payload `agent_type` (fallback: optional marker). Architect and Stack-Researcher are denied only `best-practices.md` / `code-style.md`. Fails **open** on an internal error but says so via `systemMessage`. |
| `stop-after-handoff.sh` | Stop | Reminder only (does not block): nudges the orchestrator to auto-advance after a handoff commit. |
| `run-python.sh` | launcher | Runs a script with the first Python 3 that actually executes. `--probe` prints it. In `--hook` mode with no Python, emits a non-blocking `systemMessage` and exits 0. |
| `validate-state.py` | `SubagentStop` (`--hook`) + standalone | Deterministic consistency check of the pipeline's own bookkeeping. **Standalone** (orchestrator runs it at session start and at each slice boundary): prints WARN/ERROR lines, exit 1 on ERROR — *this* is the authoritative gate. **`--hook`**: silent when consistent; on ERRORs prints one JSON object (`systemMessage` + `additionalContext`) and exits 0. |
| `itinerary-events.sh` | `SubagentStart` + `SubagentStop` (`async`) | **Observer (optional).** Logs each subagent start/stop (agent_type, agent_id, active slice, the first 600 chars of its last message) to `specs/.pipeline-state/events.jsonl` for the itinerary page and rebuilds `itinerary/state.json` in the background. Always exit 0, silent, never blocks; writes only once `specs/.pipeline-state/` exists. |
| `itinerary-inbox.sh` | `UserPromptSubmit` | **Context adder (optional).** Delivers the Ask/Brief actions queued from the itinerary map (`specs/.pipeline-state/inbox.jsonl`) with the person's next message: oldest first, max 3 and ≤ ~9,000 chars per prompt, each delivered once (inbox rewritten atomically before anything is printed). Output is the documented `{"hookSpecificOutput":{"hookEventName":"UserPromptSubmit","additionalContext":…},"systemMessage":…}`. Logic lives in `itinerary/actions.py` (`hook`), launched through `run-python.sh`. Always exit 0, silent on any problem; does nothing unless an undelivered action exists. |
| `preflight-check.sh` | standalone (Phase A) | Verifies `jq` + `git` (required), a **working** Python 3 (warn; **required** if `product-map/` is used, together with PyYAML), `gh` (optional). Dependency-free. |
| `test-hooks.sh` | standalone (Phase A, dev/CI) | Regression suite: pipes fixture JSON through each hook and asserts the decision (including exemption-bypass, control-file, hook-bypass, no-jq and crash→exit 2 cases). Sets `CLAUDE_PROJECT_DIR` to a temp dir per case. |

**What `SubagentStop` output does and does not do.** Per the hooks docs: plain stdout from a `SubagentStop` hook goes only to the debug log, and exit 1 is a non-blocking notice. The mechanisms that actually surface something are JSON `systemMessage` (shown to the user), `hookSpecificOutput.additionalContext` (injected as context at the end of the turn — it is subagent-end feedback and may not reach the orchestrator verbatim), `decision:"block"` + `reason` (keeps the subagent running — deliberately **not** used here: it would make a finished subagent loop on a desync it didn't cause), and exit 2. So the hook is an **early-warning layer**; the orchestrator's standalone `validate-state.py` run at each slice boundary remains the gate, and `00-START-HERE.md` makes a non-zero exit a stop.

**Fail-closed, and what that means.** Claude Code treats a hook that exits with anything other than 0 or 2, fails to start (127), or prints malformed JSON as a **non-blocking** error — the tool call **proceeds**. So every *gate* hook (`require-*`, `restrict-writes`, `no-bypass-hooks`, `guard-bash`) arms an `EXIT` trap *before* sourcing its libs: if it ends without a deliberate allow/deny — missing lib, syntax slip, unexpected `set -e` abort, missing `jq` that the fallback can't cover — it exits **2** (block). `restrict-reads.sh` is a guardrail and uses the open variant (exit 0 + a visible `systemMessage`); a read-list slip costs context quality, not safety. All hooks read the payload from **stdin** (`input=$(cat)`), never from an environment variable, and fall back to grepping the raw payload if `jq` is absent — they never silently turn into "allow everything". After any change to a hook, run `bash hooks/test-hooks.sh`.

**Orchestrator responsibilities:**
- Write `specs/.pipeline-state/current-stage` = `walking-skeleton` before dispatching the Stage 04.7 Coder, and reset it to `orchestrator` when 04.7 ends (an open skeleton marker keeps the code gate open; `validate-state.py` warns if it lingers after a slice-plan exists).
- Write `specs/.pipeline-state/active-slice` (`S0N`) at the start of each slice.
- Keep `specs/.pipeline-state/continue.md` current and committed (every stage transition, gate opening, answer batch).
- Optionally write the role slug to `current-stage` before a dispatch (fallback identity only); reset it to `orchestrator` afterwards.
- Only the orchestrator writes `specs/product-map/approvals.yaml`, and only after the human approves in chat.

**What `restrict-reads.sh` does NOT enforce:** grep-only discipline, and reads that go through `Grep` / `Bash(cat …)` / `Glob` (only the `Read` tool is hooked). It is a guardrail against accidental context pollution, not a hard boundary. The matrix marks some cells grep-only (e.g. the Coder on `error-registry.md` / `hallucination-traps.md`); a cover-to-cover `Read` of those can be added to the Coder deny list if that discipline slips — left out of the default to avoid false positives on small files.

## Rules for this bootstrap step

- **Run once per project (Phase A once; Phase B after Stage 02.5, and again after any architecture amend that changes the stack — it is idempotent).** If `.claude/` already exists in the target, do not overwrite. Instead, diff the existing files against the expected structure and surface mismatches to the user; if the user already has their own `settings.json`, merge the `hooks` / `env` / `permissions` entries above into it rather than replacing it.
- **Copy pre-authored agents and hooks verbatim.** Do not distill or re-derive them. `agents/` and `hooks/` are the source of truth.
- **Substitute only the documented tokens, in Phase B.** Bash entries from `tech-stack.md`; runtime tokens like `[feature]` / `[N]` stay literal (the orchestrator fills them at dispatch).
- **Do not write into `specs/` content.** Bootstrap creates only `specs/.pipeline-state/` (empty). Specs are the output of stages 00+.
- **Phase A ends with a restart; Phase B does not.** After Phase A, write `specs/.pipeline-state/continue.md` (from `templates/continue.md`; next step: Stage 01, scope-assessor dispatch) and ask the user to start a fresh session so `.claude/agents/`, the hooks and `settings.json` are loaded. This is the single, planned restart. Phase B changes only `permissions` (applied live) and existing agent bodies (picked up on `/agents` reload or the next session start); it must not change `hooks`, because hook edits are only applied after a restart/review.

## Orchestrator dispatch prompt — Phase A (after Stage 00, before Stage 01)

> You are the Bootstrap subagent, **Phase A**. `specs/constitution.md` must exist (Stage 00 done) — if not, stop and report it. You do **not** need `tech-stack.md` yet.
>
> 1. Copy every file under the pipeline's `agents/` to `.claude/agents/` in the target project, verbatim (19 files).
> 2. Copy **every** file under the pipeline's `hooks/` into `.claude/hooks/` verbatim — the 5 gate/guardrail hooks, `stop-after-handoff.sh`, **`lib-path.sh`, `lib-shell.sh`, `guard-bash.sh`, `run-python.sh`**, `validate-state.py`, `itinerary-events.sh`, `itinerary-inbox.sh`, `change-guard.sh` + `change-guard.py`, `preflight-check.sh`, `test-hooks.sh` — and `chmod +x` the `.sh` files. Do NOT re-type or re-derive them. Create `specs/.pipeline-state/` (empty).
> 3. Write `.claude/settings.json` per the template in `bootstrap/generate-claude-scaffolding.md` (hooks, `env`, base permissions). If the project already has one, merge. Adapt `Edit(**/src/**)` to the project's real layout. Leave the tech-stack `Bash(...)` entries out for now (Phase B). Expect Claude Code to prompt for each `.claude/` write (protected path); that is normal.
> 3b. **Grex (optional, recommended).** If the target project is not this pipeline folder itself, copy the pipeline's `itinerary/` directory verbatim to the target root **without `itinerary/demo/`** (the demo is only for the pipeline repo). The `SubagentStart`/`SubagentStop` entries for `itinerary-events.sh` and the `UserPromptSubmit` entry for `itinerary-inbox.sh` in the template above feed it; omit them (and the scripts) to leave the feature out. Also make sure `specs/.pipeline-state/inbox.jsonl` is NOT committed unless you want it (it holds queued prompts with file excerpts): add it to `.gitignore`. Make sure the target's `.gitignore` ignores `itinerary/**/state.json` (derived) and does NOT ignore `specs/.pipeline-state/events.jsonl` (history, tracked).
> 4. Copy the pipeline's `product-map/` directory verbatim into the target project root as `product-map/` (the `product-mapper` and `browser-verifier` read its schemas/prompts/governance at runtime and run `product-map/validate-map.py`). Skip only if the operator has confirmed the product dimension will never be used. The copy includes `schemas/22_approval_ledger.schema.yaml` and `examples/approvals.yaml` (the format of the human approval ledger). The **real** ledger, `specs/product-map/approvals.yaml`, is created later by the orchestrator in Stage 01 and is **orchestrator-only**: `restrict-writes.sh` (Write/Edit) and `guard-bash.sh` (Bash) deny any subagent write to it; it records only what the operator approved in chat. Agents run the validator through `bash .claude/hooks/run-python.sh product-map/validate-map.py …`. `validate-map.py` needs Python 3 + PyYAML (`pip install pyyaml`).
> 5. Run `bash .claude/hooks/preflight-check.sh`. If it exits non-zero (a required tool — `jq`, `git`, or Python/PyYAML when `product-map/` was copied — is missing), surface its output in plain language and STOP; the hooks degrade or fail otherwise.
> 6. Run `bash .claude/hooks/test-hooks.sh`; every assertion must pass. This proves the copied gates fire, kept their stdin wiring, and fail closed. Do not proceed on a failure.
> 7. Create the tracked `.env.example` at the project root (env var **names** the project needs so far, each with a one-line comment, **no values**; if nothing is known yet write just a header comment — Phase B and later stages append). Real secrets live only in the local git-ignored `.env`; make sure `.gitignore` ignores `.env` and `.env.*` except `.env.example`.
> 8. Write `specs/.pipeline-state/continue.md` from `templates/continue.md`: current stage = 00 done, next = Stage 01 (dispatch `scope-assessor`), feature slug if known. Then output the file tree under `.claude/` and tell the user to **restart the session once** (so the new agents/hooks/settings load) and resume. Stop.
>
> Do NOT re-derive agents from `pipeline/*.md`. The `agents/` directory is the source of truth.

## Orchestrator dispatch prompt — Phase B (right after Stage 02.5 pinned `tech-stack.md`)

> You are the Bootstrap subagent, **Phase B**. Read `tech-stack.md` from the target project root. If it is missing, stop and report that Stage 02.5 is incomplete. If it still says `_TBD — pinned at Stage 02.5 by the Architect_` (or `_TBD_`), the Architect has not pinned the stack yet — stop and run Phase B after Stage 02.5.
>
> 1. In `.claude/settings.json` `permissions`, add the test/build `Bash(<tool>*)` entries `tech-stack.md` pins (to `allow` or `ask` as the existing entries are) and **delete** the template entries that don't apply. Do not leave placeholders. Touch **only** `permissions` — never `hooks` or `env`.
> 2. In `.claude/agents/browser-verifier.md`, substitute `mcp__BROWSER_MCP__*` with the real browser-MCP server wildcard (`/mcp` shows the server name), or remove that agent if no browser MCP is configured. Substitute any other documented per-project token; leave `[feature]`-style runtime tokens literal. If the project needs pinned model IDs, apply them here and record the pin in `tech-stack.md`.
> 3. Update `.env.example` with the env var **names** the pinned stack/approved APIs need (names + a one-line purpose each; never values), removing stale ones. Re-run `bash .claude/hooks/test-hooks.sh` (cheap sanity check that nothing in `.claude/hooks/` changed) and `bash .claude/hooks/run-python.sh .claude/hooks/validate-state.py`.
> 4. Output a diff summary of what changed. Phase B is **re-runnable**: after an architecture amend that changes the stack, run it again — it re-pins `permissions` to the new `tech-stack.md`. No restart is needed (permissions apply live; if the session does not pick up an edited agent, run `/agents` or restart). Continue the pipeline.

## Stop conditions

**Phase A:** `.claude/` exists in the target project with `settings.json`, all **19** agent files, and all **17** files of the pipeline repo's `hooks/` — the 2 sourced libs (`lib-path.sh`, `lib-shell.sh`); the 7 `PreToolUse` hooks (`require-step-spec.sh`, `require-plan.sh`, `restrict-writes.sh`, `no-bypass-hooks.sh`, `guard-bash.sh`, `restrict-reads.sh`, `change-guard.sh` with its helper `change-guard.py`; the change guard is a no-op until a grex change loop runs); `stop-after-handoff.sh` (`Stop`); `validate-state.py` (`SubagentStop`, via `run-python.sh`); `itinerary-events.sh` (`SubagentStart`/`SubagentStop` observer; optional); `itinerary-inbox.sh` (`UserPromptSubmit`, delivers the actions queued from the itinerary map; optional, needs `itinerary/actions.py`); and the standalones `run-python.sh`, `preflight-check.sh`, `test-hooks.sh` — copied verbatim and executable; `specs/.pipeline-state/` exists; `product-map/` copied (unless waived); `preflight-check.sh` reports all **required** tools present; `test-hooks.sh` passes with 0 failures; `.env.example` exists (names only); `continue.md` is written; and the user has been told to **restart once**. The orchestrator does not proceed to Stage 01 until the session has been restarted.

**Phase B:** `settings.json` `permissions` contain exactly the tech-stack's test/build `Bash(...)` entries (no unused template entries), `browser-verifier.md` has a real MCP wildcard (or is removed), `test-hooks.sh` still passes, `.env.example` lists the pinned stack's env var names, and the diff summary has been shown. No restart required.
