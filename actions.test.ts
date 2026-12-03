import { describe, expect, it } from 'vitest';
import { clipboardCommand, openCommand } from './actions.ts';

describe('platform commands', () => {
  it.each([
    ['darwin', {}, { command: 'pbcopy', args: [] }],
    ['win32', {}, { command: 'clip', args: [] }],
    ['linux', { WAYLAND_DISPLAY: 'wayland-0' }, { command: 'wl-copy', args: [] }],
    ['linux', {}, { command: 'xclip', args: ['-selection', 'clipboard'] }],
  ] as const)('copies on %s %o with the native clipboard tool', (platform, env, expected) => {
    expect(clipboardCommand(platform, env)).toEqual(expected);
  });

  it.each([
    ['darwin', { command: 'open', args: ['/r.html'] }],
    ['win32', { command: 'rundll32', args: ['url.dll,FileProtocolHandler', '/r.html'] }],
    ['linux', { command: 'xdg-open', args: ['/r.html'] }],
  ] as const)('opens the page on %s with the default app', (platform, expected) => {
    expect(openCommand(platform, '/r.html')).toEqual(expected);
  });
});
