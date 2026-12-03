import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DefaultResourceLoader } from '@earendil-works/pi-coding-agent';
import { describe, expect, it } from 'vitest';

describe('loaded by the installed Pi', () => {
  it('registers /progress from the package manifest', async () => {
    const root = mkdtempSync(join(tmpdir(), 'pi-progress-'));
    try {
      const loader = new DefaultResourceLoader({
        cwd: root,
        agentDir: root,
        noExtensions: true,
        noSkills: true,
        noPromptTemplates: true,
        noThemes: true,
        noContextFiles: true,
        additionalExtensionPaths: [resolve(import.meta.dirname)],
      });
      await loader.reload();
      const { extensions, errors } = loader.getExtensions();
      expect(errors).toEqual([]);
      expect(extensions).toHaveLength(1);
      expect([...extensions[0].commands.keys()]).toEqual(['progress']);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
