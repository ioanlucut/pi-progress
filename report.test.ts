import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Api, Model } from '@earendil-works/pi-ai';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildReportRequest,
  buildSideProcessArguments,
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

afterEach(async () => {
  await Promise.all(
    temporaryDirectories.splice(0).map((directory) =>
      rm(directory, { recursive: true, force: true })
    ),
  );
});

describe('x-where-now report context', () => {
  it('invokes show-me and requests only a compact status diagram', () => {
    const request = buildReportRequest(
      {
        conversation: 'context',
        evidence: { git: 'clean', plans: 'none' },
        focus: '',
        mainAgentActive: false,
      },
      createModel({ contextWindow: 100_000 }),
    );

    expect(request).toMatch(/^\/skill:show-me /);
    expect(request).toContain('Previous');
    expect(request).toContain('Now');
    expect(request).toContain('Next');
    expect(request).toContain('exactly one concise fenced `text` diagram');
    expect(request).toContain('otherwise omit it');
    expect(request).toContain('no prose outside it');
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
    );

    expect(request).toContain('Focus: checkout flow');
    expect(request).toContain('ACTIVE; work may be incomplete');
    expect(request).toContain('BEGIN-');
    expect(request).toContain('-LATEST');
    expect(request).toContain(
      'conversation context trimmed by /x-where-now',
    );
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

describe('x-where-now report generation', () => {
  it('runs an ephemeral Pi child with the exact show-me skill and no tools', async () => {
    const cwd = await createTemporaryDirectory();
    const runSideProcess = vi.fn().mockResolvedValue({
      stdout: 'Preamble noise.\n```text\nPrevious\n  Done\n  ↓\nNow\n  Working\n  ↓\nNext\n  Verify\n```\nClosing noise.\n',
      stderr: '',
      code: 0,
    });
    const pi = {
      exec: vi.fn().mockResolvedValue({ stdout: '', stderr: '', code: 1 }),
    };
    const ctx = {
      cwd,
      model: createModel({ contextWindow: 100_000 }),
      thinkingLevel: 'high',
    };

    const result = await generateWhereReport(
      pi as never,
      ctx as never,
      '',
      '/actual/show-me/SKILL.md',
      '[User]: Build it',
      false,
      new AbortController().signal,
      runSideProcess,
    );

    expect(result).toEqual({
      kind: 'success',
      report: '```text\nPrevious\n  Done\n  ↓\nNow\n  Working\n  ↓\nNext\n  Verify\n```',
    });
    expect(runSideProcess).toHaveBeenCalledOnce();
    const request = runSideProcess.mock.calls[0][0];
    expect(request.input).toMatch(/^\/skill:show-me /);
    expect(request.input).toContain('Main agent state at invocation: IDLE');
    expect(request.args).toEqual(
      buildSideProcessArguments(
        ctx.model,
        'high',
        '/actual/show-me/SKILL.md',
      ),
    );
    expect(request.args).toEqual(expect.arrayContaining([
      '--no-session',
      '--no-tools',
      '--no-extensions',
      '--no-skills',
      '--skill',
      '/actual/show-me/SKILL.md',
    ]));
  });
});
