/** @jest-environment node */
import sharp from 'sharp';
import {
  MAX_READ_IMAGE_BYTES,
  MAX_READ_IMAGE_PIXELS,
  prepareModelImageContent,
  resizeReadImageData,
} from '../read-image';

async function makeImage(width: number, height: number) {
  return sharp({
    create: { width, height, channels: 3, background: 'red' },
  })
    .png()
    .toBuffer();
}

async function makeNoisyPng(
  width: number,
  height: number,
  channels: 3 | 4 = 3,
) {
  const raw = Buffer.alloc(width * height * channels);
  for (let i = 0; i < raw.length; i += 1) {
    raw[i] = (i * 47 + 13) % 256;
  }
  return sharp(raw, { raw: { width, height, channels } })
    .png({ compressionLevel: 0 })
    .toBuffer();
}

describe('resizeReadImageData', () => {
  it.each([
    ['landscape', 4096, 2304],
    ['portrait', 2304, 4096],
    ['square', 3000, 3000],
    ['panorama', 12000, 800],
  ])(
    'bounds an oversized %s image while retaining its ratio',
    async (_, width, height) => {
      const inputWidth = width as number;
      const inputHeight = height as number;
      const original = await makeImage(inputWidth, inputHeight);
      const output = await resizeReadImageData(
        original.toString('base64'),
        'image/png',
      );
      const metadata = await sharp(
        Buffer.from(output.data, 'base64'),
      ).metadata();

      expect(output.mediaType).toBe('image/png');
      expect(metadata.width * metadata.height).toBeLessThanOrEqual(
        MAX_READ_IMAGE_PIXELS,
      );
      expect(metadata.width).toBeLessThan(inputWidth);
      expect(metadata.height).toBeLessThan(inputHeight);
      expect(
        Math.abs(metadata.height - (metadata.width * inputHeight) / inputWidth),
      ).toBeLessThanOrEqual(2);
    },
  );

  it.each([
    [3840, 2160],
    [5000, 1000],
    [64, 32],
  ])(
    'preserves original bytes at or below the area limit (%i x %i)',
    async (width, height) => {
      const original = await makeImage(width, height);
      const data = original.toString('base64');

      await expect(resizeReadImageData(data, 'image/png')).resolves.toEqual({
        data,
        mediaType: 'image/png',
        compressed: false,
        originalBytes: original.length,
        outputBytes: original.length,
      });
    },
  );

  it('retains transparency when resizing', async () => {
    const original = await sharp({
      create: {
        width: 4000,
        height: 2200,
        channels: 4,
        background: { r: 20, g: 100, b: 200, alpha: 0.5 },
      },
    })
      .png()
      .toBuffer();
    const output = await resizeReadImageData(
      original.toString('base64'),
      'image/png',
    );
    const decoded = sharp(Buffer.from(output.data, 'base64'));

    expect((await decoded.metadata()).hasAlpha).toBe(true);
    const pixel = await decoded
      .extract({ left: 0, top: 0, width: 1, height: 1 })
      .raw()
      .toBuffer();
    expect(pixel[3]).toBe(128);
  });

  it('applies EXIF orientation and returns matching PNG data and media type', async () => {
    const original = await sharp({
      create: { width: 4500, height: 2000, channels: 3, background: 'blue' },
    })
      .withMetadata({ orientation: 6 })
      .jpeg()
      .toBuffer();
    const output = await resizeReadImageData(
      original.toString('base64'),
      'image/jpeg',
    );
    const metadata = await sharp(Buffer.from(output.data, 'base64')).metadata();

    expect(output.mediaType).toBe('image/png');
    expect(metadata.format).toBe('png');
    expect(metadata.width).toBe(1920);
    expect(metadata.height).toBe(4320);
    expect(metadata.width * metadata.height).toBe(MAX_READ_IMAGE_PIXELS);
    expect(metadata.orientation).toBeUndefined();
  });

  it('compresses images larger than 5MB even when pixels are within the area limit', async () => {
    const original = await makeNoisyPng(1600, 1200);
    expect(original.length).toBeGreaterThan(MAX_READ_IMAGE_BYTES);

    const output = await resizeReadImageData(
      original.toString('base64'),
      'image/png',
    );
    const compressed = Buffer.from(output.data, 'base64');
    const metadata = await sharp(compressed).metadata();

    expect(output.compressed).toBe(true);
    expect(output.mediaType).toBe('image/jpeg');
    expect(output.originalBytes).toBe(original.length);
    expect(output.outputBytes).toBe(compressed.length);
    expect(compressed.length).toBeLessThanOrEqual(MAX_READ_IMAGE_BYTES);
    expect(compressed.length).toBeLessThan(original.length);
    expect(metadata.format).toBe('jpeg');
    expect(metadata.width).toBe(1600);
    expect(metadata.height).toBe(1200);
  });

  it('keeps transparency when compressing an oversized image with alpha', async () => {
    const original = await makeNoisyPng(1400, 1200, 4);
    expect(original.length).toBeGreaterThan(MAX_READ_IMAGE_BYTES);

    const output = await resizeReadImageData(
      original.toString('base64'),
      'image/png',
    );
    const compressed = Buffer.from(output.data, 'base64');
    const metadata = await sharp(compressed).metadata();

    expect(output.compressed).toBe(true);
    expect(output.mediaType).toBe('image/webp');
    expect(compressed.length).toBeLessThanOrEqual(MAX_READ_IMAGE_BYTES);
    expect(metadata.format).toBe('webp');
    expect(metadata.hasAlpha).toBe(true);
  });

  it('prepares multimodal image parts for Extract with the same limits', async () => {
    const original = await makeNoisyPng(1600, 1200);
    const content = {
      content: [
        { type: 'text', text: 'Image metadata' },
        {
          type: 'image',
          data: original.toString('base64'),
          mimeType: 'image/png',
        },
      ],
    };

    const prepared = await prepareModelImageContent(content);
    const image = prepared.content[1] as {
      type: string;
      data: string;
      mimeType: string;
    };

    expect(prepared.content[0]).toEqual(content.content[0]);
    expect(image.mimeType).toBe('image/jpeg');
    expect(Buffer.from(image.data, 'base64').length).toBeLessThanOrEqual(
      MAX_READ_IMAGE_BYTES,
    );
    expect(content.content[1]).toEqual({
      type: 'image',
      data: original.toString('base64'),
      mimeType: 'image/png',
    });
  });
});
