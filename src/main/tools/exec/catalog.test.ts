/**
 * @jest-environment node
 */
import z from 'zod';
import { builtInToolEntries, identifier } from './catalog';
import { execToolDescription } from './declaration';
import { runExec } from './runtime';

const tool = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  description: `${id} tool`,
  inputSchema: z.object({ pattern: z.string().describe('Glob pattern') }),
  execute: async (input: { pattern: string }) => [`${id}:${input.pattern}`],
  ...extra,
});

describe('exec catalog', () => {
  it('normalizes tool names into identifiers', () => {
    expect(identifier('mcp__my-server__run.v2')).toBe('mcp__my_server__run_v2');
    expect(identifier('3d')).toBe('_3d');
  });

  it('lists the agent tools that scripts may call', () => {
    const entries = builtInToolEntries(
      {
        Glob: tool('Glob'),
        Exec: tool('Exec'),
        AskUserQuestion: tool('AskUserQuestion', {
          suspendSchema: z.object({}),
        }),
        Install: tool('Install', { requireApproval: true }),
        github_list: tool('github_list', {
          mcpMetadata: { serverName: 'github' },
        }),
        Hidden: { id: 'Hidden', description: 'no execute' },
      },
      'Exec',
    );
    expect(entries.map((entry) => entry.name)).toEqual([
      'Glob',
      'AskUserQuestion',
      'Install',
    ]);
    expect(entries[0].inputSchema).toMatchObject({
      type: 'object',
      properties: { pattern: { type: 'string', description: 'Glob pattern' } },
      required: ['pattern'],
    });
    expect(execToolDescription(entries[0])).toContain(
      '  Glob(args: {\n    // Glob pattern\n    pattern: string;\n  }): Promise<unknown>;',
    );
    expect(entries[1].tool.suspendSchema).toBeDefined();
    expect(entries[2].tool.requireApproval).toBe(true);
  });

  it('makes built-in tools callable from ALL_TOOLS', async () => {
    const entries = builtInToolEntries({ Glob: tool('Glob') }, 'Exec');
    const output: unknown[] = [];
    const { signal } = new AbortController();
    await runExec({
      code: `const [{ name }] = ALL_TOOLS; text([name, await tools[name]({ pattern: '*.ts' })]);`,
      signal,
      deadline: Date.now() + 10_000,
      catalog: entries.map((entry) => ({
        name: entry.name,
        description: execToolDescription(entry),
        inputSchema: entry.inputSchema,
      })),
      dispatch: async (name, input) =>
        entries.find((entry) => entry.name === name)!.tool.execute!(input),
      modules: {
        load: () => {
          throw new Error('no modules');
        },
        sync: () => undefined,
        dispatch: async () => undefined,
      },
      emit: (_kind, value) => output.push(value),
    });
    expect(output).toEqual([['Glob', ['Glob:*.ts']]]);
  });
});
