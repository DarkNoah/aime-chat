import {
  DEFAULT_UNMATCHED_MODEL_CONTEXT,
  applyEnabledUnmatchedModelDefaults,
  applyUnmatchedModelDefaults,
  applyUnmatchedModelDefaultsIfNeeded,
  findCatalogModelInfo,
} from './unmatched-model-defaults';

const modelsData = {
  openai: {
    models: {
      'gpt-4o': { id: 'gpt-4o', tool_call: true, limit: { context: 128000 } },
    },
  },
  deepseek: {
    models: {
      'deepseek-chat': {
        id: 'deepseek-chat',
        tool_call: true,
        limit: { context: 64000 },
      },
    },
  },
};

describe('findCatalogModelInfo', () => {
  it('matches the provider catalog first, then any catalog entry', () => {
    expect(findCatalogModelInfo(modelsData, 'openai', 'gpt-4o')).toEqual(
      modelsData.openai.models['gpt-4o'],
    );
    expect(findCatalogModelInfo(modelsData, 'openai', 'deepseek-chat')).toEqual(
      modelsData.deepseek.models['deepseek-chat'],
    );
    expect(
      findCatalogModelInfo(modelsData, 'openai', 'unknown-model'),
    ).toBeUndefined();
  });
});

describe('applyUnmatchedModelDefaults', () => {
  it('fills 256k context and enables tool call when values are missing', () => {
    expect(applyUnmatchedModelDefaults({ id: 'custom' })).toEqual({
      id: 'custom',
      tool_call: true,
      limit: { context: DEFAULT_UNMATCHED_MODEL_CONTEXT },
    });
  });

  it('keeps explicit tool call and context values', () => {
    expect(
      applyUnmatchedModelDefaults({
        tool_call: false,
        limit: { context: 32000, output: 4096 },
      }),
    ).toEqual({
      tool_call: false,
      limit: { context: 32000, output: 4096 },
    });
  });
});

describe('applyUnmatchedModelDefaultsIfNeeded', () => {
  it('does not override catalog-matched models', () => {
    const matched = { tool_call: false, limit: { context: 8000 } };
    expect(applyUnmatchedModelDefaultsIfNeeded(matched, true)).toBe(matched);
  });
});

describe('applyEnabledUnmatchedModelDefaults', () => {
  it('applies defaults only when an unmatched model is enabled', () => {
    expect(
      applyEnabledUnmatchedModelDefaults(
        { id: 'unknown', isActive: false },
        false,
      ),
    ).toEqual({ id: 'unknown', isActive: false });

    expect(
      applyEnabledUnmatchedModelDefaults(
        { id: 'unknown', isActive: true },
        false,
      ),
    ).toEqual({
      id: 'unknown',
      isActive: true,
      tool_call: true,
      limit: { context: DEFAULT_UNMATCHED_MODEL_CONTEXT },
    });
  });
});
