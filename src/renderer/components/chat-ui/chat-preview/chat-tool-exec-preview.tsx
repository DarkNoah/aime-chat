import type { ToolUIPart } from 'ai';
import { IconAlertTriangle, IconClock } from '@tabler/icons-react';
import { useTranslation } from 'react-i18next';
import { Streamdown } from '../../ai-elements/streamdown';
import { Alert, AlertTitle } from '../../ui/alert';
import { Badge } from '../../ui/badge';
import { Spinner } from '../../ui/spinner';
import {
  ChatMessageAttachment,
  ChatMessageAttachments,
} from '../chat-message-attachment';
import {
  parseExecInput,
  parseExecOutput,
  type ExecPreviewImagePart,
} from '../exec-preview-model';

function formatDuration(ms: number) {
  if (ms % 1000 === 0) return `${ms / 1000}s`;
  return `${ms}ms`;
}

function ExecImage({
  part,
  index,
}: {
  part: ExecPreviewImagePart;
  index: number;
}) {
  return (
    <ChatMessageAttachment
      data={{
        type: 'file',
        mediaType: part.mimeType,
        url: part.data.startsWith('data:')
          ? part.data
          : `data:${part.mimeType};base64,${part.data}`,
        filename: `exec-${index + 1}`,
      }}
    />
  );
}

export function ChatToolExecPreview({ part }: { part?: ToolUIPart }) {
  const { t } = useTranslation();
  const input = parseExecInput(part?.input);
  const output = parseExecOutput(part?.output);
  const isRunning =
    !part?.output &&
    (part?.state === 'input-streaming' || part?.state === 'input-available');
  const errorText =
    typeof (part as { errorText?: unknown } | undefined)?.errorText === 'string'
      ? ((part as { errorText?: string }).errorText ?? '').trim()
      : '';
  const showErrorAlert =
    Boolean(errorText) &&
    !output?.parts.some(
      (item) => item.type === 'text' && item.text.trim() === errorText,
    );

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-1.5">
        <Badge variant="secondary">JavaScript</Badge>
        {input.timeoutMs ? (
          <Badge variant="outline">
            <IconClock className="size-3" />
            {t('chat.exec_timeout', {
              value: formatDuration(input.timeoutMs),
            })}
          </Badge>
        ) : null}
        {input.maxOutputTokens ? (
          <Badge variant="outline">
            {t('chat.exec_output_budget', { count: input.maxOutputTokens })}
          </Badge>
        ) : null}
        {output?.truncated ? (
          <Badge variant="outline">{t('chat.exec_truncated')}</Badge>
        ) : null}
        {output?.isError ? (
          <Badge variant="outline" className="text-destructive">
            {t('chat.exec_failed')}
          </Badge>
        ) : null}
      </div>

      {input.code ? (
        <Streamdown className="whitespace-normal break-all">
          {`\`\`\`javascript\n${input.code}\n\`\`\``}
        </Streamdown>
      ) : null}

      {isRunning ? (
        <div className="flex items-center gap-2 py-2 text-sm text-muted-foreground">
          <Spinner />
          {t('chat.exec_running')}
        </div>
      ) : null}

      {output ? (
        <section className="flex flex-col gap-2">
          <h4 className="text-sm font-medium">{t('chat.exec_output')}</h4>
          {output.parts.length === 0 ? (
            <p className="rounded-md border border-dashed px-3 py-4 text-center text-xs text-muted-foreground">
              {t('chat.exec_no_output')}
            </p>
          ) : (
            output.parts.map((item, index) => {
              if (item.type === 'image') {
                const imageIndex = output.parts
                  .slice(0, index + 1)
                  .filter((partItem) => partItem.type === 'image').length;
                return (
                  <ChatMessageAttachments
                    className="ml-0"
                    key={`${part?.toolCallId}-image-${index}`}
                  >
                    <ExecImage part={item} index={imageIndex - 1} />
                  </ChatMessageAttachments>
                );
              }

              const isErrorPart =
                output.isError && item.text.trim().startsWith('exec:');
              if (isErrorPart) {
                return (
                  <Alert
                    key={`${part?.toolCallId}-error-${index}`}
                    variant="destructive"
                    className="bg-muted"
                  >
                    <IconAlertTriangle />
                    <AlertTitle className="whitespace-pre-wrap break-all">
                      {item.text}
                    </AlertTitle>
                  </Alert>
                );
              }

              return (
                <pre
                  className="text-sm break-all text-wrap bg-secondary p-4 rounded-2xl"
                  key={`${part?.toolCallId}-text-${index}`}
                >
                  {item.text}
                </pre>
              );
            })
          )}
        </section>
      ) : null}

      {showErrorAlert ? (
        <Alert variant="destructive" className="bg-muted">
          <IconAlertTriangle />
          <AlertTitle>{errorText}</AlertTitle>
        </Alert>
      ) : null}
    </div>
  );
}
