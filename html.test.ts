import { describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ansiLineToHtml, fontFaceCss, pageFontFromEnv, renderHtmlPage, userFontDirectories } from './html.ts';

describe('progress HTML rendering', () => {
  it('turns SGR runs into styled spans and escapes the text', () => {
    const html = ansiLineToHtml(
      '\u001b[38;2;1;2;3;1mHead\u001b[0m <b> \u001b[3;4mem\u001b[23m\u001b[48;5;196mbg\u001b[49m \u001b[31mred\u001b[39m',
      [{ b: 0, g: 0, r: 0 }, { b: 9, g: 8, r: 7 }],
    );

    expect(html).toBe(
      '<span style="color:rgb(1 2 3);font-weight:700">Head</span>'
      + ' &lt;b&gt; '
      + '<span style="font-style:italic;text-decoration:underline">em</span>'
      + '<span style="background:rgb(255 0 0);text-decoration:underline">bg</span>'
      + '<span style="text-decoration:underline"> </span>'
      + '<span style="color:rgb(7 8 9);text-decoration:underline">red</span>',
    );
  });

  it('builds a self-contained page with the terminal colors and the configured font', async () => {
    const page = await renderHtmlPage({
      background: { b: 75, g: 57, r: 38 },
      foreground: { b: 247, g: 237, r: 225 },
      rows: ['one', '\u001b[1mtwo\u001b[22m'],
      title: 'progress · test',
      font: { family: 'Mono Lisa', features: '"ss01"' },
    });

    expect(page).toContain('<title>progress · test</title>');
    expect(page).toContain('background:rgb(38 57 75)');
    expect(page).toContain('font:15px/1.45 "Mono Lisa",ui-monospace');
    expect(page).toContain('font-feature-settings:"ss01"');
    expect(page).toContain('<pre>one\n<span style="font-weight:700">two</span></pre>');
  });

  it('uses the system monospace without a configured font', async () => {
    const page = await renderHtmlPage({ background: { b: 0, g: 0, r: 0 }, foreground: { b: 255, g: 255, r: 255 }, rows: ['x'], title: 't', font: {} });

    expect(page).toContain('font:15px/1.45 ui-monospace,');
    expect(page).not.toContain('@font-face');
    expect(page).not.toContain('font-feature-settings');
  });

  it('keeps CSS from the font settings out of the page', async () => {
    const page = await renderHtmlPage({
      background: { b: 0, g: 0, r: 0 }, foreground: { b: 255, g: 255, r: 255 }, rows: ['x'], title: 't',
      font: { family: 'foo\r; color:red; } body { background:url(x) } /*', features: '"ss01"; } body { color:red }' },
    });

    expect(page).toContain('font:15px/1.45 "foo; color:red; } body { background:url(x) } /*",ui-monospace');
    expect(page).not.toContain('\r');
    expect(page).not.toContain('font-feature-settings');
  });

  it('reads the font settings from the environment', () => {
    expect(pageFontFromEnv({ PI_PROGRESS_FONT: ' Fira Code ', PI_PROGRESS_FONT_FEATURES: '"calt"' })).toEqual({ family: 'Fira Code', features: '"calt"' });
    expect(pageFontFromEnv({ PI_PROGRESS_FONT: '' })).toEqual({ family: undefined, features: undefined });
  });

  it('inlines the faces it finds in the user font folders', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'pi-progress-fonts-'));
    try {
      writeFileSync(join(directory, 'FiraCode-Regular.ttf'), 'regular');
      const css = await fontFaceCss('Fira Code', [join(directory, 'missing'), directory]);

      expect(css).toBe(`@font-face{font-family:"Fira Code";font-style:normal;font-weight:400;src:url(data:font/ttf;base64,${Buffer.from('regular').toString('base64')}) format("truetype")}`);
      expect(await fontFaceCss(undefined, [directory])).toBe('');
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it('knows the user font folder of each OS', () => {
    expect(userFontDirectories('darwin', '/h')).toEqual(['/h/Library/Fonts']);
    expect(userFontDirectories('linux', '/h')).toEqual(['/h/.local/share/fonts', '/h/.fonts']);
    expect(userFontDirectories('win32', '/h')).toEqual(['/h/AppData/Local/Microsoft/Windows/Fonts']);
  });
});
