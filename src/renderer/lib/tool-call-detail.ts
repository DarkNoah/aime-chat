import type { ToolUIPart } from 'ai';
import { getToolDisplayState, getToolErrorText } from '@/utils/tool-status';

export type ToolCallDetail = {
  threadId: string;
  toolCallId: string;
  toolName: string;
  state?: string;
  input?: unknown;
  output?: unknown;
  errorText?: string;
};

const detailCache = new Map<string, ToolCallDetail>();

function cacheKey(threadId: string, toolCallId: string) {
  return `${threadId}:${toolCallId}`;
}

export function hydrateToolPart(
  part: ToolUIPart,
  detail?: ToolCallDetail,
): ToolUIPart {
  if (!detail) return part;
  const output =
    detail.output != null ? detail.output : (part as any).output;
  const state = getToolDisplayState(
    (detail.state as ToolUIPart['state']) ?? part.state,
    output,
  );
  const failed = state === 'output-error' || state === 'output-denied';
  return {
    ...part,
    input: detail.input ?? part.input,
    output,
    errorText: failed
      ? detail.errorText ??
        getToolErrorText(output, (part as any).errorText) ??
        (part as any).errorText
      : undefined,
    state: (state as ToolUIPart['state']) ?? part.state,
  } as ToolUIPart;
}

export async function loadToolCallDetail(
  threadId: string | undefined,
  toolCallId: string | undefined,
): Promise<ToolCallDetail | undefined> {
  if (!threadId || !toolCallId) return undefined;
  const key = cacheKey(threadId, toolCallId);
  const cached = detailCache.get(key);
  if (cached?.output != null) {
    return cached;
  }

  const detail = await window.electron.mastra.getToolCallDetail({
    threadId,
    toolCallId,
  });
  if (detail) {
    detailCache.set(key, detail);
  }
  return detail;
}

export function clearToolCallDetailCache() {
  detailCache.clear();
}
