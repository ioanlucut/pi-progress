import type {
  ExtensionAPI,
  ExtensionCommandContext,
} from '@earendil-works/pi-coding-agent';
import type { RenderMarkdown } from './glow.js';
import { showWhereOverlay } from './overlay.js';
import {
  generateWhereReport,
  runPiSideProcess,
  snapshotConversation,
  type RunSideProcess,
} from './report.js';

const COMMAND_NAME = 'x-where-now';
const SHOW_ME_SKILL_NAME = 'show-me';

function showMeSkillPath(ctx: ExtensionCommandContext): string {
  const skill = ctx.getSystemPromptOptions().skills?.find(
    (candidate) => candidate.name === SHOW_ME_SKILL_NAME,
  );
  if (!skill) {
    throw new Error(
      '/x-where-now requires the show-me skill to be available in this session.',
    );
  }
  return skill.filePath;
}

type WhereNowDependencies = {
  renderMarkdown?: RenderMarkdown;
  runSideProcess?: RunSideProcess;
};

export function registerWhereNow(
  pi: ExtensionAPI,
  dependencies: WhereNowDependencies = {},
): void {
  const runSideProcess = dependencies.runSideProcess ?? runPiSideProcess;
  pi.registerCommand(COMMAND_NAME, {
    description:
      'Show the high-level work still remaining in the current coding session',
    handler: async (args, ctx) => {
      if (ctx.mode !== 'tui') {
        ctx.ui.notify(
          '/x-where-now requires interactive terminal mode.',
          'error',
        );
        return;
      }
      if (!ctx.model) {
        ctx.ui.notify('/x-where-now requires an active model.', 'error');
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
      const overlay = showWhereOverlay(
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

export default function xWhereNowExtension(pi: ExtensionAPI): void {
  registerWhereNow(pi);
}
