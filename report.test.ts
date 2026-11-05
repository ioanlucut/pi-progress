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
  collectProjectEvidence,
  generateWhereReport,
  snapshotConversation,
} from './report.ts';

const temporaryDirectories: string[] = [];

async function createTemporaryDirectory(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'istack-progress-'));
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

const skill = { name: 'show-me', filePath: '/skills/show-me/SKILL.md', baseDir: '/skills/show-me', body: 'BODY' };
const REQUEST_START = '<skill name="show-me" location="/skills/show-me/SKILL.md">\nReferences are relative to /skills/show-me.\n\nBODY\n</skill>\n\n';

afterEach(async () => {
  await Promise.all(
    temporaryDirectories.splice(0).map((directory) =>
      rm(directory, { recursive: true, force: true })
    ),
  );
});

describe('istack-progress report context', () => {
  it('gives show-me status evidence without prescribing its output format', () => {
    const request = buildReportRequest(
      {
        conversation: 'context',
        evidence: { git: 'clean', plans: 'none', pullRequest: 'none' },
        focus: '',
        mainAgentActive: false,
      },
      createModel({ contextWindow: 100_000 }),
      skill,
    );

    expect(request.startsWith(`${REQUEST_START}Help me understand`)).toBe(true);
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
      skill,
    );

    expect(request).toContain('Requested focus: checkout flow');
    expect(request).toContain('ACTIVE; work may be incomplete');
    expect(request).toContain('BEGIN-');
    expect(request).toContain('-LATEST');
    expect(request).toContain(
      'conversation context trimmed by /istack-progress',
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
    }, model, skill);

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
    }, createModel(), skill);

    expect(request).toMatch(/<conversation>\n<\/conversation>[\s\S]*<conversation>\nCONVERSATION_SENTINEL\n<\/conversation>$/);
  });

  it('rejects focus text that exceeds the safe input budget', () => {
    expect(() => buildReportRequest({
      conversation: 'context',
      evidence: { git: 'clean', plans: 'none', pullRequest: 'none' },
      focus: 'focus'.repeat(10_000),
      mainAgentActive: false,
    }, createModel(), skill)).toThrow('focus leaves no safe input budget');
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
        skill,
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

describe('istack-progress report generation', () => {
  async function generate(response: object, thinkingLevel = 'high') {
    const cwd = await createTemporaryDirectory();
    const skillPath = join(cwd, 'SKILL.md');
    await writeFile(skillPath, '---\nname: show-me\ndescription: d\n---\n\nSKILL_BODY\n');
    const streamSimple = vi.fn(() => ({ result: () => Promise.resolve(response) }));
    const pi = {
      exec: vi.fn().mockResolvedValue({ stdout: '', stderr: '', code: 1 }),
    };
    const ctx = {
      cwd,
      model: createModel({ contextWindow: 100_000 }),
      modelRegistry: { streamSimple },
      thinkingLevel,
    };
    const signal = new AbortController().signal;
    const result = generateWhereReport(
      pi as never,
      ctx as never,
      '',
      { name: 'show-me', filePath: skillPath, baseDir: cwd },
      '[User]: Build it',
      false,
      signal,
    );
    return { ctx, cwd, pi, result, signal, skillPath, streamSimple };
  }

  it('calls the current model in-process with the expanded show-me skill and no tools', async () => {
    const { ctx, cwd, pi, result, signal, skillPath, streamSimple } = await generate({
      stopReason: 'stop',
      content: [
        { type: 'thinking', thinking: 'hidden' },
        { type: 'text', text: '```text\nPAY-1477\n├── Fix complete\n└── Merge and deploy remain\n```\n' },
      ],
    });

    await expect(result).resolves.toEqual({
      kind: 'success',
      report: '```text\nPAY-1477\n├── Fix complete\n└── Merge and deploy remain\n```',
    });
    expect(pi.exec).toHaveBeenCalledWith(
      'gh',
      expect.arrayContaining(['pr', 'view', '--json']),
      { cwd, signal, timeout: 10_000 },
    );
    expect(streamSimple).toHaveBeenCalledExactlyOnceWith(
      ctx.model,
      { messages: [expect.objectContaining({ role: 'user' })], tools: [] },
      { signal, reasoning: 'high' },
    );
    const input = (streamSimple.mock.calls[0] as unknown[])[1] as { messages: { content: string }[] };
    expect(input.messages[0].content.startsWith(
      `<skill name="show-me" location="${skillPath}">\nReferences are relative to ${cwd}.\n\nSKILL_BODY\n</skill>\n\nHelp me understand`,
    )).toBe(true);
    expect(input.messages[0].content).toContain('Main agent state at invocation: IDLE');
  });

  it('sends no reasoning level when thinking is off', async () => {
    const { result, streamSimple } = await generate({ stopReason: 'stop', content: [{ type: 'text', text: 'ok' }] }, 'off');
    await result;
    expect((streamSimple.mock.calls[0] as unknown[])[2]).toMatchObject({ reasoning: undefined });
  });

  it.each([
    [{ stopReason: 'error', content: [], errorMessage: 'No API key for provider: router' }, 'No API key for provider: router'],
    [{ stopReason: 'length', content: [{ type: 'text', text: 'partial' }] }, 'report ended with length'],
    [{ stopReason: 'stop', content: [] }, 'returned no text content'],
  ])('rejects an unusable model response %#', async (response, message) => {
    const { result } = await generate(response);
    await expect(result).rejects.toThrow(message);
  });
});
