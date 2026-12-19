// Portions adapted from Microsoft VS Code (src/vs/platform/browserView/node/playwrightTab.ts).
// Copyright (c) Microsoft Corporation. Licensed under the MIT License.
/* eslint-disable no-void, max-classes-per-file -- Page event listeners are fire-and-forget; the dialog error belongs to the tab. */
import type {
  ConsoleMessage,
  Dialog,
  FileChooser,
  Page,
  Request,
} from 'playwright';
import { Emitter, once } from './event';

/** How long an action waits at most for the frames to process its input. */
const TRIGGERED_DIALOG_WAIT_MS = 1000;

const MAX_SNAPSHOT_CHARS = 40000;

/** A dialog opened while an action ran; the agent must answer it before continuing. */
export class DialogInterruptedError extends Error {
  constructor() {
    super('The action opened a dialog.');
    this.name = 'DialogInterruptedError';
  }
}

const delay = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });

/** A Playwright page plus the state an agent needs: dialogs, file choosers and recent events. */
export class PlaywrightTab {
  private dialog?: Dialog;

  private fileChooser?: FileChooser;

  private logs: { type: string; time: number; description: string }[] = [];

  private readonly dialogChanged = new Emitter<void>();

  private readonly initialized: Promise<void>;

  constructor(
    readonly page: Page,
    readonly tabId: string,
  ) {
    page
      .on('console', (message) => this.handleConsoleMessage(message))
      .on('pageerror', (error) =>
        this.log('pageError', error.stack ?? error.message),
      )
      .on('requestfailed', (request) => this.handleRequestFailed(request))
      .on('dialog', (dialog) => this.handleDialog(dialog));
    this.initialized = this.initialize();
  }

  private async initialize() {
    const messages = await this.page.consoleMessages().catch(() => []);
    for (const message of messages) this.handleConsoleMessage(message);
    const errors = await this.page.pageErrors().catch(() => []);
    for (const error of errors)
      this.log('pageError', error.stack ?? error.message);
  }

  log(type: string, description: string) {
    this.logs.push({ type, time: Date.now(), description });
    if (this.logs.length > 50) this.logs.splice(0, this.logs.length - 50);
  }

  private handleConsoleMessage(message: ConsoleMessage) {
    if (message.type() === 'error' || message.type() === 'warning')
      this.log('console', `[${message.type()}] ${message.text()}`);
  }

  private handleRequestFailed(request: Request) {
    this.log(
      'requestFailed',
      `${request.method()} ${request.url()} failed: "${request.failure()?.errorText}"`,
    );
  }

  private handleDialog(dialog: Dialog) {
    this.dialog = dialog;
    // Playwright has no dialog-closed event; evaluation resumes once the dialog is gone.
    void this.page
      .waitForFunction(() => true, undefined, { timeout: 0 })
      .catch(() => undefined)
      .then(() => {
        if (this.dialog === dialog) {
          this.dialog = undefined;
          this.dialogChanged.fire();
        }
        return undefined;
      });
    this.dialogChanged.fire();
  }

  get hasDialog() {
    return !!this.dialog || !!this.fileChooser;
  }

  /** What the agent must answer before the page continues. */
  get blocker() {
    if (this.dialog)
      return {
        dialog: { type: this.dialog.type(), message: this.dialog.message() },
      };
    if (this.fileChooser)
      return { fileChooser: { multiple: this.fileChooser.isMultiple() } };
    return undefined;
  }

  async replyToDialog(accept: boolean, promptText?: string) {
    const { dialog } = this;
    if (!dialog) throw new Error('No JavaScript dialog is open.');
    this.dialog = undefined;
    this.dialogChanged.fire();
    await this.run(() =>
      accept ? dialog.accept(promptText) : dialog.dismiss(),
    ).catch((error) => {
      // The reply let the page open its next dialog; the summary reports it.
      if (!(error instanceof DialogInterruptedError)) throw error;
    });
  }

  async replyToFileChooser(files: string[]) {
    const chooser = this.fileChooser;
    if (!chooser) throw new Error('No file chooser is open.');
    this.fileChooser = undefined;
    await this.run(() => chooser.setFiles(files)).catch((error) => {
      if (!(error instanceof DialogInterruptedError)) throw error;
    });
  }

  /**
   * Runs an action against the page and waits for what it triggered. Dialogs
   * pause the page, so the action races against one opening: if a dialog
   * wins, this throws {@link DialogInterruptedError} for the agent to handle.
   */
  async run<T>(action: (page: Page) => Promise<T>): Promise<T> {
    if (this.dialog)
      throw new Error(
        `A ${this.dialog.type()} dialog is open. Answer it with browser.dialog() first.`,
      );
    let completed = false;
    let result: T;
    let unsubscribe = () => {};
    const dialogOpened = new Promise<void>((resolve) => {
      unsubscribe = once(this.dialogChanged.event, () => resolve());
    });
    // Agent actions capture file choosers; the user's own clicks keep the native picker.
    const captureChooser = (chooser: FileChooser) => {
      this.fileChooser = chooser;
    };
    this.page.on('filechooser', captureChooser);
    const actionCompleted = (async () => {
      try {
        result = await this.runAndWaitForCompletion(() => action(this.page));
        completed = true;
      } finally {
        this.page.off('filechooser', captureChooser);
      }
    })();
    try {
      await Promise.race([dialogOpened, actionCompleted]);
    } finally {
      unsubscribe();
    }
    if (!completed) {
      actionCompleted.catch(() => undefined);
      throw new DialogInterruptedError();
    }
    return result!;
  }

  private async runAndWaitForCompletion<T>(callback: () => Promise<T>) {
    const requests: Request[] = [];
    const listener = (request: Request) => requests.push(request);
    this.page.on('request', listener);
    let result: T;
    try {
      result = await callback();
    } finally {
      this.page.off('request', listener);
    }

    if (requests.some((request) => request.isNavigationRequest())) {
      await this.page
        .mainFrame()
        .waitForLoadState('load', { timeout: 10000 })
        .catch(() => undefined);
    } else {
      const responses = requests.map((request) =>
        ['document', 'stylesheet', 'script', 'xhr', 'fetch'].includes(
          request.resourceType(),
        )
          ? request
              .response()
              .then((response) => response?.finished())
              .catch(() => undefined)
          : request.response().catch(() => undefined),
      );
      await Promise.race([Promise.all(responses), delay(5000)]);
    }
    await this.waitForTriggeredDialogs();
    return result;
  }

  /**
   * An action can resolve before the page runs its input handlers, e.g.
   * before a click's `onclick` calls `alert()`. One evaluation per frame runs
   * after that input, so a dialog it opens is reported with the action.
   */
  private async waitForTriggeredDialogs() {
    const frames = Promise.all(
      this.page
        .frames()
        .map((frame) => frame.evaluate(() => undefined).catch(() => undefined)),
    );
    await Promise.race([frames, delay(TRIGGERED_DIALOG_WAIT_MS)]);
  }

  /** Title, URL, open dialogs, recent events and an AI snapshot of the page (or one element). */
  async summary(options?: { selector?: string; depth?: number }) {
    await this.initialized;
    const snapshot = await this.run((page) =>
      (options?.selector ? page.locator(options.selector) : page).ariaSnapshot({
        mode: 'ai',
        ...(options?.depth ? { depth: options.depth } : {}),
      }),
    ).catch((error) =>
      error instanceof DialogInterruptedError || this.dialog
        ? undefined
        : `<unavailable: ${(error as Error).message}>`,
    );
    const title = this.dialog
      ? ''
      : await this.run((page) => page.title()).catch(() => '');
    const { logs } = this;
    this.logs = [];
    let body = snapshot?.trim() ?? '<blocked by dialog>';
    if (body.length > MAX_SNAPSHOT_CHARS)
      body = `${body.slice(0, MAX_SNAPSHOT_CHARS)}\n... (snapshot truncated; read a smaller part with browser.snapshot({ target }) using a ref or selector)`;
    return [
      `Tab: ${this.tabId}`,
      ...(title ? [`Page Title: ${title}`] : []),
      `URL: ${this.page.url()}`,
      ...(this.dialog
        ? [
            `Active ${this.dialog.type()} dialog: "${this.dialog.message()}" (answer it with browser.dialog({ accept }))`,
          ]
        : []),
      ...(this.fileChooser
        ? ['Active file chooser (answer it with browser.dialog({ files }))']
        : []),
      ...(logs.length
        ? [
            'Recent events:',
            ...logs.map(
              (log) =>
                `- [${new Date(log.time).toISOString()}] (${log.type}) ${log.description}`,
            ),
          ]
        : []),
      `Snapshot:\n${body}`,
    ].join('\n');
  }

  dispose() {
    this.dialogChanged.dispose();
  }
}
