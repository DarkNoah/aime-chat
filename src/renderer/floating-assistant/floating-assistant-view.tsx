import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Wrench } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { AppChannel } from '@/types/ipc-channel';
import type {
  FloatingAssistantState,
  FloatingAssistantTool,
} from '@/types/app';
import defaultLogo from '@/../assets/icon.png';
import { useTheme } from 'next-themes';
import { Badge } from '../components/ui/badge';
import { Streamdown } from '../components/ai-elements/streamdown';
import { MarkdownLinkContext } from '../components/ai-elements/streamdown/lib/link';
import { toFileUrl } from '../components/chat-ui/chat-filesystem/file-workspace-utils';
import { FloatingAssistantAvatar } from './floating-assistant-avatar';
import { FloatingAssistantInput } from './floating-assistant-input';

const EMPTY_STATE: FloatingAssistantState = {
  text: '',
  status: 'idle',
  loading: true,
};

function formatToolTitle(tool: FloatingAssistantTool) {
  return tool.description ? `${tool.name}: ${tool.description}` : tool.name;
}

function ToolBadges({ tools }: { tools: FloatingAssistantTool[] }) {
  const { t } = useTranslation();
  const visible = tools.slice(0, 3);
  return (
    <div
      role="group"
      aria-label={t('floating_assistant.status.tool')}
      aria-live="polite"
      className="flex max-w-full shrink-0 flex-wrap items-center justify-center gap-1.5"
    >
      {visible.map((tool, index) => (
        <Badge
          key={`${tool.name}:${tool.description ?? ''}:${index}`}
          variant="outline"
          title={formatToolTitle(tool)}
          className="floating-assistant-glass max-w-full min-w-0 justify-start gap-1.5 px-2.5 py-1"
        >
          <Wrench
            aria-hidden="true"
            className="shrink-0 text-teal-700 dark:text-teal-300"
          />
          <span className={tool.description ? 'shrink-0' : 'truncate'}>
            {tool.name}
          </span>
          {tool.description && (
            <span className="min-w-0 truncate font-normal text-muted-foreground">
              {tool.description}
            </span>
          )}
        </Badge>
      ))}
      {tools.length > visible.length && (
        <Badge
          variant="outline"
          title={tools.slice(visible.length).map(formatToolTitle).join(', ')}
          className="floating-assistant-glass py-1"
        >
          +{tools.length - visible.length}
        </Badge>
      )}
    </div>
  );
}

export function FloatingAssistantView() {
  const [state, setState] = useState<FloatingAssistantState>(EMPTY_STATE);
  const [avatarUrl, setAvatarUrl] = useState<string>(defaultLogo);
  const { resolvedTheme } = useTheme();
  const followReply = useRef(true);
  const [sending, setSending] = useState(false);
  const [failure, setFailure] = useState<{
    threadId?: string;
    projectId?: string;
    message: string;
  }>();
  const { threadId, projectId } = state;
  const sendError =
    failure?.threadId === threadId && failure?.projectId === projectId
      ? failure?.message
      : undefined;
  const bubbleRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let cancelled = false;
    let receivedUpdate = false;
    let frame: number | undefined;
    let pending: FloatingAssistantState;

    const loadIdentity = async () => {
      try {
        const [appInfo, library] = await Promise.all([
          window.electron.app.getInfo(),
          window.electron.app.getAssistantSoulLibrary(),
        ]);
        if (cancelled) {
          return;
        }
        const activeAssistant = library.assistants.find(
          (assistant) => assistant.id === library.activeId,
        );
        setAvatarUrl(
          (library.enabled &&
            activeAssistant?.avatarFilePath &&
            `${toFileUrl(activeAssistant.avatarFilePath)}?v=${Date.now()}`) ||
            appInfo?.logo ||
            defaultLogo,
        );
      } catch {
        if (!cancelled) {
          setAvatarUrl(defaultLogo);
        }
      }
    };

    loadIdentity();
    window.electron.app
      .getFloatingAssistantState()
      .then((nextState) => {
        if (!cancelled && !receivedUpdate && nextState) {
          setState(nextState);
        }
        return undefined;
      })
      .catch(() => undefined);

    const unsubscribe = window.electron.ipcRenderer.on(
      AppChannel.FloatingAssistantStateChanged,
      (nextState) => {
        receivedUpdate = true;
        pending = (nextState as FloatingAssistantState) ?? EMPTY_STATE;
        // Each update contains the complete Markdown so far. Render the newest
        // snapshot once per frame and always apply the final state immediately.
        if (pending.status !== 'streaming') {
          if (frame !== undefined) cancelAnimationFrame(frame);
          frame = undefined;
          setState(pending);
        } else if (frame === undefined) {
          frame = requestAnimationFrame(() => {
            frame = undefined;
            setState(pending);
          });
        }
      },
    );

    return () => {
      cancelled = true;
      if (frame !== undefined) cancelAnimationFrame(frame);
      unsubscribe();
    };
  }, []);

  const streaming = state.status === 'streaming';
  const tools = streaming ? (state.tools ?? []) : [];
  const waiting = state.status === 'submitted' || (sending && !streaming);
  const text = waiting ? '' : state.text.trim();
  const thinking = waiting || (streaming && !text && !tools.length);
  let status: FloatingAssistantState['status'] | 'tool';
  if (sendError) status = 'error';
  else if (tools.length) status = 'tool';
  else if (thinking) status = 'submitted';
  else status = state.status;
  const linkContext = useMemo(
    () => ({ threadId, workspace: state.workspace }),
    [threadId, state.workspace],
  );

  useLayoutEffect(() => {
    followReply.current = true;
  }, [threadId, projectId, sendError]);

  useLayoutEffect(() => {
    const bubble = bubbleRef.current;
    if (!text) followReply.current = true;
    if (bubble && followReply.current) {
      bubble.scrollTop = bubble.scrollHeight;
    }
  }, [text, threadId, projectId, status]);

  return (
    <div
      className="flex h-screen w-screen flex-col items-center gap-3 overflow-hidden bg-transparent p-3 text-center text-foreground"
      data-loading={!!state.loading && !threadId}
      onContextMenu={(event) => {
        event.preventDefault();
        window.electron.app
          .restoreFromFloatingAssistant()
          .catch(() => undefined);
      }}
      onDragOver={(event) => event.preventDefault()}
      onDrop={(event) => event.preventDefault()}
    >
      <FloatingAssistantAvatar
        src={avatarUrl}
        status={status}
        error={sendError}
      />
      <FloatingAssistantInput
        target={{ threadId, projectId }}
        status={state.status}
        sending={sending || !!state.loading}
        onSendingChange={setSending}
        onError={(message) =>
          setFailure(message ? { threadId, projectId, message } : undefined)
        }
      />
      {tools.length > 0 && <ToolBadges tools={tools} />}
      {text && (
        <div
          className="floating-assistant-glass floating-assistant-reply flex min-h-0 w-full flex-col px-1 py-2.5"
          data-streaming={streaming}
          aria-busy={streaming}
        >
          <div
            ref={bubbleRef}
            onScroll={(event) => {
              const { scrollHeight, scrollTop, clientHeight } =
                event.currentTarget;
              followReply.current =
                scrollHeight - scrollTop - clientHeight < 12;
            }}
            className="max-h-40 min-h-0 w-full overflow-y-auto overscroll-contain px-1 text-sm leading-6 wrap-anywhere"
          >
            <MarkdownLinkContext.Provider value={linkContext}>
              <Streamdown
                key={state.threadId}
                className="floating-assistant-markdown space-y-2 whitespace-normal [&>*:first-child]:mt-0 [&>*:last-child]:mb-0"
                isAnimating={streaming}
                mermaidConfig={{
                  theme: resolvedTheme === 'dark' ? 'dark' : 'forest',
                }}
              >
                {text}
              </Streamdown>
            </MarkdownLinkContext.Provider>
          </div>
        </div>
      )}
    </div>
  );
}
