import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { runPiSideProcess } from './report.js';

vi.mock('node:child_process', () => ({ spawn: vi.fn() }));

afterEach(() => vi.resetAllMocks());

function createChild() {
  const child = Object.assign(new EventEmitter(), {
    stdin: new PassThrough(),
    stdout: new PassThrough(),
    stderr: new PassThrough(),
    kill: vi.fn(),
  });
  vi.mocked(spawn).mockReturnValue(child as never);
  return child;
}

describe('status side-process output', () => {
  it('decodes multibyte characters split across stdout and stderr chunks', async () => {
    const child = createChild();
    const pending = runPiSideProcess({ args: [], cwd: process.cwd(), input: 'request', signal: new AbortController().signal });
    const text = '├── 日本語 café 🙂 └── done';
    for (const byte of Buffer.from(text)) {
      child.stdout.write(Buffer.from([byte]));
      child.stderr.write(Buffer.from([byte]));
    }
    child.stdout.end();
    child.stderr.end();
    child.emit('close', 0);

    await expect(pending).resolves.toEqual({ stdout: text, stderr: text, code: 0 });
  });

  it('terminates only the child and rejects when the report is cancelled', async () => {
    const child = createChild();
    const controller = new AbortController();
    const pending = runPiSideProcess({ args: [], cwd: process.cwd(), input: 'request', signal: controller.signal });
    controller.abort();

    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    expect(child.kill).toHaveBeenCalledExactlyOnceWith('SIGTERM');
    child.emit('close', 0);
  });
});
