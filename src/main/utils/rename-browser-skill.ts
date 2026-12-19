import fs from 'fs';
import path from 'path';
import { ToolType } from '@/types/tool';

export const LEGACY_BROWSER_SKILL_NAME = 'agent-browser';
export const BROWSER_SKILL_NAME = 'browser';
export const LEGACY_BROWSER_SKILL_ID = `${ToolType.SKILL}:local:${LEGACY_BROWSER_SKILL_NAME}`;
export const BROWSER_SKILL_ID = `${ToolType.SKILL}:local:${BROWSER_SKILL_NAME}`;

export function renameBrowserSkillId(id: string) {
  return id === LEGACY_BROWSER_SKILL_ID ? BROWSER_SKILL_ID : id;
}

export function renameBrowserSkillIds(ids: string[] = []) {
  return [...new Set(ids.map(renameBrowserSkillId))];
}

async function exists(file: string) {
  try {
    await fs.promises.lstat(file);
    return true;
  } catch (error) {
    if ((error as { code?: string }).code === 'ENOENT') return false;
    throw error;
  }
}

async function rewriteSkillManifest(skillsRoot: string) {
  const manifestPath = path.join(skillsRoot, 'skills.json');
  if (!(await exists(manifestPath))) return;
  try {
    const parsed = JSON.parse(await fs.promises.readFile(manifestPath, 'utf8'));
    if (!Array.isArray(parsed)) return;
    const next = parsed.map((entry) => {
      if (!entry || typeof entry !== 'object') return entry;
      const id = typeof entry.id === 'string' ? renameBrowserSkillId(entry.id) : entry.id;
      const name =
        entry.name === LEGACY_BROWSER_SKILL_NAME
          ? BROWSER_SKILL_NAME
          : entry.name;
      return { ...entry, id, name };
    });
    await fs.promises.writeFile(manifestPath, JSON.stringify(next, null, 2));
  } catch {
    // A broken manifest should not block skill discovery.
  }
}

export async function renameInstalledBrowserSkill(skillsRoot: string) {
  const legacyDir = path.join(skillsRoot, LEGACY_BROWSER_SKILL_NAME);
  const nextDir = path.join(skillsRoot, BROWSER_SKILL_NAME);
  const hasLegacy = await exists(legacyDir);
  const hasNext = await exists(nextDir);

  if (hasLegacy && !hasNext) {
    await fs.promises.rename(legacyDir, nextDir);
  } else if (hasLegacy && hasNext) {
    await fs.promises.rm(legacyDir, { recursive: true, force: true });
  }

  if (hasLegacy || hasNext) {
    const skillMd = path.join(nextDir, 'SKILL.md');
    if (await exists(skillMd)) {
      const content = await fs.promises.readFile(skillMd, 'utf8');
      const renamed = content.replace(
        /^name:\s*agent-browser\s*$/m,
        `name: ${BROWSER_SKILL_NAME}`,
      );
      if (renamed !== content) {
        await fs.promises.writeFile(skillMd, renamed);
      }
    }
    // The previous CLI skill shipped extra command references that the
    // built-in browser skill no longer uses.
    for (const leftover of ['templates', 'references']) {
      await fs.promises.rm(path.join(nextDir, leftover), {
        recursive: true,
        force: true,
      });
    }
  }

  await rewriteSkillManifest(skillsRoot);
}
