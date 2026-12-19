import { createHash, randomUUID } from 'crypto';
import fs from 'fs';
import path from 'path';
import yaml from 'js-yaml';
import { DOWNLOAD_MARKER } from '@/main/local-model/model-files';

export const PADDLEOCR_JS_TIERS = ['tiny', 'small', 'medium'] as const;
export type PaddleOcrJsTier = (typeof PADDLEOCR_JS_TIERS)[number];
export type PaddleOcrJsOcrModelId = `PP-OCRv6_${PaddleOcrJsTier}`;
export type PaddleOcrJsStructureModelId = `PP-OCRv6-structure_${PaddleOcrJsTier}`;
export type PaddleOcrJsModelId =
  | PaddleOcrJsOcrModelId
  | PaddleOcrJsStructureModelId;
export type PaddleOcrJsSharedModelId = 'SLANet_plus' | 'PP-DocLayout_plus-L';
export type PaddleOcrJsManagedModelId =
  | PaddleOcrJsModelId
  | PaddleOcrJsSharedModelId;

export const DEFAULT_PADDLEOCR_JS_MODEL: PaddleOcrJsModelId =
  'PP-OCRv6-structure_small';
export const DEFAULT_PADDLEOCR_JS_MODEL_REF = `local/${DEFAULT_PADDLEOCR_JS_MODEL}`;

export const PADDLEOCR_JS_SHARED_MODELS: {
  id: PaddleOcrJsSharedModelId;
  name: string;
}[] = [
  { id: 'SLANet_plus', name: 'SLANet Plus' },
  { id: 'PP-DocLayout_plus-L', name: 'PP-DocLayout Plus-L' },
];

export const PADDLEOCR_JS_MODELS: {
  id: PaddleOcrJsModelId;
  name: string;
  tier: PaddleOcrJsTier;
  structureBase?: PaddleOcrJsOcrModelId;
}[] = [
  { id: 'PP-OCRv6_tiny', name: 'PP-OCRv6 Tiny', tier: 'tiny' },
  { id: 'PP-OCRv6_small', name: 'PP-OCRv6 Small', tier: 'small' },
  { id: 'PP-OCRv6_medium', name: 'PP-OCRv6 Medium', tier: 'medium' },
  {
    id: 'PP-OCRv6-structure_tiny',
    name: 'PP-OCRv6 Structure Tiny',
    tier: 'tiny',
    structureBase: 'PP-OCRv6_tiny',
  },
  {
    id: 'PP-OCRv6-structure_small',
    name: 'PP-OCRv6 Structure Small',
    tier: 'small',
    structureBase: 'PP-OCRv6_small',
  },
  {
    id: 'PP-OCRv6-structure_medium',
    name: 'PP-OCRv6 Structure Medium',
    tier: 'medium',
    structureBase: 'PP-OCRv6_medium',
  },
];

const MODEL_ORIGIN =
  'https://paddle-model-ecology.bj.bcebos.com/paddlex/official_inference_model/paddle3.0.0/';

const CHECKSUMS: Record<string, string> = {
  'PP-OCRv6_tiny_det':
    'ff6ab415b0a6e0c488550f2fb5d5046f1719848df220b2dc21b56402a65bc05d',
  'PP-OCRv6_tiny_rec':
    '1e13b22717b1edd89d4cde4fda272b6c17d5b505c97c2baea99da1a3a2d54b29',
  'PP-OCRv6_small_det':
    'd218f6fbf0f1c23d2161bd6ac7f5eaa6104fa89955c09290497e31008e2618e4',
  'PP-OCRv6_small_rec':
    'd267ab077a44a0eedb1ea8f8c542d263f211de8e9d7a029bf9fcfff7e5a88fb1',
  'PP-OCRv6_medium_det':
    'c5adb0b15de1b1838934eba1dd72e7529e7d80132216c6ee6d26eba6fa054fcf',
  'PP-OCRv6_medium_rec':
    'd8cc46c7163c83a151aef8fce5856b965860df90a875029216d605b0f607eaec',
  SLANet_plus:
    '03900f9311911551226a4afca2a60d6d1ead4297aaaf2c0a89e0404c42337b77',
  'PP-DocLayout_plus-L':
    '1ee5c0c4fa2d24493e0323ff87686ef486e4db12f46644c5bdb0dfc5b6ddbbe5',
};

const OCR_REQUIRED_FILES = [
  'det/inference.onnx',
  'rec/inference.onnx',
  'rec/inference.yml',
] as const;
const SHARED_REQUIRED_FILES = ['inference.onnx'] as const;
const STRUCTURE_REQUIRED_FILES = ['ready.json'] as const;

const downloadLocks = new Map<string, Promise<string>>();

export function isPaddleOcrJsOcrModel(
  modelId: string,
): modelId is PaddleOcrJsOcrModelId {
  return PADDLEOCR_JS_MODELS.some(
    (model) => model.id === modelId && !model.structureBase,
  );
}

export function isPaddleOcrJsStructureModel(
  modelId: string,
): modelId is PaddleOcrJsStructureModelId {
  return PADDLEOCR_JS_MODELS.some(
    (model) => model.id === modelId && !!model.structureBase,
  );
}

export function isPaddleOcrJsModel(
  modelId: string,
): modelId is PaddleOcrJsModelId {
  return isPaddleOcrJsOcrModel(modelId) || isPaddleOcrJsStructureModel(modelId);
}

export function isPaddleOcrJsSharedModel(
  modelId: string,
): modelId is PaddleOcrJsSharedModelId {
  return PADDLEOCR_JS_SHARED_MODELS.some((model) => model.id === modelId);
}

export function isPaddleOcrJsManagedModel(
  modelId: string,
): modelId is PaddleOcrJsManagedModelId {
  return isPaddleOcrJsModel(modelId) || isPaddleOcrJsSharedModel(modelId);
}

export function getPaddleOcrJsStructureBase(modelId: string) {
  return PADDLEOCR_JS_MODELS.find((model) => model.id === modelId)?.structureBase;
}

export function getPaddleOcrJsModelDir(root: string, modelId: string) {
  return path.join(root, 'ocr', modelId);
}

function requiredFilesFor(modelId: string) {
  if (isPaddleOcrJsOcrModel(modelId)) return OCR_REQUIRED_FILES;
  if (isPaddleOcrJsSharedModel(modelId)) return SHARED_REQUIRED_FILES;
  if (isPaddleOcrJsStructureModel(modelId)) return STRUCTURE_REQUIRED_FILES;
  return [];
}

export function isPaddleOcrJsModelReady(modelDir: string, modelId?: string) {
  try {
    if (fs.existsSync(path.join(modelDir, DOWNLOAD_MARKER))) return false;
    const files = modelId
      ? requiredFilesFor(modelId)
      : fs.existsSync(path.join(modelDir, 'ready.json'))
        ? STRUCTURE_REQUIRED_FILES
        : fs.existsSync(path.join(modelDir, 'det'))
          ? OCR_REQUIRED_FILES
          : SHARED_REQUIRED_FILES;
    return files.every((file) => {
      const info = fs.statSync(path.join(modelDir, file));
      return info.isFile() && info.size > 0;
    });
  } catch {
    return false;
  }
}

function sha256(bytes: Uint8Array) {
  return createHash('sha256').update(bytes).digest('hex');
}

function readTarString(buffer: Buffer, start: number, length: number) {
  return buffer
    .subarray(start, start + length)
    .toString('utf8')
    .replace(/\0.*$/, '')
    .trim();
}

export function unpackTar(buffer: Buffer) {
  const entries: { name: string; data: Buffer }[] = [];
  let offset = 0;
  while (offset + 512 <= buffer.length) {
    const header = buffer.subarray(offset, offset + 512);
    if (header.every((byte) => byte === 0)) break;
    const name = readTarString(header, 0, 100);
    const prefix = readTarString(header, 345, 155);
    const size = Number.parseInt(readTarString(header, 124, 12) || '0', 8);
    offset += 512;
    if (!Number.isFinite(size) || size < 0 || offset + size > buffer.length) {
      throw new Error('Invalid OCR model archive');
    }
    const data = buffer.subarray(offset, offset + size);
    const fullName = prefix ? `${prefix}/${name}` : name;
    if (fullName && !fullName.endsWith('/')) {
      entries.push({ name: fullName, data: Buffer.from(data) });
    }
    offset += Math.ceil(size / 512) * 512;
  }
  return entries;
}

function tarFile(entries: { name: string; data: Buffer }[], fileName: string) {
  const entry = entries.find(({ name }) => path.basename(name) === fileName);
  if (!entry?.data.length) {
    throw new Error(`Missing ${fileName} in OCR model archive`);
  }
  return entry.data;
}

export function parseRecognitionDictionary(ymlText: string) {
  const config = yaml.load(ymlText, { schema: yaml.JSON_SCHEMA }) as {
    PostProcess?: { character_dict?: unknown };
  };
  const charactersDictionary = config?.PostProcess?.character_dict;
  if (
    !Array.isArray(charactersDictionary) ||
    !charactersDictionary.length ||
    !charactersDictionary.every((char) => typeof char === 'string')
  ) {
    throw new Error('Invalid OCR recognition dictionary');
  }
  return charactersDictionary;
}

async function downloadArchive(name: string) {
  const checksum = CHECKSUMS[name];
  if (!checksum) throw new Error(`Unsupported local OCR model: ${name}`);
  const filename = `${name}_onnx_infer.tar`;
  const response = await fetch(new URL(filename, MODEL_ORIGIN), {
    signal: AbortSignal.timeout(600_000),
  });
  if (!response.ok) {
    throw new Error(`Cannot download ${name}: HTTP ${response.status}`);
  }
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (sha256(bytes) !== checksum) {
    throw new Error(`Unexpected checksum for ${name}`);
  }
  return Buffer.from(bytes);
}

async function extractArchive(archive: Buffer, targetDir: string) {
  const entries = unpackTar(archive);
  await fs.promises.mkdir(targetDir, { recursive: true });
  await fs.promises.writeFile(
    path.join(targetDir, 'inference.onnx'),
    tarFile(entries, 'inference.onnx'),
  );
  const yml = entries.find(
    ({ name }) => path.basename(name) === 'inference.yml',
  );
  if (yml?.data.length) {
    await fs.promises.writeFile(path.join(targetDir, 'inference.yml'), yml.data);
  }
}

async function ensureArchive(name: string, targetDir: string) {
  const archive = await downloadArchive(name);
  const tempDir = `${targetDir}.${randomUUID()}.tmp`;
  try {
    await extractArchive(archive, tempDir);
    await fs.promises.rm(targetDir, { recursive: true, force: true });
    await fs.promises.rename(tempDir, targetDir);
  } finally {
    await fs.promises.rm(tempDir, { recursive: true, force: true });
  }
}

async function withDownloadLock(
  modelDir: string,
  task: () => Promise<string>,
) {
  const pending = downloadLocks.get(modelDir);
  if (pending) return pending;
  const running = task().finally(() => {
    downloadLocks.delete(modelDir);
  });
  downloadLocks.set(modelDir, running);
  return running;
}

async function ensureManagedModel(modelId: string, modelRoot: string) {
  const modelDir = getPaddleOcrJsModelDir(modelRoot, modelId);
  if (isPaddleOcrJsModelReady(modelDir, modelId)) return modelDir;

  return withDownloadLock(modelDir, async () => {
    if (isPaddleOcrJsModelReady(modelDir, modelId)) return modelDir;
    await fs.promises.mkdir(modelDir, { recursive: true });
    const marker = path.join(modelDir, DOWNLOAD_MARKER);
    await fs.promises.writeFile(
      marker,
      'Download has not completed. Retry through Aime Chat.',
    );
    try {
      if (isPaddleOcrJsOcrModel(modelId)) {
        await Promise.all([
          ensureArchive(`${modelId}_det`, path.join(modelDir, 'det')),
          ensureArchive(`${modelId}_rec`, path.join(modelDir, 'rec')),
        ]);
      } else if (isPaddleOcrJsSharedModel(modelId)) {
        await ensureArchive(modelId, modelDir);
      } else if (isPaddleOcrJsStructureModel(modelId)) {
        const base = getPaddleOcrJsStructureBase(modelId);
        if (!base) throw new Error(`Unsupported local OCR model: ${modelId}`);
        await ensureManagedModel(base, modelRoot);
        await ensureManagedModel('SLANet_plus', modelRoot);
        await ensureManagedModel('PP-DocLayout_plus-L', modelRoot);
        await fs.promises.writeFile(
          path.join(modelDir, 'ready.json'),
          JSON.stringify({ id: modelId, base }),
        );
      } else {
        throw new Error(`Unsupported local OCR model: ${modelId}`);
      }
      await fs.promises.rm(marker, { force: true });
      if (!isPaddleOcrJsModelReady(modelDir, modelId)) {
        throw new Error(`OCR model ${modelId} is incomplete after download`);
      }
      return modelDir;
    } catch (error) {
      await fs.promises.writeFile(
        marker,
        'Downloaded files did not pass the completeness check.',
      );
      throw error;
    }
  });
}

export async function ensurePaddleOcrJsModels(
  modelId: string,
  modelRoot: string,
) {
  if (!isPaddleOcrJsManagedModel(modelId)) {
    throw new Error(`Unsupported local OCR model: ${modelId}`);
  }
  return ensureManagedModel(modelId, modelRoot);
}

export async function loadPaddleOcrJsModelFiles(
  modelId: string,
  modelRoot: string,
) {
  const ocrModelId = getPaddleOcrJsStructureBase(modelId) || modelId;
  const modelDir = await ensurePaddleOcrJsModels(ocrModelId, modelRoot);
  const [detModel, recModel, dictText] = await Promise.all([
    fs.promises.readFile(path.join(modelDir, 'det', 'inference.onnx')),
    fs.promises.readFile(path.join(modelDir, 'rec', 'inference.onnx')),
    fs.promises.readFile(path.join(modelDir, 'rec', 'inference.yml'), 'utf8'),
  ]);
  return {
    detection: { modelBuffer: toArrayBuffer(detModel) },
    recognition: {
      modelBuffer: toArrayBuffer(recModel),
      charactersDictionary: parseRecognitionDictionary(dictText),
    },
  };
}

export async function loadPaddleOcrJsSharedModel(
  modelId: PaddleOcrJsSharedModelId,
  modelRoot: string,
) {
  const modelDir = await ensurePaddleOcrJsModels(modelId, modelRoot);
  const model = await fs.promises.readFile(
    path.join(modelDir, 'inference.onnx'),
  );
  return { modelBuffer: toArrayBuffer(model) };
}

export function toArrayBuffer(buffer: Buffer): ArrayBuffer {
  return buffer.buffer.slice(
    buffer.byteOffset,
    buffer.byteOffset + buffer.byteLength,
  ) as ArrayBuffer;
}
