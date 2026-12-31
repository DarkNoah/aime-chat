import { BrowserWindow, screen } from 'electron';
import { FloatingAssistantWindow } from '../floating-assistant-window';

jest.mock('electron', () => ({
  BrowserWindow: jest.fn(),
  screen: {
    getCursorScreenPoint: jest.fn(),
    getDisplayMatching: jest.fn(),
    getDisplayNearestPoint: jest.fn(),
  },
}));
jest.mock('../../utils', () => ({ getAssetPath: () => 'icon.png' }));
jest.mock('../../util', () => ({ resolveHtmlPath: () => 'index.html' }));

describe('FloatingAssistantWindow', () => {
  const workArea = { x: -1440, y: 32, width: 1440, height: 900 };
  const anchor = { x: -1300, y: 60, width: 1000, height: 700 };
  const initial = { x: -900, y: 170, width: 360, height: 348 };
  const window = {
    isDestroyed: () => false,
    isVisible: jest.fn(),
    setAlwaysOnTop: jest.fn(),
    setVisibleOnAllWorkspaces: jest.fn(),
    setBounds: jest.fn(),
    getSize: () => [360, 348],
    setPosition: jest.fn(),
    loadURL: jest.fn(),
    webContents: { setWindowOpenHandler: jest.fn() },
    on: jest.fn(),
    once: jest.fn(),
    hide: jest.fn(),
    showInactive: jest.fn(),
  };
  const createOverlay = () =>
    new FloatingAssistantWindow({
      getPreloadPath: () => 'preload.js',
      onRequestRestore: jest.fn(),
    });

  beforeEach(() => {
    jest.clearAllMocks();
    (screen.getDisplayMatching as jest.Mock).mockReturnValue({ workArea });
    (screen.getDisplayNearestPoint as jest.Mock).mockReturnValue({ workArea });
    (BrowserWindow as unknown as jest.Mock).mockImplementation(() => window);
    window.isVisible.mockReturnValue(true);
  });

  it('keeps the macOS app in the Dock while showing the panel across desktops', () => {
    const platform = Object.getOwnPropertyDescriptor(process, 'platform')!;
    Object.defineProperty(process, 'platform', { value: 'darwin' });
    try {
      createOverlay().show(anchor);
      expect(BrowserWindow).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'panel', skipTaskbar: false }),
      );
      expect(window.setVisibleOnAllWorkspaces).toHaveBeenCalledWith(true, {
        visibleOnFullScreen: true,
        skipTransformProcessType: true,
      });
    } finally {
      Object.defineProperty(process, 'platform', platform);
    }
  });

  it('opens above center on the main window display and resets only on re-entry', () => {
    const overlay = createOverlay();
    overlay.show(anchor);
    expect(screen.getDisplayMatching).toHaveBeenCalledWith(anchor);
    expect(BrowserWindow).toHaveBeenCalledWith(
      expect.objectContaining({
        ...initial,
        transparent: true,
        alwaysOnTop: true,
      }),
    );
    overlay.move(-1234, 139);
    expect(window.setPosition).toHaveBeenLastCalledWith(-1234, 139);
    overlay.show(anchor);
    expect(window.setBounds).not.toHaveBeenCalled();
    overlay.hide();
    window.isVisible.mockReturnValue(false);
    overlay.show(anchor);
    expect(window.setBounds).toHaveBeenCalledWith(initial);
    expect(window.setAlwaysOnTop).toHaveBeenLastCalledWith(true, 'floating');
  });

  it('keeps the entire window reachable while dragging to screen edges', () => {
    const overlay = createOverlay();
    overlay.show(anchor);
    overlay.move(-2000, 0);
    expect(window.setPosition).toHaveBeenLastCalledWith(-1440, 32);
    overlay.move(75, 998);
    expect(window.setPosition).toHaveBeenLastCalledWith(-360, 584);
    overlay.move(NaN, 200);
    expect(window.setPosition).toHaveBeenCalledTimes(2);
  });

  it('stays hidden when the user leaves floating mode during initial load', () => {
    const overlay = createOverlay();
    overlay.show(anchor);
    overlay.hide();
    window.once.mock.calls[0][1]();
    expect(window.showInactive).not.toHaveBeenCalled();
  });
});
