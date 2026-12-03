import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type {
  Theme,
  ThemeColor,
} from '@earendil-works/pi-coding-agent';
import { wrapTextWithAnsi } from '@earendil-works/pi-tui';
import { terminalText } from './terminal.js';

export type GlowStyle = 'dark' | 'light';

/** The subset of Pi's theme the renderer reads: token colors as ANSI, and its light/dark appearance. */
export type ReportTheme = Pick<Theme, 'appearance' | 'getFgAnsi'>;

export type RenderMarkdown = (
  markdown: string,
  width: number,
  theme: ReportTheme,
  signal: AbortSignal,
) => Promise<string[]>;

type GlowResult = {
  code: number | null;
  stderr: string;
  stdout: string;
};

export type RunGlow = (
  args: string[],
  markdown: string,
  signal: AbortSignal,
) => Promise<GlowResult>;

const ANSI_BACKGROUND_OFF = '\u001b[49m';
const ANSI_STYLE_PATTERN = /\u001b\[([0-9;]*)m/g;

/**
 * Glow quantizes every style color to the 16 ANSI colors when it writes to a pipe, so the style asks
 * for the canonical xterm color of each slot and the extension maps the slot back to a Pi theme token.
 * Slot 7 is the body text; the others are role colors, chosen so no two roles share a slot.
 * Inside code blocks Chroma emits 256-color indices instead; `INDEX_SLOTS` records which index each
 * slot color becomes there (measured against Glow 2.1.2: brights land in the color cube).
 */
const SLOT_HEX: readonly string[] = [
  '#000000', '#800000', '#008000', '#808000',
  '#000080', '#800080', '#008080', '#c0c0c0',
  '#808080', '#ff0000', '#00ff00', '#ffff00',
  '#0000ff', '#ff00ff', '#00ffff', '#ffffff',
];

const INDEX_SLOTS: Readonly<Record<number, number>> = {
  16: 0, 244: 8, 196: 9, 46: 10, 226: 11, 21: 12, 201: 13, 51: 14, 231: 15,
};

export const SLOT_TOKENS: Readonly<Record<number, ThemeColor>> = {
  1: 'toolDiffRemoved',
  2: 'mdCodeBlock',
  3: 'mdHeading',
  4: 'mdLink',
  5: 'mdHr',
  6: 'mdCode',
  7: 'text',
  8: 'mdQuote',
  9: 'syntaxFunction',
  10: 'syntaxKeyword',
  11: 'syntaxString',
  12: 'mdLinkUrl',
  13: 'syntaxComment',
  // Slot 0 is black, which Glow treats as the terminal default outside code blocks, so added diff
  // lines take slot 14 and numbers keep the code block color.
  14: 'toolDiffAdded',
  15: 'accent',
};

function slotFor(token: ThemeColor): string {
  const slot = Object.entries(SLOT_TOKENS)
    .find(([, candidate]) => candidate === token)?.[0];
  if (slot === undefined) throw new Error(`No Glow slot for ${token}.`);
  return SLOT_HEX[Number(slot)] as string;
}

/**
 * A Glamour style sheet whose colors are the slot placeholders above. Layout choices: no document
 * margin (the panel pads), a bar before second-level headings, a rule as wide as the panel, and
 * italics only where Markdown asks for emphasis.
 */
export function buildGlowStyle(width: number): Record<string, unknown> {
  const text = slotFor('text');
  const heading = slotFor('mdHeading');
  const link = slotFor('mdLink');
  const quote = slotFor('mdQuote');
  const codeBlock = slotFor('mdCodeBlock');
  return {
    document: { color: text, margin: 0, block_prefix: '', block_suffix: '' },
    paragraph: {},
    text: {},
    heading: { color: heading, bold: true, block_suffix: '\n' },
    h1: { prefix: '', block_suffix: '\n' },
    h2: { prefix: '▎ ' },
    h3: { prefix: '› ' },
    h4: { prefix: '› ', bold: false },
    h5: { prefix: '› ', bold: false },
    h6: { prefix: '› ', bold: false },
    emph: { italic: true },
    strong: { bold: true, color: slotFor('accent') },
    strikethrough: { crossed_out: true },
    list: { level_indent: 2 },
    item: { block_prefix: '• ' },
    enumeration: { block_prefix: '. ' },
    task: { ticked: '✓ ', unticked: '◦ ' },
    block_quote: { color: quote, italic: true, indent: 1, indent_token: '▏ ' },
    hr: { color: slotFor('mdHr'), format: `\n${'─'.repeat(Math.max(4, width))}\n` },
    code: { color: slotFor('mdCode'), prefix: '', suffix: '' },
    code_block: {
      color: codeBlock,
      margin: 0,
      chroma: {
        text: { color: codeBlock },
        comment: { color: slotFor('syntaxComment') },
        keyword: { color: slotFor('syntaxKeyword') },
        literal_string: { color: slotFor('syntaxString') },
        name_function: { color: slotFor('syntaxFunction') },
        // show-me sketches change as `diff` blocks; Pi's diff colors keep + and - lines apart.
        generic_inserted: { color: slotFor('toolDiffAdded') },
        generic_deleted: { color: slotFor('toolDiffRemoved') },
      },
    },
    table: {
      color: text,
      center_separator: '┼',
      column_separator: '│',
      row_separator: '─',
    },
    link: { color: slotFor('mdLinkUrl'), underline: true },
    link_text: { color: link, bold: true },
    image: { color: link, underline: true },
    image_text: { color: link },
    html_block: {},
    html_span: {},
    definition_list: {},
    definition_term: { bold: true },
    definition_description: { block_prefix: '\n  ' },
  };
}

function ansiCodes(parameters: string): number[] {
  return parameters === ''
    ? [0]
    : parameters.split(';').map((code) => Number(code || '0'));
}

/** The SGR parameters inside an opening sequence such as `\x1b[38;2;1;2;3m`, joined when there are several. */
function sgrParameters(ansi: string): string {
  return [...ansi.matchAll(ANSI_STYLE_PATTERN)]
    .map((match) => match[1])
    .filter((parameters) => parameters !== '')
    .join(';');
}

/** The slot a 256-color index stands for: the 16 base indices map to themselves, cube and gray twins via `INDEX_SLOTS`. */
export function slotOfIndex(index: number): number | undefined {
  if (index >= 0 && index < 16) return index;
  return INDEX_SLOTS[index];
}

/**
 * Replace Glow's slot foregrounds (`3x`/`9x`, or `38;5;n` inside code blocks) with the theme's own
 * color for the role the slot stands for. Other codes (bold, italics, resets, backgrounds, true
 * color) pass through untouched.
 */
export function recolorForTheme(line: string, theme: ReportTheme): string {
  return line.replace(
    ANSI_STYLE_PATTERN,
    (sequence, parameters: string) => {
      if (parameters === '') return sequence;
      const codes = parameters.split(';').map((raw) => Number(raw || '0'));
      const mapped: string[] = [];
      let changed = false;
      const replace = (slot: number | undefined, fallback: string[]) => {
        const token = slot === undefined ? undefined : SLOT_TOKENS[slot];
        const replacement = token === undefined ? '' : sgrParameters(theme.getFgAnsi(token));
        if (replacement) {
          changed = true;
          mapped.push(replacement);
        } else {
          mapped.push(...fallback);
        }
      };
      for (let index = 0; index < codes.length; index += 1) {
        const code = codes[index] ?? 0;
        if (code === 38 && codes[index + 1] === 5) {
          const colorIndex = codes[index + 2] ?? 0;
          replace(slotOfIndex(colorIndex), ['38', '5', String(colorIndex)]);
          index += 2;
        } else if ((code === 38 || code === 48) && codes[index + 1] === 2) {
          mapped.push(...codes.slice(index, index + 5).map(String));
          index += 4;
        } else if (code >= 30 && code <= 37) {
          replace(code - 30, [String(code)]);
        } else if (code >= 90 && code <= 97) {
          replace(code - 90 + 8, [String(code)]);
        } else {
          mapped.push(String(code));
        }
      }
      return changed ? `\u001b[${mapped.join(';')}m` : sequence;
    },
  );
}

async function runGlow(
  args: string[],
  markdown: string,
  signal: AbortSignal,
): Promise<GlowResult> {
  return await new Promise<GlowResult>((resolve, reject) => {
    const child = spawn(
      'glow',
      args,
      {
        // Without a TTY Glow drops colors entirely; CLICOLOR_FORCE keeps the 16-color codes the
        // slots rely on. Glow hangs waiting for terminal replies under a pseudo-terminal, so a
        // pipe plus recoloring is the stable path to true-color output.
        env: { ...process.env, CLICOLOR_FORCE: '1' },
        signal,
        stdio: ['pipe', 'pipe', 'pipe'],
      },
    );
    let stdout = '';
    let stderr = '';

    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      stdout += chunk;
    });
    child.stderr.on('data', (chunk: string) => {
      stderr += chunk;
    });
    child.stdin.on('error', reject);
    child.once('error', reject);
    child.once('close', (code) => resolve({ code, stderr, stdout }));
    child.stdin.end(markdown);
  });
}

function isMissingBinary(error: unknown): boolean {
  return typeof error === 'object'
    && error !== null
    && 'code' in error
    && error.code === 'ENOENT';
}

function splitLines(output: string): string[] {
  const lines = output.replaceAll('\r\n', '\n').split('\n');
  if (lines.at(-1) === '') lines.pop();
  return lines.length > 0 ? lines : [' '];
}

/** Plain Markdown, wrapped to the panel, when Glow cannot run at all. */
export function renderMarkdownPlain(
  markdown: string,
  width: number,
  theme: ReportTheme,
  reason: string,
): string[] {
  const notice = `${theme.getFgAnsi('mdQuote')}▏ Glow unavailable (${terminalText(reason)}); showing raw Markdown. Install glow for formatted reports.\u001b[39m`;
  const body = terminalText(markdown).split('\n').flatMap((line) =>
    wrapTextWithAnsi(line || ' ', width)
  );
  return [...wrapTextWithAnsi(notice, width), ' ', ...body];
}

export type GlowRenderOptions = {
  execute?: RunGlow;
  /** Writes the generated style sheet; returns its path. Replaceable in tests. */
  writeStyle?: (style: Record<string, unknown>) => Promise<string>;
  removeStyle?: (path: string) => Promise<void>;
};

async function writeStyleFile(style: Record<string, unknown>): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'pi-progress-'));
  const path = join(directory, 'style.json');
  await writeFile(path, JSON.stringify(style), 'utf8');
  return path;
}

async function removeStyleFile(path: string): Promise<void> {
  await rm(join(path, '..'), { force: true, recursive: true });
}

/**
 * Render the report through Glow with a style derived from the Pi theme. Failures heal downward:
 * a style sheet that cannot be written falls back to Glow's built-in light/dark style, and a
 * missing Glow binary falls back to wrapped raw Markdown. Glow errors with Glow present still
 * surface, because a half-rendered report would mislead.
 */
export async function renderMarkdownWithGlow(
  markdown: string,
  width: number,
  theme: ReportTheme,
  signal: AbortSignal,
  options: GlowRenderOptions = {},
): Promise<string[]> {
  const execute = options.execute ?? runGlow;
  const writeStyle = options.writeStyle ?? writeStyleFile;
  const removeStyle = options.removeStyle ?? removeStyleFile;
  const fallbackStyle: GlowStyle = theme.appearance === 'light' ? 'light' : 'dark';

  let stylePath: string | undefined;
  try {
    stylePath = await writeStyle(buildGlowStyle(width));
  } catch {
    stylePath = undefined;
  }

  try {
    const result = await execute(
      [
        '-',
        '--pager=false',
        '--style',
        stylePath ?? fallbackStyle,
        '--width',
        String(width),
      ],
      terminalText(markdown),
      signal,
    );
    if (result.code !== 0) {
      throw new Error(
        result.stderr.trim()
          || `Glow exited with status ${String(result.code)}.`,
      );
    }
    return splitLines(result.stdout).map((line) => recolorForTheme(line, theme));
  } catch (error) {
    if (isMissingBinary(error)) {
      return renderMarkdownPlain(markdown, width, theme, 'not on PATH');
    }
    throw error;
  } finally {
    if (stylePath !== undefined) {
      try {
        await removeStyle(stylePath);
      } catch {
        // A leftover style file in the temp directory is harmless.
      }
    }
  }
}

export function preserveTerminalBackground(
  line: string,
  backgroundAnsi: string,
): string {
  if (!backgroundAnsi) return line;
  return line.replace(
    ANSI_STYLE_PATTERN,
    (sequence, parameters: string) => {
      const codes = ansiCodes(parameters);
      return codes.includes(0) || codes.includes(49)
        ? `${sequence}${backgroundAnsi}`
        : sequence;
    },
  );
}

export function extractBackgroundAnsi(
  applyBackground: (text: string) => string,
): string {
  return applyBackground('').replace(ANSI_BACKGROUND_OFF, '');
}
