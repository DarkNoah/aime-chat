import { useEffect } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import type {
  FloatingAssistantStatus,
  FloatingAssistantSubmit,
  FloatingAssistantTarget,
} from '@/types/app';
import type { ChatSubmitOptions } from '@/types/chat';
import { AppChannel } from '@/types/ipc-channel';
import {
  getLatestAssistantText,
  getStreamingAssistantActivity,
} from '@/utils/assistant-message-text';
import { nanoid } from '@/utils/nanoid';
import { readLastPersonalChatModel } from '../lib/chat-default-model';
import { useChat } from '../hooks/use-chat';
import { useGlobal } from '../hooks/use-global';
import { useThreadStore } from '../store/use-thread-store';

const toFloatingStatus = (status?: string): FloatingAssistantStatus => {
  if (status === 'streaming' || status === 'submitted' || status === 'error') {
    return status;
  }
  return 'idle';
};

type BridgeProps = FloatingAssistantTarget & {
  loading?: boolean;
  getSubmitOptions?: () => ChatSubmitOptions;
};

// The mounted chat panel owns the selection, including unsaved personal
// and project chats. An absent thread always means a fresh conversation.
export function FloatingAssistantBridge({
  threadId,
  projectId,
  loading = false,
  getSubmitOptions,
}: BridgeProps) {
  const { appInfo } = useGlobal();
  const isFloating = appInfo?.windowMode?.current === 'floating';
  const { ensureThread, sendMessage, stop } = useChat();
  const navigate = useNavigate();
  const location = useLocation();
  const thread = useThreadStore((state) =>
    isFloating && threadId ? state.threadStates[threadId] : undefined,
  );
  const workspace = thread?.metadata?.workspace as string | undefined;

  useEffect(() => {
    if (!isFloating) return;
    const status = toFloatingStatus(thread?.status);
    const activity =
      status === 'streaming'
        ? getStreamingAssistantActivity(thread?.messages)
        : {
            text:
              status === 'submitted'
                ? ''
                : getLatestAssistantText(thread?.messages),
          };
    window.electron.app
      .publishFloatingAssistantState({
        threadId,
        projectId,
        workspace,
        loading,
        ...activity,
        status,
      })
      .catch(() => undefined);
  }, [
    isFloating,
    threadId,
    projectId,
    loading,
    workspace,
    thread?.messages,
    thread?.status,
  ]);

  useEffect(() => {
    if (!isFloating) return undefined;
    let active = true;
    const submit = async (request: FloatingAssistantSubmit) => {
      const { requestId, parts, target } = request;
      if (!requestId) return;
      try {
        if (
          loading ||
          target.threadId !== threadId ||
          target.projectId !== projectId
        ) {
          throw new Error('Chat changed. Please retry.');
        }
        if (!parts?.length) throw new Error('empty');

        const selected = getSubmitOptions?.();
        const model =
          selected?.model ??
          (projectId ? undefined : readLastPersonalChatModel()) ??
          appInfo?.defaultModel?.model;
        if (!model) throw new Error('Please select a model');

        const options: ChatSubmitOptions = {
          ...selected,
          model,
          agentId: selected?.agentId ?? appInfo?.defaultAgent,
          projectId,
          threadId,
        };
        let id = threadId;
        if (!id) {
          const created = await window.electron.mastra.createThread({
            ...options,
            resourceId: projectId ? `project:${projectId}` : undefined,
          });
          id = created.id;
          options.threadId = id;
        }

        await ensureThread(id);
        if (!threadId && active) {
          // Select the new thread in the hidden main window as well. The
          // message is sent here only, without a second route-state submit.
          if (projectId) {
            const params = new URLSearchParams(location.search);
            params.set('thread', id);
            navigate({ search: `?${params}` }, { replace: true });
          } else {
            navigate(`/chat/${id}`);
          }
        }
        const currentStatus =
          useThreadStore.getState().threadStates[id]?.status;
        const messageParts = parts.some(
          (part) => part.type === 'text' && part.text.trim(),
        )
          ? parts
          : [
              ...parts,
              { type: 'text' as const, text: 'Sent with attachments' },
            ];
        if (currentStatus === 'streaming' || currentStatus === 'submitted') {
          const pendingId = nanoid();
          await window.electron.mastra.enqueuePendingMessage({
            id: pendingId,
            chatId: id,
            message: {
              id: pendingId,
              role: 'user',
              parts: messageParts,
              metadata: { pendingMessageId: pendingId },
            },
            options,
            injectionMode: 'immediate',
          });
        } else {
          sendMessage(id, { parts: messageParts }, options);
        }
        window.electron.app.replyFloatingAssistantSubmit({
          requestId,
          ok: true,
        });
      } catch (error) {
        window.electron.app.replyFloatingAssistantSubmit({
          requestId,
          ok: false,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    };
    const unsubscribe = window.electron.ipcRenderer.on(
      AppChannel.FloatingAssistantSubmit,
      (payload) => submit(payload as FloatingAssistantSubmit),
    );
    const unsubscribeStop = window.electron.ipcRenderer.on(
      AppChannel.FloatingAssistantStop,
      (payload) => {
        const target = payload as FloatingAssistantTarget | undefined;
        if (
          !loading &&
          target?.threadId &&
          target.threadId === threadId &&
          target.projectId === projectId
        ) {
          stop(target.threadId);
        }
      },
    );
    return () => {
      active = false;
      unsubscribe();
      unsubscribeStop();
    };
  }, [
    isFloating,
    loading,
    threadId,
    projectId,
    getSubmitOptions,
    appInfo?.defaultAgent,
    appInfo?.defaultModel?.model,
    ensureThread,
    sendMessage,
    stop,
    navigate,
    location.search,
  ]);

  return null;
}
