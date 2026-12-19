/**
 * @jest-environment node
 */
import {
  execToolDescription,
  mcpNamespacePrompt,
  schemaType,
} from './declaration';

describe('exec declarations', () => {
  it('renders JSON Schema as TypeScript types', () => {
    expect(
      schemaType({
        type: 'object',
        properties: {
          repo: { type: 'string', description: 'owner/name' },
          state: { enum: ['open', 'closed'] },
          labels: { type: 'array', items: { $ref: '#/$defs/label' } },
          limit: { type: ['integer', 'null'] },
        },
        required: ['repo'],
        $defs: { label: { type: 'string' } },
      }),
    ).toBe(`{
    // owner/name
    repo: string;
    state?: "open" | "closed";
    labels?: Array<string>;
    limit?: number | null;
  }`);
  });

  it('declares a tool with its description', () => {
    expect(
      execToolDescription({
        name: 'mcp__github__get_issue',
        description: 'Get an issue.',
        inputSchema: {
          type: 'object',
          properties: { number: { type: 'number' } },
          required: ['number'],
        },
      }),
    ).toBe(`Get an issue.

exec tool declaration:
\`\`\`ts
declare const tools: {
  mcp__github__get_issue(args: {
    number: number;
  }): Promise<unknown>;
};
\`\`\``);
  });

  it('lists MCP namespaces with their summarized instructions', () => {
    const prefix = '描'.repeat(198);
    expect(
      mcpNamespacePrompt([
        { id: 'mcp__plain' },
        { id: 'mcp__wechat_mcp', description: '微信多账号消息服务。' },
        { id: 'mcp__exact', description: `${prefix}尾` },
        { id: 'mcp__long', description: `${prefix}超长` },
        { id: 'mcp__escaped', description: '  A\n  & <B>  ' },
      ]),
    ).toBe(
      [
        '<tools>',
        'Added deferred tool namespaces:',
        '- mcp__plain',
        '- mcp__wechat_mcp 微信多账号消息服务。',
        `- mcp__exact ${prefix}尾`,
        `- mcp__long ${prefix}…`,
        '- mcp__escaped A &amp; &lt;B&gt;',
        '</tools>',
      ].join('\n'),
    );
  });

  it('renders nothing without namespaces', () => {
    expect(mcpNamespacePrompt([])).toBe('');
  });
});
