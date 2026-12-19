/* eslint-disable camelcase */
import React, {
  ForwardedRef,
  useCallback,
  useEffect,
  useState,
} from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '../../ui/card';
import { isArray, isObject, isString } from '@/utils/is';
import { Streamdown } from '../../ai-elements/streamdown';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../../ui/tabs';
import { cn } from '@/renderer/lib/utils';
import { Alert, AlertTitle } from '../../ui/alert';
import { AlertCircleIcon } from 'lucide-react';
import { ToolUIPart } from 'ai';
import {
  hydrateToolPart,
  loadToolCallDetail,
} from '@/renderer/lib/tool-call-detail';
import { Label } from '../../ui/label';
import { Badge } from '../../ui/badge';
import { Button } from '../../ui/button';
import { IconFile, IconSearch } from '@tabler/icons-react';
import {
  Item,
  ItemContent,
  ItemDescription,
  ItemMedia,
  ItemTitle,
} from '../../ui/item';
import ReactDiffViewer from 'react-diff-viewer';
import { useTheme } from 'next-themes';
import {
  ChatMessageAttachment,
  ChatMessageAttachments,
} from '../chat-message-attachment';
import { ChatToolGenerateImagePreview } from './chat-tool-generate-image-preview';
import { ChatToolBashPreview } from './chat-tool-bash-preview';
import { ChatToolExecPreview } from './chat-tool-exec-preview';
import { ChatToolAgentHistoryPreview } from './chat-tool-agent-history-preview';
import { ChatToolKnowledgeBaseSearchPreview } from './chat-tool-knowledge-base-search-preview';
import { ChatToolKnowledgeBaseGetItemPreview } from './chat-tool-knowledge-base-get-item-preview';
import { ChatToolKnowledgeBaseListPreview } from './chat-tool-knowledge-base-list-preview';
import { FileIcon } from '../../file-icon';
import { PhotoProvider, PhotoView } from 'react-photo-view';
import 'react-photo-view/dist/react-photo-view.css';

function FilePreview({ children }: { children?: React.ReactNode }) {
  // children 可能是 string / array / ReactNode，做个稳妥的抽取
  const path = Array.isArray(children)
    ? children.join('')
    : String(children ?? '');
  const src = path.startsWith('file://')
    ? path.toLowerCase().trim()
    : `file://${path.toLowerCase().trim()}`;

  const _path = path.toLowerCase().trim();

  if (!src) return null;
  const file_name = src.replaceAll('\\', '/').split('/')[
    src.replaceAll('\\', '/').split('/').length - 1
  ];

  if (src.endsWith('.mp3') || src.endsWith('.wav') || src.endsWith('.m4a')) {
    return (
      <audio controls preload="none" src={src} style={{ width: '100%' }}>
        <track kind="captions" />
      </audio>
    );
  } else if (
    src.endsWith('.mp4') ||
    src.endsWith('.avi') ||
    src.endsWith('.mov') ||
    src.endsWith('.flv') ||
    src.endsWith('.wmv') ||
    src.endsWith('.webm') ||
    src.endsWith('.m4v') ||
    // src.endsWith('.ts') ||
    src.endsWith('.mts') ||
    src.endsWith('.m2ts')
  ) {
    return (
      <video controls preload="none" src={src} style={{ width: '100%' }}>
        <track kind="captions" />
      </video>
    );
  } else if (
    src.endsWith('.jpg') ||
    src.endsWith('.jpeg') ||
    src.endsWith('.png') ||
    src.endsWith('.gif') ||
    src.endsWith('.bmp') ||
    src.endsWith('.tiff') ||
    src.endsWith('.ico') ||
    src.endsWith('.webp')
  ) {
    return (
      <PhotoProvider>
        <PhotoView src={src}>
          <img
            alt={file_name || 'attachment'}
            className="size-full object-cover rounded-2xl"
            height={100}
            src={src}
            width={100}
          />
        </PhotoView>
      </PhotoProvider>
    );
  } else if (src.endsWith('.pdf')) {
    return (
      <iframe
        src={src}
        style={{ width: '100%', height: '100%' }}
        title={file_name}
      />
    );
  } else {
    return (
      <Item
        variant="outline"
        className="cursor-pointer border-border/60 bg-secondary/60 p-2 gap-2 items-center flex flex-row flex-nowrap! w-auto max-w-[300px] transition-colors hover:bg-secondary"
        onClick={() => {
          window.electron.app.openPath(_path);
        }}
      >
        <ItemMedia>
          <FileIcon filePath={_path} className="size-10" />
        </ItemMedia>
        <ItemContent className="flex-1 min-w-0">
          <ItemTitle>{file_name}</ItemTitle>
          <ItemDescription className=" ">
            <span className="truncate line-clamp-1 block ">{_path}</span>
          </ItemDescription>
        </ItemContent>
      </Item>
    );
  }
}

export type ChatToolResultPreviewProps = {
  title?: string;
  part?: ToolUIPart;
  threadId?: string;
  className?: string;
};

export interface ChatToolResultPreviewRef { }

export const ChatToolResultPreview = React.forwardRef<
  ChatToolResultPreviewRef,
  ChatToolResultPreviewProps
>(
  (
    { part: incomingPart, title, className, threadId }: ChatToolResultPreviewProps,
    ref: ForwardedRef<ChatToolResultPreviewRef>,
  ) => {
    const [resolvedPart, setResolvedPart] = useState<ToolUIPart | undefined>(
      incomingPart,
    );
    useEffect(() => {
      setResolvedPart(incomingPart);
      if (!threadId || !incomingPart?.toolCallId) return;
      let cancelled = false;
      loadToolCallDetail(threadId, incomingPart.toolCallId)
        .then((detail) => {
          if (!cancelled && detail && incomingPart) {
            setResolvedPart(hydrateToolPart(incomingPart, detail));
          }
        })
        .catch(() => undefined);
      return () => {
        cancelled = true;
      };
    }, [threadId, incomingPart, incomingPart?.toolCallId, incomingPart?.state]);
    const part = resolvedPart;
    const toolName = part?.type?.split('-').slice(1).join('-');
    const { resolvedTheme } = useTheme();
    const renderResult = () => {
      if (!part?.output) return null;
      if (toolName === 'WebSearch') {
        return (
          <div className="flex flex-col gap-2 overflow-y-auto">
            {part.output?.results?.map((source: any, index: number) => (
              <Item
                variant="outline"
                key={`${source.href}-${index}`}
                className="cursor-pointer"
              >
                <ItemContent
                  onClick={() => {
                    if (source.href) window.open(source.href, '_blank');
                  }}
                >
                  <ItemTitle>{source.title}</ItemTitle>
                  <ItemDescription>{source.snippet}</ItemDescription>
                </ItemContent>
              </Item>
            ))}
            {part.output?.message && (
              <Item variant="muted">
                <ItemContent>
                  <ItemTitle>
                    <Streamdown className="whitespace-normal break-all">
                      {part.output?.message}
                    </Streamdown>
                  </ItemTitle>
                </ItemContent>
              </Item>
            )}
          </div>
        );
      }
      if (toolName === 'Bash' || toolName === 'Exec') {
        return null;
      }
      if (
        toolName === 'KnowledgeBaseSearch' ||
        toolName === 'KnowledgeBaseGetItem' ||
        toolName === 'KnowledgeBaseList'
      ) {
        return null;
      }
      if (
        isObject(part?.output) &&
        'content' in part.output &&
        isArray(part.output.content)
      ) {
        return (
          <Tabs defaultValue="code">
            <TabsList>
              <TabsTrigger value="code">Code</TabsTrigger>
              <TabsTrigger value="text">Text</TabsTrigger>
            </TabsList>
            <TabsContent value="code">
              {part.output.content
                .filter((item: any) => item.type === 'text')
                .map((item: any, index: number) => {
                  return (
                    <pre className="text-sm break-all text-wrap bg-secondary p-4 rounded-2xl">
                      {item.text}
                    </pre>
                  );
                })}
              <ChatMessageAttachments className="mt-2 ml-0">
                {part.output.content
                  .filter(
                    (item: any) =>
                      item.type === 'image' || item.type === 'video',
                  )
                  .map((p, i) => {
                    return (
                      <ChatMessageAttachment
                        data={p}
                        key={`${part.toolCallId}-${p.type}-${i}`}
                      />
                    );
                  })}
              </ChatMessageAttachments>
            </TabsContent>
            <TabsContent value="text">
              {part.output.content
                .filter((item: any) => item.type === 'text')
                .map((item: any, index: number) => {
                  return (
                    <Streamdown
                      key={index}
                      className="bg-secondary p-4 rounded-2xl whitespace-normal break-all"
                    >
                      {item.text}
                    </Streamdown>
                  );
                })}
            </TabsContent>
          </Tabs>
        );
      } else if (isString(part.output)) {
        return (
          <Tabs defaultValue="markdown">
            <TabsList>
              <TabsTrigger value="markdown">Markdown</TabsTrigger>
              <TabsTrigger value="text">Text</TabsTrigger>
            </TabsList>
            <TabsContent value="markdown">
              <Streamdown
                key={`${part.toolCallId}-markdown`}
                className="bg-secondary p-4 rounded-2xl  text-wrap break-all whitespace-normal"
                allowedTags={{
                  file: [],
                }}
                components={{
                  file: FilePreview,
                }}
              >
                {part.output}
              </Streamdown>
            </TabsContent>
            <TabsContent value="text">
              <pre className="text-sm break-all text-wrap bg-secondary p-4 rounded-2xl">
                {part.output}
              </pre>
            </TabsContent>
          </Tabs>
        );
      } else if (
        isObject(part.output) &&
        'code' in part.output &&
        part.output.code === 'TOOL_EXECUTION_FAILED'
      ) {
        return (
          <Alert variant="destructive" className="bg-muted">
            <AlertCircleIcon />
            <AlertTitle>{part.output.message}</AlertTitle>
          </Alert>
        );
      } else if (
        isObject(part?.output) &&
        'result' in part.output &&
        isArray(part.output.result)
      ) {
        return (
          <ChatMessageAttachments className="mt-2 ml-0 flex flex-col gap-2">
            {part.output.result.map((result: any, index: number) => {
              if (result.type === 'text') {
                return (
                  <Streamdown
                    key={`${part.toolCallId}-${result.type}-${index}`}
                    className="whitespace-normal break-all"
                  >
                    {result.text}
                  </Streamdown>
                );
              }

              if (result.type === 'image') {
                return (
                  <ChatMessageAttachment
                    data={result}
                    key={`${part.toolCallId}-${result.type}-${index}`}
                  />
                );
              }

              return (
                <pre className="text-sm break-all text-wrap bg-secondary p-4 rounded-2xl">
                  {JSON.stringify(result, null, 2)}
                </pre>
              );
            })}
          </ChatMessageAttachments>
        );
      }
      return (
        <>
          <Label>Output</Label>
          <pre className="text-sm break-all text-wrap bg-secondary p-4 rounded-2xl">
            {JSON.stringify(part.output, null, 2)}
          </pre>
        </>
      );
    };

    const renderInput = useCallback(() => {
      if (
        !part?.input &&
        toolName !== 'KnowledgeBaseSearch' &&
        toolName !== 'KnowledgeBaseGetItem' &&
        toolName !== 'KnowledgeBaseList'
      ) {
        return null;
      }
      switch (toolName) {
        case 'PythonExecute':
        case 'CodeExecution':
          return (
            <>
              {part?.input?.packages && isArray(part?.input?.packages) && (
                <div className="flex flex-row gap-2 flex-wrap">
                  {part?.input?.packages?.map((p) => {
                    return <Badge variant="secondary">{p}</Badge>;
                  })}
                </div>
              )}

              {part?.input.code && (
                <Streamdown className="whitespace-normal break-all">
                  {`\`\`\`python\n${part?.input.code}\n\`\`\``}
                </Streamdown>
              )}
            </>
          );
        case 'WebSearch':
          return (
            <Badge variant="secondary">
              <IconSearch></IconSearch>
              {part?.input?.query}
            </Badge>
          );
        case 'Read':
        case 'Write':
          return (
            <div className="overflow-hidden">
              <Button
                variant="link"
                className="bg-muted w-full justify-start"
                onClick={() => {
                  window.electron.app.openPath(part?.input?.file_path);
                }}
              >
                <IconFile></IconFile>
                {part?.input?.file_path}
              </Button>
              {part?.input?.content && (
                <Streamdown className="whitespace-normal break-all">
                  {`\`\`\`text\n${part?.input.content}\n\`\`\``}
                </Streamdown>
              )}
            </div>
          );
        case 'Task':
        case 'Agent': {
          const { description, prompt, subagent_type } = part?.input as {
            description: string;
            prompt?: string;
            subagent_type: string;
          };
          return (
            <div className="flex flex-col gap-2">
              <Badge>@{subagent_type}</Badge>
              <small className="text-wrap text-muted-foreground">
                {description}
              </small>
              <pre className="text-wrap text-sm break-all bg-secondary p-4 rounded-2xl">
                {prompt}
              </pre>
            </div>
          );
        }
        case 'Edit': {
          const { file_path, old_string, new_string, replace_all } =
            part?.input as {
              file_path: string;
              old_string: string;
              new_string: string;
              replace_all?: boolean;
            };
          return (
            <div className="overflow-hidden flex flex-col gap-2">
              <Button
                variant="link"
                className="bg-muted w-full justify-start"
                onClick={() => {
                  window.electron.app.openPath(file_path);
                }}
              >
                <IconFile></IconFile>
                {file_path}
              </Button>
              <div className="rounded-md overflow-hidden">
                <ReactDiffViewer
                  oldValue={old_string}
                  newValue={new_string}
                  splitView={false}
                  disableWordDiff
                  hideLineNumbers
                  useDarkTheme={resolvedTheme === 'dark'}
                  styles={{
                    variables: {},
                    line: {
                      padding: '10px 2px',
                      fontSize: 'var(--text-sm)',
                    },
                  }}
                // renderContent={this.highlightSyntax}
                />
              </div>

              {/* <pre className="text-wrap text-sm break-all bg-secondary rounded-md p-2">
                {old_string}
              </pre>
              <pre className="text-wrap text-sm break-all bg-secondary rounded-md p-2">
                {new_string}
              </pre> */}
            </div>
          );
        }
        case 'GenerateImage':
        case 'EditImage': {
          return <ChatToolGenerateImagePreview part={part} />;
        }
        case 'Bash':
          return <ChatToolBashPreview part={part} />;
        case 'Exec':
          return <ChatToolExecPreview part={part} />;
        case 'KnowledgeBaseSearch':
          return <ChatToolKnowledgeBaseSearchPreview part={part} />;
        case 'KnowledgeBaseGetItem':
          return <ChatToolKnowledgeBaseGetItemPreview part={part} />;
        case 'KnowledgeBaseList':
          return <ChatToolKnowledgeBaseListPreview part={part} />;

        default:
          return (
            <>
              <Label>Input</Label>
              <pre className="text-sm break-all text-wrap bg-secondary p-4 rounded-2xl">
                {JSON.stringify(part?.input)}
              </pre>
            </>
          );
      }
    }, [part, toolName]);
    const isKnowledgeBasePreview =
      toolName === 'KnowledgeBaseSearch' ||
      toolName === 'KnowledgeBaseGetItem' ||
      toolName === 'KnowledgeBaseList';
    const isExecPreview = toolName === 'Exec';
    const isToolExecutionFailure =
      isObject(part?.output) &&
      'code' in part.output &&
      part.output.code === 'TOOL_EXECUTION_FAILED';
    const toolExecutionFailureMessage = isToolExecutionFailure
      ? String(part.output.message ?? 'Tool execution failed')
      : undefined;
    return (
      <Card className={cn('h-fit w-full', className)}>
        <CardHeader>
          <CardTitle>
            {toolName}{' '}
            <small className="text-xs text-muted-foreground">
              {part?.toolCallId}
            </small>
          </CardTitle>
        </CardHeader>
        <CardContent>
          <div className="flex flex-col gap-2">
            {(part?.input ||
              (isKnowledgeBasePreview && !isToolExecutionFailure) ||
              (isExecPreview &&
                (part?.output ||
                  part?.state === 'input-available' ||
                  part?.state === 'input-streaming'))) && <>{renderInput()}</>}
            {part?.output && <>{renderResult()}</>}
            {!isExecPreview &&
            (part?.errorText ||
              (isKnowledgeBasePreview && toolExecutionFailureMessage)) ? (
              <Alert variant="destructive" className="bg-muted">
                <AlertCircleIcon />
                <AlertTitle>
                  {part?.errorText ?? toolExecutionFailureMessage}
                </AlertTitle>
              </Alert>
            ) : null}
            {(toolName === 'Agent' || toolName === 'Task') && part?.toolCallId ? (
              <ChatToolAgentHistoryPreview toolCallId={part.toolCallId} />
            ) : null}
          </div>
        </CardContent>
      </Card>
    );
  },
);
