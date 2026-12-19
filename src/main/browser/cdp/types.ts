// Portions adapted from Microsoft VS Code (src/vs/platform/browserView).
// Copyright (c) Microsoft Corporation. Licensed under the MIT License.
import type { Event } from '../event';

export const CdpErrorCode = {
  MethodNotFound: -32601,
  InvalidParams: -32602,
  ServerError: -32000,
} as const;

export class CdpError extends Error {
  constructor(
    message: string,
    readonly code: number = CdpErrorCode.ServerError,
  ) {
    super(message);
    this.name = 'CdpError';
  }
}

export const methodNotFound = (method: string) =>
  new CdpError(`Method not found: ${method}`, CdpErrorCode.MethodNotFound);

export const invalidParams = (message: string) =>
  new CdpError(message, CdpErrorCode.InvalidParams);

export interface CdpRequest {
  id: number;
  method: string;
  params?: unknown;
  sessionId?: string;
}

export interface CdpResponse {
  id: number;
  result?: unknown;
  error?: { code: number; message: string };
  sessionId?: string;
}

export interface CdpEvent {
  method: string;
  params: unknown;
  sessionId?: string;
}

export interface CdpTargetInfo {
  targetId: string;
  type: string;
  title: string;
  url: string;
  attached: boolean;
  canAccessOpener: boolean;
  browserContextId?: string;
  /** The thread-scoped tab ID, so clients can map a CDP page to a tab. */
  aimeTabId?: string;
}

/** A bidirectional CDP session: commands go out, events come back. */
export interface CdpConnection {
  readonly parentSessionId?: string;
  readonly sessionId: string;
  readonly targetId: string;
  readonly onEvent: Event<CdpEvent>;
  readonly onClose: Event<void>;
  sendCommand(method: string, params?: unknown): Promise<unknown>;
  dispose(): void;
}

export interface CdpSessionCreated {
  session: CdpConnection;
  waitingForDebugger: boolean;
  /** The client session the attach was made for, used to route lifecycle events back. */
  requesterSessionId?: string;
}

/** A debuggable target (page, iframe, worker) that clients can attach to. */
export interface CdpTarget {
  readonly targetInfo: CdpTargetInfo;
  readonly onTargetInfoChanged: Event<CdpTargetInfo>;
  readonly sessions: ReadonlyMap<string, CdpConnection>;
  readonly onSessionCreated: Event<CdpSessionCreated>;
  readonly onClose: Event<void>;
  attach(requesterSessionId?: string): Promise<CdpConnection>;
  notifySessionCreated(
    session: CdpConnection,
    waitingForDebugger: boolean,
    requesterSessionId?: string,
  ): void;
  dispose(): void;
}

export interface CdpWindowBounds {
  left: number;
  top: number;
  width: number;
  height: number;
  windowState: string;
}

/** The browser-level side of a CDP endpoint: version, targets and contexts. */
export interface CdpBrowserTarget {
  readonly targetInfo: CdpTargetInfo;
  getVersion(): object;
  getWindowForTarget(target: CdpTarget): {
    windowId: number;
    bounds: CdpWindowBounds;
  };
  createTarget(url: string, browserContextId?: string): Promise<CdpTarget>;
  activateTarget(target: CdpTarget): void;
  closeTarget(target: CdpTarget): Promise<boolean>;
  getBrowserContexts(): string[];
  createBrowserContext(): Promise<string>;
  disposeBrowserContext(browserContextId: string): Promise<void>;
  /** Browser-level `Storage.*Cookies` commands, which Electron cannot route to a custom session. */
  sendStorageCommand(method: string, params: any): Promise<unknown>;
}
