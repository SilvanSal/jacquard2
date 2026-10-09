# Knowledge: Slice S02

_Feature: pantry-tracker · Slice: S02 · Research pass: 2026-10-06_

## Pinned versions (non-negotiable for this slice)

| Library / runtime | Pinned version | Last verified | Version source |
|---|---|---|---|
| sqlite3 (stdlib) | 3.46 | 2026-10-06 | tech-stack.md |

## API / library reference

### SQLite date comparison

**Source:** https://www.sqlite.org/lang_datefunc.html
ISO-8601 text dates compare correctly as strings: `WHERE best_before <= date(?, '+3 days')`.

## Reuse from earlier slices

- [S01 knowledge](../S01/knowledge.md): date storage as ISO text (reused, not re-researched).
