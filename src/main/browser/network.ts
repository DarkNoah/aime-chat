/* eslint-disable no-void, max-classes-per-file -- Body reads run in the background; the recorder writes into the log. */
import type { Page, Request, Response } from 'playwright';

const REDACTED = '[redacted]';
export const NETWORK_RETENTION_MS = 15 * 60_000;
const MAX_RECORDS = 500;
const MAX_THREAD_BYTES = 16 * 1024 * 1024;
const MAX_BODY_CHARS = 64 * 1024;
const MAX_BODY_READ_BYTES = 8 * 1024 * 1024;
const MAX_HEADERS = 64;
const MAX_HEADER_VALUE = 2048;
const MAX_HEADER_BYTES = 32 * 1024;
const MAX_BODY_READS = 8;
const MAX_SNIPPET = 160;

function sensitive(name: string) {
  const key = name.toLowerCase().replace(/[^a-z0-9]/g, '');
  return (
    /password|passwd|passphrase|secret|token|cookie|authorization|authentication|authkey|auth$|credential|apikey|accesskey|privatekey|csrf|xsrf|session|signature/.test(
      key,
    ) || ['auth', 'session', 'sid', 'key', 'jwt', 'pwd', 'otp'].includes(key)
  );
}

export function redactText(text: string) {
  return text
    .replace(
      /(^|\n)((?:cookie|set-cookie|(?:proxy-)?authorization)\s*:\s*)[^\r\n]*/gi,
      `$1$2${REDACTED}`,
    )
    .replace(/(https?:\/\/)[^\s/@?#]+@/gi, '$1')
    .replace(/\b(Bearer|Basic)\s+[A-Za-z\d+/=._~-]+/gi, `$1 ${REDACTED}`)
    .replace(/\beyJ[A-Za-z\d_-]+\.eyJ[A-Za-z\d_-]+\.[A-Za-z\d_-]+/g, REDACTED)
    .replace(
      /(\b[\w.-]{0,64}(?:password|passwd|passphrase|secret|token|cookie|authorization|credential|api[-_]?key|access[-_]?key|private[-_]?key|csrf|xsrf|session|signature|jwt|pwd|otp)[\w.-]{0,64}["']?\s*[:=]\s*)("[^"\r\n]*"|'[^'\r\n]*'|[^\s,;&]+)/gi,
      `$1${REDACTED}`,
    );
}

function sanitizeParams(params: URLSearchParams) {
  const sanitized = new URLSearchParams();
  params.forEach((value, name) => {
    const secret = sensitive(name) || /^(code|state|sig)$/i.test(name);
    sanitized.append(name, secret ? REDACTED : redactText(value));
  });
  return sanitized;
}

export function safeUrl(value: string) {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return undefined;
    url.username = '';
    url.password = '';
    url.hash = '';
    url.search = sanitizeParams(url.searchParams).toString();
    return url.href.slice(0, 8192);
  } catch {
    return undefined;
  }
}

export function safeHeaders(headers: Record<string, string>, base: string) {
  const result: Record<string, string> = {};
  let bytes = 0;
  for (const [name, value] of Object.entries(headers).slice(0, MAX_HEADERS)) {
    // eslint-disable-next-line no-continue
    if (name.length > 256) continue;
    let sanitized: string;
    if (sensitive(name)) sanitized = REDACTED;
    else if (/^(location|referer|content-location)$/i.test(name)) {
      try {
        sanitized = safeUrl(new URL(value, base).href) ?? REDACTED;
      } catch {
        sanitized = REDACTED;
      }
    } else sanitized = redactText(value);
    const limited = sanitized.slice(0, MAX_HEADER_VALUE);
    bytes += name.length + limited.length;
    if (bytes > MAX_HEADER_BYTES) break;
    result[name] = limited;
  }
  return result;
}

type Body = { text: string; truncated?: boolean } | { omitted: string };

function bodyType(headers: Record<string, string>) {
  return (headers['content-type'] ?? '').split(';', 1)[0].trim().toLowerCase();
}

const isJson = (type: string) =>
  type === 'application/json' || type.endsWith('+json');

const TEXT_APPLICATION_TYPES = new Set([
  'application/javascript',
  'application/x-javascript',
  'application/ecmascript',
  'application/x-ecmascript',
  'application/typescript',
  'application/xml',
  'application/graphql',
  'application/x-www-form-urlencoded',
  'application/sql',
]);

/** Keep textual bodies, including scripts and stylesheets; omit binaries and downloads. */
function bodyPolicy(headers: Record<string, string>) {
  if (headers['content-disposition']?.toLowerCase().includes('attachment'))
    return 'download';
  const type = bodyType(headers);
  if (
    isJson(type) ||
    type.startsWith('text/') ||
    type.endsWith('+xml') ||
    TEXT_APPLICATION_TYPES.has(type)
  )
    return undefined;
  return type ? `content type ${type}` : 'unknown content type';
}

export function decodeBody(
  buffer: Buffer,
  headers: Record<string, string>,
): Body {
  if (!buffer.length) return { text: '' };
  const omitted = bodyPolicy(headers);
  if (omitted) return { omitted };
  if (buffer.length > MAX_BODY_READ_BYTES) return { omitted: 'size limit' };
  const type = bodyType(headers);
  let text = buffer.toString('utf8');
  if (type === 'application/x-www-form-urlencoded')
    text = sanitizeParams(new URLSearchParams(text)).toString();
  else if (isJson(type) || (type === 'text/plain' && /^\s*[[{]/.test(text))) {
    try {
      text = JSON.stringify(
        JSON.parse(text, (key, value: unknown) => {
          if (sensitive(key)) return REDACTED;
          return typeof value === 'string' ? redactText(value) : value;
        }),
      );
    } catch {
      text = redactText(text);
    }
  } else text = redactText(text);
  return text.length > MAX_BODY_CHARS
    ? { text: text.slice(0, MAX_BODY_CHARS), truncated: true }
    : { text };
}

export type NetworkState = 'pending' | 'finished' | 'failed';

export interface NetworkRecord {
  id: string;
  tabId: string;
  startedAt: number;
  url: string;
  method: string;
  resourceType: string;
  state: NetworkState;
  status?: number;
  statusText?: string;
  mimeType?: string;
  durationMs?: number;
  error?: string;
  redirectedFrom?: string;
  requestHeaders: Record<string, string>;
  responseHeaders?: Record<string, string>;
  requestBody?: string;
  requestBodyOmitted?: string;
  requestBodyTruncated?: boolean;
  responseBody?: string;
  responseBodyOmitted?: string;
  responseBodyTruncated?: boolean;
}

export type NetworkRecordInput = Omit<NetworkRecord, 'id' | 'state'>;
export type NetworkRecordPatch = Partial<
  Omit<NetworkRecord, 'id' | 'tabId' | 'startedAt' | 'url' | 'method'>
>;

export interface NetworkListFilters {
  /** Case-insensitive text searched in URLs, headers and bodies. */
  query?: string;
  url?: string;
  method?: string;
  status?: number;
  resourceType?: string | string[];
  state?: NetworkState;
  tabId?: string;
  limit?: number;
  offset?: number;
}

interface ThreadLog {
  capture?: { startedAt: number };
  records: Map<string, NetworkRecord>;
  sizes: WeakMap<NetworkRecord, number>;
  bytes: number;
  counter: number;
}

const recordSize = (record: NetworkRecord) =>
  record.url.length +
  JSON.stringify(record.requestHeaders).length +
  JSON.stringify(record.responseHeaders ?? {}).length +
  (record.requestBody?.length ?? 0) +
  (record.responseBody?.length ?? 0);

const iso = (time: number) => new Date(time).toISOString();

function summary(record: NetworkRecord) {
  return {
    id: record.id,
    tabId: record.tabId,
    method: record.method,
    url: record.url,
    status: record.status,
    resourceType: record.resourceType,
    state: record.state,
    mimeType: record.mimeType,
    durationMs: record.durationMs,
    startedAt: iso(record.startedAt),
    error: record.error,
    redirectedFrom: record.redirectedFrom,
  };
}

function search(record: NetworkRecord, query: string) {
  const fields: [string, string | undefined][] = [
    ['url', record.url],
    ['requestHeaders', JSON.stringify(record.requestHeaders)],
    ['requestBody', record.requestBody],
    [
      'responseHeaders',
      record.responseHeaders && JSON.stringify(record.responseHeaders),
    ],
    ['responseBody', record.responseBody],
  ];
  for (const [field, value] of fields) {
    const index = value?.toLowerCase().indexOf(query) ?? -1;
    if (index >= 0) {
      const start = Math.max(0, index - (MAX_SNIPPET - query.length) / 2);
      const end = Math.min(value!.length, start + MAX_SNIPPET);
      return {
        field,
        snippet: `${start > 0 ? '…' : ''}${value!.slice(Math.floor(start), end)}${end < value!.length ? '…' : ''}`,
      };
    }
  }
  return undefined;
}

function removeRecord(log: ThreadLog, record: NetworkRecord) {
  log.records.delete(record.id);
  log.bytes -= log.sizes.get(record) ?? 0;
}

/** Per-thread, in-memory request history. Records live for 15 minutes and are capped by count and size. */
export class NetworkLog {
  private readonly threads = new Map<string, ThreadLog>();

  private readonly now: () => number;

  constructor(now: () => number = Date.now) {
    this.now = now;
  }

  private thread(threadId: string) {
    let log = this.threads.get(threadId);
    if (!log) {
      log = { records: new Map(), sizes: new WeakMap(), bytes: 0, counter: 0 };
      this.threads.set(threadId, log);
    }
    return log;
  }

  private prune(log: ThreadLog) {
    const cutoff = this.now() - NETWORK_RETENTION_MS;
    for (const record of log.records.values()) {
      if (
        record.startedAt > cutoff &&
        log.records.size <= MAX_RECORDS &&
        log.bytes <= MAX_THREAD_BYTES
      )
        break;
      removeRecord(log, record);
    }
  }

  start(threadId: string, options?: { clear?: boolean }) {
    const log = this.thread(threadId);
    if (options?.clear) {
      log.records.clear();
      log.bytes = 0;
    }
    log.capture ??= { startedAt: this.now() };
    this.prune(log);
    return {
      active: true,
      startedAt: iso(log.capture.startedAt),
      records: log.records.size,
    };
  }

  stop(threadId: string) {
    const log = this.threads.get(threadId);
    if (log) {
      log.capture = undefined;
      this.prune(log);
    }
    return { active: false, records: log?.records.size ?? 0 };
  }

  isActive(threadId: string) {
    return !!this.threads.get(threadId)?.capture;
  }

  captureStart(threadId: string) {
    return this.threads.get(threadId)?.capture?.startedAt;
  }

  begin(threadId: string, input: NetworkRecordInput) {
    const log = this.threads.get(threadId);
    if (!log?.capture || input.startedAt < log.capture.startedAt)
      return undefined;
    log.counter += 1;
    const record: NetworkRecord = {
      ...input,
      id: `r${log.counter}`,
      state: 'pending',
    };
    const size = recordSize(record);
    log.records.set(record.id, record);
    log.sizes.set(record, size);
    log.bytes += size;
    this.prune(log);
    return record;
  }

  update(threadId: string, record: NetworkRecord, patch: NetworkRecordPatch) {
    const log = this.threads.get(threadId);
    if (log?.records.get(record.id) !== record) return;
    Object.assign(record, patch);
    const size = recordSize(record);
    log.bytes += size - (log.sizes.get(record) ?? 0);
    log.sizes.set(record, size);
    this.prune(log);
  }

  list(threadId: string, filters: NetworkListFilters = {}) {
    const log = this.threads.get(threadId);
    if (log) this.prune(log);
    const query = filters.query?.trim().toLowerCase() || undefined;
    let types: string[] | undefined;
    if (filters.resourceType)
      types = (
        Array.isArray(filters.resourceType)
          ? filters.resourceType
          : [filters.resourceType]
      ).map((type) => type.toLowerCase());
    const matches: (ReturnType<typeof summary> & {
      match?: { field: string; snippet: string };
    })[] = [];
    for (const record of [...(log?.records.values() ?? [])].reverse()) {
      if (
        (!filters.url || record.url.includes(filters.url)) &&
        (!filters.method ||
          record.method.toUpperCase() === filters.method.toUpperCase()) &&
        (filters.status === undefined || record.status === filters.status) &&
        (!filters.state || record.state === filters.state) &&
        (!filters.tabId || record.tabId === filters.tabId) &&
        (!types || types.includes(record.resourceType))
      ) {
        if (!query) matches.push(summary(record));
        else {
          const match = search(record, query);
          if (match) matches.push({ ...summary(record), match });
        }
      }
    }
    const offset = Math.max(0, Math.trunc(filters.offset ?? 0) || 0);
    const limit = Math.min(
      200,
      Math.max(1, Math.trunc(filters.limit ?? 50) || 50),
    );
    return {
      active: !!log?.capture,
      total: matches.length,
      requests: matches.slice(offset, offset + limit),
    };
  }

  read(threadId: string, id: string) {
    const log = this.threads.get(threadId);
    if (log) this.prune(log);
    const record = log?.records.get(id);
    if (!record)
      throw new Error(`Network request ${id} was not found or has expired.`);
    return { ...record, startedAt: iso(record.startedAt) };
  }

  removeThread(threadId: string) {
    this.threads.delete(threadId);
  }
}

interface Seen {
  threadId: string;
  record: NetworkRecord;
  responded?: boolean;
  finished?: boolean;
}

function startTime(request: Request) {
  const { startTime: time } = request.timing();
  return Number.isFinite(time) && time > 0 ? Math.floor(time) : Date.now();
}

/** Feeds Playwright page events of thread tabs into the {@link NetworkLog} while capture is on. */
export class NetworkRecorder {
  private readonly seen = new WeakMap<Request, Seen | null>();

  private readonly pages = new WeakSet<Page>();

  private reads = 0;

  private readonly readWaiters: Array<() => void> = [];

  private readonly log: NetworkLog;

  constructor(log: NetworkLog) {
    this.log = log;
  }

  track(threadId: string, tabId: string, page: Page) {
    if (this.pages.has(page)) return;
    this.pages.add(page);
    const pending = new Set<Seen>();
    const admit = (request: Request): Seen | undefined => {
      const known = this.seen.get(request);
      if (known !== undefined) return known ?? undefined;
      const url = safeUrl(request.url());
      const previous = request.redirectedFrom();
      const record =
        url &&
        this.log.begin(threadId, {
          tabId,
          startedAt: startTime(request),
          url,
          method: request.method(),
          resourceType: request.resourceType(),
          redirectedFrom: previous
            ? this.seen.get(previous)?.record.id
            : undefined,
          requestHeaders: safeHeaders(request.headers(), url),
        });
      if (!record) {
        this.seen.set(request, null);
        return undefined;
      }
      const seen: Seen = { threadId, record };
      this.seen.set(request, seen);
      pending.add(seen);
      const post = request.postDataBuffer();
      if (post) {
        const headers = request.headers();
        const encoding = headers['content-encoding']?.toLowerCase();
        const body: Body =
          encoding && encoding !== 'identity'
            ? { omitted: 'encoded request' }
            : decodeBody(post, headers);
        this.log.update(
          threadId,
          record,
          'text' in body
            ? { requestBody: body.text, requestBodyTruncated: body.truncated }
            : { requestBodyOmitted: body.omitted },
        );
      }
      return seen;
    };
    const responded = (response: Response) => {
      const seen = admit(response.request());
      if (!seen || seen.responded) return;
      seen.responded = true;
      const headers = response.headers();
      this.log.update(threadId, seen.record, {
        status: response.status(),
        statusText: response.statusText() || undefined,
        mimeType: bodyType(headers) || undefined,
        responseHeaders: safeHeaders(headers, seen.record.url),
      });
    };
    const ended = (request: Request) => {
      const seen = admit(request);
      if (!seen || seen.finished) return;
      seen.finished = true;
      pending.delete(seen);
      const { responseEnd } = request.timing();
      const durationMs = Math.round(
        responseEnd >= 0
          ? responseEnd
          : Math.max(0, Date.now() - seen.record.startedAt),
      );
      const failure = request.failure();
      if (failure) {
        this.log.update(threadId, seen.record, {
          state: 'failed',
          durationMs,
          error: failure.errorText || 'request failed',
        });
        return;
      }
      const response = request.existingResponse();
      if (response) responded(response);
      void this.finish(seen, request, response, durationMs);
    };
    const replay = (request: Request) => {
      if (!admit(request)) return;
      const response = request.existingResponse();
      if (response) responded(response);
      if (request.failure() || request.timing().responseEnd >= 0)
        ended(request);
    };
    const cleanup = () => {
      page
        .off('request', admit)
        .off('response', responded)
        .off('requestfinished', ended)
        .off('requestfailed', ended);
      for (const seen of pending)
        this.log.update(seen.threadId, seen.record, {
          state: 'failed',
          error: 'page closed',
          durationMs: Math.max(0, Date.now() - seen.record.startedAt),
        });
      pending.clear();
    };
    page
      .on('request', admit)
      .on('response', responded)
      .on('requestfinished', ended)
      .on('requestfailed', ended)
      .once('close', cleanup);
    // Requests issued before Playwright attached to this page, e.g. the first navigation of a new tab.
    if (this.log.isActive(threadId))
      void page
        .requests()
        .then((requests) => {
          if (!page.isClosed()) requests.forEach(replay);
          return undefined;
        })
        .catch(() => undefined);
  }

  private async finish(
    seen: Seen,
    request: Request,
    response: Response | null,
    durationMs: number,
  ) {
    let body: Body;
    if (!response) body = { omitted: 'response unavailable' };
    else {
      const status = response.status();
      const headers = response.headers();
      if (request.method() === 'HEAD' || status === 204 || status === 304)
        body = { text: '' };
      else if (status >= 300 && status < 400) body = { omitted: 'redirect' };
      else {
        const omitted = bodyPolicy(headers);
        if (omitted) body = { omitted };
        else if (Number(headers['content-length']) > MAX_BODY_READ_BYTES)
          body = { omitted: 'size limit' };
        else {
          await this.acquireRead();
          try {
            body = decodeBody(await response.body(), headers);
          } catch {
            body = { omitted: 'response unavailable' };
          } finally {
            this.releaseRead();
          }
        }
      }
    }
    this.log.update(seen.threadId, seen.record, {
      state: 'finished',
      durationMs,
      ...('text' in body
        ? { responseBody: body.text, responseBodyTruncated: body.truncated }
        : { responseBodyOmitted: body.omitted }),
    });
  }

  private async acquireRead() {
    while (this.reads >= MAX_BODY_READS) {
      await new Promise<void>((resolve) => {
        this.readWaiters.push(resolve);
      });
    }
    this.reads += 1;
  }

  private releaseRead() {
    this.reads -= 1;
    this.readWaiters.shift()?.();
  }
}

export const networkLog = new NetworkLog();
export const networkRecorder = new NetworkRecorder(networkLog);
