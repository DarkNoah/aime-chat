import type { Rectangle } from 'electron';
import { SetWindowModeInput, WindowMode, WindowModeState } from '@/types/app';

export const NORMAL_WINDOW_SIZE = {
  width: 1024,
  height: 728,
} as const;

export const COMPACT_WINDOW_SIZE = {
  width: 560,
  height: 720,
} as const;

export const COMPACT_WINDOW_MIN_WIDTH = 560;

export type WindowModeWindow = {
  getBounds: () => Rectangle;
  getNormalBounds: () => Rectangle;
  setBounds: (bounds: Rectangle) => void;
  isMaximized: () => boolean;
  maximize: () => void;
  unmaximize: () => void;
  isFullScreen: () => boolean;
  setFullScreen: (fullScreen: boolean) => void;
  getMinimumSize: () => number[];
  setMinimumSize: (width: number, height: number) => void;
  hide: () => void;
  show: () => void;
  isVisible: () => boolean;
};

type NormalWindowSnapshot = {
  bounds: Rectangle;
  wasMaximized: boolean;
  wasFullScreen: boolean;
  minimumSize: [number, number];
};

type WindowModeControllerOptions = {
  getWindow: () => WindowModeWindow | null;
  getWorkArea: (bounds: Rectangle) => Rectangle;
  persist: (mode: WindowMode) => Promise<void>;
  emit: (state: WindowModeState) => void;
  onModeApplied?: (mode: WindowMode) => void;
};

const exitExpandedWindowStates = (window: WindowModeWindow) => {
  if (window.isFullScreen()) {
    window.setFullScreen(false);
  }
  if (window.isMaximized()) {
    window.unmaximize();
  }
};

export const isWindowMode = (value: unknown): value is WindowMode =>
  value === 'normal' || value === 'compact' || value === 'floating';

export const normalizeWindowMode = (value: unknown): WindowMode =>
  isWindowMode(value) ? value : 'normal';

export const getWindowSize = (mode: WindowMode) =>
  mode === 'compact' ? COMPACT_WINDOW_SIZE : NORMAL_WINDOW_SIZE;

export const getCenteredWindowBounds = (
  size: { width: number; height: number },
  workArea: Rectangle,
): Rectangle => {
  const width = Math.min(size.width, workArea.width);
  const height = Math.min(size.height, workArea.height);

  return {
    x: workArea.x + Math.floor((workArea.width - width) / 2),
    y: workArea.y + Math.floor((workArea.height - height) / 2),
    width,
    height,
  };
};

export const getCompactWindowBounds = (workArea: Rectangle): Rectangle => {
  const height = Math.min(COMPACT_WINDOW_SIZE.height, workArea.height);
  return {
    x: workArea.x + Math.floor((workArea.width - COMPACT_WINDOW_MIN_WIDTH) / 2),
    y: workArea.y + Math.floor((workArea.height - height) / 2),
    width: COMPACT_WINDOW_MIN_WIDTH,
    height,
  };
};

export class WindowModeController {
  private state: WindowModeState = {
    configured: 'normal',
    current: 'normal',
  };

  private lastInteractiveMode: Exclude<WindowMode, 'floating'> = 'normal';

  private normalWindowSnapshot?: NormalWindowSnapshot;

  private readonly getWindow: WindowModeControllerOptions['getWindow'];

  private readonly getWorkArea: WindowModeControllerOptions['getWorkArea'];

  private readonly persist: WindowModeControllerOptions['persist'];

  private readonly emit: WindowModeControllerOptions['emit'];

  private readonly onModeApplied?: WindowModeControllerOptions['onModeApplied'];

  constructor(options: WindowModeControllerOptions) {
    this.getWindow = options.getWindow;
    this.getWorkArea = options.getWorkArea;
    this.persist = options.persist;
    this.emit = options.emit;
    this.onModeApplied = options.onModeApplied;
  }

  initialize(configuredMode: unknown) {
    const mode = normalizeWindowMode(configuredMode);
    this.state = { configured: mode, current: mode };
    this.lastInteractiveMode = mode === 'compact' ? 'compact' : 'normal';
    this.normalWindowSnapshot = undefined;
  }

  getState(): WindowModeState {
    return { ...this.state };
  }

  getRestoreMode(): Exclude<WindowMode, 'floating'> {
    return this.lastInteractiveMode;
  }

  getInitialWindowSize() {
    return getWindowSize(this.state.current);
  }

  getInitialMinimumWidth() {
    return this.state.current === 'compact'
      ? COMPACT_WINDOW_MIN_WIDTH
      : undefined;
  }

  async restoreFromFloating(): Promise<WindowModeState> {
    if (this.state.current !== 'floating') {
      return this.getState();
    }

    return this.setMode({
      mode: this.lastInteractiveMode,
      persist: false,
    });
  }

  async setMode(input: SetWindowModeInput): Promise<WindowModeState> {
    if (!isWindowMode(input.mode)) {
      throw new Error(`Unsupported window mode: ${String(input.mode)}`);
    }

    const previousState = this.getState();
    const previousSnapshot = this.normalWindowSnapshot;
    const previousInteractiveMode = this.lastInteractiveMode;
    const currentChanged = input.mode !== previousState.current;
    const configuredChanged =
      input.persist && input.mode !== previousState.configured;

    if (!currentChanged && !configuredChanged) {
      return this.getState();
    }

    if (currentChanged) {
      try {
        this.applyMode(input.mode);
        this.state = { ...this.state, current: input.mode };
      } catch (error) {
        this.normalWindowSnapshot = previousSnapshot;
        this.lastInteractiveMode = previousInteractiveMode;
        throw error;
      }
    }

    if (configuredChanged) {
      try {
        await this.persist(input.mode);
        this.state = { ...this.state, configured: input.mode };
      } catch (error) {
        if (currentChanged) {
          try {
            this.applyMode(previousState.current);
          } finally {
            this.normalWindowSnapshot = previousSnapshot;
            this.lastInteractiveMode = previousInteractiveMode;
          }
        }
        this.state = previousState;
        throw error;
      }
    }

    const state = this.getState();
    this.emit(state);
    return state;
  }

  private captureNormalWindowSnapshot(window: WindowModeWindow) {
    if (this.normalWindowSnapshot || this.state.current !== 'normal') {
      return;
    }

    const [minimumWidth, minimumHeight] = window.getMinimumSize();
    this.normalWindowSnapshot = {
      bounds: window.getNormalBounds(),
      wasMaximized: window.isMaximized(),
      wasFullScreen: window.isFullScreen(),
      minimumSize: [minimumWidth, minimumHeight],
    };
  }

  private applyMode(mode: WindowMode) {
    const window = this.getWindow();
    if (!window) {
      if (mode === 'floating' && this.state.current !== 'floating') {
        this.lastInteractiveMode =
          this.state.current === 'compact' ? 'compact' : 'normal';
      }
      this.onModeApplied?.(mode);
      return;
    }

    if (mode === 'floating') {
      if (this.state.current !== 'floating') {
        this.lastInteractiveMode =
          this.state.current === 'compact' ? 'compact' : 'normal';
      }
      this.captureNormalWindowSnapshot(window);
      exitExpandedWindowStates(window);
      window.hide();
      this.onModeApplied?.(mode);
      return;
    }

    if (this.state.current === 'floating') {
      window.show();
    }

    if (mode === 'compact') {
      this.captureNormalWindowSnapshot(window);
      exitExpandedWindowStates(window);
      const anchorBounds =
        this.normalWindowSnapshot?.bounds ?? window.getBounds();
      const minimumHeight =
        this.normalWindowSnapshot?.minimumSize[1] ?? window.getMinimumSize()[1];
      window.setMinimumSize(COMPACT_WINDOW_MIN_WIDTH, minimumHeight);
      window.setBounds(getCompactWindowBounds(this.getWorkArea(anchorBounds)));
      this.onModeApplied?.(mode);
      return;
    }

    exitExpandedWindowStates(window);
    const snapshot = this.normalWindowSnapshot;
    const normalBounds =
      snapshot?.bounds ??
      getCenteredWindowBounds(
        NORMAL_WINDOW_SIZE,
        this.getWorkArea(window.getBounds()),
      );
    const [minimumWidth, minimumHeight] = snapshot?.minimumSize ?? [0, 0];
    window.setMinimumSize(minimumWidth, minimumHeight);
    window.setBounds(normalBounds);
    this.normalWindowSnapshot = undefined;

    if (snapshot?.wasFullScreen) {
      window.setFullScreen(true);
    } else if (snapshot?.wasMaximized) {
      window.maximize();
    }
    this.onModeApplied?.(mode);
  }
}
