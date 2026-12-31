import React, { useEffect, useState } from 'react';
// import {
//   PromptInputModelSelect,
//   PromptInputModelSelectContent,
//   PromptInputModelSelectItem,
//   PromptInputModelSelectTrigger,
// } from '../ai-elements/prompt-input';
import { useProviders } from '@/renderer/hooks/use-providers';
import { useProviderStore } from '@/renderer/store/index';
import { CheckIcon, Loader2Icon, XIcon } from 'lucide-react';
import { Spinner } from '../ui/spinner';
import { SelectLabel } from '../ui/select';
import { ModelType, Provider, ProviderModel } from '@/types/provider';
import { AuthChannel, ProviderChannel } from '@/types/ipc-channel';
import {
  ModelSelector,
  ModelSelectorContent,
  ModelSelectorEmpty,
  ModelSelectorGroup,
  ModelSelectorInput,
  ModelSelectorItem,
  ModelSelectorList,
  ModelSelectorLogo,
  ModelSelectorLogoGroup,
  ModelSelectorName,
  ModelSelectorTrigger,
} from '../ai-elements/model-selector';
import { PromptInputButton } from '../ai-elements/prompt-input';
import { cn } from '@/renderer/lib/utils';
import { Button } from '../ui/button';
import { useTranslation } from 'react-i18next';

export type ChatModelSelectProps = {
  className?: string;
  value?: string;
  type?: ModelType;
  onChange?: (model: string) => void;
  disabled?: boolean;
  children?: React.ReactNode;
  clearable?: boolean;
};

export interface ChatModelSelectRef {}

export const ChatModelSelect = React.forwardRef<
  ChatModelSelectRef,
  ChatModelSelectProps
>((props, ref) => {
  const {
    className,
    value,
    onChange,
    type = ModelType.LLM,
    disabled = false,
    children,
    clearable = false,
  } = props;
  const [data, setData] = useState<Provider[]>([]);
  const [modelSelectorOpen, setModelSelectorOpen] = useState(false);
  const selectedModelData = data
    .flatMap((provider) => provider.models)
    .find((model) => model.id === value);
  const [loading, setLoading] = useState<boolean>(false);
  const { t } = useTranslation();

  useEffect(() => {
    let cancelled = false;
    const getAvailableModels = async () => {
      setLoading(true);
      setData([]);
      try {
        const providers =
          await window.electron.providers.getAvailableModels(type);
        if (!cancelled) setData(providers ?? []);
      } catch (error) {
        if (!cancelled) console.error('Failed to load models', error);
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    getAvailableModels();
    const refresh = () => {
      getAvailableModels();
    };
    const unsubscribeAuth = window.electron.ipcRenderer.on(
      AuthChannel.Changed,
      refresh,
    );
    const unsubscribeProviders = window.electron.ipcRenderer.on(
      ProviderChannel.Changed,
      refresh,
    );
    return () => {
      cancelled = true;
      unsubscribeAuth();
      unsubscribeProviders();
    };
  }, [type]);

  return (
    <ModelSelector onOpenChange={setModelSelectorOpen} open={modelSelectorOpen}>
      <ModelSelectorTrigger
        asChild
        className={cn('border rounded-lg', className)}
      >
        <div className="flex flex-row justify-between items-center hover:bg-accent dark:hover:bg-accent/50 transition-all">
          <PromptInputButton
            className="justify-start flex-1 w-full  cursor-pointer flex"
            disabled={disabled === true || loading}
          >
            {loading && !selectedModelData ? (
              <div className="pl-1 flex flex-row items-center gap-2">
                <Loader2Icon className="size-4 animate-spin text-muted-foreground" />
                <span className="text-muted-foreground">Loading models...</span>
              </div>
            ) : (
              <>
                <div className="px-1  flex-1 flex flex-row items-center gap-1 min-w-0">
                  {selectedModelData?.providerType && (
                    <ModelSelectorLogo
                      provider={selectedModelData.providerType}
                      className="size-4"
                    />
                  )}
                  {selectedModelData?.name && (
                    <ModelSelectorName>
                      {selectedModelData.name}
                    </ModelSelectorName>
                  )}
                  {selectedModelData?.name === undefined && (
                    <span className="text-muted-foreground">
                      {t('common.select_model')}
                    </span>
                  )}
                </div>
                {clearable && (
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label="Clear selected model"
                    className="rounded-full w-5 h-5 mr-2 hover:bg-muted-foreground/20 transition-all cursor-pointer"
                    onPointerDown={(e) => {
                      // Prevent the click from reaching ModelSelectorTrigger (which would open the popover)
                      e.preventDefault();
                      e.stopPropagation();
                    }}
                    onClick={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      onChange?.('');
                      setModelSelectorOpen(false);
                    }}
                  >
                    <XIcon className="size-3" />
                  </Button>
                )}
              </>
            )}
          </PromptInputButton>
        </div>
      </ModelSelectorTrigger>
      <ModelSelectorContent>
        <ModelSelectorInput placeholder="Search models..." />
        <ModelSelectorList>
          {loading ? (
            <div className="flex items-center justify-center gap-2 py-6 text-sm text-muted-foreground">
              <Loader2Icon className="size-4 animate-spin" />
              <span>Loading models...</span>
            </div>
          ) : (
            <>
              <ModelSelectorEmpty>No models found.</ModelSelectorEmpty>
              {data.map((provider) => (
                <ModelSelectorGroup heading={provider.name} key={provider.id}>
                  {provider.models.map((m) => (
                    <ModelSelectorItem
                      key={m.id}
                      onSelect={() => {
                        onChange?.(m.id);
                        setModelSelectorOpen(false);
                      }}
                      value={m.id}
                    >
                      <ModelSelectorLogo
                        provider={provider.type}
                        className="size-6"
                      />
                      <ModelSelectorName>{m.name}</ModelSelectorName>
                      {/* <ModelSelectorLogoGroup>
                    {m.providers.map((provider) => (
                      <ModelSelectorLogo key={provider} provider={provider} />
                    ))}
                  </ModelSelectorLogoGroup> */}
                      {value === m.id ? (
                        <CheckIcon className="ml-auto size-4" />
                      ) : (
                        <div className="ml-auto size-4" />
                      )}
                    </ModelSelectorItem>
                  ))}
                </ModelSelectorGroup>
              ))}
            </>
          )}
        </ModelSelectorList>
      </ModelSelectorContent>
    </ModelSelector>

    // <PromptInputModelSelect
    //   onValueChange={(_value) => {
    //     if (_value) {
    //       onChange?.(_value);
    //       // setDefaultModel(value);
    //     }
    //   }}
    //   value={value}
    // >
    //   <PromptInputModelSelectTrigger>
    //     <PromptInputModelSelectValue placeholder="Select a model" />
    //   </PromptInputModelSelectTrigger>
    //   <PromptInputModelSelectContent>
    //     {data.map((provider) => {
    //       return (
    //         <div key={provider.id}>
    //           <div className="text-xs text-muted-foreground flex flex-row gap-2 items-center">
    //             {provider.name}
    //           </div>

    //           {provider.models.map((model) => (
    //             <PromptInputModelSelectItem
    //               key={model.id}
    //               value={`${provider.id}/${model.id}`}
    //             >
    //               {model.name}
    //             </PromptInputModelSelectItem>
    //           ))}
    //         </div>
    //       );
    //     })}
    //     {isLoading ? (
    //       <div className="p-2 text-sm text-muted-foreground">
    //         <Spinner />
    //       </div>
    //     ) : (
    //       data.providers
    //         ?.filter(
    //           (provider) => provider.models && provider.models?.length > 0,
    //         )
    //         ?.map((provider) => (
    //           <div key={provider.id}>
    //             <SelectLabel className="text-xs text-muted-foreground">
    //               {provider.name}
    //             </SelectLabel>

    //             {provider.models.map((model) => (
    //               <PromptInputModelSelectItem
    //                 key={model.id}
    //                 value={`${provider.id}/${model.id}`}
    //               >
    //                 {model.name}
    //               </PromptInputModelSelectItem>
    //             ))}
    //           </div>
    //         ))
    //     )}
    //   </PromptInputModelSelectContent>
    // </PromptInputModelSelect>
  );
});

ChatModelSelect.displayName = 'ChatModelSelect';
