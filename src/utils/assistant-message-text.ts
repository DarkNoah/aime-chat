import type { FloatingAssistantTool } from '@/types/app';
import {
  formatDisplayDescriptionValue,
  getToolNameFromPart,
  getToolPartDisplayDescription,
} from './tool-display';
import { getToolMessageDescription } from './tool-message';

type MessagePartLike = {
  type?: string;
  text?: string;
  state?: string;
  toolName?: string;
  input?: unknown;
  toolMetadata?: unknown;
  preliminary?: boolean;
};

type MessageLike = {
  role?: string;
  parts?: MessagePartLike[];
};

function getToolBriefDescription(
  part: MessagePartLike,
  toolName: string,
): string | undefined {
  const raw =
    getToolPartDisplayDescription(part) ||
    (part.input && typeof part.input !== 'string'
      ? getToolMessageDescription(toolName, part.input)
      : undefined);
  return formatDisplayDescriptionValue(
    typeof raw === 'string' ? raw.replace(/\s+/g, ' ') : raw,
  );
}

export function getStreamingAssistantActivity(messages?: MessageLike[]) {
  const latest = messages?.at(-1);
  const parts = latest?.role === 'assistant' ? (latest.parts ?? []) : [];
  const tools = new Map<string, FloatingAssistantTool>();
  let text: string | undefined;

  // Only the current step can be running. Starting a tool or reasoning
  // phase retires the previous narration until new text arrives.
  for (let i = parts.length - 1; i >= 0; i -= 1) {
    const part = parts[i];
    if (part.type === 'step-start') break;
    if (part.type === 'text' && text === undefined) {
      text = part.text?.trim() || undefined;
    } else if (part.type === 'reasoning') {
      text ??= '';
    } else if (part.type === 'dynamic-tool' || part.type?.startsWith('tool-')) {
      text ??= '';
      if (
        part.state === 'input-streaming' ||
        part.state === 'input-available' ||
        (part.state === 'output-available' && part.preliminary)
      ) {
        const name = getToolNameFromPart(part).trim();
        if (name) {
          const description = getToolBriefDescription(part, name);
          const key = `${name}\0${description ?? ''}`;
          if (!tools.has(key)) {
            tools.set(key, description ? { name, description } : { name });
          }
        }
      }
    }
  }
  return { text: text ?? '', tools: Array.from(tools.values()).reverse() };
}

export function getLatestAssistantText(
  messages: MessageLike[] | undefined,
): string {
  if (!messages?.length) {
    return '';
  }

  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message?.role === 'user') {
      break;
    }
    if (message?.role === 'assistant') {
      // A new text part replaces the previous reply once it has content.
      const parts = message.parts ?? [];
      for (let i = parts.length - 1; i >= 0; i -= 1) {
        const part = parts[i];
        if (part?.type === 'text' && typeof part.text === 'string') {
          const text = part.text.trim();
          if (text) return text;
        }
      }
    }
  }

  return '';
}
