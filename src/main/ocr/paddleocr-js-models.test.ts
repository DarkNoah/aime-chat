/** @jest-environment node */
import fs from 'fs';
import os from 'os';
import path from 'path';
import {
  DEFAULT_PADDLEOCR_JS_MODEL,
  ensurePaddleOcrJsModels,
  getPaddleOcrJsModelDir,
  isPaddleOcrJsManagedModel,
  isPaddleOcrJsModel,
  isPaddleOcrJsModelReady,
  isPaddleOcrJsStructureModel,
  parseRecognitionDictionary,
  unpackTar,
} from './paddleocr-js-models';

function tarHeader(name: string, size: number) {
  const header = Buffer.alloc(512);
  header.write(name, 0, 100, 'utf8');
  header.write(size.toString(8).padStart(11, '0'), 124, 12, 'utf8');
  header.write('ustar', 257, 5, 'utf8');
  return header;
}

function packTar(files: { name: string; data: Buffer }[]) {
  const chunks: Buffer[] = [];
  for (const file of files) {
    chunks.push(tarHeader(file.name, file.data.length), file.data);
    const padding = (512 - (file.data.length % 512)) % 512;
    if (padding) chunks.push(Buffer.alloc(padding));
  }
  chunks.push(Buffer.alloc(1024));
  return Buffer.concat(chunks);
}

describe('paddleocr.js models', () => {
  it('recognizes the three PP-OCRv6 tiers and defaults to structure small', () => {
    expect(DEFAULT_PADDLEOCR_JS_MODEL).toBe('PP-OCRv6-structure_small');
    expect(isPaddleOcrJsModel('PP-OCRv6_tiny')).toBe(true);
    expect(isPaddleOcrJsModel('PP-OCRv6_small')).toBe(true);
    expect(isPaddleOcrJsModel('PP-OCRv6_medium')).toBe(true);
    expect(isPaddleOcrJsStructureModel('PP-OCRv6-structure_small')).toBe(true);
    expect(isPaddleOcrJsManagedModel('SLANet_plus')).toBe(true);
    expect(isPaddleOcrJsModel('rapidocr')).toBe(false);
  });

  it('stores models under the local model ocr directory', () => {
    expect(getPaddleOcrJsModelDir('/models', 'PP-OCRv6_small')).toBe(
      path.join('/models', 'ocr', 'PP-OCRv6_small'),
    );
  });

  it('extracts files from an official-style tar archive', () => {
    const archive = packTar([
      {
        name: 'PP-OCRv6_small_det_onnx_infer/inference.onnx',
        data: Buffer.from('det-weights'),
      },
      {
        name: 'PP-OCRv6_small_det_onnx_infer/inference.yml',
        data: Buffer.from('Global:\n  model_name: det\n'),
      },
    ]);
    expect(unpackTar(archive).map((entry) => path.basename(entry.name))).toEqual(
      ['inference.onnx', 'inference.yml'],
    );
  });

  it('reads the recognition dictionary from inference.yml', () => {
    expect(
      parseRecognitionDictionary(`PostProcess:
  name: CTCLabelDecode
  character_dict:
  - a
  - b
  - ' '
`),
    ).toEqual(['a', 'b', ' ']);
  });

  it('treats missing OCR files as not ready', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aime-ocr-model-'));
    try {
      expect(isPaddleOcrJsModelReady(dir, 'PP-OCRv6_small')).toBe(false);
      fs.mkdirSync(path.join(dir, 'det'), { recursive: true });
      fs.mkdirSync(path.join(dir, 'rec'), { recursive: true });
      fs.writeFileSync(path.join(dir, 'det/inference.onnx'), 'det');
      fs.writeFileSync(path.join(dir, 'rec/inference.onnx'), 'rec');
      fs.writeFileSync(path.join(dir, 'rec/inference.yml'), 'yml');
      expect(isPaddleOcrJsModelReady(dir, 'PP-OCRv6_small')).toBe(true);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('downloads official archives into modelPath/ocr and verifies checksums', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aime-ocr-root-'));
    const det = packTar([
      {
        name: 'det/inference.onnx',
        data: Buffer.from('det-onnx'),
      },
    ]);
    const rec = packTar([
      {
        name: 'rec/inference.onnx',
        data: Buffer.from('rec-onnx'),
      },
      {
        name: 'rec/inference.yml',
        data: Buffer.from('PostProcess:\n  character_dict:\n  - a\n'),
      },
    ]);
    const fetchMock = jest.spyOn(global, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      const body = url.includes('_det_') ? det : rec;
      return {
        ok: true,
        status: 200,
        arrayBuffer: async () =>
          body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength),
      } as Response;
    });

    try {
      await expect(
        ensurePaddleOcrJsModels('PP-OCRv6_small', root),
      ).rejects.toThrow('Unexpected checksum');
      expect(fetchMock).toHaveBeenCalled();
    } finally {
      fetchMock.mockRestore();
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});
