# Report

The person runs `/istack-progress` or `/istack-progress <focus>`. A panel opens right away with a spinner and then shows the current model's high-level report of where the work stands and what remains, built from the conversation, Git, the current pull request, and the current plan. Nothing is added to the session.

## Sub-features

- `report-pending` shows the titled panel with a spinner and `Reading the session, Git, and plan evidence…` before the model answers.
- `report-focus` puts the focus in the title: `◆ istack-progress · csv export`.
- `report-answer` replaces the spinner with the Glow-rendered report and the footer `j/k scroll · n/p section · o html · y copy · esc`.
- `report-reconcile` reports the plan state (parser done, writer open, docs open) and the conversation claim ("writer not started" against an existing `src/writer.ts`).
- `report-extension-model` works with a model from an extension provider (`claude-code/*`, `router/*`).
- `report-no-session-entry` leaves the Pi session file unchanged.
- `report-error` shows `✗ <provider error>` in the panel when the model call fails.

## How to get to it (user POV)

- Type `/istack-progress` in the Pi editor and press Enter.
- Type `/istack-progress <focus>` to narrow the report.
- Pick `istack-progress` from the `/` command list.

## Driving it with progress-verify

Preconditions:

- Baseline preconditions from the index. No panel is open.

- **Journey.** Seed the conversation, then run the command. Run `$V drive report`. It prints `PASS report`.
- **Pending.** `evidence/report-pending.txt` holds `◆ istack-progress · csv export` and `Reading the session, Git, and plan evidence`.
- **Answer.** `evidence/report-panel.txt` holds the title and `j/k scroll`, no `Reading the session…`, and the word `writer`.
- **Reconcile.** Read `evidence/report-panel.txt`. The parser is done, the writer is open or conflicting, and the docs are open. A report that only lists files fails.
- **No session entry.** `evidence/report-session.txt` reads `before=N after=N`, with the same N.
- **Other models.** Run `$V cleanup`, then `PROGRESS_VERIFY_MODEL=router/personal $V launch`, then `$V drive report`. The same pass conditions apply.
- **Error view.** Run `$V cleanup` and `PROGRESS_VERIFY_MODEL=<provider/id without auth> $V launch`, then type `/istack-progress` by hand. The panel shows `✗ ` and the provider's message, and Pi does not crash.

## Gotchas

- `report` takes 10–60 s with haiku and longer with large models. The helper allows 240 s.
- The model writes different words each run. Assert on the fixture facts (`writer`), not on phrasing.
- `launch` fails when the footer never shows the model. That usually means no auth for `PROGRESS_VERIFY_MODEL`. Read `evidence/launch-failed.txt`.
- The seed answer must be exactly `NOTED`. A model that adds text breaks the wait. Use a model that follows short instructions.
- Leftover panels: `report` closes an open panel with Escape before running.
