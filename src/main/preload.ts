import type { WorkspaceEntryOperation } from '../types/workspace-entry';
import { ThreadBrowserChannel } from '@/types/thread-browser';
import type {
  ThreadBrowserState,
  ThreadBrowserAction,
  BrowserPresentation,
} from '@/types/thread-browser';
// Disable no-unused-vars, broken for spread args
/* eslint no-unused-vars: off */
import { Agent } from '@/types/agent';
import {
  AppProxy,
  RuntimeInfo,
  RuntimeDirectoryInfo,
  FloatingAssistantPart,
  FloatingAssistantState,
  FloatingAssistantTarget,
  SaveSettingsInput,
  ScreenCaptureOptions,
  ScreenCaptureResult,
  ScreenSource,
  SetWindowModeInput,
  UpdateState,
  WindowModeState,
} from '@/types/app';
import {
  ChatInput,
  DeleteThreadOptions,
  PendingChatMessage,
  ThreadState,
  UpdatePendingMessageInput,
} from '@/types/chat';
import {
  DirectoryTreeNode,
  FileInfo,
  PaginationInfo,
  PaginationParams,
  SearchInDirectoryParams,
  SearchInDirectoryResult,
} from '@/types/common';
import {
  AgentChannel,
  AppChannel,
  ChannelChannel,
  KnowledgeBaseChannel,
  LocalModelChannel,
  MastraChannel,
  ProjectChannel,
  ProviderChannel,
  TaskQueueChannel,
  InstancesChannel,
  ToolChannel,
  SecretsChannel,
  CronsChannel,
  RequestLogChannel,
  EvalsChannel,
  AuthChannel,
} from '@/types/ipc-channel';
import type {
  AuthSession,
  AuthSignInInput,
  AuthState,
  AuthUpdateProfileInput,
} from '@/types/auth';
import {
  CreateKnowledgeBase,
  KnowledgeBaseSQLiteImportMode,
  KnowledgeBaseSQLiteInfo,
  KnowledgeBaseSourceType,
  SearchKnowledgeBaseResult,
  UpdateKnowledgeBase,
} from '@/types/knowledge-base';
import {
  LocalModelItem,
  LocalModelType,
  type DownloadLocalModelInput,
} from '@/types/local-model';
import {
  CreateProvider,
  ModelType,
  ProviderModel,
  ProviderTag,
  ProviderTypeList,
  UpdateProvider,
} from '@/types/provider';
import {
  AddTaskOptions,
  BackgroundTask,
  TaskGroupConfig,
} from '@/types/task-queue';
import { AvailableTool, ToolType } from '@/types/tool';
import {
  AssistantSoulLibrary,
  SaveAssistantSoulInput,
} from '@/types/assistant-soul';
import { MastraDBMessage, StorageThreadType } from '@mastra/core/memory';
import { UIMessage } from 'ai';
import {
  contextBridge,
  clipboard,
  ipcRenderer,
  IpcRendererEvent,
  OpenDialogOptions,
  OpenDialogReturnValue,
  SaveDialogOptions,
  SaveDialogReturnValue,
  webUtils,
} from 'electron';
import { getFilePathsFromClipboardFormats } from '@/utils/clipboard-file-paths';
import { KnowledgeBase, KnowledgeBaseItem } from '@/entities/knowledge-base';
import { InstanceInfo } from '@/types/instance';
import { MarketChannel, type MarketDataType } from '@/types/market';
import {
  ChannelCommandsResult,
  ChannelInfo,
  ChannelPairingCodeResult,
  ChannelTestResult,
  SaveChannelInput,
  SendChannelFileInput,
  SendChannelMessageInput,
  WeixinLoginStartResult,
  WeixinLoginStatusResult,
} from '@/types/channel';
import {
  InstallMcpBundleInput,
  InstallMcpBundleResult,
  McpBundlePreview,
} from '@/types/mcp';
import {
  RequestLogItem,
  RequestLogListParams,
  RequestLogListResponse,
} from '@/types/request-log';
import {
  ProjectChatExportInput,
  ProjectChatExportResult,
  ProjectTimelinePage,
} from '@/types/project';
import {
  EvalDatasetInput,
  EvalDatasetItemInput,
  EvalExperimentInput,
  EvalScorerInput,
  EvalScorerTestInput,
  EvalThreadScoreInput,
} from '@/types/evals';

// export type Channels = 'ipc-example';

const readClipboardFormat = (format: string): string => {
  try {
    const value = clipboard.read(format);
    if (value) {
      return value;
    }
  } catch {
    // Some native file formats are exposed only as raw buffers.
  }

  try {
    const value = clipboard.readBuffer(format);
    return value.toString(
      format.toLowerCase() === 'filenamew' ? 'utf16le' : 'utf8',
    );
  } catch {
    return '';
  }
};

const electronHandler = {
  platform: process.platform,
  ipcRenderer: {
    sendMessage(channel: string, ...args: unknown[]) {
      ipcRenderer.send(channel, ...args);
    },
    on(channel: string, func: (...args: unknown[]) => void) {
      const subscription = (_event: IpcRendererEvent, ...args: unknown[]) =>
        func(...args);
      ipcRenderer.on(channel, subscription);

      return () => {
        ipcRenderer.removeListener(channel, subscription);
      };
    },
    once(channel: string, func: (...args: unknown[]) => void) {
      ipcRenderer.once(channel, (_event, ...args) => func(...args));
    },
    removeListener(channel: string, func: (...args: unknown[]) => void) {
      const subscription = (_event: IpcRendererEvent, ...args: unknown[]) =>
        func(...args);
      ipcRenderer.removeListener(channel, subscription);
    },
    removeAllListeners: (channel: string) =>
      ipcRenderer.removeAllListeners(channel),
    listenerCount: (channel?: string) => {
      if (channel) return ipcRenderer.listenerCount(channel);
      return ipcRenderer.listeners.length;
    },
  },
  channels: {
    getList: (): Promise<ChannelInfo[]> =>
      ipcRenderer.invoke(ChannelChannel.GetList),
    get: (id: string): Promise<ChannelInfo> =>
      ipcRenderer.invoke(ChannelChannel.Get, id),
    save: (data: SaveChannelInput): Promise<ChannelInfo> =>
      ipcRenderer.invoke(ChannelChannel.Save, data),
    delete: (id: string): Promise<void> =>
      ipcRenderer.invoke(ChannelChannel.Delete, id),
    start: (id: string): Promise<ChannelInfo> =>
      ipcRenderer.invoke(ChannelChannel.Start, id),
    stop: (id: string): Promise<ChannelInfo> =>
      ipcRenderer.invoke(ChannelChannel.Stop, id),
    restart: (id: string): Promise<ChannelInfo> =>
      ipcRenderer.invoke(ChannelChannel.Restart, id),
    testConnection: (id: string): Promise<ChannelTestResult> =>
      ipcRenderer.invoke(ChannelChannel.TestConnection, id),
    generatePairingCode: (id: string): Promise<ChannelPairingCodeResult> =>
      ipcRenderer.invoke(ChannelChannel.GeneratePairingCode, id),
    clearPairingCode: (id: string): Promise<ChannelInfo> =>
      ipcRenderer.invoke(ChannelChannel.ClearPairingCode, id),
    weixinStartLogin: (id: string): Promise<WeixinLoginStartResult> =>
      ipcRenderer.invoke(ChannelChannel.WeixinStartLogin, id),
    weixinCheckLoginStatus: (
      id: string,
      sessionKey?: string,
    ): Promise<WeixinLoginStatusResult> =>
      ipcRenderer.invoke(ChannelChannel.WeixinCheckLoginStatus, id, sessionKey),
    weixinCancelLogin: (id: string): Promise<WeixinLoginStatusResult> =>
      ipcRenderer.invoke(ChannelChannel.WeixinCancelLogin, id),
  },
  app: {
    getClipboardFilePaths: (): string[] =>
      getFilePathsFromClipboardFormats(
        clipboard.availableFormats(),
        readClipboardFormat,
      ),
    getPathForFile: (file: File): string => {
      return webUtils.getPathForFile(file);
    },
    getFileInfo: (path: string): Promise<FileInfo> =>
      ipcRenderer.invoke(AppChannel.GetFileInfo, path),
    getProviderLogo: (provider: string): Promise<string | null> =>
      ipcRenderer.invoke(AppChannel.GetProviderLogo, provider),
    getEntityIcon: (
      kind: 'agents' | 'skills',
      name: string,
    ): Promise<string | null> =>
      ipcRenderer.invoke(AppChannel.GetEntityIcon, kind, name),
    getInfo: () => ipcRenderer.invoke(AppChannel.GetInfo),
    toast: (
      title: string,
      options?: { type?: 'success' | 'error'; icon?: string },
    ) => ipcRenderer.invoke(AppChannel.Toast, title, options),
    setTheme: (theme: string) => ipcRenderer.invoke(AppChannel.SetTheme, theme),
    openPath: (path: string) => ipcRenderer.invoke(AppChannel.OpenPath, path),
    openLogFile: () => ipcRenderer.invoke(AppChannel.OpenLogFile),
    setProxy: (data: AppProxy) => ipcRenderer.invoke(AppChannel.SetProxy, data),
    setLanguage: (language: string) =>
      ipcRenderer.invoke(AppChannel.SetLanguage, language),
    showOpenDialog: (
      options: OpenDialogOptions,
    ): Promise<OpenDialogReturnValue> =>
      ipcRenderer.invoke(AppChannel.ShowOpenDialog, options),
    showSaveDialog: (
      options: SaveDialogOptions,
    ): Promise<SaveDialogReturnValue> =>
      ipcRenderer.invoke(AppChannel.ShowSaveDialog, options),
    saveSettings: (settings: SaveSettingsInput) =>
      ipcRenderer.invoke(AppChannel.SaveSettings, settings),
    setWindowMode: (input: SetWindowModeInput): Promise<WindowModeState> =>
      ipcRenderer.invoke(AppChannel.SetWindowMode, input),
    getFloatingAssistantState: (): Promise<FloatingAssistantState> =>
      ipcRenderer.invoke(AppChannel.GetFloatingAssistantState),
    publishFloatingAssistantState: (
      state: FloatingAssistantState,
    ): Promise<void> =>
      ipcRenderer.invoke(AppChannel.PublishFloatingAssistantState, state),
    restoreFromFloatingAssistant: (): Promise<WindowModeState> =>
      ipcRenderer.invoke(AppChannel.RestoreFromFloatingAssistant),
    moveFloatingAssistant: (x: number, y: number) =>
      ipcRenderer.send(AppChannel.MoveFloatingAssistant, x, y),
    submitFloatingAssistantMessage: (
      parts: FloatingAssistantPart[],
      target: FloatingAssistantTarget,
    ): Promise<{ ok: boolean; error?: string }> =>
      ipcRenderer.invoke(
        AppChannel.SubmitFloatingAssistantMessage,
        parts,
        target,
      ),
    replyFloatingAssistantSubmit: (result: {
      requestId: string;
      ok: boolean;
      error?: string;
    }) => ipcRenderer.send(AppChannel.FloatingAssistantSubmitResult, result),
    stopFloatingAssistant: (
      target: FloatingAssistantTarget,
    ): Promise<{ ok: boolean; error?: string }> =>
      ipcRenderer.invoke(AppChannel.StopFloatingAssistant, target),
    getAssistantSoulLibrary: (): Promise<AssistantSoulLibrary> =>
      ipcRenderer.invoke(AppChannel.GetAssistantSoulLibrary),
    saveAssistantSoul: (
      input: SaveAssistantSoulInput,
    ): Promise<AssistantSoulLibrary> =>
      ipcRenderer.invoke(AppChannel.SaveAssistantSoul, input),
    resetAssistantSoul: (id: string): Promise<AssistantSoulLibrary> =>
      ipcRenderer.invoke(AppChannel.ResetAssistantSoul, id),
    installRuntime: (pkg: string) =>
      ipcRenderer.invoke(AppChannel.InstasllRumtime, pkg),
    uninstallRuntime: (pkg: string) =>
      ipcRenderer.invoke(AppChannel.UninstallRumtime, pkg),
    getRuntimeInfo: (refresh = false): Promise<RuntimeInfo> =>
      ipcRenderer.invoke(AppChannel.GetRuntimeInfo, refresh),
    getRuntimeDirectory: (): Promise<RuntimeDirectoryInfo> =>
      ipcRenderer.invoke(AppChannel.GetRuntimeDirectory),
    setRuntimeDirectory: (directory: string): Promise<RuntimeDirectoryInfo> =>
      ipcRenderer.invoke(AppChannel.SetRuntimeDirectory, directory),
    migrateRuntimeDirectory: (directory: string): Promise<void> =>
      ipcRenderer.invoke(AppChannel.MigrateRuntimeDirectory, directory),
    setApiServerPort: (port: number) =>
      ipcRenderer.invoke(AppChannel.SetApiServerPort, port),
    toggleApiServerEnable: (enabled: boolean) =>
      ipcRenderer.invoke(AppChannel.ToggleApiServerEnable, enabled),
    setACPPort: (port: number) =>
      ipcRenderer.invoke(AppChannel.SetACPPort, port),
    toggleACPEnable: (enabled: boolean) =>
      ipcRenderer.invoke(AppChannel.ToggleACPEnable, enabled),
    setInsecureTls: (enabled: boolean): Promise<boolean> =>
      ipcRenderer.invoke(AppChannel.SetInsecureTls, enabled),
    // 更新相关 API
    checkForUpdates: (): Promise<UpdateState> =>
      ipcRenderer.invoke(AppChannel.CheckForUpdates),
    downloadUpdate: (): Promise<UpdateState> =>
      ipcRenderer.invoke(AppChannel.DownloadUpdate),
    installUpdate: (): Promise<void> =>
      ipcRenderer.invoke(AppChannel.InstallUpdate),
    getUpdateStatus: (): Promise<UpdateState> =>
      ipcRenderer.invoke(AppChannel.GetUpdateStatus),
    translation: (
      source: string,
      lang: string,
      force?: boolean,
    ): Promise<string> =>
      ipcRenderer.invoke(AppChannel.Translation, { source, lang, force }),
    getSetupStatus: (): Promise<{
      needsSetup: boolean;
      hasProvider: boolean;
      hasDefaultModel: boolean;
      hasRuntime: boolean;
      personalityDisabled: boolean;
    }> => ipcRenderer.invoke(AppChannel.GetSetupStatus),
    completeSetup: (): Promise<void> =>
      ipcRenderer.invoke(AppChannel.CompleteSetup),
    getDirectoryTree: (path: string): Promise<DirectoryTreeNode> =>
      ipcRenderer.invoke(AppChannel.GetDirectoryTree, path),
    getDirectoryChildren: (path: string): Promise<DirectoryTreeNode[]> =>
      ipcRenderer.invoke(AppChannel.GetDirectoryChildren, path),
    searchInDirectory: (
      params: SearchInDirectoryParams,
    ): Promise<SearchInDirectoryResult> =>
      ipcRenderer.invoke(AppChannel.SearchInDirectory, params),
    readFileContent: (
      filePath: string,
      options?: { limit?: number },
    ): Promise<{
      content?: string;
      truncated: boolean;
      size: number;
      mimeType: string | false;
      isBinary: boolean;
    }> => ipcRenderer.invoke(AppChannel.ReadFileContent, filePath, options),
    writeFileContent: (
      filePath: string,
      content: string,
      workspace: string,
    ): Promise<{ size: number; modifiedAt: number }> =>
      ipcRenderer.invoke(
        AppChannel.WriteFileContent,
        filePath,
        content,
        workspace,
      ),
    mutateWorkspaceEntry: (
      operation: WorkspaceEntryOperation,
    ): Promise<{ path: string }> =>
      ipcRenderer.invoke(AppChannel.MutateWorkspaceEntry, operation),
    refreshPreventSleep: (): Promise<void> =>
      ipcRenderer.invoke(AppChannel.RefreshPreventSleep),
    screenCapture: (
      options: ScreenCaptureOptions,
    ): Promise<ScreenCaptureResult> =>
      ipcRenderer.invoke(AppChannel.ScreenCapture, options),
    getScreenSources: (): Promise<ScreenSource[]> =>
      ipcRenderer.invoke(AppChannel.GetScreenSources),
  },
  providers: {
    getList: (filter?: { tags?: ProviderTag[]; onlyChatModel?: boolean }) =>
      ipcRenderer.invoke(ProviderChannel.GetList, filter),
    get: (id: string) => ipcRenderer.invoke(ProviderChannel.Get, id),
    getAvailableModels: (type: ModelType) =>
      ipcRenderer.invoke(ProviderChannel.GetAvailableModels, type),
    getProviderTypeList: (): Promise<ProviderTypeList[]> =>
      ipcRenderer.invoke(ProviderChannel.GetProviderTypeList),
    create: (data: CreateProvider) =>
      ipcRenderer.invoke(ProviderChannel.Create, data),
    update: (id: string, data: UpdateProvider) =>
      ipcRenderer.invoke(ProviderChannel.Update, id, data),
    delete: (id: string) => ipcRenderer.invoke(ProviderChannel.Delete, id),
    updateModels: (id: string, data: ProviderModel[]) =>
      ipcRenderer.invoke(ProviderChannel.UpdateModels, id, data),
    getModelList: (id: string) =>
      ipcRenderer.invoke(ProviderChannel.GetModelList, id),
    getModelsCatalog: () =>
      ipcRenderer.invoke(ProviderChannel.GetModelsCatalog),
  },
  mastra: {
    getThreads: ({
      page,
      size,
      resourceId,
    }: {
      page: number;
      size: number;
      resourceId?: string;
    }): Promise<PaginationInfo<StorageThreadType>> =>
      ipcRenderer.invoke(MastraChannel.GetThreads, { page, size, resourceId }),
    getThread: (
      id: string,
      onlyThread: boolean = false,
    ): Promise<ThreadState> =>
      ipcRenderer.invoke(MastraChannel.GetThread, id, onlyThread),
    updateThread: (id: string, data: any) =>
      ipcRenderer.invoke(MastraChannel.UpdateThread, id, data),
    createThread: (options?: any) =>
      ipcRenderer.invoke(MastraChannel.CreateThread, options),
    deleteThread: (id: string, options?: DeleteThreadOptions): Promise<void> =>
      ipcRenderer.invoke(MastraChannel.DeleteThread, id, options),
    chat: (data: any) => ipcRenderer.send(MastraChannel.Chat, data),
    enqueuePendingMessage: (data: any) =>
      ipcRenderer.invoke(MastraChannel.EnqueuePendingMessage, data),
    getPendingMessages: (chatId: string): Promise<PendingChatMessage[]> =>
      ipcRenderer.invoke(MastraChannel.GetPendingMessages, chatId),
    updatePendingMessage: (
      chatId: string,
      id: string,
      input: UpdatePendingMessageInput,
    ): Promise<boolean> =>
      ipcRenderer.invoke(MastraChannel.UpdatePendingMessage, chatId, id, input),
    removePendingMessage: (chatId: string, id: string): Promise<boolean> =>
      ipcRenderer.invoke(MastraChannel.RemovePendingMessage, chatId, id),
    chatWorkflow: (data: any) =>
      ipcRenderer.send(MastraChannel.ChatWorkflow, data),
    chatAbort: (chatId: string) =>
      ipcRenderer.invoke(MastraChannel.ChatAbort, chatId),
    killBashSession: (bashId: string): Promise<boolean> =>
      ipcRenderer.invoke(MastraChannel.KillBashSession, bashId),
    killAgentSession: (sessionId: string): Promise<boolean> =>
      ipcRenderer.invoke(MastraChannel.KillAgentSession, sessionId),
    saveMessages: (chatId: string, messages: MastraDBMessage[]) =>
      ipcRenderer.invoke(MastraChannel.SaveMessages, chatId, messages),
    clearMessages: (chatId: string) =>
      ipcRenderer.invoke(MastraChannel.ClearMessages, chatId),
    getThreadMessages: ({
      threadId,
      resourceId,
      perPage,
      page,
    }: {
      threadId: string;
      resourceId?: string;
      perPage?: number | false;
      page?: number;
    }) =>
      ipcRenderer.invoke(MastraChannel.GetThreadMessages, {
        threadId,
        resourceId,
        perPage,
        page,
        slim: true,
      }),
    getToolCallDetail: ({
      threadId,
      toolCallId,
      resourceId,
    }: {
      threadId: string;
      toolCallId: string;
      resourceId?: string;
    }) =>
      ipcRenderer.invoke(MastraChannel.GetToolCallDetail, {
        threadId,
        toolCallId,
        resourceId,
      }),
    getUsage: ({
      threadId,
      resourceId,
    }: {
      threadId: string;
      resourceId?: string;
    }) => ipcRenderer.invoke(MastraChannel.GetUsage, { threadId, resourceId }),
    getUsageSummary: ({
      threadId,
      resourceId,
    }: {
      threadId?: string;
      resourceId?: string;
    }) =>
      ipcRenderer.invoke(MastraChannel.GetUsageSummary, {
        threadId,
        resourceId,
      }),
  },
  evals: {
    listDatasets: (input?: {
      page?: number;
      perPage?: number;
      name?: string;
    }) => ipcRenderer.invoke(EvalsChannel.ListDatasets, input),
    getDataset: (id: string) =>
      ipcRenderer.invoke(EvalsChannel.GetDataset, id),
    createDataset: (input: EvalDatasetInput) =>
      ipcRenderer.invoke(EvalsChannel.CreateDataset, input),
    updateDataset: (input: EvalDatasetInput & { id: string }) =>
      ipcRenderer.invoke(EvalsChannel.UpdateDataset, input),
    deleteDataset: (id: string) =>
      ipcRenderer.invoke(EvalsChannel.DeleteDataset, id),
    listDatasetItems: (input: {
      datasetId: string;
      page?: number;
      perPage?: number;
      search?: string;
    }) => ipcRenderer.invoke(EvalsChannel.ListDatasetItems, input),
    addDatasetItems: (input: {
      datasetId: string;
      items: EvalDatasetItemInput[];
    }) => ipcRenderer.invoke(EvalsChannel.AddDatasetItems, input),
    updateDatasetItem: (input: {
      datasetId: string;
      itemId: string;
      item: Partial<EvalDatasetItemInput>;
    }) => ipcRenderer.invoke(EvalsChannel.UpdateDatasetItem, input),
    deleteDatasetItem: (input: {
      datasetId: string;
      itemId: string;
    }) => ipcRenderer.invoke(EvalsChannel.DeleteDatasetItem, input),
    importDataset: (input: {
      datasetId: string;
      format: 'csv' | 'jsonl';
      content: string;
    }) => ipcRenderer.invoke(EvalsChannel.ImportDataset, input),
    exportDataset: (input: {
      datasetId: string;
      format: 'csv' | 'jsonl';
    }) => ipcRenderer.invoke(EvalsChannel.ExportDataset, input),
    saveDatasetExport: (input: { filePath: string; content: string }) =>
      ipcRenderer.invoke(EvalsChannel.SaveDatasetExport, input),
    startExperiment: (input: EvalExperimentInput) =>
      ipcRenderer.invoke(EvalsChannel.StartExperiment, input),
    listExperiments: (input: {
      datasetId: string;
      page?: number;
      perPage?: number;
    }) => ipcRenderer.invoke(EvalsChannel.ListExperiments, input),
    getExperiment: (input: {
      datasetId: string;
      experimentId: string;
    }) => ipcRenderer.invoke(EvalsChannel.GetExperiment, input),
    compareExperiments: (input: {
      experimentIds: string[];
      baselineId?: string;
    }) => ipcRenderer.invoke(EvalsChannel.CompareExperiments, input),
    listScorers: () => ipcRenderer.invoke(EvalsChannel.ListScorers),
    saveScorer: (input: EvalScorerInput) =>
      ipcRenderer.invoke(EvalsChannel.SaveScorer, input),
    deleteScorer: (id: string) =>
      ipcRenderer.invoke(EvalsChannel.DeleteScorer, id),
    testScorer: (input: EvalScorerTestInput) =>
      ipcRenderer.invoke(EvalsChannel.TestScorer, input),
    scoreThread: (input: EvalThreadScoreInput) =>
      ipcRenderer.invoke(EvalsChannel.ScoreThread, input),
    listThreadScores: (input: {
      threadId: string;
      page?: number;
      perPage?: number;
    }) => ipcRenderer.invoke(EvalsChannel.ListThreadScores, input),
  },
  knowledgeBase: {
    create: (data: CreateKnowledgeBase): Promise<KnowledgeBase> =>
      ipcRenderer.invoke(KnowledgeBaseChannel.Create, data),
    update: (id: string, data: UpdateKnowledgeBase): Promise<KnowledgeBase> =>
      ipcRenderer.invoke(KnowledgeBaseChannel.Update, id, data),
    delete: (id: string) => ipcRenderer.invoke(KnowledgeBaseChannel.Delete, id),
    get: (id: string) => ipcRenderer.invoke(KnowledgeBaseChannel.Get, id),
    getList: () => ipcRenderer.invoke(KnowledgeBaseChannel.GetList),
    exportSQLite: (
      id: string,
      targetPath: string,
      exportKbId?: string,
    ): Promise<string> =>
      ipcRenderer.invoke(
        KnowledgeBaseChannel.ExportSQLite,
        id,
        targetPath,
        exportKbId,
      ),
    inspectSQLite: (sourcePath: string): Promise<KnowledgeBaseSQLiteInfo> =>
      ipcRenderer.invoke(KnowledgeBaseChannel.InspectSQLite, sourcePath),
    importSQLite: (
      sourcePath: string,
      mode: KnowledgeBaseSQLiteImportMode,
    ): Promise<KnowledgeBaseSQLiteInfo> =>
      ipcRenderer.invoke(KnowledgeBaseChannel.ImportSQLite, sourcePath, mode),
    importSource: (data: {
      kbId: string;
      source: any;
      type: KnowledgeBaseSourceType;
    }) => ipcRenderer.invoke(KnowledgeBaseChannel.ImportSource, data),
    getKnowledgeBaseItems: (
      id: string,
      params: PaginationParams,
    ): Promise<PaginationInfo<KnowledgeBaseItem>> =>
      ipcRenderer.invoke(
        KnowledgeBaseChannel.GetKnowledgeBaseItems,
        id,
        params,
      ),
    searchKnowledgeBase: (
      kbId: string,
      query: string,
      fileTpye: 'text' | 'image' = 'text',
      filter?: string,
      top_k: number = 10,
    ): Promise<SearchKnowledgeBaseResult> =>
      ipcRenderer.invoke(
        KnowledgeBaseChannel.SearchKnowledgeBase,
        kbId,
        query,
        fileTpye,
        filter,
        top_k,
      ),
    deleteKnowledgeBaseItem: (id: string) =>
      ipcRenderer.invoke(KnowledgeBaseChannel.DeleteKnowledgeBaseItem, id),
    updateKnowledgeBaseItem: (
      id: string,
      data: {
        name?: string;
        content?: string;
        source?: any;
        metadata?: any;
        extendData?: Record<string, any>;
      },
    ): Promise<KnowledgeBaseItem> =>
      ipcRenderer.invoke(
        KnowledgeBaseChannel.UpdateKnowledgeBaseItem,
        id,
        data,
      ),
  },
  tools: {
    deleteTool: (id: string) => ipcRenderer.invoke(ToolChannel.DeleteTool, id),
    saveMCPServer: (id: string | undefined, data: string) =>
      ipcRenderer.invoke(ToolChannel.SaveMCPServer, id, data),
    previewMCPBundle: (filePath: string): Promise<McpBundlePreview> =>
      ipcRenderer.invoke(ToolChannel.PreviewMCPBundle, filePath),
    installMCPBundle: (
      input: InstallMcpBundleInput,
    ): Promise<InstallMcpBundleResult> =>
      ipcRenderer.invoke(ToolChannel.InstallMCPBundle, input),
    getMcp: (id: string) => ipcRenderer.invoke(ToolChannel.GetMcp, id),
    getAvailableTools: (
      { filter, isActive, threadId }: {
        filter?: string;
        isActive?: boolean;
        threadId?: string;
      } = {
        isActive: true,
      },
    ): Promise<Record<ToolType, Tool[]>> =>
      ipcRenderer.invoke(ToolChannel.GetAvailableTools, {
        filter,
        isActive,
        threadId,
      }),
    getList: (filter?: { type: ToolType }) =>
      ipcRenderer.invoke(ToolChannel.GetList, filter),
    getTool: (id: string) => ipcRenderer.invoke(ToolChannel.GetTool, id),
    executeTool: (id: string, toolName: string, input: any) =>
      ipcRenderer.invoke(ToolChannel.ExecuteTool, id, toolName, input),
    abortTool: (id: string, toolName) =>
      ipcRenderer.invoke(ToolChannel.AbortTool, id, toolName),
    toggleToolActive: (id: string) =>
      ipcRenderer.invoke(ToolChannel.ToggleToolActive, id),
    updateToolConfig: (id: string, value: any) =>
      ipcRenderer.invoke(ToolChannel.UpdateToolConfig, id, value),
    reconnectMCP: (id: string) =>
      ipcRenderer.invoke(ToolChannel.ReconnectMCP, id),
    saveSkill: (id: string | undefined, data: any) =>
      ipcRenderer.invoke(ToolChannel.SaveSkill, id, data),
    importSkill: (data: { files: string[] }) =>
      ipcRenderer.invoke(ToolChannel.ImportSkill, data),
    importSkills: (data: {
      repo_or_url?: string;
      files?: string[];
      dirs?: string[];
      sourceSkillIds?: string[];
      path?: string;
      selectedSkills?: string[];
      installAllSkills?: boolean;
      replaceSkillIds?: string[];
      isActive?: boolean;
      group?: string | null;
      importMode?: 'skills' | 'project';
    }) => ipcRenderer.invoke(ToolChannel.ImportSkills, data),
    previewGitSkill: (data: {
      gitUrl: string;
      importMode?: 'skills' | 'project';
    }) => ipcRenderer.invoke(ToolChannel.PreviewGitSkill, data),
    searchSkills: (
      query: string,
      limit?: number,
    ): Promise<{
      success: boolean;
      skills: Array<{
        name: string;
        slug: string;
        source: string;
        installs: number;
      }>;
      error?: string;
    }> => ipcRenderer.invoke(ToolChannel.SearchSkills, query, limit),
  },
  localModel: {
    getList: (): Promise<Record<LocalModelType, LocalModelItem[]>> =>
      ipcRenderer.invoke(LocalModelChannel.GetList),
    downloadModel: (data: DownloadLocalModelInput): Promise<LocalModelItem> =>
      ipcRenderer.invoke(LocalModelChannel.DownloadModel, data),
    deleteModel: (modelId: string, type: string) =>
      ipcRenderer.invoke(LocalModelChannel.DeleteModel, modelId, type),
    setDefaultModel: (modelId: string) =>
      ipcRenderer.invoke(LocalModelChannel.SetDefaultModel, modelId),
  },
  agents: {
    importAgent: (content: string) =>
      ipcRenderer.invoke(AgentChannel.ImportAgent, content),
    getAgent: (id: string) => ipcRenderer.invoke(AgentChannel.GetAgent, id),
    getList: (): Promise<Agent[]> => ipcRenderer.invoke(AgentChannel.GetList),
    getAvailableAgents: (): Promise<Agent[]> =>
      ipcRenderer.invoke(AgentChannel.GetAvailableAgents),
    saveAgent: (agent: Agent) =>
      ipcRenderer.invoke(AgentChannel.SaveAgent, agent),
    deleteAgent: (id: string) =>
      ipcRenderer.invoke(AgentChannel.DeleteAgent, id),
    getAgentConfig: (id: string) =>
      ipcRenderer.invoke(AgentChannel.GetAgentConfig, id),
    getDefaultAgent: (): Promise<Agent> =>
      ipcRenderer.invoke(AgentChannel.GetDefaultAgent),
  },
  projects: {
    saveProject: (data: any) =>
      ipcRenderer.invoke(ProjectChannel.SaveProject, data),
    getProject: (id: string) =>
      ipcRenderer.invoke(ProjectChannel.GetProject, id),
    getList: ({ page, size }: { page: number; size: number }) =>
      ipcRenderer.invoke(ProjectChannel.GetList, { page, size }),
    deleteProject: (id: string) =>
      ipcRenderer.invoke(ProjectChannel.DeleteProject, id),
    createThread: (options?: any) =>
      ipcRenderer.invoke(ProjectChannel.CreateThread, options),
    deleteSkill: (projectId: string, skillId: string) =>
      ipcRenderer.invoke(ProjectChannel.DeleteSkill, projectId, skillId),
    openWith: (cwd: string, action: string) =>
      ipcRenderer.invoke(ProjectChannel.OpenWith, cwd, action),
    exportMessages: (
      input: ProjectChatExportInput,
    ): Promise<ProjectChatExportResult> =>
      ipcRenderer.invoke(ProjectChannel.ExportMessages, input),
    getTimeline: (input: {
      projectId: string;
      page?: number;
      size?: number;
    }): Promise<ProjectTimelinePage> =>
      ipcRenderer.invoke(ProjectChannel.GetTimeline, input),
    setTimelineEnabled: (projectId: string, enabled: boolean) =>
      ipcRenderer.invoke(ProjectChannel.SetTimelineEnabled, projectId, enabled),
  },
  taskQueue: {
    add: (options: AddTaskOptions): Promise<string> =>
      ipcRenderer.invoke(TaskQueueChannel.Add, options),
    pause: (taskId: string): Promise<void> =>
      ipcRenderer.invoke(TaskQueueChannel.Pause, taskId),
    resume: (taskId: string): Promise<void> =>
      ipcRenderer.invoke(TaskQueueChannel.Resume, taskId),
    cancel: (taskId: string): Promise<void> =>
      ipcRenderer.invoke(TaskQueueChannel.Cancel, taskId),
    remove: (taskId: string): Promise<void> =>
      ipcRenderer.invoke(TaskQueueChannel.Remove, taskId),
    getAll: (): Promise<BackgroundTask[]> =>
      ipcRenderer.invoke(TaskQueueChannel.GetAll),
    getByGroup: (groupId: string): Promise<BackgroundTask[]> =>
      ipcRenderer.invoke(TaskQueueChannel.GetByGroup, groupId),
    getGroupConfigs: (): Promise<TaskGroupConfig[]> =>
      ipcRenderer.invoke(TaskQueueChannel.GetGroupConfigs),
    setGroupConcurrency: (
      groupId: string,
      maxConcurrency: number,
    ): Promise<void> =>
      ipcRenderer.invoke(
        TaskQueueChannel.SetGroupConcurrency,
        groupId,
        maxConcurrency,
      ),
    clearCompleted: (): Promise<void> =>
      ipcRenderer.invoke(TaskQueueChannel.ClearCompleted),
  },
  browser: {
    state: (threadId: string): Promise<ThreadBrowserState> =>
      ipcRenderer.invoke(ThreadBrowserChannel.State, threadId),
    action: (input: ThreadBrowserAction): Promise<ThreadBrowserState> =>
      ipcRenderer.invoke(ThreadBrowserChannel.Action, input),
    present: (input: BrowserPresentation): Promise<void> =>
      ipcRenderer.invoke(ThreadBrowserChannel.Present, input),
  },
  instances: {
    getInstances: (): Promise<InstanceInfo[]> =>
      ipcRenderer.invoke(InstancesChannel.GetInstances),
    stopInstance: (id: string) =>
      ipcRenderer.invoke(InstancesChannel.StopInstance, id),
    getInstance: (id: string) =>
      ipcRenderer.invoke(InstancesChannel.GetInstance, id),
  },
  market: {
    getMarketData: (type: MarketDataType) =>
      ipcRenderer.invoke(MarketChannel.GetMarketData, type),
  },
  secrets: {
    getList: (): Promise<any[]> => ipcRenderer.invoke(SecretsChannel.GetList),
    create: (data: {
      key: string;
      value: string;
      description?: string;
      global?: boolean;
    }) => ipcRenderer.invoke(SecretsChannel.Create, data),
    update: (
      id: string,
      data: {
        key?: string;
        value?: string;
        description?: string;
        global?: boolean;
      },
    ) => ipcRenderer.invoke(SecretsChannel.Update, id, data),
    delete: (id: string) => ipcRenderer.invoke(SecretsChannel.Delete, id),
  },
  crons: {
    getList: (): Promise<any[]> => ipcRenderer.invoke(CronsChannel.GetList),
    get: (id: string): Promise<any> => ipcRenderer.invoke(CronsChannel.Get, id),
    create: (data: {
      name: string;
      prompt: string;
      cron: string;
      projectId?: string;
      description?: string;
      agentId?: string;
      isActive?: boolean;
      reuseThread?: boolean;
    }): Promise<any> => ipcRenderer.invoke(CronsChannel.Create, data),
    update: (
      id: string,
      data: {
        name?: string;
        prompt?: string;
        cron?: string;
        projectId?: string;
        description?: string;
        agentId?: string;
        isActive?: boolean;
        reuseThread?: boolean;
      },
    ): Promise<any> => ipcRenderer.invoke(CronsChannel.Update, id, data),
    delete: (id: string): Promise<void> =>
      ipcRenderer.invoke(CronsChannel.Delete, id),
    runNow: (
      id: string,
    ): Promise<{ started: boolean; alreadyRunning: boolean }> =>
      ipcRenderer.invoke(CronsChannel.RunNow, id),
  },
  requestLog: {
    getList: (
      params?: RequestLogListParams,
    ): Promise<RequestLogListResponse> =>
      ipcRenderer.invoke(RequestLogChannel.GetList, params),
    getDetail: (id: string): Promise<RequestLogItem | null> =>
      ipcRenderer.invoke(RequestLogChannel.GetDetail, id),
    clear: (): Promise<void> => ipcRenderer.invoke(RequestLogChannel.Clear),
    setEnabled: (enabled: boolean): Promise<boolean> =>
      ipcRenderer.invoke(RequestLogChannel.SetEnabled, enabled),
    getEnabled: (): Promise<boolean> =>
      ipcRenderer.invoke(RequestLogChannel.GetEnabled),
  },
  auth: {
    getState: (): Promise<AuthState> => ipcRenderer.invoke(AuthChannel.GetState),
    getSession: (): Promise<AuthSession | null> =>
      ipcRenderer.invoke(AuthChannel.GetSession),
    signIn: (input: AuthSignInInput): Promise<AuthSession> =>
      ipcRenderer.invoke(AuthChannel.SignIn, input),
    signOut: (): Promise<void> => ipcRenderer.invoke(AuthChannel.SignOut),
    updateProfile: (input: AuthUpdateProfileInput): Promise<AuthSession> =>
      ipcRenderer.invoke(AuthChannel.UpdateProfile, input),
  },
};

contextBridge.exposeInMainWorld('electron', electronHandler);

export type ElectronHandler = typeof electronHandler;
