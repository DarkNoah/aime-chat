export const LAST_PERSONAL_CHAT_MODEL_KEY =
  'aime-chat:last-personal-chat-model';

type ReadableStorage = Pick<Storage, 'getItem'>;
type WritableStorage = Pick<Storage, 'setItem'>;

function normalizeModelId(modelId?: string | null): string | undefined {
  const value = modelId?.trim();
  return value || undefined;
}

export function readLastPersonalChatModel(
  storage: ReadableStorage = window.localStorage,
): string | undefined {
  return normalizeModelId(storage.getItem(LAST_PERSONAL_CHAT_MODEL_KEY));
}

export function writeLastPersonalChatModel(
  modelId: string,
  storage: WritableStorage = window.localStorage,
): void {
  const value = normalizeModelId(modelId);
  if (!value) return;
  storage.setItem(LAST_PERSONAL_CHAT_MODEL_KEY, value);
}

export function resolveChatUiModel(options: {
  threadModelId?: string | null;
  projectId?: string | null;
  projectDefaultModelId?: string | null;
  lastPersonalModelId?: string | null;
  systemDefaultModelId?: string | null;
}): string | undefined {
  const systemDefaultModelId = normalizeModelId(options.systemDefaultModelId);
  if (options.projectId) {
    return (
      normalizeModelId(options.threadModelId) ||
      normalizeModelId(options.projectDefaultModelId) ||
      systemDefaultModelId
    );
  }

  return (
    normalizeModelId(options.lastPersonalModelId) || systemDefaultModelId
  );
}

export async function persistProjectDefaultModel(
  projectId: string,
  modelId: string,
): Promise<void> {
  const nextModelId = normalizeModelId(modelId);
  if (!projectId || !nextModelId) return;

  const project = await window.electron.projects.getProject(projectId);
  if (!project?.id || project.defaultModelId === nextModelId) return;

  const { skills: _skills, agentsMd: _agentsMd, ...projectData } = project;
  await window.electron.projects.saveProject({
    ...projectData,
    defaultModelId: nextModelId,
  });
}
