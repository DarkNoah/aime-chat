/** @jest-environment node */
import { EventEmitter } from 'node:events';
import { app, BrowserWindow, Menu, nativeImage, Tray } from 'electron';
import { SystemTray } from '../system-tray';

jest.mock('electron', () => ({
  app: { quit: jest.fn() },
  Menu: { buildFromTemplate: jest.fn((items) => items) },
  nativeImage: { createFromPath: jest.fn() },
  Tray: jest.fn(),
}));
jest.mock('electron-log', () => ({ warn: jest.fn() }));
jest.mock('../../utils', () => ({ getAssetPath: (file: string) => file }));

const originalPlatform = Object.getOwnPropertyDescriptor(process, 'platform')!;

function setup(platform: typeof process.platform) {
  Object.defineProperty(process, 'platform', { value: platform });
  const window = Object.assign(new EventEmitter(), {
    hide: jest.fn(),
    webContents: new EventEmitter(),
  });
  const tray = Object.assign(new EventEmitter(), {
    setToolTip: jest.fn(),
    setContextMenu: jest.fn(),
    isDestroyed: jest.fn(() => false),
    destroy: jest.fn(),
  });
  const image = {
    isEmpty: jest.fn(() => false),
    resize: jest.fn().mockReturnThis(),
    addRepresentation: jest.fn(),
    toPNG: () => Buffer.from('png'),
  };
  (nativeImage.createFromPath as jest.Mock).mockReturnValue(image);
  (Tray as unknown as jest.Mock).mockImplementation(() => tray);
  const show = jest.fn();
  const controller = new SystemTray('Aime Chat', 'zh-cn', show);
  const attach = () => controller.attach(window as unknown as BrowserWindow);
  const close = () => {
    const event = { preventDefault: jest.fn() };
    window.emit('close', event);
    return event;
  };
  return { attach, close, controller, image, show, tray, window };
}

afterEach(() => {
  Object.defineProperty(process, 'platform', originalPlatform);
  jest.clearAllMocks();
});

it.each(['darwin', 'win32', 'linux'] as const)(
  'hides on close, restores and quits from the localized menu on %s',
  (platform) => {
    const { attach, close, controller, show, tray, window } = setup(platform);
    attach();
    attach();
    expect(Tray).toHaveBeenCalledTimes(1);
    expect(tray.setToolTip).toHaveBeenCalledWith('Aime Chat');
    expect(close().preventDefault).toHaveBeenCalled();
    expect(window.hide).toHaveBeenCalledTimes(1);
    expect(app.quit).not.toHaveBeenCalled();
    const [open, , quit] = tray.setContextMenu.mock.calls[0][0];
    expect(open.label).toBe('显示主窗口');
    open.click();
    expect(show).toHaveBeenCalledTimes(1);
    expect(quit.label).toBe('退出');
    quit.click();
    expect(app.quit).toHaveBeenCalledTimes(1);

    controller.destroy();
    expect(close().preventDefault).not.toHaveBeenCalled();
    window.emit('closed');
    expect(tray.destroy).toHaveBeenCalledTimes(1);
  },
);

it('uses the multi-size ICO and lets Windows end the session', () => {
  const { attach, close, show, tray, window } = setup('win32');
  attach();
  expect(Tray).toHaveBeenCalledWith('icon.ico');
  tray.emit('click');
  expect(show).toHaveBeenCalledTimes(1);
  window.emit('session-end');
  expect(close().preventDefault).not.toHaveBeenCalled();
});

it('provides a Retina image and leaves macOS clicks to the menu', () => {
  const { attach, image, show, tray } = setup('darwin');
  attach();
  expect(image.resize).toHaveBeenCalledWith({ width: 18 });
  expect(image.resize).toHaveBeenCalledWith({ width: 36 });
  expect(image.addRepresentation).toHaveBeenCalledWith(
    expect.objectContaining({ scaleFactor: 2 }),
  );
  tray.emit('click');
  expect(show).not.toHaveBeenCalled();
});

it('updates the Linux menu and supports activation and Ctrl+Q', () => {
  const { attach, controller, show, tray, window } = setup('linux');
  attach();
  expect(nativeImage.createFromPath).toHaveBeenCalledWith('icon.png');
  controller.setLanguage('en-us');
  expect(tray.setContextMenu).toHaveBeenCalledTimes(2);
  expect(Menu.buildFromTemplate).toHaveBeenLastCalledWith([
    expect.objectContaining({ label: 'Show Main Window' }),
    { type: 'separator' },
    expect.objectContaining({ label: 'Quit' }),
  ]);
  tray.emit('click');
  expect(show).toHaveBeenCalledTimes(1);
  const event = { preventDefault: jest.fn() };
  const input = { type: 'keyDown', key: 'q', control: true };
  window.webContents.emit('before-input-event', event, { ...input, alt: true });
  expect(app.quit).not.toHaveBeenCalled();
  window.webContents.emit('before-input-event', event, input);
  expect(event.preventDefault).toHaveBeenCalled();
  expect(app.quit).toHaveBeenCalledTimes(1);
});

it('does not trap the window if tray setup fails or the tray is lost', () => {
  const { attach, close, tray, window } = setup('linux');
  tray.setContextMenu.mockImplementationOnce(() => {
    throw new Error('Unavailable');
  });
  expect(attach).not.toThrow();
  expect(tray.destroy).toHaveBeenCalledTimes(1);
  expect(close().preventDefault).not.toHaveBeenCalled();
  attach();
  tray.isDestroyed.mockReturnValue(true);
  expect(close().preventDefault).not.toHaveBeenCalled();
  expect(window.hide).not.toHaveBeenCalled();
});
