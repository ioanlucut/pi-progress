# Cancel

Escape closes the panel at any time. During the spinner it also cancels the model call, and a cancelled report never reopens or shows an error later. The main agent is never cancelled.

## Sub-features

- `cancel-answer` Escape closes a finished report.
- `cancel-pending` Escape during the spinner closes the panel and cancels the call.
- `cancel-no-late` no panel and no `✗` appear after the cancel.
- `cancel-no-session-entry` the session file does not grow.
- `cancel-shutdown` quitting Pi with reports open cancels them all (unit-tested; not driven here).

## How to get to it (user POV)

- Press Escape while the panel is open, with or without an answer.

## Driving it with progress-verify

Preconditions:

- Baseline preconditions from the index.

- **Journey.** Run `$V drive cancel`. It prints `PASS cancel …`.
- **Answer.** If a panel is open, Escape closes it. `evidence/cancel-closed.txt` has no `◆ istack-progress`.
- **Pending.** Run `/istack-progress`, wait for the spinner (`evidence/cancel-pending.txt`), and press Escape. `evidence/cancel-escaped.txt` has no panel.
- **No late result.** After 15 s, `evidence/cancel-late.txt` has no panel and no `✗ `.

## Gotchas

- The spinner can last under 1 s with a fast model and short evidence. When `cancel` fails with `never saw the pending spinner`, rerun it; with haiku in the fixture the spinner lasts several seconds.
- Escape in the Pi editor with no panel open does nothing harmful, but it is not a proof of `cancel-answer`.
