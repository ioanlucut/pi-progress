import type {
  ExtensionCommandContext,
  Theme,
} from '@earendil-works/pi-coding-agent';
import type {
  Component,
  OverlayOptions,
  TUI,
  TuiMouseEvent,
  TuiMouseEventResult,
} from '@earendil-works/pi-tui';
import {
  Key,
  matchesKey,
  stripTerminalSequences,
  truncateToWidth,
  visibleWidth,
  wrapTextWithAnsi,
} from '@earendil-works/pi-tui';
import { defaultActions, type PanelActions } from './actions.js';
import {
  extractBackgroundAnsi,
  preserveTerminalBackground,
  type RenderMarkdown,
  renderMarkdownWithGlow,
} from './glow.js';
import { terminalText } from '../../_shared/terminal.js';

const MAX_HEIGHT_RATIO = 0.85;
const PANEL_PADDING = 3;
const FIXED_FRAME_ROWS = 4;
const PENDING_TEXT = 'Reading the session, Git, and plan evidence…';
const TITLE = 'istack-progress';
const FOOTER_HINT = 'j/k scroll · n/p section · o html · y copy · esc';
const SPINNER_FRAMES = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'];
const SPINNER_INTERVAL_MS = 80;
const NOTICE_MS = 2_000;
const SECTION_LABEL_WIDTH = 26;
const TRACK_LENGTH = 8;

const OVERLAY_OPTIONS: OverlayOptions = {
  anchor: 'right-center',
  width: '78%',
  minWidth: 56,
  maxHeight: `${MAX_HEIGHT_RATIO * 100}%`,
  margin: { top: 1, right: 1, bottom: 1 },
};

type OverlayMode = 'answer' | 'error' | 'pending';
type Section = { row: number; title: string };

export type ProgressOverlayController = {
  dispose(): void;
  setAnswer(text: string): Promise<void>;
  setError(message: string): void;
};

export type ProgressOverlay = {
  closed: Promise<void>;
  controllerReady: Promise<ProgressOverlayController>;
};

/**
 * Markdown headings matched to the rendered rows they became, in order, so the panel can jump
 * between sections and name the one on screen. A heading whose text cannot be found is skipped.
 */
export function findSections(markdown: string, renderedLines: string[]): Section[] {
  const plain = renderedLines.map((line) => stripTerminalSequences(line));
  const sections: Section[] = [];
  let inFence = false;
  let from = 0;
  for (const line of markdown.split('\n')) {
    if (/^\s*(```|~~~)/.test(line)) {
      inFence = !inFence;
      continue;
    }
    const heading = inFence ? undefined : /^#{1,6}\s+(.+?)\s*#*\s*$/.exec(line)?.[1];
    if (!heading) continue;
    const needle = heading.replaceAll(/[`*_]/g, '').trim();
    const row = plain.findIndex((text, index) => index >= from && text.includes(needle));
    if (row === -1) continue;
    sections.push({ row, title: needle });
    from = row + 1;
  }
  return sections;
}

/**
 * The report panel: a neutral raised surface (Pi's pending-tool background, never a tinted message
 * color) inside a muted rounded frame, with the accent reserved for the title and the footer naming
 * the section on screen. Body typography comes from Glow and the theme; the panel adds padding.
 */
export class ProgressPanel implements Component, ProgressOverlayController {
  private backgroundAnsi: string;
  private disposed = false;
  private readonly onAbort = () => this.dispose();
  private answerLines: string[] = [];
  private markdown: string | undefined;
  private sections: Section[] = [];
  private contentWidth = 80;
  private renderVersion = 0;
  private lastWidth = 80;
  private error = '';
  private notice = '';
  private noticeTimer: ReturnType<typeof setTimeout> | undefined;
  private mode: OverlayMode = 'pending';
  private scrollOffset = 0;
  private maxScrollOffset = 0;
  private visibleBodyRows = 1;
  private spinnerFrame = 0;
  private spinner: ReturnType<typeof setInterval> | undefined;

  constructor(
    private readonly focus: string,
    private readonly theme: Theme,
    private readonly tui: TUI,
    private readonly close: () => void,
    private readonly abortController: AbortController,
    private readonly renderMarkdown: RenderMarkdown,
    private readonly actions: PanelActions = defaultActions,
  ) {
    this.focus = terminalText(focus).replace(/\s+/g, ' ');
    this.backgroundAnsi = extractBackgroundAnsi((text) =>
      this.theme.bg('toolPendingBg', text)
    );
    this.startSpinner();
    abortController.signal.addEventListener('abort', this.onAbort, { once: true });
    if (abortController.signal.aborted) queueMicrotask(this.onAbort);
  }

  async setAnswer(text: string): Promise<void> {
    if (this.abortController.signal.aborted) return;
    this.markdown = terminalText(text);
    this.scrollOffset = 0;
    await this.refreshAnswer();
  }

  /** Only the newest render may publish; a resize during initial rendering retries at the latest width. */
  private async refreshAnswer(): Promise<void> {
    const text = this.markdown;
    if (text === undefined) return;
    const version = ++this.renderVersion;
    const isCurrent = () => version === this.renderVersion && !this.abortController.signal.aborted;
    // render() may schedule this work, but never invokes the Markdown renderer on its synchronous path.
    await Promise.resolve();
    while (isCurrent()) {
      const width = this.contentWidth;
      try {
        const lines = await this.renderMarkdown(text, width, this.theme, this.abortController.signal);
        if (!isCurrent()) return;
        if (width !== this.contentWidth) continue;
        this.stopSpinner();
        this.mode = 'answer';
        this.answerLines = lines;
        // Body rows carry one blank row above the report, so section rows shift by one.
        this.sections = findSections(text, lines).map((section) => ({ ...section, row: section.row + 1 }));
        this.tui.requestRender();
        return;
      } catch (error) {
        if (!isCurrent()) return;
        if (width !== this.contentWidth) continue;
        this.setError(error instanceof Error ? error.message : String(error));
        return;
      }
    }
  }

  setError(message: string): void {
    if (this.abortController.signal.aborted) return;
    ++this.renderVersion;
    this.stopSpinner();
    this.mode = 'error';
    this.markdown = undefined;
    this.error = terminalText(message);
    this.scrollOffset = 0;
    this.tui.requestRender();
  }

  handleInput(data: string): void {
    if (this.disposed) return;
    if (matchesKey(data, Key.escape)) {
      this.dispose();
      return;
    }
    if (matchesKey(data, Key.up) || data === 'k') {
      this.scrollBy(-1);
      return;
    }
    if (matchesKey(data, Key.down) || data === 'j') {
      this.scrollBy(1);
      return;
    }
    if (matchesKey(data, Key.pageUp)) {
      this.scrollBy(-this.visibleBodyRows);
      return;
    }
    if (matchesKey(data, Key.pageDown) || data === ' ') {
      this.scrollBy(this.visibleBodyRows);
      return;
    }
    if (matchesKey(data, Key.home) || data === 'g') {
      this.scrollTo(0);
      return;
    }
    if (matchesKey(data, Key.end) || data === 'G') {
      this.scrollTo(this.maxScrollOffset);
      return;
    }
    if (data === 'n' || matchesKey(data, Key.tab)) {
      this.jumpToSection(1);
      return;
    }
    if (data === 'p' || matchesKey(data, 'shift+tab')) {
      this.jumpToSection(-1);
      return;
    }
    if (data === 'o') {
      void this.runAction('Opened in the browser', () =>
        this.actions.open(this.render(this.lastWidth), this.theme, this.plainTitle())
      );
      return;
    }
    if (data === 'y') {
      void this.runAction('Markdown copied', () => this.actions.copy(this.markdown ?? ''));
    }
  }

  handleMouse(event: TuiMouseEvent): TuiMouseEventResult | undefined {
    if (this.disposed || event.type !== 'wheel') return undefined;
    const changed = this.scrollBy(event.wheelDelta ?? 0);
    return { handled: true, render: changed };
  }

  render(width: number): string[] {
    this.lastWidth = width;
    const terminalRows = this.tui.terminal.rows ?? 24;
    const maxRows = Math.max(
      FIXED_FRAME_ROWS + 1,
      Math.floor(terminalRows * MAX_HEIGHT_RATIO),
    );
    const contentWidth = Math.max(
      1,
      width - 2 - (this.padding(width) * 2),
    );
    if (this.contentWidth !== contentWidth) {
      this.contentWidth = contentWidth;
      if (this.mode === 'answer') void this.refreshAnswer();
    }
    const body = this.renderBody(contentWidth);
    this.visibleBodyRows = Math.max(1, maxRows - FIXED_FRAME_ROWS);
    const overflow = Math.max(0, body.length - this.visibleBodyRows);
    this.maxScrollOffset = overflow;
    this.scrollOffset = Math.min(this.scrollOffset, overflow);
    const start = this.scrollOffset;
    const visibleBody = body.slice(start, start + this.visibleBodyRows);
    const framed = [
      this.renderTopBorder(width),
      ...visibleBody.map((line) => this.renderContentLine(line, width)),
      this.renderDivider(width),
      this.renderContentLine(this.renderFooter(contentWidth), width),
      this.renderBottomBorder(width),
    ];
    return framed.map((line) => this.renderSurface(line, width));
  }

  invalidate(): void {
    if (this.abortController.signal.aborted) return;
    this.backgroundAnsi = extractBackgroundAnsi((text) =>
      this.theme.bg('toolPendingBg', text)
    );
    // Glow's complete ANSI lines cache theme colors as well as layout, including in-flight output.
    if (this.markdown !== undefined) void this.refreshAnswer();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.abortController.signal.removeEventListener('abort', this.onAbort);
    this.stopSpinner();
    if (this.noticeTimer) clearTimeout(this.noticeTimer);
    this.noticeTimer = undefined;
    this.notice = '';
    this.abortController.abort();
    this.close();
  }

  private startSpinner(): void {
    this.spinner = setInterval(() => {
      this.spinnerFrame = (this.spinnerFrame + 1) % SPINNER_FRAMES.length;
      this.tui.requestRender();
    }, SPINNER_INTERVAL_MS);
    this.spinner.unref?.();
  }

  private stopSpinner(): void {
    if (this.spinner === undefined) return;
    clearInterval(this.spinner);
    this.spinner = undefined;
  }

  /** Run a report action and show its outcome in the footer for a moment. */
  private async runAction(done: string, action: () => Promise<void>): Promise<void> {
    if (this.disposed || this.mode !== 'answer') return;
    try {
      await action();
      this.showNotice(done);
    } catch (error) {
      this.showNotice(`✗ ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  private showNotice(text: string): void {
    if (this.disposed) return;
    this.notice = terminalText(text).replace(/\s+/g, ' ');
    if (this.noticeTimer) clearTimeout(this.noticeTimer);
    this.noticeTimer = setTimeout(() => {
      this.notice = '';
      this.tui.requestRender();
    }, NOTICE_MS);
    this.noticeTimer.unref?.();
    this.tui.requestRender();
  }

  private scrollBy(delta: number): boolean {
    return this.scrollTo(this.scrollOffset + delta);
  }

  private scrollTo(offset: number): boolean {
    const nextOffset = Math.max(0, Math.min(this.maxScrollOffset, offset));
    if (nextOffset === this.scrollOffset) return false;
    this.scrollOffset = nextOffset;
    this.tui.requestRender();
    return true;
  }

  /** `n` goes to the next heading; `p` goes to the top of this section, then to the one before. */
  private jumpToSection(direction: 1 | -1): void {
    const current = this.currentSectionIndex();
    if (direction === 1) {
      const next = this.sections[current + 1];
      if (next) this.scrollTo(next.row);
      return;
    }
    const here = this.sections[current];
    if (here && here.row < this.scrollOffset) {
      this.scrollTo(here.row);
      return;
    }
    this.scrollTo(this.sections[current - 1]?.row ?? 0);
  }

  /** The section whose heading is at or above the first visible row; before the first heading there is none. */
  private currentSectionIndex(): number {
    let current = -1;
    this.sections.forEach((section, index) => {
      if (section.row <= this.scrollOffset + 1) current = index;
    });
    return current;
  }

  private padding(width: number): number {
    return Math.min(PANEL_PADDING, Math.floor(Math.max(0, width - 2) / 2));
  }

  private plainTitle(): string {
    return `${TITLE}${this.focus ? ` · ${this.focus}` : ''}`;
  }

  private renderTopBorder(width: number): string {
    const innerWidth = Math.max(0, width - 2);
    const lead = '─'.repeat(Math.min(2, innerWidth));
    const focus = this.focus ? ` · ${this.focus}` : '';
    const plainTitle = truncateToWidth(
      ` ◆ ${TITLE}${focus} `,
      Math.max(0, innerWidth - lead.length),
      '…',
      false,
    );
    const focusStart = plainTitle.indexOf(' ·');
    const styledTitle = focusStart === -1 || !this.focus
      ? this.theme.fg('accent', this.theme.bold(plainTitle))
      : this.theme.fg('accent', this.theme.bold(plainTitle.slice(0, focusStart)))
        + this.theme.fg('muted', plainTitle.slice(focusStart));
    const remaining = Math.max(
      0,
      innerWidth - lead.length - visibleWidth(plainTitle),
    );
    return this.theme.fg('borderMuted', `╭${lead}`)
      + styledTitle
      + this.theme.fg('borderMuted', `${'─'.repeat(remaining)}╮`);
  }

  private renderDivider(width: number): string {
    return this.theme.fg(
      'borderMuted',
      `├${'─'.repeat(Math.max(0, width - 2))}┤`,
    );
  }

  private renderBottomBorder(width: number): string {
    return this.theme.fg(
      'borderMuted',
      `╰${'─'.repeat(Math.max(0, width - 2))}╯`,
    );
  }

  private renderFooter(contentWidth: number): string {
    const left = this.notice
      ? this.theme.fg('accent', this.notice)
      : this.theme.fg('dim', FOOTER_HINT);
    const right = this.renderPosition();
    if (!right) return left;
    // In a narrow panel the position wins over the key hints, which shrink to make room.
    const room = contentWidth - visibleWidth(right) - 1;
    if (room < 8) return left;
    const fitted = truncateToWidth(left, room, '…', false);
    return `${fitted}${' '.repeat(room - visibleWidth(fitted) + 1)}${right}`;
  }

  /** The section on screen and where the viewport sits, as `2/4 What remains ··●·····`. */
  private renderPosition(): string {
    if (this.mode !== 'answer' || this.maxScrollOffset === 0) return '';
    const parts: string[] = [];
    const current = this.currentSectionIndex();
    const section = this.sections[current];
    if (section) {
      const label = truncateToWidth(
        `${String(current + 1)}/${String(this.sections.length)} ${section.title}`,
        SECTION_LABEL_WIDTH,
        '…',
        false,
      );
      parts.push(this.theme.fg('muted', label));
    }
    const thumb = Math.round((this.scrollOffset / this.maxScrollOffset) * (TRACK_LENGTH - 1));
    const track = Array.from(
      { length: TRACK_LENGTH },
      (_, index) => (index === thumb ? '●' : '·'),
    ).join('');
    parts.push(this.theme.fg('accent', track));
    return parts.join(' ');
  }

  private renderContentLine(content: string, width: number): string {
    const innerWidth = Math.max(0, width - 2);
    const padding = this.padding(width);
    const contentWidth = Math.max(0, innerWidth - (padding * 2));
    const fitted = truncateToWidth(content, contentWidth, '…', false);
    const rightFill = Math.max(0, contentWidth - visibleWidth(fitted));
    return this.theme.fg('borderMuted', '│')
      + ' '.repeat(padding)
      + fitted
      + ' '.repeat(rightFill + padding)
      + this.theme.fg('borderMuted', '│');
  }

  private renderSurface(line: string, width: number): string {
    const fitted = truncateToWidth(line, width, '', false);
    const padded = fitted
      + ' '.repeat(Math.max(0, width - visibleWidth(fitted)));
    return this.theme.bg(
      'toolPendingBg',
      preserveTerminalBackground(padded, this.backgroundAnsi),
    );
  }

  private renderBody(width: number): string[] {
    // One empty row above and below the report keeps the first heading off the frame.
    if (this.mode === 'answer') return ['', ...this.answerLines, ''];

    const text = this.mode === 'pending'
      ? this.theme.fg('accent', SPINNER_FRAMES[this.spinnerFrame] ?? '⠋')
        + ' '
        + this.theme.fg('muted', PENDING_TEXT)
      : this.theme.fg('error', '✗ ') + this.theme.fg('text', this.error);
    return ['', ...text.split('\n').flatMap((line) =>
      wrapTextWithAnsi(line || ' ', width)
    )];
  }
}

export function showProgressOverlay(
  ctx: ExtensionCommandContext,
  focus: string,
  abortController: AbortController,
  renderMarkdown: RenderMarkdown = renderMarkdownWithGlow,
  actions: PanelActions = defaultActions,
): ProgressOverlay {
  let ready!: (controller: ProgressOverlayController) => void;
  const controllerReady = new Promise<ProgressOverlayController>((resolve) => {
    ready = resolve;
  });
  const closed = ctx.ui.custom<void>(
    (tui, theme, _keybindings, done) => {
      const panel = new ProgressPanel(
        focus,
        theme,
        tui,
        () => done(undefined),
        abortController,
        renderMarkdown,
        actions,
      );
      ready(panel);
      return panel;
    },
    { overlay: true, overlayOptions: OVERLAY_OPTIONS },
  );
  return { closed, controllerReady };
}
