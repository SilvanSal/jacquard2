# Landscape: data-store

_Written by a `stack-researcher` (Stage 02.5) · Researched: 2026-10-02_

> Demo file — illustrative only.

- **SQLite 3.46** — transactional, single file, in the Python standard library — https://www.sqlite.org/transactional.html (accessed 2026-10-02)
  - atomic commit survives a power loss mid-write — https://www.sqlite.org/atomiccommit.html
  - WAL mode: readers do not block the writer — https://www.sqlite.org/wal.html
  - what can still corrupt it (network drives, copying an open file) — https://www.sqlite.org/howtocorrupt.html
- **JSON file** — no transactions; a crash mid-write can corrupt the file — reasoning
- **DuckDB 1.1** — analytical engine; single writer — https://duckdb.org/docs/connect/concurrency (accessed 2026-10-02)
