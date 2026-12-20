export const DEFAULT_UNMATCHED_MODEL_CONTEXT = 256_000;

export type CatalogModelsData = Record<
  string,
  | {
      models?: Record<string, unknown>;
    }
  | undefined
>;

export type ModelCapabilityFields = {
  tool_call?: boolean;
  limit?: {
    context?: number;
    output?: number;
  };
};

export function findCatalogModelInfo(
  modelsData: CatalogModelsData,
  providerType: string | undefined,
  modelId: string,
): Record<string, any> | undefined {
  if (!modelId) {
    return undefined;
  }

  const typedMatch = providerType
    ? modelsData[providerType]?.models?.[modelId]
    : undefined;
  if (typedMatch) {
    return typedMatch as Record<string, any>;
  }

  for (const provider of Object.values(modelsData)) {
    const match = provider?.models?.[modelId];
    if (match) {
      return match as Record<string, any>;
    }
  }

  return undefined;
}

export function applyUnmatchedModelDefaults<T extends object>(model: T): T {
  const current = model as T & ModelCapabilityFields;
  const nextToolCall = current.tool_call ?? true;
  const nextContext = current.limit?.context ?? DEFAULT_UNMATCHED_MODEL_CONTEXT;

  if (
    nextToolCall === current.tool_call &&
    nextContext === current.limit?.context
  ) {
    return model;
  }

  return {
    ...model,
    tool_call: nextToolCall,
    limit: {
      ...current.limit,
      context: nextContext,
    },
  };
}

export function applyUnmatchedModelDefaultsIfNeeded<T extends object>(
  model: T,
  hasCatalogMatch: boolean,
): T {
  if (hasCatalogMatch) {
    return model;
  }
  return applyUnmatchedModelDefaults(model);
}

export function applyEnabledUnmatchedModelDefaults<T extends object>(
  model: T,
  hasCatalogMatch: boolean,
): T {
  if (!(model as T & { isActive?: boolean }).isActive) {
    return model;
  }
  return applyUnmatchedModelDefaultsIfNeeded(model, hasCatalogMatch);
}
