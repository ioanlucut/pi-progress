import { spawn } from 'node:child_process';

export type GlowStyle = 'dark' | 'light';

export type RenderMarkdown = (
  markdown: string,
  width: number,
  style: GlowStyle,
  signal: AbortSignal,
) => Promise<string[]>;

type GlowResult = {
  code: number | null;
  stderr: string;
  stdout: string;
};

type RunGlow = (
  args: string[],
  markdown: string,
  signal: AbortSignal,
) => Promise<GlowResult>;

const ANSI_ITALIC_ON = '\u001b[3m';
const ANSI_ITALIC_OFF = '\u001b[23m';
const ANSI_BACKGROUND_OFF = '\u001b[49m';
const ANSI_STYLE_PATTERN = /\u001b\[([0-9;]*)m/g;

function ansiCodes(parameters: string): number[] {
  return parameters === ''
    ? [0]
    : parameters.split(';').map((code) => Number(code || '0'));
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
      { signal, stdio: ['pipe', 'pipe', 'pipe'] },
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

export async function renderMarkdownWithGlow(
  markdown: string,
  width: number,
  style: GlowStyle,
  signal: AbortSignal,
  execute: RunGlow = runGlow,
): Promise<string[]> {
  const result = await execute(
    [
      '-',
      '--pager=false',
      '--style',
      style,
      '--width',
      String(width),
    ],
    markdown,
    signal,
  );
  if (result.code !== 0) {
    throw new Error(
      result.stderr.trim()
        || `Glow exited with status ${String(result.code)}.`,
    );
  }

  const lines = result.stdout.replaceAll('\r\n', '\n').split('\n');
  if (lines.at(-1) === '') lines.pop();
  return lines.length > 0 ? lines : [' '];
}

export function applyTerminalItalics(line: string): string {
  const italicized = line.replace(
    ANSI_STYLE_PATTERN,
    (sequence, parameters: string) => {
      const codes = ansiCodes(parameters);
      return codes.includes(0) || codes.includes(23)
        ? `${sequence}${ANSI_ITALIC_ON}`
        : sequence;
    },
  );
  return `${ANSI_ITALIC_ON}${italicized}${ANSI_ITALIC_OFF}`;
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
