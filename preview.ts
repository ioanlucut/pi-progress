/**
 * Offline preview and self-check for the `/progress` panel.
 *
 * Builds the same `system` theme Pi derives from the terminal (from a Ghostty theme file), renders
 * `preview-fixture.md` through the real Glow pipeline into the real panel component, and writes the
 * result as `preview.ansi` (for `cat`) and `preview.html` (terminal colors, `$PI_PROGRESS_FONT`) so the look
 * can be checked by eye or screenshot without a running Pi session. `--check` also asserts the
 * invariants the panel relies on and exits non-zero when one breaks.
 *
 *   npm --prefix files/dot_pi/agent/extensions run preview:progress -- --check
 *   just progress-preview
 */
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { Theme } from '@earendil-works/pi-coding-agent';
import { visibleWidth } from '@earendil-works/pi-tui';
import { extractBackgroundAnsi, renderMarkdownWithGlow, slotOfIndex } from './glow.ts';
import { renderHtmlPage, type Rgb } from './html.ts';
import { ProgressPanel } from './overlay.ts';

type GhosttyTheme = { background: Rgb; foreground: Rgb; palette: Rgb[] };
type ThemeModule = {
  setTerminalColors(colors: { background: Rgb; foreground: Rgb; palette: Rgb[] }): void;
  getThemeByName(name: string): Theme | undefined;
};

type Options = {
  check: boolean;
  cols: number;
  fixture: string;
  focus: string;
  ghosttyTheme: string | undefined;
  out: string;
  rows: number;
};

const HERE = dirname(fileURLToPath(import.meta.url));
const SGR = /\u001b\[([0-9;]*)m/g;
const ANSI_RESET = '\u001b[0m';

function parseOptions(argv: string[]): Options {
  const options: Options = {
    check: false,
    cols: 140,
    fixture: join(HERE, 'preview-fixture.md'),
    focus: 'checkout flow',
    ghosttyTheme: undefined,
    out: join(tmpdir(), 'pi-progress-preview'),
    rows: 44,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];
    const value = argv[index + 1];
    switch (flag) {
      case '--check':
        options.check = true;
        break;
      case '--cols':
        options.cols = Number(value);
        index += 1;
        break;
      case '--rows':
        options.rows = Number(value);
        index += 1;
        break;
      case '--fixture':
        options.fixture = value ?? options.fixture;
        index += 1;
        break;
      case '--focus':
        options.focus = value ?? '';
        index += 1;
        break;
      case '--ghostty-theme':
        options.ghosttyTheme = value ?? options.ghosttyTheme;
        index += 1;
        break;
      case '--out':
        options.out = value ?? options.out;
        index += 1;
        break;
      default:
        throw new Error(`Unknown option ${String(flag)}.`);
    }
  }
  return options;
}

function hexToRgb(hex: string): Rgb {
  const value = hex.trim().replace('#', '');
  return {
    r: Number.parseInt(value.slice(0, 2), 16),
    g: Number.parseInt(value.slice(2, 4), 16),
    b: Number.parseInt(value.slice(4, 6), 16),
  };
}

/** Read a Ghostty theme file (`key = value`, `palette = N=#hex`) into the colors Pi's system theme needs. */
/** Alabaster Dark, built in so the preview runs on a machine without Ghostty themes. */
const DEFAULT_THEME: GhosttyTheme = {
  background: hexToRgb('#0e1415'),
  foreground: hexToRgb('#dedede'),
  palette: ['#000000', '#f27c7b', '#95cb82', '#dfdf8e', '#71ade7', '#cc8bc9', '#7ec4c4', '#dedede',
    '#819c9e', '#f27c7b', '#b4dca6', '#ececb0', '#9ac6f0', '#deaedb', '#a6d8d8', '#ffffff'].map(hexToRgb),
};

/** A Ghostty theme by name from `~/.config/ghostty/themes`, or the built-in default when no name is given. */
export async function loadGhosttyTheme(name: string | undefined): Promise<GhosttyTheme> {
  if (!name) return DEFAULT_THEME;
  const path = join(homedir(), '.config', 'ghostty', 'themes', name);
  const source = await readFile(path, 'utf8');
  const palette: Rgb[] = [];
  let background: Rgb | undefined;
  let foreground: Rgb | undefined;
  for (const raw of source.split('\n')) {
    const line = raw.trim();
    if (line === '' || line.startsWith('#')) continue;
    const [key, ...rest] = line.split('=').map((part) => part.trim());
    const value = rest.join('=');
    if (key === 'background') background = hexToRgb(value);
    if (key === 'foreground') foreground = hexToRgb(value);
    if (key === 'palette') {
      const [slot, hex] = value.split('=');
      if (slot !== undefined && hex !== undefined) palette[Number(slot)] = hexToRgb(hex);
    }
  }
  if (!background || !foreground || palette.length !== 16) {
    throw new Error(`${path} lacks background, foreground, or a 16-color palette.`);
  }
  return { background, foreground, palette };
}

/**
 * Pi's theme module is not in the package's export map, so it is located on disk: the nearest
 * `node_modules` above this file that holds the workspace's pi-coding-agent.
 */
function piThemeModulePath(): string {
  const relative = join(
    'node_modules', '@earendil-works', 'pi-coding-agent',
    'dist', 'modes', 'interactive', 'theme', 'theme.js',
  );
  for (let directory = HERE; directory !== dirname(directory); directory = dirname(directory)) {
    const candidate = join(directory, relative);
    if (existsSync(candidate)) return candidate;
  }
  throw new Error('pi-coding-agent is not installed; run `npm ci`.');
}

/** The `system` theme exactly as Pi builds it for this terminal, via Pi's own theme module. */
async function buildSystemTheme(ghostty: GhosttyTheme): Promise<Theme> {
  const module = await import(pathToFileURL(piThemeModulePath()).href) as ThemeModule;
  module.setTerminalColors(ghostty);
  const theme = module.getThemeByName('system');
  if (!theme) throw new Error('Pi could not build the system theme.');
  return theme;
}

async function renderPanel(
  theme: Theme,
  markdown: string,
  options: Options,
): Promise<{ lines: string[]; width: number }> {
  const width = Math.max(56, Math.floor(options.cols * 0.78));
  const abortController = new AbortController();
  const panel = new ProgressPanel(
    options.focus,
    theme,
    { requestRender() {}, terminal: { rows: options.rows } } as never,
    () => {},
    abortController,
    renderMarkdownWithGlow,
  );
  panel.render(width); // sizes the content width before the Markdown is laid out
  await panel.setAnswer(markdown);
  return { lines: panel.render(width), width };
}

type Check = { detail: string; name: string; ok: boolean };

/** The 16-color foreground codes in one SGR parameter list, skipping the arguments of `38;2;r;g;b` and `38;5;n`. */
function sixteenColorCodes(parameters: string): number[] {
  const codes = parameters === '' ? [0] : parameters.split(';').map((code) => Number(code || '0'));
  const found: number[] = [];
  for (let index = 0; index < codes.length; index += 1) {
    const code = codes[index] ?? 0;
    if ((code === 38 || code === 48) && codes[index + 1] === 2) index += 4;
    else if (code === 38 && codes[index + 1] === 5) {
      // A code-block color that still points at a slot was not recolored either.
      if (slotOfIndex(codes[index + 2] ?? 0) !== undefined) found.push(codes[index + 2] ?? 0);
      index += 2;
    } else if ((code >= 30 && code <= 37) || (code >= 90 && code <= 97)) found.push(code);
  }
  return found;
}

/** The invariants a readable, opaque panel depends on. Each failure names the row so the cause is quick to find. */
export function checkPanel(
  lines: string[],
  width: number,
  theme: Theme,
): Check[] {
  const backgroundAnsi = extractBackgroundAnsi((text) => theme.bg('toolPendingBg', text));
  const widths = lines
    .map((line, row) => ({ row, width: visibleWidth(line) }))
    .filter((entry) => entry.width !== width);
  const leakedSlots = lines
    .map((line, row) => ({
      codes: [...line.matchAll(SGR)]
        .flatMap((match) => sixteenColorCodes(match[1] ?? '')),
      row,
    }))
    .filter((entry) => entry.codes.length > 0);
  const unpaintedResets = lines
    .map((line, row) => ({
      count: [...line.matchAll(/\u001b\[(?:0|49)m/g)]
        .filter((match) => {
          const after = (match.index ?? 0) + match[0].length;
          // The row's own closing `49m` is the last thing on the line; everything before it must repaint.
          return after !== line.length && !line.startsWith(backgroundAnsi, after);
        })
        .length,
      row,
    }))
    .filter((entry) => entry.count > 0);
  const controlChars = lines
    .map((line, row) => ({ bad: /[\u0000-\u0008\u000b-\u001a\u001c-\u001f\u007f]/.test(line), row }))
    .filter((entry) => entry.bad);
  const rawMarkdown = lines.findIndex((line) => line.includes('Glow unavailable'));
  const unrenderedHeading = lines.findIndex((line) => /(^|\s)#{1,3}\s/.test(line.replace(SGR, '')));
  return [
    {
      detail: widths.length === 0
        ? `${String(lines.length)} rows × ${String(width)} columns`
        : `rows ${widths.map((entry) => `${String(entry.row)} (${String(entry.width)})`).join(', ')}`,
      name: 'every row fills the panel width',
      ok: widths.length === 0,
    },
    {
      detail: leakedSlots.length === 0
        ? 'all Glow slot colors mapped to theme tokens'
        : `rows ${leakedSlots.map((entry) => `${String(entry.row)} [${entry.codes.join(',')}]`).join(', ')}`,
      name: 'no 16-color codes survive recoloring',
      ok: leakedSlots.length === 0,
    },
    {
      detail: unpaintedResets.length === 0
        ? 'background re-applied after every reset'
        : `rows ${unpaintedResets.map((entry) => String(entry.row)).join(', ')}`,
      name: 'panel stays opaque across resets',
      ok: unpaintedResets.length === 0,
    },
    {
      detail: controlChars.length === 0
        ? 'only SGR escapes present'
        : `rows ${controlChars.map((entry) => String(entry.row)).join(', ')}`,
      name: 'no stray control characters',
      ok: controlChars.length === 0,
    },
    {
      detail: rawMarkdown === -1 ? 'Glow rendered the report' : 'fell back to raw Markdown (brew install glow)',
      name: 'Glow is available',
      ok: rawMarkdown === -1,
    },
    {
      detail: unrenderedHeading === -1 ? 'headings, lists, and code rendered' : `row ${String(unrenderedHeading)} still shows Markdown syntax`,
      name: 'Markdown was rendered, not echoed',
      ok: unrenderedHeading === -1,
    },
  ];
}

/** A transcript-like backdrop so the overlay is seen the way it appears in Pi: over dimmed chat. */
function backdropRows(theme: Theme, cols: number, rows: number): string[] {
  const samples = [
    theme.fg('accent', '● ') + theme.fg('text', 'Fix the retry jitter so the client never hammers checkout.'),
    '',
    theme.fg('muted', '  Reading src/checkout/retry.ts…'),
    theme.fg('muted', '  Editing src/checkout/retry.ts (+18 −4)'),
    theme.fg('success', '  ✓ ') + theme.fg('muted', 'npm test — 14 passed'),
    '',
    theme.fg('text', 'The jitter now spreads retries over 200–800 ms and the budget caps at five'),
    theme.fg('text', 'attempts. Tests cover the cap, the spread, and the idempotency header.'),
    '',
    theme.fg('accent', '● ') + theme.fg('text', '/progress checkout flow'),
  ];
  const lines: string[] = [];
  for (let row = 0; row < rows; row += 1) {
    const sample = samples[row - 2] ?? '';
    lines.push(sample + ' '.repeat(Math.max(0, cols - visibleWidth(sample))));
  }
  return lines;
}

/** Place the panel the way Pi's `right-center` overlay anchor does, one column from the right edge. */
function composite(backdrop: string[], panel: string[], cols: number): string[] {
  const width = visibleWidth(panel[0] ?? '');
  const left = Math.max(0, cols - width - 1);
  const top = Math.max(0, Math.floor((backdrop.length - panel.length) / 2));
  return backdrop.map((row, index) => {
    const panelRow = panel[index - top];
    if (panelRow === undefined) return row;
    const plain = row.replace(SGR, '');
    return `${plain.slice(0, left)}${ANSI_RESET}${panelRow}${ANSI_RESET}${plain.slice(left + width)}`;
  });
}

async function writeHtml(
  path: string,
  rows: string[],
  ghostty: GhosttyTheme,
  title: string,
): Promise<void> {
  await writeFile(path, await renderHtmlPage({
    background: ghostty.background,
    foreground: ghostty.foreground,
    palette: ghostty.palette,
    rows,
    title,
  }), 'utf8');
}

async function main(): Promise<void> {
  const options = parseOptions(process.argv.slice(2));
  const ghostty = await loadGhosttyTheme(options.ghosttyTheme);
  const theme = await buildSystemTheme(ghostty);
  const markdown = await readFile(options.fixture, 'utf8');
  const { lines, width } = await renderPanel(theme, markdown, options);
  const rows = composite(backdropRows(theme, options.cols, options.rows), lines, options.cols);

  await mkdir(options.out, { recursive: true });
  const ansiPath = join(options.out, 'preview.ansi');
  const htmlPath = join(options.out, 'preview.html');
  await writeFile(ansiPath, `${rows.join(`${ANSI_RESET}\n`)}${ANSI_RESET}\n`, 'utf8');
  await writeHtml(htmlPath, rows, ghostty, `progress · ${options.ghosttyTheme ?? 'built-in theme'}`);

  console.log(`theme   ${options.ghosttyTheme ?? 'built-in Alabaster Dark'} → Pi system theme (${theme.appearance})`);
  console.log(`panel   ${String(lines.length)} rows × ${String(width)} cols in a ${String(options.cols)}×${String(options.rows)} terminal`);
  console.log(`ansi    ${ansiPath}`);
  console.log(`html    ${htmlPath}`);

  if (!options.check) return;
  const checks = checkPanel(lines, width, theme);
  for (const check of checks) {
    console.log(`${check.ok ? '✓' : '✗'} ${check.name} — ${check.detail}`);
  }
  if (checks.some((check) => !check.ok)) {
    process.exitCode = 1;
    console.log(`\nInspect ${ansiPath} (cat -v) or open ${htmlPath}.`);
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
