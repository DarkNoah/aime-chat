/** @jest-environment node */
import {
  bindHubAuth,
  getHubProviderId,
  hubModels,
  parseHubModels,
} from './hub-models';

jest.mock('electron', () => ({
  app: { getName: () => 'aime-chat' },
  BrowserWindow: { getAllWindows: () => [] },
}));

jest.mock('electron-log', () => ({
  info: jest.fn(),
  warn: jest.fn(),
}));

jest.mock('../auth/config', () => ({
  getAuthBaseUrl: jest.fn(),
}));

const { getAuthBaseUrl } = jest.requireMock('../auth/config') as {
  getAuthBaseUrl: jest.Mock;
};

describe('parseHubModels', () => {
  it('reads the OpenAI-compatible data list', () => {
    expect(
      parseHubModels({
        object: 'list',
        data: [
          { id: 'gpt-4o', name: 'GPT-4o' },
          { id: 'deepseek-chat' },
          { id: 'gpt-4o' },
          { id: '' },
        ],
      }),
    ).toEqual([
      expect.objectContaining({
        id: 'gpt-4o',
        name: 'GPT-4o',
        isActive: true,
        providerType: 'openai',
      }),
      expect.objectContaining({
        id: 'deepseek-chat',
        name: 'deepseek-chat',
        isActive: true,
      }),
    ]);
  });

  it('accepts a bare array payload', () => {
    expect(parseHubModels([{ id: 'local-model' }])).toEqual([
      expect.objectContaining({ id: 'local-model', name: 'local-model' }),
    ]);
  });

  it('rejects an unexpected payload', () => {
    expect(() => parseHubModels({ models: 'nope' })).toThrow(
      'Hub models response is invalid',
    );
  });
});

describe('hubModels.sync', () => {
  const originalFetch = global.fetch;
  const originalAppName = process.env.APP_NAME;
  const fetchMock = jest.fn();
  const getSession = jest.fn();
  const getRequestHeaders = jest.fn();

  beforeEach(() => {
    hubModels.reset();
    fetchMock.mockReset();
    getSession.mockReset();
    getRequestHeaders.mockReset();
    global.fetch = fetchMock as typeof fetch;
    process.env.APP_NAME = 'Aime Chat';
    bindHubAuth({ getSession, getRequestHeaders });
    getAuthBaseUrl.mockReturnValue('https://hub.example');
    getSession.mockResolvedValue({
      user: { id: 'u1' },
      session: { id: 's1', userId: 'u1', token: 'session-token' },
    });
    getRequestHeaders.mockResolvedValue({
      Accept: 'application/json',
      Authorization: 'Bearer session-token',
      cookie: 'better-auth.session_token=abc',
    });
  });

  afterEach(() => {
    global.fetch = originalFetch;
    hubModels.reset();
    if (originalAppName === undefined) {
      delete process.env.APP_NAME;
    } else {
      process.env.APP_NAME = originalAppName;
    }
  });

  it('loads models from AUTH_BASE_URL/v1/models with the current session', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      statusText: 'OK',
      text: async () =>
        JSON.stringify({
          data: [{ id: 'hub-model', name: 'Hub Model' }],
        }),
    });

    await hubModels.sync();

    expect(fetchMock).toHaveBeenCalledWith(
      'https://hub.example/v1/models',
      expect.objectContaining({
        method: 'GET',
        headers: expect.objectContaining({
          Authorization: 'Bearer session-token',
          cookie: 'better-auth.session_token=abc',
        }),
      }),
    );
    expect(getHubProviderId()).toBe('Aime Chat');
    expect(hubModels.toProvider()).toEqual(
      expect.objectContaining({
        id: 'Aime Chat',
        name: 'Aime Chat',
        type: 'openai',
        isStatic: true,
        readOnly: true,
        models: [
          expect.objectContaining({ id: 'hub-model', name: 'Hub Model' }),
        ],
      }),
    );
    expect(hubModels.toProviderEntity()).toEqual(
      expect.objectContaining({
        id: 'Aime Chat',
        type: 'openai',
        apiBase: 'https://hub.example/v1',
        apiKey: 'session-token',
      }),
    );
  });

  it('clears the virtual provider after sign out', async () => {
    getSession.mockResolvedValue(null);

    await hubModels.sync();

    expect(fetchMock).not.toHaveBeenCalled();
    expect(hubModels.toProvider()).toBeNull();
  });
});
