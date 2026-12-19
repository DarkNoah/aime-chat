import type { UIMessage } from 'ai';
import type { ThreadState } from '@/types/chat';

const isThreadInProgress = (status: ThreadState['status'] | undefined) =>
  status === 'streaming' || status === 'submitted';

export const isThreadReasoning = (
  messages: UIMessage[] | undefined,
  status: ThreadState['status'] | undefined,
) => {
  if (!isThreadInProgress(status) || !messages?.length) {
    return false;
  }

  const lastMessage = messages[messages.length - 1];
  if (lastMessage?.role !== 'assistant') {
    return false;
  }

  return lastMessage.parts.some(
    (part) => part.type === 'reasoning' && part.state === 'streaming',
  );
};
