import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderMarkdownWithGlow } from './glow.ts';
import { findSections, showProgressOverlay } from './overlay.ts';

function deferredLines() {
  let resolve!: (lines: string[]) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<string[]>((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
}

function createHarness(terminalRows = 40) {
  const renderMarkdown = vi.fn(async (markdown: string, _width: number) =>
    markdown.split('\n').filter((line) => !line.startsWith('```'))
  );
  let panel: {
    handleInput(data: string): void;
    handleMouse?(event: unknown): { handled?: boolean } | undefined;
    render(width: number): string[];
    invalidate(): void;
    dispose(): void;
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
        return new Promise<void>((resolve) => { close.mockImplementation(() => resolve()); });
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

  it('reflows at the new width, retains trailing text, and rebuilds section jumps', async () => {
    const { ctx, getPanel, renderMarkdown } = createHarness(12);
    const paragraph = 'word '.repeat(18) + 'TAIL';
    renderMarkdown.mockImplementation(async (_markdown, width) => [
      'Top', ...Array.from({ length: Math.ceil(paragraph.length / width) }, (_, i) =>
        paragraph.slice(i * width, (i + 1) * width)),
      'Next', ...Array.from({ length: 10 }, () => 'detail'),
    ]);
    const controller = await showProgressOverlay(ctx as never, '', new AbortController(), renderMarkdown).controllerReady;
    const panel = getPanel();
    panel?.render(120);
    await controller.setAnswer('# Top\n\n' + paragraph + '\n\n## Next');
    panel?.render(56);
    await vi.waitFor(() => expect(renderMarkdown).toHaveBeenLastCalledWith(
      expect.any(String), 48, expect.any(Object), expect.any(AbortSignal),
    ));
    await vi.waitFor(() => expect(panel?.render(56).join('\n')).toContain('TAIL'));
    panel?.handleInput('n');
    const view = panel?.render(56) ?? [];
    expect(view[1]).toContain('Next');
    expect(view.join('\n')).toContain('2/2 Next');
    panel?.render(120);
    await vi.waitFor(() => expect(renderMarkdown.mock.calls.at(-1)?.[1]).toBe(112));
    const calls = renderMarkdown.mock.calls.length;
    panel?.render(120);
    expect(renderMarkdown).toHaveBeenCalledTimes(calls);
  });

  it('uses the latest width when resized during the initial render', async () => {
    const { ctx, getPanel, renderMarkdown } = createHarness();
    const initial = deferredLines();
    renderMarkdown.mockImplementationOnce(() => initial.promise);
    const controller = await showProgressOverlay(ctx as never, '', new AbortController(), renderMarkdown).controllerReady;
    const answer = controller.setAnswer('latest width');
    await vi.waitFor(() => expect(renderMarkdown).toHaveBeenCalledOnce());
    getPanel()?.render(56);
    initial.resolve(['obsolete width']);
    await answer;
    await vi.waitFor(() => expect(renderMarkdown.mock.calls.at(-1)?.[1]).toBe(48));
    expect(getPanel()?.render(56).join('\n')).toContain('latest width');
  });

  it.each([
    ['answer', 'resolve'], ['error', 'resolve'], ['dismissal', 'resolve'],
    ['answer', 'reject'], ['error', 'reject'], ['dismissal', 'reject'],
  ] as const)('ignores stale render completion after %s (%s)', async (replacement, outcome) => {
    const { ctx, getPanel, renderMarkdown, requestRender } = createHarness();
    const stale = deferredLines();
    renderMarkdown.mockImplementationOnce(() => stale.promise);
    const controller = await showProgressOverlay(ctx as never, '', new AbortController(), renderMarkdown).controllerReady;
    const pending = controller.setAnswer('old');
    await vi.waitFor(() => expect(renderMarkdown).toHaveBeenCalledOnce());
    if (replacement === 'answer') await controller.setAnswer('new');
    if (replacement === 'error') controller.setError('failure');
    if (replacement === 'dismissal') getPanel()?.handleInput('\u001b');
    const calls = requestRender.mock.calls.length;
    if (outcome === 'resolve') stale.resolve(['STALE']);
    else stale.reject(new Error('obsolete failure'));
    await pending;
    expect(requestRender).toHaveBeenCalledTimes(calls);
    expect(getPanel()?.render(80).join('\n')).not.toContain('STALE');
  });

  it('defers resize work and ignores an older width finishing after the latest width', async () => {
    const { ctx, getPanel, renderMarkdown } = createHarness();
    const controller = await showProgressOverlay(ctx as never, '', new AbortController(), renderMarkdown).controllerReady;
    const panel = getPanel();
    panel?.render(80);
    await controller.setAnswer('report');
    const narrow = deferredLines();
    const wide = deferredLines();
    renderMarkdown.mockImplementationOnce(() => narrow.promise).mockImplementationOnce(() => wide.promise);
    panel?.render(56);
    expect(renderMarkdown).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => expect(renderMarkdown).toHaveBeenCalledTimes(2));
    panel?.render(120);
    await vi.waitFor(() => expect(renderMarkdown).toHaveBeenCalledTimes(3));
    wide.resolve(['LATEST']);
    await vi.waitFor(() => expect(panel?.render(120).join('\n')).toContain('LATEST'));
    narrow.resolve(['STALE']);
    await Promise.resolve();
    expect(panel?.render(120).join('\n')).toContain('LATEST');
    expect(renderMarkdown).toHaveBeenCalledTimes(3);
  });

  it('rebuilds cached Markdown colors and the preserved background on invalidation at the same width', async () => {
    const { ctx, getPanel, renderMarkdown, theme } = createHarness();
    theme.getFgAnsi.mockReturnValue('\u001b[31m');
    theme.bg.mockImplementation((_token, text) => '\u001b[41m' + text + '\u001b[49m');
    renderMarkdown.mockImplementation(async () => [theme.getFgAnsi() + 'report\u001b[0m']);
    const controller = await showProgressOverlay(ctx as never, '', new AbortController(), renderMarkdown).controllerReady;
    const panel = getPanel();
    panel?.render(80);
    await controller.setAnswer('report');
    expect(panel?.render(80).join('\n')).toContain('\u001b[31mreport');

    theme.getFgAnsi.mockReturnValue('\u001b[32m');
    theme.bg.mockImplementation((_token, text) => '\u001b[42m' + text + '\u001b[49m');
    panel?.invalidate();

    await vi.waitFor(() => expect(panel?.render(80).join('\n')).toContain('\u001b[32mreport\u001b[0m\u001b[42m'));
    expect(renderMarkdown).toHaveBeenCalledTimes(2);
    expect(panel?.render(80).join('\n')).not.toContain('\u001b[41m');
  });

  it('invalidates a render still in flight without letting its old theme output publish', async () => {
    const { ctx, getPanel, renderMarkdown } = createHarness();
    const old = deferredLines();
    renderMarkdown.mockImplementationOnce(() => old.promise);
    const controller = await showProgressOverlay(ctx as never, '', new AbortController(), renderMarkdown).controllerReady;
    const panel = getPanel();
    panel?.render(80);
    const pending = controller.setAnswer('current theme');
    await vi.waitFor(() => expect(renderMarkdown).toHaveBeenCalledOnce());
    panel?.invalidate();
    await vi.waitFor(() => expect(panel?.render(80).join('\n')).toContain('current theme'));
    old.resolve(['old theme']);
    await pending;
    expect(panel?.render(80).join('\n')).not.toContain('old theme');
  });

  it.each(['pending', 'error', 'dismissal'] as const)('does not resurrect a report on invalidation after %s', async (state) => {
    const { ctx, getPanel, renderMarkdown } = createHarness();
    const controller = await showProgressOverlay(ctx as never, '', new AbortController(), renderMarkdown).controllerReady;
    if (state !== 'pending') await controller.setAnswer('report');
    if (state === 'error') controller.setError('failure');
    if (state === 'dismissal') getPanel()?.handleInput('\u001b');
    const calls = renderMarkdown.mock.calls.length;
    getPanel()?.invalidate();
    await Promise.resolve();
    expect(renderMarkdown).toHaveBeenCalledTimes(calls);
  });

  it.each([[1, 0, 2], [2, 0, 1]])('keeps the newest of three answer replacements with completion order %j', async (...order) => {
    const { actions, ctx, getPanel, renderMarkdown } = createHarness();
    const renders = [deferredLines(), deferredLines(), deferredLines()];
    renders.forEach((render) => renderMarkdown.mockImplementationOnce(() => render.promise));
    const controller = await showProgressOverlay(ctx as never, '', new AbortController(), renderMarkdown, actions).controllerReady;
    getPanel()?.render(80);
    const answers: Promise<void>[] = [];
    for (const text of ['first', 'second', 'newest']) {
      answers.push(controller.setAnswer(text));
      await Promise.resolve();
    }
    for (const index of order) {
      renders[index].resolve([index === 2 ? 'newest' : 'OBSOLETE']);
      await answers[index];
      expect(getPanel()?.render(80).join('\n')).not.toContain('OBSOLETE');
    }
    expect(getPanel()?.render(80).join('\n')).toContain('newest');
    getPanel()?.handleInput('y');
    await vi.waitFor(() => expect(actions.copy).toHaveBeenCalledWith('newest'));
  });

  it('contains resize-render failures instead of rejecting in the background', async () => {
    const { ctx, getPanel, renderMarkdown } = createHarness();
    const controller = await showProgressOverlay(ctx as never, '', new AbortController(), renderMarkdown).controllerReady;
    getPanel()?.render(80);
    await controller.setAnswer('report');
    renderMarkdown.mockRejectedValueOnce(new Error('Glow failed'));
    getPanel()?.render(56);
    await vi.waitFor(() => expect(getPanel()?.render(56).join('\n')).toContain('Glow failed'));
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

  it('keeps missing-Glow controls out of final panel rows while preserving renderer ANSI', async () => {
    const { ctx, getPanel, theme } = createHarness();
    theme.getFgAnsi.mockReturnValue('\u001b[36m');
    const control = '\u001b]52;c;dGVzdA==\u0007';
    const controller = await showProgressOverlay(ctx as never, '', new AbortController(),
      (text, width, currentTheme, signal) => renderMarkdownWithGlow(text, width, currentTheme, signal, {
        execute: vi.fn().mockRejectedValue(Object.assign(new Error('missing'), { code: 'ENOENT' })),
        writeStyle: vi.fn().mockRejectedValue(new Error('read-only')),
      }),
    ).controllerReady;
    getPanel()?.render(100);
    await controller.setAnswer(`before${control}after`);
    const rows = getPanel()?.render(100).join('\n') ?? '';

    expect(rows).toContain('beforeafter');
    expect(rows).not.toContain(control);
    expect(rows).toContain('\u001b[36m');
    getPanel()?.dispose();
  });

  it('sanitizes focus, error, and action-error text without stripping theme ANSI', async () => {
    const { actions, ctx, getPanel, renderMarkdown, theme } = createHarness();
    const control = '\u001b]52;c;TEST\u0007\u001b[2J\u0008\u009b';
    theme.fg.mockImplementation((_token, text) => `\u001b[36m${text}\u001b[39m`);
    const controller = await showProgressOverlay(ctx as never, `focus${control} text`, new AbortController(), renderMarkdown, actions).controllerReady;
    const panel = getPanel();
    panel?.render(100);
    controller.setError(`bad${control} error`);
    const errorView = panel?.render(100).join('\n') ?? '';
    expect(errorView).toContain('focus text');
    expect(errorView).toContain('bad error');
    expect(errorView).toContain('\u001b[36m');
    expect(errorView).not.toContain(control);
    expect(errorView).not.toContain('\u001b]52');

    await controller.setAnswer(`## before${control}after`);
    panel?.handleInput('o');
    await vi.waitFor(() => expect(actions.open).toHaveBeenCalledOnce());
    const openCall = actions.open.mock.calls[0] as unknown as [string[], unknown, string];
    expect(openCall[2]).toBe('istack-progress · focus text');
    actions.copy.mockRejectedValueOnce(new Error(`copy${control} failed`));
    panel?.handleInput('y');
    await vi.waitFor(() => expect(panel?.render(100).join('\n')).toContain('copy failed'));
    expect(panel?.render(100).join('\n')).not.toContain('\u001b]52');
    expect(renderMarkdown).toHaveBeenCalledWith('## beforeafter', expect.any(Number), theme, expect.any(AbortSignal));
    panel?.dispose();
  });

  it.each(['abort', 'dispose', 'escape'] as const)('closes idempotently and clears a pending spinner on %s', async (method) => {
    vi.useFakeTimers();
    const { close, ctx, getPanel, renderMarkdown, requestRender } = createHarness();
    const abortController = new AbortController();
    const overlay = showProgressOverlay(ctx as never, '', abortController, renderMarkdown);
    const panel = getPanel();
    if (method === 'abort') abortController.abort();
    if (method === 'dispose') panel?.dispose();
    if (method === 'escape') panel?.handleInput('\u001b');
    const closed = vi.fn();
    void overlay.closed.then(closed);
    await Promise.resolve();

    expect(closed).toHaveBeenCalledOnce();
    expect(abortController.signal.aborted).toBe(true);
    panel?.dispose();
    panel?.handleInput('\u001b');
    expect(close).toHaveBeenCalledOnce();
    const renders = requestRender.mock.calls.length;
    vi.advanceTimersByTime(5_000);
    expect(requestRender).toHaveBeenCalledTimes(renders);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('clears notices and prevents late action completion from scheduling more notices after disposal', async () => {
    vi.useFakeTimers();
    const { actions, ctx, getPanel, renderMarkdown, requestRender } = createHarness();
    const controller = await showProgressOverlay(ctx as never, '', new AbortController(), renderMarkdown, actions).controllerReady;
    getPanel()?.render(80);
    await controller.setAnswer('report');
    getPanel()?.handleInput('y');
    await Promise.resolve();
    expect(vi.getTimerCount()).toBe(1);
    const late = deferredLines();
    actions.open.mockImplementationOnce(async () => { await late.promise; });
    getPanel()?.handleInput('o');
    getPanel()?.dispose();
    const renders = requestRender.mock.calls.length;
    late.reject(new Error('late failure'));
    await Promise.resolve();
    await Promise.resolve();
    vi.advanceTimersByTime(5_000);

    expect(vi.getTimerCount()).toBe(0);
    expect(requestRender).toHaveBeenCalledTimes(renders);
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
