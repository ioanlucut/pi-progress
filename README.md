# pi-progress

Where does a long agent session stand? `/progress` reads the chat, Git, the open pull request, and the plan, then shows a status report in a side panel over [Pi](https://github.com/earendil-works/pi).

```text
chat + git + PR + plan files ──▶ one model call, no tools ──▶ themed side panel
        (read-only)                                            (session unchanged)
```

![The /progress panel over a Pi session](docs/panel.png)

```sh
pi install git:github.com/ioanlucut/pi-progress
npx skills add humanlayer/skills --skill show-me    # the skill that shapes the report
brew install glow                                   # optional: renders the Markdown
```

Then `/reload` in Pi.

[![test](https://github.com/ioanlucut/pi-progress/actions/workflows/test.yml/badge.svg)](https://github.com/ioanlucut/pi-progress/actions/workflows/test.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

The answer to "where are we?" is spread over the chat, the Git tree, the pull request, and a plan file. The report gathers it in one view, never enters the session, so the agent's context stays clean, and works while the agent is still running.

## Use

```text
/progress                  # where the whole session stands
/progress payment flow     # narrow the report to one topic
```

## How it works

```text
evidence (read-only)                      model call (in-process)          panel
────────────────────                      ───────────────────────          ─────
conversation snapshot (compaction-aware)  ┐
git status, diff --stat, last commit      │  one user message:
gh pr view (state, merge state, checks)   ├─▶ <skill show-me> + evidence ─▶ Glow ─▶ Pi theme colors
newest docs/**/task_plan.md, progress.md, │  no system prompt, no tools
findings.md                               ┘
```

- **Evidence over memory.** The report reconciles what was said in the chat with Git, the pull request, and the plan. A newer user decision beats stale plan text; unrelated dirty files do not become invented work.
- **Claims are labelled** `source`, `local`, `said`, or `inferred`, and the report ends with one concrete next step.
- **Any model works**, including ones from extension providers, because the call goes through Pi's own model registry.
- **Themed, not styled.** Glow renders with a generated style sheet whose 16 ANSI slots map back to Pi theme tokens (`mdHeading`, `mdCode`, `syntax*`, `toolDiffAdded`, and the rest), so the report matches Pi's chat colors, including the `system` theme.
- **Degrades instead of failing.** No `glow`: raw Markdown under a one-line notice. A style sheet that cannot be written: Glow's built-in light or dark style.

## Keys

| Key | Action |
| --- | --- |
| `j` `k`, `↑` `↓` | scroll |
| `Space`, `PageUp` `PageDown` | page |
| `g` `G`, `Home` `End` | top / bottom |
| `n` `p`, `Tab` `Shift+Tab` | next / previous heading; the footer names the section on screen |
| `y` | copy the report's Markdown (`pbcopy`, `clip`, `wl-copy`, or `xclip`) |
| `o` | open the panel as an HTML page in the browser |
| `Esc` | close; cancels the report if it is still running |

In Pi's fullscreen mode, the mouse wheel scrolls the panel.

## Settings

| Variable | Default | Effect |
| --- | --- | --- |
| `PI_PROGRESS_FONT` | system monospace | Font family for the `o` HTML page. Its `<Family>-Regular/Italic/Bold/BoldItalic.ttf` files are embedded when found in the user font folder. |
| `PI_PROGRESS_FONT_FEATURES` | none | CSS `font-feature-settings` for that page, e.g. `"calt","ss01"`; any other syntax is ignored. |

## Boundaries

- The model sees only the `show-me` skill and the status request: no other skills, context files, or tools.
- Evidence comes from read-only `git` and `gh` commands and at most three plan files.
- Nothing is written to the session or kept on disk. Glow's style sheet lives in a temp folder for one render; `o` writes one HTML file to a new temp folder.
- `Esc` cancels only that report; a session shutdown cancels all open reports.
- Only a complete text answer becomes a report. Errors, truncated, and empty answers show in the panel's error view.
- Report text, focus, and errors lose terminal control sequences before they are drawn.

## Credits

The report's shape comes from the [show-me](https://github.com/humanlayer/skills/tree/4d69d20f6e9b57b4fcf0d501ccfb1be961f0f329/plugins/show-me/skills/show-me) skill: it picks the smallest view (tree, pseudocode, table, `diff`) that makes the state clear. The prompt follows the [writing-for-agents](https://github.com/mattpocock/skills/tree/abeeaf95660ba9e8b7c753eb38f441ca707a8823/skills/productivity/writing-for-agents) skill, and the evidence labels draw on my own explanation skills.

## Develop

```sh
npm ci
npm run typecheck
npm test                                        # unit tests with coverage floors
npm install --global @earendil-works/pi-coding-agent
npm run test:integration                        # loads the extension through Pi's own loader
npm run preview                                 # render a fixture report offline and check the panel
```

`npm run preview` renders with a built-in dark theme, or `-- --ghostty-theme "<name>"` with a theme from `~/.config/ghostty/themes/`, and writes `preview.ansi` and `preview.html` to `$TMPDIR/pi-progress-preview/`. `--check` (on by default) fails when a row does not fill the panel, a color stays unmapped, the background leaks, a control character survives, or Markdown was echoed instead of rendered.

`.agents/skills/verify-pi-progress/` is an agent skill that proves `/progress` end to end (its default model is `claude-code/claude-haiku-5-5`; set `PROGRESS_VERIFY_MODEL` for another): it starts a real Pi on a private tmux server in a fixture repository, runs a real model turn, drives every key, and keeps screen captures as evidence.

## License

[MIT](LICENSE)
