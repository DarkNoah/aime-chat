import sharp from 'sharp';

export const MAX_READ_IMAGE_PIXELS = 8_294_400;
export const MAX_READ_IMAGE_BYTES = 5 * 1024 * 1024;

const QUALITY_STEPS = [80, 65, 50, 40];

export type PreparedReadImage = {
  data: string;
  mediaType: string;
  compressed: boolean;
  originalBytes: number;
  outputBytes: number;
};

function decodeImageData(data: string) {
  const match = /^data:[^;,]+;base64,(.*)$/s.exec(data);
  return Buffer.from(match ? match[1] : data, 'base64');
}

async function encodeAtQuality(
  input: Buffer,
  hasAlpha: boolean,
  quality: number,
): Promise<{ buffer: Buffer; mediaType: string }> {
  const pipeline = sharp(input);
  if (hasAlpha) {
    return {
      buffer: await pipeline.webp({ quality }).toBuffer(),
      mediaType: 'image/webp',
    };
  }
  return {
    buffer: await pipeline.jpeg({ quality }).toBuffer(),
    mediaType: 'image/jpeg',
  };
}

async function compressImageQuality(
  input: Buffer,
  hasAlpha: boolean,
): Promise<{ buffer: Buffer; mediaType: string }> {
  let best: { buffer: Buffer; mediaType: string } | undefined;

  for (const quality of QUALITY_STEPS) {
    // Quality steps must run sequentially so we can stop once the size fits.
    // eslint-disable-next-line no-await-in-loop
    const encoded = await encodeAtQuality(input, hasAlpha, quality);
    if (!best || encoded.buffer.length < best.buffer.length) {
      best = encoded;
    }
    if (encoded.buffer.length <= MAX_READ_IMAGE_BYTES) {
      return encoded;
    }
  }

  return best!;
}

/** Bound image pixels and bytes returned to the model, leaving the source intact. */
export async function resizeReadImageData(
  data: string,
  mediaType: string,
): Promise<PreparedReadImage> {
  const input = decodeImageData(data);
  const image = sharp(input);
  const metadata = await image.metadata();
  const { width, height } = metadata.autoOrient;

  const needsResize = width * height > MAX_READ_IMAGE_PIXELS;
  let output = input;
  let outputMediaType = mediaType;

  if (needsResize) {
    const scale = Math.sqrt(MAX_READ_IMAGE_PIXELS / width / height);
    // The single-pixel minimum also needs a cap for extremely narrow images.
    const targetWidth = Math.min(
      MAX_READ_IMAGE_PIXELS,
      Math.max(1, Math.floor(width * scale)),
    );
    const targetHeight = Math.min(
      MAX_READ_IMAGE_PIXELS,
      Math.max(1, Math.floor(height * scale)),
    );
    output = await image
      .autoOrient()
      .resize({
        width: targetWidth,
        height: targetHeight,
        fit: 'inside',
        withoutEnlargement: true,
      })
      .png()
      .toBuffer();
    outputMediaType = 'image/png';
  }

  if (output.length <= MAX_READ_IMAGE_BYTES) {
    if (!needsResize) {
      return {
        data,
        mediaType,
        compressed: false,
        originalBytes: input.length,
        outputBytes: input.length,
      };
    }
    return {
      data: output.toString('base64'),
      mediaType: outputMediaType,
      compressed: false,
      originalBytes: input.length,
      outputBytes: output.length,
    };
  }

  const compressed = await compressImageQuality(
    output,
    Boolean(metadata.hasAlpha),
  );
  return {
    data: compressed.buffer.toString('base64'),
    mediaType: compressed.mediaType,
    compressed: true,
    originalBytes: input.length,
    outputBytes: compressed.buffer.length,
  };
}

type ImageContentPart = {
  type?: unknown;
  data?: unknown;
  mimeType?: unknown;
  mediaType?: unknown;
};

function isImageContentPart(part: unknown): part is ImageContentPart {
  if (!part || typeof part !== 'object' || Array.isArray(part)) {
    return false;
  }
  const value = part as ImageContentPart;
  return (
    (value.type === 'image' || value.type === 'image-data') &&
    typeof value.data === 'string'
  );
}

/** Apply the same model-bound image limits to multimodal content parts. */
export async function prepareModelImageContent<T>(content: T): Promise<T> {
  if (Array.isArray(content)) {
    const parts = [];
    for (const part of content) {
      // Avoid decoding multiple large images in memory at the same time.
      // eslint-disable-next-line no-await-in-loop
      parts.push(await prepareModelImageContent(part));
    }
    return parts as T;
  }

  if (!content || typeof content !== 'object') {
    return content;
  }

  const record = content as Record<string, unknown>;
  if (Array.isArray(record.content)) {
    return {
      ...record,
      content: await prepareModelImageContent(record.content),
    } as T;
  }

  if (!isImageContentPart(record) || typeof record.data !== 'string') {
    return content;
  }

  const mediaType =
    (typeof record.mimeType === 'string' && record.mimeType) ||
    (typeof record.mediaType === 'string' && record.mediaType) ||
    'image/jpeg';
  const prepared = await resizeReadImageData(record.data, mediaType);
  return {
    ...record,
    data: prepared.data,
    ...(typeof record.mimeType === 'string'
      ? { mimeType: prepared.mediaType }
      : {}),
    ...(typeof record.mediaType === 'string' ||
    typeof record.mimeType !== 'string'
      ? { mediaType: prepared.mediaType }
      : {}),
  } as T;
}
