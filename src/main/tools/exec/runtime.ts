import { setImmediate as yieldLoop } from 'node:timers/promises';
import {
  newQuickJSWASMModuleFromVariant,
  type QuickJSDeferredPromise,
  type QuickJSHandle,
  type QuickJSWASMModule,
} from 'quickjs-emscripten-core';
import variant from '@jitl/quickjs-singlefile-cjs-release-sync';
import { execModuleSource } from './source';

export const EXEC_LIMITS = {
  memoryBytes: 64 * 1024 * 1024,
  stackBytes: 512 * 1024,
  cpuMs: 2000,
  calls: 512,
  concurrentCalls: 32,
  transferBytes: 16 * 1024 * 1024,
};

export interface ExecModules {
  /** Source of a host-provided ES module, e.g. `browser`. */
  load(name: string): string;
  /** Synchronous, pure helpers such as `node:path`. */
  sync(operation: string, input: unknown): unknown;
  dispatch(operation: string, input: unknown): Promise<unknown>;
}

export interface RunExecOptions {
  code: string;
  signal: AbortSignal;
  deadline: number;
  catalog: { name: string; description: string; inputSchema?: unknown }[];
  dispatch: (name: string, input: unknown) => Promise<unknown>;
  emit: (kind: 'text' | 'image', value: unknown) => void;
  modules: ExecModules;
}

let quickjs: Promise<QuickJSWASMModule> | undefined;

function getQuickJS() {
  quickjs ??= newQuickJSWASMModuleFromVariant(variant).catch((error) => {
    quickjs = undefined;
    throw error;
  });
  return quickjs;
}

const errorMessage = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

/** Only JSON strings cross the WASM boundary; no host objects or functions reach guest code. */
export async function runExec(options: RunExecOptions) {
  const source = await execModuleSource(options.code);
  const engine = await getQuickJS();
  options.signal.throwIfAborted();
  const runtime = engine.newRuntime();
  runtime.setMemoryLimit(EXEC_LIMITS.memoryBytes);
  runtime.setMaxStackSize(EXEC_LIMITS.stackBytes);
  const vm = runtime.newContext();
  runtime.setModuleLoader(
    (name) => {
      try {
        return options.modules.load(name);
      } catch (error) {
        return {
          error: error instanceof Error ? error : new Error(String(error)),
        };
      }
    },
    (_, name) => name,
  );
  let closed = false;
  let calls = 0;
  let cpuMs = 0;
  let sliceStart = performance.now();
  let wake: (() => void) | undefined;
  const pending = new Set<QuickJSDeferredPromise>();
  const completed: (() => void)[] = [];
  let program: QuickJSHandle | undefined;
  let parse: QuickJSHandle | undefined;
  runtime.setInterruptHandler(
    () =>
      options.signal.aborted ||
      Date.now() >= options.deadline ||
      cpuMs + performance.now() - sliceStart > EXEC_LIMITS.cpuMs,
  );
  const execute = <T>(operation: () => T): T => {
    sliceStart = performance.now();
    try {
      return operation();
    } finally {
      cpuMs += performance.now() - sliceStart;
    }
  };
  const check = () => {
    options.signal.throwIfAborted();
    if (Date.now() >= options.deadline)
      throw new Error('exec execution timed out');
    if (cpuMs > EXEC_LIMITS.cpuMs)
      throw new Error('exec CPU time limit exceeded');
  };
  const notify = () => wake?.();
  options.signal.addEventListener('abort', notify);

  try {
    parse = vm.unwrapResult(vm.evalCode('JSON.parse'));
    const deserialize = (value: unknown) => {
      if (value === undefined) return vm.undefined.dup();
      const json = JSON.stringify(value);
      if (json === undefined) return vm.undefined.dup();
      if (Buffer.byteLength(json) > EXEC_LIMITS.transferBytes)
        throw new Error('Nested call result exceeds 16 MiB');
      const text = vm.newString(json);
      try {
        return vm.unwrapResult(vm.callFunction(parse!, vm.undefined, text));
      } finally {
        text.dispose();
      }
    };
    const emit = vm.newFunction('_emit', (kind, json) => {
      check();
      const type = vm.getString(kind);
      if (type !== 'text' && type !== 'image')
        throw new Error('Unknown output type');
      options.emit(type, JSON.parse(vm.getString(json)));
      return vm.undefined;
    });
    const createCall = (dispatch: RunExecOptions['dispatch']) =>
      vm.newFunction('_call', (name, args) => {
        check();
        calls += 1;
        if (
          calls > EXEC_LIMITS.calls ||
          pending.size >= EXEC_LIMITS.concurrentCalls
        )
          throw new Error('exec call limit exceeded');
        const target = vm.getString(name);
        const json = vm.getString(args);
        if (Buffer.byteLength(json) > EXEC_LIMITS.transferBytes)
          throw new Error('exec call input exceeds 16 MiB');
        const input = JSON.parse(json);
        const deferred = vm.newPromise();
        pending.add(deferred);
        const settle = (value: unknown, rejected: boolean) => {
          if (closed) return;
          completed.push(() => {
            try {
              const handle = rejected
                ? vm.newError(errorMessage(value))
                : deserialize(value);
              try {
                if (rejected) {
                  const code = (value as { code?: unknown } | null)?.code;
                  if (typeof code === 'string') {
                    const codeHandle = vm.newString(code);
                    vm.setProp(handle, 'code', codeHandle);
                    codeHandle.dispose();
                  }
                  deferred.reject(handle);
                } else deferred.resolve(handle);
              } finally {
                handle.dispose();
              }
            } catch (error) {
              const handle = vm.newError(errorMessage(error));
              deferred.reject(handle);
              handle.dispose();
            } finally {
              pending.delete(deferred);
              deferred.dispose();
            }
          });
          notify();
        };
        // Start on the next host microtask: synchronous guest completion cancels unawaited calls.
        Promise.resolve()
          .then(() => {
            if (closed) return undefined;
            check();
            return dispatch(target, input);
          })
          .then(
            (result) => settle(result, false),
            (error) => settle(error, true),
          )
          .catch(() => undefined);
        return deferred.handle;
      });
    const call = createCall(options.dispatch);
    const moduleCall = createCall(options.modules.dispatch);
    const moduleSync = vm.newFunction('_moduleSync', (name, args) => {
      check();
      return deserialize(
        options.modules.sync(
          vm.getString(name),
          JSON.parse(vm.getString(args)),
        ),
      );
    });
    vm.setProp(vm.global, '_emit', emit);
    vm.setProp(vm.global, '_call', call);
    vm.setProp(vm.global, '_moduleCall', moduleCall);
    vm.setProp(vm.global, '_moduleSync', moduleSync);
    emit.dispose();
    call.dispose();
    moduleCall.dispose();
    moduleSync.dispose();
    const bootstrap = `(() => {
      const emit = globalThis._emit, call = globalThis._call;
      const moduleCall = globalThis._moduleCall, moduleSync = globalThis._moduleSync;
      delete globalThis._emit; delete globalThis._call;
      delete globalThis._moduleCall; delete globalThis._moduleSync;
      const stringify = JSON.stringify;
      const catalog = ${JSON.stringify(options.catalog)};
      const tools = Object.create(null);
      for (const {name, inputSchema} of catalog) {
        const invoke = input => call(name, stringify(input === undefined ? {} : input));
        Object.defineProperty(invoke, 'inputSchema', { value: inputSchema, enumerable: true });
        tools[name] = Object.freeze(invoke);
      }
      Object.defineProperties(globalThis, {
        __execModuleCall: { value: (name, args) => moduleCall(name, stringify(args === undefined ? {} : args)) },
        __execModuleSync: { value: (name, args) => moduleSync(name, stringify(args)) },
        tools: { value: Object.freeze(tools) },
        ALL_TOOLS: { value: Object.freeze(catalog.map(({name, description}) => Object.freeze({name, description}))) },
        text: { value: value => {
          let json;
          try { json = stringify(value); } catch { json = stringify(String(value)); }
          emit('text', json === undefined ? stringify(String(value)) : json);
        } },
        image: { value: value => emit('image', stringify(value)) },
      });
    })()`;
    execute(() =>
      vm.unwrapResult(vm.evalCode(bootstrap, 'exec-bootstrap.js')).dispose(),
    );
    program = execute(() => {
      const exports = vm.unwrapResult(
        vm.evalCode(source, 'exec.js', { type: 'module' }),
      );
      try {
        return vm.getProp(exports, 'default');
      } finally {
        exports.dispose();
      }
    });
    for (;;) {
      check();
      execute(() => {
        for (const settle of completed.splice(0)) settle();
        const jobs = runtime.executePendingJobs(50);
        if (jobs.error) {
          try {
            throw new Error(String(jobs.error.context.dump(jobs.error)));
          } finally {
            jobs.error.dispose();
          }
        }
      });
      const state = execute(() => vm.getPromiseState(program!));
      if (state.type === 'fulfilled') {
        state.value.dispose();
        break;
      }
      if (state.type === 'rejected') {
        try {
          const error = execute(() => vm.dump(state.error)) as
            | { message?: string; name?: string }
            | string;
          throw new Error(
            typeof error === 'string'
              ? error
              : [error?.name, error?.message ?? 'JavaScript execution failed']
                  .filter(Boolean)
                  .join(': '),
          );
        } finally {
          state.error.dispose();
        }
      }
      if (!runtime.hasPendingJob() && completed.length === 0) {
        if (pending.size === 0)
          throw new Error('Script is awaiting a promise that cannot settle');
        let timer: ReturnType<typeof setTimeout> | undefined;
        // eslint-disable-next-line no-await-in-loop, no-loop-func
        await new Promise<void>((resolve) => {
          wake = resolve;
          if (options.signal.aborted || completed.length) resolve();
          const timeout = options.deadline - Date.now();
          if (Number.isFinite(timeout))
            timer = setTimeout(resolve, Math.max(0, timeout));
        });
        clearTimeout(timer);
        wake = undefined;
      } else {
        // eslint-disable-next-line no-await-in-loop
        await yieldLoop();
      }
    }
  } finally {
    closed = true;
    options.signal.removeEventListener('abort', notify);
    for (const deferred of pending) deferred.dispose();
    program?.dispose();
    parse?.dispose();
    vm.dispose();
    runtime.dispose();
  }
}
