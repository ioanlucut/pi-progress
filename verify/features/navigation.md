# Navigation

When the report is taller than the panel, the person scrolls it with Vim-style and paging keys and jumps between its Markdown headings. The footer shows the position as an 8-dot track and, inside a section, `<n>/<total> <heading>`.

## Sub-features

- `nav-line` `j`/Down and `k`/Up scroll one row.
- `nav-page` Space/PageDown and PageUp scroll one panel height.
- `nav-ends` `g`/Home goes to the top, and `G`/End goes to the end.
- `nav-section` `n`/Tab goes to the next heading. `p`/Shift+Tab goes to the start of this section, then to the one before.
- `nav-position` the footer track reads `●·······` at the top and `·······●` at the end, with the section label when a heading is above the view.
- `nav-mouse` the mouse wheel scrolls in Pi's fullscreen mode.

## How to get to it (user POV)

- Open a report with `/istack-progress`, wait for the answer, then press the keys while the panel is open.

## Driving it with progress-verify

Preconditions:

- An answer panel is open (`$V drive report` passed), and the report scrolls (the track `[●·]{8}` shows in the footer).

- **Journey.** Run `$V drive navigation`. It prints `PASS navigation …`.
- **Line.** Press `g`, then `j`. `evidence/nav-top.txt` and `evidence/nav-down.txt` differ.
- **End.** Press `G`. `evidence/nav-end.txt` holds `·······●`.
- **Top.** Press `g`. `evidence/nav-start.txt` holds `●·······`.
- **Section.** Press `n`. `evidence/nav-section.txt` holds `<n>/<total> <heading>` when the report has Markdown headings. The helper reports `SKIP n/p` otherwise.
- **Page and `p` by hand.** Send `t send-keys -t progress-verify Space` and `… p`, capturing before and after each.

## Gotchas

- With 24 rows the panel shows 16 body rows, and most reports scroll. If the track is still missing, relaunch with `PROGRESS_VERIFY_ROWS=20`.
- The model chooses the structure. Tables and bullets with bold labels give no headings, so `n`/`p` cannot be proven on that run. Run `report` again, or report `SKIP`.
- tmux `extended-keys` is off on the private server, so Shift+Tab can arrive as a plain Tab. Prove `p` with the letter.
- The mouse wheel cannot be driven through `send-keys`. It stays unverified here.
