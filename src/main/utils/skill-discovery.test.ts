/** @jest-environment node */
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import {
  discoverSkillDirectories,
  writeSkillProject,
} from './skill-discovery';

describe('discoverSkillDirectories', () => {
  let root: string;

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'skill-discovery-'));
  });

  afterEach(async () => {
    await fs.rm(root, { recursive: true, force: true });
  });

  async function writeSkill(directory: string, name = 'demo') {
    await fs.mkdir(directory, { recursive: true });
    await fs.writeFile(
      path.join(directory, 'SKILL.md'),
      `---\nname: ${name}\ndescription: Demo\n---\nInstructions`,
    );
  }

  it('finds nested SKILL.md files under owner/repo folders', async () => {
    const skillPath = path.join(root, 'owner', 'repo', 'review');
    await writeSkill(skillPath, 'review');

    await expect(discoverSkillDirectories(root)).resolves.toEqual([
      expect.objectContaining({
        name: 'review',
        path: skillPath,
        relativePath: path.join('owner', 'repo', 'review'),
      }),
    ]);
  });

  it('keeps nested manifests inside a skill package', async () => {
    const skillPath = path.join(root, 'bundle');
    await writeSkill(skillPath, 'bundle');
    await writeSkill(path.join(skillPath, 'nested'), 'nested');

    await expect(discoverSkillDirectories(root)).resolves.toEqual([
      expect.objectContaining({
        name: 'bundle',
        path: skillPath,
      }),
    ]);
  });

  it('loads selected entries from an installed GitHub project', async () => {
    const projectRoot = path.join(root, 'owner', 'repo');
    const skillPath = path.join(projectRoot, 'skills', 'review');
    await writeSkill(skillPath, 'review');
    await writeSkill(path.join(projectRoot, 'skills', 'other'), 'other');
    await writeSkillProject(projectRoot, [
      { path: 'skills/review/SKILL.md', name: 'review' },
    ]);

    await expect(discoverSkillDirectories(root)).resolves.toEqual([
      expect.objectContaining({
        name: 'review',
        path: skillPath,
        projectRoot,
      }),
    ]);
  });

  it('skips hidden directories', async () => {
    await writeSkill(path.join(root, '.hidden', 'secret'), 'secret');
    await writeSkill(path.join(root, 'visible'), 'visible');

    await expect(discoverSkillDirectories(root)).resolves.toEqual([
      expect.objectContaining({ name: 'visible' }),
    ]);
  });
});
