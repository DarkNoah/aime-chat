import type { ToolUIPart } from 'ai';
import {
  ChatMessageAttachment,
  ChatMessageAttachments,
} from '../chat-message-attachment';
import { parseExecOutput } from '../exec-preview-model';

export function ExecMessage({ part }: { part: ToolUIPart }) {
  const output = parseExecOutput(part.output);
  const images = output?.parts.filter((item) => item.type === 'image') ?? [];

  if (images.length === 0) return null;

  return (
    <ChatMessageAttachments className="ml-0">
      {images.map((item, index) => (
        <ChatMessageAttachment
          key={`${part.toolCallId}-exec-image-${index}`}
          data={{
            type: 'file',
            mediaType: item.mimeType,
            url: item.data.startsWith('data:')
              ? item.data
              : `data:${item.mimeType};base64,${item.data}`,
            filename: `exec-${index + 1}`,
          }}
        />
      ))}
    </ChatMessageAttachments>
  );
}
