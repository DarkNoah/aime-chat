export type ToolDisplayState =
  | 'approval-requested'
  | 'approval-responded'
  | 'input-available'
  | 'input-streaming'
  | 'output-available'
  | 'output-denied'
  | 'output-error'
  | string;

function parseOutput(output: unknown): unknown {
  if (typeof output !== 'string') return output;
  if (output.length > 16_384) return output;
  try {
    return JSON.parse(output) as unknown;
  } catch {
    return output;
  }
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return undefined;
  }
  return value as Record<string, unknown>;
}

/** Derive the visible result state without changing the original tool part. */
export function getToolDisplayState(
  state: ToolDisplayState | undefined,
  output?: unknown,
): ToolDisplayState | undefined {
  if (state !== 'output-available') return state;

  const result = parseOutput(output);
  const record = asRecord(result);
  if (!record) return state;

  if (
    record.isError === true ||
    record.ok === false ||
    record.code === 'TOOL_EXECUTION_FAILED'
  ) {
    return 'output-error';
  }

  return state;
}

export function getToolErrorText(
  output?: unknown,
  errorText?: string,
): string | undefined {
  if (typeof errorText === 'string' && errorText.trim()) {
    return errorText;
  }

  const record = asRecord(parseOutput(output));
  if (!record) {
    return typeof output === 'string' && output.trim() ? output : undefined;
  }

  if (typeof record.message === 'string' && record.message.trim()) {
    return record.message;
  }
  if (typeof record.error === 'string' && record.error.trim()) {
    return record.error;
  }
  if (typeof record.errorText === 'string' && record.errorText.trim()) {
    return record.errorText;
  }

  if (Array.isArray(record.content)) {
    const text = record.content
      .map((item) =>
        item && typeof item === 'object' && 'text' in item
          ? String((item as { text?: unknown }).text ?? '')
          : '',
      )
      .filter(Boolean)
      .join('\n')
      .trim();
    if (text) return text;
  }

  return undefined;
}

export function isFailedToolResult(
  state: ToolDisplayState | undefined,
  output?: unknown,
): boolean {
  const displayState = getToolDisplayState(state, output);
  return displayState === 'output-error' || displayState === 'output-denied';
}
