import { createHash } from 'crypto';
import path from 'path';

export type GitHubSkillSource = {
  owner: string;
  repo: string;
  branch: string;
  path: string;
  type: 'dir' | 'file';
  repoUrl: string;
};

const OWNER_PATTERN = /^[a-zA-Z0-9](?:[a-zA-Z0-9-]*[a-zA-Z0-9])?$/;
const REPO_PATTERN = /^[a-zA-Z0-9._-]+$/;

function normalizeOwner(owner: string) {
  return owner.trim().toLowerCase();
}

function normalizeRepo(repo: string) {
  return repo.trim().replace(/\.git$/i, '').toLowerCase();
}

export function isSafeSkillSegment(value: string) {
  return (
    Boolean(value) &&
    value !== '.' &&
    value !== '..' &&
    !value.startsWith('.') &&
    !/[\\/:*?"<>|\0]/.test(value)
  );
}

export function parseGitHubSkillSource(input: string): GitHubSkillSource {
  const value = input.trim();
  if (!value) {
    throw new Error('Invalid GitHub URL format');
  }

  if (value.includes('github.com')) {
    const patterns: Array<{
      pattern: RegExp;
      type: 'dir' | 'file';
    }> = [
      {
        pattern: /github\.com\/([^/]+)\/([^/]+)\/tree\/([^/]+)\/(.+)/,
        type: 'dir',
      },
      {
        pattern: /github\.com\/([^/]+)\/([^/]+)\/blob\/([^/]+)\/(.+)/,
        type: 'file',
      },
    ];

    for (const { pattern, type } of patterns) {
      const match = value.match(pattern);
      if (match) {
        const owner = normalizeOwner(match[1]);
        const repo = normalizeRepo(match[2]);
        if (!OWNER_PATTERN.test(owner) || !REPO_PATTERN.test(repo)) {
          throw new Error('Invalid GitHub URL format');
        }
        return {
          owner,
          repo,
          branch: match[3],
          path: decodeURIComponent(match[4]).replace(/\/+$/, ''),
          type,
          repoUrl: `https://github.com/${owner}/${repo}`,
        };
      }
    }

    const simpleMatch = value.match(/github\.com\/([^/]+)\/([^/]+)/);
    if (simpleMatch) {
      const owner = normalizeOwner(simpleMatch[1]);
      const repo = normalizeRepo(simpleMatch[2]);
      if (!OWNER_PATTERN.test(owner) || !REPO_PATTERN.test(repo)) {
        throw new Error('Invalid GitHub URL format');
      }
      return {
        owner,
        repo,
        branch: 'main',
        path: '',
        type: 'dir',
        repoUrl: `https://github.com/${owner}/${repo}`,
      };
    }

    throw new Error('Invalid GitHub URL format');
  }

  const parts = value.split('/').filter(Boolean);
  if (parts.length < 2) {
    throw new Error(
      'Invalid path format. Use owner/repo/path or full GitHub URL',
    );
  }

  const owner = normalizeOwner(parts[0]);
  const repo = normalizeRepo(parts[1]);
  if (!OWNER_PATTERN.test(owner) || !REPO_PATTERN.test(repo)) {
    throw new Error(
      'Invalid path format. Use owner/repo/path or full GitHub URL',
    );
  }

  let skillPath = '';
  let type: 'dir' | 'file' = 'dir';
  let branch = 'main';
  if (parts.length > 2) {
    if (parts[2] === 'tree' || parts[2] === 'blob') {
      if (parts.length < 5) {
        throw new Error(
          'Invalid path format. Use owner/repo/tree/branch/path or full GitHub URL',
        );
      }
      branch = parts[3];
      skillPath = parts.slice(4).join('/');
      type = parts[2] === 'blob' ? 'file' : 'dir';
    } else {
      skillPath = parts.slice(2).join('/');
    }
  }

  return {
    owner,
    repo,
    branch,
    path: skillPath.replace(/\/+$/, ''),
    type,
    repoUrl: `https://github.com/${owner}/${repo}`,
  };
}

export function getGitHubSkillGroupPath(owner: string, repo: string) {
  return path.join(normalizeOwner(owner), normalizeRepo(repo));
}

export function getGitHubSkillSavePath(
  skillsRoot: string,
  owner: string,
  repo: string,
  skillName: string,
) {
  return path.join(
    skillsRoot,
    getGitHubSkillGroupPath(owner, repo),
    skillName,
  );
}

export function getGitHubProjectSavePath(
  skillsRoot: string,
  owner: string,
  repo: string,
) {
  return path.join(skillsRoot, getGitHubSkillGroupPath(owner, repo));
}

export function getInstalledSkillFolderName(
  skillPath: string,
  repoRoot: string,
  repo: string,
  usedNames: Set<string>,
) {
  const relativePath = path.relative(repoRoot, skillPath).replaceAll('\\', '/');
  const baseName = relativePath ? path.basename(skillPath) : repo;
  const safeBase = isSafeSkillSegment(baseName) ? baseName : repo;
  if (!usedNames.has(safeBase)) {
    usedNames.add(safeBase);
    return safeBase;
  }

  const suffix = createHash('sha256')
    .update(relativePath || repo)
    .digest('hex')
    .slice(0, 8);
  const uniqueName = `${safeBase}-${suffix}`;
  usedNames.add(uniqueName);
  return uniqueName;
}

export function skillManifestRelativePath(
  repoRoot: string,
  skillPath: string,
) {
  const relativeDirectory = path
    .relative(repoRoot, skillPath)
    .replaceAll('\\', '/');
  return relativeDirectory ? `${relativeDirectory}/SKILL.md` : 'SKILL.md';
}
