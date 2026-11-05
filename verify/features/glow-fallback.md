# Glow fallback

When `glow` is not installed, the report still appears: raw Markdown under the notice `▏ Glow unavailable (not on PATH); showing raw Markdown.` A Glow error while Glow is installed stays an error.

## Sub-features

- `glow-missing` no `glow` on PATH gives raw Markdown and the notice, not `✗`.
- `glow-styled` with Glow, the report uses Pi theme colors (proven offline by `just progress-preview --check`).

## How to get to it (user POV)

- Run `/istack-progress` on a machine without `glow` (`brew bundle` installs it).

## Driving it with progress-verify

Preconditions:

- An instance started with `$V launch --no-glow`. Doctor says `glow hidden`.

- **Journey.** Run `$V cleanup`, `$V launch --no-glow`, `$V doctor`, then `$V drive glow-fallback`. It prints `PASS glow-fallback`.
- **Notice.** `evidence/glow-fallback-panel.txt` holds `Glow unavailable (not on PATH)` and the report text.
- **Styled path.** Run `just progress-preview`. Every check prints `✓`.

## Gotchas

- `--no-glow` builds a PATH shim in `/tmp/istack-progress-verify/bin` that links every tool in glow's directory except `glow`. Homebrew tools are still reachable.
- `glow-fallback` runs `report` first, so it needs the same model access.
- Cleanup removes the shim. A normal `launch` after it has Glow again.
