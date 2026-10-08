import { describe, expect, it, vi } from 'vitest';
import { registerWhereAreYou } from './index.ts';

function createHarness(skillPath = '/skills/show-me/SKILL.md') {
  const commands = new Map<string, { handler: Function }>();
  const pi = {
    exec: vi.fn().mockResolvedValue({ stdout: '', stderr: '', code: 1 }),
    registerCommand(name: string, command: { handler: Function }) {
      commands.set(name, command);
    },
  };
  const runSideProcess = vi.fn().mockResolvedValue({
    stdout: '```text\nGoal\n  Finish checkout.\n\nRemaining\n  1. Verify payment.\n```',
    stderr: '',
    code: 0,
  });
  const renderMarkdown = vi.fn().mockResolvedValue([
    'Goal',
    '  Finish checkout.',
    '',
    'Remaining',
    '  1. Verify payment.',
  ]);
  registerWhereAreYou(pi as never, { renderMarkdown, runSideProcess });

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
    renderMarkdown,
    requestRender,
    runSideProcess,
  };
}

describe('/istack-where-are-you', () => {
  it('runs show-me as an isolated remaining-work report without adding session entries', async () => {
    const {
      commands,
      ctx,
      rendered,
      renderMarkdown,
      requestRender,
      runSideProcess,
    } = createHarness();

    await commands.get('istack-where-are-you')?.handler('payment flow', ctx);

    expect(runSideProcess).toHaveBeenCalledOnce();
    expect(renderMarkdown).toHaveBeenCalledOnce();
    const request = runSideProcess.mock.calls[0][0];
    expect(request.input).toMatch(/^\/skill:show-me Help me understand, at a high level/);
    expect(request.input).toContain('Requested focus: payment flow');
    expect(request.input).toContain('ACTIVE; work may be incomplete');
    expect(request.args).toEqual(expect.arrayContaining([
      '--no-session',
      '--no-tools',
      '--no-extensions',
      '--no-skills',
      '--skill',
      '/skills/show-me/SKILL.md',
      '--no-context-files',
    ]));
    expect(rendered[0].join('\n')).toContain(
      '/istack-where-are-you — payment flow',
    );
    expect(requestRender).toHaveBeenCalled();
    expect(ctx.sessionManager).not.toHaveProperty('appendMessage');
  });

  it('rejects non-terminal invocation before starting the side process', async () => {
    const { commands, ctx, runSideProcess } = createHarness();
    ctx.mode = 'rpc';

    await commands.get('istack-where-are-you')?.handler('', ctx);

    expect(ctx.ui.notify).toHaveBeenCalledWith(
      '/istack-where-are-you requires interactive terminal mode.',
      'error',
    );
    expect(runSideProcess).not.toHaveBeenCalled();
  });

  it('requires show-me before opening the report', async () => {
    const { commands, ctx, runSideProcess } = createHarness();
    ctx.getSystemPromptOptions = () => ({ skills: [] });

    await commands.get('istack-where-are-you')?.handler('', ctx);

    expect(ctx.ui.notify).toHaveBeenCalledWith(
      '/istack-where-are-you requires the show-me skill to be available in this session.',
      'error',
    );
    expect(ctx.ui.custom).not.toHaveBeenCalled();
    expect(runSideProcess).not.toHaveBeenCalled();
  });
});
