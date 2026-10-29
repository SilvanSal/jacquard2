# Source facts for problem views

These standard-library extractors index declarations and source syntax for the view composer. They never import or execute inspected project code, contact a provider, install dependencies, or derive a runtime trace. An extracted foreign key or route is evidence of a declaration, not proof of a deployed database or a registered endpoint. The composer still explains and labels interpretations; it must not turn unresolved observations into asserted relationships.

## Run

From the repository root with Python 3.10+:

```text
python -B itinerary/facts/extract.py itinerary/demo src tests
python -B itinerary/facts/extract.py itinerary/demo src tests --out itinerary/demo/specs/problems/<problem-id>/facts.json
```

The optional source selections are files/directories relative to the extraction root (absolute selections are also accepted when confined to that root). Omit selections to scan all supported files. Use narrow selections for large projects: generated/vendor code is not automatically excluded. The root defines evidence paths, so use the application root, not the extractor directory. Output paths are relative to the current working directory; the output's parent must already exist.

The dispatcher handles Python, SQL, JavaScript and TypeScript (`.py`, `.sql`, `.js`, `.mjs`, `.cjs`, `.ts`, `.tsx`, `.jsx`, `.mts`, `.cts`). It routes each file to the appropriate code extractor and the schema extractor for embedded DDL. The existing `python_facts.py` and its public `extract()` export stay unchanged. Python fact IDs remain compatible with existing view specs and `demo-facts.json`; the dispatcher adds schema and JS facts alongside them.

All APIs expose `extract(root, paths=None) -> {"facts": [...], "errors": [...]}`. The CLI writes formatted UTF-8 JSON to stdout or atomically replaces `--out`. Exit 0 means no reported file errors; exit 1 means a partial catalog was written with errors; exit 2 means a root/selection/output error prevented completion. Check `errors` before composing views. Unsupported files are ignored. Root escapes, including selected source symlinks that resolve outside the root, are rejected.

## Catalog and evidence

Every fact has `id`, `kind`, project-relative slash-separated `path`, positive `line`, and `snippet` (the actual source line, stripped and capped at 240 characters). Additional fields retain the declaration's names, types, targets and expressions. `unresolved: true` with a null target/value or explicit unresolved metadata preserves uncertainty; an absent runtime fact must never be read as proof that no such behavior exists.

IDs follow the existing Python anchor scheme: SHA-256 of `kind`, path, line, zero-based source column and identifying name, separated by NUL, truncated to 12 hexadecimal characters. Language/source prefixes keep independent catalogs distinct: `py-`, `js-`, and `schema-`. IDs are deterministic source anchors; moving or renaming source can change them. They are not durable entity identifiers. Facts sort by `(path, line, kind, id)`; errors sort by `(path, line or 0, message)`. Overlapping selections and identical error reports are deduplicated. No timestamps are emitted.

The view validator accepts these facts through `--facts` without special cases: fact IDs cite their exact source anchors. A catalog's valid shape does not itself prove an interpretation of that source. Grouped key declarations are evidence for ER relationships; cardinalities and identifying semantics require their own justification. No generic evidence-tracking or domain-claim assessment layer is introduced.

## Extractors

`python_facts.py` indexes modules, imports, functions, classes, calls, route-decorator candidates, enum members, state-like string assignments, conditions, raises and explicit returns. It uses `ast` and Python's encoding-cookie support. Class facts include `attributes` and `operations` with direct per-member source citations: class fields, instance assignments on the method receiver, properties and method signatures. Members also carry resolved annotation `type_targets`, including generic and quoted forward references; `Literal` values and `Annotated` metadata are excluded. Annotation types are preserved, not inferred; inherited/generated members are not synthesized, and nested function assignments are excluded. Imports/calls resolve only to exact indexed source definitions; dynamic receivers, external dependencies and shadowed bindings remain unresolved. A leading conventional `src/` is stripped for import names, never evidence paths.

`schema_facts.py` reads common `CREATE TABLE`, inline/table-level constraints, `ALTER TABLE ... ADD [CONSTRAINT ...]` keys, and `CREATE [UNIQUE] INDEX`. Composite keys stay grouped in one fact. Qualified names and quoted identifiers are preserved as names; defaults stay SQL expressions rather than evaluated values. Static Python string constants and JS/TS string/static-template literals are decoded and mapped back to their physical source lines and columns, including adjacent Python literals, escapes and line continuations. Dynamic templates, concatenated runtime expressions and literals whose mapping cannot be established are omitted.

| Schema kind | Declaration fields |
| --- | --- |
| `table` | `table`; ORM facts also have `source: "orm"` |
| `column` | `table`, `column_name`, `type`, `nullable`, `default`, `unresolved` |
| `primary_key`, `unique` | `table`, grouped `columns`; unresolved metadata where necessary |
| `foreign_key` | `table`, `columns`, `target_table`, grouped `target_columns`, `unresolved` when incomplete |
| `index` | `index`, `table`, `columns`, `expressions`, `unique`, `unresolved` |
| `model_candidate` | `model`, `table: null`, `source: "orm"`, `unresolved: true` |

A SQL `nullable: null` means no explicit nullability declaration was found; `default: null` means no default expression was found. Neither assumes database behavior. Functional index expressions are retained in `expressions` and marked unresolved; their identifiers are not invented as column names. This is a bounded DDL reader, not a dialect validator: it skips `CREATE TABLE AS SELECT`, CHECK bodies, ALTER column operations, migration ordering and database-specific procedural syntax. It does not read a live database, run migrations or combine conditional declarations into a final schema.

Python ORM extraction recognizes syntactic model candidates with conventional `Base`/`DeclarativeBase`/`Model` bases, supported `Column`/`mapped_column` calls, `Mapped` annotations and common Django scalar/relation fields. An explicit literal `__tablename__` or `Meta.db_table` is required for a table fact. Columns carry `model`, `field_name`, physical `column_name`, `source: "orm"`, and `column_name_unresolved`, `nullable_unresolved`, `default_unresolved`, `primary_key_unresolved`, `unique_unresolved` flags. `type` retains a declaration expression or field constructor name, not a database-backend type. Unknown defaults retain `default_expression`; JSON-safe literal defaults are preserved. No implicit nullability, default, primary key or table name is supplied.

Literal physical names (`Column('db_id', ...)`, `name=...`, `db_column=...`) are observed. Ambiguous positional names remain unknown. SQLAlchemy literal foreign-key strings name source targets; dynamic targets remain null. Django relation facts retain `target_model` with unknown `target_table`/`target_columns`, because model names do not establish physical targets. A relation without explicit `db_column` has an unknown physical column. When a key's column is unknown, its `columns` may contain the field identifier but the fact remains unresolved. `ManyToManyField` is omitted: no scalar column or automatic join table is invented. Custom fields/types, inherited fields, factories, framework defaults, Meta constraints and table-level ORM constraints are outside the supported subset; matching a conventional name does not prove framework identity.

`js_facts.py` uses a tokenizer rather than a full JavaScript/TypeScript parser. It indexes named functions/classes/methods and direct assigned arrow functions, calls, imports/exports, route candidates and literal choices. Comments, string bodies, static template bodies, regex bodies and JSX text/attributes are hidden from code scanning; template and JSX expression bodies are scanned. Unsupported string escapes remain unknown rather than guessed.

| JS/TS kind | Declaration fields |
| --- | --- |
| `module` | `name`: project-relative file path without its final extension |
| `import` | `name`, `module` specifier (null if computed), `imported`, `resolved_path`, `unresolved`; runtime imports also carry `dynamic: true` |
| `export` | `name`, `imported`, `source`; re-exports carry `resolved_path` and `unresolved` |
| `function`, `class`, `method` | `name`, `qualified_name`; methods carry `owner`, assigned arrows `function_style: "arrow"` |
| `call` | `caller`, `callee`, `target` or null, `unresolved` |
| `route` | `receiver`, `method`, `route`, `handler`, `registration: "candidate"`, `unresolved` |
| `enum_member` | `name`, `enum`, scalar `value` or null, `unresolved` |
| `state_field` | `name`, scalar `value` or null, `unresolved` |

Only root-confined relative imports with indexed files resolve; bare packages, `tsconfig` aliases, package exports, re-export chains and namespace-member calls do not. Named export aliases can resolve to a known source callable. Calls through computed/chained receivers, reassigned or shadowed names stay unresolved. This is conservative lexical matching, not complete scope analysis or type checking. Anonymous callbacks provide caller/scope anchors but do not create named function declarations. Constructors, destructuring, decorators, generics, automatic-semicolon boundaries and advanced TypeScript syntax are not comprehensively parsed.

Routes use conventional receiver names for Express/Fastify-style registrations, including basic Fastify configuration objects. Complete literal paths/methods and simple named/inline handlers can be observed; computed expressions remain unknown. Nested configuration fields do not replace top-level fields; shorthand handlers and method arrays are unsupported. Next `pages/api` paths yield filesystem candidates, preserving bracket parameters and stripping only a final `/index`. Basic `app/api/.../route` named `export function GET`-style declarations are also observed; async exports and other App Router forms are outside that subset. Candidates do not establish actual framework identity or endpoint registration.

Explicit TS enum literals, shallow `as const` object/array choices, simple literal type unions, and status/state/phase/lifecycle fields are indexed. Computed members and implicit enum numbering remain unknown. A type union is evidence of declared choices, not evidence of reachable runtime states. Nested choice objects do not become extra shallow members. A clean `errors` list means no reported read/lexical failure, not complete language coverage.

## Investigation integration (documented only)

`itinerary/problems.py` is intentionally untouched. In `investigate_preamble()`, replace instruction 2's Python-only command and caveat with this single instruction string (quote displayed paths using the surrounding application's existing conventions):

```python
f'2. Extract facts with `python -B "{tools}/facts/extract.py" "{proj}" --out "{facts}"`. Check the catalog errors before composing views. Evidence paths are relative to the project root.'
```

Scanning the project root also includes SQL/migrations and Next.js `pages` directories that the old `code_dirs` list can omit. Where the user selects a narrower source slice, append those source selections before `--out`. Preserve the existing constraint that the investigation may write only inside its problem directory, and the existing view validation step using the saved catalog. This branch supplies groundwork only; it does not change investigation instructions or main-page controls.

## Verification

```text
python -B -m unittest discover -s itinerary/facts -v
```

Tests use temporary source fixtures, exercise invalid files and conservative unresolved results, and check source anchors and repeated extraction. Dispatcher checks include unchanged Python IDs, mixed catalogs, overlapping selections, CLI UTF-8/partial results, confined paths, no project execution, and both existing demo views validated against the expanded catalog. No JavaScript parser package or database server is needed.

The facts suite currently has 71 passing tests. Existing demo views validate against the expanded 75-fact catalog (71 unchanged Python facts plus one table and three columns). A synthetic ER view also cites extracted keys successfully and fails validation if its cited foreign-key fact is removed.
