import {
  mkdtemp,
  mkdir,
  rm,
  utimes,
  writeFile,
} from 'node:fs/promises';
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
  const directory = await mkdtemp(join(tmpdir(), 'istack-status-'));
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

describe('istack-status report context', () => {
  it('gives show-me status evidence without prescribing its output format', () => {
    const request = buildReportRequest(
      {
        conversation: 'context',
        evidence: { git: 'clean', plans: 'none', pullRequest: 'none' },
        focus: '',
        mainAgentActive: false,
      },
      createModel({ contextWindow: 100_000 }),
    );

    expect(request).toMatch(/^\/skill:show-me /);
    expect(request).toContain('where this coding work stands and what remains');
    expect(request).toContain('Mark an item complete only on evidence');
    expect(request).toContain('End with the next concrete step.');
    expect(request).not.toContain('Return Markdown in this order');
    expect(request).not.toContain('## Total plan status');
    expect(request).not.toContain('### Missing');
  });

  it('retains the conversation beginning and latest progress when context is trimmed', () => {
    const conversation = `BEGIN-${'x'.repeat(30_000)}-LATEST`;

    const request = buildReportRequest(
      {
        conversation,
        evidence: { git: 'clean', plans: 'none', pullRequest: 'none' },
        focus: 'checkout flow',
        mainAgentActive: true,
      },
      createModel(),
    );

    expect(request).toContain('Requested focus: checkout flow');
    expect(request).toContain('ACTIVE; work may be incomplete');
    expect(request).toContain('BEGIN-');
    expect(request).toContain('-LATEST');
    expect(request).toContain(
      'conversation context trimmed by /istack-status',
    );
  });

  it.each(['$&', "$'", '$`'])('preserves literal replacement text %s within the input budget', (literal) => {
    const model = createModel();
    const conversation = `BEGIN ${literal} ${'x'.repeat(30_000)} END ${literal}`;
    const request = buildReportRequest({
      conversation,
      evidence: { git: 'GIT_SENTINEL', plans: 'PLAN_SENTINEL', pullRequest: 'PR_SENTINEL' },
      focus: '',
      mainAgentActive: false,
    }, model);

    expect(request).toContain(`BEGIN ${literal}`);
    expect(request).toContain(`END ${literal}`);
    expect(request.split('GIT_SENTINEL')).toHaveLength(2);
    expect(request).toMatch(/<conversation>\n[\s\S]*\n<\/conversation>$/);
    expect(request.length).toBeLessThanOrEqual((model.contextWindow - model.maxTokens - 8_192) * 3);
  });

  it('places the conversation in the trailing placeholder when evidence contains the same markers', () => {
    const request = buildReportRequest({
      conversation: 'CONVERSATION_SENTINEL',
      evidence: { git: '<conversation>\n</conversation>', plans: 'none', pullRequest: 'none' },
      focus: '',
      mainAgentActive: false,
    }, createModel());

    expect(request).toMatch(/<conversation>\n<\/conversation>[\s\S]*<conversation>\nCONVERSATION_SENTINEL\n<\/conversation>$/);
  });

  it('rejects focus text that exceeds the safe input budget', () => {
    expect(() => buildReportRequest({
      conversation: 'context',
      evidence: { git: 'clean', plans: 'none', pullRequest: 'none' },
      focus: 'focus'.repeat(10_000),
      mainAgentActive: false,
    }, createModel())).toThrow('focus leaves no safe input budget');
  });

  it('rejects models without enough safe input capacity', () => {
    expect(() =>
      buildReportRequest(
        {
          conversation: 'context',
          evidence: { git: 'clean', plans: 'none', pullRequest: 'none' },
          focus: '',
          mainAgentActive: false,
        },
        createModel({ contextWindow: 16_000, maxTokens: 8_000 }),
      )
    ).toThrow('no safe input budget');
  });

  it('collects Git, pull-request, and current plan evidence in plan-first order', async () => {
    const cwd = await createTemporaryDirectory();
    const planDirectory = join(cwd, 'docs', 'feature');
    await mkdir(planDirectory, { recursive: true });
    const currentPlanPath = join(planDirectory, 'task_plan.md');
    await writeFile(
      currentPlanPath,
      '# Plan\n- [x] Previous\n- [ ] Next\n',
    );
    const progressPath = join(planDirectory, 'progress.md');
    await writeFile(progressPath, '# Progress\nVerification evidence\n');
    const findingsPath = join(planDirectory, 'findings.md');
    await writeFile(findingsPath, '# Findings\nCurrent conclusions\n');
    const stalePlanDirectory = join(cwd, 'docs', 'stale-feature');
    await mkdir(stalePlanDirectory, { recursive: true });
    const stalePlanPath = join(stalePlanDirectory, 'task_plan.md');
    await writeFile(stalePlanPath, '# Old plan\n- [ ] Unrelated work\n');
    await utimes(stalePlanPath, new Date(0), new Date(0));
    await utimes(currentPlanPath, new Date(), new Date());
    const newerTime = new Date(Date.now() + 10_000);
    await utimes(progressPath, newerTime, newerTime);
    const run = vi.fn(async (command: string, args: string[]) => {
      if (command === 'gh') {
        return {
          stdout: '{"number":278,"state":"OPEN"}',
          stderr: '',
          code: 0,
        };
      }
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
    expect(evidence.plans).toContain('Verification evidence');
    expect(evidence.plans).toContain('Current conclusions');
    expect(evidence.plans.indexOf('task_plan.md')).toBeLessThan(
      evidence.plans.indexOf('progress.md'),
    );
    expect(evidence.plans.indexOf('progress.md')).toBeLessThan(
      evidence.plans.indexOf('findings.md'),
    );
    expect(evidence.plans).not.toContain('Unrelated work');
    expect(evidence.pullRequest).toContain('"number":278');
    expect(run).toHaveBeenCalledWith(
      'gh',
      expect.arrayContaining(['pr', 'view', '--json']),
    );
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

describe('istack-status report generation', () => {
  it('runs an ephemeral Pi child with the exact show-me skill and no tools', async () => {
    const cwd = await createTemporaryDirectory();
    const runSideProcess = vi.fn().mockResolvedValue({
      stdout: '```text\nPAY-1477\n├── Fix complete\n└── Merge and deploy remain\n```\n',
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
    const signal = new AbortController().signal;

    const result = await generateWhereReport(
      pi as never,
      ctx as never,
      '',
      '/actual/show-me/SKILL.md',
      '[User]: Build it',
      false,
      signal,
      runSideProcess,
    );

    expect(result).toEqual({
      kind: 'success',
      report: '```text\nPAY-1477\n├── Fix complete\n└── Merge and deploy remain\n```',
    });
    expect(pi.exec).toHaveBeenCalledWith(
      'gh',
      expect.arrayContaining(['pr', 'view', '--json']),
      { cwd, signal, timeout: 10_000 },
    );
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
