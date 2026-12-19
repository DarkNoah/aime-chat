import fs from 'fs';
import path from 'path';

export const SKILL_META_DIRECTORY = '.skill-meta';
export const SKILL_PROJECT_FILE = '.skill-project.json';

export type SkillProjectEntry = {
  /** Repository-relative SKILL.md path. */
  path: string;
  name: string;
};

export type SkillProject = {
  version: 2;
  root: '.';
  entries: SkillProjectEntry[];
};

export type DiscoveredSkillDirectory = {
  name: string;
  path: string;
  relativePath: string;
  manifestPath: string;
  projectRoot?: string;
};

function isHiddenName(name: string) {
  return name.startsWith('.') && name !== '.' && name !== '..';
}

function isSafeRelativePath(value: string) {
  const normalized = value.replaceAll('\\', '/');
  return (
    Boolean(normalized) &&
    !normalized.includes('\0') &&
    normalized
      .split('/')
      .every((part) => part && part !== '.' && part !== '..')
  );
}

async function pathExists(target: string) {
  return fs.promises
    .access(target)
    .then(() => true)
    .catch(() => false);
}

async function hasSkillManifest(directory: string) {
  try {
    return (await fs.promises.stat(path.join(directory, 'SKILL.md'))).isFile();
  } catch {
    return false;
  }
}

export async function readSkillProject(
  directory: string,
): Promise<SkillProject | undefined> {
  const marker = path.join(directory, SKILL_META_DIRECTORY, SKILL_PROJECT_FILE);
  try {
    const parsed = JSON.parse(await fs.promises.readFile(marker, 'utf-8')) as {
      version?: unknown;
      root?: unknown;
      entries?: unknown;
    };
    if (
      parsed?.version !== 2 ||
      parsed?.root !== '.' ||
      !Array.isArray(parsed.entries) ||
      parsed.entries.length === 0
    ) {
      return undefined;
    }

    const entries: SkillProjectEntry[] = [];
    for (const entry of parsed.entries) {
      if (
        !entry ||
        typeof entry !== 'object' ||
        typeof (entry as SkillProjectEntry).path !== 'string' ||
        typeof (entry as SkillProjectEntry).name !== 'string'
      ) {
        return undefined;
      }
      const manifestPath = (entry as SkillProjectEntry).path.replaceAll(
        '\\',
        '/',
      );
      if (
        !isSafeRelativePath(manifestPath) ||
        !/(^|\/)SKILL\.md$/.test(manifestPath)
      ) {
        return undefined;
      }
      entries.push({
        path: manifestPath,
        name: (entry as SkillProjectEntry).name,
      });
    }

    return { version: 2, root: '.', entries };
  } catch {
    return undefined;
  }
}

export async function writeSkillProject(
  directory: string,
  entries: SkillProjectEntry[],
) {
  const metadataDirectory = path.join(directory, SKILL_META_DIRECTORY);
  await fs.promises.mkdir(metadataDirectory, { recursive: true });
  const project: SkillProject = {
    version: 2,
    root: '.',
    entries,
  };
  await fs.promises.writeFile(
    path.join(metadataDirectory, SKILL_PROJECT_FILE),
    JSON.stringify(project, null, 2),
  );
}

function toDiscoveredSkill(
  root: string,
  skillPath: string,
  name: string,
  projectRoot?: string,
): DiscoveredSkillDirectory {
  return {
    name,
    path: skillPath,
    relativePath: path.relative(root, skillPath),
    manifestPath: path.join(skillPath, 'SKILL.md'),
    projectRoot,
  };
}

/**
 * Recursively find skill packages under `root`.
 * A directory with SKILL.md is a package; nested manifests stay inside it
 * unless the directory is an installed GitHub project.
 */
export async function discoverSkillDirectories(
  root: string,
): Promise<DiscoveredSkillDirectory[]> {
  if (!(await pathExists(root))) {
    return [];
  }

  const discovered: DiscoveredSkillDirectory[] = [];

  const visit = async (directory: string) => {
    const project = await readSkillProject(directory);
    if (project) {
      for (const entry of project.entries) {
        const manifestPath = path.resolve(directory, entry.path);
        const skillPath = path.dirname(manifestPath);
        if (
          !(await pathExists(manifestPath)) ||
          !isSameOrInside(directory, skillPath)
        ) {
          continue;
        }
        discovered.push(
          toDiscoveredSkill(
            root,
            skillPath,
            entry.name || path.basename(skillPath),
            directory,
          ),
        );
      }
      return;
    }

    if (await hasSkillManifest(directory)) {
      discovered.push(
        toDiscoveredSkill(root, directory, path.basename(directory)),
      );
      return;
    }

    let entries: fs.Dirent[] = [];
    try {
      entries = await fs.promises.readdir(directory, { withFileTypes: true });
    } catch {
      return;
    }

    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (isHiddenName(entry.name) || !entry.isDirectory()) continue;
      await visit(path.join(directory, entry.name));
    }
  };

  await visit(root);
  return discovered;
}

function isSameOrInside(parentPath: string, childPath: string) {
  const relativePath = path.relative(parentPath, childPath);
  return (
    relativePath === '' ||
    (relativePath !== '..' &&
      !relativePath.startsWith(`..${path.sep}`) &&
      !path.isAbsolute(relativePath))
  );
}

export async function copyDirectoryWithoutGit(source: string, destination: string) {
  await fs.promises.cp(source, destination, {
    recursive: true,
    filter: (current) => path.basename(current) !== '.git',
  });
}

export async function pruneEmptySkillParents(
  skillPath: string,
  skillsRoot: string,
) {
  const resolvedRoot = path.resolve(skillsRoot);
  let current = path.resolve(path.dirname(skillPath));

  while (isSameOrInside(resolvedRoot, current) && current !== resolvedRoot) {
    let entries: string[] = [];
    try {
      entries = await fs.promises.readdir(current);
    } catch {
      return;
    }
    if (entries.length > 0) return;
    await fs.promises.rmdir(current);
    current = path.dirname(current);
  }
}
