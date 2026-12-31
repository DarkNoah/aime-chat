import { app, BrowserWindow, Menu, nativeImage, Tray } from 'electron';
import log from 'electron-log';
import { getAssetPath } from '../utils';

function getTrayIcon() {
  if (process.platform === 'win32') return getAssetPath('icon.ico');

  const logo = nativeImage.createFromPath(getAssetPath('icon.png'));
  if (logo.isEmpty()) throw new Error('Could not load the application icon');
  if (process.platform !== 'darwin') return logo.resize({ width: 32 });

  const icon = logo.resize({ width: 18 });
  icon.addRepresentation({
    scaleFactor: 2,
    buffer: logo.resize({ width: 36 }).toPNG(),
  });
  return icon;
}

export class SystemTray {
  private tray?: Tray;

  private language: string;

  constructor(
    private readonly name: string,
    language: string,
    private readonly showMainWindow: () => void,
  ) {
    this.language = language;
  }

  attach(window: BrowserWindow) {
    if (this.tray) return;
    try {
      this.tray = new Tray(getTrayIcon());
      this.tray.setToolTip(this.name);
      this.updateMenu();
      // macOS opens the native menu on click. Other desktops can also
      // activate the icon directly, independently of the context menu.
      if (process.platform !== 'darwin') {
        this.tray.on('click', this.showMainWindow);
      }
    } catch (error) {
      this.destroy();
      log.warn('[tray] Keeping normal window close behavior', error);
      return;
    }

    window.on('close', (event) => {
      if (!this.tray || this.tray.isDestroyed()) return;
      event.preventDefault();
      window.hide();
    });
    window.once('closed', () => this.destroy());

    if (process.platform === 'win32') {
      // Windows can end the session without emitting app.before-quit.
      window.once('session-end', () => this.destroy());
    }
    if (process.platform === 'linux') {
      // Some shells accept a tray item without displaying it.
      window.webContents.on('before-input-event', (event, input) => {
        if (
          input.type === 'keyDown' &&
          input.control &&
          !input.alt &&
          !input.shift &&
          !input.meta &&
          input.key.toLowerCase() === 'q'
        ) {
          event.preventDefault();
          app.quit();
        }
      });
    }
  }

  setLanguage(language: string) {
    this.language = language;
    this.updateMenu();
  }

  private updateMenu() {
    if (!this.tray) return;
    const zh = this.language.toLowerCase().startsWith('zh');
    this.tray.setContextMenu(
      Menu.buildFromTemplate([
        {
          label: zh ? '显示主窗口' : 'Show Main Window',
          click: this.showMainWindow,
        },
        { type: 'separator' },
        { label: zh ? '退出' : 'Quit', click: () => app.quit() },
      ]),
    );
  }

  destroy() {
    if (this.tray && !this.tray.isDestroyed()) this.tray.destroy();
    this.tray = undefined;
  }
}
