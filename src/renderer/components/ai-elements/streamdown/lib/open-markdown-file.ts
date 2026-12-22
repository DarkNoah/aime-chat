import { eventBus } from '@/renderer/lib/event-bus';
import { isFileWithinDirectory } from '@/renderer/components/chat-ui/chat-filesystem/file-preview-path';

export async function openMarkdownFile(
  filePath: string,
  options: {
    threadId?: string;
    workspace?: string;
    compact?: boolean;
  } = {},
): Promise<void> {
  const { threadId, workspace, compact } = options;
  if (threadId && workspace && !compact) {
    try {
      const info = await window.electron.app.getFileInfo(filePath);
      if (
        info?.isExist &&
        info.isFile !== false &&
        isFileWithinDirectory(filePath, workspace)
      ) {
        eventBus.emit(`chat:onEvent:${threadId}`, {
          event: 'file_preview',
          data: { filePath },
        });
        return;
      }
    } catch {
      // Fall through to the system opener when the file cannot be inspected.
    }
  }
  await window.electron.app.openPath(filePath);
}
