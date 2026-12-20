import fs from 'fs';
import path from 'path';

export type ModelsCatalog = Record<string, any>;

type CatalogCache = {
  path: string;
  mtimeMs: number;
  data: ModelsCatalog;
};

let cache: CatalogCache | undefined;

export function resolveModelsCatalogPath(): string {
  const candidates: string[] = [];

  if (process.resourcesPath) {
    candidates.push(path.join(process.resourcesPath, 'assets', 'models.json'));
  }

  candidates.push(path.resolve(process.cwd(), 'assets', 'models.json'));

  let currentDir = __dirname;
  for (let i = 0; i < 8; i += 1) {
    candidates.push(path.join(currentDir, 'assets', 'models.json'));
    const parentDir = path.dirname(currentDir);
    if (parentDir === currentDir) {
      break;
    }
    currentDir = parentDir;
  }

  const found = candidates.find((candidate) => fs.existsSync(candidate));
  if (!found) {
    throw new Error(
      `Unable to locate assets/models.json. Tried: ${candidates.join(', ')}`,
    );
  }
  return found;
}

export function getModelsCatalog(): ModelsCatalog {
  const catalogPath = resolveModelsCatalogPath();
  const { mtimeMs } = fs.statSync(catalogPath);
  if (cache && cache.path === catalogPath && cache.mtimeMs === mtimeMs) {
    return cache.data;
  }

  const data = JSON.parse(
    fs.readFileSync(catalogPath, 'utf-8'),
  ) as ModelsCatalog;
  cache = { path: catalogPath, mtimeMs, data };
  return data;
}

export function reloadModelsCatalog(): ModelsCatalog {
  cache = undefined;
  return getModelsCatalog();
}
