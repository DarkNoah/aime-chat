import os from 'os';
import path from 'path';
import sharp from 'sharp';
import { InferenceSession, Tensor } from 'onnxruntime-node';
import { appManager } from '@/main/app';
import {
  DEFAULT_PADDLEOCR_JS_MODEL,
  ensurePaddleOcrJsModels,
  getPaddleOcrJsStructureBase,
  isPaddleOcrJsModel,
  loadPaddleOcrJsModelFiles,
  loadPaddleOcrJsSharedModel,
  type PaddleOcrJsModelId,
  type PaddleOcrJsOcrModelId,
} from './paddleocr-js-models';
import {
  documentMarkdown,
  type PaddleStructureRunResult,
} from './paddleocr-js-markdown';

const maxImageSide = 2200;

type ImageInput = {
  width: number;
  height: number;
  data: Uint8Array;
};

type PaddleOcrServiceInstance = {
  recognize: (image: ImageInput) => Promise<{ text: string }[]>;
  destroy: () => Promise<void>;
};

type PaddleStructureServiceInstance = {
  run: (image: ImageInput) => Promise<PaddleStructureRunResult>;
  destroy: () => Promise<void>;
};

type Engine =
  | { kind: 'ocr'; service: PaddleOcrServiceInstance }
  | { kind: 'structure'; service: PaddleStructureServiceInstance };

let current: { modelId: PaddleOcrJsModelId; engine: Engine } | undefined;
let queue = Promise.resolve();

function enqueue<T>(task: () => Promise<T>) {
  const run = queue.then(task, task);
  queue = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

function createOrt() {
  return {
    Tensor,
    InferenceSession: {
      create: (bytes: ArrayBuffer) =>
        InferenceSession.create(bytes, {
          executionProviders: ['cpu'],
          intraOpNumThreads: Math.min(
            4,
            os.availableParallelism?.() ?? os.cpus().length,
          ),
        }),
    },
  };
}

async function createEngine(modelId: PaddleOcrJsModelId): Promise<Engine> {
  const { PaddleOcrService, PaddleStructureService } = await import('paddleocr');
  const { modelPath } = await appManager.getInfo();
  await ensurePaddleOcrJsModels(modelId, modelPath);
  const structureBase = getPaddleOcrJsStructureBase(modelId);
  const ocrPreset = (structureBase || modelId) as PaddleOcrJsOcrModelId;
  const models = await loadPaddleOcrJsModelFiles(ocrPreset, modelPath);
  const ort = createOrt();
  const ocr = {
    ort: ort as never,
    modelPreset: ocrPreset,
    detection: models.detection,
    recognition: models.recognition,
  };
  if (!structureBase) {
    return {
      kind: 'ocr',
      service: await PaddleOcrService.createInstance(ocr),
    };
  }
  const [tableStructure, layout] = await Promise.all([
    loadPaddleOcrJsSharedModel('SLANet_plus', modelPath),
    loadPaddleOcrJsSharedModel('PP-DocLayout_plus-L', modelPath),
  ]);
  return {
    kind: 'structure',
    service: await PaddleStructureService.createInstance({
      ort: ort as never,
      ocr,
      tableStructure: {
        preset: 'SLANet',
        ...tableStructure,
      },
      options: { markdown: { enabled: false } },
      layout: {
        preset: 'PP-DocLayout_plus-L',
        ...layout,
        layoutNms: true,
      },
    }),
  };
}

async function getEngine(modelId: PaddleOcrJsModelId) {
  if (current?.modelId === modelId) return current.engine;
  const previous = current;
  current = undefined;
  if (previous?.engine.kind === 'ocr') await previous.engine.service.destroy();
  else await previous?.engine.service.destroy();
  current = { modelId, engine: await createEngine(modelId) };
  return current.engine;
}

export async function destroyPaddleOcrJsService() {
  const previous = current;
  current = undefined;
  await previous?.engine.service.destroy();
}

async function decodeImage(bytes: Buffer) {
  const { data, info } = await sharp(bytes, { limitInputPixels: 64_000_000 })
    .rotate()
    .resize(maxImageSide, maxImageSide, {
      fit: 'inside',
      withoutEnlargement: true,
    })
    .flatten({ background: 'white' })
    .toColourspace('srgb')
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  return {
    width: info.width,
    height: info.height,
    data: new Uint8Array(data.buffer, data.byteOffset, data.byteLength),
  };
}

async function recognizeImage(
  engine: Engine,
  bytes: Buffer,
  abortSignal?: AbortSignal,
) {
  abortSignal?.throwIfAborted();
  const image = await decodeImage(bytes);
  abortSignal?.throwIfAborted();
  if (engine.kind === 'structure') {
    return documentMarkdown(await engine.service.run(image));
  }
  const lines = await engine.service.recognize(image);
  return lines
    .map((line) => line.text)
    .filter(Boolean)
    .join('\n');
}

export async function recognizeWithPaddleOcrJs(options: {
  filePath: string;
  bytes: Buffer;
  modelId?: string;
  abortSignal?: AbortSignal;
}) {
  const modelId = isPaddleOcrJsModel(options.modelId || '')
    ? (options.modelId as PaddleOcrJsModelId)
    : DEFAULT_PADDLEOCR_JS_MODEL;

  return enqueue(async () => {
    options.abortSignal?.throwIfAborted();
    const engine = await getEngine(modelId);
    if (path.extname(options.filePath).toLowerCase() === '.pdf') {
      const { pdfToImageBase64 } = await import('@/main/utils/pdf');
      const pages = await pdfToImageBase64(options.bytes, { scale: 2 });
      const texts: string[] = [];
      for (const page of pages) {
        options.abortSignal?.throwIfAborted();
        const text = await recognizeImage(
          engine,
          Buffer.from(page.base64, 'base64'),
          options.abortSignal,
        );
        if (text.trim()) texts.push(`## Page ${page.pageNumber}\n\n${text}`);
      }
      return texts.join('\n\n');
    }
    return recognizeImage(engine, options.bytes, options.abortSignal);
  });
}
