import { describe, expect, it } from 'vitest';
import { clipboardCommand, openCommand, run } from './actions.ts';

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

  it('runs a tool that keeps its output open without waiting for the output', async () => {
    // Like xclip: the parent exits at once while a child keeps the inherited stdout open.
    await expect(run('sh', ['-c', 'sleep 5 & exit 0'], 'text', 2_000)).resolves.toBeUndefined();
  });

  it('names a missing tool and how to install it', async () => {
    await expect(run('xclip', [], 'x')).rejects.toThrow(/xclip not found; install xclip|exited/);
    await expect(run('pi-progress-no-such-tool', [])).rejects.toThrow('pi-progress-no-such-tool not found');
  });

  it('ignores the closed pipe of a tool that exits without reading', async () => {
    await expect(run('sh', ['-c', 'exit 0'], 'x'.repeat(1_000_000))).resolves.toBeUndefined();
  });

  it('reports a failing tool', async () => {
    await expect(run('sh', ['-c', 'exit 3'])).rejects.toThrow('sh exited with 3');
  });
});
