import { describe, expect, it, vi } from 'vitest';
import {
  applyTerminalItalics,
  extractBackgroundAnsi,
  preserveTerminalBackground,
  renderMarkdownWithGlow,
} from './glow.ts';

describe('istack-where-are-you Glow rendering', () => {
  it('renders the complete Markdown through non-interactive Glow', async () => {
    const execute = vi.fn().mockResolvedValue({
      code: 0,
      stderr: '',
      stdout: '\nRendered heading\n\nRendered body\n',
    });
    const signal = new AbortController().signal;

    const lines = await renderMarkdownWithGlow(
      '# Heading\n\nBody',
      74,
      'light',
      signal,
      execute,
    );

    expect(execute).toHaveBeenCalledWith(
      [
        '-',
        '--pager=false',
        '--style',
        'light',
        '--width',
        '74',
      ],
      '# Heading\n\nBody',
      signal,
    );
    expect(lines).toEqual([
      '',
      'Rendered heading',
      '',
      'Rendered body',
    ]);
  });

  it('keeps italics and the panel background active across Glow resets', () => {
    const glowLine = `Before\u001b[0m after\u001b[49m end`;
    const italicized = applyTerminalItalics(glowLine);
    const backgroundAnsi = extractBackgroundAnsi((text) =>
      `\u001b[48;5;255m${text}\u001b[49m`
    );
    const opaque = preserveTerminalBackground(italicized, backgroundAnsi);

    expect(opaque).toContain('\u001b[3mBefore');
    expect(opaque).toContain('\u001b[0m\u001b[48;5;255m\u001b[3m after');
    expect(opaque).toContain('\u001b[49m\u001b[48;5;255m end');
    expect(opaque.endsWith('\u001b[23m')).toBe(true);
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
      'dark',
      new AbortController().signal,
      execute,
    )).rejects.toThrow('style failed');
  });
});
