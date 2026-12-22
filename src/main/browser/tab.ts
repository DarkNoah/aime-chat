/* eslint-disable no-void -- External protocol opens are fire-and-forget. */
import { shell, WebContentsView } from 'electron';
import type {
  BaseWindow,
  BrowserWindowConstructorOptions,
  Session,
  WebContents,
  WebPreferences,
} from 'electron';
import type { EventEmitter } from 'node:events';
import type { BrowserTabState } from '../../types/thread-browser';
import { TabDebugger } from './cdp/debugger';
import { Emitter } from './event';
import {
  canOpenExternalProtocol,
  hasRecentUserGesture,
  isInternalBrowserUrl,
  isUserGestureInput,
} from './protocol';

type DialogListener = (
  info: { dialogType: string; messageText: string },
  callback: (accept: boolean, text: string) => void,
) => void;

export interface BrowserTabOptions {
  threadId: string;
  id: string;
  session: Session;
  host: BaseWindow;
  transient?: boolean;
  webContents?: WebContents;
  webPreferences?: WebPreferences;
  /** Whether an automation client is answering this tab's JavaScript dialogs. */
  agentHandlesDialogs: (tabDebugger: TabDebugger) => boolean;
  openWindow: (options: BrowserWindowConstructorOptions) => WebContents;
}

/** One browser tab: a `WebContentsView` with its debugger, state and lifecycle. */
export class BrowserTab {
  readonly threadId: string;

  readonly id: string;

  readonly transient: boolean;

  readonly view: WebContentsView;

  readonly debugger: TabDebugger;

  error?: string;

  private readonly change = new Emitter<void>();

  readonly onDidChange = this.change.event;

  private readonly closeEmitter = new Emitter<void>();

  readonly onDidClose = this.closeEmitter.event;

  private host?: BaseWindow;

  private isClosed = false;

  private lastUserGestureAt = 0;

  constructor(private readonly options: BrowserTabOptions) {
    this.threadId = options.threadId;
    this.id = options.id;
    this.transient = !!options.transient;
    this.view = new WebContentsView({
      ...(options.webContents ? { webContents: options.webContents } : {}),
      webPreferences: {
        ...options.webPreferences,
        session: options.session,
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: true,
        webSecurity: true,
        preload: undefined,
        backgroundThrottling: false,
      },
    });
    this.view.setBounds({ x: 0, y: 0, width: 1280, height: 800 });
    this.moveTo(options.host);
    this.debugger = new TabDebugger(this.webContents);
    this.wireEvents();
  }

  get webContents() {
    return this.view.webContents;
  }

  get closed() {
    return this.isClosed || this.webContents.isDestroyed();
  }

  get state(): BrowserTabState {
    const wc = this.webContents;
    return {
      id: this.id,
      title: wc.getTitle(),
      url: wc.getURL() || 'about:blank',
      loading: wc.isLoading(),
      canGoBack: wc.navigationHistory.canGoBack(),
      canGoForward: wc.navigationHistory.canGoForward(),
      error: this.error,
    };
  }

  /** Re-parents the view, e.g. between the hidden host window and the app window. */
  moveTo(host: BaseWindow | undefined) {
    if (this.host === host) return;
    if (this.host && !this.host.isDestroyed())
      this.host.contentView.removeChildView(this.view);
    this.host = undefined;
    if (host && !host.isDestroyed() && !this.closed) {
      host.contentView.addChildView(this.view);
      this.host = host;
    }
  }

  isHostedBy(host: BaseWindow | undefined) {
    return !!host && this.host === host;
  }

  async loadURL(url: string) {
    this.error = undefined;
    await this.webContents.loadURL(url);
  }

  goBack() {
    if (this.webContents.navigationHistory.canGoBack())
      this.webContents.navigationHistory.goBack();
  }

  goForward() {
    if (this.webContents.navigationHistory.canGoForward())
      this.webContents.navigationHistory.goForward();
  }

  reload() {
    this.webContents.reload();
  }

  stop() {
    this.webContents.stop();
  }

  close() {
    if (this.isClosed) return;
    const wc = this.webContents;
    this.handleClosed();
    if (!wc.isDestroyed()) wc.close({ waitForBeforeUnload: false });
  }

  private handleClosed() {
    if (this.isClosed) return;
    this.isClosed = true;
    this.debugger.dispose();
    this.moveTo(undefined);
    this.closeEmitter.fire();
    this.closeEmitter.dispose();
    this.change.dispose();
  }

  private wireEvents() {
    const wc = this.webContents;
    const changed = () => {
      if (!this.isClosed) this.change.fire();
    };
    wc.on('did-start-loading', () => {
      this.error = undefined;
      changed();
    });
    wc.on('did-stop-loading', changed);
    wc.on('did-navigate', changed);
    wc.on('did-navigate-in-page', changed);
    wc.on('page-title-updated', changed);
    wc.on('did-fail-load', (_event, code, description, _url, mainFrame) => {
      if (mainFrame && code !== -3) {
        this.error = description;
        changed();
      }
    });
    wc.on('render-process-gone', (_event, details) => {
      this.error = `Page process exited: ${details.reason}`;
      changed();
    });
    // Leaving a page must never wait for a beforeunload prompt nobody can see.
    wc.on('will-prevent-unload', (event) => event.preventDefault());
    wc.on('input-event', (_event, input) => {
      if (isUserGestureInput(input.type)) this.lastUserGestureAt = Date.now();
    });
    // A custom scheme should never replace the current page.
    wc.on('will-frame-navigate', (event) => {
      this.guardExternalNavigation(event, event.url);
    });
    wc.on('will-redirect', (event) => {
      this.guardExternalNavigation(event, event.url);
    });
    wc.once('destroyed', () => this.handleClosed());
    wc.setWindowOpenHandler(({ url }) => this.handleWindowOpen(url));
    this.routeDialogs();
  }

  private guardExternalNavigation(
    event: { preventDefault: () => void },
    url: string,
  ) {
    if (isInternalBrowserUrl(url)) return;
    event.preventDefault();
    this.openExternalProtocol(url);
  }

  private handleWindowOpen(url: string) {
    if (this.transient) return { action: 'deny' as const };
    if (!isInternalBrowserUrl(url)) {
      this.openExternalProtocol(url);
      return { action: 'deny' as const };
    }
    return {
      action: 'allow' as const,
      outlivesOpener: true,
      createWindow: (options: BrowserWindowConstructorOptions) =>
        this.options.openWindow(options),
    };
  }

  /** Hand a clicked custom scheme to the OS; ignore silent page probes. */
  private openExternalProtocol(url: string) {
    if (
      !canOpenExternalProtocol(url) ||
      !hasRecentUserGesture(this.lastUserGestureAt)
    )
      return;
    void shell.openExternal(url).catch(() => undefined);
  }

  /**
   * While an agent drives the tab, JavaScript dialogs are left to its CDP
   * session (`Page.handleJavaScriptDialog`) instead of a native message box.
   */
  private routeDialogs() {
    const wc = this.webContents as unknown as EventEmitter;
    const native = wc.listeners('-run-dialog') as DialogListener[];
    wc.removeAllListeners('-run-dialog');
    wc.on('-run-dialog', ((info, callback) => {
      if (this.transient) {
        callback(false, '');
        return;
      }
      if (this.options.agentHandlesDialogs(this.debugger)) return;
      for (const listener of native) listener.call(wc, info, callback);
    }) as DialogListener);
  }
}
