import { describe, expect, it, vi } from 'vitest';
import { showWhereAreYouOverlay } from './overlay.ts';

function createHarness(terminalRows = 40) {
  const renderMarkdown = vi.fn(async (markdown: string) =>
    markdown.split('\n').filter((line) => !line.startsWith('```'))
  );
  let panel: {
    handleInput(data: string): void;
    handleMouse?(event: unknown): { handled?: boolean } | undefined;
    render(width: number): string[];
  } | undefined;
  const close = vi.fn();
  const requestRender = vi.fn();
  const theme = {
    name: 'light',
    bg: vi.fn((_color: string, text: string) => text),
    bold: vi.fn((text: string) => text),
    fg: vi.fn((_color: string, text: string) => text),
    italic: vi.fn((text: string) => text),
    strikethrough: vi.fn((text: string) => text),
    underline: vi.fn((text: string) => text),
  };
  const ctx = {
    ui: {
      custom: vi.fn((factory) => {
        panel = factory(
          { terminal: { rows: terminalRows }, requestRender },
          theme,
          {},
          close,
        );
        return new Promise<void>(() => {});
      }),
    },
  };
  return {
    close,
    ctx,
    getPanel: () => panel,
    renderMarkdown,
    requestRender,
    theme,
  };
}

describe('istack-where-are-you terminal overlay', () => {
  it('updates the ephemeral panel with the generated report', async () => {
    const {
      ctx,
      getPanel,
      renderMarkdown,
      requestRender,
    } = createHarness();
    const abortController = new AbortController();
    const overlay = showWhereAreYouOverlay(
      ctx as never,
      'checkout flow',
      abortController,
      renderMarkdown,
    );
    const controller = await overlay.controllerReady;

    getPanel()?.render(80);
    const answer = '```text\nPAY-1477\n├── Geometry fixed\n└── Merge and deploy remain\n```\n\nThe implementation is ready; delivery is not.';
    await controller.setAnswer(answer);
    const rendered = getPanel()?.render(80).join('\n') ?? '';

    expect(renderMarkdown).toHaveBeenCalledWith(
      answer,
      74,
      'light',
      abortController.signal,
    );
    expect(rendered).toContain('/istack-where-are-you — checkout flow');
    expect(rendered).not.toContain('```');
    expect(rendered).toContain('PAY-1477');
    expect(rendered).toContain('Geometry fixed');
    expect(rendered).toContain('Merge and deploy remain');
    expect(rendered).toContain('delivery is not.');
    expect(rendered).toContain('\u001b[3mPAY-1477\u001b[23m');
    expect(requestRender).toHaveBeenCalled();
  });

  it('renders every row as an opaque, fully bordered panel', async () => {
    const { ctx, getPanel, renderMarkdown, theme } = createHarness();
    const overlay = showWhereAreYouOverlay(
      ctx as never,
      '',
      new AbortController(),
      renderMarkdown,
    );
    const controller = await overlay.controllerReady;
    await controller.setAnswer('Status\n\nMore status');

    const rendered = getPanel()?.render(80) ?? [];

    expect(theme.bg).toHaveBeenCalledTimes(rendered.length + 1);
    expect(rendered[0]?.trimStart()).toMatch(/^╭.*╮$/);
    expect(rendered.at(-1)?.trimStart()).toMatch(/^╰.*╯$/);
    expect(
      rendered.slice(1, -1).every((line) =>
        /^[│├].*[│┤]$/.test(line.trimStart())
      ),
    ).toBe(true);
  });

  it('starts at the top and handles fullscreen mouse-wheel scrolling', async () => {
    const {
      ctx,
      getPanel,
      renderMarkdown,
      requestRender,
    } = createHarness(10);
    const overlay = showWhereAreYouOverlay(
      ctx as never,
      '',
      new AbortController(),
      renderMarkdown,
    );
    const controller = await overlay.controllerReady;
    await controller.setAnswer(
      Array.from(
        { length: 20 },
        (_, index) => `Line ${String(index + 1).padStart(2, '0')}`,
      ).join('\n\n'),
    );
    const panel = getPanel();

    expect(panel?.render(80).join('\n')).toContain('Line 01');

    const scrollDown = panel?.handleMouse?.({
      type: 'wheel',
      wheelDelta: 10,
    });

    expect(scrollDown).toEqual({ handled: true, render: true });
    expect(panel?.render(80).join('\n')).not.toContain('Line 01');

    const scrollUp = panel?.handleMouse?.({
      type: 'wheel',
      wheelDelta: -10,
    });

    expect(scrollUp).toEqual({ handled: true, render: true });
    expect(panel?.render(80).join('\n')).toContain('Line 01');
    expect(requestRender).toHaveBeenCalled();
  });

  it('dismisses and aborts only the side report on Escape', () => {
    const { close, ctx, getPanel, renderMarkdown } = createHarness();
    const abortController = new AbortController();
    showWhereAreYouOverlay(
      ctx as never,
      '',
      abortController,
      renderMarkdown,
    );

    getPanel()?.handleInput('\u001b');

    expect(abortController.signal.aborted).toBe(true);
    expect(close).toHaveBeenCalledOnce();
  });
});
