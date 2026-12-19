import path from 'path';
import fs from 'fs';
import { SkillInfo } from '@/types/skill';
import { readSkillPackageMetadata } from './skill-metadata';
import { discoverSkillDirectories } from './skill-discovery';

type SkillManifestEntry = {
  id?: string;
  name?: string;
  source?: string;
};

async function readSkillManifest(
  workspace: string,
): Promise<SkillManifestEntry[]> {
  const manifestPath = path.join(workspace, 'skills.json');
  if (!fs.existsSync(manifestPath)) return [];
  try {
    const skillJson = await fs.promises.readFile(manifestPath, 'utf-8');
    const parsed = JSON.parse(skillJson.toString());
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function findManifestEntry(
  entries: SkillManifestEntry[],
  skillName: string,
  relativePath: string,
) {
  const normalizedRelative = relativePath.replaceAll('\\', '/');
  return entries.find((entry) => {
    const id = entry.id || '';
    const name = entry.name || '';
    return (
      name === skillName ||
      name === normalizedRelative ||
      id === skillName ||
      id === `skill:local:${skillName}` ||
      id.endsWith(`:${skillName}`)
    );
  });
}

export async function getSkills(workspace: string): Promise<SkillInfo[]> {
  if (!fs.existsSync(workspace) || !fs.statSync(workspace).isDirectory()) {
    return [];
  }

  const manifest = await readSkillManifest(workspace);
  const discovered = await discoverSkillDirectories(workspace);
  const skillList: SkillInfo[] = [];

  for (const skill of discovered) {
    const metadata = await readSkillPackageMetadata(skill.path);
    const manifestEntry = findManifestEntry(
      manifest,
      skill.name,
      skill.relativePath,
    );
    skillList.push({
      ...metadata,
      id: (manifestEntry?.id as SkillInfo['id']) || `skill:local:${skill.name}`,
      name: metadata.name || skill.name,
      description: metadata.description || '',
      path: skill.path,
      skillmd: metadata.content,
      source: manifestEntry?.source,
      installMode: skill.projectRoot ? 'project' : undefined,
      projectRoot: skill.projectRoot,
    });
  }

  return skillList;
}

/** Skills shipped inside a workspace; a later directory overrides an earlier one with the same id. */
export async function getWorkspaceSkills(
  workspace?: string,
): Promise<SkillInfo[]> {
  if (
    !workspace ||
    !fs.existsSync(workspace) ||
    !fs.statSync(workspace).isDirectory()
  ) {
    return [];
  }
  const skillsPaths = [
    path.join(workspace, '.aime-chat', 'skills'),
    path.join(workspace, 'skills'),
    path.join(workspace, '.agents', 'skills'),
  ].filter((dir) => fs.existsSync(dir) && fs.statSync(dir).isDirectory());
  const skills = new Map<string, SkillInfo>();
  for (const skill of (await Promise.all(skillsPaths.map(getSkills))).flat()) {
    skills.delete(skill.id);
    skills.set(skill.id, skill);
  }
  return [...skills.values()];
}
