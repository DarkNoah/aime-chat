export type ExecPreviewTextPart = {
  type: 'text';
  text: string;
};

export type ExecPreviewImagePart = {
  type: 'image';
  data: string;
  mimeType: string;
};

export type ExecPreviewPart = ExecPreviewTextPart | ExecPreviewImagePart;

export type ExecPreviewInput = {
  code?: string;
  timeoutMs?: number;
  maxOutputTokens?: number;
};

export type ExecPreviewOutput = {
  parts: ExecPreviewPart[];
  isError: boolean;
  truncated: boolean;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function parseJson(value: string): unknown {
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return undefined;
  }
}

function asPositiveNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
    ? value
    : undefined;
}

function imageMimeType(part: Record<string, unknown>): string {
  if (typeof part.mimeType === 'string' && part.mimeType) return part.mimeType;
  if (typeof part.mediaType === 'string' && part.mediaType) {
    return part.mediaType;
  }
  return 'image/png';
}

function parseContentPart(part: unknown): ExecPreviewPart | undefined {
  if (!isRecord(part)) return undefined;
  if (part.type === 'text' && typeof part.text === 'string') {
    return { type: 'text', text: part.text };
  }
  if (
    (part.type === 'image' || part.type === 'image-data') &&
    typeof part.data === 'string' &&
    part.data
  ) {
    return {
      type: 'image',
      data: part.data,
      mimeType: imageMimeType(part),
    };
  }
  return undefined;
}

export function parseExecInput(input: unknown): ExecPreviewInput {
  if (typeof input === 'string') {
    const trimmed = input.trim();
    if (!trimmed) return {};
    const parsed = parseJson(trimmed);
    if (isRecord(parsed) && typeof parsed.code === 'string') {
      return parseExecInput(parsed);
    }
    return { code: input };
  }

  if (!isRecord(input)) return {};

  return {
    code: typeof input.code === 'string' ? input.code : undefined,
    timeoutMs: asPositiveNumber(input.timeout_ms),
    maxOutputTokens: asPositiveNumber(input.max_output_tokens),
  };
}

export function parseExecOutput(output: unknown): ExecPreviewOutput | null {
  if (output == null) return null;

  if (typeof output === 'string') {
    const parsed = parseJson(output);
    if (parsed !== undefined) return parseExecOutput(parsed);
    return {
      parts: output ? [{ type: 'text', text: output }] : [],
      isError: false,
      truncated: false,
    };
  }

  if (!isRecord(output)) {
    return {
      parts: [{ type: 'text', text: JSON.stringify(output, null, 2) }],
      isError: false,
      truncated: false,
    };
  }

  const rawParts = Array.isArray(output.content) ? output.content : [];
  const parts = rawParts
    .map(parseContentPart)
    .filter((part): part is ExecPreviewPart => Boolean(part));

  if (parts.length === 0 && !Array.isArray(output.content)) {
    return {
      parts: [{ type: 'text', text: JSON.stringify(output, null, 2) }],
      isError: output.isError === true,
      truncated: output.truncated === true,
    };
  }

  return {
    parts,
    isError: output.isError === true,
    truncated: output.truncated === true,
  };
}
