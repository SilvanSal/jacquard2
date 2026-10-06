# input/ — Your Materials

Put materials here that help describe **what you want built** and **the business/product it lives
in** — notes or a brief, mockups, examples of products you like, exported domain docs, a product map,
API specs, or reference documents. jacquard_sober reads what it needs at Stage 01 (Intake), guided
by the scope assessment. You don't need a polished brief: your own words in chat are enough, and
anything here just gives it more to be faithful to.

Unlike the discovery-oriented Jacquard, this pipeline does **not** do literature research — it does
not need academic papers. What helps most is context about *your* idea and *your* business.

## Accepted file types

| Type | Examples | Used for |
|---|---|---|
| `.md` / `.txt` | Idea notes, briefs, exported wiki pages | What to build + domain/business context |
| `.pdf` / `.docx` | Exported Notion/Confluence pages, product docs, proposals | Domain/business context |
| `.xlsx` / `.csv` / `.tsv` | Cost tables, schedules, datasets, business rules in tables | Domain rules, structured data |
| `.png` / `.jpg` | Wireframes, mockups, screenshots of products you like | UX intent, what to emulate |
| `.yaml` / `.json` | OpenAPI specs, config schemas of services you must use | Existing API/contract reference |
| `.zip` | A library or codebase snapshot the product must build against | Existing-asset context |

## Recommended sub-folders

```
input/
├── brief/           # your idea — notes, a one-pager, anything describing what you want
├── domain/          # exported business/domain knowledge (the domain-source-adapter fallback)
├── product/         # a map of a reference product to emulate (when scope needs it)
├── wireframes/      # mockups, screenshots of products you like
└── specs-raw/       # existing OpenAPI specs, schema files, docs of systems you must integrate with
```

## What NOT to put here

- Secrets, API keys, credentials, `.env` files
- Personal customer data you don't want consolidated into the domain map
- Code you intend to ship — that belongs in the project repo

## Lifecycle

| Stage | Action |
|---|---|
| 01.1 Product brief | The orchestrator reads your idea + materials → `specs/product-brief.md` |
| 01.0 Scope-Assessor | Decides which context dimensions to ingest and how deep |
| 01.2 Context-Mapper | Only if existing assets/APIs/docs are here: maps them → `specs/context-map.md` (no target codebase; the stack is chosen later) |
| 01.2 Domain-Context-Mapper | Reads a configured connector, else `input/domain/**` → `specs/domain-context.md` |
| 01.2 Product-Mapper | Only for a reference product: maps it (or normalizes `input/product/**`) |
| 02 Schema-Drafter | Reads the maps + brief to draft the schema and surface implicit assumptions |
| 02.5 Architect | Reads the schema, brief and maps to choose the architecture with you (its research is web-based; it does not need files from you) |

**Domain sources:** if a live connector (Notion/Confluence/Docs) is configured in
`constitution.md` § "Target context", the Domain-Context-Mapper uses it directly; otherwise export
the relevant pages into `input/domain/`. See `bootstrap/domain-source-adapters.md`.

You may add materials any time before Stage 02. Materials added later won't influence the current
feature's schema, architecture or specs unless the run re-enters from Stage 01.
