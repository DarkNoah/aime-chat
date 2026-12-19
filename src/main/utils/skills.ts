import path from 'path';
import fs from 'fs';
import { SkillInfo } from '@/types/skill';
import { readSkillPackageMetadata } from './skill-metadata';
import { glob } from 'fast-glob';

export async function getSkills(workspace: string): Promise<SkillInfo[]> {
  // const skillJson = await fs.promises.readFile(path.join(workspace, 'skills.json'));

  const skillList = [];

  if (fs.existsSync(path.join(workspace, 'skills.json'))) {
    const skillJson = await fs.promises.readFile(path.join(workspace, 'skills.json'), 'utf-8').catch(() => '[]');
    const skillJsonData = JSON.parse(skillJson.toString());

    for (const skill of skillJsonData) {
      if (fs.existsSync(path.join(workspace, skill.name ?? skill.id, 'SKILL.md'))) {
        const skillMdPath = path.join(workspace, skill.name ?? skill.id, 'SKILL.md');
        const skillPath = path.dirname(skillMdPath);
        const metadata = await readSkillPackageMetadata(skillPath);
        skillList.push({
          ...metadata,
          id: skill.id,
          name: metadata.name || skill.name || skill.id,
          description: metadata.description || '',
          path: skillPath,
          skillmd: metadata.content,
          source: skill.source,
        });
      }
    }
  } else {
    const skillMdPaths = await glob.async('**/SKILL.md', {
      cwd: workspace,
      absolute: true,
    });
    for (const skillMdPath of skillMdPaths) {
      const metadata = await readSkillPackageMetadata(path.dirname(skillMdPath));
      skillList.push({
        ...metadata,
        id: `skill:local:${path.basename(path.dirname(skillMdPath))}`,
        name: metadata.name || path.basename(path.dirname(skillMdPath)),
        description: metadata.description || '',
        path: path.dirname(skillMdPath),
        skillmd: metadata.content,
      });
    }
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
