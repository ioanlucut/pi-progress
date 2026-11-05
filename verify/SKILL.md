---
name: verify-istack-progress
description: Prove the `/istack-progress` Pi extension end to end in a real, isolated Pi TUI driven through tmux. A fixture Git repo with a plan, a real model call (an extension-provided `claude-code` model by default), and the bordered report panel with its keys, read back from the screen. Use after changing anything under `files/dot_pi/agent/extensions/istack/pi-progress/`, the `show-me` skill, or Glow, or when `/istack-progress` shows an error or looks wrong.
---

# Verify `/istack-progress`

The surface is a Pi TUI command. `/istack-progress [focus]` opens a bordered overlay at the right-center of the screen:

```text
╭── ◆ istack-progress · csv export ─────────────────╮
│   ⠋ Reading the session, Git, and plan evidence… │   ← pending
│   CSV parser is done, the writer is open, …      │   ← answer (Glow-rendered show-me report)
├──────────────────────────────────────────────────┤
│   j/k scroll · n/p section · o html · y copy · esc   2/4 Remaining ●······· │
╰──────────────────────────────────────────────────╯
```

The report comes from the current model, called in-process with the `show-me` skill and evidence from the session, Git, `gh pr view`, and `docs/**/task_plan.md`. Proof needs a real model turn and a real screen. Unit tests (`npm --prefix files/dot_pi/agent/extensions run test:unit -- istack/pi-progress`) and `just progress-preview --check` cover what can be faked. This skill covers the rest.

Everything runs through one helper in this directory:

```bash
V=files/dot_pi/agent/extensions/istack/pi-progress/verify/progress-verify
```

Isolation: the helper uses a **private tmux server** (`tmux -L istack-progress-verify`), a throwaway fixture repo, and its own Pi session dir under `/tmp/istack-progress-verify/`. It removes the calling agent's `HERDR_*` and `PI_*` variables, so the probe never reports to your Herdr pane. Pi loads extensions globally from `~/.pi/agent/extensions` → this checkout, so the probe runs the code in this checkout, including uncommitted edits. Only one instance at a time: `launch` refuses when one runs. Never drive your own Pi session.

## Launch

```bash
$V launch              # normal
$V launch --no-glow    # glow removed from PATH, for the glow-fallback feature only
# ready: Pi on tmux -L istack-progress-verify session progress-verify, model claude-code/claude-haiku-5-5, fixture /tmp/istack-progress-verify/fixture
```

`launch` builds the fixture repo:
- one commit, `feat: CSV parser`
- an untracked `src/writer.ts`
- `docs/csv-export/task_plan.md`, with the parser checked and the writer and docs open

It then starts `pi --model $PROGRESS_VERIFY_MODEL` in that repo. Ready means the Pi footer shows `(claude-code) claude-haiku-5-5`. Override with `PROGRESS_VERIFY_MODEL=<provider/id>`, `PROGRESS_VERIFY_ROWS` (default `24`: the panel gets 85% of it, so most reports scroll), and `PROGRESS_VERIFY_RUN` (default `/tmp/istack-progress-verify`).

## Doctor

```bash
$V doctor
# ok: progress-verify up, extension from …/files/dot_pi/agent/extensions/istack/pi-progress, pi 1.4.0, model claude-code/claude-haiku-5-5, panel closed
```

Read-only. It fails in these cases:
- the tmux session is not up
- `launch` did not start the session
- `~/.pi/agent/extensions/istack/pi-progress` resolves to another checkout, for example a worktree
- `show-me` is missing
- `glow` is missing on a normal launch
- the footer does not show the model

Run it before the first drive and after any failed drive.

## Drive

```bash
$V drive report         # main journey; the others reuse its open panel
$V drive navigation
$V drive actions
$V drive cancel
$V drive glow-fallback  # needs: cleanup, then launch --no-glow
$V drive all            # report, navigation, actions, cancel
```

Each drive prints `PASS …` or `FAIL <reason>` and exits non-zero on failure. The first drive sends one seed prompt that tells the model the parser is done and the writer is not started, then waits for `NOTED`. The report then has conversation evidence. The feature map in `features/` gives each journey, its handles, and its pass condition.

To drive by hand, use the same handles:
- screen: `tmux -L istack-progress-verify capture-pane -p -t progress-verify`
- keys: `tmux -L istack-progress-verify send-keys -t progress-verify -l '/istack-progress csv export'`, then `… send-keys -t progress-verify Enter`

Stable strings to wait for:
- `◆ istack-progress` (panel open)
- `Reading the session, Git, and plan evidence` (pending)
- `j/k scroll` (footer)
- `✗ ` (error view)
- `Markdown copied` and `Opened in the browser` (action notices)
- `Glow unavailable` (fallback notice)

## Evidence

Everything goes under `/tmp/istack-progress-verify/evidence/` and survives cleanup. Each capture is a `.txt` (plain screen) and `.ansi` (with colors; `cat` it in a terminal).

| File | Proves |
|---|---|
| `report-pending.*` → `report-panel.*` | the action and the result: spinner first, then the titled report that names the open `writer` item |
| `report-session.txt` | the side effect that must **not** happen: Pi session JSONL line count before = after |
| `nav-top/down/end/start/section.*` | `g`, `j`, `G`, `n` move the view; the track reads `●·······` at the top and `·······●` at the end |
| `actions-copied.*`, `clipboard.md` | `y` notice, and the clipboard content written (your clipboard is restored afterwards) |
| `actions-opened.*`, `report.html` | `o` notice, and a copy of the HTML page it wrote under `$TMPDIR/istack-progress-*/` |
| `cancel-pending/escaped/late.*` | Escape closes a pending report, and nothing reopens 15 s later |
| `glow-fallback-panel.txt` | the raw-Markdown fallback under `▏ Glow unavailable (not on PATH)` |

Standards:
- The model call is real, with no mock. A report that only works with a mocked model is not proven.
- The keys are real tmux keystrokes into the real overlay.
- The session-size check and the clipboard and HTML files prove side effects beyond the screen.
- Read `report-panel.txt` yourself. The report must reconcile the fixture: parser done, writer open, and docs open. A report that only names files has not proven the feature.

## Cleanup

```bash
$V cleanup
# cleaned: tmux -L istack-progress-verify stopped, fixture and Pi sessions removed; evidence kept in /tmp/istack-progress-verify/evidence
```

Stops only the private tmux server, which also ends the Pi it started. It removes the fixture, the Pi sessions, the no-glow PATH shim, and the `$TMPDIR/istack-progress-*` dirs that `o` opened during this run, and restores a clipboard saved by an interrupted `actions` drive. Evidence stays. Run it after a failed attempt too. A browser tab that `o` opened stays open; close it yourself.

## Helpers

`progress-verify` (executable): `launch [--no-glow] | doctor | drive <feature> | cleanup`. Its header comment repeats this usage.

Keep this map honest with `/maintain-verification-skill` after big changes to the extension.
