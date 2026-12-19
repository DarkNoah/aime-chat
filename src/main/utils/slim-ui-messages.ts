import type { UIMessage } from 'ai';
import { resolveToolCallDisplayDescription } from '@/main/tools/display-description-registry';
import { getToolNameFromPart } from '@/utils/tool-display';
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

const toolCallDetailCache = new Map<string, Map<string, ToolCallDetail>>();

function getThreadCache(threadId: string) {
  let cache = toolCallDetailCache.get(threadId);
  if (!cache) {
    cache = new Map();
    toolCallDetailCache.set(threadId, cache);
  }
  return cache;
}

export function cacheToolCallDetail(
  threadId: string,
  detail: Partial<ToolCallDetail> & { toolCallId: string },
) {
  if (!threadId || !detail.toolCallId) return;
  const cache = getThreadCache(threadId);
  const previous = cache.get(detail.toolCallId);
  cache.set(detail.toolCallId, {
    threadId,
    toolCallId: detail.toolCallId,
    toolName: detail.toolName || previous?.toolName || '',
    state: detail.state ?? previous?.state,
    input: detail.input !== undefined ? detail.input : previous?.input,
    output:
      detail.output !== undefined && detail.output !== null
        ? detail.output
        : previous?.output,
    errorText:
      detail.state === 'output-available'
        ? detail.errorText
        : detail.errorText !== undefined
          ? detail.errorText
          : previous?.errorText,
  });
}

export function getCachedToolCallDetail(
  threadId: string,
  toolCallId: string,
): ToolCallDetail | undefined {
  return toolCallDetailCache.get(threadId)?.get(toolCallId);
}

export function clearToolCallDetailCache(threadId?: string) {
  if (threadId) {
    toolCallDetailCache.delete(threadId);
    return;
  }
  toolCallDetailCache.clear();
}

function isFailedOutput(output: unknown, state = 'output-available') {
  return getToolDisplayState(state, output) === 'output-error';
}

function isDeniedOutput(output: unknown) {
  return output === 'Tool call was not approved by the user';
}

function getFailedOutputMessage(output: unknown) {
  if (!isFailedOutput(output)) return undefined;
  return getToolErrorText(output) || 'Tool execution failed';
}

function getSlimToolState(
  fallback: string | undefined,
  failed: boolean,
  denied: boolean,
) {
  if (denied) return 'output-denied';
  if (failed) return 'output-error';
  return fallback;
}

function slimReasoningPart(part: any) {
  if (part?.type !== 'reasoning') return part;
  return {
    type: 'reasoning',
    text: '',
    state: part.state ?? 'done',
    ...(part.id ? { id: part.id } : {}),
  };
}

export function slimUiMessageChunk(threadId: string, chunk: any) {
  if (!chunk || typeof chunk !== 'object') return chunk;

  if (chunk.type === 'reasoning-delta') {
    return null;
  }

  if (chunk.type === 'reasoning-start' || chunk.type === 'reasoning-end') {
    return {
      type: chunk.type,
      id: chunk.id,
    };
  }

  if (
    chunk.type === 'tool-input-available' ||
    chunk.type === 'tool-input-error'
  ) {
    cacheToolCallDetail(threadId, {
      toolCallId: chunk.toolCallId,
      toolName: chunk.toolName,
      input: chunk.input,
      errorText: chunk.errorText,
      state:
        chunk.type === 'tool-input-error' ? 'output-error' : 'input-available',
    });
    const displayDescription = resolveToolCallDisplayDescription(
      chunk.toolName,
      chunk.input,
    );
    const { input: _input, ...rest } = chunk;
    return {
      ...rest,
      input: displayDescription ?? '',
    };
  }

  if (chunk.type === 'tool-output-available') {
    cacheToolCallDetail(threadId, {
      toolCallId: chunk.toolCallId,
      output: chunk.output,
      state: getSlimToolState(
        'output-available',
        isFailedOutput(chunk.output),
        isDeniedOutput(chunk.output),
      ),
      errorText: getFailedOutputMessage(chunk.output),
    });

    if (isDeniedOutput(chunk.output)) {
      return {
        type: 'tool-output-denied',
        toolCallId: chunk.toolCallId,
      };
    }

    if (isFailedOutput(chunk.output)) {
      return {
        type: 'tool-output-error',
        toolCallId: chunk.toolCallId,
        errorText: getFailedOutputMessage(chunk.output),
        providerExecuted: chunk.providerExecuted,
        dynamic: chunk.dynamic,
      };
    }

    const { output: _output, ...rest } = chunk;
    return {
      ...rest,
      output: null,
    };
  }

  if (chunk.type === 'tool-output-error') {
    cacheToolCallDetail(threadId, {
      toolCallId: chunk.toolCallId,
      errorText: chunk.errorText,
      state: 'output-error',
    });
  }

  if (chunk.type === 'tool-output-denied') {
    cacheToolCallDetail(threadId, {
      toolCallId: chunk.toolCallId,
      state: 'output-denied',
    });
  }

  return chunk;
}

function slimToolPart(threadId: string | undefined, part: any) {
  if (
    !part?.type ||
    typeof part.type !== 'string' ||
    !part.type.startsWith('tool-')
  ) {
    return part;
  }

  const toolName = getToolNameFromPart(part);
  const failed =
    part.state === 'output-error' || isFailedOutput(part.output, part.state);
  const denied = part.state === 'output-denied' || isDeniedOutput(part.output);
  const displayDescription =
    typeof part.input === 'string'
      ? part.input
      : resolveToolCallDisplayDescription(toolName, part.input);

  if (threadId && part.toolCallId) {
    cacheToolCallDetail(threadId, {
      toolCallId: part.toolCallId,
      toolName,
      input: typeof part.input === 'string' ? undefined : part.input,
      output: part.output,
      errorText: failed
        ? part.errorText ||
          getToolErrorText(part.output) ||
          getFailedOutputMessage(part.output)
        : undefined,
      state: getSlimToolState(part.state, failed, denied),
    });
  }

  const slimPart: any = {
    type: part.type,
    toolCallId: part.toolCallId,
    state: getSlimToolState(part.state, failed, denied),
  };

  slimPart.input = displayDescription ?? '';
  if (part.title) slimPart.title = part.title;
  if (part.providerExecuted !== undefined) {
    slimPart.providerExecuted = part.providerExecuted;
  }
  if (slimPart.state === 'output-error') {
    slimPart.errorText =
      part.errorText ||
      getToolErrorText(part.output) ||
      getFailedOutputMessage(part.output) ||
      'Tool execution failed';
  }

  return slimPart;
}

export function slimUiMessages(
  messages: UIMessage[] | undefined,
  threadId?: string,
): UIMessage[] {
  if (!messages?.length) return messages ?? [];
  return messages.map((message) => ({
    ...message,
    parts: (message.parts ?? []).map((part) =>
      slimReasoningPart(slimToolPart(threadId, part)),
    ),
  }));
}

export function findToolCallDetailInMessages(
  messages: UIMessage[] | undefined,
  toolCallId: string,
  threadId: string,
): ToolCallDetail | undefined {
  if (!messages?.length || !toolCallId) return undefined;

  for (const message of messages) {
    for (const part of message.parts ?? []) {
      const toolPart = part as any;
      if (
        typeof toolPart?.type === 'string' &&
        toolPart.type.startsWith('tool-') &&
        toolPart.toolCallId === toolCallId
      ) {
        return {
          threadId,
          toolCallId,
          toolName: getToolNameFromPart(toolPart),
          state: toolPart.state,
          input: toolPart.input,
          output: toolPart.output,
          errorText: toolPart.errorText,
        };
      }
    }
  }

  return undefined;
}
