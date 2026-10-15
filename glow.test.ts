import { describe, expect, it, vi } from 'vitest';
import {
  buildGlowStyle,
  extractBackgroundAnsi,
  preserveTerminalBackground,
  recolorForTheme,
  renderMarkdownWithGlow,
  type ReportTheme,
  SLOT_TOKENS,
} from './glow.ts';

const TOKEN_ANSI: Record<string, string> = {
  mdCode: '\u001b[38;2;4;5;6m',
  mdHeading: '\u001b[38;2;1;2;3m',
  mdQuote: '\u001b[38;2;7;8;9m\u001b[2m',
  text: '\u001b[38;2;10;11;12m',
};

function fakeTheme(appearance: 'dark' | 'light' = 'dark'): ReportTheme {
  return {
    appearance,
    getFgAnsi: (token) => TOKEN_ANSI[token] ?? '',
  };
}

describe('istack-progress Glow rendering', () => {
  it('renders through Glow with a generated style and recolors slots to theme tokens', async () => {
    const execute = vi.fn().mockResolvedValue({
      code: 0,
      stderr: '',
      stdout: '\n\u001b[33;1mHeading\u001b[0m\n\n\u001b[37mBody \u001b[0m\u001b[36mcode\u001b[0m\n',
    });
    const writeStyle = vi.fn().mockResolvedValue('/tmp/style/style.json');
    const removeStyle = vi.fn().mockResolvedValue(undefined);
    const signal = new AbortController().signal;

    const lines = await renderMarkdownWithGlow(
      '# Heading\n\nBody `code`',
      74,
      fakeTheme(),
      signal,
      { execute, removeStyle, writeStyle },
    );

    expect(execute).toHaveBeenCalledWith(
      ['-', '--pager=false', '--style', '/tmp/style/style.json', '--width', '74'],
      '# Heading\n\nBody `code`',
      signal,
    );
    expect(writeStyle).toHaveBeenCalledWith(buildGlowStyle(74));
    expect(removeStyle).toHaveBeenCalledWith('/tmp/style/style.json');
    expect(lines).toEqual([
      '',
      '\u001b[38;2;1;2;3;1mHeading\u001b[0m',
      '',
      '\u001b[38;2;10;11;12mBody \u001b[0m\u001b[38;2;4;5;6mcode\u001b[0m',
    ]);
  });

  it('falls back to the built-in style for the theme appearance when the style file cannot be written', async () => {
    const execute = vi.fn().mockResolvedValue({ code: 0, stderr: '', stdout: 'Body\n' });
    const writeStyle = vi.fn().mockRejectedValue(new Error('read-only'));

    await renderMarkdownWithGlow(
      'Body',
      40,
      fakeTheme('light'),
      new AbortController().signal,
      { execute, writeStyle },
    );

    expect(execute.mock.calls[0]?.[0]).toEqual(
      ['-', '--pager=false', '--style', 'light', '--width', '40'],
    );
  });

  it('shows the raw Markdown with a notice when Glow is not installed', async () => {
    const execute = vi.fn().mockRejectedValue(
      Object.assign(new Error('spawn glow ENOENT'), { code: 'ENOENT' }),
    );

    const lines = await renderMarkdownWithGlow(
      '# Heading\n\nBody',
      40,
      fakeTheme(),
      new AbortController().signal,
      { execute, removeStyle: vi.fn(), writeStyle: vi.fn().mockResolvedValue('/tmp/s.json') },
    );

    expect(lines[0]).toContain('Glow unavailable (not on PATH)');
    expect(lines).toContain('# Heading');
    expect(lines).toContain('Body');
  });

  it('reports Glow failures instead of showing incomplete output', async () => {
    const execute = vi.fn().mockResolvedValue({
      code: 1,
      stderr: 'style failed',
      stdout: 'partial output',
    });

    await expect(renderMarkdownWithGlow(
      'Report',
      74,
      fakeTheme(),
      new AbortController().signal,
      { execute, removeStyle: vi.fn(), writeStyle: vi.fn().mockResolvedValue('/tmp/s.json') },
    )).rejects.toThrow('style failed');
  });

  it('maps every 16-color slot to one distinct theme token and leaves other codes alone', () => {
    const tokens = Object.values(SLOT_TOKENS);
    expect(new Set(tokens).size).toBe(tokens.length);

    const recolored = recolorForTheme(
      '\u001b[1m\u001b[90;3mquote\u001b[0m \u001b[38;2;9;9;9mkeep\u001b[39m \u001b[31mno token\u001b[0m',
      fakeTheme(),
    );

    expect(recolored).toBe(
      '\u001b[1m\u001b[38;2;7;8;9;2;3mquote\u001b[0m \u001b[38;2;9;9;9mkeep\u001b[39m \u001b[31mno token\u001b[0m',
    );
  });

  it('recolors the 256-color indices Chroma emits inside code blocks', () => {
    const recolored = recolorForTheme(
      '\u001b[38;5;3mheading slot\u001b[0m \u001b[38;5;231mbright white\u001b[0m \u001b[38;5;120mcube\u001b[0m',
      { appearance: 'dark', getFgAnsi: (token) => (token === 'mdHeading' ? '\u001b[38;2;1;2;3m' : '') },
    );

    expect(recolored).toBe(
      '\u001b[38;2;1;2;3mheading slot\u001b[0m \u001b[38;5;231mbright white\u001b[0m \u001b[38;5;120mcube\u001b[0m',
    );
  });

  it('sizes the horizontal rule to the panel and keeps body text upright', () => {
    const style = buildGlowStyle(30) as { emph: { italic: boolean }; hr: { format: string }; text: object };

    expect(style.hr.format).toBe(`\n${'─'.repeat(30)}\n`);
    expect(style.emph.italic).toBe(true);
    expect(style.text).toEqual({});
  });

  it('keeps the panel background active across Glow resets', () => {
    const glowLine = 'Before\u001b[0m after\u001b[49m end';
    const backgroundAnsi = extractBackgroundAnsi((text) =>
      `\u001b[48;5;255m${text}\u001b[49m`
    );
    const opaque = preserveTerminalBackground(glowLine, backgroundAnsi);

    expect(opaque).toBe(
      'Before\u001b[0m\u001b[48;5;255m after\u001b[49m\u001b[48;5;255m end',
    );
  });
});
