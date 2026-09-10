import type {
  ExtensionCommandContext,
  Theme,
} from '@earendil-works/pi-coding-agent';
import type {
  Component,
  MarkdownTheme,
  OverlayOptions,
  TUI,
} from '@earendil-works/pi-tui';
import {
  Key,
  Markdown,
  matchesKey,
  truncateToWidth,
  visibleWidth,
  wrapTextWithAnsi,
} from '@earendil-works/pi-tui';

const MAX_HEIGHT_RATIO = 0.85;
const SIDE_PADDING = '  ';
const BODY_PADDING = '    ';
const PENDING_TEXT = 'Inspecting conversation, Git, and plans…';
const FOOTER = '↑/↓ to scroll · Esc to dismiss';

const OVERLAY_OPTIONS: OverlayOptions = {
  anchor: 'bottom-center',
  width: '100%',
  maxHeight: `${MAX_HEIGHT_RATIO * 100}%`,
  margin: { left: 0, right: 0, bottom: 0 },
};

type OverlayMode = 'answer' | 'error' | 'pending';

function createMarkdownTheme(theme: Theme): MarkdownTheme {
  return {
    heading: (text) => theme.fg('mdHeading', text),
    link: (text) => theme.fg('mdLink', text),
    linkUrl: (text) => theme.fg('mdLinkUrl', text),
    code: (text) => theme.fg('mdCode', text),
    codeBlock: (text) => theme.fg('mdCodeBlock', text),
    codeBlockBorder: () => '',
    quote: (text) => theme.fg('mdQuote', text),
    quoteBorder: (text) => theme.fg('mdQuoteBorder', text),
    hr: (text) => theme.fg('mdHr', text),
    listBullet: (text) => theme.fg('mdListBullet', text),
    bold: (text) => theme.bold(text),
    italic: (text) => theme.italic(text),
    strikethrough: (text) => theme.strikethrough(text),
    underline: (text) => theme.underline(text),
  };
}

export type WhereOverlayController = {
  setAnswer(text: string): void;
  setError(message: string): void;
};

export type WhereOverlay = {
  closed: Promise<void>;
  controllerReady: Promise<WhereOverlayController>;
};

class WhereNowPanel implements Component, WhereOverlayController {
  private answer = '';
  private answerRenderer: Markdown | undefined;
  private error = '';
  private mode: OverlayMode = 'pending';
  private scrollOffset = 0;

  constructor(
    private readonly focus: string,
    private readonly theme: Theme,
    private readonly tui: TUI,
    private readonly close: () => void,
    private readonly abortController: AbortController,
  ) {}

  setAnswer(text: string): void {
    this.mode = 'answer';
    this.answer = text;
    this.answerRenderer = new Markdown(
      text,
      0,
      0,
      createMarkdownTheme(this.theme),
    );
    this.tui.requestRender();
  }

  setError(message: string): void {
    this.mode = 'error';
    this.error = message;
    this.tui.requestRender();
  }

  handleInput(data: string): void {
    if (matchesKey(data, Key.escape)) {
      this.abortController.abort();
      this.close();
      return;
    }
    if (matchesKey(data, Key.up)) {
      this.scrollOffset += 1;
      this.tui.requestRender();
      return;
    }
    if (matchesKey(data, Key.down)) {
      this.scrollOffset = Math.max(0, this.scrollOffset - 1);
      this.tui.requestRender();
    }
  }

  render(width: number): string[] {
    const natural = [
      this.renderBanner(width),
      '',
      ...this.renderBody(width),
      '',
      SIDE_PADDING + truncateToWidth(
        this.theme.fg('dim', FOOTER),
        Math.max(1, width - SIDE_PADDING.length),
        '…',
        false,
      ),
    ];
    const terminalRows = this.tui.terminal.rows ?? 24;
    const maxRows = Math.max(4, Math.floor(terminalRows * MAX_HEIGHT_RATIO));
    if (natural.length <= maxRows) return natural;

    const overflow = natural.length - maxRows;
    this.scrollOffset = Math.min(this.scrollOffset, overflow);
    const start = overflow - this.scrollOffset;
    return natural.slice(start, start + maxRows);
  }

  invalidate(): void {
    if (this.answerRenderer) {
      this.answerRenderer = new Markdown(
        this.answer,
        0,
        0,
        createMarkdownTheme(this.theme),
      );
    }
  }

  private renderBanner(width: number): string {
    const label = '/x-where-now';
    const suffix = this.focus ? ` — ${this.focus}` : '';
    const raw = `${SIDE_PADDING}${label}${suffix}`;
    const line = truncateToWidth(raw, width, '…', false);
    const padded = line + ' '.repeat(Math.max(0, width - visibleWidth(line)));
    return this.theme.bg(
      'customMessageBg',
      this.theme.fg('customMessageText', padded),
    );
  }

  private renderBody(width: number): string[] {
    const bodyWidth = Math.max(1, width - BODY_PADDING.length);
    if (this.mode === 'answer' && this.answerRenderer) {
      return this.answerRenderer
        .render(bodyWidth)
        .map((line) => BODY_PADDING + line);
    }

    const text = this.mode === 'pending'
      ? this.theme.fg('warning', PENDING_TEXT)
      : this.theme.fg('error', this.error);
    const lines = text.split('\n').flatMap((line) =>
      wrapTextWithAnsi(line || ' ', bodyWidth)
    );
    return lines.map((line) => BODY_PADDING + line);
  }
}

export function showWhereOverlay(
  ctx: ExtensionCommandContext,
  focus: string,
  abortController: AbortController,
): WhereOverlay {
  let ready!: (controller: WhereOverlayController) => void;
  const controllerReady = new Promise<WhereOverlayController>((resolve) => {
    ready = resolve;
  });
  const closed = ctx.ui.custom<void>(
    (tui, theme, _keybindings, done) => {
      const panel = new WhereNowPanel(
        focus,
        theme,
        tui,
        () => done(undefined),
        abortController,
      );
      ready(panel);
      return panel;
    },
    { overlay: true, overlayOptions: OVERLAY_OPTIONS },
  );
  return { closed, controllerReady };
}
