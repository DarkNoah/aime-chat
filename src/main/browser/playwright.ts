// Portions adapted from Microsoft VS Code (src/vs/platform/browserView/node/playwrightService.ts).
// Copyright (c) Microsoft Corporation. Licensed under the MIT License.
/* eslint-disable no-void, max-classes-per-file -- Page discovery runs in the background; connections are private to the service. */
import { chromium } from 'playwright';
import type {
  Browser,
  BrowserContext,
  ConnectOverCDPTransport,
  Page,
} from 'playwright';
import { ThreadCdpGroup } from './cdp/group';
import type { CdpRequest } from './cdp/types';
import { threadBrowserManager, ThreadBrowserManager } from './manager';
import { networkLog, networkRecorder } from './network';
import { PlaywrightTab } from './playwright-tab';

const INACTIVITY_MS = 30 * 60 * 1000;

const PAGE_DISCOVERY_MS = 10000;

const isCdpRequest = (message: unknown): message is CdpRequest =>
  !!message &&
  typeof message === 'object' &&
  typeof (message as CdpRequest).id === 'number' &&
  typeof (message as CdpRequest).method === 'string';

/** One in-process Playwright connection that sees exactly one thread's tabs. */
class PlaywrightConnection {
  private readonly tabs = new Map<string, PlaywrightTab>();

  private readonly pageTabs = new Map<Page, string>();

  private readonly discoveries = new Map<Page, Promise<string>>();

  private readonly contexts = new Set<BrowserContext>();

  constructor(
    readonly threadId: string,
    readonly browser: Browser,
    readonly group: ThreadCdpGroup,
  ) {
    this.scan();
  }

  async tab(tabId: string, timeout = PAGE_DISCOVERY_MS) {
    const deadline = Date.now() + timeout;
    for (;;) {
      const found = this.tabs.get(tabId);
      if (found && !found.page.isClosed()) return found;
      this.scan();
      // eslint-disable-next-line no-await-in-loop
      await Promise.allSettled([...this.discoveries.values()]);
      const discovered = this.tabs.get(tabId);
      if (discovered && !discovered.page.isClosed()) return discovered;
      if (Date.now() >= deadline || !this.browser.isConnected())
        return undefined;
      // eslint-disable-next-line no-await-in-loop
      await new Promise((resolve) => {
        setTimeout(resolve, 50);
      });
    }
  }

  tabById(tabId: string) {
    return this.tabs.get(tabId);
  }

  private scan() {
    for (const context of this.browser.contexts()) {
      if (!this.contexts.has(context)) {
        this.contexts.add(context);
        context.on(
          'page',
          (page) => void this.discover(page).catch(() => undefined),
        );
      }
      for (const page of context.pages())
        void this.discover(page).catch(() => undefined);
    }
  }

  private discover(page: Page) {
    const known = this.pageTabs.get(page);
    if (known) return Promise.resolve(known);
    const pending = this.discoveries.get(page);
    if (pending) return pending;
    const discovery = this.resolve(page).finally(() => {
      if (this.discoveries.get(page) === discovery)
        this.discoveries.delete(page);
    });
    this.discoveries.set(page, discovery);
    return discovery;
  }

  private async resolve(page: Page) {
    page.setDefaultTimeout(10000);
    page.setDefaultNavigationTimeout(30000);
    const session = await page.context().newCDPSession(page);
    let tabId: string;
    try {
      const { targetInfo } = (await session.send(
        'Target.getTargetInfo' as any,
      )) as { targetInfo: { aimeTabId?: string } };
      tabId = targetInfo.aimeTabId ?? '';
    } finally {
      await session.detach().catch(() => undefined);
    }
    if (!tabId) throw new Error('Page is not a browser tab of this thread.');
    if (page.isClosed()) throw new Error(`Tab ${tabId} closed.`);
    const tab = new PlaywrightTab(page, tabId);
    this.tabs.get(tabId)?.dispose();
    this.tabs.set(tabId, tab);
    this.pageTabs.set(page, tabId);
    networkRecorder.track(this.threadId, tabId, page);
    page.once('close', () => {
      this.pageTabs.delete(page);
      if (this.tabs.get(tabId) === tab) this.tabs.delete(tabId);
      tab.dispose();
    });
    return tabId;
  }

  dispose() {
    for (const tab of this.tabs.values()) tab.dispose();
    this.tabs.clear();
    void this.browser.close().catch(() => undefined);
    this.group.dispose();
  }
}

/**
 * Drives thread tabs with Playwright, connected in-process to each thread's
 * CDP proxy: no debugging port, and a thread can never reach another's tabs.
 */
export class BrowserAutomation {
  private readonly connections = new Map<
    string,
    Promise<PlaywrightConnection>
  >();

  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();

  constructor(private readonly manager: ThreadBrowserManager) {
    manager.onDidCloseThread((threadId) => this.disconnect(threadId));
    manager.onDidDeleteThread((threadId) => networkLog.removeThread(threadId));
    // Pages are only observed through a connection, so capture connects as soon as a tab exists.
    manager.onDidCreateTab((tab) => {
      if (networkLog.isActive(tab.threadId))
        void this.connect(tab.threadId).catch(() => undefined);
    });
    manager.onDidDownload(async (download) => {
      const connection = await this.connections
        .get(download.threadId)
        ?.catch(() => undefined);
      connection
        ?.tabById(download.tabId)
        ?.log(
          'download',
          download.state === 'completed'
            ? `Downloaded ${download.url} to ${download.path}`
            : `Download of ${download.url} ${download.state}`,
        );
    });
  }

  /** The Playwright view of a thread tab, connecting the thread on first use. */
  async tab(threadId: string, tabId: string) {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      // eslint-disable-next-line no-await-in-loop
      const connection = await this.connect(threadId);
      // eslint-disable-next-line no-await-in-loop
      const tab = await connection.tab(tabId);
      if (tab) return tab;
      // A stale connection (e.g. after a renderer crash) is rebuilt once.
      this.disconnect(threadId);
    }
    throw new Error(`Browser tab ${tabId} is not available for automation.`);
  }

  /** Starts recording the thread's network traffic, connecting to its open tabs. */
  async startCapture(threadId: string, options?: { clear?: boolean }) {
    const result = networkLog.start(threadId, options);
    if (this.manager.listTabs(threadId).length) await this.connect(threadId);
    return result;
  }

  private connect(threadId: string) {
    this.touch(threadId);
    let connection = this.connections.get(threadId);
    if (!connection) {
      connection = this.createConnection(threadId);
      this.connections.set(threadId, connection);
      connection.catch(() => {
        if (this.connections.get(threadId) === connection)
          this.connections.delete(threadId);
      });
    }
    return connection;
  }

  private async createConnection(threadId: string) {
    const group = new ThreadCdpGroup(this.manager, threadId);
    try {
      await group.activate();
      let unsubscribe = () => {};
      const transport: ConnectOverCDPTransport = {
        send(message) {
          if (!isCdpRequest(message))
            throw new Error('Unexpected CDP transport payload.');
          void group.proxy.sendMessage(message);
        },
        close() {
          unsubscribe();
          this.onclose?.();
        },
      };
      unsubscribe = group.proxy.onMessage((message) =>
        transport.onmessage?.(message),
      );
      const browser = await chromium.connectOverCDP(transport);
      const connection = new PlaywrightConnection(threadId, browser, group);
      browser.on('disconnected', () => {
        void this.connections.get(threadId)?.then((current) => {
          if (current === connection) this.disconnect(threadId);
          return undefined;
        });
      });
      return connection;
    } catch (error) {
      group.dispose();
      throw error;
    }
  }

  private touch(threadId: string) {
    clearTimeout(this.timers.get(threadId));
    this.timers.set(
      threadId,
      setTimeout(() => {
        if (networkLog.isActive(threadId)) this.touch(threadId);
        else this.disconnect(threadId);
      }, INACTIVITY_MS),
    );
  }

  disconnect(threadId: string) {
    clearTimeout(this.timers.get(threadId));
    this.timers.delete(threadId);
    const connection = this.connections.get(threadId);
    if (!connection) return;
    this.connections.delete(threadId);
    void connection.then((value) => value.dispose()).catch(() => undefined);
  }

  dispose() {
    for (const threadId of [...this.connections.keys()])
      this.disconnect(threadId);
  }
}

export const browserAutomation = new BrowserAutomation(threadBrowserManager);
