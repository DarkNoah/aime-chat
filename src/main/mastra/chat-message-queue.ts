import type { UIMessage } from 'ai';
import type {
  ChatMessageInjectionMode,
  PendingChatMessageInput,
} from '@/types/chat';

export type QueuedChatMessageSource =
  | 'user'
  | 'background-bash'
  | 'background-agent';

export type QueuedChatMessage = PendingChatMessageInput & {
  source: QueuedChatMessageSource;
  injectionMode: ChatMessageInjectionMode;
  trigger?: string;
  /** Held back from consumption while the user edits it. */
  editing?: boolean;
};

export type ChatMessageQueueEnqueueStatus = 'queued' | 'updated' | 'duplicate';

export function resolveChatMessageInjectionMode(
  input: Pick<PendingChatMessageInput, 'injectionMode' | 'immediate'>,
  fallback: ChatMessageInjectionMode = 'immediate',
): ChatMessageInjectionMode {
  if (input.injectionMode) return input.injectionMode;
  if (input.immediate !== undefined) {
    return input.immediate ? 'immediate' : 'after-session';
  }
  return fallback;
}

/** Replaces all text parts with one, keeping attachments in place. */
export function replaceMessageText(
  message: UIMessage,
  text: string,
): UIMessage {
  const textIndex = message.parts.findIndex((part) => part.type === 'text');
  const parts: UIMessage['parts'] = message.parts.filter(
    (part) => part.type !== 'text',
  );
  if (text) {
    parts.splice(textIndex === -1 ? parts.length : textIndex, 0, {
      type: 'text',
      text,
    });
  }
  return { ...message, parts };
}

export class ChatMessageQueue {
  private queues = new Map<string, Map<string, QueuedChatMessage>>();

  private suspendedThreads = new Set<string>();

  enqueue(
    input: QueuedChatMessage,
    options: { updateExisting?: boolean } = {},
  ): ChatMessageQueueEnqueueStatus {
    const queue =
      this.queues.get(input.chatId) ?? new Map<string, QueuedChatMessage>();
    const existing = queue.get(input.id);

    if (existing && options.updateExisting === false) {
      return 'duplicate';
    }

    queue.set(input.id, existing ? { ...existing, ...input } : input);
    this.queues.set(input.chatId, queue);
    return existing ? 'updated' : 'queued';
  }

  get(chatId: string, id: string): QueuedChatMessage | undefined {
    return this.queues.get(chatId)?.get(id);
  }

  list(chatId: string): QueuedChatMessage[] {
    return Array.from(this.queues.get(chatId)?.values() ?? []);
  }

  /** Updates in place; never re-adds a message that was already consumed. */
  update(
    chatId: string,
    id: string,
    patch: Partial<Pick<QueuedChatMessage, 'message' | 'editing'>>,
  ): boolean {
    const queue = this.queues.get(chatId);
    const existing = queue?.get(id);
    if (!queue || !existing) return false;
    queue.set(id, { ...existing, ...patch });
    return true;
  }

  remove(chatId: string, id: string): QueuedChatMessage | undefined {
    const queue = this.queues.get(chatId);
    if (!queue) return undefined;

    const item = queue.get(id);
    queue.delete(id);
    if (queue.size === 0) {
      this.queues.delete(chatId);
    }
    return item;
  }

  takeNext(
    chatId: string,
    injectionModes: ChatMessageInjectionMode[] = ['immediate', 'after-session'],
  ): QueuedChatMessage | undefined {
    const queue = this.queues.get(chatId);
    if (!queue) return undefined;

    for (const injectionMode of injectionModes) {
      for (const [id, item] of queue) {
        if (item.injectionMode !== injectionMode) continue;
        // An edit in progress holds this message and everything queued after it.
        if (item.editing) return undefined;
        queue.delete(id);
        if (queue.size === 0) {
          this.queues.delete(chatId);
        }
        return item;
      }
    }

    return undefined;
  }

  takeNextBatch(
    chatId: string,
    injectionModes: ChatMessageInjectionMode[] = ['immediate', 'after-session'],
  ): QueuedChatMessage[] {
    const first = this.takeNext(chatId, injectionModes);
    if (!first) return [];
    if (first.source === 'user') return [first];

    return [
      first,
      ...this.takeLeadingBackground(first.chatId, first.injectionMode),
    ];
  }

  private takeLeadingBackground(
    chatId: string,
    injectionMode: ChatMessageInjectionMode,
  ): QueuedChatMessage[] {
    const queue = this.queues.get(chatId);
    if (!queue) return [];

    const items: QueuedChatMessage[] = [];
    for (const [id, item] of queue) {
      if (item.injectionMode !== injectionMode) continue;
      if (item.source === 'user') break;
      items.push(item);
      queue.delete(id);
    }
    if (queue.size === 0) {
      this.queues.delete(chatId);
    }
    return items;
  }

  clear(chatId: string): QueuedChatMessage[] {
    const items = this.list(chatId);
    this.queues.delete(chatId);
    this.suspendedThreads.delete(chatId);
    return items;
  }

  setSuspended(chatId: string, suspended: boolean) {
    if (suspended) {
      this.suspendedThreads.add(chatId);
    } else {
      this.suspendedThreads.delete(chatId);
    }
  }

  canStart(chatId: string, running: boolean) {
    return (
      !running &&
      !this.suspendedThreads.has(chatId) &&
      this.hasConsumable(chatId)
    );
  }

  private hasConsumable(chatId: string) {
    const queue = this.queues.get(chatId);
    if (!queue) return false;

    for (const injectionMode of ['immediate', 'after-session'] as const) {
      const next = Array.from(queue.values()).find(
        (item) => item.injectionMode === injectionMode,
      );
      if (next) return !next.editing;
    }
    return false;
  }

  size(chatId: string) {
    return this.queues.get(chatId)?.size ?? 0;
  }
}
