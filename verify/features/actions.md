# Actions

From a finished report, the person presses `y` to copy the report's Markdown or `o` to open the rendered rows as an HTML page in the browser. The footer shows `Markdown copied` or `Opened in the browser` for 2 s, or `✗ <error>`.

## Sub-features

- `action-copy` `y` puts the report's Markdown on the macOS clipboard (`pbcopy`).
- `action-open` `o` writes `report.html` (MonoLisaCode, terminal colors) to a new `$TMPDIR/istack-progress-*/` and opens it.
- `action-notice` each action shows its notice in the footer, then the key hints come back.
- `action-pending-noop` `y` and `o` do nothing while the report is pending or failed.

## How to get to it (user POV)

- Open a report with `/istack-progress`, wait for the answer, then press `y` or `o`.

## Driving it with progress-verify

Preconditions:

- An answer panel is open (`$V drive report` passed).

- **Journey.** Run `$V drive actions`. It prints `PASS actions (y copied N bytes, o wrote <path>)`.
- **Copy.** Press `y`. `evidence/actions-copied.txt` holds `Markdown copied`. `evidence/clipboard.md` is not empty and holds `writer`. The person's clipboard is restored afterwards.
- **Open.** Press `o`. `evidence/actions-opened.txt` holds `Opened in the browser`. `evidence/report.html` is a copy of the new page, and its title holds `istack-progress`.
- **Pending no-op by hand.** Run `/istack-progress`, press `y` while the spinner shows, and confirm no `Markdown copied` appears.

## Gotchas

- `o` opens a real browser tab, and cleanup cannot close it.
- `actions` overwrites the clipboard for a moment. It saves and restores it, and `cleanup` restores an interrupted save.
- `find` over `$TMPDIR` exits non-zero on unreadable folders. The helper ignores that, so do not add `set -e` checks around it.
