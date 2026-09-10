import type {
  ExtensionCommandContext,
  Theme,
} from '@earendil-works/pi-coding-agent';
import type {
  Component,
  MarkdownTheme,
  OverlayOptions,
  TUI,
  TuiMouseEvent,
  TuiMouseEventResult,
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
const PANEL_PADDING = 2;
const FIXED_FRAME_ROWS = 4;
const PENDING_TEXT = 'Finding the high-level work still remaining…';
const FOOTER = '↑/↓ to scroll · Esc to dismiss';

const OVERLAY_OPTIONS: OverlayOptions = {
  anchor: 'right-center',
  width: '78%',
  minWidth: 56,
  maxHeight: `${MAX_HEIGHT_RATIO * 100}%`,
  margin: { top: 1, right: 1, bottom: 1 },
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
  private maxScrollOffset = 0;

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
    this.scrollOffset = 0;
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
    this.scrollOffset = 0;
    this.tui.requestRender();
  }

  handleInput(data: string): void {
    if (matchesKey(data, Key.escape)) {
      this.abortController.abort();
      this.close();
      return;
    }
    if (matchesKey(data, Key.up)) {
      this.scrollBy(-1);
      return;
    }
    if (matchesKey(data, Key.down)) {
      this.scrollBy(1);
    }
  }

  handleMouse(event: TuiMouseEvent): TuiMouseEventResult | undefined {
    if (event.type !== 'wheel') return undefined;
    const changed = this.scrollBy(event.wheelDelta ?? 0);
    return { handled: true, render: changed };
  }

  render(width: number): string[] {
    const terminalRows = this.tui.terminal.rows ?? 24;
    const maxRows = Math.max(
      FIXED_FRAME_ROWS + 1,
      Math.floor(terminalRows * MAX_HEIGHT_RATIO),
    );
    const contentWidth = Math.max(
      1,
      width - 2 - (PANEL_PADDING * 2),
    );
    const body = this.renderBody(contentWidth);
    const visibleBodyRows = Math.max(1, maxRows - FIXED_FRAME_ROWS);
    const overflow = Math.max(0, body.length - visibleBodyRows);
    this.maxScrollOffset = overflow;
    this.scrollOffset = Math.min(this.scrollOffset, overflow);
    const start = this.scrollOffset;
    const visibleBody = body.slice(start, start + visibleBodyRows);
    const framed = [
      this.renderTopBorder(width),
      ...visibleBody.map((line) => this.renderContentLine(line, width)),
      this.renderDivider(width),
      this.renderContentLine(this.theme.fg('dim', FOOTER), width),
      this.renderBottomBorder(width),
    ];
    return framed.map((line) => this.renderSurface(line, width));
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

  private scrollBy(delta: number): boolean {
    const nextOffset = Math.max(
      0,
      Math.min(this.maxScrollOffset, this.scrollOffset + delta),
    );
    if (nextOffset === this.scrollOffset) return false;
    this.scrollOffset = nextOffset;
    this.tui.requestRender();
    return true;
  }

  private renderTopBorder(width: number): string {
    const innerWidth = Math.max(0, width - 2);
    const suffix = this.focus ? ` — ${this.focus}` : '';
    const title = truncateToWidth(
      ` /x-where-now${suffix} `,
      innerWidth,
      '…',
      false,
    );
    const remaining = Math.max(0, innerWidth - visibleWidth(title));
    return this.theme.fg('borderAccent', '╭')
      + this.theme.fg('customMessageText', this.theme.bold(title))
      + this.theme.fg('borderAccent', `${'─'.repeat(remaining)}╮`);
  }

  private renderDivider(width: number): string {
    return this.theme.fg(
      'borderAccent',
      `├${'─'.repeat(Math.max(0, width - 2))}┤`,
    );
  }

  private renderBottomBorder(width: number): string {
    return this.theme.fg(
      'borderAccent',
      `╰${'─'.repeat(Math.max(0, width - 2))}╯`,
    );
  }

  private renderContentLine(content: string, width: number): string {
    const innerWidth = Math.max(0, width - 2);
    const padding = Math.min(
      PANEL_PADDING,
      Math.floor(innerWidth / 2),
    );
    const contentWidth = Math.max(0, innerWidth - (padding * 2));
    const fitted = truncateToWidth(content, contentWidth, '…', false);
    const rightFill = Math.max(0, contentWidth - visibleWidth(fitted));
    return this.theme.fg('borderAccent', '│')
      + ' '.repeat(padding)
      + fitted
      + ' '.repeat(rightFill + padding)
      + this.theme.fg('borderAccent', '│');
  }

  private renderSurface(line: string, width: number): string {
    const fitted = truncateToWidth(line, width, '', false);
    const padded = fitted
      + ' '.repeat(Math.max(0, width - visibleWidth(fitted)));
    return this.theme.bg('customMessageBg', padded);
  }

  private renderBody(width: number): string[] {
    if (this.mode === 'answer' && this.answerRenderer) {
      return this.answerRenderer.render(width);
    }

    const text = this.mode === 'pending'
      ? this.theme.fg('warning', PENDING_TEXT)
      : this.theme.fg('error', this.error);
    return text.split('\n').flatMap((line) =>
      wrapTextWithAnsi(line || ' ', width)
    );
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
