import type { FileUIPart, UIMessage } from 'ai';
import { PencilIcon, Trash2Icon } from 'lucide-react';
import React, { useEffect, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { useTranslation } from 'react-i18next';
import { getFileReferenceName } from '@/renderer/lib/chat-file-reference';
import { parseChatFileSelectionSegments } from '@/renderer/lib/chat-file-selection';
import type { PendingChatMessage } from '@/types/chat';
import {
  Queue,
  QueueItem,
  QueueItemAction,
  QueueItemActions,
  QueueItemAttachment,
  QueueItemContent,
  QueueItemFile,
  QueueItemImage,
} from '../ai-elements/queue';
import { Textarea } from '../ui/textarea';

type ChatPendingMessagesProps = {
  threadId: string;
  messages: PendingChatMessage[];
};

const getText = (message: UIMessage) =>
  message.parts
    .flatMap((part) => (part.type === 'text' ? [part.text] : []))
    .join('\n');

const getFiles = (message: UIMessage) =>
  message.parts.filter((part): part is FileUIPart => part.type === 'file');

const getPreview = (text: string) =>
  parseChatFileSelectionSegments(text)
    .map((segment) =>
      segment.type === 'text'
        ? segment.text
        : `[${getFileReferenceName(segment.reference.sourcePath)}]`,
    )
    .join('');

const showError = (error: unknown) => {
  toast.error(error instanceof Error ? error.message : String(error));
};

/** Render with `key={threadId}` so an unfinished edit is released on switch. */
export function ChatPendingMessages({
  threadId,
  messages,
}: ChatPendingMessagesProps) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState<
    { id: string; text: string } | undefined
  >();
  const heldIdRef = useRef<string | undefined>(undefined);
  const skipCommitRef = useRef(false);
  const committingRef = useRef(false);

  useEffect(
    () => () => {
      if (!heldIdRef.current) return;
      window.electron.mastra
        .updatePendingMessage(threadId, heldIdRef.current, { editing: false })
        .catch(() => undefined);
    },
    [threadId],
  );

  if (messages.length === 0) return null;

  const isEditing = messages.some((message) => message.id === draft?.id);

  const closeEditor = () => {
    heldIdRef.current = undefined;
    setDraft(undefined);
  };

  const startEdit = async ({ id, message }: PendingChatMessage) => {
    if (heldIdRef.current === id) return;
    // Hold the message first so it is not injected mid-edit.
    heldIdRef.current = id;
    skipCommitRef.current = false;
    try {
      const held = await window.electron.mastra.updatePendingMessage(
        threadId,
        id,
        { editing: true },
      );
      if (held) {
        setDraft({ id, text: getText(message) });
        return;
      }
      toast.error(t('chat.pending_message_consumed'));
    } catch (error) {
      showError(error);
    }
    heldIdRef.current = undefined;
  };

  const commitEdit = async (item: PendingChatMessage, text: string) => {
    if (committingRef.current || skipCommitRef.current) {
      skipCommitRef.current = false;
      return;
    }
    committingRef.current = true;
    const nextText = text.trim();
    const hasFiles = getFiles(item.message).length > 0;
    try {
      if (!nextText && !hasFiles) {
        const removed = await window.electron.mastra.removePendingMessage(
          threadId,
          item.id,
        );
        if (!removed) toast.error(t('chat.pending_message_consumed'));
      } else {
        const updated = await window.electron.mastra.updatePendingMessage(
          threadId,
          item.id,
          { text: nextText, editing: false },
        );
        if (!updated) toast.error(t('chat.pending_message_consumed'));
      }
      closeEditor();
    } catch (error) {
      showError(error);
    } finally {
      committingRef.current = false;
    }
  };

  const cancelEdit = async (id: string) => {
    skipCommitRef.current = true;
    try {
      const updated = await window.electron.mastra.updatePendingMessage(
        threadId,
        id,
        { editing: false },
      );
      if (!updated) toast.error(t('chat.pending_message_consumed'));
      closeEditor();
    } catch (error) {
      showError(error);
    }
  };

  const remove = async (id: string) => {
    skipCommitRef.current = true;
    try {
      const removed = await window.electron.mastra.removePendingMessage(
        threadId,
        id,
      );
      if (!removed) toast.error(t('chat.pending_message_consumed'));
      if (heldIdRef.current === id) closeEditor();
    } catch (error) {
      showError(error);
    }
  };

  return (
    <Queue data-testid="chat-pending-messages" className="gap-1">
      <div className="flex items-center justify-between gap-2 px-3 text-xs text-muted-foreground">
        <span className="shrink-0">
          {messages.length} {t('chat.pending_messages')}
        </span>
        <span className="truncate">
          {isEditing
            ? t('chat.pending_message_editing')
            : t('chat.pending_messages_hint')}
        </span>
      </div>
      <ul className="max-h-48 overflow-y-auto">
        {messages.map((item) => {
          const files = getFiles(item.message);
          const editingDraft = draft?.id === item.id ? draft : undefined;
          const preview =
            getPreview(getText(item.message)) ||
            files[0]?.filename ||
            t('chat.pending_message_attachment');

          return (
            <QueueItem key={item.id}>
              <div className="flex items-center gap-2">
                {editingDraft ? (
                  <Textarea
                    autoFocus
                    aria-label={t('common.edit')}
                    className="max-h-32 min-h-8 flex-1 resize-none py-1.5 text-sm"
                    value={editingDraft.text}
                    onChange={(event) =>
                      setDraft({ id: item.id, text: event.target.value })
                    }
                    onBlur={() => commitEdit(item, editingDraft.text)}
                    onKeyDown={(event) => {
                      if (event.nativeEvent.isComposing) return;
                      if (event.key === 'Escape') {
                        event.preventDefault();
                        cancelEdit(item.id);
                      } else if (event.key === 'Enter' && !event.shiftKey) {
                        event.preventDefault();
                        commitEdit(item, editingDraft.text);
                      }
                    }}
                  />
                ) : (
                  <button
                    type="button"
                    className="min-w-0 flex-1 text-left"
                    disabled={isEditing}
                    onClick={() => startEdit(item)}
                  >
                    <QueueItemContent>{preview}</QueueItemContent>
                  </button>
                )}
                <QueueItemActions className="shrink-0 items-center">
                  {!editingDraft && (
                    <QueueItemAction
                      aria-label={t('common.edit')}
                      className="opacity-100"
                      disabled={isEditing}
                      onClick={() => startEdit(item)}
                    >
                      <PencilIcon className="size-3.5" />
                    </QueueItemAction>
                  )}
                  <QueueItemAction
                    aria-label={t('common.delete')}
                    className="opacity-100"
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => remove(item.id)}
                  >
                    <Trash2Icon className="size-3.5" />
                  </QueueItemAction>
                </QueueItemActions>
              </div>
              {files.length > 0 && (
                <QueueItemAttachment>
                  {files.map((file, index) =>
                    file.mediaType?.startsWith('image/') ? (
                      <QueueItemImage
                        // eslint-disable-next-line react/no-array-index-key
                        key={`${item.id}-${index}`}
                        src={file.url}
                        alt={file.filename ?? ''}
                      />
                    ) : (
                      // eslint-disable-next-line react/no-array-index-key
                      <QueueItemFile key={`${item.id}-${index}`}>
                        {file.filename || t('chat.pending_message_attachment')}
                      </QueueItemFile>
                    ),
                  )}
                </QueueItemAttachment>
              )}
            </QueueItem>
          );
        })}
      </ul>
    </Queue>
  );
}
