import { BaseManager } from '../../BaseManager';
import { Mastra } from '@mastra/core';
import {
  Agent as MastraAgent,
  AgentConfig,
  AgentInstructions,
  DynamicAgentInstructions,
} from '@mastra/core/agent';
import { Memory, MessageHistory } from '@mastra/memory';
import mastraManager from '../../mastra';
import { toolsManager } from '../../tools';
import { ToolType } from '@/types/tool';
import {
  Agent,
  AgentToolMode,
  AgentType,
  BuildAgentParams,
} from '@/types/agent';
import { providersManager } from '../../providers';
import { getStorage, getVectorStore } from '../../mastra/storage';
import { AgentChannel } from '@/types/ipc-channel';
import { channel } from '@/main/ipc/IpcController';
import { CodeAgent } from './code-agent';
import { Agents } from '@/entities/agents';
import { In, Repository } from 'typeorm';
import { BaseAgent } from './base-agent';
import { convertToInstructionContent } from '@/main/utils/convertToCoreMessages';
import { dbManager } from '@/main/db';
import { DefaultAgent } from './default-agent';
import { SubAgentInfo } from '@/types/task';
import { Explore } from './explore-agent';
import { Plan } from './plan-agent';
import { CultivationAgent } from './cultivation-agent';
import { stringify, parse as tomlParse } from 'smol-toml';
import { appManager } from '@/main/app';
import { getWorkspaceSkills } from '@/main/utils/skills';
import { isString } from '@/utils/is';
import { mcpNamespacePrompt } from '@/main/tools/exec/declaration';
import { loadMcpToolGroups, type ExecMcpGroup } from '@/main/tools/exec/mcp';
import { api } from '@/main/api/ApiController';
import {
  AGENT_TOOL_ID,
  EXEC_TOOL_ID,
  SKILL_TOOL_ID,
  agentToolMode,
  agentToolSource,
  resolveAgentTools,
  toToolSelection,
  type AgentToolSource,
  type EnabledToolCatalog,
} from './agent-tools';
import { renameBrowserSkillId } from '@/main/utils/rename-browser-skill';
import { formattingRules } from './formatting-rules';

/** Browser tools of earlier versions that saved agents may still list; the browser now lives in Exec. */
const LEGACY_BROWSER_TOOL_IDS = new Set(
  [
    'AgentBrowser',
    'BrowserToolkit',
    'BrowserOpen',
    'BrowserNavigate',
    'BrowserRead',
    'BrowserClick',
    'BrowserType',
    'BrowserHover',
    'BrowserScreenshot',
    'BrowserHandleDialog',
    'BrowserRunCode',
    'BrowserTabs',
  ].map((name) => `${ToolType.BUILD_IN}:${name}`),
);

const LEGACY_INTERACTIVE_HTML_TOOL_ID = `${ToolType.BUILD_IN}:InteractiveHtml`;
const INTELLIGENT_UI_TOOL_ID = `${ToolType.BUILD_IN}:IntelligentUI`;

const normalizeToolIds = (ids?: string[] | null) => [
  ...new Set(
    (ids ?? []).map((id) => {
      if (LEGACY_BROWSER_TOOL_IDS.has(id)) return EXEC_TOOL_ID;
      if (id === LEGACY_INTERACTIVE_HTML_TOOL_ID) return INTELLIGENT_UI_TOOL_ID;
      return renameBrowserSkillId(id);
    }),
  ),
];

const isSkillId = (id: string) => id.startsWith(`${ToolType.SKILL}:`);

type BuiltInAgent = BaseAgent & {
  classType: any;
};

const appendInstructionBlock = (
  instructions: DynamicAgentInstructions | AgentInstructions | undefined,
  block?: string,
): DynamicAgentInstructions | AgentInstructions | undefined => {
  if (!block?.trim()) {
    return instructions;
  }
  const instructionBlock = block.trim();

  const append = (value: any): AgentInstructions => {
    if (!value) {
      return instructionBlock;
    }
    if (isString(value)) {
      return `${value}\n\n${instructionBlock}`;
    }
    if (Array.isArray(value)) {
      const text = value
        .map((item) => {
          if (isString(item)) {
            return item;
          }
          if (item && typeof item === 'object' && 'content' in item) {
            return item.content;
          }
          return '';
        })
        .filter(Boolean)
        .join('\n');
      return text ? `${text}\n\n${instructionBlock}` : instructionBlock;
    }
    if (value && typeof value === 'object' && 'content' in value) {
      return `${value.content}\n\n${instructionBlock}`;
    }
    return instructionBlock;
  };

  if (typeof instructions === 'function') {
    return async (args: any) => append(await instructions(args));
  }

  return append(instructions);
};

class AgentManager extends BaseManager {
  mastra: Mastra;

  builtInAgents: BuiltInAgent[] = [];

  agentsRepository: Repository<Agents>;

  async init() {
    console.log('AgentManager initialized');
    this.agentsRepository = dbManager.dataSource.getRepository(Agents);
    this.mastra = mastraManager.mastra;
    await this.registerAgents();
  }

  async registerAgent(classType, params?: AgentConfig) {
    const parent = Object.getPrototypeOf(classType);
    const agent = new classType(params) as BaseAgent;

    let agentEntity = await this.agentsRepository.findOne({
      where: { id: agent.id },
    });

    if (!agentEntity) {
      agentEntity = new Agents(agent.id, AgentType.BUILD_IN);
    }
    agentEntity.name = agent.name;
    agentEntity.isHidden = agent.isHidden;
    agentEntity.description = await agent.description;

    await this.agentsRepository.save(agentEntity);

    this.builtInAgents.push({
      ...agent,
      classType,
    } as BuiltInAgent);
    // this.mastra.addAgent(agent);
  }

  async registerAgents() {
    await this.registerAgent(DefaultAgent);
    await this.registerAgent(CodeAgent);
    await this.registerAgent(Explore);
    await this.registerAgent(Plan);
    await this.registerAgent(CultivationAgent);
  }

  async buildAgent(agentId?: string, params?: BuildAgentParams) {
    const _agentId = agentId ?? DefaultAgent.agentName;
    const agentEntity = await this.agentsRepository.findOne({
      where: { id: _agentId },
    });

    if (!agentEntity) {
      throw new Error('Agent not found');
    }
    const { instructions, requestContext } = params || {};
    const builtInAgent = this.builtInAgents.find((x) => x.id == _agentId);

    const {
      toolIds,
      tools: _tools,
      mcpGroups,
    } = params?.withoutTools
      ? { toolIds: [], tools: {}, mcpGroups: [] }
      : await this.buildAgentTools(agentEntity, params);
    requestContext?.set('tools', toolIds);

    const storage = getStorage();

    let _instructions = instructions ?? builtInAgent?.instructions ?? agentEntity.instructions;

    if (!requestContext?.get('isSubAgent')) {
      const additionalInstructions = requestContext?.get(
        'additionalInstructions',
      );
      if (additionalInstructions) {
        _instructions = appendInstructionBlock(
          _instructions,
          `
<system-reminder>
${additionalInstructions}
</system-reminder>`,
        );
      }

      const assistantSoul = requestContext?.get('assistantSoul');
      if (assistantSoul) {
        _instructions = appendInstructionBlock(
          _instructions,
          `
<assistant-soul>
${assistantSoul}
</assistant-soul>`,
        );
      }
    }

    if (mcpGroups.length > 0) {
      _instructions = appendInstructionBlock(
        _instructions,
        mcpNamespacePrompt(mcpGroups),
      );
    }

    // Title generation and other tool-less overrides supply their own prompt.
    if (!params?.withoutTools && !instructions) {
      _instructions = appendInstructionBlock(_instructions, formattingRules);
    }

    const agent = new MastraAgent({
      id: builtInAgent?.id ?? agentEntity.id,
      name: builtInAgent?.name ?? agentEntity.name,
      instructions: _instructions ?? `You are a helpful assistant.`,
      description: builtInAgent?.description ?? agentEntity.description,
      model: await providersManager.getLanguageModel(params?.modelId),
      memory: new Memory({
        storage: storage,
        options: {
          generateTitle: false,
          semanticRecall: false,
          workingMemory: {
            enabled: false,
          },
          lastMessages: false,
          observationalMemory: params?.observationalMemory ?? false,
        },
        vector: getVectorStore(),
      }),
      outputProcessors({ requestContext, mastra }) {
        return [
          new MessageHistory({
            storage: storage.stores.memory,
            // lastMessages: false,
          }),
        ];
      },
      tools: _tools,
      mastra: this.mastra,
      maxRetries: params?.maxRetries,
    });

    return agent;
  }

  private toolSource(agentEntity: Agents): AgentToolSource {
    const builtInAgent = this.builtInAgents.find(
      (x) => x.id === agentEntity.id,
    );
    return agentToolSource(
      { ...agentEntity, tools: normalizeToolIds(agentEntity.tools) },
      normalizeToolIds(builtInAgent?.tools),
    );
  }

  /** What the agent loads in inherit mode, as an editor selection. */
  private defaultTools(agentEntity: Agents, catalog: EnabledToolCatalog) {
    return toToolSelection(
      this.toolSource({ ...agentEntity, toolMode: AgentToolMode.INHERIT }),
      catalog,
    );
  }

  /**
   * The agent's tools under the global switches and its tool mode, plus
   * runtime additions. Exec only reaches what is built here: its `ALL_TOOLS`
   * are these tools and the resolved MCP tools.
   */
  private async buildAgentTools(
    agentEntity: Agents,
    params?: BuildAgentParams,
  ) {
    const catalog = await toolsManager.getEnabledToolCatalog();
    const resolved = resolveAgentTools(this.toolSource(agentEntity), catalog);
    const disabled = new Set(params?.disableTools ?? []);
    const enabledBuiltIn = new Set(catalog.builtIn.map((x) => x.id));
    const enabledMcp = new Set(catalog.mcp.flatMap((x) => x.toolIds));
    const extras = normalizeToolIds(params?.tools);

    const workspaceSkillIds: string[] =
      resolved.workspaceSkills || extras.some(isSkillId)
        ? (
            await getWorkspaceSkills(params?.requestContext?.get('workspace'))
          ).map((skill) => skill.id)
        : [];
    const skills = [
      ...new Set([
        ...resolved.skills,
        ...extras.filter(
          (id) => catalog.skills.includes(id) || workspaceSkillIds.includes(id),
        ),
      ]),
    ].filter((id) => !disabled.has(id));
    const mcpToolIds = [
      ...new Set([
        ...resolved.mcp,
        ...extras.filter((id) => enabledMcp.has(id)),
      ]),
    ].filter((id) => !disabled.has(id));

    const builtInAgent = this.builtInAgents.find(
      (x) => x.id === agentEntity.id,
    );
    const subAgentsInfo = await this.getSubAgentsInfo(
      [
        ...new Set([
          ...(builtInAgent?.subAgents ?? []),
          ...(agentEntity.subAgents ?? []),
        ]),
      ],
      catalog,
    );

    const builtIn = [
      ...new Set([
        ...resolved.builtIn,
        ...extras.filter((id) => enabledBuiltIn.has(id)),
      ]),
    ];
    if (
      skills.length > 0 ||
      (resolved.workspaceSkills && workspaceSkillIds.length > 0)
    ) {
      builtIn.push(SKILL_TOOL_ID);
    }
    if (subAgentsInfo.length > 0) builtIn.push(AGENT_TOOL_ID);
    const toolIds = builtIn.filter(
      (id) => enabledBuiltIn.has(id) && !disabled.has(id),
    );

    // With Exec, MCP tools are called from Exec scripts and listed at the end of the instructions.
    const viaExec = toolIds.includes(EXEC_TOOL_ID);
    const mcpGroups: ExecMcpGroup[] = viaExec
      ? await loadMcpToolGroups(mcpToolIds)
      : [];
    const toolset: { tools?: Record<string, any> } = {};
    toolset.tools = await toolsManager.buildTools(
      viaExec ? toolIds : [...toolIds, ...mcpToolIds],
      {
        [SKILL_TOOL_ID]: { skills, workspaceSkills: resolved.workspaceSkills },
        [AGENT_TOOL_ID]: { subAgents: subAgentsInfo },
        [EXEC_TOOL_ID]: { mcpToolIds, getTools: () => toolset.tools },
      },
      { requireApproval: false },
    );

    const offeredSkills = toolIds.includes(SKILL_TOOL_ID)
      ? [
          ...new Set([
            ...skills,
            ...(resolved.workspaceSkills ? workspaceSkillIds : []),
          ]),
        ]
      : [];
    return {
      toolIds: [...toolIds, ...mcpToolIds, ...offeredSkills],
      tools: toolset.tools,
      mcpGroups,
    };
  }

  private async getSubAgentsInfo(
    ids: string[],
    catalog: EnabledToolCatalog,
  ): Promise<SubAgentInfo[]> {
    if (ids.length === 0) return [];
    const agentEntities = await this.agentsRepository.find({
      where: { id: In(ids), isActive: true },
    });
    return agentEntities.map((agentEntity) => {
      const source = this.toolSource(agentEntity);
      return {
        id: agentEntity.id,
        name: agentEntity.name,
        description: agentEntity.description,
        tools:
          source.mode === 'inherit'
            ? ['All tools']
            : resolveAgentTools(source, catalog).builtIn,
      };
    });
  }
  @api({
    method: 'get',
    path: '/api/agents/get-agent',
    args: (req: any) => [req.query.id as string],
  })
  @channel(AgentChannel.GetAgent)
  public async getAgent(id: string): Promise<Agent> {
    let agentEntity = await this.agentsRepository.findOne({
      where: { id: id },
    });
    const appInfo = await appManager.getInfo();
    if (!agentEntity) {
      throw new Error('Agent not found');
    }
    const builtInAgent = this.builtInAgents.find((x) => x.id == agentEntity.id);
    return {
      ...agentEntity,
      isVisible: builtInAgent?.isVisible ?? true,
      instructions: await convertToInstructionContent(
        builtInAgent?.instructions ?? agentEntity.instructions,
      ),
      toolMode: agentToolMode(agentEntity),
      tools: normalizeToolIds(agentEntity.tools),
      defaultTools: this.defaultTools(
        agentEntity,
        await toolsManager.getEnabledToolCatalog(),
      ),
      subAgents: [
        ...new Set([
          ...(builtInAgent?.subAgents ?? []),
          ...(agentEntity.subAgents ?? []),
        ]),
      ],
    };
  }



  @channel(AgentChannel.GetList)
  public async getList(): Promise<Agent[]> {
    const agentEntities = await this.agentsRepository.find();
    return agentEntities.map((agentEntity) => {
      const builtInAgent = this.builtInAgents.find(
        (x) => x.id == agentEntity.id,
      );
      return {
        id: agentEntity.id,
        name: agentEntity.name,
        description: agentEntity.description,
        tags: agentEntity.tags,
        isActive: agentEntity.isActive,
        type: agentEntity.type,
        toolMode: agentToolMode(agentEntity),
        tools: normalizeToolIds(agentEntity.tools),
        subAgents: [
          ...new Set([
            ...(builtInAgent?.subAgents ?? []),
            ...(agentEntity.subAgents ?? []),
          ]),
        ],
        isHidden: agentEntity.isHidden,
        isVisible: builtInAgent?.isVisible ?? true,
      };
    });
  }

  @api({
    method: 'post',
    path: '/api/agents/save-agent',
  })
  @channel(AgentChannel.SaveAgent)
  public async saveAgent(agent: Agent): Promise<Agent> {
    let agentEntity;
    if (agent.id) {
      agentEntity = await this.agentsRepository.findOne({
        where: { id: agent.id },
      });
      if (!agentEntity) {
        agentEntity = new Agents(agent.id, AgentType.CUSTOM);
      }
    } else {
      agentEntity = new Agents(agent.id, AgentType.CUSTOM);
    }
    const patch: Agent = { ...agent };
    delete patch.defaultTools;
    if (agent.toolMode !== undefined) {
      patch.toolMode =
        agent.toolMode === AgentToolMode.CUSTOM
          ? AgentToolMode.CUSTOM
          : AgentToolMode.INHERIT;
    }
    if (agent.tools !== undefined) {
      patch.tools = normalizeToolIds(agent.tools).filter(
        (id) =>
          !id.startsWith(`${ToolType.BUILD_IN}:`) ||
          toolsManager.isBuiltInTool(id),
      );
    } else if (
      patch.toolMode === AgentToolMode.CUSTOM &&
      agentToolMode(agentEntity) !== AgentToolMode.CUSTOM
    ) {
      patch.tools = this.defaultTools(
        agentEntity,
        await toolsManager.getEnabledToolCatalog(),
      );
    }
    return await this.agentsRepository.save({ ...agentEntity, ...patch });
  }

  @api({
    method: 'get',
    path: '/api/agents/available-agents'
  })
  @channel(AgentChannel.GetAvailableAgents)
  public async getAvailableAgents(): Promise<Agent[]> {
    const agentEntities = await this.agentsRepository.find({
      where: { isActive: true },
    });
    return agentEntities.map((agentEntity) => {
      const builtInAgent = this.builtInAgents.find(
        (x) => x.id == agentEntity.id,
      );
      return {
        ...agentEntity,
        toolMode: agentToolMode(agentEntity),
        tools: normalizeToolIds(agentEntity.tools),
        subAgents: [
          ...new Set([
            ...(builtInAgent?.subAgents ?? []),
            ...(agentEntity.subAgents ?? []),
          ]),
        ],
      };
    });
  }

  @channel(AgentChannel.DeleteAgent)
  public async deleteAgent(id: string): Promise<void> {
    const agentEntity = await this.agentsRepository.findOne({
      where: { id: id },
    });
    if (!agentEntity) {
      throw new Error('Agent not found');
    }
    if (agentEntity.type !== AgentType.CUSTOM) {
      throw new Error('Only custom agents can be deleted');
    }
    await this.agentsRepository.delete(id);
  }

  @channel(AgentChannel.GetAgentConfig)
  public async getAgentConfig(id: string): Promise<string> {
    const agent = await this.getAgent(id);

    const mcps = (await toolsManager.getList({ type: ToolType.MCP }))[
      ToolType.MCP
    ];
    const mcpServers = {};
    const tools = [];
    const customTools =
      agent.toolMode === AgentToolMode.CUSTOM ? agent.tools : [];
    for (const tool of customTools) {
      if (tool.startsWith(`${ToolType.MCP}:`)) {
        const mcp = mcps.find(
          (x) => x.id === tool || tool.startsWith(`${ToolType.MCP}:${x.name}_`),
        );
        if (mcp) {
          const [key, value] = Object.entries(
            await toolsManager.getMcp(mcp.id),
          )[0];
          mcpServers[key] = value;
          // Server ids are local, so whole servers are exported by name.
          tools.push(
            mcp.id === tool ? { id: tool, mcpServer: key } : { id: tool },
          );
        }
      } else if (isSkillId(tool)) {
        const skill = await toolsManager.getTool(tool);
        if (skill?.source) {
          tools.push({
            id: skill.id,
            source: skill.source,
          });
        }
      } else {
        tools.push({
          id: tool,
        });
      }
    }
    const tomlString = stringify({
      id: agent.id,
      name: agent.name,
      description: agent.description,
      instructions: agent.instructions,
      toolMode: agent.toolMode,
      tools: tools,
      subAgents: agent.subAgents,
      suggestions: agent.suggestions,
      tags: agent.tags,
      greeting: agent.greeting,
      mcpServers: mcpServers,
    });
    return tomlString;
  }
  @channel(AgentChannel.ImportAgent)
  public async importAgent(content: string): Promise<Agent> {
    const data = tomlParse(content);
    let agentEntity = await this.agentsRepository.findOne({
      where: { id: data.id as string },
    });
    if (agentEntity) {
      throw new Error('Agent already exists');
    }

    const mcpServers = (data.mcpServers as Record<string, any>) || {};
    const installedMcps = (await toolsManager.getList({ type: ToolType.MCP }))[
      ToolType.MCP
    ];
    const missingMcpServers = Object.entries(mcpServers).filter(
      ([key]) => !installedMcps.some((x) => x.name === key),
    );
    for (const [key, value] of missingMcpServers) {
      // eslint-disable-next-line no-await-in-loop
      await toolsManager.saveMCPServer(
        undefined,
        JSON.stringify({ mcpServers: { [key]: value } }),
      );
    }
    const mcps = (await toolsManager.getList({ type: ToolType.MCP }))[
      ToolType.MCP
    ];

    const tools = [];
    for (const tool of (data.tools as any[]) ?? []) {
      const { id, source, mcpServer } = tool as {
        id: string;
        source?: string;
        mcpServer?: string;
      };
      if (isSkillId(id) && source) {
        const skill = await toolsManager.importSkills({
          repo_or_url: source,
          files: [],
          isActive: true,
        });
        if (skill.success) {
          tools.push(id);
        } else {
          throw new Error(skill.error);
        }
      } else if (mcpServer) {
        const mcp = mcps.find((x) => x.name === mcpServer);
        if (mcp) tools.push(mcp.id);
      } else {
        tools.push(id);
      }
    }

    agentEntity = new Agents(data.id as string, AgentType.CUSTOM);
    agentEntity.name = data.name as string;
    agentEntity.description = data.description as string;
    agentEntity.instructions = data.instructions as string;
    agentEntity.toolMode = agentToolMode({
      toolMode: data.toolMode as string,
      tools,
    });
    agentEntity.tools = tools as string[];
    agentEntity.subAgents = data.subAgents as string[];
    agentEntity.suggestions = data.suggestions as string[];
    agentEntity.tags = data.tags as string[];
    agentEntity.greeting = data.greeting as string;
    agentEntity.isActive = true;
    await this.agentsRepository.save(agentEntity);

    return agentEntity;
  }

  @channel(AgentChannel.GetDefaultAgent)
  public async getDefaultAgent(): Promise<Agent> {
    const appInfo = await appManager.getInfo();
    const defaultAgent = appInfo.defaultAgent;
    return await this.getAgent(defaultAgent);
  }
}

export const agentManager = new AgentManager();
