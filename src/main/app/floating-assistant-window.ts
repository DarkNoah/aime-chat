import { BrowserWindow, Rectangle, screen, shell } from 'electron';
import { resolveHtmlPath } from '../util';
import { getAssetPath } from '../utils';
import { getCenteredWindowBounds } from './window-mode';

export const FLOATING_ASSISTANT_WINDOW_SIZE = {
  width: 360,
  height: 348,
} as const;

type FloatingAssistantWindowOptions = {
  getPreloadPath: () => string;
  onRequestRestore: () => void;
};

const getDefaultBounds = (anchor?: Rectangle): Rectangle => {
  const { workArea } = anchor
    ? screen.getDisplayMatching(anchor)
    : screen.getPrimaryDisplay();
  const bounds = getCenteredWindowBounds(
    FLOATING_ASSISTANT_WINDOW_SIZE,
    workArea,
  );
  return {
    ...bounds,
    y: workArea.y + Math.floor((workArea.height - bounds.height) / 4),
  };
};

export class FloatingAssistantWindow {
  private window: BrowserWindow | null = null;

  private shouldShow = false;

  private allowClose = false;

  private readonly getPreloadPath: () => string;

  private readonly onRequestRestore: () => void;

  constructor(options: FloatingAssistantWindowOptions) {
    this.getPreloadPath = options.getPreloadPath;
    this.onRequestRestore = options.onRequestRestore;
  }

  getBrowserWindow() {
    return this.window && !this.window.isDestroyed() ? this.window : null;
  }

  show(anchor?: Rectangle) {
    this.shouldShow = true;
    const existing = this.getBrowserWindow();
    if (existing) {
      if (!existing.isVisible()) {
        existing.setBounds(getDefaultBounds(anchor));
      }
      existing.showInactive();
      existing.setAlwaysOnTop(true, 'floating');
      return existing;
    }

    return this.create(getDefaultBounds(anchor));
  }

  move(x: number, y: number) {
    const window = this.getBrowserWindow();
    if (!window?.isVisible() || !Number.isFinite(x) || !Number.isFinite(y)) {
      return;
    }
    const { workArea } = screen.getDisplayNearestPoint(
      screen.getCursorScreenPoint(),
    );
    const [width, height] = window.getSize();
    window.setPosition(
      Math.max(
        workArea.x,
        Math.min(Math.round(x), workArea.x + workArea.width - width),
      ),
      Math.max(
        workArea.y,
        Math.min(Math.round(y), workArea.y + workArea.height - height),
      ),
    );
  }

  hide() {
    this.shouldShow = false;
    this.getBrowserWindow()?.hide();
  }

  close() {
    const window = this.getBrowserWindow();
    if (!window) {
      return;
    }
    this.allowClose = true;
    window.close();
  }

  send(channel: string, data: unknown) {
    this.getBrowserWindow()?.webContents.send(channel, data);
  }

  private create(bounds: Rectangle) {
    const window = new BrowserWindow({
      ...bounds,
      show: false,
      frame: false,
      transparent: true,
      alwaysOnTop: true,
      skipTaskbar: process.platform !== 'darwin',
      resizable: false,
      maximizable: false,
      minimizable: false,
      fullscreenable: false,
      hasShadow: false,
      backgroundColor: '#00000000',
      ...(process.platform === 'darwin' ? { type: 'panel' as const } : {}),
      icon: getAssetPath('icon.png'),
      webPreferences: {
        webSecurity: false,
        nodeIntegration: false,
        spellcheck: false,
        contextIsolation: true,
        devTools: false,
        preload: this.getPreloadPath(),
      },
    });

    this.window = window;
    this.allowClose = false;

    window.setAlwaysOnTop(true, 'floating');
    window.setVisibleOnAllWorkspaces(true, {
      visibleOnFullScreen: true,
      // On macOS the default process type change hides the entire app from the Dock.
      skipTransformProcessType: true,
    });

    window.webContents.setWindowOpenHandler(({ url }) => {
      if (/^https?:\/\//i.test(url)) {
        shell.openExternal(url).catch(() => undefined);
      }
      return { action: 'deny' };
    });

    window.on('close', (event) => {
      if (this.allowClose) {
        return;
      }
      event.preventDefault();
      this.onRequestRestore();
    });

    window.on('closed', () => {
      if (this.window === window) {
        this.window = null;
      }
    });

    window.loadURL(resolveHtmlPath('index.html', '?view=floating-assistant'));
    window.once('ready-to-show', () => {
      if (this.shouldShow && !window.isDestroyed()) {
        window.showInactive();
      }
    });

    return window;
  }
}
