import type { FileUIPart } from 'ai';
import { AssistantSoulSettings } from './assistant-soul';

export type WindowMode = 'normal' | 'compact' | 'floating';

export type WindowModeState = {
  configured: WindowMode;
  current: WindowMode;
};

export type SetWindowModeInput = {
  mode: WindowMode;
  persist: boolean;
};

export type FloatingAssistantStatus =
  | 'idle'
  | 'submitted'
  | 'streaming'
  | 'error';

export type FloatingAssistantFile = FileUIPart & { path?: string };
export type FloatingAssistantPart =
  | { type: 'text'; text: string }
  | FloatingAssistantFile;

export type FloatingAssistantTarget = {
  threadId?: string;
  projectId?: string;
};

export type FloatingAssistantSubmit = {
  requestId: string;
  target: FloatingAssistantTarget;
  parts: FloatingAssistantPart[];
};

export type FloatingAssistantTool = {
  name: string;
  description?: string;
};

export type FloatingAssistantState = FloatingAssistantTarget & {
  loading?: boolean;
  workspace?: string;
  tools?: FloatingAssistantTool[];
  text: string;
  status: FloatingAssistantStatus;
};

export type PreventSleepInterval =
  | '5m'
  | '10m'
  | '30m'
  | '1h'
  | 'never';

export type ThemeBackgroundTarget = 'sidebar' | 'chat';

export type ThemeBackgroundConfig = {
  url?: string;
  opacity: number;
  blur: number;
};

export type ThemeConfig = {
  primaryColor?: string;
  sidebarBackground: ThemeBackgroundConfig;
  chatBackground: ThemeBackgroundConfig;
};

export type ThemeBackgroundSourcePaths = Partial<
  Record<ThemeBackgroundTarget, string>
>;

/**
 * Backgrounds pinned by an environment variable cannot be changed from the
 * appearance settings, so the renderer disables the controls for them.
 */
export type ThemeBackgroundLocks = Record<ThemeBackgroundTarget, boolean>;

export type FeatureFlags = {
  personalityDisabled: boolean;
  projectsDisabled: boolean;
  marketDisabled: boolean;
  cronsDisabled: boolean;
  knowledgeBaseDisabled: boolean;
  agentsDisabled: boolean;
  evalsDisabled: boolean;
};

export type SaveSettingsInput = {
  id: string;
  value: any;
  /** Transient source paths. The main process stores managed URLs instead. */
  themeBackgroundSourcePaths?: ThemeBackgroundSourcePaths;
};

export class AppInfo {
  name: string;
  appPath: string;
  userData: string;
  appData: string;
  homePath: string;
  dataPath: string;
  crashDumpPath: string;
  modelPath: string;
  version: string;
  platform: string;
  resourcesPath: string;
  cwd: string;
  execPath: string;
  type: string;
  systemVersion: string;
  isPackaged: boolean;
  theme: string;
  themeConfig: ThemeConfig;
  themeBackgroundLocks: ThemeBackgroundLocks;
  featureFlags: FeatureFlags;
  /** True when AUTH_BASE_URL is configured and login is available. */
  authEnabled: boolean;
  /** Branded logo resolved from the APP_LOGO asset path, when configured. */
  logo?: string;
  shouldUseDarkColors: boolean;
  language: string;
  demoMode: boolean;
  defaultModel: {
    model: string;
    fastModel: string;
    visionModel: string;
    embeddingModel: string;
    rerankerModel: string;
    ocrModel: string;
    transcriptionModel: string;
    speechModel: string;
    generateImageModel: string;
    generateVideoModel?: string;
  };
  defaultAgent: string;
  defaultThink: 'low' | 'medium' | 'high';
  proxy: AppProxy;
  apiServer: {
    status: 'running' | 'stopped';
    enabled: boolean;
    port: number;
  };
  acp: ACPInfo;
  preventSleepInterval: PreventSleepInterval;
  /** 2/4/8 秒重试之后追加的一次重试间隔（分钟），0 表示不追加 */
  chatRetryExtraMinutes: number;
  assistantSoul: AssistantSoulSettings;
  windowMode: WindowModeState;
  /** 跳过全局 HTTPS 不安全证书校验 */
  insecureTls: boolean;
}



export class ACPInfo {
  enabled: boolean;
  status: 'running' | 'stopped';
  transport: 'http';
  url?: string;
  port?: number;
  bridgeScriptPath?: string;
  bridgeCommand?: string;
}

export class AppProxy {
  mode: 'system' | 'custom' | 'noproxy';
  host?: string;
  port?: number;
  user?: string;
  password?: string;
  proxyType?: 'http' | 'https' | 'socks5';
}

export type UpdateStatus =
  | 'idle'
  | 'checking'
  | 'available'
  | 'not-available'
  | 'downloading'
  | 'downloaded'
  | 'error';

export interface UpdateInfo {
  version: string;
  releaseDate?: string;
  releaseNotes?: string;
  files?: Array<{
    url: string;
    sha512?: string;
    size?: number;
  }>;
}

export interface UpdateProgress {
  bytesPerSecond: number;
  percent: number;
  transferred: number;
  total: number;
}

export interface UpdateState {
  status: UpdateStatus;
  updateInfo?: UpdateInfo;
  progress?: UpdateProgress;
  error?: string;
}

// Screen Capture Types
export type ScreenCaptureMode = 'fullscreen' | 'selection' | 'window';

export interface ScreenCaptureOptions {
  mode: ScreenCaptureMode;
  sourceId?: string; // 用于窗口模式
}

export interface ScreenCaptureResult {
  success: boolean;
  filePath?: string;
  error?: string;
}

export interface ScreenSource {
  id: string;
  name: string;
  thumbnail: string; // base64
}

export interface RuntimeDirectoryInfo {
  path: string;
  defaultPath: string;
  canChange: boolean;
  migration?: {
    destination: string;
    phase: 'downloading' | 'verifying' | 'cleaning' | 'restarting';
    cleanupPending?: boolean;
  };
}

export type RuntimeId = keyof RuntimeInfo;
export type RuntimeAction = 'install' | 'reinstall' | 'uninstall';
export type RuntimeDetails = RuntimeInfo[RuntimeId] & {
  id: RuntimeId;
  name: string;
  dependencies: RuntimeId[];
  supportedActions: RuntimeAction[];
  operation?: RuntimeAction;
};

export interface RuntimeInfo {
  uv?: {
    status: 'installed' | 'not_installed' | 'installing' | undefined;
    installed: boolean;
    path?: string;
    dir?: string;
    version?: string;
    pythonRuntime?: {
      installed: boolean;
      dir?: string;
      pythonPath?: string;
      pipPath?: string;
      pythonVersion?: string;
      pipVersion?: string;
    };
    packageCache?: {
      packages: {
        name: string;
        version?: string;
      }[];
    };
  };
  bun: {
    status: 'installed' | 'not_installed' | 'installing' | undefined;
    installed: boolean;
    path?: string;
    dir?: string;
    version?: string;
  };
  node: {
    status: 'installed' | 'not_installed' | 'installing' | undefined;
    installed: boolean;
    path?: string;
    dir?: string;
    version?: string;
    npmVersion?: string;
  };
  paddleOcr: {
    status: 'installed' | 'not_installed' | 'installing' | undefined;
    installed: boolean;
    path?: string;
    dir?: string;
    version?: string;
    mode: 'default' | 'pp-structurev3' | 'paddleocr-vl';
  };
  qwenAudio: {
    status: 'installed' | 'not_installed' | 'installing' | undefined;
    installed: boolean;
    path?: string;
    dir?: string;
    version?: string;
  };
}
