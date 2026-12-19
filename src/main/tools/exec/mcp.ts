import { ToolType } from '@/types/tool';
import { toolsManager } from '..';
import { loadMcpTools } from '../mcp/client-tools';
import {
  schemasOf,
  type ExecCallableTool,
  type ExecToolEntry,
} from './catalog';
import type { McpNamespace } from './declaration';

export interface ExecMcpGroup extends McpNamespace {
  tools: ExecToolEntry[];
}

export const isMcpToolId = (id: string) => id.startsWith(`${ToolType.MCP}:`);

const mcpIdentifier = (value: string) => value.replace(/[^a-zA-Z0-9_]/g, '_');

function serverInstructions(
  mcp: (typeof toolsManager.mcpClients)[number]['mcp'],
  server: string,
) {
  try {
    return mcp.getServerInstructions()[server]?.trim() || undefined;
  } catch {
    return undefined;
  }
}

/**
 * The agent's MCP tools (`mcp:<server>_<tool>` ids) from running servers, one
 * namespace `mcp__<server>` per server, called as `tools.mcp__<server>__<tool>`.
 */
export async function loadMcpToolGroups(
  toolIds: string[],
): Promise<ExecMcpGroup[]> {
  const wanted = new Set(
    toolIds.filter(isMcpToolId).map((id) => id.slice(ToolType.MCP.length + 1)),
  );
  if (!wanted.size) return [];
  const groups: ExecMcpGroup[] = [];
  const names = new Set<string>();
  const clients = toolsManager.mcpClients.filter(
    (client) => client.status === 'running',
  );
  for (const client of clients) {
    let { tools } = client;
    if (!tools) {
      try {
        // eslint-disable-next-line no-await-in-loop
        tools = await loadMcpTools(client);
      } catch {
        tools = undefined;
      }
    }
    const selected = Object.values(tools ?? {}).filter(
      (tool) => wanted.has(tool.id) && typeof tool.execute === 'function',
    );
    // eslint-disable-next-line no-continue
    if (!selected.length) continue;
    const server =
      selected[0].mcpMetadata?.serverName ?? selected[0].id.split('_')[0];
    const id = `mcp__${mcpIdentifier(server)}`;
    groups.push({
      id,
      description:
        serverInstructions(client.mcp, server) ??
        (selected[0].mcpMetadata?.serverInstructions?.trim() || undefined),
      tools: selected.map((mcpTool) => {
        const tool = mcpTool as unknown as ExecCallableTool;
        const toolName = tool.id.startsWith(`${server}_`)
          ? tool.id.slice(server.length + 1)
          : tool.id;
        let name = `${id}__${mcpIdentifier(toolName)}`;
        for (let n = 2; names.has(name); n += 1)
          name = `${id}__${mcpIdentifier(toolName)}_${n}`;
        names.add(name);
        return {
          name,
          description: tool.description ?? '',
          ...schemasOf(tool),
          textOutput: !tool.outputSchema,
          tool,
        };
      }),
    });
  }
  return groups.sort((a, b) => a.id.localeCompare(b.id));
}
