// Portions adapted from Microsoft VS Code (src/vs/platform/browserView).
// Copyright (c) Microsoft Corporation. Licensed under the MIT License.
/* eslint-disable no-void, max-classes-per-file, no-useless-constructor, no-empty-function -- Detach notifications are fire-and-forget; the session class is private to its debugger and uses parameter properties. */
import type { Debugger, WebContents } from 'electron';
import { Emitter } from '../event';
import { CdpConnection, CdpEvent, CdpTargetInfo } from './types';

/** A child CDP session; commands go through the debugger that owns it. */
class DebugSession implements CdpConnection {
  private readonly event = new Emitter<CdpEvent>();

  readonly onEvent = this.event.event;

  private readonly close = new Emitter<void>();

  readonly onClose = this.close.event;

  private disposed = false;

  constructor(
    readonly parentSessionId: string | undefined,
    readonly sessionId: string,
    readonly targetId: string,
    private readonly send: (
      method: string,
      params: unknown,
      sessionId: string,
    ) => Promise<unknown>,
  ) {}

  get closed() {
    return this.disposed;
  }

  emitEvent(event: CdpEvent) {
    this.event.fire(event);
  }

  sendCommand(method: string, params?: unknown) {
    return this.send(method, params, this.sessionId);
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.close.fire();
    this.event.dispose();
    this.close.dispose();
  }
}

/**
 * CDP transport for one tab, backed by its Electron debugger.
 *
 * The Electron root session stays private. Every client gets its own child
 * session via `Target.attachToTarget({ flatten: true })`, so clients never
 * share `Page.enable` state or each other's events.
 */
export class TabDebugger {
  private readonly sessions = new Map<string, DebugSession>();

  private readonly knownTargetInfos = new Map<string, CdpTargetInfo>();

  private readonly sessionCreated = new Emitter<{
    session: CdpConnection;
    waitingForDebugger: boolean;
  }>();

  readonly onSessionCreated = this.sessionCreated.event;

  private readonly targetDiscovered = new Emitter<CdpTargetInfo>();

  readonly onTargetDiscovered = this.targetDiscovered.event;

  private readonly targetDestroyed = new Emitter<string>();

  readonly onTargetDestroyed = this.targetDestroyed.event;

  private readonly targetInfoChanged = new Emitter<CdpTargetInfo>();

  readonly onTargetInfoChanged = this.targetInfoChanged.event;

  private readonly rootEvent = new Emitter<CdpEvent>();

  /** Events of the private root session, for trusted internal callers. */
  readonly onRootEvent = this.rootEvent.event;

  private readonly electronDebugger: Debugger;

  private targetId?: string;

  private disposed = false;

  constructor(private readonly webContents: WebContents) {
    this.electronDebugger = webContents.debugger;
  }

  get knownTargets(): ReadonlyMap<string, CdpTargetInfo> {
    return this.knownTargetInfos;
  }

  /** Whether a client (not this class) currently holds a session on the page. */
  get hasClientSessions() {
    return [...this.sessions.values()].some(
      (session) => !session.closed && session.targetId === this.targetId,
    );
  }

  async getTargetInfo(): Promise<CdpTargetInfo> {
    this.ensureAttached();
    const { targetInfo } = (await this.electronDebugger.sendCommand(
      'Target.getTargetInfo',
    )) as { targetInfo: CdpTargetInfo };
    this.targetId = targetInfo.targetId;
    return targetInfo;
  }

  async attachToTarget(targetId: string): Promise<CdpConnection> {
    this.ensureAttached();
    const { sessionId } = (await this.electronDebugger.sendCommand(
      'Target.attachToTarget',
      { targetId, flatten: true },
    )) as { sessionId: string };
    // Chromium announces the session before it answers the attach.
    const session = this.sessions.get(sessionId);
    if (!session || session.closed)
      throw new Error(`Failed to attach to target ${targetId}`);
    return session;
  }

  sendCommand(method: string, params?: unknown, sessionId?: string) {
    // This crashes Electron in some circumstances. Don't pass it through.
    if (method === 'Emulation.setDeviceMetricsOverride')
      return Promise.resolve({});
    return this.sendCommandRaw(method, params, sessionId);
  }

  sendCommandRaw(method: string, params?: unknown, sessionId?: string) {
    this.ensureAttached();
    return this.electronDebugger.sendCommand(
      method,
      params as any,
      sessionId,
    ) as Promise<unknown>;
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.closeAllSessions();
    try {
      if (!this.webContents.isDestroyed() && this.electronDebugger.isAttached())
        this.electronDebugger.detach();
    } catch {
      // The page may already be tearing down.
    }
    this.electronDebugger.removeListener('message', this.handleMessage);
    this.electronDebugger.removeListener('detach', this.handleDetach);
    for (const emitter of [
      this.sessionCreated,
      this.targetDiscovered,
      this.targetDestroyed,
      this.targetInfoChanged,
      this.rootEvent,
    ])
      emitter.dispose();
  }

  private ensureAttached() {
    if (this.disposed) throw new Error('Browser tab debugger is disposed.');
    if (this.webContents.isDestroyed())
      throw new Error('Browser tab is closed.');
    if (this.electronDebugger.isAttached()) return;

    this.electronDebugger.on('message', this.handleMessage);
    this.electronDebugger.on('detach', this.handleDetach);
    this.electronDebugger.attach('1.3');
    // Auto-attach reports descendants (iframes, workers) with their ancestry;
    // plain discovery would also include other pages and the app's own windows.
    this.electronDebugger
      .sendCommand('Target.setAutoAttach', {
        autoAttach: true,
        flatten: true,
        waitForDebuggerOnStart: false,
      })
      .catch(() => undefined);
    // Discovery is still needed for title and URL updates.
    this.electronDebugger
      .sendCommand('Target.setDiscoverTargets', { discover: true })
      .catch(() => undefined);
  }

  private readonly handleDetach = () => {
    this.electronDebugger.removeListener('message', this.handleMessage);
    this.electronDebugger.removeListener('detach', this.handleDetach);
    this.closeAllSessions();
  };

  /** Forget the session first so its close listener never echoes a native detach. */
  private forgetSession(sessionId: string) {
    const session = this.sessions.get(sessionId);
    this.sessions.delete(sessionId);
    session?.dispose();
  }

  private closeAllSessions() {
    for (const id of [...this.sessions.keys()]) this.forgetSession(id);
    for (const targetId of [...this.knownTargetInfos.keys()]) {
      this.knownTargetInfos.delete(targetId);
      this.targetDestroyed.fire(targetId);
    }
  }

  private readonly handleMessage = (
    _event: unknown,
    method: string,
    params: any,
    sessionId?: string,
  ) => {
    if (method === 'Target.attachedToTarget') {
      this.registerSession(
        params.sessionId,
        params.targetInfo,
        params.waitingForDebugger,
        sessionId || undefined,
      );
    } else if (method === 'Target.detachedFromTarget') {
      this.forgetSession(params.sessionId);
    } else if (method === 'Target.targetDestroyed') {
      this.destroyTarget(params.targetId);
    } else if (method === 'Target.targetInfoChanged' && !sessionId) {
      const info = params.targetInfo as CdpTargetInfo;
      if (this.knownTargetInfos.has(info.targetId)) {
        this.knownTargetInfos.set(info.targetId, info);
        this.targetInfoChanged.fire(info);
      } else if (info.targetId === this.targetId) {
        this.targetInfoChanged.fire(info);
      }
    }

    if (!sessionId) {
      this.rootEvent.fire({ method, params });
      return;
    }
    this.sessions.get(sessionId)?.emitEvent({ method, params, sessionId });
  };

  /** Sessions of a destroyed target close before listeners hear about it, so none observe stale sessions. */
  private destroyTarget(targetId: string) {
    for (const session of [...this.sessions.values()])
      if (session.targetId === targetId) this.forgetSession(session.sessionId);
    if (this.knownTargetInfos.delete(targetId))
      this.targetDestroyed.fire(targetId);
  }

  private registerSession(
    sessionId: string,
    targetInfo: CdpTargetInfo,
    waitingForDebugger: boolean,
    parentSessionId: string | undefined,
  ) {
    if (
      targetInfo.targetId !== this.targetId &&
      !this.knownTargetInfos.has(targetInfo.targetId)
    ) {
      this.knownTargetInfos.set(targetInfo.targetId, targetInfo);
      this.targetDiscovered.fire(targetInfo);
    }
    if (this.sessions.has(sessionId)) return;

    const session = new DebugSession(
      parentSessionId,
      sessionId,
      targetInfo.targetId,
      (method, params, id) => this.sendCommand(method, params, id),
    );
    this.sessions.set(sessionId, session);
    session.onClose(() => {
      if (this.sessions.get(sessionId) !== session) return;
      // Playwright can release a service worker inside Target.attachedToTarget.
      // Even microtasks can run before Chromium finishes AutoAttach. Detaching
      // there frees the native session while Chromium is still using it.
      setImmediate(() => {
        // Chromium may already have detached it or destroyed the target.
        if (this.sessions.get(sessionId) !== session) return;
        this.sessions.delete(sessionId);
        if (
          this.disposed ||
          this.webContents.isDestroyed() ||
          !this.electronDebugger.isAttached()
        )
          return;
        void this.electronDebugger
          .sendCommand(
            'Target.detachFromTarget',
            { sessionId },
            parentSessionId,
          )
          .catch(() => undefined);
      });
    });
    this.sessionCreated.fire({ session, waitingForDebugger });
  }
}
