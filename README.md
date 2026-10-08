# istack-where-are-you

Global Pi extension that asks the required `show-me` skill for an ephemeral, high-level view of current progress and remaining work.

## Usage

```text
/istack-where-are-you
/istack-where-are-you payment flow
```

`/istack-where-are-you` snapshots the current compaction-aware conversation, records whether the main agent is active, and collects read-only Git state, live metadata for the current GitHub pull request, and the most recently active `planning-with-files` folder under `docs/`. It starts an ephemeral Pi child process with the current model and sends a literal `/skill:show-me` invocation pinned to the installed skill file.

The extension supplies status evidence, not a presentation template. It asks `show-me` to explain where the work stands and what remains, then sends the skill's complete response to Glow without extracting or rearranging it. The skill chooses whether a diagram, tree, prose, Markdown sections, or another supported visual best explains the current state.

Glow runs non-interactively with paging disabled, wraps to the panel's content width, and uses the light or dark style matching Pi's active theme. The rendered report body requests ANSI italics throughout. In the managed Ghostty setup, that selects MonoLisaCode's real italic face and its `ss01` script forms; the extension itself does not select a terminal font.

The result appears in an opaque, bordered panel anchored at the right-center of the terminal. Every row is background-painted—even across Glow's ANSI resets—so concurrent main-thread output cannot show through it. Reports open at the top. Up/Down scroll only the skill response; in Pi's fullscreen TUI mode, the mouse wheel does the same while the pointer is over the panel. The title, scroll hint, and border remain fixed.

The latest user request and active conversation define scope. The plan supplies the work breakdown, while progress, findings, Git, and pull-request checks provide completion evidence. Newer explicit user decisions override stale plan text, unrelated dirty files do not become invented work, and material unresolved workstreams stay visible above implementation minutiae.

## Boundaries

- The child process receives no tools, extensions, context files, or other discovered skills; only the exact installed `show-me` skill is loaded.
- Evidence collection runs only read-only Git and GitHub CLI commands and reads at most the three recognized planning documents from the most recently modified planning folder.
- The child uses `--no-session`, and the terminal overlay is never appended to the main Pi session.
- The extension does not impose headings, ordering, counts, icons, diagram structure, or a prose template on the skill response.
- No report, history, or extension state is persisted to disk.
- Escape dismisses the overlay and cancels only the side call.
- Reports created while the main agent is active include every session entry available at invocation; still-running operations remain unresolved unless the evidence proves their outcome.
