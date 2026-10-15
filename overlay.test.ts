import { afterEach, describe, expect, it, vi } from 'vitest';
import { findSections, showProgressOverlay } from './overlay.ts';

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
  const actions = { copy: vi.fn(async () => {}), open: vi.fn(async () => {}) };
  const theme = {
    appearance: 'dark',
    name: 'system',
    bg: vi.fn((_color: string, text: string) => text),
    bold: vi.fn((text: string) => text),
    fg: vi.fn((_color: string, text: string) => text),
    getFgAnsi: vi.fn(() => ''),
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
    actions,
    close,
    ctx,
    getPanel: () => panel,
    renderMarkdown,
    requestRender,
    theme,
  };
}

describe('istack-progress terminal overlay', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('updates the ephemeral panel with the generated report', async () => {
    const {
      ctx,
      getPanel,
      renderMarkdown,
      requestRender,
      theme,
    } = createHarness();
    const abortController = new AbortController();
    const overlay = showProgressOverlay(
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
      72,
      theme,
      abortController.signal,
    );
    expect(rendered).toContain('◆ istack-progress');
    expect(rendered).toContain('· checkout flow');
    expect(rendered).not.toContain('```');
    expect(rendered).toContain('PAY-1477');
    expect(rendered).toContain('Geometry fixed');
    expect(rendered).toContain('Merge and deploy remain');
    expect(rendered).toContain('delivery is not.');
    expect(rendered).not.toContain('\u001b[3m');
    expect(theme.fg).toHaveBeenCalledWith('accent', expect.stringContaining('istack-progress'));
    expect(requestRender).toHaveBeenCalled();
  });

  it('renders every row as an opaque, fully bordered panel on the neutral surface', async () => {
    const { ctx, getPanel, renderMarkdown, theme } = createHarness();
    const overlay = showProgressOverlay(
      ctx as never,
      '',
      new AbortController(),
      renderMarkdown,
    );
    const controller = await overlay.controllerReady;
    await controller.setAnswer('Status\n\nMore status');

    const rendered = getPanel()?.render(80) ?? [];

    expect(theme.bg).toHaveBeenCalledTimes(rendered.length + 1);
    expect(theme.bg.mock.calls.every(([token]) => token === 'toolPendingBg')).toBe(true);
    expect(rendered[0]?.trimStart()).toMatch(/^╭.*╮$/);
    expect(rendered.at(-1)?.trimStart()).toMatch(/^╰.*╯$/);
    expect(
      rendered.slice(1, -1).every((line) =>
        /^[│├].*[│┤]$/.test(line.trimStart())
      ),
    ).toBe(true);
  });

  it('animates a spinner while the report is pending and stops it once the answer lands', async () => {
    vi.useFakeTimers();
    const { ctx, getPanel, renderMarkdown, requestRender } = createHarness();
    const overlay = showProgressOverlay(
      ctx as never,
      '',
      new AbortController(),
      renderMarkdown,
    );
    const controller = await overlay.controllerReady;

    const first = getPanel()?.render(80).join('\n') ?? '';
    vi.advanceTimersByTime(80);
    const second = getPanel()?.render(80).join('\n') ?? '';

    expect(first).toContain('Reading the session');
    expect(first).toMatch(/[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏]/);
    expect(first).not.toBe(second);

    await controller.setAnswer('Done');
    const rendersAfterAnswer = requestRender.mock.calls.length;
    vi.advanceTimersByTime(800);

    expect(requestRender.mock.calls.length).toBe(rendersAfterAnswer);
  });

  it('starts at the top, shows the scroll position, and handles fullscreen mouse-wheel scrolling', async () => {
    const {
      ctx,
      getPanel,
      renderMarkdown,
      requestRender,
    } = createHarness(10);
    const overlay = showProgressOverlay(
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

    const atTop = panel?.render(80).join('\n') ?? '';
    expect(atTop).toContain('Line 01');
    expect(atTop).toContain('●·······');

    const scrollDown = panel?.handleMouse?.({
      type: 'wheel',
      wheelDelta: 10,
    });

    expect(scrollDown).toEqual({ handled: true, render: true });
    const scrolled = panel?.render(80).join('\n') ?? '';
    expect(scrolled).not.toContain('Line 01');
    expect(scrolled).toMatch(/·+●·*/);

    panel?.handleInput('\u001b[F'); // End
    expect(panel?.render(80).join('\n')).toContain('·······●');

    const scrollUp = panel?.handleMouse?.({
      type: 'wheel',
      wheelDelta: -100,
    });

    expect(scrollUp).toEqual({ handled: true, render: true });
    expect(panel?.render(80).join('\n')).toContain('Line 01');
    expect(requestRender).toHaveBeenCalled();
  });

  it('jumps between sections, names the current one, and runs the open and copy actions', async () => {
    const { actions, ctx, getPanel, renderMarkdown, theme } = createHarness(12);
    const overlay = showProgressOverlay(
      ctx as never,
      'focus',
      new AbortController(),
      renderMarkdown,
      actions,
    );
    const controller = await overlay.controllerReady;
    const markdown = [
      '# Where we stand',
      '',
      'Line a',
      'Line b',
      '',
      '## What remains',
      '',
      'Line c',
      'Line d',
      'Line e',
      '',
      '## Evidence',
      '',
      'Line f',
      'Line g',
    ].join('\n');
    await controller.setAnswer(markdown);
    const panel = getPanel();

    expect(panel?.render(80).join('\n')).toContain('1/3 Where we stand');

    panel?.handleInput('n');
    let view = panel?.render(80).join('\n') ?? '';
    expect(view).toContain('2/3 What remains');
    expect(view).not.toContain('Line a');

    panel?.handleInput('n');
    expect(panel?.render(80).join('\n')).toContain('3/3 Evidence');

    panel?.handleInput('p');
    expect(panel?.render(80).join('\n')).toContain('2/3 What remains');

    panel?.handleInput('g');
    view = panel?.render(80).join('\n') ?? '';
    expect(view).toContain('Line a');
    // At 80 columns the hints give way to the section label, so only their head survives.
    expect(view).toContain('j/k scroll · n/p section');
    expect(view).toContain('1/3 Where we stand');

    panel?.handleInput('y');
    await vi.waitFor(() => expect(actions.copy).toHaveBeenCalledWith(markdown));
    expect(panel?.render(80).join('\n')).toContain('Markdown copied');

    panel?.handleInput('o');
    await vi.waitFor(() => expect(actions.open).toHaveBeenCalledOnce());
    const [rows, openTheme, title] = actions.open.mock.calls[0] as unknown as [string[], unknown, string];
    expect(rows[0]).toMatch(/^╭/);
    expect(openTheme).toBe(theme);
    expect(title).toBe('istack-progress · focus');
  });

  it('matches Markdown headings to rendered rows and skips fenced code', () => {
    const sections = findSections(
      '# Top\n\n```text\n# not a heading\n```\n\n## `Next` *step*\n',
      ['', 'Top', '', '# not a heading', '', '▎ Next step', ''],
    );

    expect(sections).toEqual([
      { row: 1, title: 'Top' },
      { row: 5, title: 'Next step' },
    ]);
  });

  it('dismisses and aborts only the side report on Escape', () => {
    const { close, ctx, getPanel, renderMarkdown } = createHarness();
    const abortController = new AbortController();
    showProgressOverlay(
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
