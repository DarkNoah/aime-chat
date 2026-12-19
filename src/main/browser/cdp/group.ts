// Portions adapted from Microsoft VS Code (src/vs/platform/browserView).
// Copyright (c) Microsoft Corporation. Licensed under the MIT License.
/* eslint-disable no-void -- Tabs join the group in the background. */
import { randomUUID } from 'node:crypto';
import type { BrowserTab } from '../tab';
import { Event, once, Unsubscribe } from '../event';
import { CdpBrowserProxy } from './proxy';
import { TabCdpTarget } from './target';
import { CdpBrowserTarget, CdpError, CdpTarget, CdpTargetInfo } from './types';

/** All tabs share one persistent Electron session, exposed as one browser context. */
export const SHARED_BROWSER_CONTEXT_ID = 'aime-shared-electron';

const cookieMethods: Record<string, string> = {
  'Storage.getCookies': 'Network.getAllCookies',
  'Storage.setCookies': 'Network.setCookies',
  'Storage.clearCookies': 'Network.clearBrowserCookies',
};

export interface CdpTabHost {
  readonly onDidCreateTab: Event<BrowserTab>;
  /** The thread's live, non-transient tabs. */
  listTabs(threadId: string): BrowserTab[];
  createTab(threadId: string, url: string): Promise<BrowserTab>;
  activateTab(threadId: string, tabId: string): void;
  closeTab(threadId: string, tabId: string): void;
  userAgent(): string;
}

/**
 * The tabs of one chat thread exposed as a CDP browser. One group backs one
 * client connection, so each client only sees and controls its own thread.
 */
export class ThreadCdpGroup implements CdpBrowserTarget {
  readonly proxy = new CdpBrowserProxy(this);

  private readonly id = randomUUID();

  private readonly tabs = new Map<string, BrowserTab>();

  private readonly targets = new Map<string, TabCdpTarget>();

  private readonly pending = new Map<
    string,
    Promise<TabCdpTarget | undefined>
  >();

  private readonly listeners: Unsubscribe[] = [];

  private disposed = false;

  constructor(
    private readonly host: CdpTabHost,
    readonly threadId: string,
  ) {
    this.listeners.push(
      host.onDidCreateTab((tab) => {
        if (tab.threadId === threadId && !tab.transient)
          void this.addTab(tab).catch(() => undefined);
      }),
    );
  }

  async activate() {
    await Promise.all(
      this.host.listTabs(this.threadId).map((tab) => this.addTab(tab)),
    );
  }

  addTab(tab: BrowserTab): Promise<TabCdpTarget | undefined> {
    const existing = this.targets.get(tab.id);
    if (existing) return Promise.resolve(existing);
    const pending = this.pending.get(tab.id);
    if (pending) return pending;
    const addition = this.doAddTab(tab).finally(() => {
      if (this.pending.get(tab.id) === addition) this.pending.delete(tab.id);
    });
    this.pending.set(tab.id, addition);
    return addition;
  }

  private async doAddTab(tab: BrowserTab) {
    this.tabs.set(tab.id, tab);
    // Subscribe before awaiting so a close during the await is not missed.
    const unsubscribeClose = once(tab.onDidClose, () => this.removeTab(tab.id));
    const info = await tab.debugger.getTargetInfo();
    if (this.disposed || this.tabs.get(tab.id) !== tab) {
      unsubscribeClose();
      return undefined;
    }

    const target = new TabCdpTarget(
      tab.debugger,
      { ...info },
      { browserContextId: SHARED_BROWSER_CONTEXT_ID, aimeTabId: tab.id },
      true,
    );
    this.targets.set(tab.id, target);
    const subscriptions: Unsubscribe[] = [unsubscribeClose];
    once(target.onClose, () => {
      for (const unsubscribe of subscriptions) unsubscribe();
    });

    this.proxy.registerTarget(target);
    for (const subTarget of target.subTargets)
      this.proxy.registerTarget(subTarget);
    subscriptions.push(
      target.onDidAddSubTarget((subTarget) =>
        this.proxy.registerTarget(subTarget),
      ),
      // Sessions such as auto-attached workers never pass through the proxy.
      tab.debugger.onSessionCreated(({ session, waitingForDebugger }) =>
        this.proxy.notifySessionCreated(session, waitingForDebugger),
      ),
    );
    return target;
  }

  private removeTab(tabId: string) {
    this.tabs.delete(tabId);
    const target = this.targets.get(tabId);
    this.targets.delete(tabId);
    target?.dispose();
  }

  private tabOf(target: CdpTarget) {
    for (const [tabId, candidate] of this.targets)
      if (candidate === target) return this.tabs.get(tabId);
    throw new CdpError('Only page targets of this thread can be controlled.');
  }

  get targetInfo(): CdpTargetInfo {
    return {
      targetId: this.id,
      type: 'browser',
      title: `Chrome/${process.versions.chrome}`,
      url: '',
      attached: true,
      canAccessOpener: false,
    };
  }

  getVersion() {
    return {
      protocolVersion: '1.3',
      product: `Chrome/${process.versions.chrome}`,
      revision: '',
      userAgent: this.host.userAgent(),
      jsVersion: process.versions.v8,
    };
  }

  getWindowForTarget(target: CdpTarget) {
    const bounds = this.tabOf(target)!.view.getBounds();
    return {
      windowId: 1,
      bounds: {
        left: bounds.x,
        top: bounds.y,
        width: bounds.width,
        height: bounds.height,
        windowState: 'normal',
      },
    };
  }

  async createTarget(url: string, browserContextId?: string) {
    if (browserContextId && browserContextId !== SHARED_BROWSER_CONTEXT_ID)
      throw new CdpError(`Unknown browser context ${browserContextId}`);
    const tab = await this.host.createTab(this.threadId, url);
    const target = await this.addTab(tab);
    if (!target) throw new CdpError('Browser tab closed while opening.');
    return target;
  }

  activateTarget(target: CdpTarget) {
    this.host.activateTab(this.threadId, this.tabOf(target)!.id);
  }

  async closeTarget(target: CdpTarget) {
    const tab = this.tabOf(target)!;
    this.removeTab(tab.id);
    this.host.closeTab(this.threadId, tab.id);
    return true;
  }

  // eslint-disable-next-line class-methods-use-this
  getBrowserContexts() {
    return [SHARED_BROWSER_CONTEXT_ID];
  }

  // eslint-disable-next-line class-methods-use-this
  async createBrowserContext(): Promise<string> {
    throw new CdpError(
      'Isolated browser contexts are not supported: all tabs share one browser profile.',
    );
  }

  // eslint-disable-next-line class-methods-use-this
  async disposeBrowserContext(): Promise<void> {
    throw new CdpError('The shared browser context cannot be disposed.');
  }

  /** Electron cannot resolve the profile session at browser level, so cookies go through a page in it. */
  async sendStorageCommand(method: string, params: any) {
    const tab = [...this.tabs.values()].find((candidate) => !candidate.closed);
    if (!tab) throw new CdpError('No open browser tab to access cookies.');
    return tab.debugger.sendCommandRaw(
      cookieMethods[method],
      method === 'Storage.setCookies' ? { cookies: params.cookies } : {},
    );
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    for (const unsubscribe of this.listeners) unsubscribe();
    this.proxy.dispose();
    for (const target of this.targets.values()) target.dispose();
    this.targets.clear();
    this.tabs.clear();
  }
}
