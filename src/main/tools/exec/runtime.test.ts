/**
 * @jest-environment node
 */
import { runExec, type ExecModules, type RunExecOptions } from './runtime';

const noModules: ExecModules = {
  load: (name) => {
    throw new Error(`Unsupported exec import: ${name}`);
  },
  sync: () => undefined,
  dispatch: async () => undefined,
};

async function exec(code: string, options: Partial<RunExecOptions> = {}) {
  const output: { kind: string; value: unknown }[] = [];
  await runExec({
    code,
    signal: new AbortController().signal,
    deadline: Date.now() + 10_000,
    catalog: [],
    dispatch: async () => undefined,
    modules: noModules,
    emit: (kind, value) => output.push({ kind, value }),
    ...options,
  });
  return output;
}

describe('exec runtime', () => {
  it('emits text and images explicitly', async () => {
    await expect(
      exec(
        `text('hello'); text({ a: 1 }); image('data:image/png;base64,AAAA'); 42;`,
      ),
    ).resolves.toEqual([
      { kind: 'text', value: 'hello' },
      { kind: 'text', value: { a: 1 } },
      { kind: 'image', value: 'data:image/png;base64,AAAA' },
    ]);
  });

  it('supports top-level await and return', async () => {
    await expect(
      exec(
        `const v = await Promise.resolve(2); if (v === 2) return; text('unreachable');`,
      ),
    ).resolves.toEqual([]);
  });

  it('dispatches catalog tools concurrently and exposes ALL_TOOLS', async () => {
    const calls: unknown[] = [];
    const output = await exec(
      `const [a, b] = await Promise.all([tools.add({ a: 1, b: 2 }), tools.add({ a: 3, b: 4 })]);
       text([a, b, ALL_TOOLS.map((t) => t.name), tools.add.inputSchema.type]);`,
      {
        catalog: [
          { name: 'add', description: 'Adds', inputSchema: { type: 'object' } },
        ],
        dispatch: async (name, input) => {
          calls.push([name, input]);
          const { a, b } = input as { a: number; b: number };
          return a + b;
        },
      },
    );
    expect(output).toEqual([
      { kind: 'text', value: [3, 7, ['add'], 'object'] },
    ]);
    expect(calls).toHaveLength(2);
  });

  it('rejects host errors into guest errors with their code', async () => {
    const output = await exec(
      `try { await tools.fail({}); } catch (error) { text([error.message, error.code]); }`,
      {
        catalog: [{ name: 'fail', description: '' }],
        dispatch: async () => {
          throw Object.assign(new Error('missing file'), { code: 'ENOENT' });
        },
      },
    );
    expect(output).toEqual([
      { kind: 'text', value: ['missing file', 'ENOENT'] },
    ]);
  });

  it('reports uncaught guest errors', async () => {
    await expect(exec(`throw new TypeError('boom');`)).rejects.toThrow(
      'TypeError: boom',
    );
  });

  it('loads host modules and routes their calls', async () => {
    const dispatched: unknown[] = [];
    const output = await exec(
      `import { ping } from 'demo';
       const lazy = await import('demo');
       text([await ping(1), await lazy.ping(2)]);`,
      {
        modules: {
          ...noModules,
          load: (name) => {
            if (name !== 'demo')
              throw new Error(`Unsupported exec import: ${name}`);
            return `export const ping = (n) => globalThis.__execModuleCall('demo.ping', { n });`;
          },
          dispatch: async (operation, input) => {
            dispatched.push(operation);
            return (input as { n: number }).n * 10;
          },
        },
      },
    );
    expect(output).toEqual([{ kind: 'text', value: [10, 20] }]);
    expect(dispatched).toEqual(['demo.ping', 'demo.ping']);
  });

  it('fails on unsupported imports', async () => {
    await expect(
      exec(`import fs from 'child_process'; text(1);`),
    ).rejects.toThrow(/child_process/);
  });

  it('keeps function source for page evaluation', async () => {
    await expect(exec(`text(String((a) => a + 1));`)).resolves.toEqual([
      { kind: 'text', value: '(a) => a + 1' },
    ]);
  });

  it('interrupts runaway synchronous code', async () => {
    await expect(exec(`for (;;) {}`)).rejects.toThrow(/interrupted|CPU/i);
  });

  it('detects promises that can never settle', async () => {
    await expect(exec(`await new Promise(() => {});`)).rejects.toThrow(
      'cannot settle',
    );
  });

  const slow = () =>
    new Promise((resolve) => {
      setTimeout(resolve, 5000).unref();
    });

  it('stops waiting when aborted', async () => {
    const controller = new AbortController();
    const run = exec(`await tools.slow({}); text('done');`, {
      signal: controller.signal,
      catalog: [{ name: 'slow', description: '' }],
      dispatch: slow,
    });
    setTimeout(() => controller.abort(new Error('stopped')), 50);
    await expect(run).rejects.toThrow('stopped');
  });

  it('enforces the deadline', async () => {
    await expect(
      exec(`await tools.slow({});`, {
        deadline: Date.now() + 100,
        catalog: [{ name: 'slow', description: '' }],
        dispatch: slow,
      }),
    ).rejects.toThrow('timed out');
  });
});
