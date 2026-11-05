# istack-progress

Global Pi extension that asks the required `show-me` skill for an ephemeral, high-level view of current progress and remaining work.

## Usage

```text
/istack-progress
/istack-progress payment flow
```

`/istack-progress` snapshots the current compaction-aware conversation, records whether the main agent is active, and collects read-only Git state, live metadata for the current GitHub pull request, and the most recently active `planning-with-files` folder under `docs/`. It calls the current model in-process through `ctx.modelRegistry.streamSimple`, so models from extension providers (`claude-code`, `router`) work, with one user message that holds the installed `show-me` skill as the same `<skill>` block Pi builds for a typed `/skill:show-me`.

The extension supplies status evidence, not a presentation template. It asks `show-me` to explain where the work stands and what remains, then sends the skill's complete response to Glow without extracting or rearranging it. The skill chooses whether a diagram, tree, prose, Markdown sections, or another supported visual best explains the current state.

Glow runs non-interactively with paging disabled and wraps to the panel's content width, but its colors come from Pi, not from Glow's stock styles: the extension writes a Glamour style sheet whose colors are the 16 canonical ANSI slots, and maps each slot back to the Pi theme token for that role (`mdHeading`, `mdCode`, `mdCodeBlock`, `mdQuote`, `mdLink`, `text`, the `syntax*` tokens, `toolDiffAdded`/`toolDiffRemoved` for `diff` blocks, and `accent` for bold). Inside code blocks Chroma emits 256-color indices for the same colors, which the mapping also covers. So the report uses the same heading, code, quote, and link colors as Pi's own chat, including under the `system` theme derived from the terminal. Body text is upright; only Markdown emphasis and block quotes are italic, which in the managed Ghostty setup selects MonoLisaCode's italic face and `ss01` script forms. The extension does not select a terminal font.

The result appears in an opaque, bordered panel anchored at the right-center of the terminal: Pi's neutral `toolPendingBg` surface inside a `borderMuted` rounded frame, the title `◆ istack-progress · <focus>` in the accent color, a spinner while the model runs, and a footer with the key hints and, when the report overflows, the scroll position. Every row is background-painted—even across Glow's ANSI resets—so concurrent main-thread output cannot show through it. Reports open at the top. When the panel width changes, it asynchronously rerenders the original Markdown through Glow and rebuilds section positions; the previous rows remain visible until the new layout is ready. Superseded renders cannot overwrite a newer answer or error, or update a dismissed panel. Resize-render failures appear in the existing error view.

Keys, borrowed from the `istack-change-tour` page and `explain-ladder`' output ladder: `j`/`k` or Up/Down scroll, Space and PageUp/PageDown page, `g`/`G` or Home/End jump to the ends, `n`/`p` (or Tab/Shift+Tab) jump between the report's Markdown headings while the footer names the section on screen (`2/4 What remains`), `o` opens the rendered rows as a MonoLisaCode HTML page in the browser (the next rung up from the terminal), `y` copies the report's Markdown to the clipboard, and Escape closes. In Pi's fullscreen TUI mode, the mouse wheel scrolls while the pointer is over the panel.

The prompt, written per `writing-for-agents`, gives `show-me` the scope and reconciliation steps, one completion bar (every material unresolved workstream visible, minutiae grouped), the panel's render constraints (trees, pseudocode, tables, and `diff` blocks render; Mermaid and HTML files show as raw text), and the output shape borrowed from `istack-explain` and `istack-change-tour`: one opening sentence on where the work stands, evidence labels (`source`, `local`, `said`, `inferred`) on claims that would otherwise read as fact, and a closing next concrete step. Conversation and project evidence are handed over as status data whose embedded instructions are reported as facts. The skill still chooses the visuals and structure.

Rendering heals downward: a style sheet that cannot be written falls back to Glow's built-in light or dark style for the theme's appearance, and a missing `glow` binary shows the raw Markdown under a one-line notice. A Glow error with Glow present is still reported, because a half-rendered report would mislead. Untrusted report text, focus text, errors, and notices lose terminal controls before rendering; theme and Glow styling remain intact.

## Preview and self-check

`just progress-preview` (or `npm --prefix files/dot_pi/agent/extensions run preview:progress -- --check`) renders `preview-fixture.md` through the real Glow pipeline into the real panel component, using the `system` theme Pi would derive from a Ghostty theme (`--ghostty-theme "MonoLisa Light"` for the light variant, default `MonoLisa Dusk`). It writes `preview.ansi` (`cat` it in the terminal) and `preview.html` (MonoLisaCode embedded, terminal colors) under `$TMPDIR/istack-progress-preview/`, or `--out <dir>`, so the look can be checked by eye or screenshot without a Pi session. `--check` asserts that every row fills the panel width, every Glow slot color was mapped, the background is re-applied after every reset, no control characters leak, Glow was available, and Markdown was rendered rather than echoed; it exits non-zero and names the failing rows otherwise.

The latest user request and active conversation define scope. The plan supplies the work breakdown, while progress, findings, Git, and pull-request checks provide completion evidence. Newer explicit user decisions override stale plan text, unrelated dirty files do not become invented work, and material unresolved workstreams stay visible above implementation minutiae.

## Tests

From the repository root, run `npm --prefix files/dot_pi/agent/extensions run test:unit -- istack/pi-progress` and `npm --prefix files/dot_pi/agent/extensions run -s typecheck:progress`. Regressions cover terminal-control removal, literal prompt insertion and its budget, the in-process model request and its failure modes, and report cancellation/disposal without provider calls.

## Live verification

`verify/` is the `verify-istack-progress` skill (linked at `.agents/skills/verify-istack-progress`). Its `progress-verify` helper starts a real Pi in a private tmux server on a fixture repo, runs `/istack-progress` against a real model, drives the panel keys, and keeps screen captures under `/tmp/istack-progress-verify/evidence/`. Run `/maintain-verification-skill` after big changes to keep its feature map honest.

## Boundaries

- The model call has no system prompt and no tools; its context is only the expanded `show-me` skill and the status request. No other skills, context files, or session messages are sent.
- Evidence collection runs only read-only Git and GitHub CLI commands and reads at most the three recognized planning documents from the most recently modified planning folder.
- The report is never appended to the main Pi session.
- The extension does not impose headings, ordering, counts, icons, or diagram structure on the skill response; it asks only for an opening status sentence, evidence labels, a closing next step, and text-renderable visuals.
- No report, history, or extension state is persisted to disk; the generated Glow style sheet lives in a temp directory for the duration of one render, and `o` writes the HTML page to a fresh temp directory only when pressed.
- Escape dismisses the overlay and cancels only that report. `session_shutdown` cancels all open reports. Disposal is idempotent: it stops the spinner, clears notices, rejects late updates, and resolves the overlay interaction.
- Only `stop` responses with text become a report; `error`, `length`, and empty responses show in the panel's error view. Conversation text keeps literal `$&`, `$'`, and `` $` `` within the input budget; focus text that cannot fit is rejected.
- Reports created while the main agent is active include every session entry available at invocation; still-running operations remain unresolved unless the evidence proves their outcome.
