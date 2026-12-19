/* eslint-disable react/require-default-props */
import type { InlineChatImage } from '@/renderer/lib/inline-chat-image';
import {
  BrainIcon,
  CameraIcon,
  CheckIcon,
  GlobeIcon,
  ImageIcon,
  MicIcon,
  SirenIcon,
  SquareIcon,
  ShieldUserIcon,
  ShieldCheck,
} from 'lucide-react';
import type { SlashCommandDefinition } from './chat-slash-command';
import {
  PromptInput,
  PromptInputActionAddAttachments,
  PromptInputActionMenu,
  PromptInputActionMenuContent,
  PromptInputActionMenuTrigger,
  PromptInputBody,
  PromptInputButton,
  PromptInputFooter,
  PromptInputMessage,
  // PromptInputModelSelect,
  // PromptInputModelSelectContent,
  // PromptInputModelSelectItem,
  // PromptInputModelSelectTrigger,
  // PromptInputModelSelectValue,
  PromptInputProps,
  PromptInputProvider,
  PromptInputSubmit,
  PromptInputTextarea,
  PromptInputTools,
  usePromptInputController,
} from '../ai-elements/prompt-input';
import React, {
  ForwardedRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import { ChatStatus } from 'ai';
import { cn } from '@/renderer/lib/utils';
import {
  ChatInputAttachment,
  ChatInputAttachmentRef,
} from '@/renderer/components/chat-ui/chat-input-attachment';

import { ChatModelSelect } from './chat-model-select';
import {
  Context,
  ContextCacheUsage,
  ContextContent,
  ContextContentBody,
  ContextContentFooter,
  ContextContentHeader,
  ContextInputUsage,
  ContextOutputUsage,
  ContextReasoningUsage,
  ContextTrigger,
} from '../ai-elements/context';
import { Suggestion, Suggestions } from '../ai-elements/suggestion';
import { IconAlertCircle, IconTrash } from '@tabler/icons-react';
import { Separator } from '../ui/separator';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '../ui/alert-dialog';
import { useTranslation } from 'react-i18next';
import { Tooltip, TooltipTrigger, TooltipContent } from '../ui/tooltip';
import {
  ModelSelectorLogo,
  ModelSelectorName,
} from '../ai-elements/model-selector';
import { ChatSlashCommandConfig, GoalConfig } from '@/types/chat';
import { ChatGoal } from './chat-goal';
import { getChatInputSubmitState } from './chat-input-submit-state';
import { ToolEvent, ToolType } from '@/types/tool';
import type { ChatFileSelectionReference } from '@/renderer/lib/chat-file-selection';

const DRAFT_STORAGE_KEY = 'chat-input-drafts';

function getDraftMap(): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem(DRAFT_STORAGE_KEY) || '{}');
  } catch {
    return {};
  }
}

function saveDraft(tid: string, value: string) {
  const drafts = getDraftMap();
  drafts[tid] = value;
  for (const key of Object.keys(drafts)) {
    if (!drafts[key]?.trim()) {
      delete drafts[key];
    }
  }
  localStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(drafts));
}

function removeDraft(tid: string) {
  const drafts = getDraftMap();
  delete drafts[tid];
  localStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(drafts));
}

export type ChatInputProps = Omit<PromptInputProps, 'onSubmit'> & {
  onSubmit?: (
    e: PromptInputMessage,
    options?: {
      model?: string;
      webSearch?: boolean;
      think?: boolean;
      requireToolApproval?: boolean;
      agentId?: string;
    },
  ) => void | boolean | Promise<void | boolean>;
  locked?: boolean;
  threadId?: string;
  status?: ChatStatus;
  className?: string;
  onAbort?: () => void;
  showMic?: boolean;
  showWebSearch?: boolean;
  showThink?: boolean;
  showModelSelect?: boolean;
  showGoal?: boolean;
  model?: string;
  onModelChange?: (model: string) => void;
  onGoalChange?: (goal: GoalConfig) => void;
  requireToolApproval?: boolean;
  onRequireToolApprovalChange?: (requireToolApproval: boolean) => void;
  prompts?: string[];
  onClearMessages?: () => void;
};

export interface ChatInputRef {
  attachmentsClear: () => void;
  clearInput: () => void;
  setInput: (input: string) => void;
  setModel: (model: string) => void;
  setThink: (think: boolean) => void;
  setGoal: (goal: GoalConfig) => void;
  insertFileSelections: (references: ChatFileSelectionReference[]) => void;
  addImages: (images: InlineChatImage[]) => void;
}

type ChatInputInnerProps = ChatInputProps & {
  innerRef: ForwardedRef<ChatInputRef>;
};

function ChatInputInner(props: ChatInputInnerProps) {
  const {
    innerRef,
    onSubmit,
    threadId,
    status,
    className,
    onAbort,
    showMic = false,
    showWebSearch = false,
    showModelSelect = false,
    showGoal = false,
    showThink = false,
    model,
    onModelChange,
    onGoalChange,
    requireToolApproval: requireToolApprovalProp,
    onRequireToolApprovalChange,
    prompts,
    onClearMessages,
    locked = false,
  } = props;

  const { t } = useTranslation();
  const controller = usePromptInputController();
  const attachmentRef = useRef<ChatInputAttachmentRef>(null);
  const prevThreadId = useRef(threadId);

  useEffect(() => {
    if (threadId !== prevThreadId.current) {
      const draft = threadId ? (getDraftMap()[threadId] ?? '') : '';
      controller.textInput.setInput(draft);
      prevThreadId.current = threadId;
    }
  }, [threadId, controller]);

  useEffect(() => {
    if (threadId) {
      if (controller.textInput.value) {
        saveDraft(threadId, controller.textInput.value);
      } else {
        removeDraft(threadId);
      }
    }
  }, [threadId, controller.textInput.value]);

  const [webSearch, setWebSearch] = useState(false);
  const [useMicrophone, setUseMicrophone] = useState<boolean>(false);
  const [think, setThink] = useState(false);
  const [slashCommands, setSlashCommands] = useState<SlashCommandDefinition[]>(
    ChatSlashCommandConfig,
  );
  const [goal, setGoal] = useState<GoalConfig>({
    enable: false,
    objective: '',
    status: null,
  });
  const [requireToolApproval, setRequireToolApproval] = useState<boolean>(
    requireToolApprovalProp ?? false,
  );
  const hasPendingInput =
    Boolean(controller.textInput.value?.trim()) ||
    (controller.attachments.files?.length ?? 0) > 0;
  const submitState = getChatInputSubmitState(status, hasPendingInput, locked);

  useEffect(() => {
    if (typeof requireToolApprovalProp === 'boolean') {
      setRequireToolApproval(requireToolApprovalProp);
    }
  }, [requireToolApprovalProp]);

  useImperativeHandle(innerRef, () => ({
    attachmentsClear: () => {
      attachmentRef.current?.clear();
    },
    clearInput: () => {
      controller.textInput.clear();
      if (threadId) {
        removeDraft(threadId);
      }
    },
    setInput: (input: string) => {
      controller.textInput.setInput(input);
    },
    addImages: (images) => controller.attachments.addImages(images),
    insertFileSelections: (references: ChatFileSelectionReference[]) => {
      controller.textInput.insertFileSelections(references);
    },
    setModel: (_model: string) => {
      onModelChange?.(_model);
    },
    setGoal: (_goal: GoalConfig) => {
      setGoal(_goal ?? { enable: false, objective: '', status: null });
    },
    setThink: (val: boolean) => {
      setThink(val);
    },
  }));

  const handleSubmit = (event: React.MouseEvent<HTMLButtonElement>) => {
    if (status === 'streaming' && (locked || !hasPendingInput)) {
      event.preventDefault();
      onAbort?.();
    }
  };

  const getSlashCommands = useCallback(async () => {
    const commands: SlashCommandDefinition[] = [...ChatSlashCommandConfig];
    const availableTools = await window.electron.tools.getAvailableTools({
      threadId,
    });

    const skills: SlashCommandDefinition[] = (
      availableTools[ToolType.SKILL] ?? []
    ).map((x) => ({
      id: x.id,
      label: x.displayName || x.name || x.id,
      description: x.description,
      group: 'skills',
    }));
    commands.push(...skills);
    setSlashCommands(commands);
  }, [threadId]);

  useEffect(() => {
    getSlashCommands().catch(() => undefined);
    const handleToolListUpdated = () => {
      getSlashCommands().catch(() => undefined);
    };
    window.electron.ipcRenderer.on(
      ToolEvent.ToolListUpdated,
      handleToolListUpdated,
    );
    return () => {
      window.electron.ipcRenderer.removeListener(
        ToolEvent.ToolListUpdated,
        handleToolListUpdated,
      );
    };
  }, [getSlashCommands]);

  const handleInstantSlashItem = useCallback(
    (item: SlashCommandDefinition) => {
      if (locked) {
        return;
      }
      if (item.id === 'compact') {
        onSubmit?.(
          { text: '/compact', files: [] },
          {
            model,
            webSearch,
            think,
            requireToolApproval,
          },
        );
      }
    },
    [locked, model, onSubmit, requireToolApproval, think, webSearch],
  );

  return (
    <>
      <div>
        <PromptInput
          onSubmit={(e) => {
            if (locked) {
              if (status === 'streaming') {
                onAbort?.();
              }
              return false;
            }

            if (status === 'streaming' && !hasPendingInput) {
              onAbort?.();
              return false;
            }

            if (!hasPendingInput) {
              return false;
            }

            if (
              status === 'ready' ||
              status === 'error' ||
              status === 'streaming' ||
              status === 'submitted' ||
              !status
            ) {
              const result = onSubmit?.(e, {
                model,
                webSearch,
                think,
                requireToolApproval,
              });
              if (status === 'streaming' || status === 'submitted') {
                return false;
              }
              return result;
            }

            return false;
          }}
          className={cn('flex flex-col relative', className)}
          data-mcpb-drop-exclude="true"
          globalDrop
          multiple
          readOnly={locked}
        >
          <ChatInputAttachment ref={attachmentRef} readOnly={locked} />
          <PromptInputBody className="flex-1 h-full">
            <PromptInputTextarea
              onSlashMenuOpen={getSlashCommands}
              onSlashItemSelect={handleInstantSlashItem}
              readOnly={locked}
              slashItems={slashCommands}
            />
          </PromptInputBody>
          <PromptInputFooter>
            <PromptInputTools>
              <PromptInputActionMenu>
                <PromptInputActionMenuTrigger disabled={locked} />
                <PromptInputActionMenuContent>
                  <PromptInputActionAddAttachments
                    label={t('common.add_photos_or_files')}
                    icon={<ImageIcon className="mr-2 size-4" />}
                    onSelect={(e) => {
                      attachmentRef?.current?.openFileDialog();
                    }}
                  />
                  <PromptInputActionAddAttachments
                    label={t('common.screen_capture')}
                    icon={<CameraIcon className="mr-2 size-4" />}
                    onSelect={(e) => {
                      attachmentRef?.current?.screenCapture();
                    }}
                  />
                </PromptInputActionMenuContent>
              </PromptInputActionMenu>
              {showMic && (
                <PromptInputButton
                  size="icon-xs"
                  onClick={() => setUseMicrophone(!useMicrophone)}
                  variant={useMicrophone ? 'default' : 'ghost'}
                >
                  <MicIcon size={16} />
                  <span className="sr-only">Microphone</span>
                </PromptInputButton>
              )}
              {showThink && (
                <PromptInputButton
                  size="icon-xs"
                  variant={think ? 'default' : 'ghost'}
                  onClick={() => setThink(!think)}
                >
                  <BrainIcon size={16} />
                </PromptInputButton>
              )}
              {showWebSearch && (
                <PromptInputButton
                  size="icon-xs"
                  variant={webSearch ? 'default' : 'ghost'}
                  onClick={() => setWebSearch(!webSearch)}
                >
                  <GlobeIcon size={16} />
                </PromptInputButton>
              )}
              {showGoal && (
                <ChatGoal
                  value={goal}
                  onChange={(v) => {
                    setGoal(v);
                    onGoalChange?.(v);
                  }}
                >
                  <PromptInputButton
                    size="icon-xs"
                    variant={
                      goal?.enable && goal?.objective?.trim()?.length > 0
                        ? 'default'
                        : 'ghost'
                    }
                  >
                    <ShieldCheck size={16} />
                  </PromptInputButton>
                </ChatGoal>
              )}
              <Tooltip>
                <TooltipTrigger asChild>
                  <PromptInputButton
                    size="icon-xs"
                    variant={requireToolApproval ? 'default' : 'ghost'}
                    onClick={() => {
                      const next = !requireToolApproval;
                      setRequireToolApproval(next);
                      onRequireToolApprovalChange?.(next);
                    }}
                  >
                    <SirenIcon size={16} />
                  </PromptInputButton>
                </TooltipTrigger>
                <TooltipContent>
                  <p>Require tool approval</p>
                </TooltipContent>
              </Tooltip>

              {showModelSelect && (
                <ChatModelSelect
                  value={model}
                  onChange={onModelChange}
                  className="max-w-[200px] @lg:w-[150px] @md:w-[100px] @sm:w-[32px] w-[32px]"
                ></ChatModelSelect>
              )}

              <Separator orientation="vertical" />
              {onClearMessages && (
                <AlertDialog>
                  <AlertDialogTrigger asChild>
                    <PromptInputButton
                      disabled={submitState.status === 'streaming'}
                    >
                      <IconTrash size={16} />
                    </PromptInputButton>
                  </AlertDialogTrigger>
                  <AlertDialogContent>
                    <AlertDialogHeader>
                      <AlertDialogTitle>
                        <div className="flex flex-row gap-2 items-center">
                          <IconAlertCircle />
                          {t('chat.clear_messages_title')}
                        </div>
                      </AlertDialogTitle>
                      <AlertDialogDescription>
                        {t('chat.clear_messages_description')}
                      </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                      <AlertDialogCancel>
                        {t('common.cancel')}
                      </AlertDialogCancel>
                      <AlertDialogAction onClick={onClearMessages}>
                        {t('common.confirm')}
                      </AlertDialogAction>
                    </AlertDialogFooter>
                  </AlertDialogContent>
                </AlertDialog>
              )}
            </PromptInputTools>

            <PromptInputSubmit
              disabled={submitState.disabled}
              status={submitState.status}
              onClick={handleSubmit}
            />
          </PromptInputFooter>
        </PromptInput>
      </div>
      {prompts && prompts.filter((x) => x).length > 0 && (
        <div className="flex flex-wrap gap-2 w-full ">
          <Suggestions>
            {prompts
              ?.filter((x) => x)
              .map((prompt) => (
                <Suggestion key={prompt} suggestion={prompt} />
              ))}
          </Suggestions>
        </div>
      )}
    </>
  );
}

export const ChatInput = React.forwardRef<ChatInputRef, ChatInputProps>(
  (props: ChatInputProps, ref: ForwardedRef<ChatInputRef>) => {
    const initialDraft = props.threadId
      ? (getDraftMap()[props.threadId] ?? '')
      : '';

    return (
      <PromptInputProvider initialInput={initialDraft}>
        <ChatInputInner {...props} innerRef={ref} />
      </PromptInputProvider>
    );
  },
);

ChatInput.displayName = 'ChatInput';
