/** @jest-environment node */
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import {
  BROWSER_SKILL_ID,
  LEGACY_BROWSER_SKILL_ID,
  renameBrowserSkillIds,
  renameInstalledBrowserSkill,
} from './rename-browser-skill';

describe('renameInstalledBrowserSkill', () => {
  let skillsRoot: string;

  beforeEach(async () => {
    skillsRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'rename-browser-skill-'));
  });

  afterEach(async () => {
    await fs.rm(skillsRoot, { recursive: true, force: true });
  });

  it('renames the installed agent-browser skill folder and manifest id', async () => {
    const legacyDir = path.join(skillsRoot, 'agent-browser');
    await fs.mkdir(path.join(legacyDir, 'templates'), { recursive: true });
    await fs.mkdir(path.join(legacyDir, 'references'), { recursive: true });
    await fs.writeFile(
      path.join(legacyDir, 'SKILL.md'),
      '---\nname: agent-browser\ndescription: Browser automation\n---\n',
    );
    await fs.writeFile(path.join(legacyDir, 'templates', 'form-automation.sh'), 'old');
    await fs.writeFile(path.join(legacyDir, 'references', 'commands.md'), 'old');
    await fs.writeFile(
      path.join(skillsRoot, 'skills.json'),
      JSON.stringify([
        { id: LEGACY_BROWSER_SKILL_ID, name: 'agent-browser' },
      ]),
    );

    await renameInstalledBrowserSkill(skillsRoot);

    expect(await fs.readdir(skillsRoot)).toEqual(
      expect.arrayContaining(['browser', 'skills.json']),
    );
    expect(await fs.readFile(path.join(skillsRoot, 'browser', 'SKILL.md'), 'utf8')).toContain(
      'name: browser',
    );
    expect(JSON.parse(await fs.readFile(path.join(skillsRoot, 'skills.json'), 'utf8'))).toEqual([
      { id: BROWSER_SKILL_ID, name: 'browser' },
    ]);
    expect(await fs.readdir(path.join(skillsRoot, 'browser'))).toEqual(['SKILL.md']);
  });

  it('drops the leftover agent-browser folder when browser already exists', async () => {
    await fs.mkdir(path.join(skillsRoot, 'agent-browser'));
    await fs.mkdir(path.join(skillsRoot, 'browser'));
    await fs.writeFile(
      path.join(skillsRoot, 'browser', 'SKILL.md'),
      '---\nname: browser\n---\n',
    );

    await renameInstalledBrowserSkill(skillsRoot);

    expect(await fs.readdir(skillsRoot)).toEqual(['browser']);
  });
});

describe('renameBrowserSkillIds', () => {
  it('rewrites the legacy skill id and keeps other tools', () => {
    expect(
      renameBrowserSkillIds([
        'build-in:Exec',
        LEGACY_BROWSER_SKILL_ID,
        BROWSER_SKILL_ID,
      ]),
    ).toEqual(['build-in:Exec', BROWSER_SKILL_ID]);
  });
});
