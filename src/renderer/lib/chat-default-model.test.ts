import {
  LAST_PERSONAL_CHAT_MODEL_KEY,
  readLastPersonalChatModel,
  resolveChatUiModel,
  writeLastPersonalChatModel,
} from './chat-default-model';

describe('chat default model', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('uses the last personal selection for a new personal chat', () => {
    expect(
      resolveChatUiModel({
        lastPersonalModelId: 'openai/gpt-4.1',
        systemDefaultModelId: 'openai/gpt-4o-mini',
      }),
    ).toBe('openai/gpt-4.1');
  });

  it('falls back to the system default when personal chat has no last selection', () => {
    expect(
      resolveChatUiModel({
        systemDefaultModelId: 'openai/gpt-4o-mini',
      }),
    ).toBe('openai/gpt-4o-mini');
  });

  it('uses the last personal selection for an existing personal chat', () => {
    expect(
      resolveChatUiModel({
        threadModelId: 'anthropic/claude-sonnet',
        lastPersonalModelId: 'openai/gpt-4.1',
        systemDefaultModelId: 'openai/gpt-4o-mini',
      }),
    ).toBe('openai/gpt-4.1');
  });

  it('uses the system default for an existing personal chat with no last selection', () => {
    expect(
      resolveChatUiModel({
        threadModelId: 'anthropic/claude-sonnet',
        systemDefaultModelId: 'openai/gpt-4o-mini',
      }),
    ).toBe('openai/gpt-4o-mini');
  });

  it('keeps an existing project thread model ahead of the project default', () => {
    expect(
      resolveChatUiModel({
        threadModelId: 'anthropic/claude-sonnet',
        lastPersonalModelId: 'openai/gpt-4.1',
        projectId: 'project-1',
        projectDefaultModelId: 'google/gemini-pro',
        systemDefaultModelId: 'openai/gpt-4o-mini',
      }),
    ).toBe('anthropic/claude-sonnet');
  });

  it('uses the project model for a project chat and ignores personal selection', () => {
    expect(
      resolveChatUiModel({
        projectId: 'project-1',
        projectDefaultModelId: 'google/gemini-pro',
        lastPersonalModelId: 'openai/gpt-4.1',
        systemDefaultModelId: 'openai/gpt-4o-mini',
      }),
    ).toBe('google/gemini-pro');
  });

  it('uses the system default for a project that has not chosen a model', () => {
    expect(
      resolveChatUiModel({
        projectId: 'project-1',
        lastPersonalModelId: 'openai/gpt-4.1',
        systemDefaultModelId: 'openai/gpt-4o-mini',
      }),
    ).toBe('openai/gpt-4o-mini');
  });

  it('persists the last personal chat model', () => {
    writeLastPersonalChatModel('openai/gpt-4.1');
    expect(window.localStorage.getItem(LAST_PERSONAL_CHAT_MODEL_KEY)).toBe(
      'openai/gpt-4.1',
    );
    expect(readLastPersonalChatModel()).toBe('openai/gpt-4.1');
  });
});
