/** @jest-environment node */
import path from 'path';
import {
  getGitHubProjectSavePath,
  getGitHubSkillSavePath,
  getInstalledSkillFolderName,
  parseGitHubSkillSource,
  skillManifestRelativePath,
} from './github-skills';

describe('parseGitHubSkillSource', () => {
  it.each([
    [
      'https://github.com/Owner/Repo',
      { owner: 'owner', repo: 'repo', path: '', type: 'dir' },
    ],
    [
      'owner/repo',
      { owner: 'owner', repo: 'repo', path: '', type: 'dir' },
    ],
    [
      'https://github.com/owner/repo/tree/main/skills/review',
      {
        owner: 'owner',
        repo: 'repo',
        path: 'skills/review',
        type: 'dir',
      },
    ],
    [
      'https://github.com/owner/repo/blob/main/skills/review/SKILL.md',
      {
        owner: 'owner',
        repo: 'repo',
        path: 'skills/review/SKILL.md',
        type: 'file',
      },
    ],
  ])('parses %s', (input, expected) => {
    expect(parseGitHubSkillSource(input)).toEqual(
      expect.objectContaining(expected),
    );
  });
});

describe('GitHub skill install paths', () => {
  it('places a skill under skills/owner/repo/name', () => {
    expect(
      getGitHubSkillSavePath('/data/skills', 'Owner', 'Repo.git', 'review'),
    ).toBe(path.join('/data/skills', 'owner', 'repo', 'review'));
  });

  it('places a whole project under skills/owner/repo', () => {
    expect(getGitHubProjectSavePath('/data/skills', 'Owner', 'Repo')).toBe(
      path.join('/data/skills', 'owner', 'repo'),
    );
  });

  it('uses the repository name for a root skill package', () => {
    expect(
      getInstalledSkillFolderName('/tmp/repo', '/tmp/repo', 'repo', new Set()),
    ).toBe('repo');
  });

  it('builds a repository-relative SKILL.md path', () => {
    expect(
      skillManifestRelativePath('/tmp/repo', '/tmp/repo/skills/review'),
    ).toBe('skills/review/SKILL.md');
  });
});
