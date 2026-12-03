import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';

/** ANSI rows rendered as a terminal-like page: the "next rung up" from the terminal panel, and the preview's output. */

export type Rgb = { b: number; g: number; r: number };

const SGR = /\u001b\[([0-9;]*)m/g;
const FONT_FACES: ReadonlyArray<{ suffix: string; style: string; weight: number }> = [
  { suffix: 'Regular', style: 'normal', weight: 400 },
  { suffix: 'Italic', style: 'italic', weight: 400 },
  { suffix: 'Bold', style: 'normal', weight: 700 },
  { suffix: 'BoldItalic', style: 'italic', weight: 700 },
];
const FALLBACK_FONTS = 'ui-monospace,"JetBrains Mono",Menlo,Consolas,monospace';

/** The page font: `$PI_PROGRESS_FONT` (a family name) with its `$PI_PROGRESS_FONT_FEATURES`, else the system monospace. */
export type PageFont = { family?: string; features?: string };

export function pageFontFromEnv(env: NodeJS.ProcessEnv = process.env): PageFont {
  return { family: env.PI_PROGRESS_FONT?.trim() || undefined, features: env.PI_PROGRESS_FONT_FEATURES?.trim() || undefined };
}

/** Where user-installed fonts live on this OS. */
export function userFontDirectories(platform: NodeJS.Platform = process.platform, home = homedir()): string[] {
  if (platform === 'darwin') return [join(home, 'Library', 'Fonts')];
  if (platform === 'win32') return [join(home, 'AppData', 'Local', 'Microsoft', 'Windows', 'Fonts')];
  return [join(home, '.local', 'share', 'fonts'), join(home, '.fonts')];
}

type Style = {
  bg?: string;
  bold: boolean;
  dim: boolean;
  fg?: string;
  italic: boolean;
  underline: boolean;
};

export function rgbToCss({ r, g, b }: Rgb): string {
  return `rgb(${String(r)} ${String(g)} ${String(b)})`;
}

function xterm256(index: number, palette: Rgb[]): Rgb {
  if (index < 16) return palette[index] ?? { b: 0, g: 0, r: 0 };
  if (index >= 232) {
    const level = 8 + ((index - 232) * 10);
    return { b: level, g: level, r: level };
  }
  const cube = index - 16;
  const steps = [0, 95, 135, 175, 215, 255];
  return {
    b: steps[cube % 6] ?? 0,
    g: steps[Math.floor((cube % 36) / 6)] ?? 0,
    r: steps[Math.floor(cube / 36)] ?? 0,
  };
}

function applySgr(style: Style, parameters: string, palette: Rgb[]): Style {
  const codes = parameters === '' ? [0] : parameters.split(';').map((code) => Number(code || '0'));
  const next = { ...style };
  for (let index = 0; index < codes.length; index += 1) {
    const code = codes[index] ?? 0;
    if (code === 0) {
      Object.assign(next, { bg: undefined, bold: false, dim: false, fg: undefined, italic: false, underline: false });
    } else if (code === 1) next.bold = true;
    else if (code === 2) next.dim = true;
    else if (code === 3) next.italic = true;
    else if (code === 4) next.underline = true;
    else if (code === 22) { next.bold = false; next.dim = false; }
    else if (code === 23) next.italic = false;
    else if (code === 24) next.underline = false;
    else if (code === 39) next.fg = undefined;
    else if (code === 49) next.bg = undefined;
    else if (code >= 30 && code <= 37) next.fg = rgbToCss(palette[code - 30] ?? { b: 0, g: 0, r: 0 });
    else if (code >= 90 && code <= 97) next.fg = rgbToCss(palette[code - 90 + 8] ?? { b: 0, g: 0, r: 0 });
    else if (code >= 40 && code <= 47) next.bg = rgbToCss(palette[code - 40] ?? { b: 0, g: 0, r: 0 });
    else if (code >= 100 && code <= 107) next.bg = rgbToCss(palette[code - 100 + 8] ?? { b: 0, g: 0, r: 0 });
    else if ((code === 38 || code === 48) && codes[index + 1] === 2) {
      const color = rgbToCss({ b: codes[index + 4] ?? 0, g: codes[index + 3] ?? 0, r: codes[index + 2] ?? 0 });
      if (code === 38) next.fg = color;
      else next.bg = color;
      index += 4;
    } else if ((code === 38 || code === 48) && codes[index + 1] === 5) {
      const color = rgbToCss(xterm256(codes[index + 2] ?? 0, palette));
      if (code === 38) next.fg = color;
      else next.bg = color;
      index += 2;
    }
  }
  return next;
}

export function escapeHtml(text: string): string {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

function spanFor(style: Style, text: string): string {
  if (text === '') return '';
  const css: string[] = [];
  if (style.fg) css.push(`color:${style.fg}`);
  if (style.bg) css.push(`background:${style.bg}`);
  if (style.bold) css.push('font-weight:700');
  if (style.italic) css.push('font-style:italic');
  if (style.underline) css.push('text-decoration:underline');
  if (style.dim) css.push('opacity:.6');
  return css.length === 0 ? escapeHtml(text) : `<span style="${css.join(';')}">${escapeHtml(text)}</span>`;
}

/** One terminal row of ANSI text as HTML spans. 16-color codes take their value from `palette`. */
export function ansiLineToHtml(line: string, palette: Rgb[] = []): string {
  let style: Style = { bold: false, dim: false, italic: false, underline: false };
  let html = '';
  let last = 0;
  for (const match of line.matchAll(SGR)) {
    html += spanFor(style, line.slice(last, match.index));
    style = applySgr(style, match[1] ?? '', palette);
    last = (match.index ?? 0) + match[0].length;
  }
  return html + spanFor(style, line.slice(last));
}

/** The family's `<Family>-<Style>.ttf` faces from the user font folder, inlined so the page needs no font access; a missing face is skipped. */
export async function fontFaceCss(family: string | undefined, directories = userFontDirectories()): Promise<string> {
  if (!family) return '';
  const file = family.replaceAll(/[^A-Za-z0-9_-]/g, '');
  const faces: string[] = [];
  for (const face of FONT_FACES) {
    for (const directory of directories) {
      try {
        const data = await readFile(join(directory, `${file}-${face.suffix}.ttf`));
        faces.push(`@font-face{font-family:${cssString(family)};font-style:${face.style};font-weight:${String(face.weight)};src:url(data:font/ttf;base64,${data.toString('base64')}) format("truetype")}`);
        break;
      } catch {
        // Try the next folder; the family stack falls through to the system monospace.
      }
    }
  }
  return faces.join('\n');
}

/** A font family as a CSS string; quotes, backslashes, angle brackets, and every control character are dropped. */
function cssString(value: string): string {
  return `"${value.replaceAll(/["\\<>\u0000-\u001f\u007f]/g, '')}"`;
}

/** `font-feature-settings` values such as `"ss01", "calt" 1`; anything else is ignored. */
const FEATURE_SETTINGS = /^"[a-zA-Z0-9]{4}"(\s+(on|off|\d+))?(\s*,\s*"[a-zA-Z0-9]{4}"(\s+(on|off|\d+))?)*$/;

export type HtmlPage = {
  background: Rgb;
  foreground: Rgb;
  /** Colors for any 16-color codes left in the rows; the panel's rows carry none. */
  palette?: Rgb[];
  rows: string[];
  title: string;
  font?: PageFont;
};

/** A self-contained page that shows the rows as a terminal would: one `<pre>` and cell-height backgrounds. */
export async function renderHtmlPage(page: HtmlPage): Promise<string> {
  const font = page.font ?? pageFontFromEnv();
  const family = font.family ? `${cssString(font.family)},${FALLBACK_FONTS}` : FALLBACK_FONTS;
  const features = font.features && FEATURE_SETTINGS.test(font.features) ? `;font-feature-settings:${font.features}` : '';
  const body = page.rows.map((row) => ansiLineToHtml(row, page.palette ?? [])).join('\n');
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(page.title)}</title>
<style>
${await fontFaceCss(font.family)}
:root{color-scheme:dark light}
html,body{margin:0;background:${rgbToCss(page.background)}}
body{padding:16px;color:${rgbToCss(page.foreground)}}
pre{margin:0;font:15px/1.45 ${family}${features};white-space:pre;tab-size:2}
/* inline-block lets a span's background fill the whole cell height, as a terminal cell does */
pre span{display:inline-block;vertical-align:top}
</style></head><body><pre>${body}</pre></body></html>
`;
}
