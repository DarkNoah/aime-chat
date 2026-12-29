import fs from 'fs';
import path from 'path';
import { net } from 'electron';
import { getRuntimeDirectory, getRuntimeEnvironment } from '@/main/app/runtime-directory';
import { RuntimeInfo } from '@/types/app';
import { PYTHON_RUNTIME_VERSION } from '@/main/utils/pythonRuntimeVersion';

export const CODE_EXECUTION_PACKAGE_INDEX =
  'https://mirrors.aliyun.com/pypi/simple/';

/**
 * Keep the index URL in offline mode because uv keys cached registry metadata
 * by index. `--offline` prevents network access; it does not select the index
 * whose cached metadata should be used.
 */
export function getCodeExecutionPackageIndexOptions(offline: boolean) {
  return [
    `--default-index ${CODE_EXECUTION_PACKAGE_INDEX}`,
    ...(offline ? ['--offline'] : []),
  ].join(' ');
}

/**
 * Keep the default cache broad enough for everyday office and data work while
 * excluding heavyweight AI/GPU runtimes such as torch and tensorflow.
 */
export const CODE_EXECUTION_PACKAGE_GROUPS = {
  runtime: ['pip', 'setuptools', 'wheel', 'mcp'],
  office: [
    'openpyxl',
    'xlsxwriter',
    'xlrd',
    'pyxlsb',
    'odfpy',
    'python-docx',
    'python-pptx',
    'pypdf',
    'pdfplumber',
    'reportlab',
  ],
  data: [
    'numpy',
    'pandas',
    'scipy',
    'scikit-learn',
    'polars',
    'pyarrow',
    'duckdb',
    'sqlalchemy',
    'matplotlib',
    'seaborn',
    'plotly',
    'statsmodels',
  ],
  productivity: [
    'requests',
    'beautifulsoup4',
    'lxml',
    'pillow',
    'pyyaml',
    'jinja2',
    'tabulate',
    'tqdm',
    'rich',
    'rapidfuzz',
    'jieba',
    'xmltodict',
    'python-dateutil',
    'icalendar',
    'langchain_openai',
    'dotenv'
  ],
} as const;

export const COMMON_CODE_EXECUTION_PACKAGES = Array.from(
  new Set(Object.values(CODE_EXECUTION_PACKAGE_GROUPS).flat()),
);

const CACHE_RETRY_DELAY_MS = 5 * 60 * 1000;
const CACHE_WARMUP_TIMEOUT_MS = 15 * 60 * 1000;

type UVRuntime = NonNullable<RuntimeInfo['uv']>;
type CommandResult = {
  code: number;
  timedOut?: boolean;
  stderr?: string;
};
type CommandRunner = (
  command: string,
  options: {
    env: Record<string, string>;
    timeout: number;
  },
) => Promise<CommandResult>;
type CacheLogger = (
  level: 'info' | 'error',
  message: string,
  data: Record<string, unknown>,
) => void;
type WarmupDependencies = {
  runCommand: CommandRunner;
  log: CacheLogger;
};

let latestRuntime: UVRuntime | undefined;
let latestDependencies: WarmupDependencies | undefined;
let warmupPromise: Promise<boolean> | undefined;
let retryTimer: ReturnType<typeof setTimeout> | undefined;
let cacheWarmed = false;

export function getCodeExecutionPackageCachePaths() {
  const root = path.join(getRuntimeDirectory(), 'code-execution');
  const warmupVenv = path.join(root, 'warmup-venv');
  const warmupPython =
    process.platform === 'win32'
      ? path.join(warmupVenv, 'Scripts', 'python.exe')
      : path.join(warmupVenv, 'bin', 'python');

  return {
    root,
    uvCache: path.join(root, 'uv-cache'),
    warmupVenv,
    warmupPython,
  };
}

export interface CachedPythonPackage {
  name: string;
  version?: string;
}

export interface CodeExecutionPackageCacheInfo {
  packages: CachedPythonPackage[];
}

function normalizePythonPackageName(name: string) {
  return name.replace(/[-_.]+/g, '-').toLowerCase();
}

function versionFromCacheEntry(entry: string) {
  if (
    !entry ||
    entry.startsWith('.') ||
    entry.endsWith('.msgpack') ||
    entry.endsWith('.http') ||
    entry.endsWith('.lock')
  ) {
    return undefined;
  }

  const wheel = entry.match(/^([0-9][A-Za-z0-9.!+]*?)-(?:cp|py|pp|ip|abi)\d/i);
  if (wheel) return wheel[1];
  if (/^[0-9]/.test(entry)) return entry;
  return undefined;
}

function comparePackageVersions(left: string, right: string) {
  return left.localeCompare(right, undefined, {
    numeric: true,
    sensitivity: 'base',
  });
}

async function readDirectoryEntries(directory: string) {
  try {
    return await fs.promises.readdir(directory, { withFileTypes: true });
  } catch {
    return [];
  }
}

async function collectCachedPackageVersions(cacheDir: string) {
  const packages = new Map<string, Set<string>>();
  const buckets = (await readDirectoryEntries(cacheDir)).filter(
    (bucket) =>
      bucket.isDirectory() && /^(wheels|sdists)-v\d+$/.test(bucket.name),
  );

  const packageEntries = (
    await Promise.all(
      buckets.map(async (bucket) => {
        const indexDir = path.join(cacheDir, bucket.name, 'index');
        const indexes = (await readDirectoryEntries(indexDir)).filter((index) =>
          index.isDirectory(),
        );
        const nested = await Promise.all(
          indexes.map(async (index) => {
            const packageRoot = path.join(indexDir, index.name);
            const packageDirs = (
              await readDirectoryEntries(packageRoot)
            ).filter((pkg) => pkg.isDirectory());
            return Promise.all(
              packageDirs.map(async (pkg) => ({
                name: normalizePythonPackageName(pkg.name),
                entries: await readDirectoryEntries(
                  path.join(packageRoot, pkg.name),
                ),
              })),
            );
          }),
        );
        return nested.flat();
      }),
    )
  ).flat();

  packageEntries.forEach(({ name, entries }) => {
    const versions = packages.get(name) ?? new Set<string>();
    entries.forEach((entry) => {
      const version = versionFromCacheEntry(entry.name);
      if (version) versions.add(version);
    });
    packages.set(name, versions);
  });

  return packages;
}

async function readInstalledPackageVersions(runtimeDir: string) {
  const versions = new Map<string, string>();
  const venvDir = path.join(runtimeDir, 'python-runtime', '.venv');
  const sitePackagesDirs =
    process.platform === 'win32'
      ? [path.join(venvDir, 'Lib', 'site-packages')]
      : (await readDirectoryEntries(path.join(venvDir, 'lib')))
          .filter(
            (entry) => entry.isDirectory() && entry.name.startsWith('python'),
          )
          .map((entry) =>
            path.join(venvDir, 'lib', entry.name, 'site-packages'),
          );

  const metadataFiles = (
    await Promise.all(
      sitePackagesDirs.map(async (sitePackages) => {
        const entries = await readDirectoryEntries(sitePackages);
        return entries
          .filter((entry) => entry.name.endsWith('.dist-info'))
          .map((entry) => path.join(sitePackages, entry.name, 'METADATA'));
      }),
    )
  ).flat();

  const metadataList = await Promise.all(
    metadataFiles.map(async (metadataPath) => {
      try {
        return await fs.promises.readFile(metadataPath, 'utf8');
      } catch {
        return '';
      }
    }),
  );

  metadataList.forEach((metadata) => {
    const name = metadata.match(/^Name:\s*(.+)$/m)?.[1]?.trim();
    const version = metadata.match(/^Version:\s*(.+)$/m)?.[1]?.trim();
    if (name && version) {
      versions.set(normalizePythonPackageName(name), version);
    }
  });

  return versions;
}

function pickPackageVersion(
  cachedVersions: Set<string>,
  installedVersion?: string,
) {
  if (installedVersion) return installedVersion;
  return [...cachedVersions].sort(comparePackageVersions).at(-1);
}

function compareCachedPackages(
  left: CachedPythonPackage,
  right: CachedPythonPackage,
) {
  const order = COMMON_CODE_EXECUTION_PACKAGES.map(normalizePythonPackageName);
  const leftIndex = order.indexOf(left.name);
  const rightIndex = order.indexOf(right.name);
  if (leftIndex !== -1 || rightIndex !== -1) {
    if (leftIndex === -1) return 1;
    if (rightIndex === -1) return -1;
    return leftIndex - rightIndex;
  }
  return left.name.localeCompare(right.name);
}

export async function readCodeExecutionPackageCache(
  cacheDir = getCodeExecutionPackageCachePaths().uvCache,
  runtimeDir = getRuntimeDirectory(),
): Promise<CodeExecutionPackageCacheInfo> {
  const cachedPackages = await collectCachedPackageVersions(cacheDir);
  const installedVersions = await readInstalledPackageVersions(runtimeDir);
  const packages = [...cachedPackages.entries()]
    .map(([name, versions]) => ({
      name,
      version: pickPackageVersion(versions, installedVersions.get(name)),
    }))
    .sort(compareCachedPackages);

  return { packages };
}

export function withCodeExecutionPackageCache(
  env: Record<string, string> = {},
) {
  return {
    ...env,
    ...getRuntimeEnvironment(),
    UV_CACHE_DIR: getCodeExecutionPackageCachePaths().uvCache,
  };
}

function quoteCommandArgument(value: string) {
  return `"${value.replace(/"/g, '\\"')}"`;
}

export async function warmCodeExecutionPackageCache(
  runtime: UVRuntime,
  dependencies: WarmupDependencies,
): Promise<boolean> {
  if (!runtime.installed || !runtime.path) {
    return false;
  }

  const paths = getCodeExecutionPackageCachePaths();
  await fs.promises.mkdir(paths.root, { recursive: true });
  await fs.promises.mkdir(paths.uvCache, { recursive: true });

  const runtimePython = runtime.pythonRuntime?.installed
    ? runtime.pythonRuntime.pythonPath
    : undefined;
  const python = runtimePython ?? PYTHON_RUNTIME_VERSION;
  const commonPackages = COMMON_CODE_EXECUTION_PACKAGES.join(' ');
  const commandEnv = withCodeExecutionPackageCache();
  const isOnline = net.isOnline();

  if (!runtimePython) {
    const createCommand = (offline: boolean) =>
      [
        quoteCommandArgument(runtime.path),
        'venv',
        quoteCommandArgument(paths.warmupVenv),
        '--clear',
        '--python',
        quoteCommandArgument(python),
        '--cache-dir',
        quoteCommandArgument(paths.uvCache),
        '--default-index',
        CODE_EXECUTION_PACKAGE_INDEX,
        ...(offline ? ['--offline'] : []),
      ].join(' ');
    let createResult = await dependencies.runCommand(createCommand(true), {
      env: commandEnv,
      timeout: CACHE_WARMUP_TIMEOUT_MS,
    });
    if (createResult.code !== 0 && isOnline) {
      createResult = await dependencies.runCommand(createCommand(false), {
        env: commandEnv,
        timeout: CACHE_WARMUP_TIMEOUT_MS,
      });
    }
    if (createResult.code !== 0) {
      dependencies.log('error', '[code-execution] package cache setup failed', {
        stage: 'venv',
        code: createResult.code,
        timedOut: createResult.timedOut,
        stderr: createResult.stderr,
      });
      return false;
    }
  }

  const installCommand = (offline: boolean) =>
    [
      quoteCommandArgument(runtime.path),
      'pip install',
      commonPackages,
      '--python',
      quoteCommandArgument(runtimePython ?? paths.warmupPython),
      '--cache-dir',
      quoteCommandArgument(paths.uvCache),
      '--default-index',
      CODE_EXECUTION_PACKAGE_INDEX,
      ...(offline ? ['--offline'] : []),
    ].join(' ');
  let installResult = await dependencies.runCommand(installCommand(true), {
    env: commandEnv,
    timeout: CACHE_WARMUP_TIMEOUT_MS,
  });
  if (installResult.code !== 0 && isOnline) {
    installResult = await dependencies.runCommand(installCommand(false), {
      env: commandEnv,
      timeout: CACHE_WARMUP_TIMEOUT_MS,
    });
  }

  if (installResult.code !== 0) {
    dependencies.log('error', '[code-execution] package cache warmup failed', {
      code: installResult.code,
      timedOut: installResult.timedOut,
      stderr: installResult.stderr,
    });
    return false;
  }

  dependencies.log('info', '[code-execution] package cache ready', {
    cacheDir: paths.uvCache,
    packages: COMMON_CODE_EXECUTION_PACKAGES,
  });
  return true;
}

let migrationPaused = false;

function rememberWarmupTarget(
  runtime: UVRuntime,
  dependencies: WarmupDependencies,
) {
  latestRuntime = runtime;
  latestDependencies = dependencies;
}

let runWarmup: () => Promise<boolean> = async () => false;

function queueWarmup(delay: number) {
  if (
    migrationPaused ||
    retryTimer ||
    warmupPromise ||
    cacheWarmed ||
    !latestRuntime ||
    !latestDependencies
  ) {
    return;
  }

  retryTimer = setTimeout(() => {
    retryTimer = undefined;
    if (!latestRuntime || !latestDependencies || cacheWarmed) return;
    runWarmup().catch((error) => {
      latestDependencies?.log(
        'error',
        '[code-execution] package cache warmup finalization failed',
        {
          message: error instanceof Error ? error.message : String(error),
        },
      );
    });
  }, delay);
  retryTimer.unref?.();
}

runWarmup = (): Promise<boolean> => {
  if (cacheWarmed) return Promise.resolve(true);
  if (warmupPromise) return warmupPromise;
  if (!latestRuntime?.path || !latestDependencies) {
    return Promise.resolve(false);
  }

  const runtime = latestRuntime;
  const dependencies = latestDependencies;
  warmupPromise = (async () => {
    try {
      cacheWarmed = await warmCodeExecutionPackageCache(runtime, dependencies);
      return cacheWarmed;
    } catch (error) {
      cacheWarmed = false;
      dependencies.log(
        'error',
        '[code-execution] package cache warmup failed',
        {
          message: error instanceof Error ? error.message : String(error),
        },
      );
      return false;
    } finally {
      warmupPromise = undefined;
      if (!cacheWarmed) {
        queueWarmup(CACHE_RETRY_DELAY_MS);
      }
    }
  })();
  return warmupPromise;
};

export function pausePackageCacheWarmup() {
  if (warmupPromise) throw new Error('RUNTIME_MIGRATION_BUSY');
  migrationPaused = true;
  if (retryTimer) clearTimeout(retryTimer);
  retryTimer = undefined;
  return () => {
    migrationPaused = false;
    queueWarmup(CACHE_RETRY_DELAY_MS);
  };
}

/**
 * Warm in the background so application startup is never blocked. Reuse the
 * persistent cache first even while offline, then retry periodically so a
 * later network connection can fill anything that is missing.
 */
export function scheduleCodeExecutionPackageCacheWarmup(
  runtime: UVRuntime | undefined,
  dependencies: WarmupDependencies,
) {
  if (!runtime?.installed || !runtime.path) return;
  rememberWarmupTarget(runtime, dependencies);
  queueWarmup(0);
}

/**
 * Download the common Python packages and wait until they are cached. UV
 * installation uses this so the runtime is marked ready only after the
 * offline dependency set is available.
 */
export async function ensureCodeExecutionPackageCache(
  runtime: UVRuntime | undefined,
  dependencies: WarmupDependencies,
) {
  if (!runtime?.path) return false;
  rememberWarmupTarget({ ...runtime, installed: true }, dependencies);
  if (cacheWarmed) return true;
  if (retryTimer) {
    clearTimeout(retryTimer);
    retryTimer = undefined;
  }
  if (migrationPaused) return false;
  return runWarmup();
}

export function resetCodeExecutionPackageCacheWarmupForTests() {
  if (retryTimer) clearTimeout(retryTimer);
  retryTimer = undefined;
  warmupPromise = undefined;
  cacheWarmed = false;
  migrationPaused = false;
  latestRuntime = undefined;
  latestDependencies = undefined;
}
