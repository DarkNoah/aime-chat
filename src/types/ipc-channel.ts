export enum InstancesChannel {
  GetInstances = 'instances:getInstances',
  GetInstance = 'instances:getInstance',
  StopInstance = 'instances:stopInstance',
}

export enum ProviderChannel {
  GetProviderTypeList = 'providers:getProviderTypeList',
  GetAvailableModels = 'providers:getAvailableModels',
  GetModelList = 'providers:getModelList',
  GetModelsCatalog = 'providers:getModelsCatalog',
  GetList = 'providers:getList',
  Get = 'providers:get',
  Create = 'providers:create',
  Update = 'providers:update',
  Delete = 'providers:delete',
  UpdateModels = 'providers:updateModels',
  Changed = 'providers:changed',
}

export enum AppChannel {
  GetFileInfo = 'app:GetFileInfo',
  GetProviderLogo = 'app:getProviderLogo',
  GetEntityIcon = 'app:getEntityIcon',
  GetInfo = 'app:getInfo',
  Toast = 'app:toast',
  SetTheme = 'app:setTheme',
  OpenPath = 'app:openPath',
  OpenLogFile = 'app:openLogFile',
  SetProxy = 'app:setProxy',
  SetLanguage = 'app:setlanguage',
  ShowOpenDialog = 'app:showOpenDialog',
  ShowSaveDialog = 'app:showSaveDialog',
  SaveSettings = 'app:saveSettings',
  SetWindowMode = 'app:setWindowMode',
  WindowModeChanged = 'app:windowModeChanged',
  GetFloatingAssistantState = 'app:getFloatingAssistantState',
  PublishFloatingAssistantState = 'app:publishFloatingAssistantState',
  FloatingAssistantStateChanged = 'app:floatingAssistantStateChanged',
  MoveFloatingAssistant = 'app:moveFloatingAssistant',
  RestoreFromFloatingAssistant = 'app:restoreFromFloatingAssistant',
  SubmitFloatingAssistantMessage = 'app:submitFloatingAssistantMessage',
  FloatingAssistantSubmit = 'app:floatingAssistantSubmit',
  FloatingAssistantSubmitResult = 'app:floatingAssistantSubmitResult',
  StopFloatingAssistant = 'app:stopFloatingAssistant',
  FloatingAssistantStop = 'app:floatingAssistantStop',
  GetAssistantSoulLibrary = 'app:getAssistantSoulLibrary',
  SaveAssistantSoul = 'app:saveAssistantSoul',
  ResetAssistantSoul = 'app:resetAssistantSoul',
  InstasllRumtime = 'app:installRumtime',
  UninstallRumtime = 'app:uninstallRumtime',
  GetRuntimeInfo = 'app:getRuntimeInfo',
  GetRuntimeDirectory = 'app:getRuntimeDirectory',
  SetRuntimeDirectory = 'app:setRuntimeDirectory',
  MigrateRuntimeDirectory = 'app:migrateRuntimeDirectory',
  SetApiServerPort = 'app:setApiServerPort',
  ToggleApiServerEnable = 'app:toggleApiServerEnable',
  SetACPPort = 'app:setACPPort',
  ToggleACPEnable = 'app:toggleACPEnable',
  SetInsecureTls = 'app:setInsecureTls',
  // 更新相关
  CheckForUpdates = 'app:checkForUpdates',
  DownloadUpdate = 'app:downloadUpdate',
  InstallUpdate = 'app:installUpdate',
  GetUpdateStatus = 'app:getUpdateStatus',
  // 更新事件
  UpdateAvailable = 'app:updateAvailable',
  UpdateNotAvailable = 'app:updateNotAvailable',
  UpdateDownloadProgress = 'app:updateDownloadProgress',
  UpdateDownloaded = 'app:updateDownloaded',
  UpdateError = 'app:updateError',
  Translation = 'app:translation',
  // Setup 相关
  GetSetupStatus = 'app:getSetupStatus',
  CompleteSetup = 'app:completeSetup',
  // 文件系统
  GetDirectoryTree = 'app:getDirectoryTree',
  GetDirectoryChildren = 'app:getDirectoryChildren',
  SearchInDirectory = 'app:searchInDirectory',
  ReadFileContent = 'app:readFileContent',
  WriteFileContent = 'app:writeFileContent',
  MutateWorkspaceEntry = 'app:mutateWorkspaceEntry',
  RefreshPreventSleep = 'app:refreshPreventSleep',
  // 屏幕截图
  ScreenCapture = 'app:screenCapture',
  GetScreenSources = 'app:getScreenSources',
  ScreenCaptureSelect = 'app:screenCaptureSelect',
}

export enum MastraChannel {
  GetThreads = 'mastra:getThreads',
  GetThread = 'mastra:getThread',
  GetThreadMessages = 'mastra:getThreadMessages',
  GetToolCallDetail = 'mastra:getToolCallDetail',
  CreateThread = 'mastra:createThread',
  UpdateThread = 'mastra:updateThread',
  DeleteThread = 'mastra:deleteThread',
  Chat = 'mastra:chat',
  EnqueuePendingMessage = 'mastra:enqueuePendingMessage',
  GetPendingMessages = 'mastra:getPendingMessages',
  UpdatePendingMessage = 'mastra:updatePendingMessage',
  RemovePendingMessage = 'mastra:removePendingMessage',
  ChatWorkflow = 'mastra:chatWorkflow',
  ChatAbort = 'mastra:chatAbort',
  KillBashSession = 'mastra:killBashSession',
  KillAgentSession = 'mastra:killAgentSession',
  SaveMessages = 'mastra:saveMessages',
  ClearMessages = 'mastra:clearMessages',
  GetUsage = 'mastra:getUsage',
  GetUsageSummary = 'mastra:getUsageSummary',
}

export enum EvalsChannel {
  ListDatasets = 'evals:listDatasets',
  GetDataset = 'evals:getDataset',
  CreateDataset = 'evals:createDataset',
  UpdateDataset = 'evals:updateDataset',
  DeleteDataset = 'evals:deleteDataset',
  ListDatasetItems = 'evals:listDatasetItems',
  AddDatasetItems = 'evals:addDatasetItems',
  UpdateDatasetItem = 'evals:updateDatasetItem',
  DeleteDatasetItem = 'evals:deleteDatasetItem',
  ImportDataset = 'evals:importDataset',
  ExportDataset = 'evals:exportDataset',
  SaveDatasetExport = 'evals:saveDatasetExport',
  StartExperiment = 'evals:startExperiment',
  ListExperiments = 'evals:listExperiments',
  GetExperiment = 'evals:getExperiment',
  CompareExperiments = 'evals:compareExperiments',
  ListScorers = 'evals:listScorers',
  SaveScorer = 'evals:saveScorer',
  DeleteScorer = 'evals:deleteScorer',
  TestScorer = 'evals:testScorer',
  ScoreThread = 'evals:scoreThread',
  ListThreadScores = 'evals:listThreadScores',
  ExperimentProgress = 'evals:experiment-progress',
}

export enum KnowledgeBaseChannel {
  Create = 'knowledge-base:create',
  Update = 'knowledge-base:update',
  Delete = 'knowledge-base:delete',
  Get = 'knowledge-base:get',
  GetList = 'knowledge-base:getList',
  ImportSource = 'knowledge-base:importSource',
  GetKnowledgeBaseItem = 'knowledge-base:getKnowledgeBaseItem',
  GetKnowledgeBaseItems = 'knowledge-base:getKnowledgeBaseItems',
  DeleteKnowledgeBaseItem = 'knowledge-base:deleteKnowledgeBaseItem',
  UpdateKnowledgeBaseItem = 'knowledge-base:updateKnowledgeBaseItem',
  SearchKnowledgeBase = 'knowledge-base:searchKnowledgeBase',
  ExportSQLite = 'knowledge-base:exportSQLite',
  InspectSQLite = 'knowledge-base:inspectSQLite',
  ImportSQLite = 'knowledge-base:importSQLite',
}

export enum ToolChannel {
  SaveSkill = 'tool:saveSkill',
  ImportSkill = 'tool:importSkill',
  ImportSkills = 'tool:importSkills',
  PreviewGitSkill = 'tool:previewGitSkill',
  SaveMCPServer = 'tool:saveMCPServer',
  PreviewMCPBundle = 'tool:previewMCPBundle',
  InstallMCPBundle = 'tool:installMCPBundle',
  ReconnectMCP = 'tool:reconnectMCP',
  GetMcp = 'tool:getMcp',
  DeleteTool = 'tool:deleteTool',
  GetAvailableTools = 'tool:getAvailableTools',
  GetList = 'tool:getList',
  GetTool = 'tool:getTool',
  ToggleToolActive = 'tool:toggleToolActive',
  ExecuteTool = 'tool:executeTool',
  AbortTool = 'tool:abortTool',
  UpdateToolConfig = 'tool:updateToolConfig',
  SearchSkills = 'tool:searchSkills',
}

export enum LocalModelChannel {
  GetList = 'local-model:getList',
  DownloadModel = 'local-model:downloadModel',
  DeleteModel = 'local-model:deleteModel',
  SetDefaultModel = 'local-model:setDefaultModel',
}

export enum AgentChannel {
  GetAgent = 'agent:getAgent',
  GetList = 'agent:getList',
  SaveAgent = 'agent:saveAgent',
  ImportAgent = 'agent:importAgent',
  GetAvailableAgents = 'agent:getAvailableAgents',
  DeleteAgent = 'agent:deleteAgent',
  GetAgentConfig = 'agent:getAgentConfig',
  GetDefaultAgent = 'agent:getDefaultAgent',
}

export enum ProjectChannel {
  GetProject = 'project:getProject',
  GetList = 'project:getList',
  SaveProject = 'project:saveProject',
  DeleteProject = 'project:deleteProject',
  CreateThread = 'project:createThread',
  DeleteSkill = 'project:deleteSkill',
  OpenWith = 'project:openWith',
  ExportMessages = 'project:exportMessages',
  GetTimeline = 'project:getTimeline',
  SetTimelineEnabled = 'project:setTimelineEnabled',
}

export enum TaskQueueChannel {
  Add = 'task-queue:add',
  Pause = 'task-queue:pause',
  Resume = 'task-queue:resume',
  Cancel = 'task-queue:cancel',
  Remove = 'task-queue:remove',
  GetAll = 'task-queue:getAll',
  GetByGroup = 'task-queue:getByGroup',
  GetGroupConfigs = 'task-queue:getGroupConfigs',
  SetGroupConcurrency = 'task-queue:setGroupConcurrency',
  ClearCompleted = 'task-queue:clearCompleted',
  // 事件通道 (main -> renderer)
  TaskUpdated = 'task-queue:taskUpdated',
  TaskAdded = 'task-queue:taskAdded',
  TaskRemoved = 'task-queue:taskRemoved',
}

export enum SecretsChannel {
  GetList = 'secrets:getList',
  Create = 'secrets:create',
  Update = 'secrets:update',
  Delete = 'secrets:delete',
}

export enum CronsChannel {
  GetList = 'crons:getList',
  Get = 'crons:get',
  Create = 'crons:create',
  Update = 'crons:update',
  Delete = 'crons:delete',
  RunNow = 'crons:runNow',
}

export enum RequestLogChannel {
  GetList = 'request-log:getList',
  GetDetail = 'request-log:getDetail',
  Clear = 'request-log:clear',
  SetEnabled = 'request-log:setEnabled',
  GetEnabled = 'request-log:getEnabled',
}

export const CULTIVATION_CRON_ID = 'builtin_cultivation_daily';
export const BUILTIN_CRON_IDS = new Set<string>([CULTIVATION_CRON_ID]);
export const isBuiltinCronId = (id: string) => BUILTIN_CRON_IDS.has(id);

export enum AuthChannel {
  GetState = 'auth:getState',
  GetSession = 'auth:getSession',
  SignIn = 'auth:signIn',
  SignOut = 'auth:signOut',
  UpdateProfile = 'auth:updateProfile',
  Changed = 'auth:changed',
}

export enum ChannelChannel {
  GetList = 'channel:getList',
  Get = 'channel:get',
  Save = 'channel:save',
  Delete = 'channel:delete',
  Start = 'channel:start',
  Stop = 'channel:stop',
  Restart = 'channel:restart',
  TestConnection = 'channel:testConnection',
  SendTestMessage = 'channel:sendTestMessage',
  SendTestFile = 'channel:sendTestFile',
  GetCommands = 'channel:getCommands',
  GeneratePairingCode = 'channel:generatePairingCode',
  ClearPairingCode = 'channel:clearPairingCode',
  WeixinStartLogin = 'channel:weixin:startLogin',
  WeixinCheckLoginStatus = 'channel:weixin:checkLoginStatus',
  WeixinCancelLogin = 'channel:weixin:cancelLogin',
}
