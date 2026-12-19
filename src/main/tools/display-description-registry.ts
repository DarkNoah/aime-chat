import { resolveDisplayDescriptionFromInput } from '@/utils/tool-display';

const displayDescriptionFields = new Map<string, string | undefined>();

export function registerToolDisplayDescription(
  toolName: string,
  field?: string,
) {
  if (!toolName) return;
  displayDescriptionFields.set(toolName, field);
}

export function getToolDisplayDescriptionField(
  toolName: string,
): string | undefined {
  if (displayDescriptionFields.has(toolName)) {
    return displayDescriptionFields.get(toolName);
  }
  return undefined;
}

export function resolveToolCallDisplayDescription(
  toolName: string,
  input: unknown,
): string | undefined {
  const field = getToolDisplayDescriptionField(toolName);
  if (field) {
    return resolveDisplayDescriptionFromInput(input, field);
  }

  if (displayDescriptionFields.has(toolName)) {
    return undefined;
  }

  return resolveDisplayDescriptionFromInput(input, 'description');
}
