# Knowledge: Slice S01

_Feature: pantry-tracker · Slice: S01 · Research pass: 2026-10-05_

## Pinned versions (non-negotiable for this slice)

| Library / runtime | Pinned version | Last verified | Version source |
|---|---|---|---|
| fastapi | 0.115.0 | 2026-10-05 | tech-stack.md |
| htmx | 2.0.2 | 2026-10-05 | tech-stack.md |

## API / library reference

### FastAPI form handling

**Source:** [FastAPI tutorial: Form data](https://fastapi.tiangolo.com/tutorial/request-forms/)
**Signature / shape:**
```
async def create(name: Annotated[str, Form()], best_before: Annotated[date, Form()])
```
Needs `python-multipart` installed — otherwise a 422/AssertionError at startup.

## Gotchas and footguns

- HTMX 2 no longer sends `hx-target` for `hx-boost` forms by default — set it explicitly.
