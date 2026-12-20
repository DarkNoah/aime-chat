import { getToolNameFromPart } from '@/utils/tool-display';

export const STANDALONE_CHAT_TOOLS = new Set([
  'AskUserQuestion',
  'IntelligentUI',
  'InteractiveHtml',
  'Message',
]);

export type ChatToolGroupingPart = {
  type?: string;
  toolName?: string;
  text?: string;
};

export type ChatMessageRenderItem<TPart extends ChatToolGroupingPart> =
  | { type: 'chain'; start: number; parts: TPart[] }
  | { type: 'part'; part: TPart; index: number };

export function isStandaloneChatToolPart(part: ChatToolGroupingPart): boolean {
  return (
    !!part.type?.startsWith('tool-') &&
    STANDALONE_CHAT_TOOLS.has(getToolNameFromPart(part))
  );
}

export function isChainOfThoughtPart(part: ChatToolGroupingPart): boolean {
  return !!part.type?.startsWith('tool-') && !isStandaloneChatToolPart(part);
}

export function isHiddenReasoningPart(part: ChatToolGroupingPart): boolean {
  return part.type === 'reasoning';
}

export function isVisibleChatTextPart(part: ChatToolGroupingPart): boolean {
  if (part.type !== 'text') return false;
  const text = part.text?.trim() ?? '';
  if (!text) return false;
  return !text.startsWith('<system-reminder>');
}

export function isTransparentChatPart(part: ChatToolGroupingPart): boolean {
  if (isChainOfThoughtPart(part) || isStandaloneChatToolPart(part)) {
    return false;
  }
  if (part.type === 'text') {
    return !isVisibleChatTextPart(part);
  }
  return true;
}

export function splitChatMessageParts<TPart extends ChatToolGroupingPart>(
  parts: TPart[],
): ChatMessageRenderItem<TPart>[] {
  const items: ChatMessageRenderItem<TPart>[] = [];
  let index = 0;

  while (index < parts.length) {
    const part = parts[index];
    if (isTransparentChatPart(part)) {
      index += 1;
    } else if (isChainOfThoughtPart(part)) {
      const chainParts: TPart[] = [];
      const start = index;
      while (
        index < parts.length &&
        (isChainOfThoughtPart(parts[index]) ||
          isTransparentChatPart(parts[index]))
      ) {
        if (isChainOfThoughtPart(parts[index])) {
          chainParts.push(parts[index]);
        }
        index += 1;
      }
      if (chainParts.length > 0) {
        items.push({ type: 'chain', start, parts: chainParts });
      }
    } else {
      items.push({ type: 'part', part, index });
      index += 1;
    }
  }

  return items;
}
