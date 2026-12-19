import { AgentToolMode, AgentType } from '@/types/agent';
import { ToolType } from '@/types/tool';

export const SKILL_TOOL_ID = `${ToolType.BUILD_IN}:Skill`;
export const AGENT_TOOL_ID = `${ToolType.BUILD_IN}:Agent`;
export const EXEC_TOOL_ID = `${ToolType.BUILD_IN}:Exec`;

/** Added by buildAgent only when the agent has skills or sub-agents to offer. */
const MANAGED_TOOL_IDS = new Set([SKILL_TOOL_ID, AGENT_TOOL_ID]);

/** Everything that is globally enabled right now. */
export interface EnabledToolCatalog {
  builtIn: {
    /** Callable id, e.g. `build-in:Read`. */
    id: string;
    /** Set for toolkit members, e.g. `build-in:FileSystem`. */
    toolkitId?: string;
    isHidden?: boolean;
  }[];
  /** Running MCP servers with their tool ids (`mcp:<server>_<tool>`). */
  mcp: { id: string; toolIds: string[] }[];
  skills: string[];
}

export type AgentToolSource =
  /** Every globally enabled item. */
  | { mode: 'inherit' }
  /** A built-in agent's preset: its built-in tools, plus all MCP with Exec and all skills with Skill. */
  | { mode: 'preset'; tools: string[] }
  /** Only the listed tools, toolkits, MCP servers and skills. */
  | { mode: 'custom'; tools: string[] };

export interface ResolvedAgentTools {
  builtIn: string[];
  mcp: string[];
  skills: string[];
  /** Whether skills found in the thread workspace may be offered too. */
  workspaceSkills: boolean;
}

export function agentToolMode(agent: {
  type?: string;
  toolMode?: string;
  tools?: string[];
}): AgentToolMode {
  if (
    agent.toolMode === AgentToolMode.CUSTOM ||
    agent.toolMode === AgentToolMode.INHERIT
  ) {
    return agent.toolMode;
  }
  // Agents saved before modes existed kept their explicit tool selection.
  return agent.type !== AgentType.BUILD_IN && agent.tools?.length
    ? AgentToolMode.CUSTOM
    : AgentToolMode.INHERIT;
}

export function agentToolSource(
  agent: { type?: string; toolMode?: string; tools?: string[] },
  preset?: string[],
): AgentToolSource {
  if (agentToolMode(agent) === AgentToolMode.CUSTOM) {
    return { mode: 'custom', tools: agent.tools ?? [] };
  }
  return preset?.length
    ? { mode: 'preset', tools: preset }
    : { mode: 'inherit' };
}

function includesWholeServer(source: AgentToolSource, serverId: string) {
  if (source.mode === 'inherit') return true;
  if (source.mode === 'preset') return source.tools.includes(EXEC_TOOL_ID);
  return source.tools.includes(serverId);
}

export function resolveAgentTools(
  source: AgentToolSource,
  catalog: EnabledToolCatalog,
): ResolvedAgentTools {
  const selected =
    source.mode === 'inherit' ? undefined : new Set(source.tools);
  const allSkills =
    !selected || (source.mode === 'preset' && selected.has(SKILL_TOOL_ID));

  return {
    builtIn: catalog.builtIn
      .filter(({ id, toolkitId, isHidden }) => {
        if (MANAGED_TOOL_IDS.has(id)) return false;
        if (!selected) return !isHidden;
        // Hidden tools are only loaded when listed by their own id.
        return (
          selected.has(id) ||
          (!isHidden && toolkitId !== undefined && selected.has(toolkitId))
        );
      })
      .map(({ id }) => id),
    mcp: catalog.mcp.flatMap(({ id, toolIds }) =>
      includesWholeServer(source, id)
        ? toolIds
        : toolIds.filter((toolId) => selected.has(toolId)),
    ),
    skills: catalog.skills.filter((id) => allSkills || selected.has(id)),
    workspaceSkills: source.mode !== 'preset' || selected.has(SKILL_TOOL_ID),
  };
}

/**
 * The selection that loads the same items as `source`, at the granularity the
 * agent editor toggles: whole toolkits and MCP servers where fully included.
 */
export function toToolSelection(
  source: AgentToolSource,
  catalog: EnabledToolCatalog,
): string[] {
  const resolved = resolveAgentTools(source, catalog);
  const builtIn = new Set(resolved.builtIn);
  const selection: string[] = [];
  const toolkits = new Map<string, typeof catalog.builtIn>();
  for (const tool of catalog.builtIn) {
    if (tool.toolkitId) {
      toolkits.set(tool.toolkitId, [
        ...(toolkits.get(tool.toolkitId) ?? []),
        tool,
      ]);
    } else if (builtIn.has(tool.id)) {
      selection.push(tool.id);
    }
  }
  for (const [toolkitId, members] of toolkits) {
    const visible = members.filter((member) => !member.isHidden);
    const whole =
      visible.length > 0 && visible.every((member) => builtIn.has(member.id));
    if (whole) selection.push(toolkitId);
    for (const member of members) {
      if (builtIn.has(member.id) && (!whole || member.isHidden)) {
        selection.push(member.id);
      }
    }
  }

  const mcp = new Set(resolved.mcp);
  for (const server of catalog.mcp) {
    if (includesWholeServer(source, server.id)) {
      selection.push(server.id);
    } else {
      selection.push(...server.toolIds.filter((id) => mcp.has(id)));
    }
  }
  return [...selection, ...resolved.skills];
}
