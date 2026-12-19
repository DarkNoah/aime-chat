import React, {
  ComponentProps,
  ForwardedRef,
  ReactNode,
  useEffect,
  useState,
} from 'react';
import { Badge } from '../../ui/badge';
import { cn } from '@/renderer/lib/utils';
import { ToolUIPart } from 'ai';
import {
  CheckCircleIcon,
  CircleIcon,
  CircleQuestionMark,
  ClockIcon,
  XCircleIcon,
} from 'lucide-react';
import { AskUserQuestionMessage } from './ask-user-question-message';
import {
  Confirmation,
  ConfirmationAccepted,
  ConfirmationAction,
  ConfirmationActions,
  ConfirmationRejected,
  ConfirmationRequest,
  ConfirmationTitle,
} from '../../ai-elements/confirmation';
import { TodoWriteMessage } from './todo-write-message';
import { WriteMessage } from './write-message';
import { Button } from '../../ui/button';
import { useTranslation } from 'react-i18next';
import { TaskMessage } from './task-message';
import { GenerateImageMessage } from './generate-image';
import { SendEventMessage } from './send-event-message';
import { VisionMessage } from './vision-message';
import { getToolMessageDescription } from '@/utils/tool-message';
import {
  getToolNameFromPart,
  getToolPartDisplayDescription,
  isToolPartDenied,
  isToolPartFailed,
} from '@/utils/tool-display';
import {
  hydrateToolPart,
  loadToolCallDetail,
} from '@/renderer/lib/tool-call-detail';
import { CreatePlanMessage } from './create-plan-message';
import { isArray, isObject } from '@/utils/is';
import {
  ChatMessageAttachment,
  ChatMessageAttachments,
} from '../chat-message-attachment';
import { IntelligentUIMessage } from './intelligent-ui-message';
import { TextToSpeechMessage } from './text-to-speech-message';
import { ListVoicesMessage } from './list-voices-message';
import { ExecMessage } from './exec-message';

export type ToolSuspended = {
  toolName: string;
  toolCallId: string;
  suspendPayload: Record<string, any>;
  type: 'suspended';
  runId: string;
};

export interface ToolMessageRef {}

export type ToolMessageProps = Omit<ComponentProps<typeof Badge>, 'part'> & {
  threadId?: string;
  part?: ToolUIPart;
  title?: string;
  hideHeader?: boolean;
  isSuspended?: boolean;
  suspendedData?: ToolSuspended;
  onResume?: (resumeData: Record<string, any>) => void;
  onToolMessageClick?: (toolMessage: ToolUIPart) => void;
};

const INLINE_DETAIL_TOOLS = new Set([
  'AskUserQuestion',
  'IntelligentUI',
  'InteractiveHtml',
  'CreatePlan',
  'TodoWrite',
  'Write',
  'GenerateImage',
  'EditImage',
  'RemoveBackground',
  'Message',
  'TextToSpeech',
  'ListVoices',
  'Vision',
  'Exec',
]);

export type ToolApproval = {
  toolName: string;
  args: Record<string, any>;
  type: 'approval';
  runId: string;
};

const getStatusBadge = (part: ToolUIPart, isSuspended: boolean) => {
  const icons: Record<
    | ToolUIPart['state']
    | 'approval-requested'
    | 'approval-responded'
    | 'output-denied',
    ReactNode
  > = {
    'input-streaming': <CircleIcon className="size-4" />,
    'input-available': <ClockIcon className="size-4 animate-pulse" />,
    'approval-requested': (
      <CircleQuestionMark className="size-4 text-yellow-600 animate-pulse" />
    ),
    'approval-responded': <CheckCircleIcon className="size-4 text-blue-600" />,
    'output-available': <CheckCircleIcon className="size-4 text-green-600" />,
    'output-error': <XCircleIcon className="size-4 text-red-600" />,
    'output-denied': <XCircleIcon className="size-4 text-orange-600" />,
  };
  if (isToolPartFailed(part)) {
    return icons['output-error'];
  }
  if (isToolPartDenied(part)) {
    return icons['output-denied'];
  }
  if (isSuspended === true) {
    return icons['approval-requested'];
  }

  return (
    <>
      {icons[part?.state]}
      {/* {labels[status]} */}
    </>
  );
};

export const ToolMessage = React.forwardRef<ToolMessageRef, ToolMessageProps>(
  (props: ToolMessageProps, ref: ForwardedRef<ToolMessageRef>) => {
    const {
      className,
      threadId,
      part,
      title,
      hideHeader,
      isSuspended,
      suspendedData,
      onResume,
      onToolMessageClick,
      onClick,
      ...rest
    } = props;

    const toolName = title ?? (part ? getToolNameFromPart(part) : '');
    const [detailPart, setDetailPart] = useState<ToolUIPart | undefined>();
    const resolvedPart = detailPart ?? part;
    const needsInlineDetail =
      !!part?.toolCallId && INLINE_DETAIL_TOOLS.has(toolName);

    useEffect(() => {
      setDetailPart(undefined);
    }, [part?.toolCallId, part?.state]);

    useEffect(() => {
      if (!needsInlineDetail || !threadId || !part?.toolCallId) return;
      let cancelled = false;
      loadToolCallDetail(threadId, part.toolCallId)
        .then((detail) => {
          if (!cancelled && detail && part) {
            setDetailPart(hydrateToolPart(part, detail));
          }
        })
        .catch(() => undefined);
      return () => {
        cancelled = true;
      };
    }, [needsInlineDetail, threadId, part, part?.toolCallId, part?.state]);

    const handleClick = async (event: React.MouseEvent<HTMLDivElement>) => {
      onClick?.(event as any);
      if (!part) return;
      let nextPart = resolvedPart ?? part;
      if (threadId && part.toolCallId) {
        try {
          const detail = await loadToolCallDetail(threadId, part.toolCallId);
          if (detail) {
            nextPart = hydrateToolPart(part, detail);
            setDetailPart(nextPart);
          }
        } catch {
          // Keep the slim summary if detail loading fails.
        }
      }
      onToolMessageClick?.(nextPart);
    };
    // const state = useMemo(() => {
    //   setToolName(part?.type?.split('-').slice(1).join('-'));
    //   return part?.state === 'output-available' &&
    //     part?.output?.code === 'TOOL_EXECUTION_FAILED'
    //     ? 'output-error'
    //     : part?.state;
    // }, [part?.state, part?.output?.code, part?.type]);

    const renderExtendContent = () => {
      if (!resolvedPart) return null;
      if (
        toolName === 'AskUserQuestion' &&
        resolvedPart?.state === 'input-available'
      ) {
        return (
          <AskUserQuestionMessage
            part={resolvedPart}
            suspendedData={suspendedData}
            onResume={onResume}
          />
        );
      } else if (toolName === 'CreatePlan') {
        return (
          <CreatePlanMessage
            part={resolvedPart}
            suspendedData={suspendedData}
            onResume={onResume}
          ></CreatePlanMessage>
        );
      } else if (
        toolName === 'IntelligentUI' ||
        toolName === 'InteractiveHtml'
      ) {
        return (
          <IntelligentUIMessage
            part={resolvedPart}
            suspendedData={suspendedData}
            onResume={onResume}
          />
        );
      } else if (toolName === 'TodoWrite') {
        return <TodoWriteMessage part={resolvedPart}></TodoWriteMessage>;
      } else if (toolName === 'Write') {
        return <WriteMessage part={resolvedPart}></WriteMessage>;
      } else if (
        toolName === 'GenerateImage' ||
        toolName === 'EditImage' ||
        toolName === 'RemoveBackground'
      ) {
        return (
          <GenerateImageMessage part={resolvedPart}></GenerateImageMessage>
        );
      } else if (toolName === 'Message') {
        return (
          <SendEventMessage
            threadId={threadId}
            part={resolvedPart}
          ></SendEventMessage>
        );
      } else if (toolName === 'TextToSpeech') {
        return <TextToSpeechMessage part={resolvedPart} />;
      } else if (toolName === 'ListVoices') {
        return <ListVoicesMessage part={resolvedPart} />;
      } else if (toolName === 'Vision') {
        return (
          <VisionMessage
            threadId={threadId}
            part={resolvedPart}
          ></VisionMessage>
        );
      } else if (toolName === 'Exec') {
        return <ExecMessage part={resolvedPart} />;
      } else if (
        resolvedPart?.state === 'output-available' &&
        isObject(resolvedPart?.output) &&
        Object.keys(resolvedPart?.output).length === 1
      ) {
        const key = Object.keys(resolvedPart?.output)[0];
        if (isArray(resolvedPart?.output[key])) {
          return (
            <ChatMessageAttachments className="ml-0">
              {isArray(resolvedPart?.output[key]) &&
                resolvedPart?.output[key]?.map((item: any, i: number) => {
                  if (item.type === 'image') {
                    return (
                      <ChatMessageAttachment
                        key={`output-image-${i}`}
                        data={item}
                      />
                    );
                  }
                  return null;
                })}
            </ChatMessageAttachments>
          );
        }
      }
      return null;
    };

    const displayDescription =
      (part && getToolPartDisplayDescription(part)) ||
      (part?.input && typeof part.input !== 'string'
        ? getToolMessageDescription(toolName, part.input)
        : undefined);

    return (
      <div className="flex flex-col">
        {!hideHeader && part && (
          <Badge
            variant="secondary"
            className={cn(
              'not-prose mb-4 border cursor-pointer items-center flex flex-row',
              className,
            )}
            onClick={handleClick}
            {...rest}
          >
            {getStatusBadge(part, isSuspended)}
            <span className="font-medium text-sm">{toolName}</span>
            {displayDescription && (
              <span className=" ml-1 text-xs text-muted-foreground truncate max-w-[250px] block">
                {displayDescription}
              </span>
            )}
          </Badge>
        )}
        {renderExtendContent()}
      </div>
    );
  },
);

export const ToolMessageApproval = ({
  approval,
  onReject,
  onAccept,
}: {
  approval?: ToolApproval;
  onReject?: (approval: ToolApproval) => void;
  onAccept?: (approval: ToolApproval) => void;
}) => {
  const { t } = useTranslation();
  return (
    <Confirmation
      approval={{ id: approval?.runId, approved: true }}
      state="approval-requested"
      className="w-fit"
    >
      <ConfirmationTitle>
        <ConfirmationRequest>
          {t('tools.approval_description')}
        </ConfirmationRequest>
      </ConfirmationTitle>
      <ConfirmationActions>
        <ConfirmationAction
          onClick={() => {
            onReject?.(approval);
          }}
          variant="outline"
        >
          {t('common.reject')}
        </ConfirmationAction>
        <ConfirmationAction
          onClick={() => {
            onAccept?.(approval);
          }}
          variant="default"
        >
          {t('common.accept')}
        </ConfirmationAction>
      </ConfirmationActions>
    </Confirmation>
  );
};
