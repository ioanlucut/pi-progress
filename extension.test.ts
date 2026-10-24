import { describe, expect, it, vi } from 'vitest';
import { registerStatus } from './index.ts';
import type { StatusPanel } from './overlay.ts';

function createHarness(skillPath = '/skills/show-me/SKILL.md', keepOpen = false) {
  const events = new Map<string, () => void>();
  const panels: StatusPanel[] = [];
  const commands = new Map<string, { handler: Function }>();
  const pi = {
    on: (event: string, handler: () => void) => events.set(event, handler),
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
  registerStatus(pi as never, { renderMarkdown, runSideProcess });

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
      let close!: () => void;
      const closed = new Promise<void>((resolve) => { close = resolve; });
      const panel = factory(
        { terminal: { rows: 40 }, requestRender },
        theme,
        {},
        close,
      );
      panels.push(panel);
      rendered.push(panel.render(100));
      if (keepOpen) await closed;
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
    abort: vi.fn(),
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
    events,
    panels,
    commands,
    ctx,
    pi,
    rendered,
    renderMarkdown,
    requestRender,
    runSideProcess,
  };
}

describe('/istack-status', () => {
  it('runs show-me as an isolated remaining-work report without adding session entries', async () => {
    const {
      commands,
      ctx,
      rendered,
      renderMarkdown,
      requestRender,
      runSideProcess,
    } = createHarness();

    await commands.get('istack-status')?.handler('payment flow', ctx);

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
    expect(rendered[0].join('\n')).toContain('◆ istack-status · payment flow');
    expect(requestRender).toHaveBeenCalled();
    expect(ctx.sessionManager).not.toHaveProperty('appendMessage');
  });

  it('cancels all open reports on shutdown and resolves their overlay lifecycles', async () => {
    const { commands, ctx, events, panels, renderMarkdown, runSideProcess } = createHarness(undefined, true);
    runSideProcess.mockImplementation(({ signal }: { signal: AbortSignal }) => new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    }));
    const first = commands.get('istack-status')!.handler('first', ctx);
    const second = commands.get('istack-status')!.handler('second', ctx);
    await vi.waitFor(() => expect(runSideProcess).toHaveBeenCalledTimes(2));
    events.get('session_shutdown')!();
    events.get('session_shutdown')!();

    expect(runSideProcess.mock.calls.every(([request]) => request.signal.aborted)).toBe(true);
    await Promise.all([first, second]);
    expect(renderMarkdown).not.toHaveBeenCalled();
    expect(panels).toHaveLength(2);
    expect(ctx.ui.notify).not.toHaveBeenCalled();
  });

  it('closes a completed report on shutdown without cancelling the main agent', async () => {
    const { commands, ctx, events, panels, renderMarkdown, runSideProcess } = createHarness(undefined, true);
    const handler = commands.get('istack-status')!.handler('', ctx);
    await vi.waitFor(() => expect(renderMarkdown).toHaveBeenCalledOnce());
    const closed = vi.fn();
    void handler.then(closed);
    await Promise.resolve();
    expect(closed).not.toHaveBeenCalled();
    events.get('session_shutdown')!();
    await handler;

    expect(closed).toHaveBeenCalledOnce();
    expect(runSideProcess.mock.calls[0][0].signal.aborted).toBe(true);
    expect(ctx.abort).not.toHaveBeenCalled();
    panels[0].dispose();
  });

  it('cancels only the selected report on Escape', async () => {
    const { commands, ctx, events, panels, runSideProcess } = createHarness(undefined, true);
    runSideProcess.mockImplementation(({ signal }: { signal: AbortSignal }) => new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    }));
    const first = commands.get('istack-status')!.handler('first', ctx);
    const second = commands.get('istack-status')!.handler('second', ctx);
    await vi.waitFor(() => expect(runSideProcess).toHaveBeenCalledTimes(2));
    // The two handlers race through real file reads, so match each report by its focus, not by call order.
    const reportFor = (focus: string) => runSideProcess.mock.calls.find(([request]) =>
      request.input.includes(`Requested focus: ${focus}`))![0];
    panels.find((panel) => panel.render(100).join('\n').includes('first'))!.handleInput('\u001b');
    await first;

    expect(reportFor('first').signal.aborted).toBe(true);
    expect(reportFor('second').signal.aborted).toBe(false);
    expect(ctx.abort).not.toHaveBeenCalled();
    events.get('session_shutdown')!();
    await second;
  });

  it('does not start a report when shutdown occurs before its controller is ready', async () => {
    const { commands, ctx, events, runSideProcess } = createHarness(undefined, true);
    const handler = commands.get('istack-status')!.handler('', ctx);
    events.get('session_shutdown')!();
    await handler;

    expect(runSideProcess).not.toHaveBeenCalled();
  });

  it('rejects non-terminal invocation before starting the side process', async () => {
    const { commands, ctx, runSideProcess } = createHarness();
    ctx.mode = 'rpc';

    await commands.get('istack-status')?.handler('', ctx);

    expect(ctx.ui.notify).toHaveBeenCalledWith(
      '/istack-status requires interactive terminal mode.',
      'error',
    );
    expect(runSideProcess).not.toHaveBeenCalled();
  });

  it('requires show-me before opening the report', async () => {
    const { commands, ctx, runSideProcess } = createHarness();
    ctx.getSystemPromptOptions = () => ({ skills: [] });

    await commands.get('istack-status')?.handler('', ctx);

    expect(ctx.ui.notify).toHaveBeenCalledWith(
      '/istack-status requires the show-me skill to be available in this session.',
      'error',
    );
    expect(ctx.ui.custom).not.toHaveBeenCalled();
    expect(runSideProcess).not.toHaveBeenCalled();
  });
});
