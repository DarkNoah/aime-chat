/* eslint-disable no-void, no-continue -- Native lifecycle notifications are fire-and-forget. */
import { app, BaseWindow, BrowserWindow, ipcMain, session } from 'electron';
import type {
  BrowserWindowConstructorOptions,
  DownloadItem,
  ProxyConfig,
  Session,
  WebContents,
} from 'electron';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { ThreadBrowserChannel } from '../../types/thread-browser';
import type {
  BrowserPresentation,
  ThreadBrowserAction,
  ThreadBrowserState,
} from '../../types/thread-browser';
import { BrowserRegistry } from './registry';
import { BrowserTab } from './tab';
import type { CdpTabHost } from './cdp/group';
import { Emitter, once } from './event';
import { normalizeBrowserUrl } from './url';
import { isAllowedBrowserRequest } from './protocol';
import { chromeUserAgent } from './user-agent';
import { readBrowserPage } from './read-page';
import { browserProfilePath, migrateBrowserProfile } from './profile';
import { isInsecureTlsEnabled } from '../app/insecure-tls';

export interface BrowserDownload {
  threadId: string;
  tabId: string;
  url: string;
  path: string;
  state: 'completed' | 'cancelled' | 'interrupted';
}

const isAbortedLoad = (error: any) =>
  error?.code === 'ERR_ABORTED' || error?.errno === -3;

function availablePath(directory: string, filename: string) {
  const { name, ext } = path.parse(path.basename(filename) || 'download');
  let candidate = path.join(directory, `${name}${ext}`);
  for (let n = 1; fs.existsSync(candidate); n += 1)
    candidate = path.join(directory, `${name} (${n})${ext}`);
  return candidate;
}

export class ThreadBrowserManager implements CdpTabHost {
  readonly registry = new BrowserRegistry<BrowserTab>();

  private readonly tabCreated = new Emitter<BrowserTab>();

  readonly onDidCreateTab = this.tabCreated.event;

  private readonly threadClosed = new Emitter<string>();

  /** Fired when a thread's tabs are all closed, e.g. on deletion or "close all". */
  readonly onDidCloseThread = this.threadClosed.event;

  private readonly threadDeleted = new Emitter<string>();

  readonly onDidDeleteThread = this.threadDeleted.event;

  private readonly downloaded = new Emitter<BrowserDownload>();

  /** Downloads started while an agent drives a tab, saved without a dialog. */
  readonly onDidDownload = this.downloaded.event;

  private window?: BrowserWindow;

  private registered = false;

  private browserSession?: Session;

  private backgroundWindow?: BaseWindow;

  private presentation?: BrowserPresentation;

  private attachedTab?: BrowserTab;

  private busyThreads = new Set<string>();

  private runningTabs = new Map<string, string>();

  private runs = new Map<string, AbortController>();

  private disposed = false;

  private deletedThreads = new Set<string>();

  private proxy?: ProxyConfig;

  private proxyReady = Promise.resolve();

  private profileReady = false;

  private generation = 0;

  setWindow(window?: BrowserWindow) {
    this.hideView();
    this.window = window;
    this.presentation = undefined;
    window?.once('close', () => {
      if (this.window === window) {
        this.hideView();
        this.presentation = undefined;
      }
    });
    if (window && !this.registered) {
      const handle = (channel: string, action: (...args: any[]) => any) => {
        ipcMain.handle(channel, (event, ...args) => {
          if (!this.window || this.window.isDestroyed()) {
            if (channel === ThreadBrowserChannel.Present) return undefined;
            throw new Error('The application window is closed.');
          }
          if (event.sender !== this.window.webContents)
            throw new Error(
              'Browser controls are only available to the application window.',
            );
          return action(...args);
        });
      };
      handle(ThreadBrowserChannel.State, (threadId: string) =>
        this.state(threadId),
      );
      handle(ThreadBrowserChannel.Action, (input: ThreadBrowserAction) =>
        this.action(input),
      );
      handle(ThreadBrowserChannel.Present, (input: BrowserPresentation) =>
        this.present(input),
      );
      this.registered = true;
    }
  }

  private assertThread(threadId: string) {
    if (this.disposed) throw new Error('The browser is shutting down.');
    if (this.deletedThreads.has(threadId))
      throw new Error('This chat thread was deleted.');
    return this.registry.thread(threadId);
  }

  private getSession() {
    if (!this.browserSession) {
      // Pages opened by window.open or target=_blank load before Electron
      // applies the session user agent and use the app-wide fallback instead.
      app.userAgentFallback = chromeUserAgent(app.userAgentFallback);
      // One persistent session for ALL browser tabs, regardless of chat/project.
      this.browserSession = session.fromPath(this.prepareProfile());
      this.browserSession.setUserAgent(
        chromeUserAgent(this.browserSession.getUserAgent()),
      );
      this.browserSession.setCertificateVerifyProc((_request, callback) =>
        callback(isInsecureTlsEnabled() ? 0 : -3),
      );
      // Chromium must not launch OS protocol handlers on its own; tabs decide
      // after a real user gesture, matching a normal browser.
      this.browserSession.setPermissionRequestHandler(
        (_wc, permission, callback) => {
          callback(permission !== 'openExternal');
        },
      );
      this.browserSession.setPermissionCheckHandler(
        (_wc, permission) => permission !== 'openExternal',
      );
      this.browserSession.webRequest.onBeforeRequest((details, callback) => {
        callback({ cancel: !isAllowedBrowserRequest(details.url) });
      });
      if (this.proxy)
        this.proxyReady = this.browserSession.setProxy(this.proxy);
      this.browserSession.on('will-download', (_event, item, wc) =>
        this.download(item, wc),
      );
    }
    return this.browserSession;
  }

  prepareProfile() {
    const root = app.getPath('userData');
    if (!this.profileReady) {
      migrateBrowserProfile(root);
      this.profileReady = true;
    }
    return browserProfilePath(root);
  }

  userAgent() {
    return this.getSession().getUserAgent();
  }

  overview() {
    const threads = [...this.registry.threads.keys()];
    const counts = threads.map((threadId) => this.listTabs(threadId).length);
    return {
      userDataPath: this.prepareProfile(),
      tabCount: counts.reduce((sum, count) => sum + count, 0),
      threadCount: counts.filter(Boolean).length,
      chromiumVersion: process.versions.chrome,
    };
  }

  closeAllTabs() {
    this.generation += 1;
    for (const [threadId, thread] of this.registry.threads) {
      this.closeThread(threadId);
      thread.automationTabId = undefined;
    }
  }

  /** The thread's live, non-transient tabs in creation order. */
  listTabs(threadId: string): BrowserTab[] {
    const thread = this.registry.threads.get(threadId);
    if (!thread) return [];
    return [...thread.tabs.values()]
      .map((tab) => tab.value)
      .filter((tab) => !tab.transient && !tab.closed);
  }

  state(threadId: string): ThreadBrowserState {
    const thread = this.assertThread(threadId);
    return {
      threadId,
      selectedTabId: thread.selectedTabId,
      automationTabId: thread.automationTabId,
      runningTabId: this.runningTabs.get(threadId),
      busy: this.busyThreads.has(threadId),
      tabs: this.listTabs(threadId).map((tab) => tab.state),
    };
  }

  private changed(threadId: string) {
    if (this.disposed || this.deletedThreads.has(threadId)) return;
    this.render();
    if (this.window && !this.window.isDestroyed())
      this.window.webContents.send(
        ThreadBrowserChannel.Changed,
        this.state(threadId),
      );
  }

  requestPreview(threadId: string) {
    if (this.window && !this.window.isDestroyed())
      this.window.webContents.send(ThreadBrowserChannel.Requested, {
        threadId,
      });
  }

  private makeTab(
    threadId: string,
    options?: BrowserWindowConstructorOptions & {
      /** Set by Electron for windows opened through `createWindow`. */
      webContents?: WebContents;
      transient?: boolean;
    },
  ) {
    const thread = this.assertThread(threadId);
    this.backgroundWindow ??= new BaseWindow({
      show: false,
      width: 1280,
      height: 800,
    });
    const { selectedTabId, automationTabId } = thread;
    const { value: tab } = this.registry.add(
      threadId,
      (id) =>
        new BrowserTab({
          threadId,
          id,
          session: this.getSession(),
          host: this.backgroundWindow!,
          transient: options?.transient,
          webContents: options?.webContents,
          webPreferences: options?.webPreferences,
          agentHandlesDialogs: (tabDebugger) =>
            this.busyThreads.has(threadId) && tabDebugger.hasClientSessions,
          openWindow: (windowOptions) =>
            this.makeTab(threadId, windowOptions).webContents,
        }),
    );
    if (options?.transient) {
      thread.selectedTabId = selectedTabId;
      thread.automationTabId = automationTabId;
    }
    tab.onDidChange(() => this.changed(threadId));
    once(tab.onDidClose, () => {
      if (this.attachedTab === tab) this.attachedTab = undefined;
      if (this.registry.threads.get(threadId)?.tabs.get(tab.id)?.value === tab)
        this.registry.remove(threadId, tab.id);
      this.changed(threadId);
    });
    if (!tab.transient) this.tabCreated.fire(tab);
    this.changed(threadId);
    return tab;
  }

  /** Opens a tab and starts loading; resolves once a renderer exists for it. */
  async createTab(threadId: string, url = 'about:blank') {
    const target = normalizeBrowserUrl(url);
    const tab = this.makeTab(threadId);
    if (target === 'about:blank') await this.load(tab, target);
    else void this.load(tab, target);
    return tab;
  }

  private async load(tab: BrowserTab, url: string) {
    try {
      await this.proxyReady;
      if (!tab.closed) await tab.loadURL(url);
    } catch (error) {
      if (!tab.closed && !isAbortedLoad(error)) {
        tab.error = (error as Error).message;
        this.changed(tab.threadId);
      }
    }
  }

  /** The thread's automation tab, or a specific tab it owns. */
  getTab(threadId: string, tabId?: string) {
    this.assertThread(threadId);
    const thread = this.registry.thread(threadId);
    if (!tabId && !thread.automationTabId)
      throw new Error(
        'No browser tab is open in this thread. Open a page first.',
      );
    const { value: tab } = this.registry.get(threadId, tabId);
    if (tab.closed || tab.transient)
      throw new Error(`Browser tab ${tab.id} is closed.`);
    return tab;
  }

  activateTab(threadId: string, tabId: string) {
    this.registry.select(threadId, tabId, true);
    this.changed(threadId);
  }

  async setProxy(proxy: ProxyConfig) {
    this.proxy = proxy;
    this.proxyReady = this.browserSession?.setProxy(proxy) ?? Promise.resolve();
    await this.proxyReady;
  }

  setRunningTab(threadId: string, tabId: string) {
    this.getTab(threadId, tabId);
    this.runningTabs.set(threadId, tabId);
    this.changed(threadId);
  }

  /**
   * Runs an action with the thread's browser marked busy. Actions of one
   * thread run one at a time; the UI's stop button and `timeout` abort it.
   */
  async run<R>(
    threadId: string,
    action: (signal: AbortSignal) => Promise<R>,
    options?: { signal?: AbortSignal; timeout?: number },
  ): Promise<R> {
    const { generation } = this;
    return this.registry.run(
      threadId,
      async () => {
        this.assertThread(threadId);
        if (generation !== this.generation)
          throw new Error('Browser action cancelled by closing all tabs.');
        const controller = new AbortController();
        const signal = AbortSignal.any([
          controller.signal,
          ...(options?.signal ? [options.signal] : []),
        ]);
        const timer =
          options?.timeout && options.timeout > 0
            ? setTimeout(
                () =>
                  controller.abort(
                    new Error(
                      `Browser action timed out after ${options.timeout}ms.`,
                    ),
                  ),
                options.timeout,
              )
            : undefined;
        // The action may ignore the signal, so cancellation must also settle run().
        const cancelled = new Promise<never>((_resolve, reject) => {
          const abort = () =>
            reject(
              signal.reason instanceof Error
                ? signal.reason
                : new Error('Browser action cancelled.'),
            );
          if (signal.aborted) abort();
          else signal.addEventListener('abort', abort, { once: true });
        });
        cancelled.catch(() => undefined);
        this.runs.set(threadId, controller);
        this.busyThreads.add(threadId);
        this.changed(threadId);
        try {
          return await Promise.race([action(signal), cancelled]);
        } finally {
          clearTimeout(timer);
          if (this.runs.get(threadId) === controller)
            this.runs.delete(threadId);
          this.busyThreads.delete(threadId);
          this.runningTabs.delete(threadId);
          this.changed(threadId);
        }
      },
      options?.signal,
    );
  }

  /** WebFetch uses a temporary owned page in the same Session without switching tabs. */
  async readPage(
    threadId: string | undefined,
    url: string,
    signal?: AbortSignal,
  ) {
    const owner = threadId || `web-fetch:${randomUUID()}`;
    try {
      return await this.run(
        owner,
        async (runSignal) => {
          const tab = this.makeTab(owner, { transient: true });
          try {
            await this.proxyReady;
            if (runSignal.aborted) throw new Error('Web fetch cancelled.');
            return await readBrowserPage(
              tab.webContents,
              normalizeBrowserUrl(url),
              runSignal,
            );
          } finally {
            tab.close();
          }
        },
        { signal },
      );
    } finally {
      if (!threadId) this.registry.threads.delete(owner);
    }
  }

  closeTab(threadId: string, tabId: string) {
    const { value: tab } = this.registry.remove(threadId, tabId);
    tab.close();
    this.changed(threadId);
  }

  closeThread(threadId: string, deleted = false) {
    const thread = this.registry.threads.get(threadId);
    this.runs.get(threadId)?.abort();
    if (thread)
      for (const id of [...thread.tabs.keys()]) this.closeTab(threadId, id);
    this.threadClosed.fire(threadId);
    if (deleted) {
      this.deletedThreads.add(threadId);
      this.registry.threads.delete(threadId);
      this.threadDeleted.fire(threadId);
    }
  }

  async action(input: ThreadBrowserAction) {
    const thread = this.assertThread(input.threadId);
    if (input.action === 'select') {
      this.registry.select(input.threadId, input.tabId!); // Presentation only.
      this.changed(input.threadId);
    } else if (input.action === 'close')
      this.closeTab(input.threadId, input.tabId!);
    else if (input.action === 'stop') {
      this.runs.get(input.threadId)?.abort();
      this.getTab(input.threadId, input.tabId ?? thread.selectedTabId).stop();
      this.changed(input.threadId);
    } else
      await this.run(input.threadId, async () => {
        if (input.action === 'new') {
          await this.createTab(input.threadId, input.url || 'about:blank');
          return;
        }
        const tab = this.getTab(
          input.threadId,
          input.tabId ?? thread.selectedTabId,
        );
        if (input.action === 'navigate') {
          await this.proxyReady;
          await tab.loadURL(normalizeBrowserUrl(input.url ?? ''));
        } else if (input.action === 'back') tab.goBack();
        else if (input.action === 'forward') tab.goForward();
        else if (input.action === 'reload') tab.reload();
      });
    return this.state(input.threadId);
  }

  present(input: BrowserPresentation) {
    if (!input.visible) {
      if (
        this.presentation?.ownerId === input.ownerId &&
        this.presentation.threadId === input.threadId
      ) {
        this.presentation = undefined;
        this.hideView();
      }
      return;
    }
    this.assertThread(input.threadId);
    if (
      !input.bounds ||
      Object.values(input.bounds).some((value) => !Number.isFinite(value))
    )
      throw new Error('Invalid browser bounds.');
    this.presentation = input;
    this.render();
  }

  private hideView() {
    const tab = this.attachedTab;
    this.attachedTab = undefined;
    if (tab && !tab.closed) tab.moveTo(this.backgroundWindow);
  }

  private render() {
    const { presentation } = this;
    if (!presentation || !this.window || this.window.isDestroyed()) return;
    const thread = this.registry.threads.get(presentation.threadId);
    const tab = thread?.selectedTabId
      ? thread.tabs.get(thread.selectedTabId)?.value
      : undefined;
    if (!tab || tab.closed || tab.transient || !presentation.bounds) {
      this.hideView();
      return;
    }
    if (this.attachedTab !== tab) {
      this.hideView();
      tab.moveTo(this.window);
      this.attachedTab = tab;
    }
    const zoom = this.window.webContents.getZoomFactor();
    const { x, y, width, height } = presentation.bounds;
    tab.view.setBounds({
      x: Math.round(x * zoom),
      y: Math.round(y * zoom),
      width: Math.max(1, Math.round(width * zoom)),
      height: Math.max(1, Math.round(height * zoom)),
    });
  }

  private download(item: DownloadItem, wc: WebContents) {
    for (const [threadId, thread] of this.registry.threads) {
      const tab = [...thread.tabs.values()].find(
        (entry) => entry.value.webContents === wc,
      )?.value;
      if (!tab) continue;
      // Downloads the user starts keep Electron's save dialog.
      if (!this.busyThreads.has(threadId) || !tab.debugger.hasClientSessions)
        return;
      const savePath = availablePath(
        app.getPath('downloads'),
        item.getFilename(),
      );
      item.setSavePath(savePath);
      item.once('done', (_event, state) =>
        this.downloaded.fire({
          threadId,
          tabId: tab.id,
          url: item.getURL(),
          path: savePath,
          state,
        }),
      );
      return;
    }
  }

  async dispose() {
    if (this.disposed) return;
    this.setWindow(undefined);
    for (const threadId of [...this.registry.threads.keys()])
      this.closeThread(threadId);
    this.disposed = true;
    this.hideView();
    this.backgroundWindow?.close();
    this.backgroundWindow = undefined;
    this.tabCreated.dispose();
    this.threadClosed.dispose();
    this.threadDeleted.dispose();
    this.downloaded.dispose();
  }
}

export const threadBrowserManager = new ThreadBrowserManager();
