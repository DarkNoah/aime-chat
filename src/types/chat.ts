import { UIMessage } from '@ai-sdk/react';
import { Agent, UIMessageWithMetadata } from '@mastra/core/agent';
import { CallSettings, ChatStatus, LanguageModelUsage } from 'ai';
import { StorageThreadType } from '@mastra/core/memory';
import type { SharedV2ProviderOptions } from '@ai-sdk/provider';
import type { AnthropicProviderOptions } from '@ai-sdk/anthropic';
import type { GoogleGenerativeAIProviderOptions } from '@ai-sdk/google';
import type { OpenAIResponsesProviderOptions } from '@ai-sdk/openai';
import type { XaiProviderOptions } from '@ai-sdk/xai';

export type GoalConfig = {
  enable: boolean;
  objective: string;
  status: 'pending' | 'complete' | 'blocked' | null;
};

export type DeleteThreadOptions = {
  deleteWorkspace?: boolean;
};

export type ChatInput = {
  agentId?: string;
  projectId?: string;
  messageId?: string;
  messages: Array<UIMessage | UIMessageWithMetadata>;
  model?: string;
  webSearch?: boolean;
  chatId: string;
  trigger?: string;
  think?: boolean;
  runId?: string;
  subAgents?: string[];
  requireToolApproval: boolean;
  options?: {
    modelSettings: Omit<CallSettings, 'abortSignal'>;
    providerOptions: SharedV2ProviderOptions & {
      anthropic?: AnthropicProviderOptions & Record<string, any>;
      google?: GoogleGenerativeAIProviderOptions & Record<string, any>;
      openai?: OpenAIResponsesProviderOptions & Record<string, any>;
      xai?: XaiProviderOptions & Record<string, any>;
    };
  };
  goal?: GoalConfig;
  approved?: boolean;
  toolCallId?: string;
  resumeData?: Record<string, any>;
};

export enum ChatEvent {
  ChatChunk = 'chat:chat-chunk',
  ChatChanged = 'chat:chat-changed',
  ChatUsage = 'chat:chat-usage',
  ChatUsageChanged = 'chat:chat-usage-changed',
  ChatError = 'chat:chat-error',
  ChatAbort = 'chat:chat-abort',
  ChatStepFinish = 'chat:chat-step-finish',
  ChatPendingMessagesChanged = 'chat:pending-messages-changed',
  ChatThreadChanged = 'chat:chat-thread-changed',
  ChatMessageChanged = 'chat:chat-message-changed',
  BashSessionUpdated = 'chat:bash-session-updated',
  AgentSessionUpdated = 'chat:agent-session-updated',
}

export type BashSessionUpdateEvent =
  | 'started'
  | 'stdout'
  | 'stderr'
  | 'error'
  | 'exited';

export type BashSessionUpdate = {
  event: BashSessionUpdateEvent;
  threadId?: string;
  resourceId?: string;
  bashId: string;
  command: string;
  description?: string;
  directory?: string;
  stdoutDelta?: string;
  stderrDelta?: string;
  errorMessage?: string;
  isExited: boolean;
  exitCode?: number | null;
  processSignal?: string | null;
  timedOut?: boolean;
  pid?: number;
  startTime: string;
  updatedAt: string;
};

export type AgentSessionMessageType = 'text' | 'tool-call' | 'tool-result';

export type AgentSessionMessage = {
  id: string;
  type: AgentSessionMessageType;
  content: string;
  toolCallId?: string;
  toolName?: string;
  isError?: boolean;
  createdAt: string;
};

export type AgentSessionStatus = 'running' | 'completed' | 'failed' | 'aborted';

export type AgentSessionUpdateEvent =
  | 'started'
  | 'message'
  | 'error'
  | 'exited';

export type AgentSessionUpdate = {
  event: AgentSessionUpdateEvent;
  threadId?: string;
  resourceId?: string;
  sessionId: string;
  subagentThreadId: string;
  description: string;
  prompt: string;
  subagentType: string;
  message?: AgentSessionMessage;
  result?: string;
  errorMessage?: string;
  status: AgentSessionStatus;
  isExited: boolean;
  startTime: string;
  updatedAt: string;
};

export enum ThreadEvent {
  ThreadCreated = 'thread:thread-created',
}

export type ThreadState = StorageThreadType & {
  messages?: UIMessage[];
  //mastraDBMessages: MastraDBMessage[];
  status: ChatStatus;
  error?: Error;
  historyMessagesCount?: number;
};

export enum ChatChangedType {
  Start = 'start',
  Finish = 'finish',
  TitleUpdated = 'title-updated',
}

export type ChatThread = {
  id: string;
  title: string;
  status: 'idle' | 'streaming';
};

export enum ChatPreviewType {
  WEB_PREVIEW = 'webPreview',
  CANVAS = 'canvas',
  TOOL_RESULT = 'tool-result',
  MESSAGES = 'messages',
  TODO = 'todo',
  USAGE = 'usage',
  FILE_SYSTEM = 'file-system',
  PROJECT = 'project',
  TIMELINE = 'timeline',
}

export type ChatFilePreviewRequest = {
  threadId: string;
  filePath: string;
};

export type ChatPreviewData = {
  previewPanel: ChatPreviewType;
  webPreviewUrl?: string;
  webPreviewRequest?: { threadId: string; url: string };
  filePreviewRequest?: ChatFilePreviewRequest;
  todos?: {
    content: string;
    status: 'pending' | 'in_progress' | 'completed';
    activeForm: string;
  }[];
  tasks?: ChatTask[];
};

export type ChatTask = {
  taskId: string;
  subject: string;
  description?: string;
  status: 'pending' | 'in_progress' | 'completed';
  activeForm?: string;
  metadata?: Record<string, any>;
  blockedBy?: string[];
  blocks?: string[];
  owner?: string;
};
export type ChatTodo = {
  content: string;
  status: 'pending' | 'in_progress' | 'completed';
  activeForm: string;
};

export type ChatRequestContext = {
  model?: string;
  goal?: GoalConfig;
  threadId?: string;
  projectId?: string;
  resourceId?: string;
  /** The tools, skills and MCP tools the current agent resolved to; set by buildAgent. */
  tools?: string[];
  subAgents?: string[];
  agentId?: string;
  todos?: ChatTodo[];
  tasks?: ChatTask[];
  maxContextSize?: number;
  workspace?: string;
  think?: boolean;
  chunks?: { runId: string; text: string };
  additionalInstructions?: string;
  assistantSoul?: string;
  skillsLoaded?: string[];
  fileLastReadTime?: Record<string, number>;
  compressedMessage?: string;
  usage?: LanguageModelUsage;
  suspended?: boolean;
  isSubAgent?: boolean;
};

export const DEFAULT_RESOURCE_ID = 'default';
export const DEFAULT_TITLE = 'New Thread';

export type ChatSubmitOptions = {
  model?: string;
  webSearch?: boolean;
  think?: boolean;
  goal?: GoalConfig;
  subAgents?: string[];
  approved?: boolean;
  toolCallId?: string;
  resumeData?: Record<string, any>;
  requireToolApproval?: boolean;
  runId?: string;
  threadId?: string;
  agentId?: string;
  projectId?: string;
};

export type ChatMessageInjectionMode = 'immediate' | 'after-session';

export type PendingChatMessageInput = {
  id: string;
  chatId: string;
  message: UIMessage;
  options?: ChatSubmitOptions;
  injectionMode?: ChatMessageInjectionMode;
  /** @deprecated Use injectionMode. Kept for renderer IPC compatibility. */
  immediate?: boolean;
};

/** A queued user message as shown in the composer's pending list. */
export type PendingChatMessage = {
  id: string;
  message: UIMessage;
  /** Held back from injection while the user edits it. */
  editing: boolean;
};

export type PendingChatMessagesChangedEvent = {
  chatId: string;
  messages: PendingChatMessage[];
};

export type UpdatePendingMessageInput = {
  text?: string;
  editing?: boolean;
};

export type EnqueueChatMessageInput = Omit<
  PendingChatMessageInput,
  'id' | 'message'
> & {
  id?: string;
  message: Omit<UIMessage, 'id'> & { id?: string };
};

export type EnqueueChatMessageResult = {
  id: string;
  chatId: string;
  status: 'queued' | 'updated' | 'started';
};

export const ChatSlashCommandConfig = [
  {
    id: 'compact',
    label: 'compact',
    description: 'Compact the current messages',
    instant: true,
  },
  {
    id: 'goal',
    label: 'goal',
    description: 'Set or view the goal for a long-running task',
  },
];

export type ChatCallbackEvent = {
  onStepFinish?: (event: any) => Promise<void>;
  onToolCall?: (toolCall: {
    toolName: string;
    toolCallId: string;
    input: any;
  }) => Promise<void>;
  onToolCallUpdate?: (
    toolCallUpdate: {
      toolCallId: string;
      output: any;
    },
    status: 'pending' | 'completed' | 'failed',
  ) => Promise<void>;
  onPlanUpdate?: (plans: ChatTask[]) => Promise<void>;
  onAgentChanged?: (agent: Agent) => Promise<void>;
  onError?: (error: string) => Promise<void>;
  onUsage?: (usage: LanguageModelUsage, maxTokens?: number) => Promise<void>;
  onStart?: () => Promise<void>;
  onEnd?: () => Promise<void>;
  onChunk?: (chunk: string) => Promise<void>;
  onThought?: (chunk: string) => Promise<void>;
  onThreadChanged?: (thread: ChatThread) => Promise<void>;
};
