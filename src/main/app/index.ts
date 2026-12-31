import type { WorkspaceEntryOperation } from '../../types/workspace-entry';
import { mutateWorkspaceEntry } from '../utils/workspace-entry';
import { threadBrowserManager } from '../browser/manager';
import { Repository } from 'typeorm';
import { BaseManager } from '../BaseManager';
import { Providers } from '@/entities/providers';
import {
  BrowserWindow,
  desktopCapturer,
  dialog,
  ipcMain,
  nativeTheme,
  OpenDialogOptions,
  OpenDialogReturnValue,
  powerSaveBlocker,
  ProxyConfig,
  SaveDialogOptions,
  SaveDialogReturnValue,
  screen,
  shell,
  webUtils,
  type IpcMainEvent,
  type NativeTheme,
} from 'electron';
import { dbManager } from '../db';
import { channel } from '../ipc/IpcController';
import { CreateProvider, Provider, ProviderType } from '@/types/provider';
import { AppChannel } from '@/types/ipc-channel';
import {
  AppInfo,
  AppProxy,
  PreventSleepInterval,
  RuntimeInfo,
  SaveSettingsInput,
  ScreenCaptureOptions,
  ScreenCaptureResult,
  ScreenSource,
  FloatingAssistantPart,
  FloatingAssistantState,
  FloatingAssistantSubmit,
  FloatingAssistantTarget,
  SetWindowModeInput,
  WindowModeState,
} from '@/types/app';
import { app } from 'electron';
import {
  getAssetPath,
  getDbPath,
  getDefaultModelPath,
  getRgPath,
  persistModelPathForUninstaller,
} from '../utils';
import { platform } from 'os';
import { setGlobalDispatcher } from 'undici';
import { isUrl } from '@/utils/is';
import { isAuthEnabled } from '../auth/config';
import { reloadModelsCatalog } from '../providers/models-catalog';
import fs from 'fs';
import {
  getSystemProxySettings,
  SystemProxySettings,
} from '../utils/systemProxy';
import { Settings } from '@/entities/settings';
import { getMainWindow } from '../main';
import { HttpsProxyAgent } from 'https-proxy-agent';
import {
  getUVRuntime,
  ensurePythonRuntimeEnvironment,
  scheduleCodeExecutionPackageCacheWarmup,
  runtimeManager,
  removeObsoleteAgentBrowserRuntime,
} from './runtime';
import { fstat } from 'fs';
import path from 'path';
import mastraManager from '../mastra';
import {
  DirectoryTreeNode,
  FileInfo,
  SearchInDirectoryParams,
  SearchInDirectoryResult,
  SearchResult,
} from '@/types/common';
import { execSync, spawn } from 'child_process';
import os from 'os';
import readline from 'readline';
import { filesize } from 'filesize';
import { Translations } from '@/entities/translations';
import crypto from 'crypto';
import sharp from 'sharp';
import { agentManager } from '../mastra/agents';
import { providersManager } from '../providers';
import { toolsManager } from '../tools';
import { ToolType } from '@/types/tool';
import { Translation } from '../tools/work/translation';
import { nanoid } from '@/utils/nanoid';
import { HookAgent, HookProxyAgent } from './hook-agent';
import {
  getTlsConnectOptions,
  isInsecureTlsEnabled,
  setInsecureTlsEnabled,
} from './insecure-tls';
import { acpManager } from './acp';
import { appLog, getLogFilePath } from './logger';
import { get } from 'core-js/core/dict';
import { isBinaryFile } from 'isbinaryfile';
import mime from 'mime';
import { DefaultAgent } from '../mastra/agents/default-agent';
import { CodeAgent } from '../mastra/agents/code-agent';
import { generate } from 'fast-glob/out/managers/tasks';
import {
  getActiveAssistantSoul,
  getAssistantSoulLibrary,
  resetAssistantSoul as resetAssistantSoulToDefault,
  saveAssistantSoul,
} from './assistant-soul';
import {
  AssistantSoulLibrary,
  normalizeAssistantSoul,
  SaveAssistantSoulInput,
} from '@/types/assistant-soul';
import { api } from '../api/ApiController';
import { buildHealthReport } from '../api/diagnostics';
import type { Request, Response } from 'express';
import { getCrashDumpDirectory } from './crash-reporter';
import { WindowModeController } from './window-mode';
import { FloatingAssistantWindow } from './floating-assistant-window';
import { SystemTray } from './system-tray';
import { writeWorkspaceTextFile } from '../utils/workspace-file';
import { getFeatureFlags, isPersonalityDisabled } from './feature-flags';
import { normalizeThemeConfig, saveThemeConfig } from './theme-background';
import { DefaultModelSettings, resolveDefaultModels } from './default-models';
import { initializeRuntimeDirectory } from './runtime-directory';
import { destroyPaddleOcrService } from '../utils/loaders/ocr-loader';
import {
  applyBrandingThemeBackgrounds,
  getBrandingLogoUrl,
  getThemeBackgroundLocks,
} from './branding';

// provider logo svg 内容缓存（getProviderLogo 用，避免重复读磁盘）
const providerLogoCache = new Map<string, string | null>();

const getAppName = (settings: Settings[]): string =>
  settings.find((x) => x.id === 'appName')?.value ||
  process.env.APP_NAME ||
  app.getName();

const getAppLanguage = (settings: Settings[]): string =>
  settings.find((x) => x.id === 'language')?.value ||
  app.getSystemLocale().toLowerCase() ||
  'en-us';

class AppManager extends BaseManager {
  systemTray: SystemTray;
  repository: Repository<Providers>;
  settingsRepository: Repository<Settings>;
  translationRepository: Repository<Translations>;
  appProxy: AppProxy;
  powerSaveBlockerId: number | null = null;
  powerSaveBlockerTimer: NodeJS.Timeout | null = null;
  readonly defaultPreventSleepInterval: PreventSleepInterval = '5m';
  defaultApiServerPort = 41100;
  defaultACPPort = 41101;
  private themeConfigSaveQueue: Promise<void> = Promise.resolve();
  private readonly defaultModelSettings = new DefaultModelSettings({
    read: async () =>
      (await this.settingsRepository.findOne({
        where: { id: 'defaultModel' },
      }))?.value,
    write: async (value) => {
      await this.settingsRepository.upsert(
        new Settings('defaultModel', value),
        ['id'],
      );
    },
  });

  private floatingAssistantState: FloatingAssistantState = {
    text: '',
    status: 'idle',
    loading: true,
  };

  private readonly floatingAssistantWindow = new FloatingAssistantWindow({
    getPreloadPath: () =>
      app.isPackaged
        ? path.join(__dirname, 'preload.js')
        : path.join(__dirname, '../../.erb/dll/preload.js'),
    onRequestRestore: () => {
      this.restoreFromFloatingAssistant().catch(() => undefined);
    },
  });

  private readonly windowModeController = new WindowModeController({
    getWindow: () => getMainWindow(),
    getWorkArea: (bounds) => screen.getDisplayMatching(bounds).workArea,
    persist: async (mode) => {
      await this.settingsRepository.upsert(new Settings('windowMode', mode), [
        'id',
      ]);
    },
    emit: (state) => {
      this.broadcastWindowMode(state);
    },
    onModeApplied: (mode) => {
      // The hidden main renderer still owns the live chat session.
      getMainWindow()?.webContents.setBackgroundThrottling(mode !== 'floating');
      if (mode === 'floating') {
        this.floatingAssistantWindow.show(getMainWindow()?.getBounds());
        return;
      }
      this.floatingAssistantWindow.hide();
      this.floatingAssistantState = { text: '', status: 'idle', loading: true };
      this.broadcastFloatingAssistantState();
    },
  });

  constructor() {
    super();
  }

  public async init() {
    this.translationRepository =
      dbManager.dataSource.getRepository(Translations);
    this.settingsRepository = dbManager.dataSource.getRepository(Settings);
    const settings = await this.settingsRepository.find();
    const runtimePath = settings.find(
      (setting) => setting.id === 'runtimePath',
    )?.value;
    const resolvedRuntimePath = initializeRuntimeDirectory(runtimePath);
    runtimeManager.restoreMigration(settings.find((setting) => setting.id === 'runtimeMigration')?.value);
    await removeObsoleteAgentBrowserRuntime(resolvedRuntimePath);
    if (!runtimePath) {
      await this.settingsRepository.upsert(
        new Settings('runtimePath', resolvedRuntimePath), ['id'],
      );
    }
    persistModelPathForUninstaller(
      settings.find((x) => x.id === 'modelPath')?.value ??
      getDefaultModelPath(),
    );
    this.windowModeController.initialize(
      settings.find((x) => x.id === 'windowMode')?.value,
    );
    this.systemTray = new SystemTray(
      getAppName(settings),
      getAppLanguage(settings),
      () => {
        this.restoreFromFloatingAssistant().catch((error) => {
          appLog.write('error', '[tray] Could not show main window', {
            message: String(error),
          });
        });
      },
    );
    nativeTheme.themeSource =
      settings.find((x) => x.id === 'theme')?.value ?? 'system';
    const insecureTlsSetting = settings.find((x) => x.id === 'insecureTls');
    setInsecureTlsEnabled(
      insecureTlsSetting
        ? Boolean(insecureTlsSetting.value?.enabled)
        : process.env.TLS_REJECT_UNAUTHORIZED === 'false',
    );
    const proxySetting = await this.settingsRepository.findOne({
      where: { id: 'proxy' },
    });
    this.appProxy = (proxySetting?.value || { mode: 'noproxy' }) as AppProxy;
    await this.setProxy(this.appProxy);


    await acpManager.init();

    this.updateModelsJson().catch((err) =>
      console.error('Failed to update models.json:', err),
    );
    this.getRuntimeInfo(true)
      .then(async (runtimeInfo) => {
        if (runtimeInfo.uv?.installed && runtimeInfo.uv.dir) {
          await ensurePythonRuntimeEnvironment(runtimeInfo.uv.dir);
          runtimeInfo.uv = await getUVRuntime(true);
        }
        scheduleCodeExecutionPackageCacheWarmup(runtimeInfo.uv);
      })
      .catch((err) => {
        appLog.write('error', '[runtime] initial status refresh failed', {
          message: err instanceof Error ? err.message : String(err),
        });
      });
  }

  public async startConfiguredServices(): Promise<void> {
    const acpInfo = await acpManager.getInfo();
    if (acpInfo.enabled) {
      await acpManager.start();
    }
  }

  private async updateModelsJson(): Promise<void> {
    const MODELS_API_URL = 'https://models.dev/api.json';
    const modelsJsonPath = getAssetPath('models.json');

    const res = await fetch(MODELS_API_URL, { redirect: 'follow' });
    if (!res.ok) {
      throw new Error(`Request failed: ${res.status} ${res.statusText}`);
    }
    const remoteData = (await res.json()) as Record<string, any>;

    let localData: Record<string, any> = {};
    if (fs.existsSync(modelsJsonPath)) {
      localData = JSON.parse(fs.readFileSync(modelsJsonPath, 'utf-8'));
    }

    const merged = { ...localData, ...remoteData };

    fs.writeFileSync(modelsJsonPath, JSON.stringify(merged, null, 2));
    reloadModelsCatalog();
    console.log('Models JSON updated successfully');
  }

  public getMainWindow() {
    const windows = getMainWindow();
    return windows;
  }


  private getPreventSleepInterval(value?: unknown): PreventSleepInterval {
    if (
      value === '5m' ||
      value === '10m' ||
      value === '30m' ||
      value === '1h' ||
      value === 'never'
    ) {
      return value;
    }
    return this.defaultPreventSleepInterval;
  }

  private getChatRetryExtraMinutes(value?: unknown): number {
    const minutes = Number(value);
    if (!Number.isFinite(minutes) || minutes <= 0) {
      return 0;
    }
    return minutes;
  }

  private getPreventSleepIntervalMs(interval: PreventSleepInterval): number | null {
    switch (interval) {
      case '5m':
        return 5 * 60 * 1000;
      case '10m':
        return 10 * 60 * 1000;
      case '30m':
        return 30 * 60 * 1000;
      case '1h':
        return 60 * 60 * 1000;
      case 'never':
        return null;
      default:
        return 5 * 60 * 1000;
    }
  }

  @api({ method: 'get', path: '/api/health', raw: true })
  public getHealth(_req: Request, res: Response) {
    const report = buildHealthReport({
      version: app.getVersion(),
      server: mastraManager.httpServer,
      proxy: this.appProxy,
      insecureTls: isInsecureTlsEnabled(),
    });
    res.setHeader('Cache-Control', 'no-store');
    res.status(report.status === 'ok' ? 200 : 503).json(report);
  }

  @api({
    method: 'get',
    path: '/api/app/info',
  })
  @channel(AppChannel.GetInfo)
  public async getInfo(): Promise<AppInfo> {
    const settings = await this.settingsRepository.find();
    const modelPath =
      settings.find((x) => x.id === 'modelPath')?.value ??
      getDefaultModelPath();
    const apiServer = settings.find((x) => x.id === 'apiServer')?.value;
    const acp = await acpManager.getInfo();
    const savedDefaultModel = settings.find(
      (x) => x.id === 'defaultModel',
    )?.value;
    const defaultModel = resolveDefaultModels(savedDefaultModel);
    const defaultAgent = settings.find((x) => x.id === 'defaultAgent')?.value || process.env.DEFAULT_AGENT || CodeAgent.agentName;
    const defaultThink = settings.find((x) => x.id === 'defaultThink')?.value || process.env.THINK || 'medium';
    const assistantSoul = isPersonalityDisabled()
      ? normalizeAssistantSoul()
      : await getActiveAssistantSoul(
        settings.find((x) => x.id === 'assistantSoul')?.value,
      );
    const preventSleepInterval = this.getPreventSleepInterval(
      settings.find((x) => x.id === 'preventSleepInterval')?.value,
    );
    const chatRetryExtraMinutes = this.getChatRetryExtraMinutes(
      settings.find((x) => x.id === 'chatRetryExtraMinutes')?.value,
    );
    const theme = process.env.THEME || nativeTheme.themeSource;
    const themeConfig = applyBrandingThemeBackgrounds(
      normalizeThemeConfig(
        settings.find((x) => x.id === 'themeConfig')?.value,
        app.getPath('userData'),
      ),
    );

    return {
      name: getAppName(settings),
      appPath: app.getAppPath(),
      homePath: app.getPath('home'),
      modelPath: modelPath,
      appData: app.getPath('appData'),
      userData: app.getPath('userData'),
      dataPath: getDbPath(),
      crashDumpPath: getCrashDumpDirectory(),
      version: app.getVersion(),
      platform: platform(),
      resourcesPath: process.resourcesPath,
      cwd: process.cwd(),
      execPath: process.execPath,
      type: process.type,
      systemVersion: process.getSystemVersion(),
      isPackaged: app.isPackaged,
      theme,
      themeConfig,
      themeBackgroundLocks: getThemeBackgroundLocks(),
      featureFlags: getFeatureFlags(),
      authEnabled: isAuthEnabled(),
      logo: getBrandingLogoUrl(),
      language: getAppLanguage(settings),
      demoMode: settings.find((x) => x.id === 'demoMode')?.value === true,
      shouldUseDarkColors: nativeTheme.shouldUseDarkColors,
      defaultModel: defaultModel,
      defaultAgent: defaultAgent,
      defaultThink: defaultThink,
      proxy:
        this.appProxy ||
        ({
          mode: 'noproxy',
        } as AppProxy),
      apiServer: {
        status: mastraManager.httpServer?.listening ? 'running' : 'stopped',
        enabled: apiServer?.enabled !== undefined ? apiServer.enabled : (process.env.API_SERVER_ENABLED === 'true' ? true : false),
        port: apiServer?.port ?? this.defaultApiServerPort,
      },
      acp,
      preventSleepInterval,
      chatRetryExtraMinutes,
      assistantSoul,
      windowMode: this.windowModeController.getState(),
      insecureTls: isInsecureTlsEnabled(),
    };
  }

  @api({
    method: 'get',
    path: '/api/app/default-models',
    args: () => [],
  })
  public async getDefaultModels(): Promise<AppInfo['defaultModel']> {
    return this.defaultModelSettings.list();
  }

  @api({ method: 'post', path: '/api/app/default-models' })
  public async setDefaultModels(
    patch: Partial<AppInfo['defaultModel']>,
  ): Promise<AppInfo['defaultModel']> {
    return this.defaultModelSettings.set(patch);
  }

  public getInitialWindowSize() {
    return this.windowModeController.getInitialWindowSize();
  }

  public getInitialWindowMinimumWidth() {
    return this.windowModeController.getInitialMinimumWidth();
  }

  public getWindowModeState(): WindowModeState {
    return this.windowModeController.getState();
  }

  public showFloatingAssistantWindow() {
    if (this.windowModeController.getState().current === 'floating') {
      this.floatingAssistantWindow.show(getMainWindow()?.getBounds());
    }
  }

  public closeFloatingAssistantWindow() {
    this.floatingAssistantWindow.close();
  }

  private broadcastWindowMode(state: WindowModeState) {
    getMainWindow()?.webContents.send(AppChannel.WindowModeChanged, state);
    this.floatingAssistantWindow.send(AppChannel.WindowModeChanged, state);
  }

  private broadcastFloatingAssistantState() {
    this.floatingAssistantWindow.send(
      AppChannel.FloatingAssistantStateChanged,
      this.floatingAssistantState,
    );
  }

  @channel(AppChannel.SetWindowMode)
  public async setWindowMode(
    input: SetWindowModeInput,
  ): Promise<WindowModeState> {
    return this.windowModeController.setMode(input);
  }

  @channel(AppChannel.GetFloatingAssistantState)
  public async getFloatingAssistantState(): Promise<FloatingAssistantState> {
    return this.floatingAssistantState;
  }

  @channel(AppChannel.MoveFloatingAssistant, { mode: 'on' })
  public moveFloatingAssistant(event: IpcMainEvent, x: number, y: number) {
    if (
      event.sender ===
      this.floatingAssistantWindow.getBrowserWindow()?.webContents
    ) {
      this.floatingAssistantWindow.move(x, y);
    }
  }

  @channel(AppChannel.PublishFloatingAssistantState)
  public async publishFloatingAssistantState(
    state: FloatingAssistantState,
  ): Promise<void> {
    if (this.windowModeController.getState().current !== 'floating') return;
    this.floatingAssistantState = {
      threadId: state?.threadId,
      projectId: state?.projectId,
      loading: state?.loading,
      workspace: state?.workspace,
      tools:
        state?.status === 'streaming' && Array.isArray(state.tools)
          ? state.tools.flatMap((tool) => {
              if (!tool || typeof tool !== 'object') return [];
              const name =
                typeof tool.name === 'string' ? tool.name.trim() : '';
              if (!name) return [];
              const description =
                typeof tool.description === 'string'
                  ? tool.description.trim() || undefined
                  : undefined;
              return [description ? { name, description } : { name }];
            })
          : undefined,
      text: typeof state?.text === 'string' ? state.text : '',
      status:
        state?.status === 'streaming' ||
        state?.status === 'submitted' ||
        state?.status === 'error'
          ? state.status
          : 'idle',
    };
    this.broadcastFloatingAssistantState();
  }

  @channel(AppChannel.RestoreFromFloatingAssistant)
  public async restoreFromFloatingAssistant(): Promise<WindowModeState> {
    const state = await this.windowModeController.restoreFromFloating();
    const mainWindow = getMainWindow();
    if (mainWindow) {
      if (mainWindow.isMinimized()) {
        mainWindow.restore();
      }
      mainWindow.show();
      mainWindow.focus();
    }
    return state;
  }

  @channel(AppChannel.SubmitFloatingAssistantMessage)
  public async submitFloatingAssistantMessage(
    parts: FloatingAssistantPart[],
    target: FloatingAssistantTarget,
  ): Promise<{ ok: boolean; error?: string }> {
    if (this.windowModeController.getState().current !== 'floating') {
      return { ok: false, error: 'Floating assistant is inactive' };
    }
    const current = this.floatingAssistantState;
    if (
      !target ||
      current.loading ||
      current.threadId !== target.threadId ||
      current.projectId !== target.projectId
    ) {
      return { ok: false, error: 'Chat changed. Please retry.' };
    }
    if (
      !Array.isArray(parts) ||
      parts.some((part) =>
        part?.type === 'text'
          ? typeof part.text !== 'string'
          : part?.type !== 'file' ||
            typeof part.url !== 'string' ||
            !part.url ||
            typeof part.mediaType !== 'string',
      )
    ) {
      return { ok: false, error: 'Invalid message' };
    }
    if (!parts.some((part) => part.type === 'file' || part.text.trim())) {
      return { ok: false, error: 'empty' };
    }

    const mainWindow = getMainWindow();
    if (!mainWindow || mainWindow.isDestroyed()) {
      return { ok: false, error: 'Main window is unavailable' };
    }

    const requestId = nanoid();
    return new Promise((resolve) => {
      let timeout: ReturnType<typeof setTimeout>;
      const handleResult = (
        event: IpcMainEvent,
        result: { requestId?: string; ok?: boolean; error?: string },
      ) => {
        if (
          result?.requestId !== requestId ||
          event.sender !== mainWindow.webContents
        ) {
          return;
        }
        clearTimeout(timeout);
        ipcMain.removeListener(
          AppChannel.FloatingAssistantSubmitResult,
          handleResult,
        );
        resolve({
          ok: Boolean(result.ok),
          error: result.error,
        });
      };

      timeout = setTimeout(() => {
        ipcMain.removeListener(
          AppChannel.FloatingAssistantSubmitResult,
          handleResult,
        );
        resolve({ ok: false, error: 'Timed out sending the message' });
      }, 8000);
      ipcMain.on(AppChannel.FloatingAssistantSubmitResult, handleResult);
      mainWindow.webContents.send(AppChannel.FloatingAssistantSubmit, {
        requestId,
        target,
        parts,
      } satisfies FloatingAssistantSubmit);
    });
  }

  @channel(AppChannel.StopFloatingAssistant)
  public async stopFloatingAssistant(
    target: FloatingAssistantTarget,
  ): Promise<{ ok: boolean; error?: string }> {
    if (this.windowModeController.getState().current !== 'floating') {
      return { ok: false, error: 'Floating assistant is inactive' };
    }
    const current = this.floatingAssistantState;
    if (
      !target?.threadId ||
      current.loading ||
      current.threadId !== target.threadId ||
      current.projectId !== target.projectId
    ) {
      return { ok: false, error: 'Chat changed. Please retry.' };
    }
    const mainWindow = getMainWindow();
    if (!mainWindow || mainWindow.isDestroyed()) {
      return { ok: false, error: 'Main window is unavailable' };
    }
    mainWindow.webContents.send(AppChannel.FloatingAssistantStop, target);
    return { ok: true };
  }

  private ensurePreventSleepStarted() {
    if (
      this.powerSaveBlockerId === null ||
      !powerSaveBlocker.isStarted(this.powerSaveBlockerId)
    ) {
      this.powerSaveBlockerId = powerSaveBlocker.start('prevent-app-suspension');
    }
  }

  private stopPreventSleep() {
    if (this.powerSaveBlockerTimer) {
      clearTimeout(this.powerSaveBlockerTimer);
      this.powerSaveBlockerTimer = null;
    }

    if (
      this.powerSaveBlockerId !== null &&
      powerSaveBlocker.isStarted(this.powerSaveBlockerId)
    ) {
      powerSaveBlocker.stop(this.powerSaveBlockerId);
    }
    this.powerSaveBlockerId = null;
  }

  @channel(AppChannel.RefreshPreventSleep)
  public async refreshPreventSleep(): Promise<void> {
    const setting = await this.settingsRepository.findOne({
      where: { id: 'preventSleepInterval' },
    });
    const interval = this.getPreventSleepInterval(setting?.value);
    const durationMs = this.getPreventSleepIntervalMs(interval);

    this.ensurePreventSleepStarted();

    if (this.powerSaveBlockerTimer) {
      clearTimeout(this.powerSaveBlockerTimer);
      this.powerSaveBlockerTimer = null;
    }

    if (durationMs === null) {
      return;
    }

    this.powerSaveBlockerTimer = setTimeout(() => {
      this.stopPreventSleep();
    }, durationMs);
  }

  @channel(AppChannel.Toast)
  public async toast(
    title: string,
    options?: { type?: 'success' | 'error'; icon?: string },
  ): Promise<void> {
    this.getMainWindow()?.webContents.send(AppChannel.Toast, title, options);
  }

  public async sendEvent(channel: string, data: any): Promise<void> {
    this.getMainWindow()?.webContents.send(channel, data);
  }

  @channel(AppChannel.OpenPath)
  public async openPath(path: string): Promise<void> {
    if (fs.existsSync(path)) {
      if (fs.statSync(path).isFile()) {
        await shell.showItemInFolder(path);
      } else {
        await shell.openPath(path);
      }
    } else {
      this.toast('The path does not exist', { type: 'error' });
    }
  }

  @channel(AppChannel.OpenLogFile)
  public async openLogFile(): Promise<void> {
    const logFilePath = getLogFilePath();
    if (fs.existsSync(logFilePath)) {
      await shell.showItemInFolder(logFilePath);
      return;
    }

    const logDirectory = path.dirname(logFilePath);
    fs.mkdirSync(logDirectory, { recursive: true });
    await shell.openPath(logDirectory);
  }

  @channel(AppChannel.GetProviderLogo)
  public async getProviderLogo(provider: string): Promise<string | null> {
    // provider id 仅允许安全字符，防止路径穿越
    if (!provider || !/^[a-zA-Z0-9._-]+$/.test(provider)) {
      return null;
    }
    if (providerLogoCache.has(provider)) {
      return providerLogoCache.get(provider)!;
    }
    const readSvg = (name: string): string | null => {
      const filePath = getAssetPath('model-logos', `${name}.svg`);
      if (fs.existsSync(filePath)) {
        return fs.readFileSync(filePath, 'utf-8');
      }
      return fs.readFileSync(getAssetPath('model-logos', `logo.svg`), 'utf-8');
    };
    // 本地 svg 文件为连字符命名，兼容下划线形式的 provider id（如 azure_openai）
    const svg =
      readSvg(provider) ?? readSvg(provider.replace(/_/g, '-')) ?? null;
    providerLogoCache.set(provider, svg);
    return svg;
  }

  @channel(AppChannel.GetEntityIcon)
  public async getEntityIcon(
    kind: 'agents' | 'skills',
    name: string,
  ): Promise<string | null> {
    if (kind !== 'agents' && kind !== 'skills') return null;
    // name 来自 agent/skill id，禁止路径分隔符防止路径穿越
    if (!name || /[\\/\0]/.test(name) || name === '.' || name === '..') {
      return null;
    }
    try {
      const data = await fs.promises.readFile(
        getAssetPath('icons', kind, `${name}.jpg`),
      );
      return `data:image/jpeg;base64,${data.toString('base64')}`;
    } catch {
      return null;
    }
  }

  @channel(AppChannel.GetFileInfo)
  public async getFileInfo(_path: string): Promise<FileInfo> {
    const isExist = fs.existsSync(_path);
    let isFile;
    let name;
    let ext;
    let size;
    let sizeStr;
    if (isExist) {
      isFile = fs.statSync(_path).isFile();
      name = path.basename(_path);
      ext = path.extname(_path).toLowerCase();
      if (isFile) {
        size = fs.statSync(_path).size;
        sizeStr = filesize(size);
      }
    }

    return {
      mimeType: mime.lookup(_path),
      path: _path,
      isExist,
      isFile,
      name,
      ext,
      size,
      sizeStr,
    };
  }

  @channel(AppChannel.ReadFileContent)
  public async readFileContent(
    filePath: string,
    options?: { limit?: number },
  ): Promise<{
    content?: string;
    truncated: boolean;
    size: number;
    mimeType: string | false;
    isBinary: boolean;
  }> {
    const limit = options?.limit || 100000; // 默认限制 100KB

    if (!fs.existsSync(filePath)) {
      throw new Error('File not found');
    }

    const stat = fs.statSync(filePath);
    if (!stat.isFile()) {
      throw new Error('Not a file');
    }
    const mimeType = mime.lookup(filePath);
    const size = stat.size;
    if (await isBinaryFile(filePath)) {
      return {
        content: undefined,
        truncated: false,
        size,
        mimeType,
        isBinary: true,
      };
    }


    // 检查文件大小

    const truncated = size > limit;

    // 读取文件内容（限制大小）
    const buffer = Buffer.alloc(Math.min(size, limit));
    const fd = fs.openSync(filePath, 'r');
    fs.readSync(fd, buffer, 0, buffer.length, 0);
    fs.closeSync(fd);

    const content = buffer.toString('utf-8');

    return {
      content,
      truncated,
      size,
      mimeType,
      isBinary: false,
    };
  }

  @channel(AppChannel.WriteFileContent)
  public async writeFileContent(
    filePath: string,
    content: string,
    workspace: string,
  ): Promise<{ size: number; modifiedAt: number }> {
    return writeWorkspaceTextFile(workspace, filePath, content);
  }

  @channel(AppChannel.MutateWorkspaceEntry)
  public async mutateWorkspaceEntry(
    operation: WorkspaceEntryOperation,
  ): Promise<{ path: string }> {
    return mutateWorkspaceEntry(operation, (target) => shell.trashItem(target));
  }

  @channel(AppChannel.GetDirectoryTree)
  public async getDirectoryTree(dirPath: string): Promise<DirectoryTreeNode> {
    // 只获取一层目录结构（懒加载）
    return this.getDirectoryChildren(dirPath);
  }

  // 获取指定目录的直接子项（不递归）
  private async getDirectoryChildren(
    dirPath: string,
  ): Promise<DirectoryTreeNode> {
    const IGNORED_ENTRIES = [
      'node_modules',
      '.git',
      '.DS_Store',
      '__pycache__',
      '.venv',
      'venv',
      '.idea',
      '.vscode',
      '.next',
      '.cache',
    ];

    if (!fs.existsSync(dirPath)) {
      return {
        name: path.basename(dirPath),
        path: dirPath,
        isDirectory: true,
        children: [],
      };
    }

    const stat = await fs.promises.stat(dirPath);
    const node: DirectoryTreeNode = {
      name: path.basename(dirPath),
      path: dirPath,
      isDirectory: stat.isDirectory(),
    };

    if (!stat.isDirectory()) {
      return node;
    }

    try {
      const entries = await fs.promises.readdir(dirPath, {
        withFileTypes: true,
      });
      const children: DirectoryTreeNode[] = [];

      for (const entry of entries) {
        // 跳过被忽略的目录和隐藏文件（以.开头的，除了一些特殊的）
        if (IGNORED_ENTRIES.includes(entry.name)) {
          continue;
        }

        const childPath = path.join(dirPath, entry.name);
        const isDir = entry.isDirectory();

        const childNode: DirectoryTreeNode = {
          name: entry.name,
          path: childPath,
          isDirectory: isDir,
        };

        // 如果是目录，检查是否有子项（用于显示展开箭头）
        if (isDir) {
          try {
            const subEntries = await fs.promises.readdir(childPath);
            const hasChildren = subEntries.some(
              (e) => !IGNORED_ENTRIES.includes(e),
            );
            // 用空数组表示有子项但未加载，用 undefined 表示无子项
            childNode.children = hasChildren ? [] : undefined;
          } catch {
            childNode.children = undefined;
          }
        }

        children.push(childNode);
      }

      // 排序：目录在前，文件在后，同类按名称排序
      children.sort((a, b) => {
        if (a.isDirectory && !b.isDirectory) return -1;
        if (!a.isDirectory && b.isDirectory) return 1;
        return a.name.localeCompare(b.name);
      });

      node.children = children;
    } catch {
      node.children = [];
    }

    return node;
  }

  @channel(AppChannel.GetDirectoryChildren)
  public async loadDirectoryChildren(
    dirPath: string,
  ): Promise<DirectoryTreeNode[]> {
    const result = await this.getDirectoryChildren(dirPath);
    return result.children || [];
  }

  @channel(AppChannel.SearchInDirectory)
  public async searchInDirectory(
    params: SearchInDirectoryParams,
  ): Promise<SearchInDirectoryResult> {
    const { pattern, directory, caseSensitive = false, limit = 100 } = params;

    if (!pattern || !directory) {
      return { results: [], total: 0, truncated: false };
    }

    if (!fs.existsSync(directory)) {
      return { results: [], total: 0, truncated: false };
    }

    const allResults: SearchResult[] = [];
    let totalCount = 0;

    // 1. 搜索文件名和文件夹名
    const fileResults = await this.searchFileNames(
      pattern,
      directory,
      caseSensitive,
    );
    allResults.push(...fileResults);
    totalCount += fileResults.length;

    // 2. 搜索文件内容
    const contentResults = await this.searchFileContent(
      pattern,
      directory,
      caseSensitive,
      limit - allResults.length,
    );
    allResults.push(...contentResults.results);
    totalCount += contentResults.total;

    const truncated = allResults.length > limit || contentResults.truncated;
    const finalResults = allResults.slice(0, limit);

    return { results: finalResults, total: totalCount, truncated };
  }

  private async searchFileNames(
    pattern: string,
    directory: string,
    caseSensitive: boolean,
  ): Promise<SearchResult[]> {
    return new Promise((resolve) => {
      const args: string[] = [
        '--files',
        '--hidden',
        '--glob',
        '!node_modules/**',
        '--glob',
        '!.git/**',
        directory,
      ];

      const child = spawn(getRgPath(), args, {
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      const results: SearchResult[] = [];

      const rl = readline.createInterface({
        input: child.stdout,
        crlfDelay: Infinity,
      });

      const patternLower = pattern.toLowerCase();
      const regex = caseSensitive
        ? new RegExp(pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
        : new RegExp(pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');

      rl.on('line', (filePath) => {
        const relativePath = filePath.replace(directory, '').replace(/^\//, '');
        const parts = relativePath.split('/');
        const fileName = parts.pop() || '';
        const folderPath = parts.join('/');

        // 检查文件名是否匹配
        if (regex.test(fileName)) {
          results.push({
            type: 'filename',
            file: filePath,
            line: 0,
            column: 0,
            match: fileName,
            context: fileName,
          });
        }

        // 检查文件夹名是否匹配（只检查最后一个文件夹）
        if (parts.length > 0) {
          const lastFolder = parts[parts.length - 1];
          if (
            regex.test(lastFolder) &&
            !results.some(
              (r) =>
                r.type === 'folder' &&
                r.file === path.join(directory, folderPath),
            )
          ) {
            results.push({
              type: 'folder',
              file: path.join(directory, folderPath),
              line: 0,
              column: 0,
              match: lastFolder,
              context: folderPath,
            });
          }
        }
      });

      rl.on('close', () => {
        // 去重文件夹结果
        const seen = new Set<string>();
        const uniqueResults = results.filter((r) => {
          const key = `${r.type}:${r.file}`;
          if (seen.has(key)) return false;
          seen.add(key);
          return true;
        });
        resolve(uniqueResults);
      });

      child.on('error', () => {
        resolve([]);
      });

      setTimeout(() => {
        child.kill('SIGTERM');
        rl.close();
      }, 5000);
    });
  }

  private async searchFileContent(
    pattern: string,
    directory: string,
    caseSensitive: boolean,
    limit: number,
  ): Promise<{ results: SearchResult[]; total: number; truncated: boolean }> {
    if (limit <= 0) {
      return { results: [], total: 0, truncated: false };
    }

    const args: string[] = [
      '--json',
      '--hidden',
      '--glob',
      '!node_modules/**',
      '--glob',
      '!.git/**',
      '--glob',
      '!*.lock',
      '--glob',
      '!package-lock.json',
    ];

    if (!caseSensitive) {
      args.push('-i');
    }

    args.push('-e', pattern, directory.replaceAll('\\', '/'));

    return new Promise((resolve) => {
      const child = spawn(getRgPath(), args, {
        stdio: ['ignore', 'pipe', 'pipe'],
      });

      const results: SearchResult[] = [];
      let total = 0;
      let truncated = false;

      const rl = readline.createInterface({
        input: child.stdout,
        crlfDelay: Infinity,
      });

      rl.on('line', (line) => {
        try {
          const json = JSON.parse(line);
          if (json.type === 'match') {
            total++;
            if (results.length < limit) {
              const data = json.data;
              const submatches = data.submatches || [];
              const match = submatches[0]?.match?.text || '';
              results.push({
                type: 'content',
                file: data.path?.text || '',
                line: data.line_number || 0,
                column: submatches[0]?.start || 0,
                match,
                context: data.lines?.text?.trim() || '',
              });
            } else {
              truncated = true;
            }
          }
        } catch {
          // Ignore invalid JSON lines
        }
      });

      rl.on('close', () => {
        resolve({ results, total, truncated });
      });

      child.on('error', () => {
        resolve({ results: [], total: 0, truncated: false });
      });

      setTimeout(() => {
        child.kill('SIGTERM');
        rl.close();
      }, 10000);
    });
  }

  @channel(AppChannel.SetTheme)
  public async setTheme(theme: string): Promise<void> {
    if (['light', 'dark', 'system'].includes(theme)) {
      nativeTheme.themeSource = theme as NativeTheme['themeSource'];
      const data = new Settings('theme', theme);
      await this.settingsRepository.upsert(data, ['id']);
    }
  }

  public async getProxy(): Promise<string | undefined> {
    if (this.appProxy.host && this.appProxy.port) {
      return `${this.appProxy.host}:${this.appProxy.port}`;
    }
    return undefined;
  }

  @channel(AppChannel.SetProxy)
  public async setProxy(data: AppProxy): Promise<void> {
    let proxyConfig: ProxyConfig;
    if (data.mode === 'system') {
      const systemProxy = await getSystemProxySettings();
      proxyConfig = { mode: 'system' };
      setGlobalDispatcher(
        systemProxy.proxyEnable
          ? new HookProxyAgent({
            uri: systemProxy.proxyServer,
            connect: getTlsConnectOptions(),
          })
          : new HookAgent({
            connect: getTlsConnectOptions(),
          }),
      );
      if (systemProxy.proxyEnable) {
        const url = new URL(systemProxy.proxyServer);
        this.appProxy = {
          mode: 'system',
          host: url.hostname,
          port: parseInt(url.port),
        };
      } else {
        this.appProxy = {
          mode: 'system',
        };
      }

      const settingData = new Settings('proxy', { mode: 'system' });
      await this.settingsRepository.upsert(settingData, ['id']);
    } else if (data.mode == 'custom') {
      const proxy = data.host + ':' + data.port;
      proxyConfig = { proxyRules: proxy };
      if (!(proxy.startsWith('http://') || proxy.startsWith('https://'))) {
        proxyConfig.proxyRules = 'http://' + proxy;
      } else {
        proxyConfig.proxyRules = proxy;
      }

      const settingData = new Settings('proxy', { mode: 'custom' });
      await this.settingsRepository.upsert(settingData, ['id']);
      this.appProxy = {
        mode: 'custom',
      };

      try {
        const url = new URL(proxyConfig.proxyRules);
        setGlobalDispatcher(
          new HookProxyAgent({
            uri: proxyConfig.proxyRules,
            connect: getTlsConnectOptions(),
          }),
        );
        this.appProxy = {
          mode: 'custom',
          host: url.hostname,
          port: parseInt(url.port),
        };
        settingData.value = {
          mode: 'custom',
          host: data.host,
          port: data.port,
        };
        await this.settingsRepository.upsert(settingData, ['id']);
      } catch { }
    } else if (data.mode == 'noproxy') {
      proxyConfig = {};
      setGlobalDispatcher(new HookAgent({
        connect: getTlsConnectOptions(),
      }));
      this.appProxy = { mode: 'noproxy' };
      const settingData = new Settings('proxy', { mode: 'noproxy' });
      await this.settingsRepository.upsert(settingData, ['id']);
    }
    await threadBrowserManager.setProxy(proxyConfig || {});
  }

  @channel(AppChannel.SetLanguage)
  public async setLanguage(language: string): Promise<void> {
    const data = new Settings('language', language);
    await this.settingsRepository.upsert(data, ['id']);
    this.systemTray.setLanguage(language);
  }

  @channel(AppChannel.ShowOpenDialog)
  public async showOpenDialog(
    options: OpenDialogOptions,
  ): Promise<OpenDialogReturnValue> {
    return await dialog.showOpenDialog(this.getMainWindow(), options);
  }

  @channel(AppChannel.ShowSaveDialog)
  public async showSaveDialog(
    options: SaveDialogOptions,
  ): Promise<SaveDialogReturnValue> {
    return await dialog.showSaveDialog(this.getMainWindow(), options);
  }

  private async saveThemeConfigSetting(
    settings: SaveSettingsInput,
  ): Promise<void> {
    const userDataPath = app.getPath('userData');
    const previousSetting = await this.settingsRepository.findOne({
      where: { id: 'themeConfig' },
    });
    const previousThemeConfig = normalizeThemeConfig(
      previousSetting?.value,
      userDataPath,
    );
    await saveThemeConfig({
      value: settings.value,
      sourcePaths: settings.themeBackgroundSourcePaths,
      previousConfig: previousThemeConfig,
      userDataPath,
      persist: async (themeConfig) => {
        await this.settingsRepository.upsert(
          new Settings('themeConfig', themeConfig),
          ['id'],
        );
      },
      onCleanupError: (error) => {
        console.warn('Failed to clean unused theme backgrounds', error);
      },
    });
  }

  @channel(AppChannel.SaveSettings)
  public async saveSettings(settings: SaveSettingsInput): Promise<void> {
    if (settings.id === 'runtimePath') {
      await this.setRuntimeDirectory(settings.value);
      return;
    }
    if (settings.id === 'themeConfig') {
      const save = this.themeConfigSaveQueue.then(() =>
        this.saveThemeConfigSetting(settings),
      );
      this.themeConfigSaveQueue = save.catch(() => undefined);
      await save;
      return;
    }

    if (settings.themeBackgroundSourcePaths !== undefined) {
      throw new Error(
        'Theme background source paths require the themeConfig setting.',
      );
    }
    if (settings.id === 'defaultModel') {
      await this.defaultModelSettings.replace(settings.value);
      return;
    }
    await this.settingsRepository.upsert(
      new Settings(settings.id, settings.value),
      ['id'],
    );
    if (settings.id === 'modelPath' && typeof settings.value === 'string') {
      persistModelPathForUninstaller(settings.value);
    }
  }

  @channel(AppChannel.GetAssistantSoulLibrary)
  public async getAssistantSoulLibrary(): Promise<AssistantSoulLibrary> {
    const settings = await this.settingsRepository.findOne({
      where: { id: 'assistantSoul' },
    });
    return getAssistantSoulLibrary(true, settings?.value);
  }

  @channel(AppChannel.SaveAssistantSoul)
  public async saveAssistantSoul(
    input: SaveAssistantSoulInput,
  ): Promise<AssistantSoulLibrary> {
    let library = await saveAssistantSoul(input);
    const activeAssistant = library.assistants.find(
      (assistant) => assistant.id === library.activeId,
    );
    const nextSettings = normalizeAssistantSoul({
      enabled: library.enabled,
      presetId: library.enabled ? library.activeId : undefined,
      content: library.enabled ? activeAssistant?.content : '',
    });

    await this.settingsRepository.upsert(
      new Settings('assistantSoul', nextSettings),
      ['id'],
    );
    library = await getAssistantSoulLibrary(true, nextSettings);
    return library;
  }

  @channel(AppChannel.ResetAssistantSoul)
  public async resetAssistantSoul(id: string): Promise<AssistantSoulLibrary> {
    const settings = await this.settingsRepository.findOne({
      where: { id: 'assistantSoul' },
    });
    let library = await resetAssistantSoulToDefault(id, settings?.value);
    const activeAssistant = library.assistants.find(
      (assistant) => assistant.id === library.activeId,
    );
    const nextSettings = normalizeAssistantSoul({
      enabled: library.enabled,
      presetId: library.enabled ? library.activeId : undefined,
      content: library.enabled ? activeAssistant?.content : '',
    });

    await this.settingsRepository.upsert(
      new Settings('assistantSoul', nextSettings),
      ['id'],
    );
    library = await getAssistantSoulLibrary(true, nextSettings);
    return library;
  }

  @channel(AppChannel.InstasllRumtime)
  public async installRuntime(pkg: string) {
    return runtimeManager.installRuntime(pkg);
  }

  @channel(AppChannel.UninstallRumtime)
  public async UninstallRumtime(pkg: string) {
    return runtimeManager.uninstallRuntime(pkg);
  }

  @channel(AppChannel.GetRuntimeInfo)
  public async getRuntimeInfo(refresh = false): Promise<RuntimeInfo> {
    return runtimeManager.getRuntimeInfo(refresh);
  }

  @channel(AppChannel.GetRuntimeDirectory)
  public async getRuntimeDirectory() {
    return runtimeManager.getRuntimeDirectoryInfo();
  }

  @channel(AppChannel.SetRuntimeDirectory)
  public async setRuntimeDirectory(directory: string) {
    return runtimeManager.saveRuntimeDirectory(directory, async (value) => {
      await this.settingsRepository.upsert(
        new Settings('runtimePath', value), ['id'],
      );
    });
  }

  @channel(AppChannel.MigrateRuntimeDirectory)
  public async migrateRuntimeDirectory(directory: string) {
    await runtimeManager.migrateRuntimeDirectory(directory, {
      prepare: async () => {
        await destroyPaddleOcrService();
        await toolsManager.disconnectMcpClients();
      },
      commit: async (receipt) => {
        // Keep the new active path and cleanup receipt atomic across crashes.
        await this.settingsRepository.manager.transaction(async (manager) => {
          await manager.upsert(Settings, [
            new Settings('runtimePath', receipt.destination),
            new Settings('runtimeMigration', receipt),
          ], ['id']);
        });
      },
      finish: async () => {
        await this.settingsRepository.delete({ id: 'runtimeMigration' });
      },
      restart: () => {
        app.relaunch();
        setTimeout(() => app.quit(), 500);
      },
    });
  }

  @channel(AppChannel.SetApiServerPort)
  public async setApiServerPort(port: number) {
    let settings = await this.settingsRepository.findOne({
      where: { id: 'apiServer' },
    });
    if (!settings?.value) {
      settings = new Settings('apiServer', {
        port: port,
        enabled: false,
      });
    }
    settings.value.port = port;
    await this.settingsRepository.upsert(settings, ['id']);
  }

  @channel(AppChannel.ToggleApiServerEnable)
  public async toggleApiServerEnable(enabled: boolean) {
    let settings = await this.settingsRepository.findOne({
      where: { id: 'apiServer' },
    });
    if (!settings?.value) {
      settings = new Settings('apiServer', {
        port: this.defaultApiServerPort,
        enabled: enabled,
      });
    }
    settings.value.enabled = enabled;
    if (enabled) {
      await mastraManager.start(settings.value.port);
    } else {
      await mastraManager.close();
    }
    await this.settingsRepository.upsert(settings, ['id']);
  }

  @channel(AppChannel.SetACPPort)
  public async setACPPort(port: number) {
    await acpManager.setPort(port);
    const acpInfo = await acpManager.getInfo();
    if (acpInfo.enabled) {
      await acpManager.stop();
      await acpManager.start();
    }
  }

  @channel(AppChannel.ToggleACPEnable)
  public async toggleACPEnable(enabled: boolean) {
    const config = await acpManager.setEnabled(enabled);
    if (config.enabled) {
      await acpManager.start();
    } else {
      await acpManager.stop();
    }
  }

  @channel(AppChannel.SetInsecureTls)
  public async setInsecureTls(enabled: boolean): Promise<boolean> {
    setInsecureTlsEnabled(enabled);
    await this.settingsRepository.upsert(
      new Settings('insecureTls', { enabled }),
      ['id'],
    );
    // 重建全局 dispatcher，使新的 TLS 策略对后续请求立即生效
    await this.setProxy(this.appProxy);
    return isInsecureTlsEnabled();
  }
  @channel(AppChannel.GetSetupStatus)
  public async getSetupStatus(): Promise<{
    needsSetup: boolean;
    hasProvider: boolean;
    hasDefaultModel: boolean;
    hasRuntime: boolean;
    personalityDisabled: boolean;
  }> {
    const providers = await providersManager.getList();
    const hasProvider =
      providers.length > 0 && providers.some((p) => p.isActive);
    const settings = await this.settingsRepository.find();
    const hasDefaultModel = !!settings.find((x) => x.id === 'defaultModel')
      ?.value?.model;

    // 设置 DISABLE_SETUP="true" 时禁用初始化向导（见 main.ts 中的注释）
    const setupDisabled = process.env.DISABLE_SETUP === 'true';
    const personalityDisabled = isPersonalityDisabled();

    const setupCompleted =
      setupDisabled ||
      settings.find((x) => x.id === 'setupCompleted')?.value;
    let hasRuntime;

    if (!setupCompleted) {
      const runtimeInfo = await this.getRuntimeInfo();
      hasRuntime = runtimeInfo?.uv?.installed || runtimeInfo?.bun?.installed;
    }

    return {
      needsSetup: !setupCompleted,
      hasProvider,
      hasDefaultModel,
      hasRuntime,
      personalityDisabled,
    };
  }

  @channel(AppChannel.CompleteSetup)
  public async completeSetup(): Promise<void> {
    await this.settingsRepository.upsert(new Settings('setupCompleted', true), [
      'id',
    ]);
  }

  @channel(AppChannel.Translation)
  public async translation(data: {
    source: string;
    lang: string;
    force?: boolean;
  }) {
    const hash = crypto.createHash('sha256').update(data.source).digest('hex');
    const translation = await this.translationRepository.findOne({
      where: { hash: hash, lang: data.lang.toLowerCase() },
    });
    if (translation) return translation.translation;

    if (!translation && data.force) {
      const tool = await toolsManager.buildTool(
        `${ToolType.BUILD_IN}:${Translation.toolName}`,
      );
      try {
        const result = await (tool as Translation).execute({
          source: data.source,
          lang: data.lang,
        });
        const entity = new Translations(nanoid());
        entity.hash = hash;
        entity.source = data.source;
        entity.lang = data.lang.toLowerCase();
        entity.translation = result;
        await this.translationRepository.upsert(entity, ['id']);
        return entity.translation;
      } catch (err) {
        this.toast(`Failed to translate: ${err.message}`, { type: 'error' });
        return data.source;
      }
    } else {
      return data.source ?? '';
    }
    return translation.translation;
  }

  @channel(AppChannel.ScreenCapture)
  public async screenCapture(
    options: ScreenCaptureOptions,
  ): Promise<ScreenCaptureResult> {
    const { mode, sourceId } = options;
    const tmpPath = path.join(os.tmpdir(), `aime-screenshot-${Date.now()}.png`);

    try {
      // 隐藏当前窗口以避免截图时显示
      const targetWindow =
        this.windowModeController.getState().current === 'floating'
          ? this.floatingAssistantWindow.getBrowserWindow()
          : this.getMainWindow();
      if (mode !== 'window') {
        targetWindow?.hide();
        // 等待窗口隐藏动画完成
        await new Promise((resolve) => setTimeout(resolve, 300));
      }

      if (platform() === 'darwin') {
        // macOS: 使用原生 screencapture 命令
        return await this.captureScreenMacOS(mode, tmpPath, targetWindow);
      } else {
        // Windows/Linux: 使用 desktopCapturer API
        return await this.captureScreenDesktopCapturer(
          mode,
          tmpPath,
          sourceId,
          targetWindow,
        );
      }
    } catch (error) {
      const targetWindow =
        this.windowModeController.getState().current === 'floating'
          ? this.floatingAssistantWindow.getBrowserWindow()
          : this.getMainWindow();
      targetWindow?.show();
      return {
        success: false,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  }

  private async captureScreenMacOS(
    mode: string,
    tmpPath: string,
    mainWindow: BrowserWindow | null,
  ): Promise<ScreenCaptureResult> {
    try {
      let command: string;
      switch (mode) {
        case 'fullscreen':
          command = `screencapture -x "${tmpPath}"`;
          break;
        case 'selection':
          command = `screencapture -i "${tmpPath}"`;
          break;
        case 'window':
          command = `screencapture -w "${tmpPath}"`;
          break;
        default:
          command = `screencapture -i "${tmpPath}"`;
      }

      execSync(command, { encoding: 'utf-8' });

      // 恢复窗口
      mainWindow?.show();

      // 检查文件是否存在（用户可能取消了截图）
      if (fs.existsSync(tmpPath)) {
        return {
          success: true,
          filePath: tmpPath,
        };
      } else {
        return {
          success: false,
          error: 'Screenshot cancelled by user',
        };
      }
    } catch (error) {
      mainWindow?.show();
      return {
        success: false,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  }

  private async captureScreenDesktopCapturer(
    mode: string,
    tmpPath: string,
    sourceId: string | undefined,
    mainWindow: BrowserWindow | null,
  ): Promise<ScreenCaptureResult> {
    try {
      const primaryDisplay = screen.getPrimaryDisplay();
      const { width, height } = primaryDisplay.size;
      const scaleFactor = primaryDisplay.scaleFactor;

      const sources = await desktopCapturer.getSources({
        types: mode === 'window' ? ['window'] : ['screen'],
        thumbnailSize: {
          width: Math.floor(width * scaleFactor),
          height: Math.floor(height * scaleFactor),
        },
      });

      if (sources.length === 0) {
        mainWindow?.show();
        return {
          success: false,
          error: 'No screen sources available',
        };
      }

      // 选择源：如果指定了 sourceId 则使用，否则使用第一个
      const source = sourceId
        ? sources.find((s) => s.id === sourceId) || sources[0]
        : sources[0];

      // 获取缩略图并保存为文件
      const thumbnail = source.thumbnail;
      const pngBuffer = thumbnail.toPNG();

      // 如果是 selection 模式，需要让用户选择区域
      if (mode === 'selection') {
        const fullscreenPath = path.join(
          os.tmpdir(),
          `aime-screenshot-full-${Date.now()}.png`,
        );
        fs.writeFileSync(fullscreenPath, pngBuffer);

        // 创建区域选择窗口并等待用户选择
        const selection = await this.showSelectionWindow(
          fullscreenPath,
          width,
          height,
          scaleFactor,
        );

        // 删除全屏临时文件
        try {
          fs.unlinkSync(fullscreenPath);
        } catch {
          // ignore
        }

        mainWindow?.show();

        if (!selection) {
          return {
            success: false,
            error: 'Screenshot cancelled by user',
          };
        }

        // 使用 sharp 裁剪图片
        await sharp(pngBuffer)
          .extract({
            left: Math.round(selection.x * scaleFactor),
            top: Math.round(selection.y * scaleFactor),
            width: Math.round(selection.width * scaleFactor),
            height: Math.round(selection.height * scaleFactor),
          })
          .toFile(tmpPath);

        return {
          success: true,
          filePath: tmpPath,
        };
      }

      // 非 selection 模式，直接保存全屏截图
      fs.writeFileSync(tmpPath, pngBuffer);

      mainWindow?.show();

      return {
        success: true,
        filePath: tmpPath,
      };
    } catch (error) {
      mainWindow?.show();
      return {
        success: false,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  }

  private showSelectionWindow(
    imagePath: string,
    screenWidth: number,
    screenHeight: number,
    scaleFactor: number,
  ): Promise<{ x: number; y: number; width: number; height: number } | null> {
    return new Promise((resolve) => {
      const primaryDisplay = screen.getPrimaryDisplay();
      const { x: displayX, y: displayY } = primaryDisplay.bounds;

      // 创建透明全屏窗口
      // 注意：这里使用 nodeIntegration: true 是安全的，因为窗口是临时的、
      // 只加载内联 HTML，不会加载任何外部内容
      const selectionWindow = new BrowserWindow({
        x: displayX,
        y: displayY,
        width: screenWidth,
        height: screenHeight,
        frame: false,
        transparent: true,
        alwaysOnTop: true,
        skipTaskbar: true,
        resizable: false,
        movable: false,
        fullscreen: true,
        webPreferences: {
          nodeIntegration: true,
          contextIsolation: false,
          devTools: false,
        },
      });

      // 监听选择完成事件
      const handleSelection = (
        _event: Electron.IpcMainEvent,
        selection: {
          x: number;
          y: number;
          width: number;
          height: number;
        } | null,
      ) => {
        ipcMain.removeListener(AppChannel.ScreenCaptureSelect, handleSelection);
        selectionWindow.close();
        resolve(selection);
      };

      ipcMain.on(AppChannel.ScreenCaptureSelect, handleSelection);

      // 窗口关闭时也要 resolve
      selectionWindow.on('closed', () => {
        ipcMain.removeListener(AppChannel.ScreenCaptureSelect, handleSelection);
        resolve(null);
      });

      // 读取图片并转为 base64
      const imageBuffer = fs.readFileSync(imagePath);
      const base64Image = imageBuffer.toString('base64');
      const dataUrl = `data:image/png;base64,${base64Image}`;

      // 内联 HTML/CSS/JS
      const html = `
<!DOCTYPE html>
<html>
<head>
  <meta charset="UTF-8">
  <style>
    * { margin: 0; padding: 0; box-sizing: border-box; }
    html, body {
      width: 100%;
      height: 100%;
      overflow: hidden;
      cursor: crosshair;
      user-select: none;
    }
    #background {
      position: absolute;
      top: 0;
      left: 0;
      width: 100%;
      height: 100%;
      background-image: url('${dataUrl}');
      background-size: cover;
      background-position: center;
    }
    #overlay {
      position: absolute;
      top: 0;
      left: 0;
      width: 100%;
      height: 100%;
      background: rgba(0, 0, 0, 0.3);
    }
    #selection {
      position: absolute;
      border: 2px solid #fff;
      background: transparent;
      box-shadow: 0 0 0 9999px rgba(0, 0, 0, 0.5);
      display: none;
    }
    #info {
      position: fixed;
      top: 10px;
      left: 50%;
      transform: translateX(-50%);
      background: rgba(0, 0, 0, 0.7);
      color: white;
      padding: 8px 16px;
      border-radius: 4px;
      font-family: system-ui, -apple-system, sans-serif;
      font-size: 14px;
      z-index: 1000;
    }
    #size {
      position: absolute;
      background: rgba(0, 0, 0, 0.7);
      color: white;
      padding: 4px 8px;
      border-radius: 4px;
      font-family: system-ui, -apple-system, sans-serif;
      font-size: 12px;
      display: none;
      pointer-events: none;
    }
  </style>
</head>
<body>
  <div id="background"></div>
  <div id="overlay"></div>
  <div id="selection"></div>
  <div id="info">拖拽选择截图区域，ESC 取消</div>
  <div id="size"></div>
  <script>
    const { ipcRenderer } = require('electron');

    const overlay = document.getElementById('overlay');
    const selection = document.getElementById('selection');
    const sizeInfo = document.getElementById('size');

    let isSelecting = false;
    let startX = 0;
    let startY = 0;

    document.addEventListener('mousedown', (e) => {
      isSelecting = true;
      startX = e.clientX;
      startY = e.clientY;
      selection.style.display = 'block';
      selection.style.left = startX + 'px';
      selection.style.top = startY + 'px';
      selection.style.width = '0';
      selection.style.height = '0';
      sizeInfo.style.display = 'block';
    });

    document.addEventListener('mousemove', (e) => {
      if (!isSelecting) return;

      const currentX = e.clientX;
      const currentY = e.clientY;

      const left = Math.min(startX, currentX);
      const top = Math.min(startY, currentY);
      const width = Math.abs(currentX - startX);
      const height = Math.abs(currentY - startY);

      selection.style.left = left + 'px';
      selection.style.top = top + 'px';
      selection.style.width = width + 'px';
      selection.style.height = height + 'px';

      sizeInfo.textContent = width + ' x ' + height;
      sizeInfo.style.left = (left + width + 10) + 'px';
      sizeInfo.style.top = (top + height + 10) + 'px';
    });

    document.addEventListener('mouseup', (e) => {
      if (!isSelecting) return;
      isSelecting = false;

      const currentX = e.clientX;
      const currentY = e.clientY;

      const left = Math.min(startX, currentX);
      const top = Math.min(startY, currentY);
      const width = Math.abs(currentX - startX);
      const height = Math.abs(currentY - startY);

      if (width > 5 && height > 5) {
        ipcRenderer.send('${AppChannel.ScreenCaptureSelect}', {
          x: left,
          y: top,
          width: width,
          height: height
        });
      } else {
        // 选区太小，视为取消
        selection.style.display = 'none';
        sizeInfo.style.display = 'none';
      }
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        ipcRenderer.send('${AppChannel.ScreenCaptureSelect}', null);
      }
    });
  </script>
</body>
</html>`;

      selectionWindow.loadURL(
        `data:text/html;charset=utf-8,${encodeURIComponent(html)}`,
      );
    });
  }

  @channel(AppChannel.GetScreenSources)
  public async getScreenSources(): Promise<ScreenSource[]> {
    try {
      const sources = await desktopCapturer.getSources({
        types: ['screen', 'window'],
        thumbnailSize: { width: 320, height: 180 },
      });

      return sources.map((source) => ({
        id: source.id,
        name: source.name,
        thumbnail: source.thumbnail.toDataURL(),
      }));
    } catch (error) {
      console.error('Failed to get screen sources:', error);
      return [];
    }
  }
}
export const appManager = new AppManager();
