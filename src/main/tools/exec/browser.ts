import path from 'node:path';
import type { Locator, Page } from 'playwright';
import { threadBrowserManager } from '@/main/browser/manager';
import { browserAutomation } from '@/main/browser/playwright';
import {
  DialogInterruptedError,
  PlaywrightTab,
} from '@/main/browser/playwright-tab';
import {
  networkLog,
  type NetworkListFilters,
  type NetworkState,
} from '@/main/browser/network';
import { normalizeBrowserUrl } from '@/main/browser/url';

const ACTION_TIMEOUT_MS = 120000;
const MAX_TEXT_CHARS = 50000;
const MAX_WAIT_MS = 60000;
const DEFAULT_WAIT_MS = 10000;

/** Guest side of `import * as browser from 'browser'`; every call crosses the VM boundary as JSON. */
const moduleSource = `
const call = (name, args) => globalThis.__execModuleCall('browser.' + name, args);
const object = (value) => (value !== null && typeof value === 'object' ? value : {});
export const start = (options) => call('start', object(options));
export const stop = () => call('stop', {});
export const list = (filters) => call('list', object(filters));
export const read = (id) => call('read', { id });
export const goto = (url) => call('goto', { url });
export const newTab = (url) => call('newTab', { url });
export const tabs = () => call('tabs', {});
export const switchTab = (tab) => call('switchTab', { tab });
export const closeTab = (tab) => call('closeTab', { tab });
export const close = () => call('close', {});
export const snapshot = (options) => call('snapshot', object(options));
export const readText = (target) => call('readText', { target });
export const click = (target, options) => call('click', { ...object(options), target });
export const fill = (target, value, options) => call('fill', { ...object(options), target, value });
export const type = (target, text, options) => call('type', { ...object(options), target, text });
export const press = (key, target) => call('press', { key, target });
export const select = (target, value) => call('select', { target, value });
export const check = (target, checked = true) => call('check', { target, checked });
export const hover = (target) => call('hover', { target });
export const drag = (source, target) => call('drag', { source, target });
export const scroll = (direction = 'down', amount) => call('scroll', { direction, amount });
export const upload = (target, files) => call('upload', { target, files });
export const dialog = (options) => call('dialog', object(options));
export const wait = (target, options) =>
  call('wait', typeof target === 'number' ? { ms: target }
    : typeof target === 'string' ? { ...object(options), target }
    : { ...object(options), ...object(target) });
export const back = () => call('back', {});
export const forward = () => call('forward', {});
export const reload = () => call('reload', {});
export const evaluate = (script, arg) =>
  call('evaluate', typeof script === 'function' ? { fn: String(script), arg } : { expression: String(script) });
export const screenshot = (options) => call('screenshot', object(options));
const browser = Object.freeze({
  start, stop, list, read, goto, newTab, tabs, switchTab, closeTab, close, snapshot, readText,
  click, fill, type, press, select, check, hover, drag, scroll, upload, dialog, wait,
  back, forward, reload, evaluate, screenshot,
});
export { browser };
export default browser;
`;

type Input = Record<string, unknown>;

function optionalString(input: Input, key: string) {
  const value = input[key];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string')
    throw new TypeError(`browser: "${key}" must be a string`);
  return value;
}

function requiredString(input: Input, key: string) {
  const value = optionalString(input, key);
  if (!value) throw new TypeError(`browser: "${key}" is required`);
  return value;
}

function optionalNumber(input: Input, key: string) {
  const value = input[key];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'number' || !Number.isFinite(value))
    throw new TypeError(`browser: "${key}" must be a number`);
  return value;
}

/** `e12`, `@e12` and `[ref=e12]` are refs from the latest snapshot; anything else is a Playwright selector. */
function selectorOf(target: string) {
  const ref = /^\[?(?:@|ref=)?(e\d+)\]?$/.exec(target.trim())?.[1];
  return ref ? `aria-ref=${ref}` : target;
}

function locate(page: Page, target: unknown): Locator {
  if (typeof target !== 'string' || !target.trim())
    throw new TypeError(
      'browser: a target is required, either an element ref from browser.snapshot() such as "e12" or a Playwright selector',
    );
  return page.locator(selectorOf(target));
}

function listFilters(input: Input): NetworkListFilters {
  const { resourceType } = input;
  if (
    resourceType !== undefined &&
    typeof resourceType !== 'string' &&
    !(
      Array.isArray(resourceType) &&
      resourceType.every((type) => typeof type === 'string')
    )
  )
    throw new TypeError('browser: "resourceType" must be a string or string[]');
  const state = optionalString(input, 'state');
  if (state && !['pending', 'finished', 'failed'].includes(state))
    throw new TypeError('browser: "state" must be pending, finished or failed');
  return {
    query: optionalString(input, 'query'),
    url: optionalString(input, 'url'),
    method: optionalString(input, 'method'),
    status: optionalNumber(input, 'status'),
    resourceType: resourceType as string | string[] | undefined,
    state: state as NetworkState | undefined,
    tabId: optionalString(input, 'tabId'),
    limit: optionalNumber(input, 'limit'),
    offset: optionalNumber(input, 'offset'),
  };
}

export interface ExecBrowserContext {
  threadId?: string;
  workspace?: string;
  signal: AbortSignal;
}

export function createExecBrowser(context: ExecBrowserContext) {
  const { signal } = context;
  const thread = () => {
    if (!context.threadId)
      throw new Error('The browser module is only available in a chat thread.');
    return context.threadId;
  };

  const run = <T>(action: (threadId: string) => Promise<T>) => {
    const threadId = thread();
    return threadBrowserManager.run(threadId, () => action(threadId), {
      signal,
      timeout: ACTION_TIMEOUT_MS,
    });
  };

  /** Runs against the thread's automation tab with the browser marked busy. */
  const onTab = <T>(action: (tab: PlaywrightTab) => Promise<T>) =>
    run(async (threadId) => {
      const { id } = threadBrowserManager.getTab(threadId);
      threadBrowserManager.setRunningTab(threadId, id);
      return action(await browserAutomation.tab(threadId, id));
    });

  /** A dialog or file chooser the action opened is returned for the script to answer. */
  const act = (action: (page: Page) => Promise<unknown>) =>
    onTab(async (tab) => {
      try {
        await tab.run(action);
      } catch (error) {
        if (!(error instanceof DialogInterruptedError)) throw error;
      }
      return tab.blocker;
    });

  const pageInfo = async (tab: PlaywrightTab) => ({
    tabId: tab.tabId,
    url: tab.page.url(),
    title: tab.hasDialog ? '' : await tab.page.title().catch(() => ''),
    ...tab.blocker,
  });

  const navigate = (action: (page: Page) => Promise<unknown>) =>
    onTab(async (tab) => {
      try {
        await tab.run(action);
      } catch (error) {
        if (!(error instanceof DialogInterruptedError)) throw error;
      }
      return pageInfo(tab);
    });

  const open = (url: string | undefined, newTab: boolean) => {
    const target = url ? normalizeBrowserUrl(url) : undefined;
    return run(async (threadId) => {
      let tabId: string | undefined;
      if (!newTab) {
        try {
          tabId = threadBrowserManager.getTab(threadId).id;
        } catch {
          tabId = undefined;
        }
      }
      if (!tabId) {
        tabId = (await threadBrowserManager.createTab(threadId)).id;
        threadBrowserManager.activateTab(threadId, tabId);
        threadBrowserManager.requestPreview(threadId);
      }
      threadBrowserManager.setRunningTab(threadId, tabId);
      const tab = await browserAutomation.tab(threadId, tabId);
      let status: number | undefined;
      if (target) {
        try {
          const response = await tab.run((page) =>
            page.goto(target, { waitUntil: 'domcontentloaded' }),
          );
          status = response?.status();
        } catch (error) {
          if (!(error instanceof DialogInterruptedError)) throw error;
        }
      }
      return { ...(await pageInfo(tab)), status };
    });
  };

  const tabIdOf = (threadId: string, value: unknown) => {
    if (value === undefined || value === null) return undefined;
    if (typeof value === 'number') {
      const tab = threadBrowserManager.listTabs(threadId)[value];
      if (!tab) throw new RangeError(`browser: no tab at index ${value}`);
      return tab.id;
    }
    if (typeof value === 'string') return value;
    throw new TypeError(
      'browser: a tab is a tab id such as "t2" or an index from browser.tabs()',
    );
  };

  const tabs = () => {
    const state = threadBrowserManager.state(thread());
    return state.tabs.map((tab, index) => ({
      index,
      id: tab.id,
      title: tab.title,
      url: tab.url,
      active: tab.id === state.automationTabId,
      shown: tab.id === state.selectedTabId,
      loading: tab.loading,
      error: tab.error,
    }));
  };

  const files = (value: unknown) => {
    const list = typeof value === 'string' ? [value] : value;
    if (
      !Array.isArray(list) ||
      !list.length ||
      !list.every((file) => typeof file === 'string' && file)
    )
      throw new TypeError('browser: "files" must be a path or a list of paths');
    return list.map((file: string) =>
      path.resolve(context.workspace ?? process.cwd(), file),
    );
  };

  const sleep = (ms: number) =>
    new Promise<void>((resolve, reject) => {
      const timer = setTimeout(resolve, Math.min(Math.max(0, ms), MAX_WAIT_MS));
      signal.addEventListener(
        'abort',
        () => {
          clearTimeout(timer);
          reject(signal.reason);
        },
        { once: true },
      );
    });

  const operations: Record<string, (input: Input) => Promise<unknown>> = {
    start: (input) =>
      browserAutomation.startCapture(thread(), { clear: input.clear === true }),
    stop: async () => networkLog.stop(thread()),
    list: async (input) => networkLog.list(thread(), listFilters(input)),
    read: async (input) =>
      networkLog.read(thread(), requiredString(input, 'id')),
    goto: (input) => open(requiredString(input, 'url'), false),
    newTab: (input) => open(optionalString(input, 'url'), true),
    tabs: async () => tabs(),
    switchTab: async (input) => {
      const threadId = thread();
      const tabId = tabIdOf(threadId, input.tab);
      if (!tabId) throw new TypeError('browser: switchTab needs a tab');
      threadBrowserManager.getTab(threadId, tabId);
      threadBrowserManager.activateTab(threadId, tabId);
      return onTab(pageInfo);
    },
    closeTab: async (input) => {
      const threadId = thread();
      const tabId =
        tabIdOf(threadId, input.tab) ??
        threadBrowserManager.getTab(threadId).id;
      threadBrowserManager.getTab(threadId, tabId);
      threadBrowserManager.closeTab(threadId, tabId);
      return tabs();
    },
    close: async () => {
      const threadId = thread();
      networkLog.stop(threadId);
      threadBrowserManager.closeThread(threadId);
      return undefined;
    },
    snapshot: (input) => {
      const target = optionalString(input, 'target');
      return onTab((tab) =>
        tab.summary({
          selector: target ? selectorOf(target) : undefined,
          depth: optionalNumber(input, 'depth'),
        }),
      );
    },
    readText: (input) => {
      const target = optionalString(input, 'target');
      return onTab(async (tab) => {
        const text = await tab.run((page) =>
          (target ? locate(page, target) : page.locator('body')).innerText(),
        );
        return text.length > MAX_TEXT_CHARS
          ? `${text.slice(0, MAX_TEXT_CHARS)}\n... (truncated)`
          : text;
      });
    },
    click: (input) =>
      act((page) => {
        const options = {
          button: optionalString(input, 'button') as
            | 'left'
            | 'right'
            | 'middle'
            | undefined,
          modifiers: input.modifiers as
            | ('Alt' | 'Control' | 'ControlOrMeta' | 'Meta' | 'Shift')[]
            | undefined,
        };
        const target = locate(page, input.target);
        return input.double === true
          ? target.dblclick(options)
          : target.click(options);
      }),
    fill: (input) =>
      act(async (page) => {
        const target = locate(page, input.target);
        await target.fill(String(input.value ?? ''));
        if (input.submit === true) await target.press('Enter');
      }),
    type: (input) =>
      act(async (page) => {
        const text = requiredString(input, 'text');
        const delay = optionalNumber(input, 'delay');
        if (input.target) {
          const target = locate(page, input.target);
          await target.pressSequentially(text, { delay });
          if (input.submit === true) await target.press('Enter');
        } else {
          await page.keyboard.type(text, { delay });
          if (input.submit === true) await page.keyboard.press('Enter');
        }
      }),
    press: (input) =>
      act((page) => {
        const key = requiredString(input, 'key');
        return input.target
          ? locate(page, input.target).press(key)
          : page.keyboard.press(key);
      }),
    select: (input) =>
      act((page) =>
        locate(page, input.target).selectOption(
          input.value as string | string[],
        ),
      ),
    check: (input) =>
      act((page) =>
        locate(page, input.target).setChecked(input.checked !== false),
      ),
    hover: (input) => act((page) => locate(page, input.target).hover()),
    drag: (input) =>
      act((page) =>
        locate(page, input.source).dragTo(locate(page, input.target)),
      ),
    scroll: (input) => {
      const direction = optionalString(input, 'direction') ?? 'down';
      const amount = optionalNumber(input, 'amount') ?? 600;
      const deltas: Record<string, [number, number]> = {
        up: [0, -amount],
        down: [0, amount],
        left: [-amount, 0],
        right: [amount, 0],
      };
      const delta = deltas[direction];
      if (!delta)
        throw new TypeError(
          'browser: direction must be up, down, left or right',
        );
      return act((page) => page.mouse.wheel(...delta));
    },
    upload: (input) => {
      const paths = files(input.files);
      return act((page) => locate(page, input.target).setInputFiles(paths));
    },
    dialog: (input) =>
      onTab(async (tab) => {
        if (input.files !== undefined)
          await tab.replyToFileChooser(files(input.files));
        else
          await tab.replyToDialog(
            input.accept !== false,
            optionalString(input, 'promptText'),
          );
        return tab.blocker;
      }),
    wait: async (input) => {
      const ms = optionalNumber(input, 'ms');
      if (ms !== undefined) return sleep(ms);
      const timeout = Math.min(
        optionalNumber(input, 'timeout') ?? DEFAULT_WAIT_MS,
        MAX_WAIT_MS,
      );
      const target = optionalString(input, 'target');
      const text = optionalString(input, 'text');
      const url = optionalString(input, 'url');
      const load = optionalString(input, 'load');
      if (!target && !text && !url && !load)
        throw new TypeError(
          'browser: wait needs milliseconds, a target, or { text | url | load }',
        );
      return act(async (page) => {
        if (target)
          await locate(page, target).waitFor({
            state: (optionalString(input, 'state') ?? 'visible') as
              | 'attached'
              | 'detached'
              | 'visible'
              | 'hidden',
            timeout,
          });
        if (text)
          await page
            .getByText(text)
            .first()
            .waitFor({ state: 'visible', timeout });
        if (url)
          await page.waitForURL((current) => current.href.includes(url), {
            timeout,
          });
        if (load)
          await page.waitForLoadState(
            load as 'load' | 'domcontentloaded' | 'networkidle',
            { timeout },
          );
      });
    },
    back: () =>
      navigate((page) => page.goBack({ waitUntil: 'domcontentloaded' })),
    forward: () =>
      navigate((page) => page.goForward({ waitUntil: 'domcontentloaded' })),
    reload: () =>
      navigate((page) => page.reload({ waitUntil: 'domcontentloaded' })),
    evaluate: (input) => {
      const fn = optionalString(input, 'fn');
      const expression = fn
        ? `(${fn})(${input.arg === undefined ? '' : JSON.stringify(input.arg)})`
        : requiredString(input, 'expression');
      return onTab(async (tab) => {
        try {
          return await tab.run((page) => page.evaluate(expression));
        } catch (error) {
          if (error instanceof DialogInterruptedError)
            throw new Error(
              'The script opened a dialog; answer it with browser.dialog()',
            );
          throw error;
        }
      });
    },
    screenshot: (input) => {
      const target = optionalString(input, 'target');
      return onTab(async (tab) => {
        const image = await tab.run((page) =>
          target
            ? locate(page, target).screenshot({ type: 'jpeg', quality: 80 })
            : page.screenshot({
                type: 'jpeg',
                quality: 80,
                fullPage: input.fullPage === true,
              }),
        );
        return `data:image/jpeg;base64,${image.toString('base64')}`;
      });
    },
  };

  return {
    load() {
      thread();
      return moduleSource;
    },
    dispatch(operation: string, input: unknown) {
      if (!Object.hasOwn(operations, operation))
        throw new Error(`Unknown browser operation: ${operation}`);
      const args =
        input !== null && typeof input === 'object' && !Array.isArray(input)
          ? (input as Input)
          : {};
      return operations[operation](args);
    },
  };
}
