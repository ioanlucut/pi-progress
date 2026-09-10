import { readFile } from 'node:fs/promises';
import type {
  ExtensionAPI,
  ExtensionCommandContext,
} from '@earendil-works/pi-coding-agent';
import { showWhereOverlay } from './overlay.js';
import { generateWhereReport, snapshotConversation } from './report.js';

const COMMAND_NAME = 'where';
const SHOW_ME_SKILL_NAME = 'show-me';

async function loadShowMeSkill(
  ctx: ExtensionCommandContext,
): Promise<string> {
  const skill = ctx.getSystemPromptOptions().skills?.find(
    (candidate) => candidate.name === SHOW_ME_SKILL_NAME,
  );
  if (!skill) {
    throw new Error(
      '/where requires the show-me skill to be available in this session.',
    );
  }
  return readFile(skill.filePath, 'utf8');
}

export function registerWhereNow(pi: ExtensionAPI): void {
  pi.registerCommand(COMMAND_NAME, {
    description:
      'Show previous, current, and next implementation status in an ephemeral terminal panel',
    handler: async (args, ctx) => {
      if (ctx.mode !== 'tui') {
        ctx.ui.notify('/where requires interactive terminal mode.', 'error');
        return;
      }
      if (!ctx.model) {
        ctx.ui.notify('/where requires an active model.', 'error');
        return;
      }

      const focus = args.trim();
      const mainAgentActive = !ctx.isIdle();
      const conversation = snapshotConversation(ctx);
      let showMeSkill: string;
      try {
        showMeSkill = await loadShowMeSkill(ctx);
      } catch (error) {
        ctx.ui.notify(
          error instanceof Error ? error.message : String(error),
          'error',
        );
        return;
      }

      const abortController = new AbortController();
      const overlay = showWhereOverlay(ctx, focus, abortController);
      const controller = await overlay.controllerReady;

      try {
        const result = await generateWhereReport(
          pi,
          ctx,
          focus,
          showMeSkill,
          conversation,
          mainAgentActive,
          abortController.signal,
        );
        if (result.kind === 'success') controller.setAnswer(result.report);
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
