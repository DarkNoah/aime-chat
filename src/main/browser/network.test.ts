/**
 * @jest-environment node
 */
import { EventEmitter } from 'node:events';
import type { Page, Request, Response } from 'playwright';
import {
  decodeBody,
  NETWORK_RETENTION_MS,
  NetworkLog,
  NetworkRecorder,
  safeHeaders,
  safeUrl,
} from './network';

const input = (startedAt: number, url = 'https://api.example.com/users') => ({
  tabId: 't1',
  startedAt,
  url,
  method: 'GET',
  resourceType: 'fetch',
  requestHeaders: {},
});

describe('network redaction', () => {
  it('redacts credentials in URLs, headers and bodies', () => {
    expect(
      safeUrl(
        'https://user:pw@example.com/cb?code=abc&page=2&access_token=t#x',
      ),
    ).toBe(
      'https://example.com/cb?code=%5Bredacted%5D&page=2&access_token=%5Bredacted%5D',
    );
    expect(safeUrl('data:text/plain,hi')).toBeUndefined();
    expect(
      safeHeaders(
        {
          authorization: 'Bearer abc',
          'x-trace': 'Bearer secret',
          accept: '*/*',
        },
        'https://example.com',
      ),
    ).toEqual({
      authorization: '[redacted]',
      'x-trace': 'Bearer [redacted]',
      accept: '*/*',
    });
    expect(
      decodeBody(
        Buffer.from('{"user":"ada","password":"pw","nested":{"apiKey":"k"}}'),
        { 'content-type': 'application/json' },
      ),
    ).toEqual({
      text: '{"user":"ada","password":"[redacted]","nested":{"apiKey":"[redacted]"}}',
    });
  });

  it('keeps textual bodies within the size limit', () => {
    expect(
      decodeBody(Buffer.from('console.log(1)'), {
        'content-type': 'application/javascript',
      }),
    ).toEqual({ text: 'console.log(1)' });
    expect(
      decodeBody(Buffer.from('body{color:red}'), { 'content-type': 'text/css' }),
    ).toEqual({ text: 'body{color:red}' });
    expect(
      decodeBody(Buffer.from('export const n = 1'), {
        'content-type': 'text/javascript; charset=utf-8',
      }),
    ).toEqual({ text: 'export const n = 1' });
    expect(
      decodeBody(Buffer.from('x'), { 'content-type': 'image/png' }),
    ).toEqual({ omitted: 'content type image/png' });
    const long = decodeBody(Buffer.alloc(70 * 1024, 'a'), {
      'content-type': 'text/plain',
    });
    expect(long).toMatchObject({ truncated: true });
    expect('text' in long && long.text.length).toBe(64 * 1024);
  });
});

describe('NetworkLog', () => {
  let now = 1_000_000;
  const log = () => new NetworkLog(() => now);

  beforeEach(() => {
    now = 1_000_000;
  });

  it('records only while capture is active and after it started', () => {
    const network = log();
    expect(network.begin('a', input(now))).toBeUndefined();
    network.start('a');
    expect(network.begin('a', input(now - 1))).toBeUndefined();
    expect(network.begin('a', input(now))?.id).toBe('r1');
    network.stop('a');
    expect(network.begin('a', input(now))).toBeUndefined();
    expect(network.list('a')).toMatchObject({ active: false, total: 1 });
  });

  it('filters, searches and paginates newest first', () => {
    const network = log();
    network.start('a');
    const users = network.begin('a', input(now))!;
    network.update('a', users, {
      status: 200,
      state: 'finished',
      responseBody: '{"name":"Ada Lovelace"}',
    });
    const post = network.begin('a', {
      ...input(now, 'https://api.example.com/orders'),
      method: 'POST',
      resourceType: 'xhr',
    })!;
    network.update('a', post, { status: 500, state: 'finished' });
    network.begin('a', {
      ...input(now, 'https://cdn.example.com/a.png'),
      resourceType: 'image',
    });

    expect(network.list('a').requests.map((r) => r.id)).toEqual([
      'r3',
      'r2',
      'r1',
    ]);
    expect(
      network.list('a', { method: 'post' }).requests.map((r) => r.id),
    ).toEqual(['r2']);
    expect(network.list('a', { status: 500 }).total).toBe(1);
    expect(
      network
        .list('a', { resourceType: ['xhr', 'fetch'] })
        .requests.map((r) => r.id),
    ).toEqual(['r2', 'r1']);
    expect(network.list('a', { query: 'LOVELACE' }).requests).toEqual([
      expect.objectContaining({
        id: 'r1',
        match: { field: 'responseBody', snippet: '{"name":"Ada Lovelace"}' },
      }),
    ]);
    expect(
      network.list('a', { limit: 1, offset: 1 }).requests.map((r) => r.id),
    ).toEqual(['r2']);
    expect(network.read('a', 'r1')).toMatchObject({
      status: 200,
      responseBody: '{"name":"Ada Lovelace"}',
    });
    expect(() => network.read('b', 'r1')).toThrow('not found');
  });

  it('expires records and forgets deleted threads', () => {
    const network = log();
    network.start('a');
    network.begin('a', input(now));
    now += NETWORK_RETENTION_MS;
    expect(network.list('a').total).toBe(0);
    network.begin('a', input(now));
    network.removeThread('a');
    expect(network.list('a')).toEqual({
      active: false,
      total: 0,
      requests: [],
    });
  });

  it('caps the number of records per thread', () => {
    const network = log();
    network.start('a');
    for (let i = 0; i < 510; i += 1) network.begin('a', input(now));
    const { total, requests } = network.list('a', { limit: 1 });
    expect(total).toBe(500);
    expect(requests[0].id).toBe('r510');
  });
});

describe('NetworkRecorder', () => {
  function fakeRequest(options: {
    url: string;
    method?: string;
    postData?: string;
    headers?: Record<string, string>;
  }) {
    let response: Response | null = null;
    const request = {
      url: () => options.url,
      method: () => options.method ?? 'GET',
      resourceType: () => 'fetch',
      headers: () => options.headers ?? {},
      postDataBuffer: () =>
        options.postData === undefined ? null : Buffer.from(options.postData),
      redirectedFrom: () => null,
      timing: () => ({ startTime: Date.now(), responseEnd: 12 }),
      failure: () => null,
      existingResponse: () => response,
    } as unknown as Request;
    const respond = (
      status: number,
      body: string,
      contentType = 'application/json',
      readBody?: () => Promise<Buffer>,
    ) => {
      response = {
        request: () => request,
        status: () => status,
        statusText: () => 'OK',
        headers: () => ({ 'content-type': contentType }),
        body: readBody ?? (async () => Buffer.from(body)),
      } as unknown as Response;
      return response;
    };
    return { request, respond };
  }

  it('records requests and responses of a tracked page', async () => {
    const network = new NetworkLog();
    const recorder = new NetworkRecorder(network);
    const page = Object.assign(new EventEmitter(), {
      requests: async () => [],
      isClosed: () => false,
    });
    recorder.track('thread', 't1', page as unknown as Page);
    network.start('thread');

    const { request, respond } = fakeRequest({
      url: 'https://api.example.com/login',
      method: 'POST',
      postData: '{"user":"ada","password":"pw"}',
      headers: { 'content-type': 'application/json', cookie: 'sid=1' },
    });
    page.emit('request', request);
    page.emit('response', respond(200, '{"token":"abc","ok":true}'));
    page.emit('requestfinished', request);
    await new Promise((resolve) => {
      setImmediate(resolve);
    });

    expect(network.read('thread', 'r1')).toMatchObject({
      tabId: 't1',
      method: 'POST',
      state: 'finished',
      status: 200,
      durationMs: 12,
      requestHeaders: {
        'content-type': 'application/json',
        cookie: '[redacted]',
      },
      requestBody: '{"user":"ada","password":"[redacted]"}',
      responseBody: '{"token":"[redacted]","ok":true}',
    });

    page.emit('close');
    page.emit(
      'request',
      fakeRequest({ url: 'https://api.example.com/after' }).request,
    );
    expect(network.list('thread').total).toBe(1);
  });

  it('keeps script and stylesheet response bodies', async () => {
    const network = new NetworkLog();
    const recorder = new NetworkRecorder(network);
    const page = Object.assign(new EventEmitter(), {
      requests: async () => [],
      isClosed: () => false,
    });
    recorder.track('thread', 't1', page as unknown as Page);
    network.start('thread');

    const script = fakeRequest({ url: 'https://cdn.example.com/app.js' });
    page.emit('request', script.request);
    page.emit(
      'response',
      script.respond(200, 'console.log(1)', 'application/javascript'),
    );
    page.emit('requestfinished', script.request);

    const style = fakeRequest({ url: 'https://cdn.example.com/app.css' });
    page.emit('request', style.request);
    page.emit('response', style.respond(200, 'body{color:red}', 'text/css'));
    page.emit('requestfinished', style.request);

    await new Promise((resolve) => {
      setImmediate(resolve);
    });

    expect(network.read('thread', 'r1')).toMatchObject({
      responseBody: 'console.log(1)',
    });
    expect(network.read('thread', 'r2')).toMatchObject({
      responseBody: 'body{color:red}',
    });
  });

  it('waits for a free body-read slot instead of dropping the body', async () => {
    const network = new NetworkLog();
    const recorder = new NetworkRecorder(network);
    const page = Object.assign(new EventEmitter(), {
      requests: async () => [],
      isClosed: () => false,
    });
    recorder.track('thread', 't1', page as unknown as Page);
    network.start('thread');

    const releases: Array<() => void> = [];
    for (let i = 0; i < 9; i += 1) {
      const pending = fakeRequest({
        url: `https://api.example.com/item/${i}`,
      });
      page.emit('request', pending.request);
      page.emit(
        'response',
        pending.respond(200, `{"i":${i}}`, 'application/json', () => {
          return new Promise((resolve) => {
            releases.push(() => resolve(Buffer.from(`{"i":${i}}`)));
          });
        }),
      );
      page.emit('requestfinished', pending.request);
    }

    await new Promise((resolve) => {
      setImmediate(resolve);
    });
    expect(releases).toHaveLength(8);

    releases[0]();
    await new Promise((resolve) => {
      setImmediate(resolve);
    });
    expect(releases).toHaveLength(9);

    releases.slice(1).forEach((release) => release());
    await new Promise((resolve) => {
      setImmediate(resolve);
    });

    expect(network.read('thread', 'r9')).toMatchObject({
      responseBody: '{"i":8}',
    });
  });
});
