import type { UIMessage } from 'ai';

export type InjectedUserMessageSplit = {
  message: UIMessage;
  assistantMessageId?: string;
  assistantPartCount: number;
};

function cloneAssistantSegment(
  assistant: UIMessage,
  parts: UIMessage['parts'],
  segmentIndex: number,
): UIMessage {
  return {
    ...assistant,
    id:
      segmentIndex === 0
        ? assistant.id
        : `${assistant.id}::inject-${segmentIndex}`,
    parts,
  };
}

export function applyInjectedUserMessages(
  messages: UIMessage[],
  injections: InjectedUserMessageSplit[],
): UIMessage[] {
  if (!injections.length) return messages;

  const pending = injections.filter(
    (injection) =>
      !messages.some((message) => message.id === injection.message.id),
  );
  if (!pending.length) return messages;

  const assistantId =
    pending.find((item) => item.assistantMessageId)?.assistantMessageId ??
    [...messages].reverse().find((message) => message.role === 'assistant')?.id;

  if (!assistantId) {
    return [...messages, ...pending.map((item) => item.message)];
  }

  const assistantIndex = messages.findIndex(
    (message) => message.id === assistantId,
  );
  if (assistantIndex < 0) {
    return [...messages, ...pending.map((item) => item.message)];
  }

  const assistant = messages[assistantIndex];
  const result = messages.slice(0, assistantIndex);
  let cursor = 0;

  pending.forEach((injection, index) => {
    const end = Math.max(
      cursor,
      Math.min(injection.assistantPartCount, assistant.parts.length),
    );
    const slice = assistant.parts.slice(cursor, end);
    if (slice.length > 0) {
      result.push(cloneAssistantSegment(assistant, slice, index));
    }
    result.push(injection.message);
    cursor = end;
  });

  const tail = assistant.parts.slice(cursor);
  if (tail.length > 0) {
    result.push(cloneAssistantSegment(assistant, tail, pending.length));
  }
  result.push(...messages.slice(assistantIndex + 1));
  return result;
}
