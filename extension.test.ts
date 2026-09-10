import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { registerWhereNow } from './index.ts';

const temporaryDirectories: string[] = [];

async function createSkillFile(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'x-where-now-skill-'));
  temporaryDirectories.push(directory);
  const path = join(directory, 'SKILL.md');
  await writeFile(path, 'Use a compact terminal diagram.');
  return path;
}

function createHarness(skillPath: string) {
  const commands = new Map<string, { handler: Function }>();
  const pi = {
    exec: vi.fn().mockResolvedValue({ stdout: '', stderr: '', code: 1 }),
    registerCommand(name: string, command: { handler: Function }) {
      commands.set(name, command);
    },
  };
  const runSideProcess = vi.fn().mockResolvedValue({
    stdout: '```text\nPrevious\n  Done\n  ↓\nNow\n  Working\n  ↓\nNext\n  Verify\n```',
    stderr: '',
    code: 0,
  });
  registerWhereNow(pi as never, { runSideProcess });

  const rendered: string[][] = [];
  const requestRender = vi.fn();
  const theme = {
    bg: vi.fn((_color: string, text: string) => text),
    bold: vi.fn((text: string) => text),
    fg: vi.fn((_color: string, text: string) => text),
    italic: vi.fn((text: string) => text),
    strikethrough: vi.fn((text: string) => text),
    underline: vi.fn((text: string) => text),
  };
  const ui = {
    notify: vi.fn(),
    custom: vi.fn(async (factory) => {
      const panel = factory(
        { terminal: { rows: 40 }, requestRender },
        theme,
        {},
        () => {},
      );
      rendered.push(panel.render(100));
    }),
  };
  const ctx = {
    cwd: process.cwd(),
    mode: 'tui',
    model: {
      id: 'gpt-test',
      name: 'Test model',
      provider: 'test',
      api: 'openai-responses',
      reasoning: true,
      input: ['text'],
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      contextWindow: 100_000,
      maxTokens: 8_000,
    },
    thinkingLevel: 'high',
    isIdle: () => false,
    getSystemPromptOptions: () => ({
      skills: [{ name: 'show-me', filePath: skillPath }],
    }),
    sessionManager: {
      buildContextEntries: () => [
        {
          type: 'message',
          message: {
            role: 'user',
            content: 'Implement it',
            timestamp: 1,
          },
        },
      ],
    },
    ui,
  };
  return {
    commands,
    ctx,
    pi,
    rendered,
    requestRender,
    runSideProcess,
  };
}

afterEach(async () => {
  await Promise.all(
    temporaryDirectories.splice(0).map((directory) =>
      rm(directory, { recursive: true, force: true })
    ),
  );
});

describe('/x-where-now', () => {
  it('runs show-me in an isolated Pi child without adding session entries', async () => {
    const skillPath = await createSkillFile();
    const {
      commands,
      ctx,
      rendered,
      requestRender,
      runSideProcess,
    } = createHarness(skillPath);

    await commands.get('x-where-now')?.handler('payment flow', ctx);

    expect(runSideProcess).toHaveBeenCalledOnce();
    const request = runSideProcess.mock.calls[0][0];
    expect(request.input).toMatch(/^\/skill:show-me /);
    expect(request.input).toContain('Focus: payment flow');
    expect(request.input).toContain('ACTIVE; work may be incomplete');
    expect(request.args).toEqual(expect.arrayContaining([
      '--no-session',
      '--no-tools',
      '--no-extensions',
      '--no-skills',
      '--skill',
      skillPath,
    ]));
    expect(rendered[0].join('\n')).toContain(
      '/x-where-now — payment flow',
    );
    expect(requestRender).toHaveBeenCalled();
    expect(ctx.sessionManager).not.toHaveProperty('appendMessage');
  });

  it('rejects non-terminal invocation before starting the side process', async () => {
    const skillPath = await createSkillFile();
    const { commands, ctx, runSideProcess } = createHarness(skillPath);
    ctx.mode = 'rpc';

    await commands.get('x-where-now')?.handler('', ctx);

    expect(ctx.ui.notify).toHaveBeenCalledWith(
      '/x-where-now requires interactive terminal mode.',
      'error',
    );
    expect(runSideProcess).not.toHaveBeenCalled();
  });

  it('reports a missing show-me skill without opening an overlay', async () => {
    const skillPath = await createSkillFile();
    const { commands, ctx, runSideProcess } = createHarness(skillPath);
    ctx.getSystemPromptOptions = () => ({ skills: [] });

    await commands.get('x-where-now')?.handler('', ctx);

    expect(ctx.ui.notify).toHaveBeenCalledWith(
      '/x-where-now requires the show-me skill to be available in this session.',
      'error',
    );
    expect(ctx.ui.custom).not.toHaveBeenCalled();
    expect(runSideProcess).not.toHaveBeenCalled();
  });
});
