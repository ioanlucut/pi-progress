# x-where-now

Global Pi extension for an ephemeral implementation-status side view.

## Usage

```text
/where
/where payment flow
```

`/where` snapshots the current compaction-aware conversation, records whether the main agent is active, and collects read-only Git state plus recent `task_plan.md`, `progress.md`, and `findings.md` files under `docs/`. It then applies the installed `show-me` skill with the current model and renders:

```text
Previous -> Now -> Next
```

The report distinguishes completed evidence, current or in-flight progress, remaining work, and blockers or questions. The optional argument narrows the report without hiding status relevant to that focus.

## Boundaries

- The completion receives no tools, so it cannot continue or modify the implementation.
- Evidence collection runs only read-only Git commands and reads matching planning documents.
- The report is rendered in a terminal overlay and is never appended to the Pi session.
- No report, history, or extension state is persisted to disk.
- Escape dismisses the overlay and cancels only the side call.
- Reports created while the main agent is active include every session entry available at invocation; still-running operations are labeled incomplete when the evidence cannot prove their outcome.
