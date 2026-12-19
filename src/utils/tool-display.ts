import { isFailedToolResult } from './tool-status';

const DISPLAY_DESCRIPTION_MAX_LENGTH = 160;

export type ToolCallDisplayMetadata = {
  displayDescription?: string;
  failed?: boolean;
  denied?: boolean;
};

export function formatDisplayDescriptionValue(
  value: unknown,
): string | undefined {
  if (value == null) return undefined;

  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return undefined;
    return trimmed.length > DISPLAY_DESCRIPTION_MAX_LENGTH
      ? `${trimmed.slice(0, DISPLAY_DESCRIPTION_MAX_LENGTH)}…`
      : trimmed;
  }

  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }

  if (Array.isArray(value)) {
    if (value.length === 0) return undefined;
    const primitiveItems = value.filter(
      (item) =>
        typeof item === 'string' ||
        typeof item === 'number' ||
        typeof item === 'boolean',
    );
    if (primitiveItems.length === value.length) {
      return formatDisplayDescriptionValue(primitiveItems.join(', '));
    }
    return String(value.length);
  }

  return undefined;
}

export function resolveDisplayDescriptionFromInput(
  input: unknown,
  field?: string,
): string | undefined {
  if (!field || !input || typeof input !== 'object') return undefined;
  return formatDisplayDescriptionValue(
    (input as Record<string, unknown>)[field],
  );
}

export function getToolNameFromPart(part: {
  type?: string;
  toolName?: string;
}): string {
  if (typeof part.toolName === 'string' && part.toolName) {
    return part.toolName;
  }
  if (typeof part.type === 'string' && part.type.startsWith('tool-')) {
    return part.type.slice('tool-'.length);
  }
  return '';
}

export function getToolPartDisplayDescription(part: {
  type?: string;
  toolName?: string;
  input?: unknown;
  toolMetadata?: unknown;
}): string | undefined {
  if (typeof part.input === 'string') {
    return part.input || undefined;
  }
  const metadata = part.toolMetadata as ToolCallDisplayMetadata | undefined;
  if (typeof metadata?.displayDescription === 'string') {
    return metadata.displayDescription || undefined;
  }
  return undefined;
}

export function isToolPartFailed(part: {
  state?: string;
  output?: any;
  errorText?: string;
  toolMetadata?: unknown;
}): boolean {
  const metadata = part.toolMetadata as ToolCallDisplayMetadata | undefined;
  if (metadata?.failed) return true;
  return isFailedToolResult(part.state, part.output);
}

export function isToolPartDenied(part: {
  state?: string;
  output?: unknown;
  toolMetadata?: unknown;
}): boolean {
  const metadata = part.toolMetadata as ToolCallDisplayMetadata | undefined;
  if (metadata?.denied) return true;
  if (part.state === 'output-denied') return true;
  return part.output === 'Tool call was not approved by the user';
}
