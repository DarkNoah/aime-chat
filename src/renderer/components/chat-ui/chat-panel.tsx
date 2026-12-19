/* eslint-disable no-await-in-loop */
/* eslint-disable no-underscore-dangle */
import type { InlineChatImage } from '@/renderer/lib/inline-chat-image';
import { useGlobal } from '@/renderer/hooks/use-global';
import { MarkdownLinkContext } from '../ai-elements/streamdown/lib/link';
import { useTheme } from 'next-themes';
import React, {
  ForwardedRef,
  Fragment,
  ReactNode,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useTranslation } from 'react-i18next';
import { ChatInput, ChatInputRef } from './chat-input';
import { shouldShowManualRetry } from './chat-retry';
import { isThreadReasoning } from './chat-thinking';
import { LanguageModelUsage, ToolUIPart, UIMessage } from 'ai';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  ChatChangedType,
  ChatEvent,
  type ChatMessageInjectionMode,
  ChatPreviewData,
  ChatPreviewType,
  ChatSubmitOptions,
  ThreadState,
  GoalConfig,
} from '@/types/chat';
import { ChatPreview } from './chat-preview';
import { ChatUsage } from './chat-usage';
import { ChatAgentSelector } from './chat-agent-selector';
import { ChatGoalBanner } from './chat-goal-banner';
import {
  Conversation,
  ConversationContent,
  ConversationEmptyState,
  ConversationScrollButton,
} from '../ai-elements/conversation';
import {
  BrainIcon,
  ClockIcon,
  CopyIcon,
  MessageSquareIcon,
  RefreshCwIcon,
  SendIcon,
  XIcon,
} from 'lucide-react';
import { Agent } from '@/types/agent';
import {
  persistProjectDefaultModel,
  readLastPersonalChatModel,
  resolveChatUiModel,
  writeLastPersonalChatModel,
} from '@/renderer/lib/chat-default-model';
import toast from 'react-hot-toast';
import { useChat as useAiSdkChat } from '@ai-sdk/react';
import { IpcChatTransport } from '@/renderer/pages/chat/ipc-chat-transport';
import { PromptInputMessage } from '../ai-elements/prompt-input';
import {
  Source,
  Sources,
  SourcesContent,
  SourcesTrigger,
} from '../ai-elements/sources';
import {
  Message,
  MessageAction,
  MessageActions,
  MessageContent,
  MessageResponse,
} from '../ai-elements/message';
import {
  IconAlertCircle,
  IconArrowDown,
  IconArrowUp,
} from '@tabler/icons-react';
import { Label } from '../ui/label';
import {
  ToolApproval,
  ToolMessage,
  ToolMessageApproval,
  ToolSuspended,
} from './tool-message';
import {
  ToolCallChain,
  type ToolCallChainItem,
} from './tool-message/tool-call-chain';
import { splitChatMessageParts } from './chat-tool-grouping';
import {
  ChatMessageAttachment,
  ChatMessageAttachments,
} from './chat-message-attachment';
import {
  parseChatMessageAttachment,
  toChatMessageAttachmentPart,
} from './chat-message-attachment-parser';
import { Loader } from '../ai-elements/loader';
import { Shimmer } from '../ai-elements/shimmer';
import { Alert, AlertDescription, AlertTitle } from '../ui/alert';
import { cn } from '@/renderer/lib/utils';
// import { useThread } from '@/renderer/hooks/useChatStore';
import { nanoid } from '@/utils/nanoid';
import { useChat } from '@/renderer/hooks/use-chat';
import { useShallow } from 'zustand/react/shallow';
import { useThreadStore } from '@/renderer/store/use-thread-store';
import { eventBus } from '@/renderer/lib/event-bus';
import { Button } from '../ui/button';
import { Badge } from '../ui/badge';
import { ChatEmpty, TemplateItem } from './chat-empty';
import { WindowModeToggle } from './window-mode-toggle';
import {
  escapeChatFileSelectionMarkup,
  parseChatFileSelectionSegments,
  type ChatFileSelectionReference,
} from '@/renderer/lib/chat-file-selection';
import { ChatFileSelectionCard } from './chat-file-selection-card';
import {
  buildReplaySequence,
  ChatReplayButton,
  ChatReplayControls,
  isReplayableMessage,
  useChatReplay,
} from './chat-replay';

type ChatMessageItemProps = {
  message: UIMessage;
  responseDurationMs?: number;
  theme: string | undefined;
  threadId?: string;
  interruptedLabel: string;
  onResumeChat: (
    runId: string,
    toolCallId: string,
    approved?: boolean,
    resumeData?: Record<string, any>,
  ) => void;
  onToolMessageClick?: (toolMessage: ToolUIPart) => void;
};

type PendingChatSubmit = {
  id: string;
  message: PromptInputMessage;
  uiMessage: UIMessage;
  options: ChatSubmitOptions;
  createdAt: number;
  immediate?: boolean;
};

type ChatRetryState = {
  attempt: number;
  maxRetries: number;
  delay: number;
  error?: string;
};

const EMPTY_MESSAGES: UIMessage[] = [];

const isRenderableMessagePart = (part: any) =>
  part.type === 'text' || part.type.startsWith('tool-');

const getSelectionFileName = (path: string) =>
  path
    .replace(/[\\/]+$/, '')
    .split(/[\\/]/)
    .pop() || path;

const getPendingMessageSummary = (text?: string) => {
  if (!text) return 'Sent with attachments';

  const segments = parseChatFileSelectionSegments(text);
  if (!segments.some((segment) => segment.type === 'file-selection')) {
    return text;
  }

  const plainText = segments
    .filter((segment) => segment.type === 'text')
    .map((segment) => segment.text)
    .join(' ')
    .trim();
  if (plainText) return plainText;

  return segments
    .filter((segment) => segment.type === 'file-selection')
    .map(({ reference }) => {
      const name = getSelectionFileName(reference.sourcePath);
      return reference.startLine === undefined
        ? name
        : `${name} ${reference.startLine}\u2013${reference.endLine}`;
    })
    .join(', ');
};

const getUserMessageCreatedAtMs = (message: UIMessage) => {
  const createdAt = (message.metadata as any)?.createdAt;
  if (!createdAt) return undefined;

  const timestamp =
    createdAt instanceof Date
      ? createdAt.getTime()
      : new Date(createdAt).getTime();
  return Number.isFinite(timestamp) ? timestamp : undefined;
};

const getAssistantMessageCreatedAtMs = (message: UIMessage) => {
  const lastPart = message.parts[message.parts.length - 1] as any;
  const createdAt =
    lastPart?.callProviderMetadata?.mastra?.createdAt ||
    lastPart?.providerMetadata?.mastra?.createdAt;
  if (createdAt === undefined || createdAt === null) return undefined;

  const timestamp = Number(createdAt);
  return Number.isFinite(timestamp) ? timestamp : undefined;
};

const getPreviousUserMessageCreatedAtMs = (
  messages: UIMessage[],
  currentIndex: number,
) => {
  for (let index = currentIndex - 1; index >= 0; index -= 1) {
    if (messages[index].role === 'user') {
      return getUserMessageCreatedAtMs(messages[index]);
    }
  }
  return undefined;
};

const formatResponseDuration = (durationMs: number) => {
  if (durationMs < 1000) return `${durationMs}ms`;
  if (durationMs < 60_000) return `${(durationMs / 1000).toFixed(1)}s`;

  const minutes = Math.floor(durationMs / 60_000);
  const seconds = Math.floor((durationMs % 60_000) / 1000);
  return seconds > 0 ? `${minutes}m ${seconds}s` : `${minutes}m`;
};

const ChatMessageItem = React.memo(
  ({
    message,
    responseDurationMs,
    theme,
    threadId,
    interruptedLabel,
    onResumeChat,
    onToolMessageClick,
  }: ChatMessageItemProps) => {
    if (!message.parts.find(isRenderableMessagePart)) {
      return null;
    }

    const getToolChainItem = (part: ToolUIPart): ToolCallChainItem => {
      let approvalData: ToolApproval | undefined;
      let suspendedData: ToolSuspended | undefined;
      let isSuspended = false;
      const metadata = message?.metadata as any;

      if (part.state === 'input-available') {
        const pendingToolApproval =
          metadata?.pendingToolApprovals?.[part.type.substring('tool-'.length)];
        const suspendedTool =
          metadata?.suspendedTools?.[part.type.substring('tool-'.length)];

        approvalData = message.parts.find(
          (p) =>
            p.type === 'data-tool-call-approval' &&
            p.data.toolCallId === part?.toolCallId,
        )?.data;
        if (
          !approvalData &&
          pendingToolApproval &&
          pendingToolApproval.toolCallId === part?.toolCallId
        ) {
          approvalData = pendingToolApproval;
        }

        suspendedData = message.parts.find(
          (p: any) =>
            p.type === 'data-tool-call-suspended' &&
            p.data?.toolCallId === part?.toolCallId,
        )?.data;

        if (
          !suspendedData &&
          suspendedTool &&
          suspendedTool.toolCallId === part?.toolCallId
        ) {
          suspendedData = suspendedTool;
        }

        if (approvalData) {
          approvalData.type = 'approval';
          isSuspended = true;
        }

        if (suspendedData) {
          isSuspended = true;
        }
      }

      return {
        type: 'tool',
        part,
        approvalData,
        suspendedData,
        isSuspended,
      };
    };

    const renderPart = (part, i) => {
      if (
        part.type === 'text' &&
        part.text.trim() &&
        !part.text.trim().startsWith('<system-reminder>')
      ) {
        if (part.text.trim() === '[Request interrupted by user]') {
          return (
            <Alert className="w-fit bg-muted p-2" key={`${message.id}-${i}`}>
              <AlertTitle className="text-xs flex gap-1 items-center">
                <IconAlertCircle size={16}></IconAlertCircle>
                {interruptedLabel}
              </AlertTitle>
            </Alert>
          );
        }

        const parsedAttachment = parseChatMessageAttachment(part.text);
        if (parsedAttachment) {
          if (
            parsedAttachment?.mimeType?.startsWith('image/') ||
            parsedAttachment?.mimeType?.startsWith('audio/') ||
            parsedAttachment?.mimeType?.startsWith('video/')
          ) {
            return null;
          }
          return (
            <ChatMessageAttachments
              className={`mb-2 ${message.role === 'user' ? 'ml-auto' : 'ml-0'}`}
              key={`${message.id}-${i}`}
            >
              <ChatMessageAttachment
                data={toChatMessageAttachmentPart(parsedAttachment)}
              />
            </ChatMessageAttachments>
          );
        }

        if (part.text.trim() === '</attachment>') {
          return null;
        }

        const textSegments =
          message.role === 'user'
            ? parseChatFileSelectionSegments(part.text)
            : [{ type: 'text' as const, text: part.text }];

        return (
          <Fragment key={`${message.id}-${i}`}>
            {textSegments.map((segment, segmentIndex) => {
              if (segment.type === 'file-selection') {
                return (
                  <Message
                    from={message.role}
                    key={`${message.id}-${i}-selection-${segmentIndex}`}
                  >
                    <ChatFileSelectionCard
                      className="max-w-full"
                      reference={segment.reference}
                    />
                  </Message>
                );
              }

              if (!segment.text.trim()) return null;
              return (
                <Message
                  from={message.role}
                  key={`${message.id}-${i}-text-${segmentIndex}`}
                >
                  <MessageContent>
                    <MessageResponse
                      messageRole={message.role}
                      className={`text-xs wrap-break-word ${message.role === 'user' ? 'whitespace-break-spaces' : ''}`}
                      mermaidConfig={{
                        theme: theme === 'dark' ? 'dark' : 'forest',
                      }}
                    >
                      {escapeChatFileSelectionMarkup(segment.text)}
                    </MessageResponse>
                  </MessageContent>
                </Message>
              );
            })}

            <MessageActions
              className={
                message.role === 'user' ? 'justify-end' : 'justify-start'
              }
            >
              {message.role === 'user' && (
                <MessageAction
                  onClick={() => navigator.clipboard.writeText(part.text)}
                  label="Copy"
                >
                  <CopyIcon className="size-3" />
                </MessageAction>
              )}

              {message?.parts.length === i + 1 &&
                message.role === 'assistant' &&
                message.metadata?.usage?.inputTokens &&
                message.metadata?.usage?.outputTokens && (
                  <small className="text-xs text-gray-500 flex flex-row gap-1 items-center">
                    <Label>tokens: </Label>
                    {message.metadata?.usage?.inputTokens && (
                      <span className="flex flex-row gap-1 items-center">
                        <IconArrowUp size={10}></IconArrowUp>
                        {message.metadata?.usage?.inputTokens}
                      </span>
                    )}

                    {message.metadata?.usage?.outputTokens && (
                      <span className="flex flex-row gap-1 items-center">
                        <IconArrowDown size={10}></IconArrowDown>
                        {message.metadata?.usage?.outputTokens}
                      </span>
                    )}
                  </small>
                )}
            </MessageActions>
          </Fragment>
        );
      }

      if (part.type.startsWith('tool-')) {
        const item = getToolChainItem(part as ToolUIPart);
        return (
          <div className="flex flex-col" key={`${message.id}-${i}`}>
            <ToolMessage
              part={item.part}
              threadId={threadId}
              isSuspended={item.isSuspended}
              onResume={(value) => {
                if (item.suspendedData?.runId) {
                  onResumeChat(
                    item.suspendedData.runId,
                    item.part?.toolCallId,
                    undefined,
                    value,
                  );
                }
              }}
              suspendedData={item.suspendedData}
              onClick={() => {
                onToolMessageClick?.(item.part);
              }}
            ></ToolMessage>
            {item.approvalData && (
              <ToolMessageApproval
                approval={item.approvalData}
                onReject={() => {
                  onResumeChat(
                    item.approvalData!.runId,
                    item.part?.toolCallId,
                    false,
                  );
                }}
                onAccept={() => {
                  onResumeChat(
                    item.approvalData!.runId,
                    item.part?.toolCallId,
                    true,
                  );
                }}
              />
            )}
          </div>
        );
      }

      return null;
    };

    const renderParts = (parts: typeof message.parts) => {
      return splitChatMessageParts(parts).map((item) => {
        if (item.type === 'chain') {
          return (
            <ToolCallChain
              key={`${message.id}-chain-${item.start}`}
              items={item.parts.map((part) =>
                getToolChainItem(part as ToolUIPart),
              )}
              threadId={threadId}
              onResumeChat={onResumeChat}
              onToolMessageClick={onToolMessageClick}
            />
          );
        }
        return renderPart(item.part, item.index);
      });
    };

    return (
      <div className="flex flex-col gap-2 mt-2">
        {renderParts(message.parts)}
        <ChatMessageAttachments
          className={`mb-2 ${message.role === 'user' ? 'ml-auto' : 'ml-0'}`}
        >
          {message.parts
            ?.filter((p) => p.type === 'file')
            .map((part, i) => {
              return (
                <ChatMessageAttachment data={part} key={`${message.id}-${i}`} />
              );
            })}
        </ChatMessageAttachments>
        {message.role === 'assistant' && responseDurationMs !== undefined && (
          <MessageActions className="justify-start">
            <small className="flex items-center gap-1 text-xs text-gray-500">
              <ClockIcon className="size-3" />
              <span>耗时 {formatResponseDuration(responseDurationMs)}</span>
            </small>
          </MessageActions>
        )}
      </div>
    );
  },
  (prev, next) =>
    prev.message === next.message &&
    prev.responseDurationMs === next.responseDurationMs &&
    prev.theme === next.theme &&
    prev.threadId === next.threadId &&
    prev.interruptedLabel === next.interruptedLabel &&
    prev.onToolMessageClick === next.onToolMessageClick &&
    prev.onResumeChat === next.onResumeChat,
);

ChatMessageItem.displayName = 'ChatMessageItem';

export type ChatPanelProps = {
  children?: React.ReactNode;
  projectId?: string;
  threadId?: string;
  className?: string;
  inputActions?: ReactNode;
  onToolMessageClick?: (toolMessage: ToolUIPart) => void;
  onSubmit?: (message: PromptInputMessage, options?: ChatSubmitOptions) => void;
  onThreadChanged?: (thread: ThreadState) => void;
};
export interface ChatPanelRef {
  sendMessage: (
    message: PromptInputMessage,
    options?: ChatSubmitOptions,
  ) => void;
  insertFileSelections: (references: ChatFileSelectionReference[]) => void;
  addImages: (images: InlineChatImage[]) => void;
  setAgentId: (agentId: string) => void;
}

export const ChatPanel = React.forwardRef<ChatPanelRef, ChatPanelProps>(
  (props: ChatPanelProps, ref: ForwardedRef<ChatPanelRef>) => {
    const {
      children,
      projectId,
      threadId,
      className,
      inputActions,
      onToolMessageClick,
      onSubmit,
      onThreadChanged,
    } = props;
    const threadState = useThreadStore(
      useShallow((s) => s.threadStates[threadId]),
    );
    const updateThreadState = useThreadStore((s) => s.updateThreadState);
    const markdownLinkContext = useMemo(
      () => ({
        threadId,
        workspace: threadState?.metadata?.workspace as string | undefined,
      }),
      [threadId, threadState?.metadata?.workspace],
    );
    const [compressing, setCompressing] = useState(false);
    const [retrying, setRetrying] = useState<ChatRetryState | undefined>();

    const {
      ensureThread,
      unregisterThread,
      sendMessage,
      setMessages,
      stop,
      clearMessages,
      clearError,
    } = useChat();
    const { appInfo } = useGlobal();
    const { theme } = useTheme();
    const { t } = useTranslation();
    const chatInputRef = useRef<ChatInputRef>(null);
    const [runId, setRunId] = useState<string | undefined>();
    const [usage, setUsage] = useState<
      | {
          usage: LanguageModelUsage;
          model: string;
          modelId?: string;
          maxTokens: number;
        }
      | undefined
    >();
    const [agent, setAgent] = useState<Agent | undefined>();
    const [modelId, setModelId] = useState<string | undefined>();
    const [agentId, setAgentId] = useState<string | undefined>();
    const [requireToolApproval, setRequireToolApproval] = useState(false);
    const [suggestions, setSuggestions] = useState<string[] | undefined>();
    const [historyMessages, setHistoryMessages] = useState<UIMessage[]>([]);
    const [pendingSubmits, setPendingSubmits] = useState<PendingChatSubmit[]>(
      [],
    );
    const pendingSubmitsRef = useRef<PendingChatSubmit[]>([]);
    const [fetching, setFetching] = useState(false);
    const liveMessages = threadState?.messages ?? EMPTY_MESSAGES;
    const isChatInProgress =
      threadState?.status === 'streaming' ||
      threadState?.status === 'submitted';
    const loadReplayHistory = useCallback(async () => {
      if (!threadId) return EMPTY_MESSAGES;

      const data = await window.electron.mastra.getThreadMessages({
        threadId,
        resourceId: `${threadState?.resourceId || 'default'}.history`,
        perPage: false,
      });
      return data.messages ?? EMPTY_MESSAGES;
    }, [threadId, threadState?.resourceId]);
    const replay = useChatReplay({
      threadId,
      liveMessages,
      isChatInProgress,
      loadHistory: loadReplayHistory,
    });
    const { exit: exitReplay, start: startReplay } = replay;
    const isReasoning =
      !replay.isActive && isThreadReasoning(liveMessages, threadState?.status);
    const displayedMessages = useMemo(
      () =>
        replay.isActive
          ? replay.visibleMessages
          : buildReplaySequence(historyMessages, liveMessages),
      [historyMessages, liveMessages, replay.isActive, replay.visibleMessages],
    );
    const hasReplaySourceMessages =
      liveMessages.some(isReplayableMessage) ||
      (threadState?.historyMessagesCount ?? 0) > 0;

    const handleStartReplay = useCallback(
      async (intervalMs: number) => {
        try {
          const result = await startReplay(intervalMs);
          if (result === 'empty') toast.error(t('chat.replay_empty'));
        } catch (err) {
          console.error(err);
          toast.error(t('chat.replay_load_failed'));
        }
      },
      [startReplay, t],
    );

    useImperativeHandle(ref, () => ({
      sendMessage: (
        message: PromptInputMessage | undefined,
        options?: ChatSubmitOptions,
      ) => {
        const inputMessage = message
          ? {
              text: message.text || 'Sent with attachments',
              files: message.files,
            }
          : undefined;
        const body = {
          model: options?.model,
          webSearch: options?.webSearch,
          think: options?.think,
          requireToolApproval: options?.requireToolApproval,
          runId,
          threadId,
          agentId,
          projectId,
        };
        sendMessage(threadId, inputMessage, body);
        chatInputRef.current?.attachmentsClear();
      },
      addImages: (images) => chatInputRef.current?.addImages(images),
      insertFileSelections: (references: ChatFileSelectionReference[]) => {
        chatInputRef.current?.insertFileSelections(references);
      },
      setAgentId: (_agentId: string) => {
        setAgentId((prev) => {
          return _agentId;
        });
      },
    }));

    const handleResumeChat = useCallback(
      async (
        _runId: string,
        toolCallId: string,
        approved?: boolean,
        resumeData?: Record<string, any>,
      ) => {
        const options: ChatSubmitOptions = {
          agentId,
          model: modelId,
          runId: _runId,
          projectId,
          threadId,
          approved,
          resumeData,
          toolCallId,
          requireToolApproval,
        };
        sendMessage(threadId, undefined, options);
      },
      [agentId, modelId, projectId, requireToolApproval, sendMessage, threadId],
    );

    const handleRetry = useCallback(() => {
      if (!threadId) {
        return;
      }
      sendMessage(threadId, undefined, {
        agentId,
        model: modelId,
        projectId,
        threadId,
        requireToolApproval,
      });
    }, [
      agentId,
      modelId,
      projectId,
      requireToolApproval,
      sendMessage,
      threadId,
    ]);

    const handleAbort = () => {
      stop(threadId);
    };

    const handleAgentChange = async (_agent: Agent) => {
      console.log('AgentChange', _agent);
      setAgentId(_agent?.id);
      setAgent(_agent);
      setSuggestions(_agent?.suggestions || []);

      if (threadId && threadState) {
        if (_agent?.id !== threadState?.metadata?.agentId) {
          console.log(_agent?.id, threadState);
          await window.electron.mastra.updateThread(threadId, {
            title: threadState?.title,
            metadata: {
              ...threadState?.metadata,
              agentId: _agent?.id,
            },
          });
        }
      }
      if (
        _agent?.greeting &&
        (!threadState || threadState?.messages.length === 0)
      ) {
        if (threadId) {
          setMessages(threadId, [
            {
              id: nanoid(),
              role: 'assistant',
              parts: [{ type: 'text', text: _agent?.greeting }],
            },
          ]);
        }
      }
    };

    const handleModelChanged = async (_modelId: string) => {
      console.log('AgentChange', _modelId);
      setModelId(_modelId);
      if (projectId) {
        if (!(threadId && threadState)) {
          try {
            await persistProjectDefaultModel(projectId, _modelId);
          } catch (err) {
            console.error(err);
          }
        }
      } else {
        writeLastPersonalChatModel(_modelId);
      }
      if (threadId && threadState) {
        await window.electron.mastra.updateThread(threadId, {
          title: threadState?.title,
          metadata: {
            ...threadState?.metadata,
            model: _modelId,
          },
        });
      }
    };
    const handleGoalChanged = async (_goal: GoalConfig) => {
      if (threadId && threadState) {
        await window.electron.mastra.updateThread(threadId, {
          title: threadState?.title,
          metadata: {
            ...threadState?.metadata,
            goal: _goal,
          },
        });
        updateThreadState(threadId, {
          metadata: {
            ...threadState?.metadata,
            goal: _goal,
          },
        });
      }
      chatInputRef.current?.setGoal(_goal);
    };

    const syncPendingSubmits = useCallback((items: PendingChatSubmit[]) => {
      pendingSubmitsRef.current = items;
      setPendingSubmits(items);
    }, []);

    const buildPendingUIMessage = useCallback(
      (id: string, message: PromptInputMessage): UIMessage =>
        ({
          id,
          role: 'user',
          parts: [
            ...(message.files ?? []),
            ...(message.text ? [{ type: 'text', text: message.text }] : []),
          ],
          metadata: {
            pendingMessageId: id,
          },
        }) as UIMessage,
      [],
    );

    const enqueuePendingSubmit = useCallback(
      async (message: PromptInputMessage, options: ChatSubmitOptions) => {
        if (!threadId) {
          return;
        }

        const id = nanoid();
        const uiMessage = buildPendingUIMessage(id, message);
        const pending: PendingChatSubmit = {
          id,
          message,
          uiMessage,
          options,
          createdAt: Date.now(),
          immediate: false,
        };
        syncPendingSubmits([...pendingSubmitsRef.current, pending]);
        try {
          await window.electron.mastra.enqueuePendingMessage({
            id,
            chatId: threadId,
            message: uiMessage,
            options,
            injectionMode: 'after-session',
          });
        } catch (err) {
          syncPendingSubmits(
            pendingSubmitsRef.current.filter((item) => item.id !== id),
          );
          toast.error(err instanceof Error ? err.message : String(err));
        }
      },
      [buildPendingUIMessage, syncPendingSubmits, threadId],
    );

    const removePendingSubmit = useCallback(
      (id: string) => {
        syncPendingSubmits(
          pendingSubmitsRef.current.filter((item) => item.id !== id),
        );
        if (threadId) {
          window.electron.mastra.removePendingMessage(threadId, id);
        }
      },
      [syncPendingSubmits, threadId],
    );

    const setPendingInjectionMode = useCallback(
      async (id: string, injectionMode: ChatMessageInjectionMode) => {
        if (!threadId) {
          return;
        }

        const item = pendingSubmitsRef.current.find(
          (pending) => pending.id === id,
        );
        if (!item) {
          return;
        }

        const status = useThreadStore.getState().threadStates[threadId]?.status;
        if (status === 'streaming' || status === 'submitted') {
          syncPendingSubmits(
            pendingSubmitsRef.current.map((pending) =>
              pending.id === id
                ? { ...pending, immediate: injectionMode === 'immediate' }
                : pending,
            ),
          );
          await window.electron.mastra.enqueuePendingMessage({
            id,
            chatId: threadId,
            message: item.uiMessage,
            options: item.options,
            injectionMode,
          });
          return;
        }

        syncPendingSubmits(
          pendingSubmitsRef.current.filter((pending) => pending.id !== id),
        );
        await window.electron.mastra.removePendingMessage(threadId, id);
        sendMessage(threadId, item.message, item.options);
      },
      [sendMessage, syncPendingSubmits, threadId],
    );

    const handleSubmit = async (
      message: PromptInputMessage,
      // model?: string,
      options?: {
        model?: string;
        webSearch?: boolean;
        think?: boolean;
        goal?: GoalConfig;
        requireToolApproval?: boolean;
      },
    ) => {
      const hasText = Boolean(message.text);
      const hasAttachments = Boolean(message.files?.length);

      if (!(hasText || hasAttachments)) {
        return;
      }
      if (!options?.model) {
        toast.error('Please select a model');
        return;
      }
      function blobToBase64(blob) {
        return new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onloadend = () => resolve(reader.result); // result 是 base64 编码字符串
          reader.onerror = reject;
          reader.readAsDataURL(blob);
        });
      }
      // clearError();

      for (const file of message.files || []) {
        const response = await fetch(file.url);
        const blob = await response.blob();
        file.url = (await blobToBase64(blob)) as string;
      }

      const body: ChatSubmitOptions = {
        model: options?.model,
        webSearch: options?.webSearch,
        think: options?.think,
        goal: options?.goal,
        requireToolApproval: options?.requireToolApproval,
        runId,
        threadId,
        agentId,
        projectId,
      };
      const inputMessage = {
        text: message.text || 'Sent with attachments',
        files: message.files,
      };
      if (threadId) {
        console.log(inputMessage, body);
        if (
          threadState?.status === 'streaming' ||
          threadState?.status === 'submitted'
        ) {
          await enqueuePendingSubmit(inputMessage, body);
        } else {
          sendMessage(threadId, inputMessage, body);
        }
        chatInputRef.current?.attachmentsClear();
      } else {
        onSubmit?.(inputMessage, body);
      }

      // if (!threadId) {
      //   return;
      // }
      // console.log(message, body);
      // sendMessage(inputMessage, {
      //   body,
      // });
      // setInput('');
      // chatInputRef.current?.attachmentsClear();
    };

    const resetChat = () => {
      // setMessages([]);
      // clearError(threadId);
      setUsage(undefined);
      setCompressing(false);
      setRetrying(undefined);
      // setThread(undefined);
      setAgentId(undefined);
      chatInputRef.current?.setThink(true);
      chatInputRef.current?.setGoal({
        enable: false,
        objective: '',
        status: null,
      });
      setSuggestions(undefined);
      setRequireToolApproval(false);
      setHistoryMessages([]);
      syncPendingSubmits([]);
      exitReplay();
    };

    const handleClearMessages = async () => {
      if (threadId) {
        exitReplay();
        await clearMessages(threadId);
        // clearError(threadId);
        setUsage(undefined);
        // setPreviewToolPart(undefined);
        // setShowPreview(false);
      }
    };

    useEffect(() => {
      setFetching(true);
      resetChat();
      if (threadId) {
        let cancelled = false;
        const isAbortError = (error: unknown) =>
          error instanceof Error && error.name === 'AbortError';
        const getThread = async () => {
          try {
            // unregisterThread(threadId);
            const _thread = await ensureThread(threadId);
            if (cancelled) return;
            // const _thread = await getThreadFn(threadId);
            console.log('getThread', _thread);
            onThreadChanged?.(_thread);

            let projectDefaultModelId: string | undefined;
            if (projectId) {
              try {
                const project =
                  await window.electron.projects.getProject(projectId);
                projectDefaultModelId = project?.defaultModelId;
              } catch (err) {
                console.error(err);
              }
            }
            if (cancelled) return;
            const nextModelId = resolveChatUiModel({
              threadModelId: projectId
                ? (_thread?.metadata?.model as string)
                : undefined,
              projectId,
              projectDefaultModelId,
              lastPersonalModelId: readLastPersonalChatModel(),
              systemDefaultModelId: appInfo?.defaultModel?.model,
            });
            setModelId(nextModelId);
            if (
              !projectId &&
              threadId &&
              nextModelId &&
              _thread?.metadata?.model !== nextModelId
            ) {
              await window.electron.mastra.updateThread(threadId, {
                title: _thread?.title,
                metadata: {
                  ..._thread?.metadata,
                  model: nextModelId,
                },
              });
            }
            if (cancelled) return;
            setUsage(
              _thread?.metadata as {
                usage: LanguageModelUsage;
                model: string;
                modelId?: string;
                maxTokens: number;
              },
            );
            chatInputRef.current?.setGoal(
              (_thread?.metadata?.goal as GoalConfig) ?? {
                enable: false,
                objective: '',
                status: null,
              },
            );
            chatInputRef.current?.setThink(
              (_thread?.metadata?.think as boolean) ?? true,
            );
            setRequireToolApproval(
              (_thread?.metadata?.requireToolApproval as boolean) ?? false,
            );
            setAgentId(_thread?.metadata?.agentId as string);
            chatInputRef.current?.setGoal(
              (_thread?.metadata?.goal as GoalConfig) ?? {
                enable: false,
                objective: '',
                status: null,
              },
            );
          } catch (error) {
            // Switching away unregisters the thread and aborts in-flight loads.
            if (cancelled || isAbortError(error)) return;
            console.error(error);
          }
        };
        getThread().finally(() => {
          if (!cancelled) setFetching(false);
        });

        eventBus.on(`chat:onData:${threadId}`, (event: any) => {
          if (event.type === 'data-compress-start') {
            setCompressing(true);
          } else if (event.type === 'data-compress-end') {
            setCompressing(false);
            getThread();
          } else if (event.type === 'data-chat-retry') {
            setRetrying(event.data as ChatRetryState);
          } else if (event.type === 'data-chat-retry-end') {
            setRetrying(undefined);
          } else if (event.type === 'data-usage') {
            setUsage(event.data);
          } else if (event.type === 'data-send-event') {
            const { target_panel, data } = event.data as {
              target_panel: string;
              data: any;
            };
            // if (target_panel === 'web_preview' && data?.url) {
            //   setShowPreview(true);
            //   setPreviewData((prev: ChatPreviewData) => {
            //     return {
            //       ...prev,
            //       previewPanel: ChatPreviewType.WEB_PREVIEW,
            //       webPreviewUrl: data?.url,
            //     };
            //   });
            // }
          }
        });
        eventBus.on(`chat:onFinish:${threadId}`, (event) => {
          setRetrying(undefined);
          getThread();
        });
        const handlePendingConsumed = (event: {
          data: { chatId: string; id: string };
        }) => {
          if (event.data.chatId !== threadId) return;
          syncPendingSubmits(
            pendingSubmitsRef.current.filter(
              (item) => item.id !== event.data.id,
            ),
          );
        };
        window.electron.ipcRenderer.on(
          ChatEvent.ChatPendingMessageConsumed,
          handlePendingConsumed,
        );

        return () => {
          cancelled = true;
          unregisterThread(threadId, true);
          eventBus.off(`chat:onData:${threadId}`);
          eventBus.off(`chat:onFinish:${threadId}`);
          window.electron.ipcRenderer.removeListener(
            ChatEvent.ChatPendingMessageConsumed,
            handlePendingConsumed,
          );
        };
      } else {
        let cancelled = false;
        const loadDefaultChatModel = async () => {
          let projectDefaultModelId: string | undefined;
          if (projectId) {
            try {
              const project =
                await window.electron.projects.getProject(projectId);
              projectDefaultModelId = project?.defaultModelId;
            } catch (err) {
              console.error(err);
            }
          }
          if (cancelled) return;
          setModelId(
            resolveChatUiModel({
              projectId,
              projectDefaultModelId,
              lastPersonalModelId: readLastPersonalChatModel(),
              systemDefaultModelId: appInfo?.defaultModel?.model,
            }),
          );
          setAgentId(appInfo?.defaultAgent);
          chatInputRef.current?.setThink(true);
        };
        loadDefaultChatModel().finally(() => {
          if (!cancelled) setFetching(false);
        });
        return () => {
          cancelled = true;
        };
      }
      setFetching(false);
      return () => {};
    }, [
      threadId,
      projectId,
      appInfo?.defaultModel?.model,
      appInfo?.defaultAgent,
    ]);

    const handleShowHistory = async () => {
      const data = await window.electron.mastra.getThreadMessages({
        threadId: threadState.id,
        resourceId: `${threadState?.resourceId || 'default'}.history`,
        perPage: false,
      });
      if (data.messages.length > 0) {
        setHistoryMessages(data.messages);
      }
      console.log(data);
    };

    const handleTemplateClick = async (item: TemplateItem) => {
      console.log(item);
      if (item.prompt) {
        chatInputRef.current?.setInput(item.prompt);
      }

      if (item.agent) {
        try {
          const _agent = await window.electron.agents.getAgent(item.agent);
          console.log(_agent);

          if (!_agent.isHidden && _agent.isActive) {
            await handleAgentChange(_agent);
          }
        } catch {
          console.error(`Agent ${item.agent} not found`);
        }
      }
    };

    const content = (
      <div
        data-theme-background="chat"
        className={cn('flex flex-col h-full', className)}
      >
        <Conversation className="h-full w-full flex-1 flex items-center justify-center overflow-y-hidden">
          <ConversationContent className="h-full" id="chat-conversation">
            <ChatGoalBanner
              goal={threadState?.metadata?.goal as GoalConfig | undefined}
              onGoalChange={handleGoalChanged}
            />
            {!threadState && agent?.greeting && (
              <div className="flex flex-col gap-2">
                <Message from="assistant">
                  <MessageContent>
                    <MessageResponse
                      className="text-xs whitespace-normal break-all"
                      mermaidConfig={{
                        theme: theme === 'dark' ? 'dark' : 'forest',
                      }}
                    >
                      {agent?.greeting}
                    </MessageResponse>
                  </MessageContent>
                </Message>
              </div>
            )}
            {!replay.isActive &&
              threadState?.historyMessagesCount > 0 &&
              historyMessages.length === 0 && (
                <div className="w-full flex flex-row justify-center">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      handleShowHistory();
                    }}
                  >
                    <IconArrowUp size={16} />
                    {t('chat.show_compressed_history')}
                  </Button>
                </div>
              )}

            {(!threadState || displayedMessages.length === 0) && !fetching && (
              <ChatEmpty className="h-full" onClick={handleTemplateClick} />
            )}

            {displayedMessages.length > 0 && (
              <div className="mt-6">
                {/* <pre className="text-xs whitespace-pre-wrap break-all bg-secondary p-2 rounded-2xl mb-2">
                  {JSON.stringify(threadState?.messages, null, 2)}
                </pre> */}
                {displayedMessages.map((message, index: number) => {
                  const assistantCreatedAt =
                    message.role === 'assistant'
                      ? getAssistantMessageCreatedAtMs(message)
                      : undefined;
                  const userCreatedAt =
                    message.role === 'assistant'
                      ? getPreviousUserMessageCreatedAtMs(
                          displayedMessages,
                          index,
                        )
                      : undefined;
                  const responseDurationMs =
                    assistantCreatedAt !== undefined &&
                    userCreatedAt !== undefined &&
                    assistantCreatedAt >= userCreatedAt
                      ? assistantCreatedAt - userCreatedAt
                      : undefined;

                  return (
                    <ChatMessageItem
                      key={message.id}
                      message={message}
                      responseDurationMs={responseDurationMs}
                      theme={theme}
                      threadId={threadId}
                      interruptedLabel={t('common.request_interrupted_by_user')}
                      onResumeChat={handleResumeChat}
                      onToolMessageClick={onToolMessageClick}
                    />
                  );
                })}
              </div>
            )}

            {threadState?.status === 'submitted' && (
              <Loader className="animate-spin" />
            )}
            {isReasoning && (
              <Message from="assistant" className="mt-2">
                <MessageContent>
                  <div
                    className="flex items-center gap-2 text-sm text-muted-foreground"
                    aria-live="polite"
                  >
                    <BrainIcon className="size-4" />
                    <Shimmer duration={1}>{t('chat.thinking')}</Shimmer>
                  </div>
                </MessageContent>
              </Message>
            )}
            {compressing && threadState?.status === 'streaming' && (
              <div className="flex flex-row gap-2 items-center">
                <Loader className="animate-spin" />{' '}
                <span className="text-xs">{t('common.compressing')}</span>
              </div>
            )}
            {retrying && threadState?.status === 'streaming' && (
              <Alert className="w-fit bg-muted">
                <Loader className="size-4 animate-spin" />
                <AlertTitle className="text-xs">
                  {t('chat.chat_retrying', {
                    attempt: retrying.attempt,
                    max: retrying.maxRetries,
                    delay: Math.ceil(retrying.delay / 1000),
                  })}
                </AlertTitle>
                {retrying.error && (
                  <AlertDescription className="text-xs">
                    {retrying.error}
                  </AlertDescription>
                )}
              </Alert>
            )}
            {threadState?.error && (
              <Alert variant="destructive" className="bg-red-200 w-fit">
                <AlertTitle className="font-extrabold">Error</AlertTitle>
                <AlertDescription>
                  {threadState?.error.message}
                </AlertDescription>
              </Alert>
            )}
            {!replay.isActive &&
              shouldShowManualRetry(
                threadState?.messages,
                threadState?.status,
              ) && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="w-fit"
                  onClick={handleRetry}
                >
                  <RefreshCwIcon className="size-3.5" />
                  {t('common.retry')}
                </Button>
              )}
            {displayedMessages.length > 0 && <div className="pb-20"></div>}
          </ConversationContent>
          <ConversationScrollButton className="z-10 backdrop-blur" />
        </Conversation>
        <div className="w-full px-4 pb-4 flex flex-col gap-2 justify-start relative">
          <div className="flex flex-row gap-2 justify-between absolute w-[calc(100%-16px)] left-0 -top-10 px-4 h-8">
            <ChatAgentSelector
              key={threadId}
              value={agentId}
              mode="single"
              defaultAgentId={
                (threadState?.metadata?.agentId as string) ||
                appInfo.defaultAgent
              }
              onSelectedAgent={handleAgentChange}
            ></ChatAgentSelector>

            <div
              className="flex items-center gap-1"
              data-slot="chat-input-toolbar"
            >
              {inputActions}
              {usage?.usage?.totalTokens > 0 ? (
                <ChatUsage
                  value={{
                    usage: usage?.usage,
                    maxTokens: usage?.maxTokens,
                    modelId: usage?.modelId ?? usage?.model,
                  }}
                />
              ) : null}
              {!replay.isActive ? (
                <ChatReplayButton
                  disabled={
                    isChatInProgress ||
                    replay.isLoading ||
                    !hasReplaySourceMessages
                  }
                  isChatInProgress={isChatInProgress}
                  isLoading={replay.isLoading}
                  onStart={handleStartReplay}
                />
              ) : null}
              <WindowModeToggle />
            </div>
          </div>
          {replay.isActive ? (
            <ChatReplayControls
              canSlowDown={replay.canSlowDown}
              canSpeedUp={replay.canSpeedUp}
              current={replay.position}
              includesCompressedHistory={replay.includesCompressedHistory}
              isComplete={replay.isComplete}
              isPlaying={replay.isPlaying}
              intervalMs={replay.intervalMs}
              total={replay.total}
              onExit={exitReplay}
              onPause={replay.pause}
              onResume={replay.resume}
              onSeek={replay.seek}
              onSlowDown={replay.slowDown}
              onSpeedUp={replay.speedUp}
            />
          ) : null}
          {pendingSubmits.length > 0 && (
            <div className="rounded-lg border bg-background/95 p-2 shadow-sm">
              <div className="mb-2 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
                  <ClockIcon className="size-3.5" />
                  <span>待发送</span>
                  <Badge variant="secondary" className="h-5 px-1.5 text-[10px]">
                    {pendingSubmits.length}
                  </Badge>
                </div>
                <span className="text-[11px] text-muted-foreground">
                  可选择即时注入或会话结束后注入
                </span>
              </div>
              <div className="flex max-h-28 flex-col gap-1 overflow-y-auto">
                {pendingSubmits.map((item, index) => (
                  <div
                    key={item.id}
                    className="flex items-center gap-2 rounded-md bg-muted/50 px-2 py-1.5 text-xs"
                  >
                    <Badge
                      variant="outline"
                      className="h-5 shrink-0 px-1.5 text-[10px]"
                    >
                      #{index + 1}
                    </Badge>
                    <span className="min-w-0 flex-1 truncate text-muted-foreground">
                      {getPendingMessageSummary(item.message.text)}
                    </span>
                    {(item.message.files?.length ?? 0) > 0 && (
                      <span className="shrink-0 text-[11px] text-muted-foreground">
                        {item.message.files?.length} files
                      </span>
                    )}
                    {item.immediate && (
                      <span className="shrink-0 text-[11px] text-primary">
                        即时
                      </span>
                    )}
                    <Button
                      type="button"
                      variant={item.immediate ? 'secondary' : 'ghost'}
                      size="icon"
                      className="size-6 shrink-0"
                      title="即时注入"
                      aria-label="即时注入"
                      onClick={() =>
                        setPendingInjectionMode(item.id, 'immediate')
                      }
                    >
                      <SendIcon className="size-3.5" />
                    </Button>
                    <Button
                      type="button"
                      variant={!item.immediate ? 'secondary' : 'ghost'}
                      size="icon"
                      className="size-6 shrink-0"
                      title="会话结束后注入"
                      aria-label="会话结束后注入"
                      onClick={() =>
                        setPendingInjectionMode(item.id, 'after-session')
                      }
                    >
                      <ClockIcon className="size-3.5" />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="size-6 shrink-0"
                      onClick={() => removePendingSubmit(item.id)}
                    >
                      <XIcon className="size-3.5" />
                    </Button>
                  </div>
                ))}
              </div>
            </div>
          )}
          <ChatInput
            onClearMessages={handleClearMessages}
            showModelSelect
            // showWebSearch
            showGoal
            showThink
            model={modelId}
            onModelChange={handleModelChanged}
            requireToolApproval={requireToolApproval}
            onRequireToolApprovalChange={setRequireToolApproval}
            ref={chatInputRef}
            threadId={threadId}
            onSubmit={handleSubmit}
            onAbort={handleAbort}
            onGoalChange={handleGoalChanged}
            status={threadState?.status}
            className="flex-1 h-full"
          ></ChatInput>
        </div>
      </div>
    );

    return (
      <MarkdownLinkContext.Provider value={markdownLinkContext}>
        {content}
      </MarkdownLinkContext.Provider>
    );
  },
);
