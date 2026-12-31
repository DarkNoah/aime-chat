import {
  ALIBABA_DNS_LABEL,
  ALIBABA_REGIONS,
  DEFAULT_ALIBABA_REGION,
} from '@/types/alibaba';
import { Button } from '@/renderer/components/ui/button';
import { useHeader } from '@/renderer/hooks/use-title';
import { useTranslation } from 'react-i18next';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from '@/renderer/components/ui/select';
import { Input } from '@/renderer/components/ui/input';
import { Switch } from '@/renderer/components/ui/switch';
import {
  Sheet,
  SheetContent,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/renderer/components/ui/sheet';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/renderer/components/ui/dialog';
import { Label } from '@/renderer/components/ui/label';
import {
  Provider,
  ProviderModel,
  CreateProvider,
  UpdateProvider,
  ProviderTypeList,
  ProviderType,
} from '@/types/provider';
import { AuthChannel, ProviderChannel } from '@/types/ipc-channel';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/renderer/components/ui/alert-dialog';
import {
  Item,
  ItemActions,
  ItemContent,
  ItemMedia,
  ItemTitle,
} from '@/renderer/components/ui/item';
import { ScrollArea } from '@/renderer/components/ui/scroll-area';
import ProviderIcon from '@/renderer/components/provider-icon';
import {
  AlertCircleIcon,
  Edit,
  Package,
  Plus,
  Search,
  Trash,
} from 'lucide-react';
import { Spinner } from '@/renderer/components/ui/spinner';
import { Alert, AlertTitle } from '@/renderer/components/ui/alert';
import {
  Field,
  FieldDescription,
  FieldGroup,
} from '@/renderer/components/ui/field';
import {
  IconBrain,
  IconMicrophone,
  IconPhoto,
  IconTool,
  IconTrashX,
  IconVideo,
} from '@tabler/icons-react';
import { Badge } from '@/renderer/components/ui/badge';
import { useModelsCatalog } from '@/renderer/hooks/use-models-catalog';
import {
  DEFAULT_UNMATCHED_MODEL_CONTEXT,
  applyUnmatchedModelDefaultsIfNeeded,
  findCatalogModelInfo,
} from '@/utils/unmatched-model-defaults';
import { ModelSelectorLogo } from '@/renderer/components/ai-elements/model-selector';
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/renderer/components/ui/form';
import { useForm } from 'react-hook-form';
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from '@/renderer/components/ui/input-group';
import toast from 'react-hot-toast';
import { InputPassword } from '@/renderer/components/ui/input-password';

type ModelModalities = NonNullable<ProviderModel['modalities']>;
type ModelDialogMode = 'create' | 'edit';
type ModelEditorState = {
  id: string;
  name: string;
  modalities: ModelModalities;
  tool_call: boolean;
  contextLimit?: number;
};

const INPUT_MODALITY_OPTIONS: ModelModalities['input'] = [
  'text',
  'image',
  'audio',
  'video',
];
const CONTEXT_LIMIT_OPTIONS = [6000, 32000, 65536, 128000, 256000, 1000000];
const DEFAULT_CONTEXT_LIMIT = DEFAULT_UNMATCHED_MODEL_CONTEXT;
const EMPTY_CONTEXT_LIMIT_VALUE = '__unset__';

const normalizeModalities = (
  modalities?: ProviderModel['modalities'],
): ModelModalities => ({
  input: Array.from(
    new Set(
      modalities?.input?.length ? ['text', ...modalities.input] : ['text'],
    ),
  ),
  output: Array.from(new Set(modalities?.output ?? ['text'])),
});

const ensureModelModalities = (model: ProviderModel): ProviderModel => ({
  ...model,
  modalities: normalizeModalities(model.modalities),
});

const toggleModalityValue = (
  modalities: ProviderModel['modalities'],
  modality: string,
): ModelModalities => {
  const nextModalities = normalizeModalities(modalities);

  if (modality === 'text') {
    return nextModalities;
  }

  const nextValues = new Set(nextModalities.input);
  if (nextValues.has(modality)) {
    nextValues.delete(modality);
  } else {
    nextValues.add(modality);
  }

  return normalizeModalities({
    ...nextModalities,
    input: Array.from(nextValues),
  } as ModelModalities);
};

const getContextLimitOptions = (currentValue?: number) => {
  const values = new Set(CONTEXT_LIMIT_OPTIONS);
  if (currentValue !== undefined) {
    values.add(currentValue);
  }
  return Array.from(values).sort((a, b) => a - b);
};

const formatContextLimitLabel = (value: number) => {
  if (value >= 1000000) {
    return `${(value / 1000000).toFixed(value % 1000000 === 0 ? 0 : 1)}M`;
  }
  if (value >= 1000) {
    return `${(value / 1000).toFixed(value % 1000 === 0 ? 0 : 1)}K`;
  }
  return `${value}`;
};

const createModelEditorState = (model?: ProviderModel): ModelEditorState => ({
  id: model?.id ?? '',
  name: model?.name ?? '',
  modalities: normalizeModalities(model?.modalities),
  tool_call: model?.tool_call ?? true,
  contextLimit: model?.limit?.context ?? DEFAULT_CONTEXT_LIMIT,
});

function Providers() {
  const { setTitle } = useHeader();
  const { t } = useTranslation();
  setTitle(t('settings.providers'));
  const [providers, setProviders] = useState<Provider[]>([]);
  const [loading, setLoading] = useState<boolean>(false);
  const [loadingModels, setLoadingModels] = useState<boolean>(false);
  const [getModelsError, setGetModelsError] = useState<string | null>(null);

  const [editorOpen, setEditorOpen] = useState<boolean>(false);
  const [modelsOpen, setModelsOpen] = useState<boolean>(false);
  const [editProvider, setEditProvider] = useState<Provider | null>(null);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [search, setSearch] = useState<string>('');
  const form = useForm<CreateProvider | UpdateProvider>({
    mode: 'onChange',
    shouldUnregister: true,
    defaultValues: {
      name: '',
      type: '',
      isActive: true,
      apiBase: '',
      apiKey: '',
      config: { workspaceId: '', region: DEFAULT_ALIBABA_REGION },
    },
  });
  const selectedType = form.watch('type');

  const [models, setModels] = useState<ProviderModel[]>([]);
  const [deleteOpen, setDeleteOpen] = useState<boolean>(false);
  const [deleteInfo, setDeleteInfo] = useState<{
    id: string;
    name: string;
  } | null>(null);

  const [modelEditorOpen, setModelEditorOpen] = useState<boolean>(false);
  const [modelDialogMode, setModelDialogMode] =
    useState<ModelDialogMode>('create');
  const [editingModelId, setEditingModelId] = useState<string | null>(null);
  const [modelEditorState, setModelEditorState] = useState<ModelEditorState>(
    createModelEditorState(),
  );
  const [providerTypeList, setProviderTypeList] = useState<ProviderTypeList[]>(
    [],
  );
  const modelsData = useModelsCatalog();
  const catalogReady = Object.keys(modelsData).length > 0;

  async function refreshProviders() {
    setLoading(true);
    try {
      const data = await window.electron.providers.getList();
      console.log(data);
      setProviders(data);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    const getProviderTypeList = async () => {
      setProviderTypeList(
        await window.electron.providers.getProviderTypeList(),
      );
    };
    getProviderTypeList();
    refreshProviders();
    const unsubscribeAuth = window.electron.ipcRenderer.on(
      AuthChannel.Changed,
      () => {
        refreshProviders();
      },
    );
    const unsubscribeProviders = window.electron.ipcRenderer.on(
      ProviderChannel.Changed,
      () => {
        refreshProviders();
      },
    );
    return () => {
      unsubscribeAuth();
      unsubscribeProviders();
    };
  }, []);

  const openCreate = () => {
    setEditProvider(null);
    form.register('type');
    form.reset();
    setEditorOpen(true);
  };

  const openEdit = async (data: Provider) => {
    const provider: any = await window.electron.providers.get(data.id);
    console.log(provider);
    setEditProvider({ ...data, ...provider });

    form.reset();
    form.setValue('name', provider.name);
    form.setValue('isActive', provider.isActive);
    form.setValue('apiBase', provider.apiBase);
    form.setValue('apiKey', provider.apiKey);
    form.setValue('config.workspaceId', provider.config?.workspaceId || '');
    form.setValue(
      'config.region',
      provider.config?.region || DEFAULT_ALIBABA_REGION,
    );
    form.setValue('icon', provider.icon);
    form.unregister('type');
    setEditorOpen(true);
  };

  const saveProvider = async (data: CreateProvider | UpdateProvider) => {
    setSubmitting(true);
    try {
      const providerType = editProvider?.type ?? selectedType;
      const config = { ...editProvider?.config, ...data.config };
      if (
        ['alibaba', 'alibaba-cn', ProviderType.TONGYI].includes(providerType)
      ) {
        delete config.videoApiBase;
        config.workspaceId = config.workspaceId?.trim() || '';
        config.region = config.region?.trim() || DEFAULT_ALIBABA_REGION;
      }
      const payload = { ...data, ...(data.config ? { config } : {}) };
      if (editProvider) {
        await window.electron.providers.update(
          editProvider.id,
          payload as UpdateProvider,
        );
      } else {
        await window.electron.providers.create(payload as CreateProvider);
      }
    } catch (err) {
      toast.error(err.message);
      return;
    } finally {
      setSubmitting(false);
    }
    form.reset();
    setEditorOpen(false);
    await refreshProviders();
  };

  const askRemoveProvider = (id: string, name: string) => {
    setDeleteInfo({ id, name });
    setDeleteOpen(true);
  };

  const removeProvider = async () => {
    if (!deleteInfo) return;
    await window.electron.providers.delete(deleteInfo.id);
    setDeleteOpen(false);
    setDeleteInfo(null);
    await refreshProviders();
  };

  const toggleActive = async (id: string, next: boolean) => {
    await window.electron.providers.update(id, { isActive: next } as any);
    await refreshProviders();
  };

  const openModels = async (data: Provider) => {
    setSearch('');
    setModels([]);
    setEditProvider(data);
    setLoadingModels(true);
    setModelsOpen(true);
    setGetModelsError(null);
    try {
      const list = await window.electron.providers.getModelList(data.id);
      setModels((list || []).map(ensureModelModalities));
    } catch {
      setGetModelsError(t('providers.get_models_error'));
    }

    setLoadingModels(false);
  };

  const saveModels = async () => {
    if (!editProvider) return;
    try {
      await window.electron.providers.updateModels(editProvider.id, models);
      setModelsOpen(false);
    } catch (err) {
      toast.error(err.message);
    }
  };

  // 打开添加模型弹窗
  const openAddModel = () => {
    setModelDialogMode('create');
    setEditingModelId(null);
    setModelEditorState(createModelEditorState());
    setModelEditorOpen(true);
  };

  const openModelEditor = (model: ProviderModel) => {
    setModelDialogMode('edit');
    setEditingModelId(model.id);
    setModelEditorState(createModelEditorState(model));
    setModelEditorOpen(true);
  };

  const saveModelEditor = () => {
    const modelId = modelEditorState.id.trim();
    if (!modelId) {
      toast.error(t('providers.model_id_required'));
      return;
    }
    if (
      modelDialogMode === 'create' &&
      models.some((model) => model.id === modelId)
    ) {
      toast.error(t('providers.model_id_exists'));
      return;
    }
    const modelName = modelEditorState.name.trim() || modelId;
    const nextModalities = normalizeModalities(modelEditorState.modalities);
    const nextContextLimit = modelEditorState.contextLimit;

    if (modelDialogMode === 'create') {
      const newModel: ProviderModel = {
        id: modelId,
        name: modelName,
        isActive: true,
        isCustom: true,
        modalities: nextModalities,
        tool_call: modelEditorState.tool_call,
        limit:
          nextContextLimit !== undefined
            ? {
                context: nextContextLimit,
              }
            : undefined,
      };
      setModels((prev) => [newModel, ...prev]);
    } else {
      if (!editingModelId) return;
      setModels((list) =>
        list.map((model) =>
          model.id === editingModelId
            ? {
                ...model,
                name: modelName,
                modalities: nextModalities,
                tool_call: modelEditorState.tool_call,
                limit:
                  nextContextLimit !== undefined
                    ? {
                        ...model.limit,
                        context: nextContextLimit,
                      }
                    : model.limit?.output !== undefined
                      ? {
                          ...model.limit,
                          context: undefined,
                        }
                      : undefined,
              }
            : model,
        ),
      );
    }

    setModelEditorOpen(false);
    setEditingModelId(null);
  };

  // 删除自定义模型
  const removeCustomModel = (modelId: string) => {
    setModels((prev) => prev.filter((m) => m.id !== modelId));
  };

  const updateModelEditorModality = (modality: string) => {
    setModelEditorState((current) => ({
      ...current,
      modalities: toggleModalityValue(current.modalities, modality),
    }));
  };

  const updateModelEditorContextLimit = (contextLimit?: number) => {
    setModelEditorState((current) => ({
      ...current,
      contextLimit,
    }));
  };

  const updateModelEditorToolCall = (enabled: boolean) => {
    setModelEditorState((current) => ({
      ...current,
      tool_call: enabled,
    }));
  };

  const updateModelEditorField = (field: 'id' | 'name', value: string) => {
    setModelEditorState((current) => ({
      ...current,
      [field]: value,
    }));
  };

  const closeModelEditor = (open: boolean) => {
    setModelEditorOpen(open);
    if (!open) {
      setEditingModelId(null);
    }
  };

  const renderModelConfigEditor = () => {
    const normalizedModalities = normalizeModalities(
      modelEditorState.modalities,
    );
    const contextLimitValue =
      modelEditorState.contextLimit !== undefined
        ? String(modelEditorState.contextLimit)
        : EMPTY_CONTEXT_LIMIT_VALUE;

    return (
      <div className="flex flex-col gap-4 py-4">
        <div className="flex flex-col gap-2">
          <Label htmlFor="modelId">
            {t('providers.model_id')}{' '}
            <span className="text-destructive">*</span>
          </Label>
          <Input
            id="modelId"
            disabled={modelDialogMode === 'edit'}
            placeholder={t('providers.model_id_placeholder')}
            value={modelEditorState.id}
            onChange={(e) => updateModelEditorField('id', e.target.value)}
          />
          {modelDialogMode === 'edit' && (
            <FieldDescription>
              {t('providers.model_id_readonly_hint')}
            </FieldDescription>
          )}
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="modelName">{t('providers.model_name')}</Label>
          <Input
            id="modelName"
            placeholder={t('providers.model_name_placeholder')}
            value={modelEditorState.name}
            onChange={(e) => updateModelEditorField('name', e.target.value)}
          />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="min-w-20 text-xs text-muted-foreground">
            {t('providers.input_modalities')}
          </span>
          {INPUT_MODALITY_OPTIONS.map((modality) => {
            const selected = normalizedModalities.input.includes(modality);
            const disabled = modality === 'text';

            return (
              <Badge
                key={modality}
                asChild
                variant={selected ? 'default' : 'outline'}
                className={disabled ? 'opacity-80' : undefined}
              >
                <button
                  type="button"
                  className="cursor-pointer disabled:cursor-not-allowed"
                  disabled={disabled}
                  onClick={() => updateModelEditorModality(modality)}
                >
                  {t(`providers.modalities.${modality}`)}
                </button>
              </Badge>
            );
          })}
        </div>
        <div className="flex items-center justify-between gap-4">
          <span className="text-xs text-muted-foreground">
            {t('providers.tool_call')}
          </span>
          <Switch
            checked={!!modelEditorState.tool_call}
            onCheckedChange={(checked) => updateModelEditorToolCall(!!checked)}
          />
        </div>
        <div className="flex items-center justify-between gap-4">
          <span className="text-xs text-muted-foreground">
            {t('providers.context_length')}
          </span>
          <Select
            value={contextLimitValue}
            onValueChange={(value) =>
              updateModelEditorContextLimit(
                value === EMPTY_CONTEXT_LIMIT_VALUE ? undefined : Number(value),
              )
            }
          >
            <SelectTrigger className="w-[180px]">
              <SelectValue
                placeholder={t('providers.context_length_not_set')}
              />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={EMPTY_CONTEXT_LIMIT_VALUE}>
                {t('providers.context_length_not_set')}
              </SelectItem>
              {getContextLimitOptions(modelEditorState.contextLimit).map(
                (value) => (
                  <SelectItem key={value} value={String(value)}>
                    {formatContextLimitLabel(value)}
                  </SelectItem>
                ),
              )}
            </SelectContent>
          </Select>
        </div>
      </div>
    );
  };

  const renderApi = useCallback(() => {
    const doc = modelsData[editProvider?.type ?? selectedType]?.doc;
    if (!doc) return null;
    return (
      <FormDescription className="truncate">
        <a href={doc} target="_blank" rel="noopener noreferrer">
          {doc}
        </a>
      </FormDescription>
    );
  }, [editProvider?.type, modelsData, selectedType]);

  const filteredModels = useMemo(() => {
    return models
      .filter(
        (model) =>
          model.name.toLowerCase().includes(search.toLowerCase()) ||
          model.id.toLowerCase().includes(search.toLowerCase()),
      )
      .sort((a, b) => {
        if (a.isActive !== b.isActive) {
          return a.isActive ? -1 : 1;
        }

        const aTime = a.release_date ? new Date(a.release_date).getTime() : 0;
        const bTime = b.release_date ? new Date(b.release_date).getTime() : 0;
        return bTime - aTime;
      });
  }, [models, search]);

  const renderList = () => {
    if (loading) {
      return (
        <div className="p-4 text-sm text-muted-foreground">
          {t('common.loading')}
        </div>
      );
    }
    if (!providers || providers.length === 0) {
      return (
        <div className="p-8 text-center text-sm text-muted-foreground">
          {t('providers.empty')}
        </div>
      );
    }
    return (
      <div className="p-4 flex flex-col gap-2">
        {providers.map((p) => (
          <Item variant="outline" key={p.id}>
            <ItemContent>
              <ItemTitle>
                <div className="flex flex-row gap-2 items-center">
                  <ProviderIcon
                    provider={p.type}
                    className="rounded-sm"
                    size={32}
                  />
                  <div className="flex flex-col">
                    {p.name}
                    <small>{p.type}</small>
                  </div>
                </div>
              </ItemTitle>
            </ItemContent>
            <ItemActions>
              <div className="col-span-3 flex items-center justify-end gap-2">
                {!p.readOnly && (
                  <Switch
                    checked={!!p.isActive}
                    onCheckedChange={(v) => toggleActive(p.id, !!v)}
                  />
                )}

                <Button
                  className="cursor-pointer"
                  variant="outline"
                  size="sm"
                  onClick={() => openModels(p)}
                  disabled={p.hasChatModel === false}
                >
                  <Package />
                  {t('common.model')}
                </Button>

                {!p.readOnly && (
                  <>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => openEdit(p)}
                      disabled={p.isStatic}
                    >
                      <Edit></Edit>
                    </Button>
                    <Button
                      variant="destructive"
                      size="sm"
                      onClick={() => askRemoveProvider(p.id, p.name)}
                      disabled={p.isStatic}
                    >
                      <Trash />
                    </Button>
                  </>
                )}
              </div>
            </ItemActions>
          </Item>
        ))}
      </div>
    );
  };

  return (
    <div className="flex flex-col h-full">
      <div className="flex items-center justify-between p-4">
        <div className="text-base font-semibold">{t('settings.providers')}</div>
        <div className="flex items-center gap-2">
          <Button onClick={openCreate}>{t('common.add')}</Button>
        </div>
      </div>
      <ScrollArea className="flex-1 min-h-0">{renderList()}</ScrollArea>

      {/* 编辑/新建抽屉 */}
      <Sheet open={editorOpen} onOpenChange={setEditorOpen}>
        <SheetContent className="min-w-[560px]">
          <SheetHeader>
            <SheetTitle>
              {editProvider
                ? t('providers.edit_provider')
                : t('providers.add_provider')}
            </SheetTitle>
          </SheetHeader>
          <Form {...form}>
            <form onSubmit={form.handleSubmit(saveProvider)} className="p-4">
              <FieldGroup>
                <FormField
                  control={form.control}
                  name="name"
                  rules={{ required: true }}
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t('common.name')}</FormLabel>
                      <FormControl>
                        <Input
                          placeholder={t('providers.provider_name_placeholder')}
                          {...field}
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                ></FormField>
                {!editProvider && (
                  <FormField
                    control={form.control}
                    name="type"
                    rules={{ required: true }}
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>{t('common.type')}</FormLabel>
                        <FormControl>
                          <Select
                            value={field.value}
                            onValueChange={(v) => {
                              field.onChange(v);
                              if (
                                providerTypeList.find((g) =>
                                  g.providers.find((p) => p.id === v),
                                )
                              ) {
                                form.setValue(
                                  'name',
                                  providerTypeList
                                    .find((g) =>
                                      g.providers.find((p) => p.id === v),
                                    )
                                    ?.providers.find((p) => p.id === v)?.name,
                                );
                              }
                            }}
                          >
                            <SelectTrigger className="w-full">
                              <SelectValue
                                placeholder={t('providers.select_type')}
                              />
                            </SelectTrigger>
                            <SelectContent>
                              {providerTypeList.map((group) => (
                                <SelectGroup key={group.groupId}>
                                  <SelectLabel>
                                    {t(`providers.${group.groupId}`)}
                                  </SelectLabel>
                                  {group.providers.map((provider) => (
                                    <SelectItem
                                      key={provider.id}
                                      value={provider.id}
                                    >
                                      <ModelSelectorLogo
                                        provider={provider.id}
                                      ></ModelSelectorLogo>
                                      {provider.name}
                                    </SelectItem>
                                  ))}
                                </SelectGroup>
                              ))}
                              {/* <SelectGroup>
                                <SelectLabel>
                                  {t('providers.chat_provider')}
                                </SelectLabel>
                                {Object.values(modelsData)
                                  .sort((x, y) => x.name.localeCompare(y.name))
                                  .map((m) => (
                                    <SelectItem key={m.id} value={m.id}>
                                      <ModelSelectorLogo
                                        provider={m.id}
                                      ></ModelSelectorLogo>
                                      {m.name}
                                    </SelectItem>
                                  ))}
                              </SelectGroup>
                              <SelectGroup>
                                <SelectLabel>
                                  {t('providers.other_provider')}
                                </SelectLabel>
                                <SelectItem
                                  key={ProviderType.BRAVE_SEARCH}
                                  value={ProviderType.BRAVE_SEARCH}
                                >
                                  <IconSearch /> Brave Search
                                </SelectItem>
                                <SelectItem
                                  key={ProviderType.TAVILY}
                                  value={ProviderType.TAVILY}
                                >
                                  <IconSearch /> TAVILY
                                </SelectItem>
                                <SelectItem
                                  key={ProviderType.JINA_AI}
                                  value={ProviderType.JINA_AI}
                                >
                                  <IconSearch /> Jina AI
                                </SelectItem>
                              </SelectGroup> */}
                            </SelectContent>
                          </Select>
                        </FormControl>

                        <FormMessage />
                      </FormItem>
                    )}
                  ></FormField>
                )}

                <FormField
                  control={form.control}
                  name="isActive"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t('common.active')}</FormLabel>
                      <FormControl>
                        <Switch
                          checked={field.value}
                          onCheckedChange={field.onChange}
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                ></FormField>
                <FormField
                  control={form.control}
                  name="apiBase"
                  render={({ field, formState, fieldState }) => (
                    <FormItem>
                      <FormLabel>{t('providers.api_base')}</FormLabel>
                      <FormControl>
                        <Input
                          {...field}
                          placeholder={
                            modelsData[editProvider?.type ?? selectedType]?.api
                          }
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                ></FormField>
                {['alibaba', 'alibaba-cn', ProviderType.TONGYI].includes(
                  editProvider?.type ?? selectedType,
                ) && (
                  <>
                    <FormField
                      control={form.control}
                      name="config.workspaceId"
                      rules={{
                        validate: (value) =>
                          !value?.trim() ||
                          ALIBABA_DNS_LABEL.test(value.trim()) ||
                          t('providers.invalid_workspace_id'),
                      }}
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>Workspace ID</FormLabel>
                          <FormControl>
                            <Input
                              {...field}
                              value={field.value ?? ''}
                              placeholder={t(
                                'providers.workspace_id_placeholder',
                              )}
                            />
                          </FormControl>
                          <FormDescription>
                            {t('providers.workspace_id_description')}
                          </FormDescription>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                    <FormField
                      control={form.control}
                      name="config.region"
                      rules={{
                        validate: (value) =>
                          !value?.trim() ||
                          ALIBABA_DNS_LABEL.test(value.trim()) ||
                          t('providers.invalid_region'),
                      }}
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>{t('providers.region')}</FormLabel>
                          <div className="flex gap-2">
                            <FormControl>
                              <Input
                                {...field}
                                value={field.value ?? DEFAULT_ALIBABA_REGION}
                                placeholder={DEFAULT_ALIBABA_REGION}
                              />
                            </FormControl>
                            <Select
                              value={
                                ALIBABA_REGIONS.includes(field.value)
                                  ? field.value
                                  : ''
                              }
                              onValueChange={field.onChange}
                            >
                              <SelectTrigger
                                className="w-10 shrink-0"
                                aria-label={t('providers.select_region')}
                              />
                              <SelectContent>
                                {ALIBABA_REGIONS.map((region) => (
                                  <SelectItem key={region} value={region}>
                                    {region}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          </div>
                          <FormDescription>
                            {t('providers.region_description')}
                          </FormDescription>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                  </>
                )}
                <FormField
                  control={form.control}
                  name="apiKey"
                  render={({ field, formState, fieldState }) => (
                    <FormItem>
                      <FormLabel>{t('providers.api_key')}</FormLabel>
                      <FormControl>
                        <InputPassword placeholder="sk-..." {...field} />
                      </FormControl>
                      {renderApi()}
                      <FormMessage />
                    </FormItem>
                  )}
                ></FormField>
              </FieldGroup>
              <SheetFooter className="p-0 mt-6 gap-2">
                <Button
                  type="submit"
                  disabled={!form.formState.isValid || submitting}
                >
                  {t('common.save')}
                </Button>
              </SheetFooter>
            </form>
          </Form>
        </SheetContent>
      </Sheet>

      {/* 模型管理抽屉 */}
      <Sheet open={modelsOpen} onOpenChange={setModelsOpen}>
        <SheetContent className="min-w-[560px]">
          <SheetHeader>
            <SheetTitle>{t('providers.model_management')}</SheetTitle>
            <div className="flex flex-row gap-2">
              <InputGroup>
                <InputGroupInput
                  placeholder={t('providers.search_models_placeholder')}
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
                <InputGroupAddon>
                  <Search />
                </InputGroupAddon>
                <InputGroupAddon align="inline-end">
                  {t('providers.models_count', {
                    count: filteredModels.length,
                  })}
                </InputGroupAddon>
              </InputGroup>
              {!editProvider?.readOnly && (
                <Button variant="outline" onClick={openAddModel}>
                  <Plus />
                  {t('providers.add_model')}
                </Button>
              )}
            </div>
          </SheetHeader>
          {getModelsError && (
            <div className="p-4">
              <Alert variant="destructive">
                <AlertCircleIcon />
                <AlertTitle>{getModelsError}</AlertTitle>
              </Alert>
            </div>
          )}
          {loadingModels && (
            <div className="p-4">
              <Item variant="muted">
                <ItemMedia>
                  <Spinner />
                </ItemMedia>
                <ItemContent>
                  <ItemTitle className="line-clamp-1">
                    {t('providers.loading_models')}
                  </ItemTitle>
                </ItemContent>
              </Item>
            </div>
          )}
          {!loadingModels && !getModelsError && (
            <>
              <ScrollArea className="flex-1 overflow-y-auto">
                <div className="p-4">
                  {models && models.length > 0 && (
                    <div className=" p-4 flex flex-col gap-2">
                      {filteredModels.map((m) => {
                        const modalities = normalizeModalities(m.modalities);

                        return (
                          <Item variant="outline" key={m.id}>
                            <ItemContent>
                              <Field className="w-full">
                                <Label className="flex items-center gap-2">
                                  {m.name}
                                  {m.isCustom && (
                                    <Badge
                                      variant="secondary"
                                      className="text-xs"
                                    >
                                      {t('providers.custom')}
                                    </Badge>
                                  )}
                                </Label>
                                <FieldDescription className="text-sm">
                                  {m.id}
                                </FieldDescription>
                                <div className="flex flex-row items-center justify-between">
                                  <div className="flex flex-row gap-2 items-center">
                                    {m?.limit?.context &&
                                      m?.limit?.context > 0 && (
                                        <Badge variant="outline">
                                          {(
                                            (m?.limit?.context ?? 0) / 1000
                                          ).toFixed(0)}
                                          K
                                        </Badge>
                                      )}
                                    {modalities.input.includes('image') && (
                                      <IconPhoto size={16} />
                                    )}
                                    {modalities.input.includes('audio') && (
                                      <IconMicrophone size={16} />
                                    )}
                                    {modalities.input.includes('video') && (
                                      <IconVideo size={16} />
                                    )}
                                    {m?.reasoning && <IconBrain size={16} />}
                                    {m?.tool_call && <IconTool size={16} />}
                                  </div>
                                  <small>{m.release_date}</small>
                                </div>
                              </Field>
                            </ItemContent>
                            {!editProvider?.readOnly && (
                              <ItemActions>
                                <div className="col-span-3 flex items-center gap-2">
                                  <Button
                                    variant="outline"
                                    size="sm"
                                    onClick={() => openModelEditor(m)}
                                  >
                                    <Edit className="h-4 w-4" />
                                    {t('common.edit')}
                                  </Button>
                                  <Switch
                                    checked={!!m.isActive}
                                    onCheckedChange={(v) =>
                                      setModels((list) => {
                                        return list.map((it) => {
                                          if (it.id !== m.id) {
                                            return it;
                                          }
                                          const nextModel = {
                                            ...it,
                                            isActive: !!v,
                                          };
                                          if (!v || !catalogReady) {
                                            return nextModel;
                                          }
                                          return applyUnmatchedModelDefaultsIfNeeded(
                                            nextModel,
                                            !!findCatalogModelInfo(
                                              modelsData,
                                              editProvider?.type,
                                              it.id,
                                            ),
                                          );
                                        });
                                      })
                                    }
                                  />
                                  {m.isCustom && (
                                    <Button
                                      variant="ghost"
                                      size="icon"
                                      className="h-8 w-8 text-destructive hover:text-destructive"
                                      onClick={() => removeCustomModel(m.id)}
                                    >
                                      <Trash className="h-4 w-4" />
                                    </Button>
                                  )}
                                </div>
                              </ItemActions>
                            )}
                          </Item>
                        );
                      })}
                    </div>
                  )}
                </div>
              </ScrollArea>
              {!editProvider?.readOnly && (
                <SheetFooter className="gap-2">
                  <Button onClick={saveModels}>{t('common.save')}</Button>
                </SheetFooter>
              )}
            </>
          )}
        </SheetContent>
      </Sheet>

      {/* 删除确认（AlertDialog） */}
      <AlertDialog open={deleteOpen} onOpenChange={setDeleteOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('providers.confirm_delete')}</AlertDialogTitle>
            <AlertDialogDescription>
              {t('providers.delete_confirm_desc', {
                name: deleteInfo?.name ?? '',
              })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('common.cancel')}</AlertDialogCancel>
            <AlertDialogAction
              onClick={removeProvider}
              className="bg-destructive"
            >
              <IconTrashX /> {t('common.delete')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* 添加自定义模型弹窗 */}
      <Dialog open={modelEditorOpen} onOpenChange={closeModelEditor}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {modelDialogMode === 'create'
                ? t('providers.add_custom_model')
                : t('providers.edit_model')}
            </DialogTitle>
          </DialogHeader>
          {renderModelConfigEditor()}
          <DialogFooter>
            <Button variant="outline" onClick={() => closeModelEditor(false)}>
              {t('common.cancel')}
            </Button>
            <Button
              onClick={saveModelEditor}
              disabled={
                modelDialogMode === 'create' && !modelEditorState.id.trim()
              }
            >
              {modelDialogMode === 'create'
                ? t('common.add')
                : t('common.save')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export default Providers;
