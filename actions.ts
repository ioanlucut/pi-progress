import { spawn } from 'node:child_process';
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
  /** Open the rendered rows as an HTML page in the browser: the next rung up from the terminal. */
  open(rows: string[], theme: Theme, title: string): Promise<void>;
};

/** Install hints for the clipboard and open tools that a system may lack. */
const INSTALL_HINTS: Record<string, string> = {
  'wl-copy': 'install wl-clipboard',
  xclip: 'install xclip',
  'xdg-open': 'install xdg-utils',
};

/**
 * Runs a tool without capturing its output: `xclip` and `wl-copy` fork a process that keeps
 * stdout open to serve the selection, so waiting for output would hang until the timeout.
 */
export function run(command: string, args: string[], stdin?: string, timeoutMs = 10_000): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: [stdin === undefined ? 'ignore' : 'pipe', 'ignore', 'ignore'] });
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`${command} did not finish in ${String(timeoutMs / 1000)} s`));
    }, timeoutMs);
    child.on('error', (error: NodeJS.ErrnoException) => {
      clearTimeout(timer);
      const hint = INSTALL_HINTS[command];
      reject(error.code === 'ENOENT' ? new Error(`${command} not found${hint ? `; ${hint}` : ''}`) : error);
    });
    child.on('exit', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else reject(new Error(`${command} exited with ${String(code)}`));
    });
    // A tool that exits before reading its input closes the pipe; its exit code is the result, not the write error.
    child.stdin?.on('error', () => {});
    if (stdin !== undefined) child.stdin?.end(stdin);
  });
}

type Command = { command: string; args: string[] };

/** The clipboard writer for this OS: `pbcopy`, `clip`, then `wl-copy` or `xclip` on Linux. */
export function clipboardCommand(platform: NodeJS.Platform, env: NodeJS.ProcessEnv = process.env): Command {
  if (platform === 'darwin') return { command: 'pbcopy', args: [] };
  if (platform === 'win32') return { command: 'clip', args: [] };
  return env.WAYLAND_DISPLAY
    ? { command: 'wl-copy', args: [] }
    : { command: 'xclip', args: ['-selection', 'clipboard'] };
}

/** The command that opens a file in the default app for this OS. */
export function openCommand(platform: NodeJS.Platform, path: string): Command {
  if (platform === 'darwin') return { command: 'open', args: [path] };
  // No shell: `cmd /c start` would expand `%VAR%` and split at `&` in the path.
  if (platform === 'win32') return { command: 'rundll32', args: ['url.dll,FileProtocolHandler', path] };
  return { command: 'xdg-open', args: [path] };
}

export const defaultActions: PanelActions = {
  async copy(markdown) {
    const { command, args } = clipboardCommand(process.platform);
    await run(command, args, markdown);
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
    const directory = await mkdtemp(join(tmpdir(), 'pi-progress-'));
    const path = join(directory, 'report.html');
    await writeFile(path, html, 'utf8');
    const { command, args } = openCommand(process.platform, path);
    await run(command, args);
  },
};
