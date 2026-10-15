import type {
  ExtensionAPI,
  ExtensionCommandContext,
} from '@earendil-works/pi-coding-agent';
import type { RenderMarkdown } from './glow.js';
import { showProgressOverlay } from './overlay.js';
import {
  generateWhereReport,
  runPiSideProcess,
  snapshotConversation,
  type RunSideProcess,
} from './report.js';

const COMMAND_NAME = 'istack-progress';
const SHOW_ME_SKILL_NAME = 'show-me';

function showMeSkillPath(ctx: ExtensionCommandContext): string {
  const skill = ctx.getSystemPromptOptions().skills?.find(
    (candidate) => candidate.name === SHOW_ME_SKILL_NAME,
  );
  if (!skill) {
    throw new Error(
      '/istack-progress requires the show-me skill to be available in this session.',
    );
  }
  return skill.filePath;
}

type ProgressDependencies = {
  renderMarkdown?: RenderMarkdown;
  runSideProcess?: RunSideProcess;
};

export function registerProgress(
  pi: ExtensionAPI,
  dependencies: ProgressDependencies = {},
): void {
  const runSideProcess = dependencies.runSideProcess ?? runPiSideProcess;
  pi.registerCommand(COMMAND_NAME, {
    description:
      'Show the high-level work still remaining in the current coding session',
    handler: async (args, ctx) => {
      if (ctx.mode !== 'tui') {
        ctx.ui.notify(
          '/istack-progress requires interactive terminal mode.',
          'error',
        );
        return;
      }
      if (!ctx.model) {
        ctx.ui.notify('/istack-progress requires an active model.', 'error');
        return;
      }

      const focus = args.trim();
      const mainAgentActive = !ctx.isIdle();
      const conversation = snapshotConversation(ctx);
      let skillPath: string;
      try {
        skillPath = showMeSkillPath(ctx);
      } catch (error) {
        ctx.ui.notify(
          error instanceof Error ? error.message : String(error),
          'error',
        );
        return;
      }

      const abortController = new AbortController();
      const overlay = showProgressOverlay(
        ctx,
        focus,
        abortController,
        dependencies.renderMarkdown,
      );
      const controller = await overlay.controllerReady;

      try {
        const result = await generateWhereReport(
          pi,
          ctx,
          focus,
          skillPath,
          conversation,
          mainAgentActive,
          abortController.signal,
          runSideProcess,
        );
        if (result.kind === 'success') {
          await controller.setAnswer(result.report);
        }
      } catch (error) {
        if (!abortController.signal.aborted) {
          controller.setError(
            error instanceof Error ? error.message : String(error),
          );
        }
      }

      await overlay.closed;
    },
  });
}

export default function progressExtension(pi: ExtensionAPI): void {
  registerProgress(pi);
}
