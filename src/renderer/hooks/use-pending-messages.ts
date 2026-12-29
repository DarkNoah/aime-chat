import { useEffect, useState } from 'react';
import {
  ChatEvent,
  type PendingChatMessage,
  type PendingChatMessagesChangedEvent,
} from '@/types/chat';

const EMPTY_MESSAGES: PendingChatMessage[] = [];

/** Mirrors the main-process queue, which stays the single source of truth. */
export function usePendingMessages(threadId?: string): PendingChatMessage[] {
  const [snapshot, setSnapshot] = useState<
    PendingChatMessagesChangedEvent | undefined
  >();

  useEffect(() => {
    if (!threadId) return undefined;
    let cancelled = false;
    let receivedEvent = false;

    // `ipcRenderer.removeListener` cannot match wrapped listeners, so rely on
    // the unsubscribe function instead.
    const unsubscribe = window.electron.ipcRenderer.on(
      ChatEvent.ChatPendingMessagesChanged,
      (event: { data: PendingChatMessagesChangedEvent }) => {
        if (event.data.chatId !== threadId) return;
        receivedEvent = true;
        setSnapshot(event.data);
      },
    );

    window.electron.mastra
      .getPendingMessages(threadId)
      .then((messages) => {
        if (cancelled) return undefined;
        if (!receivedEvent) setSnapshot({ chatId: threadId, messages });
        // A reload can interrupt an edit and leave its message on hold.
        return Promise.all(
          messages
            .filter((message) => message.editing)
            .map((message) =>
              window.electron.mastra.updatePendingMessage(
                threadId,
                message.id,
                {
                  editing: false,
                },
              ),
            ),
        );
      })
      .catch(() => undefined);

    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [threadId]);

  return threadId && snapshot?.chatId === threadId
    ? snapshot.messages
    : EMPTY_MESSAGES;
}
