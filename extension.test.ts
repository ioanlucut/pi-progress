import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AssistantMessage } from '@earendil-works/pi-ai';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { registerWhereNow } from './index.ts';

const temporaryDirectories: string[] = [];

async function createSkillFile(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'x-where-now-skill-'));
  temporaryDirectories.push(directory);
  const path = join(directory, 'SKILL.md');
  await writeFile(path, 'Use a compact terminal diagram.');
  return path;
}

function assistantResponse(text: string): AssistantMessage {
  return {
    role: 'assistant',
    content: [{ type: 'text', text }],
    api: 'openai-responses',
    provider: 'test',
    model: 'gpt-test',
    usage: {
      input: 1,
      output: 1,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 2,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    },
    stopReason: 'stop',
    timestamp: Date.now(),
  };
}

function createHarness(skillPath: string) {
  const commands = new Map<string, { handler: Function }>();
  const pi = {
    exec: vi.fn().mockResolvedValue({ stdout: '', stderr: '', code: 1 }),
    registerCommand(name: string, command: { handler: Function }) {
      commands.set(name, command);
    },
  };
  registerWhereNow(pi as never);

  const rendered: string[][] = [];
  const requestRender = vi.fn();
  const theme = {
    bg: vi.fn((_color: string, text: string) => text),
    fg: vi.fn((_color: string, text: string) => text),
  };
  const ui = {
    notify: vi.fn(),
    custom: vi.fn(async (factory) => {
      const panel = factory(
        { terminal: { rows: 40 }, requestRender },
        theme,
        {},
        () => {},
      );
      rendered.push(panel.render(100));
    }),
  };
  const complete = vi.fn().mockResolvedValue(
    assistantResponse(
      '## Previous\nDone\n\n```text\nDone -> Working -> Verify\n```\n\n## Now\nWorking\n\n## Next\nVerify\n\n## Blockers / Questions\nNone observed',
    ),
  );
  const ctx = {
    cwd: process.cwd(),
    mode: 'tui',
    model: {
      id: 'gpt-test',
      name: 'Test model',
      provider: 'test',
      api: 'openai-responses',
      reasoning: true,
      input: ['text'],
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      contextWindow: 100_000,
      maxTokens: 8_000,
    },
    modelRegistry: { complete },
    isIdle: () => false,
    getSystemPromptOptions: () => ({
      skills: [{ name: 'show-me', filePath: skillPath }],
    }),
    sessionManager: {
      buildContextEntries: () => [
        {
          type: 'message',
          message: {
            role: 'user',
            content: 'Implement it',
            timestamp: 1,
          },
        },
      ],
    },
    ui,
  };
  return { commands, complete, ctx, pi, rendered, requestRender };
}

afterEach(async () => {
  await Promise.all(
    temporaryDirectories.splice(0).map((directory) =>
      rm(directory, { recursive: true, force: true })
    ),
  );
});

describe('/where', () => {
  it('runs show-me against live status evidence without adding session entries', async () => {
    const skillPath = await createSkillFile();
    const { commands, complete, ctx, rendered, requestRender } = createHarness(
      skillPath,
    );

    await commands.get('where')?.handler('payment flow', ctx);

    expect(complete).toHaveBeenCalledOnce();
    const requestText = complete.mock.calls[0][1].messages[0].content[0].text;
    expect(requestText).toContain('Focus: payment flow');
    expect(requestText).toContain('ACTIVE; work may be incomplete');
    expect(complete.mock.calls[0][1].systemPrompt).toContain(
      'Use a compact terminal diagram.',
    );
    expect(rendered[0].join('\n')).toContain('/where — payment flow');
    expect(requestRender).toHaveBeenCalled();
    expect(ctx.sessionManager).not.toHaveProperty('appendMessage');
  });

  it('rejects non-terminal invocation before calling the model', async () => {
    const skillPath = await createSkillFile();
    const { commands, complete, ctx } = createHarness(skillPath);
    ctx.mode = 'rpc';

    await commands.get('where')?.handler('', ctx);

    expect(ctx.ui.notify).toHaveBeenCalledWith(
      '/where requires interactive terminal mode.',
      'error',
    );
    expect(complete).not.toHaveBeenCalled();
  });

  it('reports a missing show-me skill without opening an overlay', async () => {
    const skillPath = await createSkillFile();
    const { commands, complete, ctx } = createHarness(skillPath);
    ctx.getSystemPromptOptions = () => ({ skills: [] });

    await commands.get('where')?.handler('', ctx);

    expect(ctx.ui.notify).toHaveBeenCalledWith(
      '/where requires the show-me skill to be available in this session.',
      'error',
    );
    expect(ctx.ui.custom).not.toHaveBeenCalled();
    expect(complete).not.toHaveBeenCalled();
  });
});
