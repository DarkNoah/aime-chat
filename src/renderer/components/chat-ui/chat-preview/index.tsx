import type { InlineChatImage } from '@/renderer/lib/inline-chat-image';
import { ThreadBrowserPreview } from './thread-browser-preview';
/* eslint-disable no-nested-ternary */
import React, { ForwardedRef, use, useEffect, useMemo, useState } from 'react';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../../ui/tabs';
import { ChatCanvas } from '../chat-canvas';
import { ToggleGroup, ToggleGroupItem } from '../../ui/toggle-group';
import { ChatToolResultPreview } from './chat-tool-result-preview';
import { ToolUIPart, UIMessage } from 'ai';
import { Streamdown } from '../../ai-elements/streamdown';
import { ChatTodoList } from './chat-todo-list';
import { Button } from '../../ui/button';
import { ChatPreviewType, ChatPreviewData } from '@/types/chat';
import {
  IconCheckbox,
  IconListCheck,
  IconWorld,
  IconChartBar,
  IconTool,
  IconFile,
  IconFolder,
  IconDashboard,
  IconTimeline,
} from '@tabler/icons-react';
import { ChatUsageView } from '../chat-usage-view';
import { ChatFilesystem } from '../chat-filesystem';
import { useGlobal } from '@/renderer/hooks/use-global';
import { useTranslation } from 'react-i18next';
import { Project } from '@/types/project';
import { ProjectView } from '../../project-ui/project-view';
import type { ChatFileSelectionReference } from '@/renderer/lib/chat-file-selection';
import { ProjectTimelineView } from '../../project-ui/project-timeline-view';
import { MarkdownLinkContext } from '../../ai-elements/streamdown/lib/link';

export type ChatPreviewProps = {
  threadId?: string;
  resourceId?: string;
  workspace?: string;
  part?: ToolUIPart;
  previewData?: ChatPreviewData;
  project?: Project;
  onPreviewDataChange?: (previewData: ChatPreviewData) => void;
  onProjectChanged?: () => void;
  onAddToChat?: (reference: ChatFileSelectionReference) => void;
  onAddImageToChat?: (image: InlineChatImage) => void;
  onThreadSelect?: (threadId: string) => void;
};

export interface ChatPreviewRef {}

// type PreviewType = 'webPreview' | 'canvas' | 'tool-result';

export const ChatPreview = React.forwardRef<ChatPreviewRef, ChatPreviewProps>(
  (props: ChatPreviewProps, ref: ForwardedRef<ChatPreviewRef>) => {
    const {
      part,
      previewData,
      onPreviewDataChange,
      threadId,
      resourceId,
      workspace,
      project,
      onProjectChanged,
      onAddToChat,
      onAddImageToChat,
      onThreadSelect,
    } = props;
    const [messages, setMessages] = useState<UIMessage[]>([]);
    const { appInfo } = useGlobal();
    const { t } = useTranslation();
    const markdownLinkContext = useMemo(
      () => ({ threadId, workspace }),
      [threadId, workspace],
    );
    useEffect(() => {
      if (previewData.previewPanel === ChatPreviewType.MESSAGES && threadId) {
        const getMessages = async () => {
          const res = await window.electron.mastra.getThreadMessages({
            threadId,
          });
          setMessages(res.messages);
          console.log(res);
        };
        getMessages();
      }
    }, [previewData.previewPanel, threadId]);
    // const [previewType, setPreviewType] = useState<ChatPreviewType>(
    //   ChatPreviewType.TOOL_RESULT,
    // );
    return (
      <MarkdownLinkContext.Provider value={markdownLinkContext}>
        <div className="h-full w-full flex flex-col gap-2 ">
          <ToggleGroup
            type="single"
            variant="outline"
            className="flex-wrap"
            spacing={2}
            size="sm"
            value={previewData?.previewPanel}
            onValueChange={(value) =>
              onPreviewDataChange?.((prev) => {
                return {
                  ...prev,
                  previewPanel: value as ChatPreviewType,
                };
              })
            }
          >
            <ToggleGroupItem
              value={ChatPreviewType.FILE_SYSTEM}
              size="sm"
              className="data-[state=off]:bg-transparent bg-secondary "
            >
              <IconFolder />
              {t('chat.file_system')}
            </ToggleGroupItem>
            {project && (
              <ToggleGroupItem
                value={ChatPreviewType.PROJECT}
                size="sm"
                className="data-[state=off]:bg-transparent bg-secondary "
              >
                <IconDashboard />
                {t('chat.project')}
              </ToggleGroupItem>
            )}
            {project && (
              <ToggleGroupItem
                value={ChatPreviewType.TIMELINE}
                size="sm"
                className="data-[state=off]:bg-transparent bg-secondary "
              >
                <IconTimeline />
                {t('timeline.tab')}
              </ToggleGroupItem>
            )}
            <ToggleGroupItem
              value={ChatPreviewType.TODO}
              size="sm"
              className="data-[state=off]:bg-transparent bg-secondary "
            >
              <IconListCheck />
              Todo List
            </ToggleGroupItem>
            <ToggleGroupItem
              value={ChatPreviewType.WEB_PREVIEW}
              size="sm"
              className="data-[state=off]:bg-transparent bg-secondary "
            >
              <IconWorld />
              {t('browser.title')}
            </ToggleGroupItem>
            {/* <ToggleGroupItem
            value={ChatPreviewType.CANVAS}
            className="data-[state=off]:bg-transparent bg-secondary "
          >
            Canvas
          </ToggleGroupItem> */}
            <ToggleGroupItem
              value={ChatPreviewType.TOOL_RESULT}
              className="data-[state=off]:bg-transparent bg-secondary "
            >
              <IconTool></IconTool>
              {t('chat.tool_result')}
            </ToggleGroupItem>

            {!appInfo.isPackaged && (
              <ToggleGroupItem
                value={ChatPreviewType.MESSAGES}
                className="data-[state=off]:bg-transparent bg-secondary "
              >
                Messages
              </ToggleGroupItem>
            )}
            <ToggleGroupItem
              value={ChatPreviewType.USAGE}
              className="data-[state=off]:bg-transparent bg-secondary "
            >
              <IconChartBar />
              {t('chat.usage')}
            </ToggleGroupItem>
          </ToggleGroup>
          <div
            className={`flex-1 h-full min-h-0 ${
              previewData.previewPanel === ChatPreviewType.USAGE ||
              previewData.previewPanel === ChatPreviewType.PROJECT ||
              previewData.previewPanel === ChatPreviewType.TIMELINE
                ? 'hidden'
                : ''
            }`}
          >
            <div
              className={`h-full ${previewData.previewPanel === ChatPreviewType.WEB_PREVIEW ? '' : 'hidden'}`}
            >
              {threadId ? (
                <ThreadBrowserPreview
                  key={threadId}
                  threadId={threadId}
                  active={
                    previewData.previewPanel === ChatPreviewType.WEB_PREVIEW
                  }
                  request={previewData.webPreviewRequest}
                />
              ) : null}
            </div>

            {/* <div
            className={`h-full ${previewData.previewPanel === ChatPreviewType.CANVAS ? '' : 'hidden'}`}
          >
            <ChatCanvas></ChatCanvas>
          </div> */}

            <div
              className={`h-full ${previewData.previewPanel === ChatPreviewType.FILE_SYSTEM ? '' : 'hidden'}`}
            >
              <ChatFilesystem
                key={threadId}
                workspace={workspace}
                filePreviewRequest={
                  previewData.filePreviewRequest?.threadId === threadId
                    ? previewData.filePreviewRequest
                    : undefined
                }
                onAddToChat={onAddToChat}
                onAddImageToChat={onAddImageToChat}
                active={
                  previewData.previewPanel === ChatPreviewType.FILE_SYSTEM
                }
                className="rounded-xl border"
              />
            </div>

            <div
              className={`h-full ${previewData.previewPanel === ChatPreviewType.TODO ? '' : 'hidden'}`}
            >
              <ChatTodoList
                todos={previewData?.todos}
                tasks={previewData?.tasks}
              ></ChatTodoList>
            </div>

            <div
              className={`h-full overflow-y-auto ${previewData.previewPanel === ChatPreviewType.TOOL_RESULT ? '' : 'hidden'}`}
            >
              <ChatToolResultPreview
                part={part}
                threadId={threadId}
                title={part?.type?.split('-').slice(1).join('-')}
              />
            </div>
            {!appInfo.isPackaged && (
              <div
                className={`h-full ${previewData.previewPanel === ChatPreviewType.MESSAGES ? '' : 'hidden'}`}
              >
                {messages && (
                  <pre className="whitespace-pre-wrap break-all p-4 bg-secondary rounded-2xl h-full overflow-y-auto text-xs">
                    {JSON.stringify(messages, null, 2)}
                  </pre>
                )}
              </div>
            )}
          </div>
          {previewData.previewPanel === ChatPreviewType.USAGE ? (
            <div className="min-h-0 flex-1 overflow-y-auto">
              <ChatUsageView
                threadId={threadId}
                resourceId={resourceId}
              ></ChatUsageView>
            </div>
          ) : null}
          {project && (
            <div
              className={`min-h-0 flex-1 overflow-y-auto ${previewData.previewPanel === ChatPreviewType.PROJECT ? '' : 'hidden'}`}
            >
              <ProjectView
                project={project}
                onProjectChanged={() => {
                  onProjectChanged?.();
                }}
              ></ProjectView>
            </div>
          )}
          {project && (
            <div
              className={`min-h-0 flex-1 ${previewData.previewPanel === ChatPreviewType.TIMELINE ? '' : 'hidden'}`}
            >
              <ProjectTimelineView
                project={project}
                active={previewData.previewPanel === ChatPreviewType.TIMELINE}
                onThreadSelect={onThreadSelect}
              />
            </div>
          )}
        </div>
      </MarkdownLinkContext.Provider>
    );
  },
);
