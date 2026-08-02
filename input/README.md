# input/ — Your Materials

Put materials here that help describe **the change you want** and **the business/product it lives
in** — a ticket or feedback note, exported domain docs, a product map, wireframes, API specs, or
reference documents. jacquard_sober reads what it needs at Stage 01 (Ingest Context), guided by the
scope assessment.

Unlike the discovery-oriented Jacquard, this pipeline does **not** do literature research — it does
not need academic papers. What helps most here is context about *your* software and *your* business.

## Accepted file types

| Type | Examples | Used for |
|---|---|---|
| `.md` / `.txt` | The feedback/ticket, briefs, notes, exported wiki pages | The request + domain/business context |
| `.pdf` / `.docx` | Exported Notion/Confluence pages, product docs, proposals | Domain/business context |
| `.xlsx` / `.csv` / `.tsv` | Cost tables, schedules, datasets, business rules in tables | Domain rules, structured data |
| `.png` / `.jpg` | Wireframes, mockups, screenshots of the current product | UX intent, current behavior |
| `.yaml` / `.json` | OpenAPI specs, config schemas | Existing API/contract reference |
| `.zip` | Codebase snapshot (if not pointing at a live repo) | Code context |

## Recommended sub-folders

```
input/
├── feedback/        # the request itself — ticket, customer note, feedback doc
├── domain/          # exported business/domain knowledge (the domain-source-adapter fallback)
├── product/         # an operator-provided product/functionality map (when scope needs it)
├── wireframes/      # mockups, screenshots of current behavior
└── specs-raw/       # existing OpenAPI specs, schema files, config templates
```

## What NOT to put here

- Secrets, API keys, credentials, `.env` files
- Personal customer data you don't want consolidated into the domain map
- Code you intend to ship — that belongs in the target project repo

## Lifecycle

| Stage | Action |
|---|---|
| 01.1 Feedback intake | The orchestrator reads the request materials → `specs/feedback-brief.md` |
| 01.0 Scope-Assessor | Decides which context dimensions to ingest and how deep |
| 01.2 Context-Mapper | Reads the target codebase (or `input/` code refs) → `specs/context-map.md` + triad |
| 01.2 Domain-Context-Mapper | Reads a configured connector, else `input/domain/**` → `specs/domain-context.md` |
| 02 Schema-Drafter | Reads the maps to draft the schema + surface implicit assumptions |

**Domain sources:** if a live connector (Notion/Confluence/Docs) is configured in
`constitution.md` § "Target context", the Domain-Context-Mapper uses it directly; otherwise export
the relevant pages into `input/domain/`. See `bootstrap/domain-source-adapters.md`.

You may add materials any time before Stage 03. Materials added later won't influence the current
feature's specs unless the run re-enters from Stage 01.
