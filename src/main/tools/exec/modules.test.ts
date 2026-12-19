/**
 * @jest-environment node
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createExecModules } from './modules';
import { runExec } from './runtime';

jest.mock('./browser', () => ({
  createExecBrowser: () => ({
    load: () =>
      `export const goto = (url) => globalThis.__execModuleCall('browser.goto', { url });`,
    dispatch: async (operation: string, input: unknown) => ({
      operation,
      input,
    }),
  }),
}));

describe('exec modules', () => {
  let workspace: string;

  beforeEach(async () => {
    workspace = await fs.mkdtemp(path.join(os.tmpdir(), 'exec-modules-'));
  });

  afterEach(async () => {
    await fs.rm(workspace, { recursive: true, force: true });
  });

  async function exec(code: string) {
    const output: unknown[] = [];
    const { signal } = new AbortController();
    await runExec({
      code,
      signal,
      deadline: Date.now() + 10_000,
      catalog: [],
      dispatch: async () => undefined,
      modules: createExecModules({ threadId: 't', workspace, signal }),
      emit: (_kind, value) => output.push(value),
    });
    return output;
  }

  it('reads and writes workspace files', async () => {
    const output = await exec(`
      import { writeFile, appendFile, readFile, readdir, stat, mkdir } from 'node:fs/promises';
      await mkdir('out', { recursive: true });
      await writeFile('out/a.txt', 'hello');
      await appendFile('out/a.txt', ' world');
      const info = await stat('out/a.txt');
      const entries = await readdir('out', { withFileTypes: true });
      text([await readFile('out/a.txt', 'utf8'), info.size, info.isFile(), entries[0].name, entries[0].isDirectory()]);
    `);
    expect(output).toEqual([['hello world', 11, true, 'a.txt', false]]);
    await expect(
      fs.readFile(path.join(workspace, 'out/a.txt'), 'utf8'),
    ).resolves.toBe('hello world');
  });

  it('reports missing files with their code', async () => {
    const output = await exec(`
      import fs from 'fs';
      try { await fs.promises.readFile('missing.txt', 'utf8'); } catch (error) { text(error.code); }
    `);
    expect(output).toEqual(['ENOENT']);
  });

  it('resolves paths against the workspace', async () => {
    const output = await exec(`
      import path from 'node:path';
      text([path.resolve('a', 'b'), path.join('a', '..', 'c'), path.basename('/x/y.txt', '.txt')]);
    `);
    expect(output).toEqual([[path.join(workspace, 'a', 'b'), 'c', 'y']]);
  });

  it('routes browser calls to the browser module', async () => {
    const output = await exec(`
      import * as browser from 'browser';
      text(await browser.goto('https://example.com'));
    `);
    expect(output).toEqual([
      { operation: 'goto', input: { url: 'https://example.com' } },
    ]);
  });
});
