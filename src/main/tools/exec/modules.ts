import fs from 'node:fs/promises';
import path from 'node:path';
import { createExecBrowser, type ExecBrowserContext } from './browser';
import type { ExecModules } from './runtime';

const MAX_READ_BYTES = 8 * 1024 * 1024;

const encodings = new Set<string>([
  'utf8',
  'utf-8',
  'ascii',
  'latin1',
  'binary',
  'base64',
  'base64url',
  'hex',
  'utf16le',
  'utf-16le',
  'ucs2',
  'ucs-2',
]);

const fsMethods = [
  'readFile',
  'writeFile',
  'appendFile',
  'readdir',
  'stat',
  'mkdir',
] as const;

const pathMethods = [
  'join',
  'resolve',
  'normalize',
  'dirname',
  'basename',
  'extname',
  'relative',
  'isAbsolute',
  'parse',
  'format',
] as const;

const fsPromisesSource = `
const call = (name, args) => globalThis.__execModuleCall('fs.' + name, args);
const options = (value, allowed) => {
  if (typeof value === 'string' && allowed.includes('encoding')) return { encoding: value };
  if (value == null) return {};
  if (typeof value !== 'object' || Array.isArray(value)) throw new TypeError('Invalid fs options');
  for (const key of Object.keys(value))
    if (!allowed.includes(key)) throw new Error('Unsupported fs option: ' + key);
  return value;
};
const data = (value) => {
  if (typeof value === 'string') return value;
  if (ArrayBuffer.isView(value)) return Array.from(new Uint8Array(value.buffer, value.byteOffset, value.byteLength));
  throw new TypeError('File data must be a string or typed array');
};
class Entry {
  #type;
  constructor(type) { this.#type = type; }
  isFile() { return this.#type === 'file'; }
  isDirectory() { return this.#type === 'directory'; }
  isSymbolicLink() { return this.#type === 'symlink'; }
}
export async function readFile(path, value) {
  const result = await call('readFile', { path, ...options(value, ['encoding']) });
  return Array.isArray(result) ? new Uint8Array(result) : result;
}
export async function writeFile(path, value, config) {
  await call('writeFile', { path, data: data(value), ...options(config, ['encoding']) });
}
export async function appendFile(path, value, config) {
  await call('appendFile', { path, data: data(value), ...options(config, ['encoding']) });
}
export async function readdir(path, config) {
  const { withFileTypes = false } = options(config, ['encoding', 'withFileTypes']);
  const entries = await call('readdir', { path });
  return withFileTypes
    ? entries.map(({ name, type }) => Object.assign(new Entry(type), { name, parentPath: path }))
    : entries.map(({ name }) => name);
}
export async function stat(path) {
  const { type, size, mtimeMs, birthtimeMs } = await call('stat', { path });
  return Object.assign(new Entry(type), { size, mtimeMs, birthtimeMs, mtime: new Date(mtimeMs), birthtime: new Date(birthtimeMs) });
}
export async function mkdir(path, config) {
  await call('mkdir', { path, ...options(config, ['recursive']) });
}
export default Object.freeze({ ${fsMethods.join(', ')} });
`;

const fsSource = `
import promises from 'node:fs/promises';
export { promises };
const callback = (operation, args) => {
  const done = args.pop();
  if (typeof done !== 'function') throw new TypeError('Callback required; use fs.promises with await');
  operation(...args).then((value) => done(null, value), (error) => done(error));
};
${fsMethods.map((method) => `export const ${method} = (...args) => callback(promises.${method}, args);`).join('\n')}
export default Object.freeze({ promises, ${fsMethods.join(', ')} });
`;

function pathSource(name: string) {
  let style: 'posix' | 'win32' =
    process.platform === 'win32' ? 'win32' : 'posix';
  if (name.endsWith('/win32')) style = 'win32';
  else if (name.endsWith('/posix')) style = 'posix';
  const api = (variant: 'posix' | 'win32') => `Object.freeze({
    sep: ${JSON.stringify(path[variant].sep)},
    delimiter: ${JSON.stringify(path[variant].delimiter)},
    ${pathMethods.map((method) => `${method}: (...args) => call('${variant}.${method}', args)`).join(',\n    ')}
  })`;
  return `
const call = globalThis.__execModuleSync;
export const posix = ${api('posix')};
export const win32 = ${api('win32')};
const api = ${style};
${['sep', 'delimiter', ...pathMethods].map((method) => `export const ${method} = api.${method};`).join('\n')}
export default Object.freeze({ ...api, posix, win32 });
`;
}

type Input = Record<string, unknown>;

function filePath(input: Input) {
  const value = input.path;
  if (typeof value !== 'string' || !value || value.includes('\0'))
    throw new TypeError('fs: path must be a non-empty string');
  return value;
}

function encodingOf(input: Input) {
  const { encoding } = input;
  if (encoding === undefined || encoding === null) return undefined;
  if (typeof encoding !== 'string' || !encodings.has(encoding))
    throw new TypeError(`fs: unsupported encoding ${String(encoding)}`);
  return encoding as NonNullable<Parameters<Buffer['toString']>[0]>;
}

function contentOf(input: Input) {
  const { data } = input;
  if (typeof data === 'string')
    return Buffer.from(data, encodingOf(input) ?? 'utf8');
  if (
    Array.isArray(data) &&
    data.every((byte) => Number.isInteger(byte) && byte >= 0 && byte <= 255)
  )
    return Buffer.from(data as number[]);
  throw new TypeError('fs: data must be a string or bytes');
}

export function createExecModules(context: ExecBrowserContext): ExecModules {
  const browser = createExecBrowser(context);
  const root = context.workspace || process.cwd();
  const resolve = (value: string) => path.resolve(root, value);

  const fsOperations: Record<string, (input: Input) => Promise<unknown>> = {
    readFile: async (input) => {
      const file = resolve(filePath(input));
      if ((await fs.stat(file)).size > MAX_READ_BYTES)
        throw new Error('fs: exec file reads are limited to 8 MiB');
      const content = await fs.readFile(file);
      const encoding = encodingOf(input);
      return encoding ? content.toString(encoding) : Array.from(content);
    },
    writeFile: async (input) => {
      await fs.writeFile(resolve(filePath(input)), contentOf(input));
    },
    appendFile: async (input) => {
      await fs.appendFile(resolve(filePath(input)), contentOf(input));
    },
    readdir: async (input) => {
      const entries = await fs.readdir(resolve(filePath(input)), {
        withFileTypes: true,
      });
      return entries.map((entry) => {
        let type = 'other';
        if (entry.isSymbolicLink()) type = 'symlink';
        else if (entry.isDirectory()) type = 'directory';
        else if (entry.isFile()) type = 'file';
        return { name: entry.name, type };
      });
    },
    stat: async (input) => {
      const info = await fs.lstat(resolve(filePath(input)));
      let type = 'other';
      if (info.isSymbolicLink()) type = 'symlink';
      else if (info.isDirectory()) type = 'directory';
      else if (info.isFile()) type = 'file';
      return {
        type,
        size: info.size,
        mtimeMs: info.mtimeMs,
        birthtimeMs: info.birthtimeMs,
      };
    },
    mkdir: async (input) => {
      await fs.mkdir(resolve(filePath(input)), {
        recursive: input.recursive === true,
      });
    },
  };

  return {
    load(name) {
      switch (name) {
        case 'browser':
          return browser.load();
        case 'fs':
        case 'node:fs':
          return fsSource;
        case 'fs/promises':
        case 'node:fs/promises':
          return fsPromisesSource;
        case 'path':
        case 'node:path':
        case 'path/posix':
        case 'node:path/posix':
        case 'path/win32':
        case 'node:path/win32':
          return pathSource(name);
        default:
          throw new Error(
            `Unsupported exec import: ${name}. Available modules: browser, node:fs, node:fs/promises, node:path.`,
          );
      }
    },
    sync(operation, input) {
      const [variant, method] = operation.split('.');
      if (
        (variant !== 'posix' && variant !== 'win32') ||
        !pathMethods.includes(method as (typeof pathMethods)[number]) ||
        !Array.isArray(input)
      )
        throw new Error(`Unknown module operation: ${operation}`);
      const api = path[variant];
      let args: unknown[] = input;
      // Resolve against the conversation workspace, never the app's cwd.
      if (method === 'resolve') args = [root, ...input];
      else if (method === 'relative')
        args = input.map((value) => api.resolve(root, String(value)));
      return (
        api[method as (typeof pathMethods)[number]] as (
          ...values: unknown[]
        ) => unknown
      )(...args);
    },
    async dispatch(operation, input) {
      context.signal.throwIfAborted();
      const [module, method] = [
        operation.slice(0, operation.indexOf('.')),
        operation.slice(operation.indexOf('.') + 1),
      ];
      const args =
        input !== null && typeof input === 'object' && !Array.isArray(input)
          ? (input as Input)
          : {};
      if (module === 'browser') return browser.dispatch(method, args);
      if (module === 'fs' && Object.hasOwn(fsOperations, method))
        return fsOperations[method](args);
      throw new Error(`Unknown module operation: ${operation}`);
    },
  };
}
