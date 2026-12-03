import type {
  ExtensionAPI,
  ExtensionCommandContext,
  Skill,
} from '@earendil-works/pi-coding-agent';
import type { RenderMarkdown } from './glow.js';
import { showProgressOverlay } from './overlay.js';
import { generateWhereReport, snapshotConversation } from './report.js';
import { terminalText } from './terminal.js';

const COMMAND_NAME = 'progress';
const SHOW_ME_SKILL_NAME = 'show-me';

function findShowMeSkill(ctx: ExtensionCommandContext): Skill {
  const skill = ctx.getSystemPromptOptions().skills?.find(
    (candidate) => candidate.name === SHOW_ME_SKILL_NAME,
  );
  if (!skill) {
    throw new Error(
      '/progress requires the show-me skill. Install it with: npx skills add humanlayer/skills --skill show-me',
    );
  }
  return skill;
}

type ProgressDependencies = {
  renderMarkdown?: RenderMarkdown;
};

export function registerProgress(
  pi: ExtensionAPI,
  dependencies: ProgressDependencies = {},
): void {
  const activeReports = new Set<AbortController>();
  pi.on('session_shutdown', () => {
    for (const controller of activeReports) controller.abort();
    activeReports.clear();
  });
  pi.registerCommand(COMMAND_NAME, {
    description:
      'Show the high-level work still remaining in the current coding session',
    handler: async (args, ctx) => {
      if (ctx.mode !== 'tui') {
        ctx.ui.notify(
          '/progress requires interactive terminal mode.',
          'error',
        );
        return;
      }
      if (!ctx.model) {
        ctx.ui.notify('/progress requires an active model.', 'error');
        return;
      }

      const focus = args.trim();
      const mainAgentActive = !ctx.isIdle();
      const conversation = snapshotConversation(ctx);
      let skill: Skill;
      try {
        skill = findShowMeSkill(ctx);
      } catch (error) {
        ctx.ui.notify(
          terminalText(error instanceof Error ? error.message : String(error)),
          'error',
        );
        return;
      }

      const abortController = new AbortController();
      activeReports.add(abortController);
      try {
        const overlay = showProgressOverlay(
          ctx,
          focus,
          abortController,
          dependencies.renderMarkdown,
        );
        const controller = await overlay.controllerReady;
        try {
          abortController.signal.throwIfAborted();
          const result = await generateWhereReport(
            pi,
            ctx,
            focus,
            skill,
            conversation,
            mainAgentActive,
            abortController.signal,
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
      } finally {
        abortController.abort();
        activeReports.delete(abortController);
      }
    },
  });
}

export default function progressExtension(pi: ExtensionAPI): void {
  registerProgress(pi);
}
