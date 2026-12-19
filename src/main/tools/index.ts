import { ToolChannel } from '@/types/ipc-channel';
import { BaseManager } from '../BaseManager';
import { channel } from '../ipc/IpcController';
import mastraManager from '../mastra';
import { Agent as MastraAgent } from '@mastra/core/agent';
import { MastraMCPServerDefinition, MCPClient } from '@mastra/mcp';
import { appManager } from '../app';
import {
  CreateMcp,
  InstallMcpBundleInput,
  InstallMcpBundleResult,
  McpBundlePreview,
  McpClientStatus,
  McpEvent,
} from '@/types/mcp';
import { nanoid } from '@/utils/nanoid';
import fs from 'fs';
import path from 'path';
import { app } from 'electron';
import { Tools } from '@/entities/tools';
import { Agents } from '@/entities/agents';
import { dbManager } from '../db';
import { In, IsNull, Not, Repository } from 'typeorm';
import { AvailableTool, Tool, ToolEvent, ToolType } from '@/types/tool';
import { zodToJsonSchema } from 'zod-to-json-schema';
import BaseTool from './base-tool';
import { registerToolDisplayDescription } from './display-description-registry';
import { StreamTest } from './test/stream-test';
import { FileSystem } from './file-system';
import BaseToolkit from './base-toolkit';
import { createTool } from '@mastra/core/tools';
import { AskUserQuestion } from './common/ask-user-question';
import { NodejsExecute } from './code/nodejs-execute';
import { Skill, skillManager } from './common/skill';
import { BashToolkit } from './file-system/bash';
import { WebSearch } from './web/web-search';
import { RemoveBackground } from './image/rmbg';
import {
  McpServer,
  ResourceTemplate,
} from '@modelcontextprotocol/sdk/server/mcp.js';
import { z, ZodSchema } from 'zod';
import { isArray, isObject, isString, isUrl } from '@/utils/is';
import { CodeExecution } from './code/code-execution';
import ExpenseManagementToolkit from './test/expense_management';
import { Vision } from './vision/vision';
import MemoryToolkit from './memory/memory';
import { mcpBundleManager } from './mcp-bundle';
import TodoToolkit from './common/task';
import { WebFetch } from './web/web-fetch';
import { Extract } from './work/extract';
import { GenerateVideo } from './video/generate-video';
import { Generate3D } from './3d/generate-3d';
import { GenerateImage } from './image/generate-image';
import { EditImage } from './image/edit-image';
import { Translation } from './work/translation';
import { AudioToolkit } from './audio';
import { runCommand } from '../utils/shell';
import os from 'os';
import mime from 'mime';
import matter from 'gray-matter';
import { LibSQLToolkit } from './database/libsql';
import { Message } from './common/message';
import { ImageToolkit } from './image';
import { Exec } from './exec';
import { PlaywrightTest } from './test/playwright-test';
import { KnowledgeBaseToolkit } from './knowledge-base';
import { CronsToolkit } from './crons';
import ChatHistoryToolkit from './chat-history';
import { Agent } from './common/agent';
import { RequestContext } from '@mastra/core/request-context';
import { ChatRequestContext } from '@/types/chat';
import { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { Done } from './common/done';
import { AimeChatCli } from './cli';
import { api } from '../api/ApiController';
import { GoalToolkit } from './common/goal';
import { providersManager } from '../providers';
import { CreatePlan } from './common/create-plan';
import { readSkillPackageMetadata } from '../utils/skill-metadata';
import { IntelligentUI } from './common/intelligent-ui';
import {
  getSkillGroupDirName,
  hasHiddenPathSegment,
  isSamePathOrInside,
} from './skill-path';
import {
  copyDirectoryWithoutGit,
  discoverSkillDirectories,
  pruneEmptySkillParents,
  writeSkillProject,
} from '../utils/skill-discovery';
import {
  getGitHubProjectSavePath,
  getGitHubSkillSavePath,
  getInstalledSkillFolderName,
  parseGitHubSkillSource,
  skillManifestRelativePath,
} from '../utils/github-skills';
import { getWorkspaceSkills } from '../utils/skills';
import {
  BROWSER_SKILL_ID,
  BROWSER_SKILL_NAME,
  LEGACY_BROWSER_SKILL_ID,
  LEGACY_BROWSER_SKILL_NAME,
  renameBrowserSkillIds,
  renameInstalledBrowserSkill,
} from '../utils/rename-browser-skill';
import { projectManager } from '../project';
import {
  combineAbortSignals,
  getPtcExecutionAbortSignal,
} from './code/ptc-execution-abort';
import { loadMcpTools, type McpClientState } from './mcp/client-tools';
import { appLog } from '../app/logger';
import type { EnabledToolCatalog } from '../mastra/agents/agent-tools';

interface BuiltInToolContext {
  tool: BaseTool;
  abortController: AbortController;
}

type BuiltInTool = Omit<BaseTool & BaseToolkit, 'id'> & {
  classType: any;
  id: `${ToolType.BUILD_IN}:${string}`;
};

class ToolsManager extends BaseManager {
  mcpClients: McpClientState[];

  builtInTools: BuiltInTool[] = [];

  /** Hidden toolkit members; `createTool` does not keep the flag. */
  hiddenToolIds = new Set<string>();

  builtInToolContexts: BuiltInToolContext[] = [];

  toolsRepository: Repository<Tools>;

  mcpServer: McpServer;

  constructor() {
    super();
  }

  pushMcpClient(id: string) { }

  async sendMcpClientUpdatedEvent(
    id: string,
    status: McpClientStatus,
    error?: Error,
  ) {
    if (status === 'error' && error) {
      appLog.write('error', '[mcp] client failed', {
        id,
        message: error.message,
      });
    }
    await appManager.sendEvent(McpEvent.McpClientUpdated, {
      id,
      status,
      error,
    });
  }

  async registerBuiltInTool(classType, params?: any) {
    const parent = Object.getPrototypeOf(classType);
    let tool: BaseTool | BaseToolkit;
    let isToolkit;
    if (parent.toolName == BaseTool.toolName) {
      tool = new classType(params) as BaseTool;
      isToolkit = false;
    } else if (parent.toolName == BaseToolkit.toolName) {
      tool = new classType(params) as BaseToolkit;
      isToolkit = true;
    }
    let toolEntity = await this.toolsRepository.findOne({
      where: { id: `${ToolType.BUILD_IN}:${tool.id}` },
    });

    if (!toolEntity) {
      toolEntity = new Tools(
        `${ToolType.BUILD_IN}:${tool.id}`,
        tool.id,
        ToolType.BUILD_IN,
      );
      toolEntity.isActive = true;
      await this.toolsRepository.save(toolEntity);
    }

    if (!isToolkit) {
      const t = createTool(tool);
      registerToolDisplayDescription(
        (tool as BaseTool).id,
        (tool as BaseTool).displayDescription,
      );
      this.builtInTools.push({
        ...t,
        isHidden: tool.isHidden,
        isToolkit,
        classType,
        id: toolEntity.id,
      } as BuiltInTool);
    } else {
      const toolkit = tool as BaseToolkit;
      const tools = [];
      for (const tool of toolkit?.tools) {
        const t = createTool(tool);
        registerToolDisplayDescription(tool.id, tool.displayDescription);
        tools.push(t);

        let childToolEntity = await this.toolsRepository.findOne({
          where: { id: `${ToolType.BUILD_IN}:${tool.id}` },
        });

        if (!childToolEntity) {
          childToolEntity = new Tools(
            `${ToolType.BUILD_IN}:${tool.id}`,
            tool.id,
            ToolType.BUILD_IN,
          );
          childToolEntity.isActive = true;
        }
        childToolEntity.toolkitId = toolEntity.id;
        await this.toolsRepository.save(childToolEntity);
        if (tool.isHidden) this.hiddenToolIds.add(childToolEntity.id);
      }
      this.builtInTools.push({
        ...tool,
        isHidden: toolkit.isHidden,
        isToolkit,
        classType,
        tools: tools,
        id: toolEntity.id,
      } as BuiltInTool);
    }
  }

  async registerBuiltInTools() {
    // this.registerBuiltInTool(PythonExecute);
    // await this.registerBuiltInTool(NodejsExecute);
    await this.registerBuiltInTool(CodeExecution);
    await this.registerBuiltInTool(TodoToolkit);
    // await this.registerBuiltInTool(TodoWrite);
    await this.registerBuiltInTool(BashToolkit);
    await this.registerBuiltInTool(FileSystem);
    await this.registerBuiltInTool(AskUserQuestion);
    await this.registerBuiltInTool(Message);
    await this.registerBuiltInTool(WebSearch);
    await this.registerBuiltInTool(WebFetch);

    // await this.registerBuiltInTool(Vision);
    await this.registerBuiltInTool(ImageToolkit);
    await this.registerBuiltInTool(GenerateVideo);
    await this.registerBuiltInTool(Generate3D);

    await this.registerBuiltInTool(Exec);
    // await this.registerBuiltInTool(GenerateImage);
    // await this.registerBuiltInTool(EditImage);
    // await this.registerBuiltInTool(RemoveBackground);
    await this.registerBuiltInTool(Agent);
    await this.registerBuiltInTool(MemoryToolkit);
    await this.registerBuiltInTool(ChatHistoryToolkit);
    await this.registerBuiltInTool(Extract);
    await this.registerBuiltInTool(Translation);
    await this.registerBuiltInTool(AudioToolkit);
    await this.registerBuiltInTool(LibSQLToolkit);
    await this.registerBuiltInTool(KnowledgeBaseToolkit);
    await this.registerBuiltInTool(CronsToolkit);
    await this.registerBuiltInTool(GoalToolkit);
    await this.registerBuiltInTool(CreatePlan);
    await this.registerBuiltInTool(IntelligentUI);



    // await this.registerBuiltInTool(AimeChatCli);
    // await this.registerBuiltInTool(Done);
    if (!app.isPackaged) {
      await this.registerBuiltInTool(ExpenseManagementToolkit);
      await this.registerBuiltInTool(StreamTest);
      await this.registerBuiltInTool(PlaywrightTest);
    }

    await this.registerBuiltInTool(Skill);
    await this.refreshMcpServer();

    // cleanup old tools
    const oldTools = await this.toolsRepository.find({
      where: { type: ToolType.BUILD_IN },
    });
    for (const tool of oldTools) {
      let needDelete = true;
      if (tool.toolkitId) {
        const tools =
          this.builtInTools.find((x) => x.id === tool.toolkitId)?.tools ?? [];
        needDelete = !tools.find(
          (x) => x.id === tool.id.substring(ToolType.BUILD_IN.length + 1),
        );
      } else {
        needDelete = !this.builtInTools.find((x) => x.id === tool.id);
      }
      if (needDelete) await this.toolsRepository.delete(tool.id);
    }

    // this.registerBuiltInTool(
    //   new Skill({
    //     skills: skills.map((skill) => ({
    //       name: skill.name,
    //       description: skill.description,
    //       path: skill.path,
    //     })),
    //   }),
    // );
  }

  configToMastraMCPServerDefinition = (
    mcpConfig: CreateMcp,
  ): MastraMCPServerDefinition => {
    let servers: MastraMCPServerDefinition;
    if ('url' in mcpConfig) {
      servers = {
        url: new URL(mcpConfig.url),
        requestInit: {
          headers: mcpConfig.headers ?? {},
        },
        // fetch: async (url, init) => {
        //   return fetch(url, {
        //     ...init,
        //     body: init.body,
        //     headers: {
        //       ...(mcpConfig.headers ?? {}),
        //       Accept: 'application/json, text/event-stream',
        //     },
        //   });
        // },
      } as MastraMCPServerDefinition;
    } else if ('command' in mcpConfig) {
      servers = {
        command: mcpConfig.command,
        args: mcpConfig.args,
        env: mcpConfig.env,
        cwd: mcpConfig.cwd,
      } as MastraMCPServerDefinition;
    }
    return servers;
  };

  async refreshMcpServer() {
    await this.mcpServer?.close();
    this.mcpServer = new McpServer({
      name: 'aime-server',
      version: '1.0.0',
    });
    const tools = await this.getList();
    for (const tool of tools[ToolType.BUILD_IN]) {
      const builtInTool = this.builtInTools.find((x) => x.id === tool.id);

      if (builtInTool.isToolkit) {
        for (const _tool of builtInTool.tools) {
          const inputSchema = _tool.inputSchema?.shape;
          const outputSchema = _tool.outputSchema?.shape ?? undefined;

          this.mcpServer.registerTool(
            _tool.id,
            {
              description: _tool.description,
              inputSchema,
              // outputSchema,
              // outputSchema: zodToJsonSchema(builtInTool.outputSchema),
            },
            async (args, v): Promise<CallToolResult> => {
              const { _meta } = v
              const abortSignal = combineAbortSignals(
                v.signal,
                getPtcExecutionAbortSignal(
                  _meta?.['ptcExecutionId'] as string | undefined,
                ),
              );
              try {
                abortSignal?.throwIfAborted();
                const toolEntity = await this.toolsRepository.findOne({
                  where: { id: builtInTool.id },
                });
                if (!toolEntity?.isActive) throw new Error('Tool is not active');
                const buildedTool = (await this.buildTool(
                  `${ToolType.BUILD_IN}:${_tool.id}`,
                )) as BaseTool;
                const requestContext = new RequestContext<ChatRequestContext>();
                requestContext.set('workspace', _meta?.['workspace'] as string);
                requestContext.set('model', _meta?.['model'] as string);
                requestContext.set('threadId', _meta?.['threadId'] as string);
                abortSignal?.throwIfAborted();
                const result = await buildedTool.execute?.(args, {
                  requestContext,
                  abortSignal,
                });
                const text = isObject(result) || isArray(result) ? JSON.stringify(result) : result
                return {
                  content: [
                    {
                      type: 'text',
                      text: text,
                    },
                  ],
                  // structuredContent: result,
                };
              } catch (err) {
                return {
                  isError: true,
                  content: [
                    {
                      type: "text",
                      text: err.message
                    }
                  ],
                }
              }

            },
          );
        }
      } else {
        // this.server.server.
        const inputSchema = builtInTool.inputSchema.shape;
        // const outputSchema = builtInTool.outputSchema?.shape ?? undefined;
        this.mcpServer.registerTool(
          tool.name,
          {
            description: builtInTool.description,
            inputSchema,
            // outputSchema,
            // outputSchema: zodToJsonSchema(builtInTool.outputSchema),
          },
          async (args, v): Promise<CallToolResult> => {
            const { _meta } = v
            const abortSignal = combineAbortSignals(
              v.signal,
              getPtcExecutionAbortSignal(
                _meta?.['ptcExecutionId'] as string | undefined,
              ),
            );
            try {
              abortSignal?.throwIfAborted();
              const toolEntity = await this.toolsRepository.findOne({
                where: { id: builtInTool.id },
              });

              if (!toolEntity.isActive) throw new Error('Tool is not active');
              const buildedTool = (await this.buildTool(
                builtInTool.id,
              )) as BaseTool;
              const requestContext = new RequestContext<ChatRequestContext>();
              requestContext.set('workspace', _meta?.['workspace'] as string);
              requestContext.set('model', _meta?.['model'] as string);
              requestContext.set('threadId', _meta?.['threadId'] as string);

              abortSignal?.throwIfAborted();
              const result = await buildedTool.execute?.(args, {
                requestContext,
                abortSignal,
              });
              return {
                content: [
                  {
                    type: 'text',
                    text:
                      isObject(result) || isArray(result)
                        ? JSON.stringify(result)
                        : result,
                  },
                ],
                // structuredContent: result,
              };
            } catch (err) {
              return {
                isError: true,
                content: [
                  {
                    type: "text",
                    text: err.message
                  }
                ],
              }
            }

          },
        );
      }
    }

    // 注册Chat接口
    const textPartSchema = z.object({
      type: z.literal('text'),
      text: z.string(),
    });
    const imagePartSchema = z.object({
      type: z.literal('image'),
      image: z
        .string()
        .describe(
          'Image source: a local file path, http(s) URL, base64 string, or data URL.',
        ),
      mimeType: z.string().optional(),
    });
    const contentPartSchema = z.union([textPartSchema, imagePartSchema]);
    const chatCompletionInputSchema = z.object({
      instructions: z.string().optional(),
      messages: z.union([
        z.array(
          z.object({
            role: z.enum(['user', 'assistant']),
            content: z.union([z.string(), z.array(contentPartSchema)]),
          }),
        ),
        z.string(),
      ]),
      images: z
        .array(z.string())
        .optional()
        .describe(
          'Optional: image sources (local file path, http(s) URL, base64 string, or data URL) attached as a user message. Requires the model to support image input.',
        ),
    });
    this.mcpServer.registerTool(
      'ChatCompletion',
      {
        description: 'ChatCompletion',
        inputSchema: chatCompletionInputSchema,
      },
      async (args, v): Promise<CallToolResult> => {
        const { _meta } = v
        const abortSignal = combineAbortSignals(
          v.signal,
          getPtcExecutionAbortSignal(
            _meta?.['ptcExecutionId'] as string | undefined,
          ),
        );
        try {
          abortSignal?.throwIfAborted();
          const requestContext = new RequestContext<ChatRequestContext>();
          requestContext.set('workspace', _meta?.['workspace'] as string);
          const appInfo = await appManager.getInfo();
          const modelId = _meta?.['model'] || appInfo.defaultModel.model;
          requestContext.set('model', _meta?.['model'] as string);
          requestContext.set('threadId', _meta?.['threadId'] as string);
          const model = await providersManager.getLanguageModel(
            modelId as string
          );

          const { instructions, messages, images } = args;

          // Detect an image MIME type from the magic bytes of a base64 payload.
          const detectBase64MimeType = (base64: string): string | undefined => {
            try {
              const buffer = Buffer.from(base64, 'base64');
              if (buffer.length < 4) return undefined;
              if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff)
                return 'image/jpeg';
              if (
                buffer[0] === 0x89 &&
                buffer[1] === 0x50 &&
                buffer[2] === 0x4e &&
                buffer[3] === 0x47
              )
                return 'image/png';
              if (buffer[0] === 0x47 && buffer[1] === 0x49 && buffer[2] === 0x46)
                return 'image/gif';
              if (
                buffer[0] === 0x52 &&
                buffer[1] === 0x49 &&
                buffer[2] === 0x46 &&
                buffer[3] === 0x46 &&
                buffer.length >= 12 &&
                buffer.toString('ascii', 8, 12) === 'WEBP'
              )
                return 'image/webp';
              if (buffer[0] === 0x42 && buffer[1] === 0x4d) return 'image/bmp';
              return undefined;
            } catch {
              return undefined;
            }
          };

          const resolveImagePart = (src: string, mimeType?: string) => {
            if (isUrl(src)) {
              return { type: 'image' as const, image: new URL(src) };
            }
            if (src.startsWith('data:')) {
              return { type: 'image' as const, image: src };
            }
            if (fs.existsSync(src) && fs.statSync(src).isFile()) {
              return {
                type: 'image' as const,
                image: fs.readFileSync(src).toString('base64'),
                mimeType: mimeType || mime.lookup(src) || 'image/png',
              };
            }
            // Assume the string is a raw base64 payload. Normalize it into a
            // data URL so models that require an explicit MIME type still work.
            const base64 = src.replace(/\s+/g, '');
            const detectedMimeType =
              mimeType || detectBase64MimeType(base64) || 'image/png';
            return {
              type: 'image' as const,
              image: `data:${detectedMimeType};base64,${base64}`,
              mimeType: detectedMimeType,
            };
          };

          const normalizeContent = (
            content: string | Array<z.infer<typeof contentPartSchema>>,
          ) => {
            if (typeof content === 'string') return content;
            return content.map(part =>
              part.type === 'image'
                ? resolveImagePart(part.image, part.mimeType)
                : { type: 'text' as const, text: part.text },
            );
          };

          let normalizedMessages: any =
            typeof messages === 'string'
              ? [{ role: 'user', content: messages }]
              : messages.map(message => ({
                role: message.role,
                content: normalizeContent(message.content),
              }));

          if (images && images.length > 0) {
            const imageParts = images.map(src => resolveImagePart(src));
            const lastUserMessage = [...normalizedMessages]
              .reverse()
              .find((m: any) => m.role === 'user');
            if (lastUserMessage) {
              const existing = lastUserMessage.content;
              lastUserMessage.content = [
                ...(typeof existing === 'string'
                  ? [{ type: 'text' as const, text: existing }]
                  : existing),
                ...imageParts,
              ];
            } else {
              normalizedMessages.push({ role: 'user', content: imageParts });
            }
          }

          const agent = new MastraAgent({
            id: 'agent',
            name: 'Agent',
            instructions: instructions ?? `You are a helpful assistant.`,
            model,
            maxRetries: 3,
          });

          const response = await agent.generate(normalizedMessages, {
            abortSignal,
          });

          if (response.error) {
            throw new Error(response.error);
          }
          return {
            content: [
              {
                type: 'text',
                text: response.text
              }
            ],
          }
          debugger;

        } catch (err) {
          return {
            isError: true,
            content: [
              {
                type: "text",
                text: err.message
              }
            ],
          }
        }

      },
    );
  }

  private async migrateLegacyBrowserSkill() {
    const skillsRoot = path.join(app.getPath('userData'), 'skills');
    await fs.promises.mkdir(skillsRoot, { recursive: true });
    await renameInstalledBrowserSkill(skillsRoot);

    const legacyTool = await this.toolsRepository.findOne({
      where: { id: LEGACY_BROWSER_SKILL_ID },
    });
    const nextTool = await this.toolsRepository.findOne({
      where: { id: BROWSER_SKILL_ID },
    });
    if (legacyTool && !nextTool) {
      const renamed = new Tools(
        BROWSER_SKILL_ID,
        BROWSER_SKILL_NAME,
        ToolType.SKILL,
      );
      renamed.description = legacyTool.description;
      renamed.isActive = legacyTool.isActive;
      renamed.value = {
        ...legacyTool.value,
        path: path.join(skillsRoot, BROWSER_SKILL_NAME),
      };
      await this.toolsRepository.save(renamed);
    } else if (nextTool) {
      const currentPath = String(nextTool.value?.path || '');
      nextTool.name = BROWSER_SKILL_NAME;
      if (
        !currentPath ||
        currentPath.endsWith(`${path.sep}${LEGACY_BROWSER_SKILL_NAME}`) ||
        currentPath.endsWith(`/${LEGACY_BROWSER_SKILL_NAME}`)
      ) {
        nextTool.value = {
          ...nextTool.value,
          path: path.join(skillsRoot, BROWSER_SKILL_NAME),
        };
      }
      await this.toolsRepository.save(nextTool);
    }
    if (legacyTool) {
      await this.toolsRepository.delete(LEGACY_BROWSER_SKILL_ID);
    }

    const agentsRepository = dbManager.dataSource.getRepository(Agents);
    const agents = await agentsRepository.find();
    for (const agent of agents) {
      if (!agent.tools?.includes(LEGACY_BROWSER_SKILL_ID)) continue;
      agent.tools = renameBrowserSkillIds(agent.tools);
      await agentsRepository.save(agent);
    }
  }

  async init(): Promise<void> {
    this.mcpClients = [];
    this.toolsRepository = dbManager.dataSource.getRepository(Tools);
    await this.migrateLegacyBrowserSkill();
    const mcpTools = await this.toolsRepository.find({
      where: { type: ToolType.MCP },
    });
    for (const tool of mcpTools) {
      const [key, value] = Object.entries(tool.mcpConfig)[0];
      const servers = this.configToMastraMCPServerDefinition(value);
      const mcp = new MCPClient({
        id: tool.id,
        servers: {
          [key]: servers,
        },
      });
      if (tool.isActive) {
        this.mcpClients.push({ id: tool.id, mcp, status: 'starting' });
      } else {
        this.mcpClients.push({ id: tool.id, mcp, status: 'stopped' });
      }
    }
    new Promise(async (resolve, reject) => {
      this.mcpClients.forEach(async (mcpClient) => {
        if (mcpClient.status === 'starting') {
          try {
            await loadMcpTools(mcpClient);
            mcpClient.status = 'running';
          } catch (error: any) {
            mcpClient.status = 'error';
            mcpClient.error = error as Error;
          }
          await this.sendMcpClientUpdatedEvent(
            mcpClient.id,
            mcpClient.status,
            mcpClient.error,
          );
        }

        resolve(null);
      });
    });

    this.registerBuiltInTools();
  }

  public async disconnectMcpClients(): Promise<void> {
    const clients = [...(this.mcpClients ?? [])];

    await Promise.allSettled(
      clients.map(async (client) => {
        await client.mcp.disconnect();
        client.tools = undefined;
        client.status = 'stopped';
        client.error = undefined;
      }),
    );
  }

  @channel(ToolChannel.SaveSkill)
  public async saveSkill(id: string | undefined, data: any) {
    let localSkill: Tools;
    const { files }: { files: string[] } = data;
    if (id) {
      localSkill = await this.toolsRepository.findOne({ where: { id } });
    } else {
      id = `${ToolType.SKILL}:${nanoid()}`;
      localSkill = await this.toolsRepository.save(
        new Tools(id, data.name, ToolType.SKILL),
      );
    }
    localSkill.description = data.description;
    await this.toolsRepository.save(localSkill);
    await skillManager.saveSkill(
      localSkill.id as `${ToolType.SKILL}:${string}`,
      data.name,
      data.description,
    );
    await appManager.sendEvent(ToolEvent.ToolListUpdated, {
      id: localSkill.id,
      status: 'created',
    });
    return localSkill;
  }

  @channel(ToolChannel.ImportSkill)
  public async importSkill(data: { files: string[] }) {
    const { files }: { files: string[] } = data;
    const skills = [];
    for (const file of files) {
      const fileName = path.basename(file);
      const skill = await skillManager.parseSkill(file);
      const skillName = skill.name.toLowerCase().replaceAll(' ', '-');
      const id = `${ToolType.SKILL}:${skillName}`;
      if (await this.toolsRepository.findOne({ where: { id } })) {
        throw new Error(`Skill ${skillName} already exists`);
      }
      const tool = new Tools(
        `${ToolType.SKILL}:local:${skillName}`,
        skillName,
        ToolType.SKILL,
      );
      // tool.description = skill.description;
      const savePath = path.join(app.getPath('userData'), 'skills', skillName);
      tool.value = {
        path: savePath,
      };
      // await this.toolsRepository.save(localSkill);
      skills.push({ tool, importPath: file, savePath });
    }

    for (const { tool, importPath, savePath } of skills) {
      const skill = await skillManager.parseSkill(importPath, savePath);
      // tool.name = skill.name;
      await this.toolsRepository.save(tool);
      await appManager.sendEvent(ToolEvent.ToolListUpdated, {
        id: skill.id,
        status: 'created',
      });
    }
  }

  @channel(ToolChannel.SaveMCPServer)
  public async saveMCPServer(
    id: string | undefined,
    data: string,
    enabledByDefault = false,
  ) {
    const config = JSON.parse(data);
    if (!('mcpServers' in config)) {
      throw new Error('Invalid config');
    }
    const mcpServers = config.mcpServers as [];
    let toolEntity;
    if (Object.keys(mcpServers).length > 0) {
      const keys = Object.keys(mcpServers);
      const existingTools = await this.toolsRepository.find({
        where: { name: In(keys), id: Not(id) },
      });

      if (existingTools.length > 0) {
        throw new Error(
          'Tools already exist: ' +
          existingTools.map((tool) => tool.name).join(', '),
        );
      }
    } else {
      throw new Error('Invalid config');
    }
    const [key, value] = Object.entries(mcpServers)[0];
    let servers = this.configToMastraMCPServerDefinition(value);

    const _id = id || `${ToolType.MCP}:${nanoid()}`;
    const existingTool = id
      ? await this.toolsRepository.findOne({ where: { id } })
      : undefined;
    const shouldBeActive = enabledByDefault || existingTool?.isActive === true;
    const mcp = new MCPClient({
      id: _id,
      servers: { [key]: servers as MastraMCPServerDefinition },
    });
    const oldMcpClient = this.mcpClients.find((x) => x.id == _id);
    if (oldMcpClient && oldMcpClient.status === 'running') {
      await oldMcpClient.mcp.disconnect();
    }
    this.mcpClients = this.mcpClients.filter((x) => x.id !== _id);
    const mcpClient: McpClientState = {
      id: _id,
      mcp,
      status: (shouldBeActive ? 'starting' : 'stopped') as McpClientStatus,
      error: undefined,
    };
    const mcpStatus = {
      id: _id,
      status: (shouldBeActive ? 'starting' : 'stopped') as McpClientStatus,
      error: undefined,
    };

    this.mcpClients.push(mcpClient);
    await this.sendMcpClientUpdatedEvent(_id, mcpStatus.status);
    try {
      const tool = new Tools(_id, key, ToolType.MCP);
      tool.mcpConfig = {
        [key]: value,
      };
      tool.isActive = shouldBeActive;
      await this.toolsRepository.save(tool);
      await appManager.sendEvent(ToolEvent.ToolListUpdated, {
        id: _id,
        status: 'created',
      });
    } catch (error: any) {
      mcpStatus.status = 'error';
      mcpStatus.error = error as Error;
      await this.sendMcpClientUpdatedEvent(
        _id,
        mcpStatus.status,
        mcpStatus.error,
      );
      throw error;
    }

    if (shouldBeActive) {
      void (async () => {
        try {
          await loadMcpTools(mcpClient);
          mcpClient.status = 'running';
          mcpClient.error = undefined;
        } catch (error: any) {
          mcpClient.status = 'error';
          mcpClient.error = error as Error;
        }
        await this.sendMcpClientUpdatedEvent(
          _id,
          mcpClient.status,
          mcpClient.error,
        );
      })();
    }
    return _id;
  }

  @channel(ToolChannel.PreviewMCPBundle)
  public async previewMCPBundle(filePath: string): Promise<McpBundlePreview> {
    const preview = await mcpBundleManager.preview(filePath);
    const existingTool = await this.toolsRepository.findOne({
      where: { name: preview.name, type: ToolType.MCP },
    });
    if (!existingTool) {
      return preview;
    }

    const existingBundle = await mcpBundleManager.findInstalled(preview.name);
    return {
      ...preview,
      installed: {
        toolId: existingTool.id,
        version: existingBundle?.version,
        isBundle: Boolean(existingBundle),
      },
    };
  }

  @channel(ToolChannel.InstallMCPBundle)
  public async installMCPBundle(
    input: InstallMcpBundleInput,
  ): Promise<InstallMcpBundleResult> {
    const preview = await mcpBundleManager.preview(input.filePath);
    let replaceTool: Tools | null = null;
    if (input.replaceToolId) {
      replaceTool = await this.toolsRepository.findOne({
        where: { id: input.replaceToolId },
      });
      if (
        !replaceTool ||
        replaceTool.type !== ToolType.MCP ||
        replaceTool.name !== preview.name
      ) {
        throw new Error('The installed MCP server does not match this bundle.');
      }
    }

    const previousBundle = replaceTool
      ? await mcpBundleManager.findInstalled(preview.name)
      : undefined;
    const installed = await mcpBundleManager.install(
      input.filePath,
      input.userConfig,
    );
    let id: string;
    try {
      id = await this.saveMCPServer(
        replaceTool?.id,
        JSON.stringify({
          mcpServers: { [installed.name]: installed.mcpConfig },
        }),
        true,
      );
    } catch (error) {
      await mcpBundleManager.rollback(installed.installPath);
      throw error;
    }

    if (
      previousBundle &&
      previousBundle.installPath !== installed.installPath
    ) {
      try {
        await mcpBundleManager.rollback(previousBundle.installPath);
      } catch (error) {
        console.warn(
          `[MCP Bundle] Failed to remove the previous ${installed.name} installation:`,
          error,
        );
      }
    }
    return { id, name: installed.name };
  }

  @channel(ToolChannel.GetMcp)
  public async getMcp(id: string) {
    const tool = await this.toolsRepository.findOne({ where: { id } });
    if (!tool) throw new Error('Tool not found');
    if (tool.type === ToolType.MCP) {
      return tool.mcpConfig;
    }
    return null;
  }

  @channel(ToolChannel.DeleteTool)
  public async deleteTool(id: string) {
    return this.deleteToolInternal(id, true);
  }

  private async deleteToolInternal(
    id: string,
    notifyListUpdated: boolean,
  ) {
    if (id.startsWith(`${ToolType.MCP}:`)) {
      const tool = await this.toolsRepository.findOne({ where: { id } });
      if (!tool) {
        throw new Error('Tool not found');
      }
      const mcp = this.mcpClients.find((x) => x.id === `${tool.id}`);
      if (mcp) {
        await mcp.mcp.disconnect();
      }
      this.mcpClients = this.mcpClients.filter((x) => x.id !== id);
      await this.toolsRepository.delete(id);
      await mcpBundleManager.removeInstalled(tool.name);
    } else if (id.startsWith(`${ToolType.SKILL}:`)) {
      const tool = await this.toolsRepository.findOne({ where: { id } });
      if (!tool) {
        throw new Error('Tool not found');
      }
      const projectRoot = tool.value?.projectRoot as string | undefined;
      if (projectRoot) {
        const projectSkills = (
          await this.toolsRepository.find({
            where: { type: ToolType.SKILL },
          })
        ).filter(
          (candidate) =>
            candidate.value?.projectRoot &&
            path.resolve(candidate.value.projectRoot) ===
              path.resolve(projectRoot),
        );
        for (const projectSkill of projectSkills) {
          await this.toolsRepository.delete(projectSkill.id);
        }
        await fs.promises.rm(projectRoot, { recursive: true, force: true });
        await pruneEmptySkillParents(
          projectRoot,
          path.join(app.getPath('userData'), 'skills'),
        );
      } else {
        await skillManager.deleteSkill(id as `${ToolType.SKILL}:${string}`);
        await this.toolsRepository.delete(id);
        if (id.startsWith(`${ToolType.SKILL}:local:`)) {
          if (tool.value?.path) {
            await fs.promises.rm(tool.value.path, { recursive: true, force: true });
            await pruneEmptySkillParents(
              tool.value.path,
              path.join(app.getPath('userData'), 'skills'),
            );
          }
        }
      }
    }

    if (notifyListUpdated) {
      await appManager.sendEvent(ToolEvent.ToolListUpdated, {
        id,
        status: 'deleted',
      });
    }
  }

  @api({
    method: 'get',
    path: '/api/tools/available-tools',
    args: (req: any) => [
      {
        filter: req.query.filter as string,
        isActive: req.query.isActive as boolean,
        threadId: req.query.threadId as string,
      },
    ],
  })
  @channel(ToolChannel.GetAvailableTools)
  public async getAvailableTools({
    filter,
    isActive = true,
    threadId,
  }: {
    filter?: string;
    isActive?: boolean;
    threadId?: string;
  } = {}): Promise<Record<ToolType, Tool[]>> {
    const tools = await this.toolsRepository.find({
      where: { isActive: isActive, toolkitId: IsNull() },
    });

    const subtools = await this.toolsRepository.find({
      where: { isActive: isActive, toolkitId: Not(IsNull()) },
    });
    const builtInTools = this.builtInTools.filter(x => !x.isHidden);
    const skills = await skillManager.getSkills();
    const skillsById = new Map(skills.map((skill) => [skill.id, skill]));
    const availableSkills = new Map<string, Tool>(
      tools
        .filter((tool) => tool.type === ToolType.SKILL)
        .map((tool) => {
          const skill = skillsById.get(tool.id as `${ToolType.SKILL}:${string}`);
          return [
            tool.id,
            {
              ...skill,
              id: tool.id,
              name: skill?.name || tool.name,
              description: skill?.description || tool.description,
              isActive: true,
              isToolkit: false,
              type: ToolType.SKILL,
            },
          ];
        }),
    );

    if (threadId && isActive) {
      const memoryStore = await mastraManager.mastra
        .getStorage()
        .getStore('memory');
      const thread = await memoryStore.getThreadById({ threadId });
      if (thread) {
        let workspace = thread.metadata?.workspace as string | undefined;
        if (thread.resourceId?.startsWith('project:')) {
          const project = await projectManager.projectsRepository.findOne({
            where: { id: thread.resourceId.slice('project:'.length) },
          });
          workspace = project?.path;
        } else if (!workspace) {
          const appInfo = await appManager.getInfo();
          workspace = path.join(appInfo.userData, 'threads', threadId);
        }
        for (const skill of await getWorkspaceSkills(workspace)) {
          availableSkills.set(skill.id, {
            ...skill,
            isActive: true,
            isToolkit: false,
            type: ToolType.SKILL,
          });
        }
      }
    }

    return {
      [ToolType.MCP]: tools
        .filter(
          (tool) =>
            tool.type === ToolType.MCP &&
            this.mcpClients.find((x) => x.id === tool.id)?.status === 'running',
        )
        .map((tool) => {
          const mcpClient = this.mcpClients.find((x) => x.id === tool.id);
          const mcpTools = mcpClient?.tools ?? {};
          return {
            id: tool.id,
            name: tool.name,
            description: tool.description,
            isActive: true,
            isToolkit: true,
            type: ToolType.MCP,
            tools:
              Object.values(mcpTools).map((x) => {
                return {
                  id: `${ToolType.MCP}:${x.id}`,
                  name: x.id.substring(tool.name.length + 1),
                  description: x.description,
                };
              }) ?? [],
          };
        }),
      [ToolType.BUILD_IN]: tools
        .filter(
          (tool) =>
            tool.type === ToolType.BUILD_IN &&
            builtInTools.some((x) => x.id === tool.id),
        )
        .map((tool) => ({
          id: tool.id,
          name: tool.name,
          description: tool.description ?? builtInTools.find(x => x.id === tool.id)?.description,
          isActive: true,
          isToolkit:
            subtools.filter((subtool) => subtool.toolkitId === tool.id).length >
            0,
          type: ToolType.BUILD_IN,
          tools: subtools
            .filter(
              (subtool) =>
                subtool.toolkitId === tool.id &&
                !this.hiddenToolIds.has(subtool.id),
            )
            .map((subtool) => ({
              id: subtool.id,
              name: subtool.name,
              description: subtool.description ?? builtInTools.find(x => x.id === subtool.toolkitId)?.tools.find(x => x.id === subtool.name)?.description,
            })),
        })),
      [ToolType.SKILL]: Array.from(availableSkills.values()),
    };
  }

  @channel(ToolChannel.GetList)
  public async getList(filter?: { type?: ToolType }) {
    const tools = await this.toolsRepository.find({
      where: { type: filter?.type },
    });
    const skills = await skillManager.getSkills();
    return {
      [ToolType.MCP]: tools
        .filter((tool) => tool.type === ToolType.MCP)
        .map((tool) => ({
          id: tool.id,
          name: tool.name,
          status: this.mcpClients.find((x) => x.id == tool.id).status,
          description: tool.description,
          isActive: tool.isActive,
        })),
      [ToolType.SKILL]: skills.map((tool) => ({
        ...tool,
        status:
          tools.find((x) => x.id === tool.id)?.isActive == true
            ? 'running'
            : 'stopped',
        isActive: tools.find((x) => x.id === tool.id)?.isActive,
      })),
      [ToolType.BUILD_IN]: this.builtInTools
        .filter((x) => !x.isHidden)
        .map((tool) => ({
          id: tool.id,
          name: tool.id.substring(ToolType.BUILD_IN.length + 1),
          description: tool.description,
          isActive: tools.find((x) => x.id === tool.id)?.isActive,
          isToolkit: Boolean(tool.isToolkit),
          fakeMcp: Boolean(tool.fakeMcp),
          tools: tool.isToolkit
            ? tool.tools
                .filter(
                  (subTool) =>
                    !this.hiddenToolIds.has(
                      `${ToolType.BUILD_IN}:${subTool.id}`,
                    ),
                )
                .map((subTool) => ({
                  id: subTool.id,
                  name: subTool.id,
                  description: subTool.description,
                }))
            : undefined,
        })),
    };
  }

  /** Whether `id` names a registered built-in tool, toolkit or toolkit member. */
  isBuiltInTool(id: string) {
    return this.builtInTools.some(
      (tool) =>
        tool.id === id ||
        tool.tools?.some(
          (member) => `${ToolType.BUILD_IN}:${member.id}` === id,
        ),
    );
  }

  /** Built-in tools, MCP tools of running servers and skills that are switched on globally. */
  async getEnabledToolCatalog(): Promise<EnabledToolCatalog> {
    const entities = await this.toolsRepository.find({
      where: { isActive: true },
    });
    const activeIds = new Set(entities.map((tool) => tool.id));

    const builtIn = this.builtInTools
      .filter((tool) => activeIds.has(tool.id))
      .flatMap<EnabledToolCatalog['builtIn'][number]>((tool) =>
        tool.isToolkit
          ? tool.tools
              .map((member) => `${ToolType.BUILD_IN}:${member.id}`)
              .filter((id) => activeIds.has(id))
              .map((id) => ({
                id,
                toolkitId: tool.id,
                isHidden: tool.isHidden || this.hiddenToolIds.has(id),
              }))
          : [{ id: tool.id, isHidden: tool.isHidden }],
      );

    const runningClients = this.mcpClients.filter(
      (client) => activeIds.has(client.id) && client.status === 'running',
    );
    const mcp: EnabledToolCatalog['mcp'] = (
      await Promise.all(
        runningClients.map(async (client) => {
          try {
            const mcpTools = client.tools ?? (await loadMcpTools(client));
            return {
              id: client.id,
              toolIds: Object.values(mcpTools).map(
                (x) => `${ToolType.MCP}:${x.id}`,
              ),
            };
          } catch {
            return undefined;
          }
        }),
      )
    ).filter((server) => server !== undefined);

    return {
      builtIn,
      mcp,
      skills: entities
        .filter((x) => x.type === ToolType.SKILL)
        .map((x) => x.id),
    };
  }

  @api({
    method: 'get',
    path: '/api/tools/get-tool',
    args: (req: any) => [req.query.id as string],
  })
  @channel(ToolChannel.GetTool)
  public async getTool(id: string) {
    let tool = await this.toolsRepository.findOne({ where: { id } });
    if (id.startsWith(`${ToolType.SKILL}:`)) {
      const marketplace = id.split(':')[1];
      const skill = id.split(':').slice(2).join(':');

      const sk = await skillManager.getSkill(
        id as `${ToolType.SKILL}:${string}`,
      );

      return {
        ...sk,
        isActive: tool?.isActive || false,
      };
    }

    if (!tool) throw new Error('Tool not found');
    if (tool.type === ToolType.MCP) {
      const mcp = this.mcpClients.find((x) => x.id === `${tool.id}`);

      let version;
      let tools = {} as Record<string, any>;
      let resources;
      let prompts;
      if (tool.isActive) {
        try {
          if (!mcp.tools) {
            await loadMcpTools(mcp);
          }
          tools = mcp.tools;

          version = mcp.mcp.mcpClientsById.get(tool.name)?.client
            ?._serverVersion?.version;
        } catch (error: any) {
          mcp.status = 'error';
          mcp.error = error as Error;
          await this.sendMcpClientUpdatedEvent(id, mcp.status, mcp.error);
          await this.toolsRepository.update(tool.id, { isActive: false });
          tool = await this.toolsRepository.findOne({ where: { id } });
        }

        // resources = await mcp.mcp.resources.list();
        // prompts = await mcp.mcp.prompts.list();
      }

      return {
        ...tool,
        status: mcp?.status,
        error: mcp?.error,
        // prompts,
        // resources,
        isToolkit: true,
        version,
        tools: Object.values(tools).map((t) => {
          const key = Object.keys(tool.mcpConfig)[0];
          const inputSchema = t.inputSchema.getSchema()
          return {
            id: t.id,
            name: t.id.substring(key.length + 1),
            description: t.description,
            inputSchema: inputSchema,
          };
        }),
      };
    } else if (tool.type === ToolType.BUILD_IN) {
      const _tool = tool.toolkitId
        ? this.builtInTools
          .find((x) => x.id === tool.toolkitId)
          ?.tools.find((x) => x.id == tool.name)
        : this.builtInTools.find((x) => x.id === tool.id);
      if (!_tool?.isToolkit) {
        const __tool = _tool as BaseTool;
        return {
          ...tool,
          name: __tool.id.substring(ToolType.BUILD_IN.length + 1),
          description: __tool?.description,
          isToolkit: false,
          tools: [
            {
              id: __tool.id,
              name: __tool.id.substring(ToolType.BUILD_IN.length + 1),
              description: __tool.description,
              inputSchema: zodToJsonSchema(__tool.inputSchema),
            },
          ],
        };
      } else {
        const __tool = _tool as BaseToolkit;
        return {
          ...tool,
          name: __tool.id.substring(ToolType.BUILD_IN.length + 1),
          description: __tool?.description,
          isToolkit: true,
          fakeMcp: __tool.fakeMcp,
          tools: __tool.tools.map((t) => {
            return {
              id: t.id,
              name: t.id,
              description: t.description,
              inputSchema: zodToJsonSchema(t.inputSchema),
            };
          }),
        };
      }
    }
    return tool;
  }

  @channel(ToolChannel.ToggleToolActive)
  public async toggleToolActive(id: string) {
    if (id.startsWith(`${ToolType.SKILL}:`)) {
      const marketplace = id.split(':')[1];
      const skill = id.split(':').pop();
      let tool = await this.toolsRepository.findOne({ where: { id } });
      const skillInfo = await skillManager.getSkill(
        id as `${ToolType.SKILL}:${string}`,
      );
      if (!tool) {
        tool = new Tools(id, skillInfo.name, ToolType.SKILL);
        tool.isActive = true;
      } else {
        tool.isActive = !tool.isActive;
      }
      // tool.name = skillInfo.name;
      await this.toolsRepository.save(tool);
      await appManager.sendEvent(ToolEvent.ToolListUpdated, {
        id: id,
        status: 'updated',
      });
      return tool;
    } else {
      const tool = await this.toolsRepository.findOne({ where: { id } });
      if (tool.type == ToolType.MCP) {
        const mcp = this.mcpClients.find((x) => x.id === `${tool.id}`);
        if (mcp) {
          if (tool.isActive) {
            await mcp.mcp.disconnect();
            mcp.tools = undefined;
            mcp.status = 'stopped';
            mcp.error = undefined;
          } else {
            mcp.status = 'starting';
            await this.sendMcpClientUpdatedEvent(id, 'starting', undefined);
            try {
              await loadMcpTools(mcp);
              mcp.status = 'running';
              mcp.error = undefined;
              await this.sendMcpClientUpdatedEvent(id, 'running', undefined);
            } catch (err) {
              mcp.status = 'error';
              mcp.error = err instanceof Error ? err : new Error(String(err));
              await this.sendMcpClientUpdatedEvent(id, mcp.status, mcp.error);
              throw mcp.error;
            }
          }
        } else {
          throw new Error('MCP client not found');
        }
      } else if (tool.type == ToolType.BUILD_IN) {
      }
      await appManager.sendEvent(ToolEvent.ToolListUpdated, {
        id: id,
        status: 'updated',
      });
      tool.isActive = !tool.isActive;
      await this.toolsRepository.save(tool);

      // const toolRes = await this.getTool(id);

      return tool;
    }
  }

  @channel(ToolChannel.ReconnectMCP)
  public async reconnectMCP(id: string) {
    let tool = await this.toolsRepository.findOne({ where: { id } });
    if (!tool) throw new Error('Tool not found');
    if (tool.type === ToolType.MCP && tool.isActive) {
      const mcp = this.mcpClients.find((x) => x.id === `${tool.id}`);
      if (mcp && mcp.status === 'running') {
        await mcp.mcp.disconnect();
        mcp.status = 'starting';
        await this.sendMcpClientUpdatedEvent(id, 'starting', undefined);
        try {
          await loadMcpTools(mcp);
          mcp.status = 'running';
          mcp.error = undefined;
          await this.sendMcpClientUpdatedEvent(id, mcp.status, undefined);
        } catch (error: any) {
          mcp.status = 'error';
          mcp.error = error as Error;
          await this.sendMcpClientUpdatedEvent(id, mcp.status, mcp.error);
          await this.toolsRepository.update(tool.id, { isActive: false });
        }
      }
    }
  }

  @channel(ToolChannel.UpdateToolConfig)
  public async updateToolConfig(id: string, value: any) {
    const tool = await this.toolsRepository.findOne({ where: { id } });
    if (!tool) throw new Error('Tool not found');
    if (tool.type === ToolType.MCP) {
    } else if (tool.type === ToolType.BUILD_IN) {
      tool.value = value;
      await this.toolsRepository.save(tool);
    }
  }

  @api({
    method: 'post',
    path: '/api/tools/execute-tool',
    args: (req: any) => [
      req.body.id as string,
      req.body.toolName as string,
      req.body.input ?? {},
    ],
  })
  @channel(ToolChannel.ExecuteTool)
  public async executeTool(id: string, toolName: string, input: any) {
    let toolEntity = await this.toolsRepository.findOne({ where: { id } });
    if (!toolEntity) throw new Error('Tool not found');
    if (toolEntity.type === ToolType.MCP) {
      const mcp = this.mcpClients.find((x) => x.id === `${toolEntity.id}`);
      if (mcp) {
        const tools = await loadMcpTools(mcp);
        const mcpToolKey = Object.keys(toolEntity.mcpConfig)[0];
        const tool = tools[`${mcpToolKey}_${toolName}`];
        if (tool) {
          const res = await tool.execute?.(input, {});
          if (isObject(res) && Object.keys(res).length === 1 && 'result' in res && isString(res.result)) {
            return res.result;
          }
          if (isObject(res) && 'type' in res && res.type === 'text' && res.text) {
            return res.text;
          }
          return res;
        } else {
          throw new Error(`Tool ${toolName} not found`);
        }
      }
    } else if (toolEntity.type === ToolType.BUILD_IN) {
      const subToolEntity = await this.toolsRepository.findOne({
        where: { toolkitId: toolEntity.id, name: toolName },
      });
      const toolKitConfig = toolEntity.value ?? {};
      if (subToolEntity) {
        toolEntity = subToolEntity;
      }
      let buildedTool = await this.buildTool(
        toolEntity.id as `${ToolType.BUILD_IN}:${string}`,
        { ...toolKitConfig, ...(subToolEntity?.value ?? {}) }
      );

      if (Array.isArray(buildedTool)) {
        buildedTool = buildedTool.find((x) => x.id === toolName);
      }

      const context = {
        tool: buildedTool as BaseTool,
        abortController: new AbortController(),
      };
      this.builtInToolContexts.push(context);
      let res;

      try {
        res = await (buildedTool as BaseTool).execute?.(input, {
          abortSignal: context.abortController.signal,
        });
      } catch (err) {
        throw err;
      } finally {
        this.builtInToolContexts = this.builtInToolContexts.filter(
          (x) => x.tool.id !== buildedTool.id,
        );
      }

      return res;
    }
  }
  @channel(ToolChannel.AbortTool)
  public async abortTool(id: string, toolName: string) {
    const context = this.builtInToolContexts
      .find((x) => x.tool.id === id || id === `${ToolType.BUILD_IN}:${x.tool.id}`);
    if (context) {
      context.abortController?.abort();
    }
  }

  @api({
    method: 'post',
    path: '/api/tools/preview-git-skill',
    args: (req: Express.Request) => {
      return [{
        gitUrl: req.body.gitUrl as string,
        importMode: req.body.importMode as 'skills' | 'project' | undefined,
      }];
    },
  })
  @channel(ToolChannel.PreviewGitSkill)
  public async previewGitSkill(input: {
    gitUrl: string;
    importMode?: 'skills' | 'project';
  }) {
    const tmpDir = path.join(os.tmpdir(), `git-clone-${crypto.randomUUID()}`);
    try {
      const parsed = parseGitHubSkillSource(input.gitUrl);
      const repoUrl = `${parsed.repoUrl}.git`;
      const gitPath = parsed.path;
      const importMode = input.importMode === 'project' ? 'project' : 'skills';

      await runCommand(`git clone --depth 1 ${repoUrl} "${tmpDir}"`);

      const skills = await this.scanRepositorySkills(
        tmpDir,
        gitPath,
        parsed.repoUrl,
        importMode,
      );

      return {
        success: true,
        skills,
        repoUrl: parsed.repoUrl,
        gitPath,
        tmpDir,
        owner: parsed.owner,
        repo: parsed.repo,
        importMode,
      };
    } catch (err) {
      return { success: false, error: err.message };
    } finally {
      await fs.promises
        .rm(tmpDir, { recursive: true, force: true })
        .catch(() => { });
    }
  }

  private parseGitHubUrl(url: string) {
    return parseGitHubSkillSource(url);
  }

  private async getSkillsInDir(dirPath: string): Promise<string[]> {
    return (await discoverSkillDirectories(dirPath)).map((skill) => skill.path);
  }

  private async findSkillDirectory(dirPath: string): Promise<string | null> {
    const normalized = dirPath.replaceAll('\\', '/');
    const directory = normalized.endsWith('/SKILL.md')
      ? path.dirname(dirPath)
      : dirPath;
    const skills = await this.getSkillsInDir(directory);
    return skills[0] ?? null;
  }

  private resolveSkillScanRoot(repoRoot: string, gitPath: string) {
    if (!gitPath) return repoRoot;
    const normalized = gitPath.replaceAll('\\', '/').replace(/\/+$/, '');
    if (normalized.toLowerCase().endsWith('/skill.md') || normalized.toLowerCase() === 'skill.md') {
      return path.join(repoRoot, path.dirname(normalized));
    }
    return path.join(repoRoot, normalized);
  }

  private async scanRepositorySkills(
    repoRoot: string,
    gitPath: string,
    repoUrl: string,
    importMode: 'skills' | 'project',
  ) {
    if (gitPath && hasHiddenPathSegment(gitPath) && importMode !== 'project') {
      return [];
    }

    const scanRoot =
      importMode === 'project'
        ? repoRoot
        : this.resolveSkillScanRoot(repoRoot, gitPath);
    const discovered = (await discoverSkillDirectories(scanRoot)).filter(
      (skill) => !hasHiddenPathSegment(path.relative(repoRoot, skill.path)),
    );

    return Promise.all(
      discovered.map(async (skill) => {
        const relativePath = path.relative(repoRoot, skill.path);
        const metadata = await readSkillPackageMetadata(skill.path, {
          inlineIcon: true,
        });
        delete metadata.content;
        return {
          ...metadata,
          id: this.getImportedSkillId(skill.path, repoRoot, repoUrl),
          name: metadata.name || skill.name,
          path: relativePath,
          description: metadata.description || '',
        };
      }),
    );
  }

  private getProjectNameFromRepoUrl(repoUrl: string): string {
    const normalizedRepoUrl = repoUrl
      .replace(/\.git$/, '')
      .replace(/\/+$/, '');
    return normalizedRepoUrl.split('/').filter(Boolean).pop() || 'skill';
  }

  private getGlobalSkillSavePath(skillName: string, groupDir?: string) {
    return path.join(
      app.getPath('userData'),
      'skills',
      ...(groupDir ? [groupDir] : []),
      skillName,
    );
  }

  // Skill ids only use the last directory name, so moving a skill between
  // groups must remove the copy left at its previous location.
  private async removeMovedGlobalSkillDir(
    toolId: string,
    savePath: string,
    sourcePath?: string,
  ) {
    const existingTool = await this.toolsRepository.findOne({
      where: { id: toolId, type: ToolType.SKILL },
    });
    const oldPath = existingTool?.value?.path;
    if (!oldPath) return;

    const skillsRoot = path.resolve(app.getPath('userData'), 'skills');
    const resolvedOldPath = path.resolve(oldPath);
    const resolvedSavePath = path.resolve(savePath);
    if (
      resolvedOldPath === skillsRoot ||
      !isSamePathOrInside(skillsRoot, resolvedOldPath) ||
      isSamePathOrInside(resolvedOldPath, resolvedSavePath) ||
      isSamePathOrInside(resolvedSavePath, resolvedOldPath) ||
      (sourcePath &&
        isSamePathOrInside(resolvedOldPath, path.resolve(sourcePath)))
    ) {
      return;
    }

    await fs.promises.rm(resolvedOldPath, { recursive: true, force: true });
  }

  private getImportedSkillId(skillPath: string, tmpDir: string, repoUrl: string): string {
    const relativePath = path.relative(tmpDir, skillPath);
    if (!relativePath) {
      return this.getProjectNameFromRepoUrl(repoUrl);
    }

    return path.basename(skillPath);
  }

  @api({
    method: 'post',
    path: '/api/tools/import-skills',
    args: (req: Express.Request) => {
      return [{
        'repo_or_url': req.body['repo_or_url'] as string,
        sourceSkillIds: req.body.sourceSkillIds as string[],
        files: req.body.files as string[],
        dirs: req.body.dirs as string[],
        path: req.body.path as string,
        selectedSkills: req.body.selectedSkills as string[],
        installAllSkills: req.body.installAllSkills as boolean,
        replaceSkillIds: req.body.replaceSkillIds as string[],
        isActive: req.body.isActive as boolean,
        group: req.body.group as string | null | undefined,
        importMode: req.body.importMode as 'skills' | 'project' | undefined,
      }];
    },
  })
  @channel(ToolChannel.ImportSkills)
  public async importSkills(data: {
    repo_or_url?: string;
    files?: string[];
    dirs?: string[];
    sourceSkillIds?: string[];
    path?: string;
    selectedSkills?: string[];
    installAllSkills?: boolean;
    replaceSkillIds?: string[];
    isActive?: boolean;
    group?: string | null;
    importMode?: 'skills' | 'project';

  }) {
    let skillsPath;
    if (data.path) {
      skillsPath = path.join(data.path, '.aime-chat', 'skills');
    } else {
      skillsPath = path.join(app.getPath('userData'), 'skills');
    }
    await fs.promises.mkdir(skillsPath, {
      recursive: true,
    });
    const tmpDir = path.join(os.tmpdir(), `git-clone-${crypto.randomUUID()}`);
    let repoUrl: string;
    let gitPath: string = '';
    const { repo_or_url, files, dirs, sourceSkillIds } = data;
    const groupDir = data.path ? undefined : getSkillGroupDirName(data.group);
    if (sourceSkillIds && sourceSkillIds.length > 0) {
      const skilljson = await fs.promises
        .readFile(path.join(skillsPath, 'skills.json'), 'utf-8')
        .catch(() => '[]');
      let skilljsonData = JSON.parse(skilljson);

      for (const sourceSkillId of sourceSkillIds) {
        const sourceSkill = await skillManager.getSkill(
          sourceSkillId as `${ToolType.SKILL}:${string}`,
        );
        if (!sourceSkill?.path) {
          return {
            success: false,
            error: `Skill ${sourceSkillId} not found`,
          };
        }

        const skillName = path.basename(sourceSkill.path);
        await fs.promises.cp(
          sourceSkill.path,
          path.join(skillsPath, skillName),
          { recursive: true },
        );

        skilljsonData = skilljsonData.filter((x: any) => x.id !== sourceSkillId);
        skilljsonData.push({
          id: sourceSkillId,
          name: skillName,
          source: sourceSkill.source || sourceSkill.repo || sourceSkill.path,
        });
      }

      await fs.promises.writeFile(
        path.join(skillsPath, 'skills.json'),
        JSON.stringify(skilljsonData, null, 2),
      );
      // await appManager.toast('Skills install successfully', {
      //   type: 'success',
      // });
      return {
        success: true,
      };
    } else if (repo_or_url) {
      const isDirectSkillUrl =
        /^https?:\/\//i.test(repo_or_url) &&
        !repo_or_url.includes('github.com') &&
        /\.md$/i.test(new URL(repo_or_url).pathname);

      if (isDirectSkillUrl) {
        const response = await fetch(repo_or_url);
        if (!response.ok) {
          return {
            success: false,
            error: `Failed to fetch SKILL.md: ${response.status} ${response.statusText}`,
          };
        }
        const skillMdContent = await response.text();
        const parsed = matter(skillMdContent);
        const skillName = (
          parsed.data.name ||
          path.basename(new URL(repo_or_url).pathname, '.md')
        )
          .toLowerCase()
          .replaceAll(' ', '-');
        const skillDir = data.path
          ? path.join(skillsPath, skillName)
          : this.getGlobalSkillSavePath(skillName, groupDir);
        if (!data.path) {
          await this.removeMovedGlobalSkillDir(
            `${ToolType.SKILL}:local:${skillName}`,
            skillDir,
          );
        }
        await fs.promises.mkdir(skillDir, { recursive: true });
        await fs.promises.writeFile(
          path.join(skillDir, 'SKILL.md'),
          skillMdContent,
        );

        if (!data.path) {
          const toolId = `${ToolType.SKILL}:local:${skillName}`;
          const tool = new Tools(toolId, skillName, ToolType.SKILL);
          tool.isActive = true;
          tool.value = {
            path: skillDir,
            source: repo_or_url,
            repo:
              data.group === undefined
                ? undefined
                : data.group || undefined,
          };
          await this.toolsRepository.save(tool);
          await appManager.sendEvent(ToolEvent.ToolListUpdated, {
            id: toolId,
            status: 'created',
          });
        } else {
          const skilljson = await fs.promises.readFile(path.join(skillsPath, 'skills.json'), 'utf-8').catch(() => '[]');
          let skilljsonData = JSON.parse(skilljson);
          skilljsonData = skilljsonData.filter((x: any) => x.id !== skillName);
          skilljsonData.push({ source: repo_or_url, id: skillName });
          await fs.promises.writeFile(path.join(skillsPath, 'skills.json'), JSON.stringify(skilljsonData, null, 2));
        }
        // await appManager.toast('Skills install successfully', { type: 'success' });
        return { success: true };
      } else {
        try {
          const parsed = parseGitHubSkillSource(repo_or_url);
          repoUrl = parsed.repoUrl;
          gitPath = parsed.path;
        } catch (error) {
          return {
            success: false,
            error: error instanceof Error ? error.message : String(error),
          };
        }
      }

      const importMode = data.importMode === 'project' ? 'project' : 'skills';
      const parsedSource = parseGitHubSkillSource(repo_or_url);

      // Shallow clone for speed
      const result = await runCommand(
        `git clone --depth 1 ${repoUrl}.git "${tmpDir}"`,
      );
      if (result.code !== 0) {
        return {
          success: false,
          error: result.stderr,
        };
      }
      const skills = await this.scanRepositorySkills(
        tmpDir,
        gitPath,
        repoUrl,
        importMode,
      );
      let selectedSkills = [];
      if (data.installAllSkills) {
        selectedSkills = skills;
      } else if (data?.selectedSkills !== undefined) {
        const normalizeSelection = (value: string) =>
          value
            .replaceAll('\\', '/')
            .replace(/\/SKILL\.md$/i, '')
            .replace(/\/+$/, '');
        selectedSkills = skills.filter((skill) =>
          data.selectedSkills?.some((selected) => {
            const normalized = normalizeSelection(selected);
            return (
              normalized === normalizeSelection(skill.path) ||
              selected === skill.id ||
              selected === skill.name
            );
          }),
        );
      } else if (
        data.repo_or_url.endsWith('/SKILL.md') &&
        skills.length === 1
      ) {
        selectedSkills = [skills[0]];
      }

      if (selectedSkills.length === 0) {
        await fs.promises.rm(tmpDir, { recursive: true, force: true });
        return {
          success: false,
          error: 'No skills selected',
        };
      }

      const replaceSkillIds = [...new Set(data.replaceSkillIds || [])];
      const isReplacingSkillGroup = replaceSkillIds.length > 0;
      if (isReplacingSkillGroup) {
        if (!data.group || data.path) {
          await fs.promises.rm(tmpDir, { recursive: true, force: true });
          return {
            success: false,
            error: 'A global skill group is required for replacement',
          };
        }

        const existingSkills = await this.toolsRepository.findBy({
          id: In(replaceSkillIds),
          type: ToolType.SKILL,
        });
        if (
          existingSkills.length !== replaceSkillIds.length ||
          existingSkills.some((tool) => tool.value?.repo !== data.group)
        ) {
          await fs.promises.rm(tmpDir, { recursive: true, force: true });
          return {
            success: false,
            error: 'Skill group changed before replacement could start',
          };
        }

        for (const skillId of replaceSkillIds) {
          const existing = await this.toolsRepository.findOne({
            where: { id: skillId, type: ToolType.SKILL },
          });
          if (existing) {
            await this.deleteToolInternal(skillId, false);
          }
        }
      }

      const usedFolderNames = new Set<string>();
      const projectSavePath = getGitHubProjectSavePath(
        skillsPath,
        parsedSource.owner,
        parsedSource.repo,
      );
      if (importMode === 'project') {
        await fs.promises.rm(projectSavePath, { recursive: true, force: true });
        await fs.promises.mkdir(path.dirname(projectSavePath), {
          recursive: true,
        });
        await copyDirectoryWithoutGit(tmpDir, projectSavePath);
        await writeSkillProject(
          projectSavePath,
          selectedSkills.map((selectedSkill) => ({
            path: skillManifestRelativePath(
              tmpDir,
              path.join(tmpDir, selectedSkill.path),
            ),
            name: selectedSkill.id,
          })),
        );
      }

      for (const selectedSkill of selectedSkills) {
        const folderName = getInstalledSkillFolderName(
          path.join(tmpDir, selectedSkill.path),
          tmpDir,
          parsedSource.repo,
          usedFolderNames,
        );
        const savePath =
          importMode === 'project'
            ? path.join(projectSavePath, selectedSkill.path)
            : getGitHubSkillSavePath(
                skillsPath,
                parsedSource.owner,
                parsedSource.repo,
                folderName,
              );
        if (importMode !== 'project') {
          await fs.promises.rm(savePath, { recursive: true, force: true });
          await fs.promises.mkdir(path.dirname(savePath), { recursive: true });
          await fs.promises.cp(path.join(tmpDir, selectedSkill.path), savePath, {
            recursive: true,
          });
        }
        const source = [
          repoUrl.replace(/\/+$/, ''),
          'tree/main',
          selectedSkill.path.replaceAll('\\', '/'),
          'SKILL.md',
        ]
          .filter(Boolean)
          .join('/');
        const relativeInstallPath = path
          .relative(skillsPath, savePath)
          .replaceAll('\\', '/');
        if (!data.path) {
          const toolId = `${ToolType.SKILL}:local:${selectedSkill.id}`;
          await this.removeMovedGlobalSkillDir(toolId, savePath);
          const tool = new Tools(
            toolId,
            selectedSkill.id,
            ToolType.SKILL,
          );
          tool.isActive = true;
          tool.value = {
            path: savePath,
            source: source,
            repo:
              data.group === undefined
                ? repoUrl
                : data.group || undefined,
            installMode: importMode,
            projectRoot:
              importMode === 'project' ? projectSavePath : undefined,
          };
          await this.toolsRepository.save(tool);
          if (!isReplacingSkillGroup) {
            await appManager.sendEvent(ToolEvent.ToolListUpdated, {
              id: `${ToolType.SKILL}:local:${selectedSkill.id}`,
              status: 'created',
            });
          }
        } else {
          const skilljson = await fs.promises.readFile(path.join(skillsPath, 'skills.json'), 'utf-8').catch(() => '[]');
          let skilljsonData = JSON.parse(skilljson);
          const skillId = `${ToolType.SKILL}:local:${selectedSkill.id}`
          skilljsonData = skilljsonData.filter((x: any) => x.id !== skillId);
          skilljsonData.push({
            source,
            name: relativeInstallPath,
            id: skillId,
          });
          await fs.promises.writeFile(path.join(skillsPath, 'skills.json'), JSON.stringify(skilljsonData, null, 2));
        }
      }

      await fs.promises.rmdir(tmpDir, { recursive: true });
      if (isReplacingSkillGroup) {
        await appManager.sendEvent(ToolEvent.ToolListUpdated, {
          id: data.group,
          status: 'updated',
        });
      }
      // await appManager.toast('Skills install successfully', { type: 'success' });
      return {
        success: true,
      };
    } else if (files && files.length > 0) {
      const skills = [];
      for (const file of files) {
        const fileName = path.basename(file);
        const skill = await skillManager.parseSkill(file);
        const skillName = skill.name.toLowerCase().replaceAll(' ', '-');
        if (!data.path) {
          const id = `${ToolType.SKILL}:${skillName}`;
          if (await this.toolsRepository.findOne({ where: { id } })) {
            throw new Error(`Skill ${skillName} already exists`);
          }
          const tool = new Tools(
            `${ToolType.SKILL}:local:${skillName}`,
            skillName,
            ToolType.SKILL,
          );
          // tool.description = skill.description;
          const savePath = this.getGlobalSkillSavePath(skillName, groupDir);
          tool.value = {
            path: savePath,
            repo: data.group || undefined,
          };
          tool.isActive = true;
          // await this.toolsRepository.save(localSkill);
          skills.push({ tool, importPath: file, savePath });
          await this.removeMovedGlobalSkillDir(tool.id, savePath, file);
          const skill = await skillManager.parseSkill(file, savePath);


          // tool.name = skill.name;
          await this.toolsRepository.save(tool);
          await appManager.sendEvent(ToolEvent.ToolListUpdated, {
            id: skill.id,
            status: 'created',
          });
        } else {
          await skillManager.parseSkill(file, path.join(skillsPath, skillName));


          const skilljson = await fs.promises.readFile(path.join(skillsPath, 'skills.json'), 'utf-8').catch(() => '[]');
          let skilljsonData = JSON.parse(skilljson);
          const skillId = `${ToolType.SKILL}:local:${skillName}`
          skilljsonData = skilljsonData.filter((x: any) => x.id !== skillId);
          skilljsonData.push({
            name: skillName,
            id: skillId,
          });
          await fs.promises.writeFile(path.join(skillsPath, 'skills.json'), JSON.stringify(skilljsonData, null, 2));
        }
      }
      // await appManager.toast('Skills install successfully', { type: 'success' });
      return {
        success: true,
      };
    } else if (dirs && dirs.length > 0) {
      for (const dir of dirs) {
        const skillDir = await this.findSkillDirectory(dir);
        const hiddenSkillDir =
          path.basename(path.resolve(dir)).startsWith('.') ||
          (skillDir &&
            hasHiddenPathSegment(path.relative(path.resolve(dir), skillDir)));
        if (skillDir && !hiddenSkillDir) {
          const skills = await this.getSkillsInDir(dir);
          for (const skill of skills) {
            const skillMdPath = path.join(skill, 'SKILL.md');
            const skillMd = await fs.promises.readFile(skillMdPath, 'utf-8').catch(() => '');
            const skillMdData = matter(skillMd);
            const skillName = path.basename(skill);
            const savePath = this.getGlobalSkillSavePath(skillName, groupDir);
            await this.removeMovedGlobalSkillDir(
              `${ToolType.SKILL}:local:${skillName}`,
              savePath,
              skill,
            );
            await fs.promises.cp(skill, savePath, { recursive: true });
            const tool = new Tools(
              `${ToolType.SKILL}:local:${skillName}`,
              skillName,
              ToolType.SKILL,
            );
            tool.value = {
              path: savePath,
              repo: data.group || undefined,
            };
            tool.description = skillMdData.data.description;
            tool.isActive = true;
            await this.toolsRepository.save(tool);
            await appManager.sendEvent(ToolEvent.ToolListUpdated, {
              id: tool.id,
              status: 'created',
            });
          }
        }
      }
      // await appManager.toast('Skills install successfully', { type: 'success' });
      return {
        success: true,
      };

    } else {
      return {
        success: false,
        error: 'Invalid input',
      };
    }
  }

  @channel(ToolChannel.SearchSkills)
  public async searchSkills(query: string, limit: number = 10) {
    try {
      const url = `https://skills.sh/api/search?q=${encodeURIComponent(query)}&limit=${limit}`;
      const res = await fetch(url);
      if (!res.ok) {
        return { success: false, skills: [], error: `API error: ${res.status}` };
      }
      const data = (await res.json()) as {
        skills: Array<{
          id: string;
          name: string;
          installs: number;
          source: string;
        }>;
      };
      return {
        success: true,
        skills: (data.skills || []).map((skill) => ({
          name: skill.name,
          slug: skill.id,
          source: skill.source || '',
          installs: skill.installs,
        })),
      };
    } catch (err) {
      return { success: false, skills: [], error: err.message };
    }
  }

  async buildTool(
    toolId?: string,
    config?: any,
  ): Promise<BaseTool | BaseTool[]> {
    const tools = await this.buildTools([toolId], { [toolId]: config });

    return (
      tools[toolId.substring(ToolType.BUILD_IN.length + 1)] ??
      Object.values(tools)
    );
  }

  /**
   * Build tools
   * @param toolIds - Tool ids (eg: ['${ToolType.BUILD_IN}:Skill', '${ToolType.BUILD_IN}:Read])
   * @param config - Tool config
   * @returns Tools
   */
  async buildTools(
    toolIds?: string[],
    config?: Record<string, any>,
    options: {
      requireApproval?: boolean;
    } = {
        requireApproval: false
      }
  ): Promise<Record<string, BaseTool>> {
    if (!toolIds) return {};
    const tools = {};
    const toolEntities = await this.toolsRepository.find({
      where: { type: ToolType.BUILD_IN, id: In(toolIds) },
    });
    for (const toolName of toolIds) {
      if (toolName.startsWith(`${ToolType.BUILD_IN}:`)) {
        let tool = this.builtInTools.find((x) => x.id === toolName);
        if (!tool) {
          tool = this.builtInTools.find(
            (x) =>
              x.isToolkit &&
              x.tools.find(
                (x) => x.id == toolName.substring(ToolType.BUILD_IN.length + 1),
              ),
          );
        }

        if (!tool) continue;

        let params = config?.[tool.id];
        if (params === undefined) {
          params = toolEntities.find((x) => x.id === toolName)?.value;
        }
        if (!tool.isToolkit) {
          const newTool = new tool.classType(params) as BaseTool;
          const t = createTool({
            ...newTool,
            id: tool.id.substring(ToolType.BUILD_IN.length + 1),
            requireApproval: options?.requireApproval ?? false,
          });

          tools[t.id] = t;
        } else {
          const subToolConfig = config?.[toolName] ?? {}
          const toolEntity = toolEntities.find((x) => x.id === toolName);
          const toolKitEntity = await this.toolsRepository.findOne({
            where: { type: ToolType.BUILD_IN, id: tool.id },
          });
          const newToolkit = new tool.classType({
            [toolEntity.name]: { ...((toolEntity.value ?? toolKitEntity.value) ?? {}), ...subToolConfig },
          }) as BaseToolkit;
          for (const _tool of newToolkit.tools) {
            if (_tool.id == toolName.substring(ToolType.BUILD_IN.length + 1)) {
              const t = createTool({
                ..._tool,
                id: _tool.id,
                requireApproval: options?.requireApproval ?? false,
              });
              tools[t.id] = t;
            }
          }
        }
      } else if (toolName.startsWith(`${ToolType.MCP}:`)) {
        const mcpClients = this.mcpClients.filter((x) => x.status == 'running');
        for (const mcpClient of mcpClients) {
          const mcpTools = await loadMcpTools(mcpClient);
          const keys = Object.keys(mcpTools).filter(
            (x) => `${ToolType.MCP}:${x}` == toolName,
          );
          for (const key of keys) {
            const t = mcpTools[key];
            tools[t.id] = t;
          }
        }
      }
    }
    return tools;
  }

}

export const toolsManager = new ToolsManager();
