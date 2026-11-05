# `/istack-progress` verification map

The maintained source for proving what a person sees when they run `/istack-progress`. Read this index, then the feature file, then drive it with `progress-verify` (see `../SKILL.md`).

## Baseline preconditions

- `progress-verify launch` ran and `progress-verify doctor` says `ok`.
- The instance is Pi on the private tmux server `istack-progress-verify`, session `progress-verify`, 160×24, in the fixture repo `/tmp/istack-progress-verify/fixture`.
- The fixture has commit `feat: CSV parser`, an untracked `src/writer.ts`, and `docs/csv-export/task_plan.md` with `- [x] CSV parser`, `- [ ] CSV writer`, and `- [ ] Document the export command`.
- The model is `claude-code/claude-haiku-5-5`, an extension-provided provider, unless `PROGRESS_VERIFY_MODEL` says otherwise.
- `~/.agents/skills/show-me/SKILL.md` exists. `glow` is on PATH, except after `launch --no-glow`.

## Driving conventions

- `t` below means `tmux -L istack-progress-verify`. Read the screen with `t capture-pane -p -t progress-verify`.
- Type commands with `t send-keys -t progress-verify -l '<text>'`, wait 1 s, then send `t send-keys -t progress-verify Enter`. Pi's editor drops an Enter that arrives in the same burst as the text.
- Wait on screen strings, never on fixed sleeps: `◆ istack-progress`, `Reading the session, Git, and plan evidence`, `j/k scroll`, `✗ `.
- Model calls are real. Never stub `ctx.modelRegistry` for a proof; that is what the unit tests do.
- One instance at a time. Never send keys to the person's own Pi or tmux.

## Proof and skip reporting

- Capture the action and the result: the pending panel before the answer, and the screen before and after each key.
- A `✗ ` line in the panel during a journey is a failure. Copy the error text into the report.
- A model that cannot be reached (no auth or quota) is `verified-unreachable` only with the model id and the error text the panel showed.
- `n`/`p` are `SKIP`, not `PASS`, when the report has no Markdown headings. The model chooses the structure.

## Features

| ID | File | What the person sees |
|---|---|---|
| `report` | [report.md](report.md) | spinner, then a titled panel whose report reconciles the conversation, Git, and plan |
| `navigation` | [navigation.md](navigation.md) | `j`/`k`/`g`/`G`/Space/`n`/`p` move the view; the footer shows the section and an 8-dot track |
| `actions` | [actions.md](actions.md) | `y` copies the Markdown, `o` opens the rendered rows in the browser, each with a footer notice |
| `cancel` | [cancel.md](cancel.md) | Escape closes the panel at any time, and a cancelled report never comes back |
| `glow-fallback` | [glow-fallback.md](glow-fallback.md) | without Glow, raw Markdown under a one-line notice instead of an error |
