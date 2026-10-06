# Domain-Source Adapters

How the `domain-context-mapper` (Stage 01.2) reaches the operator's scattered business knowledge —
the Notion pages, wikis, and docs a product brief is implicitly written against. The design is
an **adapter registry with an `input/` fallback**: use a live connector when one is configured;
otherwise structure an operator-provided export. The agent's job — a structured
`domain-context.md` — is identical regardless of which adapter supplies the raw material.

## Resolution order (the mapper follows this)

1. **Configured live connector** for a source named in `constitution.md` § "Target context" →
   Domain knowledge sources. Prefer this — it reads the current state directly.
2. **`input/` dump fallback** — any `input/**` files the operator exported (Markdown, HTML, PDF,
   CSV). Always available; requires the operator to gather pages once per run.
3. **Neither** → record the needed area under `domain-context.md` § "Gaps"; it becomes a Stage-02
   assumption the operator fills. Never invent the knowledge.

## Adapters

| Source | Live connector | How the mapper uses it | Fallback |
|---|---|---|---|
| **Notion** | Notion MCP connector, or an integration token with read scope on the workspace | Query the pages/databases the product brief implicates (search by the brief's domain terms), read their content | Operator exports the relevant pages (Markdown/PDF) into `input/` |
| **Confluence** | Confluence MCP/REST connector | Fetch spaces/pages by key or search | Export/space dump into `input/` |
| **Google Docs / Drive** | Drive MCP connector | Read named docs / a folder | Download into `input/` |
| **Public docs site / help center** | `WebFetch` (the mapper has it) | Fetch the specific doc URLs the operator names | Save pages into `input/` |
| **Anything else** (wiki, SharePoint, PDFs) | — | — | `input/` dump is the universal path |

## Configuring a connector

Connectors are **not** part of jacquard_sober itself — they are MCP servers / tokens the operator
wires into their Claude Code environment. Record what's available in `constitution.md`:

```
- Domain knowledge sources: Notion workspace "ALAGO Product" (Notion MCP connector configured);
  fallback exports in input/domain/
```

If a connector is configured, the `domain-context-mapper` (which has `WebSearch`/`WebFetch`, and
whatever MCP read tools are present) uses it. If not, it reads `input/`. The mapper must **cite the
source page** for every rule/claim either way, so the map stays auditable regardless of adapter.

## Privacy

Do not copy secrets, credentials, API keys, or personal customer data into `domain-context.md` —
reference that such data exists and where, without reproducing it. Decline connector scopes broader
than read access to the pages the run needs.

## Product / functionality sources

The product/functionality dimension (how a reference product the operator wants to emulate actually works) is ingested by the built-in
`product-mapper` (`agents/product-mapper.md`) using the `product-map/` module — the UX Intelligence
Map schemas. When scope marks it `reference-product`, the mapper crawls the reference product's docs (base URL from
`constitution.md` § "Target context"), matches them to app routes, and — browser capability
permitting (same opt-in as the Browser-Verifier) — captures the relevant pages. If the operator
already has a product map from their own tooling, they drop it in `input/product/` and the mapper
**normalizes** it instead of crawling. Parameterize the module by filling three records
(`product-map/schemas/{01_product_ontology,03_mapping_job,16_test_environment_profile}`); see
`product-map/README.md`.
