// Portions adapted from Microsoft VS Code (src/vs/platform/browserView).
// Copyright (c) Microsoft Corporation. Licensed under the MIT License.
/* eslint-disable no-void, no-useless-constructor, no-empty-function -- CDP responses and events are asynchronous; the constructor only declares a parameter property. */
import { randomUUID } from 'node:crypto';
import { Emitter, Unsubscribe } from '../event';
import {
  CdpBrowserTarget,
  CdpConnection,
  CdpError,
  CdpErrorCode,
  CdpEvent,
  CdpRequest,
  CdpResponse,
  CdpTarget,
  invalidParams,
  methodNotFound,
} from './types';

/** The connection's implicit root session, which needs no attach. */
const ROOT_SESSION_ID = '';

interface BrowserSessionState {
  /** Session on which this browser session's lifecycle events are delivered. */
  lifecycleSessionId: string | undefined;
  discover: boolean;
  /** Attachments made for the session's auto-attach subscription, or `undefined` if it did not subscribe. */
  autoAttachments: Map<CdpTarget, Promise<CdpConnection>> | undefined;
  sessionIds: Set<string>;
}

function unsubscribeAll(map: Map<string, Unsubscribe[]>, id: string) {
  for (const unsubscribe of map.get(id) ?? []) unsubscribe();
  map.delete(id);
}

const newBrowserSession = (
  lifecycleSessionId?: string,
): BrowserSessionState => ({
  lifecycleSessionId,
  discover: false,
  autoAttachments: undefined,
  sessionIds: new Set(),
});

/**
 * Browser-level CDP endpoint over a set of targets. Implements the Browser and
 * Target domains itself and routes page-level commands to attached sessions,
 * so a client only ever sees the targets registered with it.
 */
export class CdpBrowserProxy {
  /**
   * `Target.setAutoAttach` and `Target.setDiscoverTargets` are per-session in
   * CDP, so each browser session's subscriptions are tracked separately.
   */
  private browserSessions = new Map<string, BrowserSessionState>([
    [ROOT_SESSION_ID, newBrowserSession()],
  ]);

  private sessions = new Map<string, CdpConnection>();

  private targets = new Map<string, CdpTarget>();

  private targetListeners = new Map<string, Unsubscribe[]>();

  private sessionListeners = new Map<string, Unsubscribe[]>();

  private readonly message = new Emitter<CdpResponse | CdpEvent>();

  readonly onMessage = this.message.event;

  private disposed = false;

  private readonly handlers = new Map<
    string,
    (params: any, sessionId?: string) => unknown
  >([
    ['Browser.close', () => ({})],
    ['Browser.getVersion', () => this.browserTarget.getVersion()],
    ['Browser.resetPermissions', () => ({})],
    [
      'Browser.getWindowForTarget',
      (p, s) => this.handleGetWindowForTarget(p, s),
    ],
    ['Browser.setDownloadBehavior', () => ({})],
    ['Browser.setWindowBounds', () => ({})],
    ['Target.activateTarget', (p) => this.handleActivateTarget(p)],
    ['Target.attachToTarget', (p, s) => this.handleAttachToTarget(p, s)],
    ['Target.closeTarget', (p) => this.handleCloseTarget(p)],
    [
      'Target.createBrowserContext',
      async () => ({
        browserContextId: await this.browserTarget.createBrowserContext(),
      }),
    ],
    ['Target.createTarget', (p) => this.handleCreateTarget(p)],
    ['Target.detachFromTarget', (p) => this.handleDetachFromTarget(p)],
    [
      'Target.disposeBrowserContext',
      async (p) => {
        await this.browserTarget.disposeBrowserContext(p.browserContextId);
        return {};
      },
    ],
    [
      'Target.getBrowserContexts',
      () => ({ browserContextIds: this.browserTarget.getBrowserContexts() }),
    ],
    [
      'Target.getTargets',
      () => ({
        targetInfos: [...this.targets.values()].map(
          (target) => target.targetInfo,
        ),
      }),
    ],
    ['Target.setAutoAttach', (p, s) => this.handleSetAutoAttach(p, s)],
    [
      'Target.setDiscoverTargets',
      (p, s) => this.handleSetDiscoverTargets(p, s),
    ],
    ['Target.attachToBrowserTarget', (_p, s) => this.handleAttachToBrowser(s)],
    ['Target.getTargetInfo', (p, s) => this.handleGetTargetInfo(p, s)],
    ...([
      'Storage.getCookies',
      'Storage.setCookies',
      'Storage.clearCookies',
    ].map(
      (method) =>
        [
          method,
          (p: any) => this.browserTarget.sendStorageCommand(method, p ?? {}),
        ] as const,
    ) as Array<[string, (params: any) => unknown]>),
  ]);

  constructor(private readonly browserTarget: CdpBrowserTarget) {}

  registerTarget(target: CdpTarget) {
    const { targetId } = target.targetInfo;
    if (this.disposed || this.targets.has(targetId)) return;
    this.targets.set(targetId, target);
    const listeners: Unsubscribe[] = [];
    this.targetListeners.set(targetId, listeners);

    listeners.push(
      target.onClose(() => {
        for (const [sessionId, state] of this.browserSessions) {
          state.autoAttachments?.delete(target);
          if (state.discover)
            this.sendEvent('Target.targetDestroyed', { targetId }, sessionId);
        }
        this.targets.delete(targetId);
        unsubscribeAll(this.targetListeners, targetId);
      }),
      target.onTargetInfoChanged((targetInfo) => {
        for (const [sessionId, state] of this.browserSessions)
          if (state.discover)
            this.sendEvent(
              'Target.targetInfoChanged',
              { targetInfo },
              sessionId,
            );
      }),
    );

    for (const session of target.sessions.values())
      this.registerSession(session, false);
    listeners.push(
      target.onSessionCreated(
        ({ session, waitingForDebugger, requesterSessionId }) =>
          this.registerSession(session, waitingForDebugger, requesterSessionId),
      ),
    );

    // Announce and attach only once the listeners are in place, so a session
    // created synchronously by the attach is still correlated to its requester.
    for (const [sessionId, state] of this.browserSessions) {
      if (state.discover)
        this.sendEvent(
          'Target.targetCreated',
          { targetInfo: target.targetInfo },
          sessionId,
        );
      if (state.autoAttachments)
        void this.autoAttachTarget(target, sessionId).catch(() => undefined);
    }
  }

  /** Sessions created upstream (e.g. auto-attached workers) are adopted when a known session owns them. */
  notifySessionCreated(session: CdpConnection, waitingForDebugger: boolean) {
    if (this.sessions.has(session.sessionId) || !session.parentSessionId)
      return;
    if (!this.sessions.has(session.parentSessionId)) return;
    this.targets
      .get(session.targetId)
      ?.notifySessionCreated(session, waitingForDebugger);
  }

  async sendCommand(method: string, params?: any, sessionId?: string) {
    const input = params ?? {};
    try {
      if (this.disposed) throw new CdpError('Browser connection is closed.');
      if (
        sessionId !== undefined &&
        !this.browserSessions.has(sessionId) &&
        !this.sessions.has(sessionId)
      )
        throw new CdpError(`Session not found: ${sessionId}`);

      if (
        this.browserSessions.has(sessionId ?? ROOT_SESSION_ID) ||
        method.startsWith('Browser.') ||
        method.startsWith('Target.')
      ) {
        const handler = this.handlers.get(method);
        if (!handler) throw methodNotFound(method);
        return await handler(input, sessionId);
      }

      const connection = this.sessions.get(sessionId!);
      if (!connection) throw new CdpError(`Session not found: ${sessionId}`);
      return (await connection.sendCommand(method, input)) ?? {};
    } catch (error) {
      if (error instanceof CdpError) throw error;
      throw new CdpError(
        error instanceof Error ? error.message : 'Unknown error',
      );
    }
  }

  /** Accepts a request from a message transport and delivers the reply through {@link onMessage}. */
  async sendMessage({ id, method, params, sessionId }: CdpRequest) {
    try {
      const result = await this.sendCommand(method, params, sessionId);
      this.message.fire({ id, result: result ?? {}, sessionId });
    } catch (error) {
      this.message.fire({
        id,
        error: {
          code:
            error instanceof CdpError ? error.code : CdpErrorCode.ServerError,
          message: (error as Error).message || 'Unknown error',
        },
        sessionId,
      });
    }
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    for (const id of [...this.targetListeners.keys()])
      unsubscribeAll(this.targetListeners, id);
    for (const id of [...this.sessionListeners.keys()])
      unsubscribeAll(this.sessionListeners, id);
    for (const session of this.sessions.values()) session.dispose();
    this.sessions.clear();
    this.targets.clear();
    this.browserSessions.clear();
    this.message.dispose();
  }

  private registerSession(
    session: CdpConnection,
    waitingForDebugger: boolean,
    requesterSessionId?: string,
  ) {
    if (this.disposed || this.sessions.has(session.sessionId)) return;
    const target = this.targets.get(session.targetId);
    if (!target)
      throw new CdpError(
        `Unable to resolve target for session ${session.sessionId}`,
      );

    const lifecycleSessionId = requesterSessionId ?? session.parentSessionId;
    const ownerSessionId = this.resolveBrowserSessionId(lifecycleSessionId);
    this.browserSessions.get(ownerSessionId)!.sessionIds.add(session.sessionId);
    this.sessions.set(session.sessionId, session);

    // Target domain events are suppressed: the proxy emits its own lifecycle events.
    this.sessionListeners.set(session.sessionId, [
      session.onEvent((event) => {
        if (event.method.startsWith('Target.')) return;
        this.sendEvent(
          event.method,
          event.params,
          event.sessionId || session.sessionId,
        );
      }),
      session.onClose(() => {
        this.browserSessions
          .get(ownerSessionId)
          ?.sessionIds.delete(session.sessionId);
        this.sessions.delete(session.sessionId);
        this.sendEvent(
          'Target.detachedFromTarget',
          { sessionId: session.sessionId, targetId: session.targetId },
          lifecycleSessionId,
        );
        unsubscribeAll(this.sessionListeners, session.sessionId);
      }),
    ]);

    this.sendEvent(
      'Target.attachedToTarget',
      {
        sessionId: session.sessionId,
        targetInfo: target.targetInfo,
        waitingForDebugger,
      },
      lifecycleSessionId,
    );
  }

  private resolveBrowserSessionId(sessionId: string | undefined) {
    if (this.browserSessions.has(sessionId ?? ROOT_SESSION_ID))
      return sessionId ?? ROOT_SESSION_ID;
    if (sessionId)
      for (const [browserSessionId, state] of this.browserSessions)
        if (state.sessionIds.has(sessionId)) return browserSessionId;
    return ROOT_SESSION_ID;
  }

  /** Events belong to the session the client subscribed from, so the destination is always explicit. */
  private sendEvent(
    method: string,
    params: unknown,
    sessionId: string | undefined,
  ) {
    if (this.disposed) return;
    this.message.fire({
      method,
      params,
      sessionId: sessionId === ROOT_SESSION_ID ? undefined : sessionId,
    });
  }

  private handleGetWindowForTarget(
    { targetId }: { targetId?: string },
    sessionId?: string,
  ) {
    const resolved =
      (sessionId && this.sessions.get(sessionId)?.targetId) ?? targetId;
    const target = resolved ? this.targets.get(resolved) : undefined;
    if (!target) throw new CdpError('Unable to resolve target');
    return this.browserTarget.getWindowForTarget(target);
  }

  private handleActivateTarget({ targetId }: { targetId: string }) {
    const target = this.targets.get(targetId);
    if (!target) throw new CdpError('Unable to resolve target');
    this.browserTarget.activateTarget(target);
    return {};
  }

  private handleAttachToBrowser(sessionId?: string) {
    if (sessionId !== undefined && sessionId !== ROOT_SESSION_ID)
      throw invalidParams(
        'attachToBrowserTarget is only supported from the root session',
      );
    // Each attach is its own session: subscriptions and detach are per-session.
    const browserSessionId = `browser-session-${randomUUID()}`;
    this.browserSessions.set(browserSessionId, newBrowserSession(sessionId));
    this.sendEvent(
      'Target.attachedToTarget',
      {
        sessionId: browserSessionId,
        targetInfo: this.browserTarget.targetInfo,
        waitingForDebugger: false,
      },
      sessionId,
    );
    return { sessionId: browserSessionId };
  }

  private async handleSetAutoAttach(
    params: { autoAttach?: boolean; flatten?: boolean },
    sessionId?: string,
  ) {
    const browserSession = this.browserSessions.get(
      sessionId ?? ROOT_SESSION_ID,
    );
    if (!browserSession) {
      const connection = this.sessions.get(sessionId!);
      if (!connection) throw new CdpError(`Session not found: ${sessionId}`);
      return connection.sendCommand('Target.setAutoAttach', params);
    }
    if (!params.flatten)
      throw invalidParams('Only auto-attach with flatten=true is supported');

    if (params.autoAttach) {
      browserSession.autoAttachments ??= new Map();
      await Promise.all(
        [...this.targets.values()].map((target) =>
          this.autoAttachTarget(target, sessionId ?? ROOT_SESSION_ID),
        ),
      );
    } else {
      const attachments = [...(browserSession.autoAttachments?.values() ?? [])];
      browserSession.autoAttachments = undefined;
      await Promise.all(
        attachments.map(async (attachment) => (await attachment).dispose()),
      );
    }
    return {};
  }

  private autoAttachTarget(target: CdpTarget, browserSessionId: string) {
    const attachments =
      this.browserSessions.get(browserSessionId)?.autoAttachments;
    if (!attachments)
      throw new CdpError(
        `Auto-attach is not enabled for session ${browserSessionId}`,
      );
    const existing = attachments.get(target);
    if (existing) return existing;
    const attachment = target.attach(browserSessionId).catch((error) => {
      if (attachments.get(target) === attachment) attachments.delete(target);
      throw error;
    });
    attachments.set(target, attachment);
    return attachment;
  }

  private handleSetDiscoverTargets(
    { discover = false }: { discover?: boolean },
    sessionId?: string,
  ) {
    const browserSession = this.browserSessions.get(
      sessionId ?? ROOT_SESSION_ID,
    );
    if (!browserSession) throw new CdpError(`Session not found: ${sessionId}`);
    if (discover !== browserSession.discover) {
      browserSession.discover = discover;
      if (discover)
        for (const target of this.targets.values())
          this.sendEvent(
            'Target.targetCreated',
            { targetInfo: target.targetInfo },
            sessionId,
          );
    }
    return {};
  }

  private handleGetTargetInfo(
    { targetId }: { targetId?: string },
    sessionId?: string,
  ) {
    const id =
      targetId ??
      (sessionId ? this.sessions.get(sessionId)?.targetId : undefined);
    if (!id) return { targetInfo: this.browserTarget.targetInfo };
    const target = this.targets.get(id);
    if (!target) throw new CdpError('Unable to resolve target');
    return { targetInfo: target.targetInfo };
  }

  private async handleAttachToTarget(
    { targetId, flatten }: { targetId: string; flatten?: boolean },
    sessionId?: string,
  ) {
    if (!flatten)
      throw invalidParams('Only attachToTarget with flatten=true is supported');
    const target = this.targets.get(targetId);
    if (!target) throw new CdpError('Unable to resolve target');
    const connection = await target.attach(sessionId);
    return { sessionId: connection.sessionId };
  }

  private async handleDetachFromTarget({ sessionId }: { sessionId: string }) {
    const browserSession = this.browserSessions.get(sessionId);
    if (browserSession && sessionId !== ROOT_SESSION_ID) {
      const attachments = [...(browserSession.autoAttachments?.values() ?? [])];
      await Promise.all(
        attachments.map(async (attachment) => (await attachment).dispose()),
      );
      for (const owned of [...browserSession.sessionIds])
        this.sessions.get(owned)?.dispose();
      this.sendEvent(
        'Target.detachedFromTarget',
        { sessionId, targetId: this.browserTarget.targetInfo.targetId },
        browserSession.lifecycleSessionId,
      );
      this.browserSessions.delete(sessionId);
      return {};
    }
    const connection = this.sessions.get(sessionId);
    if (!connection) throw new CdpError(`Session not found: ${sessionId}`);
    connection.dispose();
    return {};
  }

  private async handleCreateTarget({
    url,
    browserContextId,
  }: {
    url?: string;
    browserContextId?: string;
  }) {
    const target = await this.browserTarget.createTarget(
      url || 'about:blank',
      browserContextId,
    );
    this.registerTarget(target);
    // Playwright expects the attachment to happen before createTarget returns.
    await Promise.all(
      [...this.browserSessions]
        .filter(([, state]) => state.autoAttachments)
        .map(([id]) => this.autoAttachTarget(target, id)),
    );
    return { targetId: target.targetInfo.targetId };
  }

  private async handleCloseTarget({ targetId }: { targetId: string }) {
    const target = this.targets.get(targetId);
    if (!target) return { success: false };
    try {
      return { success: await this.browserTarget.closeTarget(target) };
    } catch {
      return { success: false };
    }
  }
}
