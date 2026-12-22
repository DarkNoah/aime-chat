/** @jest-environment node */
import { WeixinChannel } from '@/types/channel';
import { dbManager } from '@/main/db';
import mastraManager from '@/main/mastra';
import { agentManager } from '@/main/mastra/agents';
import { projectManager } from '@/main/project';
import { providersManager } from '@/main/providers';
import { channelManager } from '..';
import { WeixinChannelRuntime } from './index';
import { getUpdates, sendMessage } from './api';
import { MessageItemType } from './types';

jest.mock('electron', () => ({ app: { getPath: () => '/tmp' } }));
jest.mock('undici', () => ({}));
jest.mock('fluent-ffmpeg', () => ({}));
jest.mock('add-filename-increment', () => ({}));
jest.mock('@/entities/channels', () => ({ Channels: jest.fn() }));
jest.mock('@/main/db', () => ({
  dbManager: { dataSource: { getRepository: jest.fn() } },
}));
jest.mock('@/main/app', () => ({
  appManager: {
    getInfo: async () => ({
      defaultAgent: 'agent',
      defaultModel: { model: 'p/new' },
    }),
  },
}));
jest.mock('@/main/mastra', () => ({
  getThread: jest.fn(),
  createThread: jest.fn(),
  chat: jest.fn(),
}));
jest.mock('@/main/mastra/agents', () => ({
  agentManager: { getAgent: jest.fn() },
}));
jest.mock('@/main/project', () => ({
  projectManager: { getProject: jest.fn() },
}));
jest.mock('@/main/providers', () => ({
  providersManager: { getAvailableLanguageModels: jest.fn() },
}));
jest.mock('@/main/tools', () => ({}));
jest.mock('@/main/tools/audio', () => ({}));
jest.mock('@/main/tools/common/message', () => ({
  Message: { toolName: 'message' },
}));
jest.mock('@/utils/nanoid', () => ({
  nanoid: jest.requireActual('crypto').randomUUID,
}));
jest.mock('@/utils/tool-message', () => ({
  getToolMessageDescription: jest.fn(),
}));
jest.mock('../telegram', () => ({ TelegramChannelRuntime: jest.fn() }));
jest.mock('./api', () => ({
  getUpdates: jest.fn(() => new Promise(() => {})),
  getConfig: async () => ({}),
  sendMessage: jest.fn(),
}));

let channel: WeixinChannel;
let runtime: WeixinChannelRuntime;
const callbacks = { onActivity: jest.fn(), onError: jest.fn() };
const chat = mastraManager.chat as jest.Mock;
const available = providersManager.getAvailableLanguageModels as jest.Mock;
const send = sendMessage as jest.Mock;
const receive = (text: string, from = 'owner', groupId = '') =>
  // eslint-disable-next-line dot-notation -- exercise the inbound path without a real poller
  runtime['processInboundMessage']({
    from_user_id: from,
    group_id: groupId,
    context_token: 'context',
    item_list: [{ type: MessageItemType.TEXT, text_item: { text } }],
  });
const lastReply = () =>
  send.mock.calls.at(-1)[0].body.msg.item_list[0].text_item.text;

beforeEach(async () => {
  jest.clearAllMocks();
  channel = {
    id: 'wx',
    name: 'Weixin',
    type: 'weixin',
    enabled: true,
    autoStart: true,
    config: {
      botToken: 'secret',
      accountId: 'bot',
      loginUserId: 'owner',
      currentProjectId: 'project',
      currentThreadId: 'thread',
    },
  };
  (dbManager.dataSource.getRepository as jest.Mock).mockReturnValue({
    findOneBy: async () => structuredClone(channel),
    update: async (_id: string, patch: Partial<WeixinChannel>) => {
      channel = { ...channel, ...structuredClone(patch) };
    },
    upsert: async (next: WeixinChannel) => {
      channel = structuredClone(next);
    },
  });
  await channelManager.init();
  runtime = new WeixinChannelRuntime(structuredClone(channel), callbacks);
  (mastraManager.getThread as jest.Mock).mockResolvedValue({
    id: 'thread',
    metadata: { model: 'p/old', agentId: 'agent' },
  });
  (mastraManager.createThread as jest.Mock).mockResolvedValue({ id: 'thread' });
  (projectManager.getProject as jest.Mock).mockResolvedValue({
    defaultModelId: 'p/old',
  });
  (agentManager.getAgent as jest.Mock).mockResolvedValue({ id: 'agent' });
  available.mockResolvedValue([
    {
      name: 'Provider',
      models: [
        { id: 'p/old', name: 'Old' },
        { id: 'p/new', name: 'New' },
      ],
    },
  ]);
  chat.mockImplementation(async (_event, _input, callback) => {
    await callback.onChunk('ok');
    return { success: true };
  });
});

it.each(['throw', 'result'])(
  'falls back once on the same user turn after a model failure (%s)',
  async (kind) => {
    channel.config.modelId = 'p/old';
    if (kind === 'throw')
      chat.mockRejectedValueOnce(new Error('Provider not found'));
    else
      chat.mockResolvedValueOnce({ success: false, error: 'model not found' });

    await receive('question');
    expect(callbacks.onError).not.toHaveBeenCalled();
    expect(send).toHaveBeenCalledTimes(1);
    expect(chat.mock.calls[0][1].messages).toEqual(
      chat.mock.calls[1][1].messages,
    );
    expect(channel.config.modelId).toBe('p/old');
    expect(chat).toHaveBeenCalledTimes(2);
    expect(
      chat.mock.calls.map(([, input]) => [input.chatId, input.model]),
    ).toEqual([
      ['thread', 'p/old'],
      ['thread', 'p/new'],
    ]);
    expect(lastReply()).toBe('ok');
    expect(mastraManager.createThread).not.toHaveBeenCalled();
  },
);

it('allows switching even if both the project and app default fail', async () => {
  chat
    .mockRejectedValueOnce(new Error('down'))
    .mockResolvedValueOnce({ success: false, error: 'also down' });
  await receive('question');
  expect(chat).toHaveBeenCalledTimes(2);
  expect(lastReply()).toContain('/model');
  expect(callbacks.onError).not.toHaveBeenCalled();
  await receive('/model');
  expect(lastReply()).toContain('2. Provider / New');
  await receive('/model 2');
  expect(channel.config.modelId).toBe('p/new');
  await receive('retry');
  expect(chat).toHaveBeenCalledTimes(3);
  expect(chat.mock.calls[2][1]).toMatchObject({
    chatId: 'thread',
    model: 'p/new',
  });
  expect(lastReply()).toBe('ok');
});

it.each(['text', 'tool', 'abort', 'suspend', 'busy'])(
  'does not replay a turn after %s',
  async (kind) => {
    chat.mockImplementationOnce(async (_event, _input, callback) => {
      if (kind === 'text') await callback.onChunk('partial');
      if (kind === 'tool') {
        await callback.onToolCall({
          toolName: 'write',
          toolCallId: 'call',
          input: {},
        });
        await callback.onToolCallUpdate({ toolCallId: 'call' }, 'completed');
      }
      if (kind === 'abort') return { success: false, aborted: true };
      if (kind === 'suspend') return { success: true, status: 'suspended' };
      if (kind === 'busy') throw new Error('Thread thread is not idle');
      return { success: false, error: 'stream failed' };
    });
    await receive('request');
    expect(chat).toHaveBeenCalledTimes(1);
    expect(callbacks.onError).not.toHaveBeenCalled();
  },
);

it('does not retry when already on the app default', async () => {
  channel.config.modelId = 'p/new';
  chat.mockRejectedValueOnce(new Error('down'));
  await receive('request');
  expect(chat).toHaveBeenCalledTimes(1);
  expect(lastReply()).toContain('/model');
});

it('does not call a disabled app default when the project model fails', async () => {
  available.mockResolvedValue([
    { name: 'Provider', models: [{ id: 'p/old', name: 'Old' }] },
  ]);
  chat.mockRejectedValueOnce(new Error('down'));
  await receive('request');
  expect(chat).toHaveBeenCalledTimes(1);
  expect(lastReply()).toContain('/model');
});

it('changes models outside a busy queue, without losing a concurrent cursor update', async () => {
  let finish: () => void;
  let entered: () => void;
  const started = new Promise<void>((resolve) => {
    entered = resolve;
  });
  chat.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = () => resolve({ success: false, error: 'failed' });
        entered();
      }),
  );
  const first = receive('first');
  await started;
  await Promise.all([
    receive('/model p/new'),
    // eslint-disable-next-line dot-notation -- simulate a concurrent poll response
    runtime['persistGetUpdatesBuf']('next'),
  ]);
  expect(channel.config).toMatchObject({
    modelId: 'p/new',
    getUpdatesBuf: 'next',
  });
  await receive('queued');
  finish();
  await first;
  expect(chat.mock.calls.map(([, input]) => input.model)).toEqual([
    'p/old',
    'p/new',
    'p/new',
  ]);
  expect(chat.mock.calls[2][1].messages[0].parts[0].text).toBe('queued');
  expect(lastReply()).toBe('ok');
});

it('only lets the login owner switch in private and validates the displayed choice', async () => {
  await receive('/model', 'other');
  await receive('/model p/new', 'owner', 'group');
  expect(send).not.toHaveBeenCalled();
  await receive('/model');
  available.mockResolvedValue([
    { name: 'Provider', models: [{ id: 'p/new', name: 'New' }] },
  ]);
  await receive('/model 1');
  expect(lastReply()).toContain('未启用');
  expect(channel.config.modelId).toBeUndefined();
  expect(mastraManager.getThread).not.toHaveBeenCalled();
  expect(chat).not.toHaveBeenCalled();
});

it('uses current enabled defaults after clearing instead of the last thread model', async () => {
  await receive('/model p/old');
  await receive('/model auto');
  (projectManager.getProject as jest.Mock).mockResolvedValue({
    defaultModelId: 'p/deleted',
  });
  (agentManager.getAgent as jest.Mock).mockResolvedValueOnce({
    defaultModelId: 'p/old',
  });
  await receive('agent default');
  await receive('app default');
  expect(chat.mock.calls.map(([, input]) => input.model)).toEqual([
    'p/old',
    'p/new',
  ]);
  expect(channel.config.modelId).toBe('');
});

it('lets the owner fix a disabled override before starting a new conversation', async () => {
  channel.config = {
    ...channel.config,
    currentThreadId: '',
    modelId: 'p/deleted',
  };
  await receive('/set_model p/new');
  await receive('hello');
  expect(mastraManager.createThread).toHaveBeenCalledWith(
    expect.objectContaining({ model: 'p/new' }),
  );
  expect(chat.mock.calls[0][1].model).toBe('p/new');
  expect(channel.config.currentThreadId).toBe('thread');
});

it('handles an empty catalog without invoking a model or breaking the channel', async () => {
  available.mockResolvedValue([]);
  await receive('/model');
  expect(lastReply()).toContain('暂无已启用的模型');
  await receive('hello');
  expect(lastReply()).toContain('/model');
  expect(chat).not.toHaveBeenCalled();
  expect(callbacks.onError).not.toHaveBeenCalled();
});

it('goes straight to the app default if the channel model was removed', async () => {
  channel.config.modelId = 'p/deleted';
  await receive('hello');
  expect(lastReply()).toBe('ok');
  expect(chat).toHaveBeenCalledTimes(1);
  expect(chat.mock.calls[0][1].model).toBe('p/new');
  expect(callbacks.onError).not.toHaveBeenCalled();
});

it('saves desktop overrides without reconnecting, clearing credentials or resetting history', async () => {
  await channelManager.start(channel.id);
  try {
    const save = (config: WeixinChannel['config']) =>
      channelManager.save({ ...channel, config });
    const saved = await save({ modelId: ' p/new ' });
    expect(saved.config).toMatchObject({
      modelId: 'p/new',
      botToken: '********',
    });
    await save({});
    expect(channel.config).toMatchObject({
      modelId: 'p/new',
      currentProjectId: 'project',
      currentThreadId: 'thread',
      botToken: 'secret',
    });
    await save({ modelId: '' });
    expect(channel.config.modelId).toBe('');
    expect(getUpdates).toHaveBeenCalledTimes(1);
    await save({ currentProjectId: 'another' });
    expect(channel.config.currentThreadId).toBe('');
  } finally {
    await channelManager.stop(channel.id);
  }
});
