import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { registerProgress } from './index.ts';
import type { ProgressPanel } from './overlay.ts';

const skillDirectory = mkdtempSync(join(tmpdir(), 'istack-progress-skill-'));
const skillPath = join(skillDirectory, 'SKILL.md');
writeFileSync(skillPath, '---\nname: show-me\ndescription: test\n---\n\nSHOW_ME_BODY\n');
afterAll(() => rmSync(skillDirectory, { recursive: true, force: true }));

type StreamRequest = {
  context: { messages: { content: string }[] };
  options: { reasoning?: string; signal: AbortSignal };
};

function reportResponse(text: string) {
  return { stopReason: 'stop', content: [{ type: 'text', text }] };
}

function createHarness(keepOpen = false) {
  const events = new Map<string, () => void>();
  const panels: ProgressPanel[] = [];
  const commands = new Map<string, { handler: Function }>();
  const pi = {
    on: (event: string, handler: () => void) => events.set(event, handler),
    exec: vi.fn().mockResolvedValue({ stdout: '', stderr: '', code: 1 }),
    registerCommand(name: string, command: { handler: Function }) {
      commands.set(name, command);
    },
  };
  const requests: StreamRequest[] = [];
  const respond = vi.fn((_request: StreamRequest) => Promise.resolve(reportResponse(
    '```text\nGoal\n  Finish checkout.\n\nRemaining\n  1. Verify payment.\n```',
  )));
  const streamSimple = vi.fn((_model, context, options) => {
    const request = { context, options };
    requests.push(request);
    return { result: () => respond(request) };
  });
  const inputFor = (request: StreamRequest) => request.context.messages[0].content;
  const renderMarkdown = vi.fn().mockResolvedValue([
    'Goal',
    '  Finish checkout.',
    '',
    'Remaining',
    '  1. Verify payment.',
  ]);
  registerProgress(pi as never, { renderMarkdown });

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
    modelRegistry: { streamSimple },
    isIdle: () => false,
    abort: vi.fn(),
    getSystemPromptOptions: () => ({
      skills: [{ name: 'show-me', filePath: skillPath, baseDir: skillDirectory }],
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
    inputFor,
    requestRender,
    requests,
    respond,
  };
}

function waitForAbort({ options }: StreamRequest) {
  return new Promise<never>((_resolve, reject) => {
    options.signal.addEventListener('abort', () => reject(options.signal.reason), { once: true });
  });
}

describe('/istack-progress', () => {
  it('runs show-me in-process with the current model and no tools, without adding session entries', async () => {
    const { commands, ctx, inputFor, rendered, renderMarkdown, requestRender, requests } = createHarness();

    await commands.get('istack-progress')?.handler('payment flow', ctx);

    expect(requests).toHaveLength(1);
    expect(renderMarkdown).toHaveBeenCalledOnce();
    const [request] = requests;
    const input = inputFor(request);
    expect(input).toMatch(new RegExp(`^<skill name="show-me" location="${skillPath}">\\nReferences are relative to ${skillDirectory}\\.\\n\\nSHOW_ME_BODY\\n</skill>\\n\\nHelp me understand, at a high level`));
    expect(input).toContain('Requested focus: payment flow');
    expect(input).toContain('ACTIVE; work may be incomplete');
    expect(request.context).toMatchObject({ tools: [] });
    expect(request.context).not.toHaveProperty('systemPrompt');
    expect(request.options.reasoning).toBe('high');
    expect(rendered[0].join('\n')).toContain('◆ istack-progress · payment flow');
    expect(requestRender).toHaveBeenCalled();
    expect(ctx.sessionManager).not.toHaveProperty('appendMessage');
  });

  it('shows the provider error in the panel', async () => {
    const { commands, ctx, panels, respond } = createHarness();
    respond.mockResolvedValueOnce({ stopReason: 'error', content: [], errorMessage: 'Unknown provider "router"' } as never);

    await commands.get('istack-progress')?.handler('', ctx);

    expect(panels[0].render(100).join('\n')).toContain('Unknown provider "router"');
  });

  it('cancels all open reports on shutdown and resolves their overlay lifecycles', async () => {
    const { commands, ctx, events, panels, renderMarkdown, requests, respond } = createHarness(true);
    respond.mockImplementation(waitForAbort);
    const first = commands.get('istack-progress')!.handler('first', ctx);
    const second = commands.get('istack-progress')!.handler('second', ctx);
    await vi.waitFor(() => expect(requests).toHaveLength(2));
    events.get('session_shutdown')!();
    events.get('session_shutdown')!();

    expect(requests.every((request) => request.options.signal.aborted)).toBe(true);
    await Promise.all([first, second]);
    expect(renderMarkdown).not.toHaveBeenCalled();
    expect(panels).toHaveLength(2);
    expect(ctx.ui.notify).not.toHaveBeenCalled();
  });

  it('closes a completed report on shutdown without cancelling the main agent', async () => {
    const { commands, ctx, events, panels, renderMarkdown, requests } = createHarness(true);
    const handler = commands.get('istack-progress')!.handler('', ctx);
    await vi.waitFor(() => expect(renderMarkdown).toHaveBeenCalledOnce());
    const closed = vi.fn();
    void handler.then(closed);
    await Promise.resolve();
    expect(closed).not.toHaveBeenCalled();
    events.get('session_shutdown')!();
    await handler;

    expect(closed).toHaveBeenCalledOnce();
    expect(requests[0].options.signal.aborted).toBe(true);
    expect(ctx.abort).not.toHaveBeenCalled();
    panels[0].dispose();
  });

  it('cancels only the selected report on Escape', async () => {
    const { commands, ctx, events, inputFor, panels, requests, respond } = createHarness(true);
    respond.mockImplementation(waitForAbort);
    const first = commands.get('istack-progress')!.handler('first', ctx);
    const second = commands.get('istack-progress')!.handler('second', ctx);
    await vi.waitFor(() => expect(requests).toHaveLength(2));
    // The two handlers race through real file reads, so match each report by its focus, not by call order.
    const reportFor = (focus: string) => requests.find((request) =>
      inputFor(request).includes(`Requested focus: ${focus}`))!.options;
    panels.find((panel) => panel.render(100).join('\n').includes('first'))!.handleInput('\u001b');
    await first;

    expect(reportFor('first').signal.aborted).toBe(true);
    expect(reportFor('second').signal.aborted).toBe(false);
    expect(ctx.abort).not.toHaveBeenCalled();
    events.get('session_shutdown')!();
    await second;
  });

  it('does not start a report when shutdown occurs before its controller is ready', async () => {
    const { commands, ctx, events, requests } = createHarness(true);
    const handler = commands.get('istack-progress')!.handler('', ctx);
    events.get('session_shutdown')!();
    await handler;

    expect(requests).toHaveLength(0);
  });

  it('rejects non-terminal invocation before calling the model', async () => {
    const { commands, ctx, requests } = createHarness();
    ctx.mode = 'rpc';

    await commands.get('istack-progress')?.handler('', ctx);

    expect(ctx.ui.notify).toHaveBeenCalledWith(
      '/istack-progress requires interactive terminal mode.',
      'error',
    );
    expect(requests).toHaveLength(0);
  });

  it('requires show-me before opening the report', async () => {
    const { commands, ctx, requests } = createHarness();
    ctx.getSystemPromptOptions = () => ({ skills: [] });

    await commands.get('istack-progress')?.handler('', ctx);

    expect(ctx.ui.notify).toHaveBeenCalledWith(
      '/istack-progress requires the show-me skill to be available in this session.',
      'error',
    );
    expect(ctx.ui.custom).not.toHaveBeenCalled();
    expect(requests).toHaveLength(0);
  });
});
