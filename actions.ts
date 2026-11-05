import { execFile } from 'node:child_process';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Theme } from '@earendil-works/pi-coding-agent';
import { colorToRgb, mixColors } from '@earendil-works/pi-tui';
import { renderHtmlPage } from './html.js';

/** What the panel can do with a finished report besides show it. Injected so tests never touch the clipboard or a browser. */
export type PanelActions = {
  /** Put the report's Markdown on the clipboard. */
  copy(markdown: string): Promise<void>;
  /** Open the rendered rows as a MonoLisaCode page in the browser: the next rung up from the terminal. */
  open(rows: string[], theme: Theme, title: string): Promise<void>;
};

function run(command: string, args: string[], stdin?: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = execFile(command, args, { timeout: 10_000 }, (error) => {
      if (error) reject(error);
      else resolve();
    });
    if (stdin !== undefined) child.stdin?.end(stdin);
  });
}

export const defaultActions: PanelActions = {
  async copy(markdown) {
    await run('pbcopy', [], markdown);
  },
  async open(rows, theme, title) {
    const surface = theme.colors.toolPendingBg;
    const extreme = theme.appearance === 'light'
      ? { kind: 'rgb' as const, r: 255, g: 255, b: 255 }
      : { kind: 'rgb' as const, r: 0, g: 0, b: 0 };
    const html = await renderHtmlPage({
      // The page sits a step toward black or white from the panel surface, as the terminal does behind the panel.
      background: colorToRgb(mixColors(surface, extreme, 0.35)),
      foreground: colorToRgb(theme.colors.text),
      rows,
      title,
    });
    const directory = await mkdtemp(join(tmpdir(), 'istack-progress-'));
    const path = join(directory, 'report.html');
    await writeFile(path, html, 'utf8');
    await run('open', [path]);
  },
};
