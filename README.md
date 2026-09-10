# x-where-now

Global Pi extension for an ephemeral implementation-status side view.

## Usage

```text
/x-where-now
/x-where-now payment flow
```

`/x-where-now` snapshots the current compaction-aware conversation, records whether the main agent is active, and collects read-only Git state plus recent `task_plan.md`, `progress.md`, and `findings.md` files under `docs/`. It starts an ephemeral Pi child process with the current model and sends a literal `/skill:show-me` invocation pinned to the installed skill file. Pi's native Markdown renderer displays only a compact status path:

```text
Previous
  ↓
Now
  ↓
Next
```

A blocker appears only when the evidence shows one. If the model adds prose around its fenced diagram, the extension discards that noise before rendering. The optional argument narrows the report without hiding status relevant to that focus.

## Boundaries

- The child process receives no tools, extensions, context files, or other discovered skills; only the exact installed `show-me` skill is loaded.
- Evidence collection runs only read-only Git commands and reads matching planning documents.
- The child uses `--no-session`, and the terminal overlay is never appended to the main Pi session.
- No report, history, or extension state is persisted to disk.
- Escape dismisses the overlay and cancels only the side call.
- Reports created while the main agent is active include every session entry available at invocation; still-running operations are labeled incomplete when the evidence cannot prove their outcome.
