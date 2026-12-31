import { LexicalComposer } from '@lexical/react/LexicalComposer';
import { useLexicalComposerContext } from '@lexical/react/LexicalComposerContext';
import { ContentEditable } from '@lexical/react/LexicalContentEditable';
import { LexicalErrorBoundary } from '@lexical/react/LexicalErrorBoundary';
import { HistoryPlugin } from '@lexical/react/LexicalHistoryPlugin';
import { PlainTextPlugin } from '@lexical/react/LexicalPlainTextPlugin';
import {
  $createParagraphNode,
  $createRangeSelection,
  $getRoot,
  $getSelection,
  $isElementNode,
  $isRangeSelection,
  $nodesOfType,
  $setSelection,
  CLEAR_HISTORY_COMMAND,
  type EditorState,
  HISTORY_PUSH_TAG,
  INSERT_LINE_BREAK_COMMAND,
} from 'lexical';
import {
  ArrowUp,
  CameraIcon,
  ImageIcon,
  Loader2,
  Plus,
  Square,
} from 'lucide-react';
import { FormEvent, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ChatStatus } from 'ai';
import type {
  FloatingAssistantFile,
  FloatingAssistantPart,
  FloatingAssistantStatus,
  FloatingAssistantTarget,
} from '@/types/app';
import { toFileUrl } from '../components/chat-ui/chat-filesystem/file-workspace-utils';
import { getChatInputSubmitState } from '../components/chat-ui/chat-input-submit-state';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '../components/ui/dropdown-menu';
import { InlineFileNode, type Attachment } from './inline-file-node';

const toChatStatus = (status: FloatingAssistantStatus): ChatStatus =>
  status === 'idle' ? 'ready' : status;

async function prepareAttachment({
  file,
  name,
  mediaType,
  path,
  url: existingUrl,
}: Attachment): Promise<FloatingAssistantFile> {
  // Local documents and saved screenshots are read by path in the chat runtime.
  // Dropped images and in-memory drops carry their data URL across IPC.
  let url = existingUrl;
  if (!url) {
    if (path && !mediaType.startsWith('image/')) {
      url = toFileUrl(path);
    } else if (file) {
      url = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result as string);
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(file);
      });
    } else {
      url = toFileUrl(path);
    }
  }
  return {
    type: 'file',
    filename: name,
    mediaType,
    url,
    path: path || undefined,
  };
}

type InputProps = {
  target: FloatingAssistantTarget;
  status: FloatingAssistantStatus;
  sending: boolean;
  onSendingChange: (sending: boolean) => void;
  onError: (message: string) => void;
};

function $readDraft() {
  const parts: (string | Attachment)[] = [];
  let text = '';
  $getRoot()
    .getChildren()
    .forEach((paragraph, index) => {
      if (index > 0) text += '\n';
      const nodes = $isElementNode(paragraph)
        ? paragraph.getChildren()
        : [paragraph];
      for (const node of nodes) {
        if (node instanceof InlineFileNode) {
          if (text) parts.push(text);
          parts.push(node.attachment);
          text = '';
        } else {
          text += node.getTextContent();
        }
      }
    });
  if (text) parts.push(text);
  return parts;
}

function $hasSendableDraft() {
  return $readDraft().some((part) => typeof part !== 'string' || part.trim());
}

function Composer({
  target,
  status,
  sending,
  onSendingChange,
  onError,
  drafts,
  draftKey,
}: InputProps & { drafts: Map<string, EditorState>; draftKey: string }) {
  const { t } = useTranslation();
  const [editor] = useLexicalComposerContext();
  const [dragging, setDragging] = useState(false);
  const [hasContent, setHasContent] = useState(() =>
    editor.getEditorState().read($hasSendableDraft),
  );
  const fileInputRef = useRef<HTMLInputElement>(null);
  const submitState = getChatInputSubmitState(toChatStatus(status), hasContent);
  const isStopAction = !sending && submitState.status === 'streaming';
  const isPendingAction = sending || submitState.status === 'submitted';

  useEffect(() => {
    setHasContent(editor.getEditorState().read($hasSendableDraft));
    return editor.registerUpdateListener(({ editorState }) => {
      setHasContent(editorState.read($hasSendableDraft));
    });
  }, [editor]);

  useLayoutEffect(
    () => () => {
      // Keep native attachments in memory with the draft, scoped to its chat.
      const state = editor.getEditorState();
      if (state.read($readDraft).length)
        drafts.set(draftKey, state.clone(null));
      else drafts.delete(draftKey);
    },
    [draftKey, drafts, editor],
  );

  useLayoutEffect(() => {
    editor.setEditable(!sending);
  }, [editor, sending]);

  const insertAttachments = (incoming: Attachment[], range?: Range | null) => {
    if (sending || !incoming.length) return;
    editor.update(
      () => {
        const keys = new Set(
          $nodesOfType(InlineFileNode).map((node) => node.attachment.key),
        );
        const nodes: InlineFileNode[] = [];
        for (const item of incoming) {
          if (!keys.has(item.key)) {
            keys.add(item.key);
            nodes.push(new InlineFileNode(item));
          }
        }
        if (!nodes.length) return;

        if (range && editor.getRootElement()?.contains(range.startContainer)) {
          const caret = $createRangeSelection();
          caret.applyDOMRange(range);
          $setSelection(caret);
        }
        const selection = $getSelection();
        const cursor = $isRangeSelection(selection)
          ? selection
          : $getRoot().selectEnd();
        cursor.insertNodes(nodes);
        nodes[nodes.length - 1].selectNext(0, 0);
      },
      { tag: HISTORY_PUSH_TAG, discrete: true },
    );
    editor.focus();
    onError('');
  };

  const insertFiles = (files: FileList, range?: Range | null) => {
    const incoming: Attachment[] = Array.from(files, (file) => {
      const path = window.electron.app.getPathForFile(file);
      return {
        file,
        name: file.name,
        mediaType: file.type || 'application/octet-stream',
        path,
        key: path || `${file.name}:${file.size}:${file.lastModified}`,
      };
    });
    insertAttachments(incoming, range);
  };

  const handleScreenCapture = async () => {
    if (sending) return;
    try {
      const result = await window.electron.app.screenCapture({
        mode: 'selection',
      });
      if (result?.success && result.filePath) {
        const name = result.filePath.split(/[\\/]/).pop() || 'screenshot.png';
        insertAttachments([
          {
            name,
            mediaType: 'image/png',
            path: result.filePath,
            url: toFileUrl(result.filePath),
            key: result.filePath,
          },
        ]);
      }
    } catch {
      // Ignore user cancellation or transient capture errors.
    }
  };

  const handleStop = () => {
    if (!target.threadId) return;
    window.electron.app.stopFloatingAssistant(target).catch(() => undefined);
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (sending) return;
    // Flush pending edits, including a file removed just before Enter.
    const draft = editor.read($readDraft);
    if (!draft.some((part) => typeof part !== 'string' || part.trim())) return;

    onSendingChange(true);
    onError('');
    try {
      const parts = await Promise.all(
        draft.map(
          async (part): Promise<FloatingAssistantPart> =>
            typeof part === 'string'
              ? { type: 'text', text: part }
              : prepareAttachment(part),
        ),
      );
      const result = await window.electron.app.submitFloatingAssistantMessage(
        parts,
        target,
      );
      if (!result?.ok) {
        onError(result?.error || t('floating_assistant.send_failed'));
        return;
      }
      drafts.delete(draftKey);
      editor.update(
        () => {
          $getRoot().clear().append($createParagraphNode()).selectEnd();
        },
        { discrete: true },
      );
      editor.dispatchCommand(CLEAR_HISTORY_COMMAND, undefined);
    } catch (error) {
      onError(
        error instanceof Error
          ? error.message
          : t('floating_assistant.send_failed'),
      );
    } finally {
      onSendingChange(false);
    }
  };

  let actionIcon = <ArrowUp aria-hidden="true" className="size-4" />;
  if (isStopAction) {
    actionIcon = (
      <Square aria-hidden="true" className="size-3.5 fill-current" />
    );
  } else if (isPendingAction) {
    actionIcon = <Loader2 aria-hidden="true" className="size-4 animate-spin" />;
  }
  const actionLabel = isStopAction
    ? t('floating_assistant.stop')
    : t('floating_assistant.send');

  return (
    <form
      className="floating-assistant-glass floating-assistant-input relative flex w-full shrink-0 items-end text-center"
      data-dragging={dragging}
      onSubmit={handleSubmit}
      onDragOver={(event) => {
        if (!event.dataTransfer.types.includes('Files')) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = sending ? 'none' : 'copy';
        setDragging(!sending);
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null))
          setDragging(false);
      }}
      onDropCapture={(event) => {
        setDragging(false);
        if (!event.dataTransfer.files.length) return;
        event.preventDefault();
        event.stopPropagation();
        insertFiles(
          event.dataTransfer.files,
          document.caretRangeFromPoint?.(event.clientX, event.clientY),
        );
      }}
    >
      <input
        ref={fileInputRef}
        type="file"
        multiple
        tabIndex={-1}
        aria-hidden="true"
        className="hidden"
        onChange={(event) => {
          if (event.target.files?.length) {
            insertFiles(event.target.files);
          }
          event.target.value = '';
        }}
      />
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            disabled={sending}
            aria-label={t('floating_assistant.attach_menu')}
            title={t('floating_assistant.attach_menu')}
            className="m-1.5 mr-0 inline-grid size-7 shrink-0 cursor-pointer place-items-center rounded-full text-foreground/75 transition-colors hover:bg-foreground/10 hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-1 disabled:cursor-not-allowed disabled:opacity-35"
          >
            <Plus aria-hidden="true" className="size-4" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start">
          <DropdownMenuItem
            onSelect={() => {
              fileInputRef.current?.click();
            }}
          >
            <ImageIcon className="size-4" />
            {t('common.add_photos_or_files')}
          </DropdownMenuItem>
          <DropdownMenuItem
            onSelect={() => {
              handleScreenCapture();
            }}
          >
            <CameraIcon className="size-4" />
            {t('common.screen_capture')}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <div className="relative min-w-0 flex-1">
        <PlainTextPlugin
          contentEditable={
            <ContentEditable
              aria-label={t('floating_assistant.input_placeholder')}
              aria-readonly={sending}
              aria-multiline
              className="max-h-25 min-h-10 w-full overflow-y-auto px-2 py-2.5 text-center text-sm leading-5 whitespace-pre-wrap wrap-anywhere outline-none"
              onInput={() => onError('')}
              onPasteCapture={(event) => {
                if (!event.clipboardData.files?.length) return;
                event.preventDefault();
                event.stopPropagation();
                insertFiles(event.clipboardData.files);
              }}
              onKeyDownCapture={(event) => {
                if (
                  event.key !== 'Enter' ||
                  event.target !== event.currentTarget
                )
                  return;
                if (
                  event.nativeEvent.isComposing ||
                  event.keyCode === 229 ||
                  editor.isComposing()
                ) {
                  event.stopPropagation();
                  return;
                }
                event.preventDefault();
                event.stopPropagation();
                if (sending || event.repeat) return;
                if (event.shiftKey)
                  editor.dispatchCommand(INSERT_LINE_BREAK_COMMAND, false);
                else event.currentTarget.closest('form')?.requestSubmit();
              }}
            />
          }
          placeholder={
            <div className="pointer-events-none absolute inset-x-2 top-2.5 truncate text-sm leading-5 text-foreground/75">
              {t(
                dragging
                  ? 'floating_assistant.drop_files'
                  : 'floating_assistant.input_placeholder',
              )}
            </div>
          }
          ErrorBoundary={LexicalErrorBoundary}
        />
      </div>
      <button
        type={isStopAction ? 'button' : 'submit'}
        disabled={isStopAction ? false : sending || submitState.disabled}
        aria-label={actionLabel}
        title={actionLabel}
        onClick={isStopAction ? handleStop : undefined}
        className="m-1.5 ml-0 inline-grid size-7 shrink-0 cursor-pointer place-items-center rounded-full bg-foreground text-background transition-opacity hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-1 disabled:cursor-not-allowed disabled:opacity-35"
      >
        {actionIcon}
      </button>
      <HistoryPlugin />
    </form>
  );
}

const config = {
  namespace: 'FloatingAssistantInput',
  nodes: [InlineFileNode],
  onError: (error: Error) => {
    throw error;
  },
};

export function FloatingAssistantInput({ target, ...props }: InputProps) {
  const [drafts] = useState(() => new Map<string, EditorState>());
  const draftKey = JSON.stringify([target.projectId, target.threadId]);
  return (
    <LexicalComposer
      key={draftKey}
      initialConfig={{ ...config, editorState: drafts.get(draftKey) }}
    >
      <Composer
        {...props}
        target={target}
        drafts={drafts}
        draftKey={draftKey}
      />
    </LexicalComposer>
  );
}
