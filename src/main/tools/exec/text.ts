type UnknownRecord = Record<string, unknown>;

function isRecord(value: unknown): value is UnknownRecord {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function json(value: unknown) {
  return JSON.stringify(value) ?? String(value);
}

/** Text of AI SDK tool-result content parts and MCP content blocks; media is replaced by a placeholder. */
function partsText(parts: unknown[]) {
  return parts
    .map((part) => {
      if (!isRecord(part)) return json(part);
      if (part.type === 'text' && typeof part.text === 'string')
        return part.text;
      const resource = isRecord(part.resource) ? part.resource : undefined;
      if (typeof resource?.text === 'string') return resource.text;
      const mediaType =
        part.mediaType ?? part.mimeType ?? resource?.mimeType ?? part.type;
      return `[${String(mediaType)} omitted]`;
    })
    .join('\n');
}

/** MCP reports tool failures as a result flagged with `isError`; inside Exec they throw. */
export function assertMcpSuccess(result: unknown) {
  if (!isRecord(result) || result.isError !== true) return;
  const text = Array.isArray(result.content) ? partsText(result.content) : '';
  throw new Error(text || 'The MCP tool reported an error.');
}

function mediaTypeOf(part: UnknownRecord) {
  const mediaType = part.mediaType ?? part.mimeType;
  return typeof mediaType === 'string' ? mediaType : undefined;
}

function isImagePart(part: unknown): part is UnknownRecord {
  if (!isRecord(part)) return false;
  if (
    part.type === 'image' ||
    part.type === 'image-data' ||
    part.type === 'image-url'
  )
    return true;
  return (
    (part.type === 'media' || part.type === 'file') &&
    Boolean(mediaTypeOf(part)?.startsWith('image/'))
  );
}

/** Content parts of a tool result, an MCP result, a model output, or a bare parts array. */
function contentParts(value: unknown, depth = 0): unknown[] | undefined {
  if (depth > 4) return undefined;
  if (Array.isArray(value)) return value;
  if (!isRecord(value)) return undefined;
  if (value.type === 'content' && Array.isArray(value.value))
    return value.value;
  if (Array.isArray(value.content)) return value.content;
  if (isRecord(value.content) || Array.isArray(value.content))
    return contentParts(value.content, depth + 1);
  return undefined;
}

function imagePayload(part: UnknownRecord) {
  const mediaType = mediaTypeOf(part);
  if (part.type === 'image-url' && typeof part.url === 'string')
    return part.url;
  if (typeof part.data === 'string')
    return mediaType
      ? { data: part.data, mimeType: mediaType }
      : { data: part.data };
  if (typeof part.image === 'string')
    return mediaType
      ? { data: part.image, mimeType: mediaType }
      : { data: part.image };
  if (typeof part.image_url === 'string') return part.image_url;
  if (isRecord(part.image_url) && typeof part.image_url.url === 'string')
    return part.image_url.url;
  if (
    isRecord(part.data) &&
    part.data.type === 'data' &&
    typeof part.data.data === 'string'
  )
    return mediaType
      ? { data: part.data.data, mimeType: mediaType }
      : { data: part.data.data };
  if (
    isRecord(part.data) &&
    part.data.type === 'url' &&
    typeof part.data.url === 'string'
  )
    return part.data.url;
  return undefined;
}

/** Text parts of a multimodal value, with images left out. */
export function multimodalText(value: unknown) {
  const parts = contentParts(value);
  if (!parts) return typeof value === 'string' ? value : json(value);
  return parts
    .map((part) => {
      if (!isRecord(part)) return typeof part === 'string' ? part : '';
      if (part.type === 'text' && typeof part.text === 'string')
        return part.text;
      return '';
    })
    .filter(Boolean)
    .join('\n');
}

/** Whether the value is a tool result or content list rather than a single image. */
export function isMultimodal(value: unknown) {
  if (typeof value === 'string' || isImagePart(value)) return false;
  return contentParts(value) !== undefined;
}

/**
 * Images inside a tool result or multimodal value, with text parts left out.
 * A value that is already a single image is returned as a one-item list.
 */
export function imagesFrom(value: unknown): unknown[] {
  if (typeof value === 'string' || isImagePart(value)) return [value];
  const parts = contentParts(value);
  if (!parts) return [];
  return parts.flatMap((part) => {
    if (!isImagePart(part)) return [];
    const payload = imagePayload(part);
    return payload === undefined ? [] : [payload];
  });
}

function modelOutputText(output: unknown): string {
  if (typeof output === 'string') return output;
  if (!isRecord(output)) return json(output);
  switch (output.type) {
    case 'text':
      return typeof output.value === 'string'
        ? output.value
        : json(output.value);
    case 'json':
      return json(output.value);
    case 'content':
      return Array.isArray(output.value)
        ? partsText(output.value)
        : json(output.value);
    case 'error-text':
      throw new Error(
        typeof output.value === 'string' ? output.value : json(output.value),
      );
    case 'error-json':
      throw new Error(json(output.value));
    default:
      return json(output);
  }
}

/**
 * A tool result for tools without an output schema. Multimodal results stay
 * intact so `image()` can emit their images; everything else becomes the text
 * the model would read from a direct call (via `toModelOutput`), MCP content
 * blocks joined as text, or JSON.
 */
export async function toolResultValue(
  result: unknown,
  toModelOutput?: (output: unknown) => unknown,
): Promise<unknown> {
  if (typeof result === 'string') return result;
  if (result === undefined) return '';
  if (toModelOutput) {
    const output = await toModelOutput(result);
    return imagesFrom(output).length ? output : modelOutputText(output);
  }
  if (isRecord(result) && Array.isArray(result.content)) {
    assertMcpSuccess(result);
    return imagesFrom(result).length ? result : partsText(result.content);
  }
  return imagesFrom(result).length ? result : json(result);
}
