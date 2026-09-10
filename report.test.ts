import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Api, AssistantMessage, Model } from '@earendil-works/pi-ai';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildReportRequest,
  buildWhereSystemPrompt,
  collectProjectEvidence,
  generateWhereReport,
  snapshotConversation,
} from './report.ts';

const temporaryDirectories: string[] = [];

async function createTemporaryDirectory(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'x-where-now-'));
  temporaryDirectories.push(directory);
  return directory;
}

function createModel(
  overrides: Partial<Model<Api>> = {},
): Model<Api> {
  return {
    id: 'gpt-test',
    name: 'Test model',
    provider: 'test',
    api: 'openai-responses',
    reasoning: true,
    input: ['text'],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: 20_000,
    maxTokens: 8_000,
    ...overrides,
  } as Model<Api>;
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

afterEach(async () => {
  await Promise.all(
    temporaryDirectories.splice(0).map((directory) =>
      rm(directory, { recursive: true, force: true })
    ),
  );
});

describe('where report context', () => {
  it('applies show-me with the required previous, now, and next structure', () => {
    const prompt = buildWhereSystemPrompt('SHOW-ME-INSTRUCTIONS');

    expect(prompt).toContain('SHOW-ME-INSTRUCTIONS');
    expect(prompt).toContain('## Previous');
    expect(prompt).toContain('## Now');
    expect(prompt).toContain('## Next');
    expect(prompt).toContain('terminal-readable text diagram');
    expect(prompt).toContain('Never claim completion without evidence');
  });

  it('retains the conversation beginning and latest progress when context is trimmed', () => {
    const conversation = `BEGIN-${'x'.repeat(30_000)}-LATEST`;

    const request = buildReportRequest(
      {
        conversation,
        evidence: { git: 'clean', plans: 'none' },
        focus: 'checkout flow',
        mainAgentActive: true,
      },
      createModel(),
      'system',
    );
    const text = typeof request.content === 'string'
      ? request.content
      : request.content
        .filter((part): part is { type: 'text'; text: string } =>
          part.type === 'text'
        )
        .map((part) => part.text)
        .join('\n');

    expect(text).toContain('Focus: checkout flow');
    expect(text).toContain('ACTIVE; work may be incomplete');
    expect(text).toContain('BEGIN-');
    expect(text).toContain('-LATEST');
    expect(text).toContain('conversation context trimmed by /where');
  });

  it('rejects models without enough safe input capacity', () => {
    expect(() =>
      buildReportRequest(
        {
          conversation: 'context',
          evidence: { git: 'clean', plans: 'none' },
          focus: '',
          mainAgentActive: false,
        },
        createModel({ contextWindow: 16_000, maxTokens: 8_000 }),
        'system',
      )
    ).toThrow('no safe input budget');
  });

  it('collects read-only Git state and planning documents', async () => {
    const cwd = await createTemporaryDirectory();
    const planDirectory = join(cwd, 'docs', 'feature');
    await mkdir(planDirectory, { recursive: true });
    await writeFile(
      join(planDirectory, 'task_plan.md'),
      '# Plan\n- [x] Previous\n- [ ] Next\n',
    );
    const run = vi.fn(async (_command: string, args: string[]) => {
      const operation = args[2];
      if (operation === 'rev-parse') {
        return { stdout: cwd, stderr: '', code: 0 };
      }
      if (operation === 'status') {
        return { stdout: '## main\n M src/app.ts', stderr: '', code: 0 };
      }
      if (operation === 'log') {
        return { stdout: 'abc123 current work', stderr: '', code: 0 };
      }
      return { stdout: 'src/app.ts | 2 ++', stderr: '', code: 0 };
    });

    const evidence = await collectProjectEvidence(cwd, run);

    expect(evidence.git).toContain('M src/app.ts');
    expect(evidence.git).toContain('abc123 current work');
    expect(evidence.plans).toContain('docs/feature/task_plan.md');
    expect(evidence.plans).toContain('- [ ] Next');
    expect(run.mock.calls.every(([command]) => command === 'git')).toBe(true);
  });

  it('serializes the compaction-aware session context', () => {
    const ctx = {
      sessionManager: {
        buildContextEntries: () => [
          {
            type: 'message',
            message: {
              role: 'user',
              content: 'Implement the status panel',
              timestamp: 1,
            },
          },
        ],
      },
    };

    const conversation = snapshotConversation(ctx as never);

    expect(conversation).toContain('[User]: Implement the status panel');
  });
});

describe('where report generation', () => {
  it('uses the active model without tools and returns its terminal report', async () => {
    const cwd = await createTemporaryDirectory();
    const complete = vi.fn().mockResolvedValue(
      assistantResponse('## Previous\nDone\n\n## Now\nWorking\n\n## Next\nVerify'),
    );
    const pi = {
      exec: vi.fn().mockResolvedValue({ stdout: '', stderr: '', code: 1 }),
    };
    const ctx = {
      cwd,
      model: createModel({ contextWindow: 100_000 }),
      modelRegistry: { complete },
    };

    const result = await generateWhereReport(
      pi as never,
      ctx as never,
      '',
      'show-me body',
      '[User]: Build it',
      false,
      new AbortController().signal,
    );

    expect(result).toEqual({
      kind: 'success',
      report: '## Previous\nDone\n\n## Now\nWorking\n\n## Next\nVerify',
    });
    expect(complete).toHaveBeenCalledOnce();
    const [model, context, options] = complete.mock.calls[0];
    expect(model).toBe(ctx.model);
    expect(context.tools).toEqual([]);
    expect(context.systemPrompt).toContain('show-me body');
    expect(context.messages[0].content[0].text).toContain(
      'Main agent state at invocation: IDLE',
    );
    expect(options).toMatchObject({ cacheRetention: 'none' });
  });
});
