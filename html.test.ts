import { describe, expect, it } from 'vitest';
import { ansiLineToHtml, renderHtmlPage } from './html.ts';

describe('istack-progress HTML rendering', () => {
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

  it('builds a self-contained page in MonoLisaCode with the terminal colors', async () => {
    const page = await renderHtmlPage({
      background: { b: 75, g: 57, r: 38 },
      foreground: { b: 247, g: 237, r: 225 },
      rows: ['one', '\u001b[1mtwo\u001b[22m'],
      title: 'istack-progress · test',
    });

    expect(page).toContain('<title>istack-progress · test</title>');
    expect(page).toContain('background:rgb(38 57 75)');
    expect(page).toContain('"MonoLisaCode"');
    expect(page).toContain('<pre>one\n<span style="font-weight:700">two</span></pre>');
  });
});
