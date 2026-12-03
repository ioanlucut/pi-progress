import { describe, expect, it } from 'vitest';
import { terminalText } from './terminal.ts';

describe('terminalText', () => {
  it.each([
    ['an OSC title ended by BEL', 'a\u001b]0;two words\u0007b'],
    ['an OSC clipboard write ended by ST', 'a\u001b]52;c;dGVzdA==\u001b\\b'],
    ['a DCS string', 'a\u001bPq some data\u001b\\b'],
    ['a C1 OSC string', 'a\u009d0;two words\u009cb'],
  ])('removes %s with its payload text', (_label, input) => {
    expect(terminalText(input)).toBe('ab');
  });

  it('keeps plain text, tabs and newlines', () => {
    expect(terminalText('one\ttwo\r\nthree')).toBe('one\ttwo\nthree');
  });

  it('keeps text after a lone C1 byte from mojibake', () => {
    expect(terminalText('He said \u00e2\u0080\u009dhello\u00e2\u0080\u009d and then wrote more.')).toBe('He said \u00e2hello\u00e2 and then wrote more.');
  });

  it('keeps text between mojibake quote pairs', () => {
    const latin1 = Buffer.from('She said \u201cyes\u201d and then \u201cno\u201d loudly.', 'utf8').toString('latin1');
    expect(terminalText(latin1)).toContain('and then');
  });

  it('removes many unterminated sequences', () => {
    expect(terminalText(`a${'\u001b]'.repeat(50_000)}`)).toBe('a');
    expect(terminalText(`a${'\u009dx'.repeat(50_000)}`)).toBe(`a${'x'.repeat(50_000)}`);
  });

  it.each(['\u001b]', '\u009dx'])('scales linearly on unterminated %j sequences', (unit) => {
    // Growth rate, not a wall-clock limit: 4x the input costs about 4x when linear, 16x when quadratic.
    const fastest = (count: number) => {
      const input = `a${unit.repeat(count)}`;
      let best = Infinity;
      for (let run = 0; run < 5; run++) {
        const started = performance.now();
        terminalText(input);
        best = Math.min(best, performance.now() - started);
      }
      return best;
    };
    fastest(5_000); // warm up the regex engine
    expect(fastest(80_000) / Math.max(fastest(20_000), 0.05)).toBeLessThan(10);
  });

  it.each([
    ['right-to-left override', 'a\u202eb'],
    ['left-to-right isolate', 'a\u2066b\u2069'],
    ['zero-width space', 'a\u200bb'],
    ['Arabic letter mark', 'a\u061cb'],
  ])('removes the %s that can reorder or hide text', (_label, input) => {
    expect(terminalText(input)).toBe('ab');
  });

  it('keeps the zero-width joiner inside emoji', () => {
    expect(terminalText('\u{1F469}\u200d\u{1F4BB}')).toBe('\u{1F469}\u200d\u{1F4BB}');
  });
});
