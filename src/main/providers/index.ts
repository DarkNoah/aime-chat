import { Not, Repository } from 'typeorm';
import { BaseManager } from '../BaseManager';
import { Providers } from '@/entities/providers';
import { dialog, ipcMain } from 'electron';
import { dbManager } from '../db';
import { channel } from '../ipc/IpcController';
import {
  CreateProvider,
  ModelType,
  Provider,
  ProviderModel,
  ProviderTag,
  ProviderType,
  ProviderTypeList,
} from '@/types/provider';
import { v4 as uuidv4 } from 'uuid';
import { ProviderChannel } from '@/types/ipc-channel';
import { createGateway, EmbeddingModel, gateway, LanguageModel } from 'ai';
import { DynamicArgument } from '@mastra/core/types';
import { MastraModelConfig } from '@mastra/core/llm';
import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import { Ollama } from 'ollama';
import { LmstudioProvider } from './lmstudio-provider';
import { BaseProvider } from './base-provider';
import {
  EmbeddingModelV2,
  ImageModelV2,
  LanguageModelV2,
  ProviderV2,
  SpeechModelV2,
  TranscriptionModelV2,
} from '@ai-sdk/provider';
import { OpenAIProvider } from './openai-provider';
import { OpenAIResponsesProvider } from './openai-responses-provider';
import { DeepSeekProvider } from './deepseek-provider';
import { ZhipuAIProvider } from './zhipuai-provider';
import { GoogleProvider } from './google-provider';
import { ModelScopeProvider } from './modelscope-provider';
import { OllamaProvider } from './ollama-provider';
import fs from 'fs';
import path from 'path';
import { LocalProvider } from './local-provider';
import { JinaAIProvider } from './jinaai-provider';
import { BraveSearchProvider } from './brave-search-provider';
import { TavilyProvider } from './tavily-provider';
import { appManager } from '../app';
import { SerpapiProvider } from './serpapi-provider';
import { MineruProvider } from './mineru-provider';
import { ElevenlabsProvider } from './elevenlabs-provider';
import { AlibabaProvider } from './alibaba-provider';
import { MiniMaxProvider } from './minimax-provider';
import { PaddleOcrApiProvider } from './paddleocrapi-provider';
import { api } from '../api/ApiController';
import { describeProvider } from '../api/diagnostics';
import {
  applyEnabledUnmatchedModelDefaults,
  applyUnmatchedModelDefaultsIfNeeded,
  findCatalogModelInfo,
} from '@/utils/unmatched-model-defaults';
import { getModelsCatalog } from './models-catalog';
import { hubModels, isHubProviderId } from './hub-models';

class ProvidersManager extends BaseManager {
  repository: Repository<Providers>;

  connectionsStore: Providers[] | undefined;

  constructor() {
    super();
  }

  public async init() {
    this.repository = dbManager.dataSource.getRepository(Providers);
    if (process.env.DEFAULT_PROVIDER_CONFIG) {
      const defaultProviderConfig = JSON.parse(process.env.DEFAULT_PROVIDER_CONFIG) as Providers;
      for (const [key, value] of Object.entries(defaultProviderConfig)) {
        let provider = await this.repository.findOne({ where: { id: key } });
        if (provider) {
          continue;
        } else {
          provider = new Providers();
          provider.id = key;
          provider.apiKey = value.apiKey;
          provider.name = value.name;
          provider.type = value.type;
          provider.isActive = value.isActive;
          provider.apiBase = value.apiBase;
          provider.models = value.models;
          provider.isStatic = value?.isStatic !== undefined ? value.isStatic : true;
        }
        await this.repository.save(provider);
      }
    }
    return;
  }

  @channel(ProviderChannel.GetProviderTypeList)
  public async getProviderTypeList(): Promise<ProviderTypeList[]> {
    const modelsData = getModelsCatalog();
    const providerTypes = Object.values(modelsData)
      .sort((x: any, y: any) => x.name.localeCompare(y.name))
      .map((m: any) => ({
        id: m.id,
        name: m.name,
      }));
    return [
      {
        groupId: 'chat_provider',
        providers: [...providerTypes.map((m) => ({
          id: m.id,
          name: m.name,
        })), {
          id: ProviderType.OPENAI_RESPONSES,
          name: 'OpenAI Responses API',
        }, {
          id: ProviderType.OLLAMA,
          name: 'Ollama',
        }],
      },
      {
        groupId: 'other_provider',
        providers: [
          {
            id: ProviderType.BRAVE_SEARCH,
            name: 'Brave Search',
          },
          {
            id: ProviderType.SERPAPI,
            name: 'SerpAPI',
          },
          {
            id: ProviderType.TAVILY,
            name: 'Tavily',
          },
          {
            id: ProviderType.JINA_AI,
            name: 'Jina.ai',
          }, {
            id: ProviderType.MINERU,
            name: 'MinerU',
          }, {
            id: ProviderType.ELEVENLABS,
            name: 'Elevenlabs'
          }, {
            id: ProviderType.PADDLEOCRAPI,
            name: 'PaddleOCR API'
          }
        ],
      },
    ];
  }

  @channel(ProviderChannel.Get)
  public async get(id: string): Promise<Provider> {
    if (isHubProviderId(id)) {
      await hubModels.ensureSynced();
      const hubProvider = hubModels.toProvider();
      if (!hubProvider) {
        throw new Error('Provider not found');
      }
      return hubProvider;
    }
    const provider = await this.repository.findOne({ where: { id } });
    return provider;
  }

  private assertMutableProvider(id: string) {
    if (isHubProviderId(id)) {
      throw new Error('This provider cannot be modified');
    }
    return id;
  }

  @channel(ProviderChannel.GetList)
  public async getList(filter?: {
    tags?: ProviderTag[];
    onlyChatModel?: boolean;
  }): Promise<Provider[]> {
    // if (!filter?.tags?.length) {
    //   return this.repository.find();
    // }
    const proviers = [];
    let provierEntities;
    if (filter?.tags?.length) {
      provierEntities = await this.repository
        .createQueryBuilder('p')
        .where(
          `EXISTS (
          SELECT 1
          FROM json_each(COALESCE(p.tags, '[]')) AS je
          WHERE je.value IN (:...tags)
        )`,
          { tags: filter?.tags },
        )
        .getMany();
      provierEntities = await this.repository.find();
      const filterProvierEntities = [];
      for (const provider of provierEntities) {
        const providerData = await this.getProvider(provider.id);
        if (providerData && providerData.tags?.filter((t) => filter?.tags.includes(t)).length > 0) {
          filterProvierEntities.push(provider);
        }
      }
      provierEntities = filterProvierEntities;
    } else {
      provierEntities = await this.repository.find();
    }

    for (const provider of provierEntities) {
      const providerData = await this.getProvider(provider.id);
      const _provider: Provider = {
        ...provider,
        hasChatModel: providerData?.hasChatModel,
      };
      proviers.push(_provider);
    }
    const localProvider = await this.getProvider(ProviderType.LOCAL);
    if (localProvider && filter?.tags?.length) {
      if (
        filter?.tags?.length &&
        localProvider.tags.filter((t) => filter.tags.includes(t)).length > 0
      ) {
        proviers.push({
          id: localProvider.id,
          name: localProvider.name,
          type: localProvider.type,
          models: [],
          tags: localProvider.tags,
          isActive: true,
        });
      }
    }
    // else if (localProvider && !filter?.tags?.length) {
    //   proviers.push({
    //     id: localProvider.id,
    //     name: localProvider.name,
    //     type: localProvider.type,
    //     models: [],
    //     tags: localProvider.tags,
    //     isActive: true,
    //   });
    // }
    if (!filter?.tags?.length) {
      await hubModels.ensureSynced();
      const hubProvider = hubModels.toProvider();
      if (hubProvider) {
        proviers.unshift(hubProvider);
      }
    }
    return proviers;
  }

  @api({ method: 'get', path: '/api/providers/status', args: () => [] })
  public async getStatus() {
    const providers = await this.repository.find();
    return Promise.all(providers.map(async (provider) => {
      let defaultApiBase: string | undefined;
      if (!provider.apiBase) {
        // Only construct the adapter; do not fetch remote models or test credentials.
        try {
          defaultApiBase = (await this.getProvider(provider.id))?.defaultApiBase
            || getModelsCatalog()[provider.type]?.api;
        } catch {
          // A broken adapter must not hide the remaining configured providers.
          defaultApiBase = getModelsCatalog()[provider.type]?.api;
        }
      }
      return describeProvider(provider, defaultApiBase);
    }));
  }

  @api({
    method: 'get',
    path: '/api/providers/available-models',
    args: (req: any) => [
      req.query.type as ModelType
    ],
  })
  @channel(ProviderChannel.GetAvailableModels)
  public async getAvailableModels(
    type: ModelType = ModelType.LLM,
  ): Promise<Provider[]> {
    if (type == ModelType.LLM) {
      return this.getAvailableLanguageModels();
    } else if (type == ModelType.EMBEDDING) {
      return this.getAvailableEmbeddingModels();
    } else if (type == ModelType.RERANKER) {
      return this.getAvailableRerankModels();
    } else if (type == ModelType.IMAGE_GENERATION) {
      return this.getAvailableImageGenerationModels();
    } else if (type == ModelType.TRANSCRIPTION) {
      return this.getAvailableTranscriptionModels();
    } else if (type == ModelType.SPEECH) {
      return this.getAvailableSpeechModels();
    } else if (type == ModelType.OCR) {
      return this.getAvailableOcrModels();
    } else if (type == ModelType.MODEL_3D) {
      return this.getAvailable3DModels();
    } else if (type == ModelType.VIDEO_GENERATION) {
      return this.getAvailableVideoGenerationModels();
    } else if (type == ModelType.MUSIC) {
      return this.getAvailableMusicModels();
    }
  }

  @channel(ProviderChannel.Create)
  public async create(data: CreateProvider): Promise<Provider> {
    if (await this.repository.findOne({ where: { name: data.name.trim() } })) {
      throw new Error('Provider already exists');
    }
    const provider = this.repository.create({
      id: uuidv4(),
      name: data.name,
      icon: data.icon,
      type: data.type,
      apiBase: data.apiBase,
      apiKey: data.apiKey,
      isActive: data.isActive,
      models: [],
      config: data.config,
      tags: [],
    });
    await this.repository.save(provider);
    const providerData = await this.getProvider(provider.id);
    if (providerData && providerData.tags && providerData.tags.length > 0) {
      await this.repository.update(provider.id, { tags: providerData.tags });
    }
    return provider;
  }

  @channel(ProviderChannel.Delete)
  public async deleteProviders(id: string): Promise<void> {
    this.assertMutableProvider(id);
    await this.repository.delete(id);
  }
  @channel(ProviderChannel.Update)
  public async updateProviders(id: string, data: any): Promise<void> {
    this.assertMutableProvider(id);
    // const providerData = await this.repository.findOne({ where: { id } });
    const provider = await this.getProvider(id);
    if (
      data?.name?.trim() &&
      (await this.repository.findOne({
        where: { name: data.name?.trim(), id: Not(id) },
      }))
    ) {
      throw new Error('Provider already exists');
    }
    if (provider && provider.tags && provider.tags.length > 0) {
      data['tags'] = provider.tags;
    }
    const existingProvider = await this.repository.findOne({ where: { id } });
    await this.repository.update(id, data);
  }

  @channel(ProviderChannel.UpdateModels)
  public async updateModels(id: string, data: ProviderModel[]): Promise<void> {
    this.assertMutableProvider(id);
    const providerData = await this.repository.findOne({ where: { id } });
    await this.repository.update(id, {
      models: data.map((x) => {
        const model = applyEnabledUnmatchedModelDefaults(
          x,
          !!this.findModelInfo(providerData?.type, x.id),
        );
        return {
          id: model.id,
          name: model.name,
          isActive: model.isActive,
          isCustom: model.isCustom ?? false,
          modalities: model.modalities
            ? {
              input: model.modalities.input,
            }
            : undefined,
          tool_call: model.tool_call,
          limit:
            model.limit?.context !== undefined
              ? {
                context: model.limit.context,
              }
              : undefined,
        };
      }),
    });
  }

  public findModelInfo(providerType: string | undefined, modelId: string) {
    return findCatalogModelInfo(getModelsCatalog(), providerType, modelId);
  }

  @channel(ProviderChannel.GetModelsCatalog)
  public async getModelsCatalogData(): Promise<Record<string, any>> {
    return getModelsCatalog();
  }

  @channel(ProviderChannel.GetModelList)
  public async getModels(id: string): Promise<any> {
    if (isHubProviderId(id)) {
      await hubModels.sync();
      const error = hubModels.getLastError();
      if (error) {
        throw new Error(error);
      }
      return hubModels.getModels();
    }
    const providerData = await this.repository.findOne({ where: { id } });
    const savedModels: Array<{
      id: string;
      name: string;
      isActive: boolean;
      isCustom?: boolean;
      modalities?: {
        input?: string[];
      };
      tool_call?: boolean;
      limit?: {
        context?: number;
      };
    }> = providerData?.models ?? [];
    const savedModelMap = new Map(
      savedModels.map((model) => [model.id, model]),
    );
    const mergeModelConfig = (
      baseModel: Partial<ProviderModel> = {},
      savedModel?: (typeof savedModels)[number],
    ): Partial<ProviderModel> => {
      const baseModalities = baseModel.modalities;
      const savedInputModalities = savedModel?.modalities?.input;

      return {
        ...baseModel,
        tool_call: savedModel?.tool_call ?? baseModel.tool_call,
        limit:
          savedModel?.limit?.context !== undefined
            ? {
              ...baseModel.limit,
              context: savedModel.limit.context,
            }
            : baseModel.limit,
        modalities: savedInputModalities
          ? {
            input: Array.from(new Set(['text', ...savedInputModalities])),
            output: baseModalities?.output ?? ['text'],
          }
          : baseModalities,
      };
    };

    // 获取自定义模型
    const customModels = savedModels
      .filter((m) => m.isCustom)
      .map((m) => {
        const mergedModel = mergeModelConfig(
          {
            id: m.id,
            name: m.name || m.id,
            isActive: m.isActive,
            isCustom: true,
            modalities: {
              input: ['text'],
              output: ['text'],
            },
          },
          m,
        );

        return applyEnabledUnmatchedModelDefaults(
          mergedModel,
          !!this.findModelInfo(providerData?.type, m.id),
        );
      });

    const provider = await this.getProvider(id);
    if (!provider) {
      const models = Object.values(
        getModelsCatalog()[providerData.type]?.models ?? {},
      ) as ProviderModel[];
      const providerModels = models.map((x) => {
        const savedModel = savedModelMap.get(x.id);
        return mergeModelConfig(
          {
            isActive: savedModel?.isActive || false,
            ...x,
            name: savedModel?.name || x.name || x.id,
            isCustom: savedModel?.isCustom ?? false,
          },
          savedModel,
        );
      });
      return [...customModels, ...providerModels];
    }
    let providerModels = [];

    try {
      const models = await provider.getLanguageModelList();

      providerModels = models.map((x) => {
        const savedModel = savedModelMap.get(x.id);
        const catalogInfo = this.findModelInfo(provider.type, x.id);
        const info = catalogInfo || {};
        const mergedModel = mergeModelConfig(
          {
            id: x.id,
            isActive: savedModel?.isActive || false,
            ...info,
            name: savedModel?.name || info?.name || x.name || x.id,
            isCustom: savedModel?.isCustom ?? false,
          },
          savedModel,
        ) as ProviderModel;
        return applyEnabledUnmatchedModelDefaults(mergedModel, !!catalogInfo);
      });
    } catch (err) {
      appManager.toast(err.message, { type: 'error' });
    }

    return [...customModels, ...providerModels];
  }

  public async getLanguageModel(
    modelId: string,
  ): Promise<LanguageModel | DynamicArgument<MastraModelConfig> | undefined> {
    const providerId = modelId.split('/')[0];
    const providerData = await this.repository.findOne({
      where: { id: providerId },
    });
    const _modeId = modelId.substring(providerId.length + 1);

    const provider = await this.getProvider(providerId);
    if (!provider) {
      const modelsData = getModelsCatalog();
      const baseURL = providerData.apiBase || modelsData[providerData.type].api;
      return createOpenAICompatible({
        baseURL: baseURL,
        apiKey: providerData.apiKey,
        name: providerData.name || modelsData[providerData.type].name,
        includeUsage: true,
      }).languageModel(_modeId);
    }

    const model = provider.languageModel(_modeId);
    return model;
  }

  public async getEmbeddingModel(
    modelId: string,
  ): Promise<EmbeddingModelV2<string> | undefined> {
    const providerId = modelId.split('/')[0];
    const provider = await this.getProvider(providerId);
    if (!provider) {
      return;
    }
    const _modeId = modelId.substring(providerId.length + 1);
    return provider.textEmbeddingModel(_modeId);
  }

  public async getRerankModel(modelId: string,) {
    const providerId = modelId.split('/')[0];
    const provider = await this.getProvider(providerId);
    if (!provider) {
      return;
    }
    const _modeId = modelId.substring(providerId.length + 1);
    return provider.rerankModel(_modeId);
  }

  public async getAvailableLanguageModels(): Promise<Provider[]> {
    const data = await this.repository.find({
      where: {
        isActive: true,
      },
    });
    const filteredData = data.filter(
      (x) =>
        x.models &&
        x.models.length > 0 &&
        x.models.filter((m) => m.isActive === true).length > 0,
    );

    const output: Provider[] = [];
    for (const providerData of filteredData) {
      output.push({
        id: providerData.id,
        name: providerData.name,
        icon: providerData.icon,
        type: providerData.type as ProviderType,
        models: providerData.models
          .filter((m) => m.isActive === true)
          .map((y) => {
            return {
              id: `${providerData.id}/${y.id}`,
              name: y.name || y.id,
              providerType: providerData.type,
            };
          })
          .sort((a, b) => b.name.localeCompare(a.name)),
      });
    }

    await hubModels.ensureSynced();
    const hubProvider = hubModels.toProvider();
    if (hubProvider?.models?.length) {
      output.unshift({
        id: hubProvider.id,
        name: hubProvider.name,
        type: hubProvider.type,
        models: hubProvider.models
          .filter((model) => model.isActive)
          .map((model) => ({
            id: `${hubProvider.id}/${model.id}`,
            name: model.name || model.id,
            providerType: hubProvider.type,
            isActive: true,
          })),
      });
    }

    return output;
  }

  public async getAvailableEmbeddingModels(): Promise<Provider[]> {
    const providers = await this.repository.find({
      where: {
        isActive: true,
      },
    });
    const data: Provider[] = [];
    const localProvider = new LocalProvider();
    const models = await localProvider.getEmbeddingModelList();
    if (models.length > 0) {
      data.push({
        id: localProvider.id,
        name: localProvider.name,
        type: ProviderType.LOCAL,
        models: models.map((x) => ({
          id: `${localProvider.id}/${x.id}`,
          name: x.name,
          providerType: ProviderType.LOCAL,
          isActive: true,
        })),
      });
    }

    for (const providerData of providers) {
      const provider = await this.getProvider(providerData.id);
      if (provider) {
        try {
          console.log('provider', provider.name);
          const embeddingModels = await provider.getEmbeddingModelList();
          if (embeddingModels.length > 0) {
            data.push({
              id: providerData.id,
              name: providerData.name,
              type: providerData.type,
              models: embeddingModels
                .map((x) => ({
                  id: `${providerData.id}/${x.id}`,
                  name: x.name,
                  providerType: providerData.type,
                  isActive: true,
                }))
                .sort((a, b) => b.name.localeCompare(a.name)),
            });
          }
        } catch { }
      }
    }

    return data;
  }

  public async getAvailableRerankModels(): Promise<Provider[]> {
    const providers = await this.repository.find({
      where: {
        isActive: true,
      },
    });
    const data: Provider[] = [];
    const localProvider = new LocalProvider();
    const models = await localProvider.getRerankModelList();
    if (models.length > 0) {
      data.push({
        id: localProvider.id,
        name: localProvider.name,
        type: ProviderType.LOCAL,
        models: models.map((x) => ({
          id: `${localProvider.id}/${x.id}`,
          name: x.name,
          providerType: ProviderType.LOCAL,
          isActive: true,
        })),
      });
    }

    for (const providerData of providers) {
      const provider = await this.getProvider(providerData.id);
      if (provider) {
        try {
          const rerankModels = await provider.getRerankModelList();
          if (rerankModels.length > 0) {
            data.push({
              id: providerData.id,
              name: providerData.name,
              type: providerData.type,
              models: rerankModels
                .map((x) => ({
                  id: `${providerData.id}/${x.id}`,
                  name: x.name,
                  providerType: providerData.type,
                  isActive: true,
                }))
                .sort((a, b) => b.name.localeCompare(a.name)),
            });
          }
        } catch { }
      }
    }

    return data;
  }

  public async getAvailableImageGenerationModels(): Promise<Provider[]> {
    const providers = await this.repository.find({
      where: {
        isActive: true,
      },
    });
    const data: Provider[] = [];

    for (const providerData of providers) {
      const provider = await this.getProvider(providerData.id);

      if (provider) {
        try {
          const imageGenerationModels = await provider.getImageGenerationList();
          if (imageGenerationModels.length > 0) {
            data.push({
              id: providerData.id,
              name: providerData.name,
              type: providerData.type,
              models: imageGenerationModels
                .map((x) => ({
                  id: `${providerData.id}/${x.id}`,
                  name: x.name,
                  providerType: providerData.type,
                  isActive: true,
                }))
                .sort((a, b) => b.name.localeCompare(a.name)),
            });
          }
        } catch { }
      }
    }

    return data;
  }


  public async getAvailableTranscriptionModels(): Promise<Provider[]> {
    const providers = await this.repository.find({
      where: {
        isActive: true,
      },
    });
    const data: Provider[] = [];
    const localProvider = new LocalProvider();
    const models = await localProvider.getTranscriptionModelList();
    if (models.length > 0) {
      data.push({
        id: localProvider.id,
        name: localProvider.name,
        type: ProviderType.LOCAL,
        models: models.map((x) => ({
          id: `${localProvider.id}/${x.id}`,
          name: x.name,
          providerType: ProviderType.LOCAL,
          isActive: true,
        })),
      });
    }

    for (const providerData of providers) {
      const provider = await this.getProvider(providerData.id);
      if (provider) {
        try {
          const transcriptionModels = await provider.getTranscriptionModelList();
          if (transcriptionModels.length > 0) {
            data.push({
              id: providerData.id,
              name: providerData.name,
              type: providerData.type,
              models: transcriptionModels
                .map((x) => ({
                  id: `${providerData.id}/${x.id}`,
                  name: x.name,
                  providerType: providerData.type,
                  isActive: true,
                }))
                .sort((a, b) => b.name.localeCompare(a.name)),
            });
          }
        } catch { }
      }
    }

    return data;
  }

  public async getAvailableSpeechModels(): Promise<Provider[]> {
    const providers = await this.repository.find({
      where: {
        isActive: true,
      },
    });
    const data: Provider[] = [];
    const localProvider = new LocalProvider();
    const models = await localProvider.getSpeechModelList();
    if (models.length > 0) {
      data.push({
        id: localProvider.id,
        name: localProvider.name,
        type: ProviderType.LOCAL,
        models: models.map((x) => ({
          id: `${localProvider.id}/${x.id}`,
          name: x.name,
          providerType: ProviderType.LOCAL,
          isActive: true,
        })),
      });
    }

    for (const providerData of providers) {
      const provider = await this.getProvider(providerData.id);
      if (provider) {
        try {
          const transcriptionModels = await provider.getSpeechModelList();
          if (transcriptionModels.length > 0) {
            data.push({
              id: providerData.id,
              name: providerData.name,
              type: providerData.type,
              models: transcriptionModels
                .map((x) => ({
                  id: `${providerData.id}/${x.id}`,
                  name: x.name,
                  providerType: providerData.type,
                  isActive: true,
                }))
                .sort((a, b) => b.name.localeCompare(a.name)),
            });
          }
        } catch { }
      }
    }

    return data;
  }

  public async getAvailableOcrModels(): Promise<Provider[]> {
    const providers = await this.repository.find({
      where: {
        isActive: true,
      },
    });
    const data: Provider[] = [];
    const localProvider = new LocalProvider();
    const models = await localProvider.getOCRModelList();
    if (models.length > 0) {
      data.push({
        id: localProvider.id,
        name: localProvider.name,
        type: ProviderType.LOCAL,
        models: models.map((x) => ({
          id: `${localProvider.id}/${x.id}`,
          name: x.name,
          providerType: ProviderType.LOCAL,
          isActive: true,
        })),
      });
    }

    for (const providerData of providers) {
      const provider = await this.getProvider(providerData.id);
      if (provider) {
        try {
          const ocrModels = await provider.getOCRModelList();
          if (ocrModels.length > 0) {
            data.push({
              id: providerData.id,
              name: providerData.name,
              type: providerData.type,
              models: ocrModels
                .map((x) => ({
                  id: `${providerData.id}/${x.id}`,
                  name: x.name,
                  providerType: providerData.type,
                  isActive: true,
                }))
                .sort((a, b) => b.name.localeCompare(a.name)),
            });
          }
        } catch { }
      }
    }

    return data;
  }

  public async getAvailable3DModels(): Promise<Provider[]> {
    const providers = await this.repository.find({
      where: {
        isActive: true,
      },
    });
    const data: Provider[] = [];
    for (const providerData of providers) {
      const provider = await this.getProvider(providerData.id);
      if (provider && provider.provider?.isActive) {
        try {
          const models3d = await provider.get3DModelList();
          if (models3d.length > 0) {
            data.push({
              id: providerData.id,
              name: providerData.name,
              type: providerData.type,
              models: models3d
                .map((x) => ({
                  id: `${providerData.id}/${x.id}`,
                  name: x.name,
                  providerType: providerData.type,
                  isActive: true,
                }))
                .sort((a, b) => b.name.localeCompare(a.name)),
            });
          }
        } catch { }
      }
    }

    return data;

  }


  public async getAvailableVideoGenerationModels(): Promise<Provider[]> {
    const providers = await this.repository.find({
      where: {
        isActive: true,
      },
    });
    const data: Provider[] = [];
    for (const providerData of providers) {
      const provider = await this.getProvider(providerData.id);
      if (provider) {
        try {
          const videoModels = await provider.getVideoModelList();
          if (videoModels.length > 0) {
            data.push({
              id: providerData.id,
              name: providerData.name,
              type: providerData.type,
              models: videoModels
                .map((x) => ({
                  id: `${providerData.id}/${x.id}`,
                  name: x.name,
                  providerType: providerData.type,
                  isActive: true,
                }))
                .sort((a, b) => b.name.localeCompare(a.name)),
            });
          }
        } catch { }
      }
    }

    return data;

  }


  public async getAvailableMusicModels(): Promise<Provider[]> {
    const providers = await this.repository.find({
      where: {
        isActive: true,
      },
    });
    const data: Provider[] = [];
    for (const providerData of providers) {
      const provider = await this.getProvider(providerData.id);
      if (provider) {
        try {
          const ocrModels = await provider.getMusicModelList();
          if (ocrModels.length > 0) {
            data.push({
              id: providerData.id,
              name: providerData.name,
              type: providerData.type,
              models: ocrModels
                .map((x) => ({
                  id: `${providerData.id}/${x.id}`,
                  name: x.name,
                  providerType: providerData.type,
                  isActive: true,
                }))
                .sort((a, b) => b.name.localeCompare(a.name)),
            });
          }
        } catch { }
      }
    }

    return data;

  }


  public async getProvider(id: string): Promise<BaseProvider | undefined> {

    let _id = id
    if (id.includes('/')) {
      _id = id.split('/')[0];

    }


    if (isHubProviderId(_id)) {
      await hubModels.ensureSynced();
      const hubProvider = hubModels.toProviderEntity();
      if (hubProvider) {
        return new OpenAIProvider(hubProvider);
      }
    }

    const provider = await this.repository.findOneBy({ id: _id });
    if (!provider) {
      if (_id === ProviderType.LOCAL) {
        return new LocalProvider();
      }
      return;
    }
    switch (provider.type) {
      case ProviderType.LMSTUDIO:
        return new LmstudioProvider(provider);
      case ProviderType.OPENAI:
        return new OpenAIProvider(provider);
      case ProviderType.OPENAI_RESPONSES:
        return new OpenAIResponsesProvider(provider);
      case ProviderType.DEEPSEEK:
        return new DeepSeekProvider(provider);
      case ProviderType.ZHIPUAI:
      case "zhipuai-coding-plan":
        return new ZhipuAIProvider(provider);
      case ProviderType.GOOGLE:
        return new GoogleProvider(provider);
      case ProviderType.MODELSCOPE:
        return new ModelScopeProvider(provider);
      case ProviderType.OLLAMA:
        return new OllamaProvider(provider);
      case ProviderType.JINA_AI:
        return new JinaAIProvider(provider);
      case ProviderType.BRAVE_SEARCH:
        return new BraveSearchProvider(provider);
      case ProviderType.TAVILY:
        return new TavilyProvider(provider);
      case ProviderType.SERPAPI:
        return new SerpapiProvider(provider);
      case ProviderType.MINERU:
        return new MineruProvider(provider);
      case ProviderType.ELEVENLABS:
        return new ElevenlabsProvider(provider);
      case 'alibaba':
      case 'alibaba-cn':
      case ProviderType.TONGYI:
        return new AlibabaProvider(provider);
      case ProviderType.MINIMAX_CN:
        return new MiniMaxProvider(provider, ProviderType.MINIMAX_CN);
      case ProviderType.MINIMAX:
        return new MiniMaxProvider(provider, ProviderType.MINIMAX);
      case ProviderType.PADDLEOCRAPI:
        return new PaddleOcrApiProvider(provider);
    }
  }

  public async getModelInfo(_modelId: string) {
    if (!_modelId) return undefined;
    const providerId = _modelId.split('/')[0];
    if (isHubProviderId(providerId)) {
      await hubModels.ensureSynced();
      const modelId = _modelId.substring(providerId.length + 1);
      const savedModel = hubModels
        .getModels()
        .find((model) => model.id === modelId);
      if (!savedModel) {
        throw new Error('Provider not found');
      }
      return {
        providerId,
        modelId,
        modelInfo: applyUnmatchedModelDefaultsIfNeeded(savedModel, false),
        providerType: savedModel.providerType,
      };
    }
    const provider = await this.repository.findOne({
      where: { id: providerId },
    });
    if (!provider) {
      throw new Error('Provider not found');
    }
    const modelId = _modelId.substring(_modelId.split('/')[0].length + 1);
    const savedModels: Array<{
      id: string;
      name: string;
      isActive: boolean;
      isCustom?: boolean;
      modalities?: {
        input?: string[];
      };
      tool_call?: boolean;
      limit?: {
        context?: number;
      };
    }> = provider.models ?? [];
    const savedModel = savedModels.find((model) => model.id === modelId);
    const baseModelInfo = this.findModelInfo(provider.type, modelId);
    const modelInfoModalities = savedModel?.modalities?.input
      ? {
        input: Array.from(new Set(['text', ...savedModel.modalities.input])),
        output: baseModelInfo?.modalities?.output ?? ['text'],
      }
      : baseModelInfo?.modalities;
    const mergedModelInfo = savedModel
      ? {
        ...(baseModelInfo ?? {}),
        id: modelId,
        name: savedModel.name || baseModelInfo?.name || modelId,
        isCustom: savedModel.isCustom ?? false,
        tool_call: savedModel.tool_call ?? baseModelInfo?.tool_call,
        limit:
          savedModel.limit?.context !== undefined
            ? {
              ...baseModelInfo?.limit,
              context: savedModel.limit.context,
            }
            : baseModelInfo?.limit,
        modalities: modelInfoModalities,
      }
      : baseModelInfo;
    const modelInfo = applyUnmatchedModelDefaultsIfNeeded(
      mergedModelInfo ?? {
        id: modelId,
        name: savedModel?.name || modelId,
      },
      !!baseModelInfo,
    );

    return {
      providerId,
      modelId,
      modelInfo,
      providerType: provider.type,
    };
  }
}
export const providersManager = new ProvidersManager();
