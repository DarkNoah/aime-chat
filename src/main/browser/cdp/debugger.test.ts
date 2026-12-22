/** @jest-environment node */
import { EventEmitter } from 'node:events';
import { setImmediate as nextTurn } from 'node:timers/promises';
import type { WebContents } from 'electron';
import { TabDebugger } from './debugger';

async function setup() {
  let attached = false;
  const detach = jest.fn();
  const client = Object.assign(new EventEmitter(), {
    isAttached: () => attached,
    attach: () => {
      attached = true;
    },
    detach: () => {
      attached = false;
    },
    sendCommand: async (method: string, params: unknown, parent?: string) => {
      if (method === 'Target.detachFromTarget') detach(params, parent);
      return { targetInfo: { targetId: 'page' } };
    },
  });
  const tab = new TabDebugger({
    debugger: client,
    isDestroyed: () => false,
  } as unknown as WebContents);
  await tab.getTargetInfo();
  const message = (method: string, params: unknown, parent?: string) =>
    client.emit('message', {}, method, params, parent);
  const attach = (type: string, parent?: string) =>
    message(
      'Target.attachedToTarget',
      {
        sessionId: 'child',
        targetInfo: { targetId: type, type },
        waitingForDebugger: true,
      },
      parent,
    );
  return { tab, attach, message, detach };
}

describe('Electron CDP session lifetime', () => {
  it('lets Chromium finish auto-attach before releasing a service worker', async () => {
    const { tab, attach, detach } = await setup();
    tab.onSessionCreated(({ session }) => session.dispose());
    attach('service_worker', 'parent');
    await Promise.resolve();
    expect(detach).not.toHaveBeenCalled();
    await nextTurn();
    expect(detach).toHaveBeenCalledTimes(1);
    expect(detach).toHaveBeenCalledWith({ sessionId: 'child' }, 'parent');
    tab.dispose();
  });

  it('closes an iframe locally without echoing Chromium’s detach', async () => {
    const { tab, attach, message, detach } = await setup();
    const closed = jest.fn();
    tab.onSessionCreated(({ session }) => session.onClose(closed));
    attach('iframe');
    message('Target.detachedFromTarget', { sessionId: 'child' });
    expect(closed).toHaveBeenCalledTimes(1);
    message('Target.targetDestroyed', { targetId: 'iframe' });
    await nextTurn();
    expect(closed).toHaveBeenCalledTimes(1);
    expect(detach).not.toHaveBeenCalled();
    tab.dispose();
  });

  it.each(['detach', 'destroy', 'close'])(
    'cancels a queued detach on native %s',
    async (reason) => {
      const { tab, attach, message, detach } = await setup();
      tab.onSessionCreated(({ session }) => session.dispose());
      attach('page');
      expect(tab.hasClientSessions).toBe(false);
      if (reason === 'detach')
        message('Target.detachedFromTarget', { sessionId: 'child' });
      if (reason === 'destroy')
        message('Target.targetDestroyed', { targetId: 'page' });
      if (reason === 'close') tab.dispose();
      await nextTurn();
      expect(detach).not.toHaveBeenCalled();
      tab.dispose();
    },
  );
});
