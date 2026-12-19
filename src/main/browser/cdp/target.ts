// Portions adapted from Microsoft VS Code (src/vs/platform/browserView).
// Copyright (c) Microsoft Corporation. Licensed under the MIT License.
import { Emitter, once, Unsubscribe } from '../event';
import type { TabDebugger } from './debugger';
import {
  CdpConnection,
  CdpError,
  CdpSessionCreated,
  CdpTarget,
  CdpTargetInfo,
} from './types';

/**
 * A CDP target (page, iframe or worker) inside one tab. The page target owns
 * the tab's sub-targets and disposes them with itself.
 */
export class TabCdpTarget implements CdpTarget {
  private readonly sessionMap = new Map<string, CdpConnection>();

  private readonly subTargetMap = new Map<string, TabCdpTarget>();

  private readonly subTargetAdded = new Emitter<TabCdpTarget>();

  readonly onDidAddSubTarget = this.subTargetAdded.event;

  private readonly sessionCreated = new Emitter<CdpSessionCreated>();

  readonly onSessionCreated = this.sessionCreated.event;

  private readonly close = new Emitter<void>();

  readonly onClose = this.close.event;

  private readonly infoChanged = new Emitter<CdpTargetInfo>();

  readonly onTargetInfoChanged = this.infoChanged.event;

  private readonly listeners: Unsubscribe[] = [];

  private disposed = false;

  constructor(
    private readonly tabDebugger: TabDebugger,
    private readonly info: CdpTargetInfo,
    private readonly extraInfo: Partial<CdpTargetInfo>,
    isPage: boolean,
  ) {
    this.listeners.push(
      tabDebugger.onTargetInfoChanged((next) => {
        if (next.targetId !== info.targetId) return;
        if (next.title !== info.title || next.url !== info.url) {
          info.title = next.title;
          info.url = next.url;
          this.infoChanged.fire(this.targetInfo);
        }
      }),
      tabDebugger.onTargetDestroyed((targetId) => {
        if (targetId === info.targetId) this.dispose();
      }),
    );
    if (isPage) {
      for (const sub of tabDebugger.knownTargets.values())
        this.addSubTarget(sub);
      this.listeners.push(
        tabDebugger.onTargetDiscovered((sub) => this.addSubTarget(sub)),
      );
    }
  }

  get sessions(): ReadonlyMap<string, CdpConnection> {
    return this.sessionMap;
  }

  get subTargets(): Iterable<TabCdpTarget> {
    return this.subTargetMap.values();
  }

  get targetInfo(): CdpTargetInfo {
    return {
      ...this.info,
      ...this.extraInfo,
      attached: this.sessionMap.size > 0,
    };
  }

  async attach(requesterSessionId?: string) {
    const session = await this.tabDebugger.attachToTarget(this.info.targetId);
    if (this.disposed) {
      session.dispose();
      throw new CdpError('Target closed while attaching');
    }
    this.notifySessionCreated(session, false, requesterSessionId);
    return session;
  }

  notifySessionCreated(
    session: CdpConnection,
    waitingForDebugger: boolean,
    requesterSessionId?: string,
  ) {
    if (this.sessionMap.has(session.sessionId)) return;
    const first = this.sessionMap.size === 0;
    this.sessionMap.set(session.sessionId, session);
    if (first) this.infoChanged.fire(this.targetInfo);
    once(session.onClose, () => {
      this.sessionMap.delete(session.sessionId);
      if (this.sessionMap.size === 0 && !this.disposed)
        this.infoChanged.fire(this.targetInfo);
    });
    this.sessionCreated.fire({
      session,
      waitingForDebugger,
      requesterSessionId,
    });
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    for (const unsubscribe of this.listeners) unsubscribe();
    for (const sub of [...this.subTargetMap.values()]) sub.dispose();
    this.subTargetMap.clear();
    for (const session of [...this.sessionMap.values()]) session.dispose();
    this.sessionMap.clear();
    this.close.fire();
    for (const emitter of [
      this.subTargetAdded,
      this.sessionCreated,
      this.close,
      this.infoChanged,
    ])
      emitter.dispose();
  }

  private addSubTarget(info: CdpTargetInfo) {
    if (this.disposed || this.subTargetMap.has(info.targetId)) return;
    const target = new TabCdpTarget(
      this.tabDebugger,
      { ...info },
      { browserContextId: this.extraInfo.browserContextId },
      false,
    );
    this.subTargetMap.set(info.targetId, target);
    once(target.onClose, () => this.subTargetMap.delete(info.targetId));
    this.subTargetAdded.fire(target);
  }
}
