import { RequestContext } from '@mastra/core/request-context';
import type { MemoryConfig } from '@mastra/core/memory';
import { ChatRequestContext } from './chat';

export type BuildAgentParams = {
  requireApproval?: boolean;
  /** Runtime additions on top of the agent's resolved tools (e.g. goal tools, slash-invoked skills). */
  tools?: string[];
  subAgents?: string[];
  modelId: string;
  requestContext?: RequestContext<ChatRequestContext>;
  instructions?: string;
  disableTools?: string[];
  /** Build the agent with no tools at all, e.g. for title generation. */
  withoutTools?: boolean;
  // disableSubAgent?: boolean;
  maxRetries?: number;
  observationalMemory?: MemoryConfig['observationalMemory'];
};

export enum AgentToolMode {
  /** Load every globally enabled tool, MCP server and skill (or a built-in agent's preset). */
  INHERIT = 'inherit',
  /** Load only the globally enabled items listed in the agent's `tools`. */
  CUSTOM = 'custom',
}

export type Agent = {
  id?: string;
  name?: string;
  description?: string;
  instructions?: string;
  toolMode?: AgentToolMode;
  /** Tools, MCP servers and skills enabled in custom mode; ignored in inherit mode. */
  tools?: string[];
  /** What inherit mode loads with the current global settings (read-only). */
  defaultTools?: string[];
  subAgents?: string[];
  suggestions?: string[];
  isActive?: boolean;
  tags?: string[];
  isHidden?: boolean;
  /** Experts page visibility only; defaults to true. */
  isVisible?: boolean;
  type?: string;
  defaultModelId?: string;
  greeting?: string;
};

export enum AgentTags {
  CODE = 'code',
  WORK = 'work',
}

export enum AgentType {
  BUILD_IN = 'build_in',
  CUSTOM = 'custom',
  A2A = 'a2a',
}
