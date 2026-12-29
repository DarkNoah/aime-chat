/* eslint-disable import/first */
import fs from 'fs';
import os from 'os';
import path from 'path';

jest.mock('electron', () => ({
  app: {
    getPath: jest.fn(() => '/Users/test/Library/Application Support/aime-chat'),
  },
  net: {
    isOnline: jest.fn(() => true),
  },
}));

import {
  CODE_EXECUTION_PACKAGE_INDEX,
  CODE_EXECUTION_PACKAGE_GROUPS,
  COMMON_CODE_EXECUTION_PACKAGES,
  getCodeExecutionPackageCachePaths,
  getCodeExecutionPackageIndexOptions,
  warmCodeExecutionPackageCache,
  withCodeExecutionPackageCache,
  ensureCodeExecutionPackageCache,
  resetCodeExecutionPackageCacheWarmupForTests,
  readCodeExecutionPackageCache,
} from './python-package-cache';
import { net } from 'electron';

describe('CodeExecution Python package cache', () => {
  it('uses a persistent cache under the application runtime directory', () => {
    const paths = getCodeExecutionPackageCachePaths();

    expect(paths.uvCache).toBe(
      path.join(
        '/Users/test/Library/Application Support/aime-chat',
        '.runtime',
        'code-execution',
        'uv-cache',
      ),
    );
    expect(withCodeExecutionPackageCache({ CUSTOM_ENV: 'yes' })).toEqual({
      CUSTOM_ENV: 'yes',
      UV_CACHE_DIR: paths.uvCache,
    });
  });

  it('keeps the configured index when using the cache offline', () => {
    expect(getCodeExecutionPackageIndexOptions(false)).toBe(
      `--default-index ${CODE_EXECUTION_PACKAGE_INDEX}`,
    );
    expect(getCodeExecutionPackageIndexOptions(true)).toBe(
      `--default-index ${CODE_EXECUTION_PACKAGE_INDEX} --offline`,
    );
  });

  it('preloads office, data-processing, and productivity packages', () => {
    expect(CODE_EXECUTION_PACKAGE_GROUPS.runtime).toEqual(
      expect.arrayContaining(['pip', 'setuptools', 'wheel', 'mcp']),
    );
    expect(CODE_EXECUTION_PACKAGE_GROUPS.office).toEqual(
      expect.arrayContaining([
        'openpyxl',
        'python-docx',
        'python-pptx',
        'pypdf',
        'reportlab',
      ]),
    );
    expect(CODE_EXECUTION_PACKAGE_GROUPS.data).toEqual(
      expect.arrayContaining([
        'numpy',
        'pandas',
        'scipy',
        'scikit-learn',
        'pyarrow',
        'duckdb',
      ]),
    );
    expect(CODE_EXECUTION_PACKAGE_GROUPS.productivity).toEqual(
      expect.arrayContaining([
        'requests',
        'beautifulsoup4',
        'pillow',
        'pyyaml',
        'jieba',
      ]),
    );
    expect(COMMON_CODE_EXECUTION_PACKAGES).toEqual(
      expect.arrayContaining([
        'mcp',
        'openpyxl',
        'python-docx',
        'numpy',
        'pyarrow',
        'rapidfuzz',
      ]),
    );
  });

  it('installs cached packages into the application runtime while offline', async () => {
    const mkdirSpy = jest
      .spyOn(fs.promises, 'mkdir')
      .mockResolvedValue(undefined);
    (net.isOnline as jest.Mock).mockReturnValueOnce(false);
    const runCommand = jest.fn().mockResolvedValue({ code: 0 });

    await expect(
      warmCodeExecutionPackageCache(
        {
          status: 'installed',
          installed: true,
          path: '/runtime/uv',
          pythonRuntime: {
            installed: true,
            pythonPath: '/runtime/python-runtime/.venv/bin/python',
          },
        },
        {
          runCommand,
          log: jest.fn(),
        },
      ),
    ).resolves.toBe(true);
    expect(runCommand).toHaveBeenCalledTimes(1);
    expect(runCommand.mock.calls[0][0]).toContain('--offline');
    mkdirSpy.mockRestore();
  });

  it('warms the persistent application Python environment when available', async () => {
    const mkdirSpy = jest
      .spyOn(fs.promises, 'mkdir')
      .mockResolvedValue(undefined);
    const runCommand = jest.fn().mockResolvedValue({ code: 0 });
    const pythonPath = '/runtime/python-runtime/.venv/bin/python';

    await expect(
      warmCodeExecutionPackageCache(
        {
          status: 'installed',
          installed: true,
          path: '/runtime/uv',
          pythonRuntime: {
            installed: true,
            pythonPath,
          },
        },
        {
          runCommand,
          log: jest.fn(),
        },
      ),
    ).resolves.toBe(true);

    expect(runCommand).toHaveBeenCalledTimes(1);
    expect(runCommand.mock.calls[0][0]).toContain(`--python "${pythonPath}"`);
    expect(runCommand.mock.calls[0][0]).toContain('--offline');
    mkdirSpy.mockRestore();
  });

  it('downloads missing packages only after the offline cache misses', async () => {
    const mkdirSpy = jest
      .spyOn(fs.promises, 'mkdir')
      .mockResolvedValue(undefined);
    const runCommand = jest
      .fn()
      .mockResolvedValueOnce({ code: 1, stderr: 'not cached' })
      .mockResolvedValueOnce({ code: 0 });

    await expect(
      warmCodeExecutionPackageCache(
        {
          status: 'installed',
          installed: true,
          path: '/runtime/uv',
          pythonRuntime: {
            installed: true,
            pythonPath: '/runtime/python-runtime/.venv/bin/python',
          },
        },
        {
          runCommand,
          log: jest.fn(),
        },
      ),
    ).resolves.toBe(true);

    expect(runCommand).toHaveBeenCalledTimes(2);
    expect(runCommand.mock.calls[0][0]).toContain('--offline');
    expect(runCommand.mock.calls[1][0]).not.toContain('--offline');
    mkdirSpy.mockRestore();
  });

  it('does not reuse an incompatible application runtime for warmup', async () => {
    const mkdirSpy = jest
      .spyOn(fs.promises, 'mkdir')
      .mockResolvedValue(undefined);
    const runCommand = jest.fn().mockResolvedValue({ code: 0 });
    const stalePythonPath = '/runtime/python-3.10/.venv/bin/python';

    await expect(
      warmCodeExecutionPackageCache(
        {
          status: 'installed',
          installed: true,
          path: '/runtime/uv',
          pythonRuntime: {
            installed: false,
            pythonPath: stalePythonPath,
            pythonVersion: '3.10.18',
          },
        },
        {
          runCommand,
          log: jest.fn(),
        },
      ),
    ).resolves.toBe(true);

    expect(runCommand).toHaveBeenCalledTimes(2);
    expect(runCommand.mock.calls[0][0]).toContain('--clear --python "3.12"');
    expect(runCommand.mock.calls[0][0]).toContain('--offline');
    expect(runCommand.mock.calls[1][0]).not.toContain(stalePythonPath);
    expect(runCommand.mock.calls[1][0]).toContain(
      `--python "${getCodeExecutionPackageCachePaths().warmupPython}"`,
    );
    mkdirSpy.mockRestore();
  });
});

describe('ensureCodeExecutionPackageCache', () => {
  afterEach(() => {
    resetCodeExecutionPackageCacheWarmupForTests();
  });

  it('waits until common packages are cached', async () => {
    const mkdirSpy = jest
      .spyOn(fs.promises, 'mkdir')
      .mockResolvedValue(undefined);
    const runCommand = jest.fn().mockResolvedValue({ code: 0 });

    await expect(
      ensureCodeExecutionPackageCache(
        {
          status: 'installed',
          installed: true,
          path: '/runtime/uv',
          pythonRuntime: {
            installed: true,
            pythonPath: '/runtime/python-runtime/.venv/bin/python',
          },
        },
        {
          runCommand,
          log: jest.fn(),
        },
      ),
    ).resolves.toBe(true);

    expect(runCommand).toHaveBeenCalledTimes(1);
    expect(runCommand.mock.calls[0][0]).toContain('pip install');
    mkdirSpy.mockRestore();
  });

  it('reuses an in-flight warmup instead of starting a second download', async () => {
    const mkdirSpy = jest
      .spyOn(fs.promises, 'mkdir')
      .mockResolvedValue(undefined);
    let finishInstall: (result: { code: number }) => void = () => undefined;
    let markInstallStarted: () => void = () => undefined;
    const installStarted = new Promise<void>((resolve) => {
      markInstallStarted = resolve;
    });
    const runCommand = jest.fn(
      () =>
        new Promise<{ code: number }>((resolve) => {
          finishInstall = resolve;
          markInstallStarted();
        }),
    );
    const runtime = {
      status: 'installed' as const,
      installed: true,
      path: '/runtime/uv',
      pythonRuntime: {
        installed: true,
        pythonPath: '/runtime/python-runtime/.venv/bin/python',
      },
    };
    const dependencies = { runCommand, log: jest.fn() };

    const first = ensureCodeExecutionPackageCache(runtime, dependencies);
    const second = ensureCodeExecutionPackageCache(runtime, dependencies);
    await installStarted;
    expect(runCommand).toHaveBeenCalledTimes(1);

    finishInstall({ code: 0 });
    await expect(Promise.all([first, second])).resolves.toEqual([true, true]);
    mkdirSpy.mockRestore();
  });
});

describe('readCodeExecutionPackageCache', () => {
  it('lists cached packages and prefers versions installed in the managed runtime', async () => {
    const root = await fs.promises.mkdtemp(
      path.join(os.tmpdir(), 'aime-uv-cache-'),
    );
    const cacheDir = path.join(root, 'uv-cache');
    const runtimeDir = path.join(root, 'runtime');
    const numpyWheelDir = path.join(
      cacheDir,
      'wheels-v6',
      'index',
      'abc123',
      'numpy',
    );
    const jiebaSdistDir = path.join(
      cacheDir,
      'sdists-v9',
      'index',
      'abc123',
      'jieba',
    );
    const sitePackages = path.join(
      runtimeDir,
      'python-runtime',
      '.venv',
      process.platform === 'win32' ? 'Lib' : path.join('lib', 'python3.12'),
      'site-packages',
      'numpy-2.5.2.dist-info',
    );

    await fs.promises.mkdir(numpyWheelDir, { recursive: true });
    await fs.promises.mkdir(jiebaSdistDir, { recursive: true });
    await fs.promises.mkdir(sitePackages, { recursive: true });
    await fs.promises.writeFile(
      path.join(numpyWheelDir, '2.5.1-cp312-cp312-macosx_14_0_arm64.msgpack'),
      '',
    );
    await fs.promises.writeFile(
      path.join(numpyWheelDir, '2.5.4-cp312-cp312-macosx_14_0_arm64'),
      '',
    );
    await fs.promises.mkdir(path.join(jiebaSdistDir, '0.42.1'));
    await fs.promises.writeFile(
      path.join(sitePackages, 'METADATA'),
      'Name: numpy\nVersion: 2.5.2\n',
    );

    try {
      await expect(
        readCodeExecutionPackageCache(cacheDir, runtimeDir),
      ).resolves.toEqual({
        packages: [
          { name: 'numpy', version: '2.5.2' },
          { name: 'jieba', version: '0.42.1' },
        ],
      });
    } finally {
      await fs.promises.rm(root, { recursive: true, force: true });
    }
  });

  it('returns an empty list when the cache directory is missing', async () => {
    await expect(
      readCodeExecutionPackageCache(
        path.join(os.tmpdir(), 'missing-aime-uv-cache'),
        path.join(os.tmpdir(), 'missing-aime-runtime'),
      ),
    ).resolves.toEqual({ packages: [] });
  });
});
