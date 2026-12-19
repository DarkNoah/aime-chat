import { imagesFrom, isMultimodal, multimodalText } from './text';

export type ExecContentPart =
  | { type: 'text'; text: string }
  | { type: 'image'; data: string; mimeType: string };

export interface ExecResult {
  content: ExecContentPart[];
  isError?: boolean;
  truncated?: boolean;
}

const MAX_PARTS = 1000;
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;

function sniffImageType(header: Buffer) {
  if (header[0] === 0x89 && header.toString('ascii', 1, 4) === 'PNG')
    return 'image/png';
  if (header[0] === 0xff && header[1] === 0xd8 && header[2] === 0xff)
    return 'image/jpeg';
  if (/^GIF8[79]a/.test(header.toString('ascii', 0, 6))) return 'image/gif';
  if (
    header.toString('ascii', 0, 4) === 'RIFF' &&
    header.toString('ascii', 8, 12) === 'WEBP'
  )
    return 'image/webp';
  return undefined;
}

/** Explicit output is bounded independently of transient values inside the VM. */
export class ExecOutput {
  readonly result: ExecResult = { content: [] };

  private remaining: number;

  private imageBytes = 0;

  constructor(maxTokens: number) {
    this.remaining = maxTokens * 4;
  }

  text(value: unknown) {
    let text: string;
    if (typeof value === 'string') text = value;
    else if (imagesFrom(value).length > 0) text = multimodalText(value);
    else text = JSON.stringify(value) ?? String(value);
    const bytes = Buffer.from(text);
    if (bytes.length > this.remaining) this.result.truncated = true;
    if (this.remaining <= 0 || this.result.content.length >= MAX_PARTS) {
      this.result.truncated = true;
      return;
    }
    let end = Math.min(bytes.length, this.remaining);
    while (
      end > 0 &&
      end < bytes.length &&
      bytes[end] >= 0x80 &&
      bytes[end] < 0xc0
    )
      end -= 1;
    this.result.content.push({
      type: 'text',
      text: bytes.subarray(0, end).toString(),
    });
    this.remaining -= end;
  }

  image(value: unknown) {
    const images = imagesFrom(value);
    if (images.length > 1 || (images.length === 1 && images[0] !== value)) {
      for (const image of images) this.image(image);
      return;
    }
    if (!images.length && isMultimodal(value))
      throw new Error(
        'image() found no image in the tool result; emit its text with text()',
      );
    let data: unknown;
    let mimeType: unknown;
    if (typeof value === 'string') data = value;
    else if (value && typeof value === 'object') {
      const part = value as Record<string, unknown>;
      data = part.image_url ?? part.image ?? part.data ?? part.url;
      if (data && typeof data === 'object' && !Array.isArray(data)) {
        const nested = data as Record<string, unknown>;
        data = nested.url ?? nested.data;
      }
      mimeType = part.mimeType ?? part.mediaType;
    }
    if (typeof data !== 'string')
      throw new Error('image() expects a base64 data URL or an image block');
    const url = /^data:(image\/[a-zA-Z0-9.+-]+);base64,([\s\S]+)$/.exec(data);
    if (url) [, mimeType, data] = url;
    const base64 = (data as string).replace(/\s/g, '');
    if (
      !base64 ||
      !/^[a-zA-Z0-9+/]+={0,2}$/.test(base64) ||
      base64.length % 4 === 1
    )
      throw new Error('image() received invalid base64 data');
    const bytes = Buffer.byteLength(base64, 'base64');
    if (
      this.imageBytes + bytes > MAX_IMAGE_BYTES ||
      this.result.content.length >= MAX_PARTS
    )
      throw new Error('exec image output limit exceeded');
    const actualType = sniffImageType(
      Buffer.from(base64.slice(0, 32), 'base64'),
    );
    if (!actualType)
      throw new Error('image() only accepts PNG, JPEG, GIF or WebP data');
    if (
      mimeType !== undefined &&
      mimeType !== 'image/*' &&
      mimeType !== actualType
    )
      throw new Error('image() MIME type does not match the image data');
    this.imageBytes += bytes;
    this.result.content.push({
      type: 'image',
      data: base64,
      mimeType: actualType,
    });
  }

  error(error: unknown) {
    this.result.isError = true;
    // Diagnostics must remain visible even after the user output budget is exhausted.
    this.result.content.push({
      type: 'text',
      text: `exec: ${error instanceof Error ? error.message : String(error)}`.slice(
        0,
        2000,
      ),
    });
  }
}
