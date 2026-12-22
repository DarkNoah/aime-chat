import React, { useEffect, useMemo, useState } from 'react';
import type { ToolUIPart } from 'ai';
import { useTranslation } from 'react-i18next';
import {
  FileSearchIcon,
  GlobeIcon,
  SearchIcon,
  TerminalIcon,
  WrenchIcon,
} from 'lucide-react';
import {
  ChainOfThought,
  ChainOfThoughtContent,
  ChainOfThoughtHeader,
  ChainOfThoughtStep,
} from '../../ai-elements/chain-of-thought';
import {
  ToolApproval,
  ToolMessage,
  ToolMessageApproval,
  ToolSuspended,
} from './index';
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

export type ToolCallChainItem = {
  type: 'tool';
  part: ToolUIPart;
  approvalData?: ToolApproval;
  suspendedData?: ToolSuspended;
  isSuspended?: boolean;
};

export type ToolCallChainProps = {
  items: ToolCallChainItem[];
  threadId?: string;
  defaultOpen?: boolean;
  onResumeChat: (
    runId: string,
    toolCallId: string,
    approved?: boolean,
    resumeData?: Record<string, any>,
  ) => void;
  onToolMessageClick?: (toolMessage: ToolUIPart) => void;
};

function getToolIcon(toolName: string) {
  switch (toolName) {
    case 'Read':
    case 'Write':
    case 'Edit':
    case 'Glob':
      return FileSearchIcon;
    case 'Grep':
    case 'WebSearch':
    case 'KnowledgeBaseSearch':
    case 'MemorySearch':
      return SearchIcon;
    case 'WebFetch':
      return GlobeIcon;
    case 'Bash':
    case 'BashOutput':
    case 'KillBash':
    case 'Exec':
    case 'CodeExecution':
      return TerminalIcon;
    default:
      return WrenchIcon;
  }
}

function getStepStatus(
  part: ToolUIPart,
  isSuspended?: boolean,
): 'complete' | 'active' | 'pending' | 'error' | 'denied' {
  if (isSuspended) return 'active';
  if (isToolPartDenied(part)) return 'denied';
  if (isToolPartFailed(part)) return 'error';
  if (part.state === 'output-available') {
    return 'complete';
  }
  if (part.state === 'input-available' || part.state === 'input-streaming') {
    return 'active';
  }
  return 'pending';
}

export function ToolCallChain({
  items,
  threadId,
  defaultOpen = false,
  onResumeChat,
  onToolMessageClick,
}: ToolCallChainProps) {
  const { t } = useTranslation();
  const needsUserAction = items.some(
    (item) => item.approvalData || item.isSuspended,
  );
  const [open, setOpen] = useState(defaultOpen || needsUserAction);

  useEffect(() => {
    if (needsUserAction) {
      setOpen(true);
    }
  }, [needsUserAction]);

  const header = useMemo(() => {
    const running = items.some(
      (item) =>
        item.isSuspended ||
        item.part.state === 'input-available' ||
        item.part.state === 'input-streaming',
    );
    if (running) {
      return t('chat.tool_calls_running', 'Running tools');
    }
    const failedCount = items.filter((item) =>
      isToolPartFailed(item.part),
    ).length;
    if (failedCount > 0) {
      return t('chat.chain_of_thought_failed', {
        count: items.length,
        failed: failedCount,
        defaultValue: '{{count}} steps · {{failed}} failed',
      });
    }
    return t('chat.tool_calls_count', {
      count: items.length,
      defaultValue: '{{count}} tools',
    });
  }, [items, t]);

  if (items.length === 0) return null;

  return (
    <ChainOfThought
      open={open}
      onOpenChange={setOpen}
      className="mb-3 w-fit max-w-full"
    >
      <ChainOfThoughtHeader>{header}</ChainOfThoughtHeader>
      <ChainOfThoughtContent>
        {items.map((item) => {
          const toolName = getToolNameFromPart(item.part);
          const description = getToolPartDisplayDescription(item.part);
          return (
            <ChainOfThoughtStep
              key={item.part.toolCallId}
              icon={getToolIcon(toolName)}
              label={toolName}
              description={description}
              status={getStepStatus(item.part, item.isSuspended)}
              onLabelClick={() => {
                const openDetail = async () => {
                  if (!onToolMessageClick) return;
                  if (!threadId || !item.part.toolCallId) {
                    onToolMessageClick(item.part);
                    return;
                  }
                  try {
                    const detail = await loadToolCallDetail(
                      threadId,
                      item.part.toolCallId,
                    );
                    onToolMessageClick(hydrateToolPart(item.part, detail));
                  } catch {
                    onToolMessageClick(item.part);
                  }
                };
                openDetail();
              }}
            >
              <ToolMessage
                part={item.part}
                threadId={threadId}
                hideHeader
                isSuspended={item.isSuspended}
                suspendedData={item.suspendedData}
                onResume={(value) => {
                  if (item.suspendedData?.runId) {
                    onResumeChat(
                      item.suspendedData.runId,
                      item.part.toolCallId,
                      undefined,
                      value,
                    );
                  }
                }}
                onToolMessageClick={onToolMessageClick}
              />
              {item.approvalData && (
                <ToolMessageApproval
                  approval={item.approvalData}
                  onReject={() => {
                    onResumeChat(
                      item.approvalData!.runId,
                      item.part.toolCallId,
                      false,
                    );
                  }}
                  onAccept={() => {
                    onResumeChat(
                      item.approvalData!.runId,
                      item.part.toolCallId,
                      true,
                    );
                  }}
                />
              )}
            </ChainOfThoughtStep>
          );
        })}
      </ChainOfThoughtContent>
    </ChainOfThought>
  );
}
