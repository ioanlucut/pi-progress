import { describe, expect, it, vi } from 'vitest';
import { showWhereOverlay } from './overlay.ts';

function createHarness() {
  let panel: {
    handleInput(data: string): void;
    render(width: number): string[];
  } | undefined;
  const close = vi.fn();
  const requestRender = vi.fn();
  const theme = {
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
          { terminal: { rows: 40 }, requestRender },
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
    requestRender,
  };
}

describe('x-where-now terminal overlay', () => {
  it('updates the ephemeral panel with the generated report', async () => {
    const { ctx, getPanel, requestRender } = createHarness();
    const abortController = new AbortController();
    const overlay = showWhereOverlay(
      ctx as never,
      'checkout flow',
      abortController,
    );
    const controller = await overlay.controllerReady;

    controller.setAnswer(
      '## Previous\nDone\n\n```text\nDone -> Working -> Verify\n```\n\n## Now\nWorking\n\n## Next\nVerify',
    );
    const rendered = getPanel()?.render(80).join('\n') ?? '';

    expect(rendered).toContain('/x-where-now — checkout flow');
    expect(rendered).not.toContain('## Now');
    expect(rendered).not.toContain('```');
    expect(rendered).toContain('Done -> Working -> Verify');
    expect(requestRender).toHaveBeenCalled();
  });

  it('dismisses and aborts only the side report on Escape', () => {
    const { close, ctx, getPanel } = createHarness();
    const abortController = new AbortController();
    showWhereOverlay(ctx as never, '', abortController);

    getPanel()?.handleInput('\u001b');

    expect(abortController.signal.aborted).toBe(true);
    expect(close).toHaveBeenCalledOnce();
  });
});
