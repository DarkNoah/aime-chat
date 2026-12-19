import { createTool, ToolExecutionContext } from '@mastra/core/tools';
import { generateText } from 'ai';
import z from 'zod';
import BaseTool, { BaseToolParams } from '../base-tool';
import { app } from 'electron';
import fs from 'fs';
import path from 'path';
import { nanoid } from '@/utils/nanoid';
import BaseToolkit, { BaseToolkitParams } from '../base-toolkit';
import { truncateText } from '@/utils/common';
import os from 'os';
import { spawn } from 'child_process';
import { glob } from 'fast-glob';
import { formatCodeWithLineNumbers, updateFileModTime } from '.';
import { isBinaryFile } from 'isbinaryfile';
import { filesize } from 'filesize';
import { PDFLoader } from '@/main/utils/loaders/pdf-loader';
import { WordLoader } from '@/main/utils/loaders/word-loader';
import mime from 'mime';
import { PowerPointLoader } from '@/main/utils/loaders/power-point-loader';
import {
  ExcelLoader,
  formatExcelWorkbookPreview,
} from '@/main/utils/loaders/excel-loader';
import { ToolConfig, ToolType } from '@/types/tool';
import { AudioLoader } from '@/main/utils/loaders/audio-loader';
import { Vision } from '../vision/vision';
import { appManager } from '@/main/app';
import { providersManager } from '@/main/providers';
import { SpeechToText } from '../audio';
import { toolsManager } from '..';
import { isArray, isObject, isString } from '@/utils/is';
import { ProviderType } from '@/types/provider';
import sharp from 'sharp';
import { readTextFileRange } from './text-file-reader';
import { isSystemOcrSupported } from '@/main/utils/system-ocr';
import { DEFAULT_PADDLEOCR_JS_MODEL_REF } from '@/main/ocr/paddleocr-js-models';
import { toReadModelOutput } from './read-model-output';


const DEFAULT_MAX_LINES_TEXT_FILE = 2000;
const MAX_LINE_LENGTH_TEXT_FILE = 2000;
const DEFAULT_MAX_EXCEL_SHEETS = 8;
const DEFAULT_MAX_EXCEL_OUTPUT_LENGTH = 20_000;

const excelArgsSchema = z
  .object({
    sheet: z
      .string()
      .min(1)
      .optional()
      .describe('The exact worksheet name to read.'),
    sheetIndex: z
      .number()
      .int()
      .min(1)
      .optional()
      .describe('The 1-based worksheet index to read.'),
    range: z
      .string()
      .min(1)
      .optional()
      .describe(
        'An A1-style cell range to read, for example A1:H50. Requires sheet or sheetIndex.',
      ),
  })
  .strict()
  .refine(
    (selection) => !(selection.sheet && selection.sheetIndex !== undefined),
    {
      message: 'Provide either sheet or sheetIndex, not both.',
      path: ['sheetIndex'],
    },
  )
  .refine(
    (selection) =>
      !selection.range ||
      Boolean(selection.sheet) ||
      selection.sheetIndex !== undefined,
    {
      message: 'sheet or sheetIndex is required when range is provided.',
      path: ['sheet'],
    },
  );

// When zooming into a bbox region, upscale the crop so its short side reaches
// this size (capped by BBOX_MAX_ZOOM_SCALE) to help the vision/OCR model see details.
const BBOX_ZOOM_MIN_DIMENSION = 1024;
const BBOX_MAX_ZOOM_SCALE = 4;

/**
 * Crop the given regions out of an image and zoom (upscale) them, writing each
 * region to a temporary PNG file. Returns the list of temp file paths.
 *
 * Each bbox is [x1, y1, x2, y2]. Coordinates are pixel values from the original
 * image, with the origin at the top-left corner.
 */
async function cropAndZoomImage(file_path: string, bboxes: number[][]): Promise<string[]> {
  const metadata = await sharp(file_path).metadata();
  const imgWidth = metadata.width;
  const imgHeight = metadata.height;
  if (!imgWidth || !imgHeight) {
    throw new Error(`Unable to read image dimensions of '${file_path}'.`);
  }

  const outputs: string[] = [];
  for (const bbox of bboxes) {
    if (!isArray(bbox) || bbox.length !== 4) {
      throw new Error(`Invalid bbox '${JSON.stringify(bbox)}': expected [x1, y1, x2, y2].`);
    }
    if (!bbox.every((value) => typeof value === 'number' && Number.isFinite(value))) {
      throw new Error(`Invalid bbox '${JSON.stringify(bbox)}': coordinates must be finite pixel numbers.`);
    }
    const [x1, y1, x2, y2] = bbox;
    const left = Math.max(0, Math.floor(Math.min(x1, x2)));
    const top = Math.max(0, Math.floor(Math.min(y1, y2)));
    const right = Math.min(imgWidth, Math.ceil(Math.max(x1, x2)));
    const bottom = Math.min(imgHeight, Math.ceil(Math.max(y1, y2)));
    const width = right - left;
    const height = bottom - top;
    if (width <= 0 || height <= 0) {
      throw new Error(
        `Invalid bbox [${bbox.join(', ')}]: region is empty or outside the image (image size: ${imgWidth}x${imgHeight}).`,
      );
    }

    let pipeline = sharp(file_path).extract({ left, top, width, height });
    const minSide = Math.min(width, height);
    if (minSide < BBOX_ZOOM_MIN_DIMENSION) {
      const scale = Math.min(BBOX_ZOOM_MIN_DIMENSION / minSide, BBOX_MAX_ZOOM_SCALE);
      if (scale > 1) {
        pipeline = pipeline.resize({
          width: Math.round(width * scale),
          height: Math.round(height * scale),
          kernel: 'lanczos3',
        });
      }
    }

    const outPath = path.join(os.tmpdir(), `read-bbox-${nanoid()}.png`);
    await pipeline.png().toFile(outPath);
    outputs.push(outPath);
  }
  return outputs;
}


export interface ReadParams extends BaseToolParams {
  forcePDFOcr?: boolean;
  forceWordOcr?: boolean;
  disableVision?: boolean;
  maxExcelSheets?: number;
  maxExcelOutputLength?: number;
}
export class Read extends BaseTool {
  static readonly toolName = 'Read';
  id: string = 'Read';
  displayDescription = 'file_path';
  description: string = `Reads a file from the local filesystem. You can access any file directly by using this tool.
Assume this tool is able to read all files on the machine. If the User provides a path to a file assume that path is valid. It is okay to read a file that does not exist; an error will be returned.

Usage:

- The file_path parameter must be an absolute path, not a relative path
- By default, it reads up to ${DEFAULT_MAX_LINES_TEXT_FILE} lines starting from the beginning of the file
- You can optionally specify a line offset and limit (especially handy for long files), but it's recommended to read the whole file by not providing these parameters
- Any lines longer than ${MAX_LINE_LENGTH_TEXT_FILE} characters will be truncated
- Text results are returned using cat -n format by default, with line numbers starting at 1. Set showLineNumbers to false to omit them
- This tool allows to read images (eg PNG, JPG, etc). When reading an image file the contents are presented visually by a multimodal LLM.
- When reading an image, you can optionally pass the args parameter (a JSON string) with one or more bounding boxes, e.g. args: '{"bbox": [[x1, y1, x2, y2]]}'. Coordinates must be pixel values from the original image, with the origin at the top-left. Each region will be cropped from the image and zoomed in (enlarged) before being analyzed, which is useful for inspecting small details or text.
- This tool can read PDF files (.pdf). PDFs are processed page by page, extracting both text and visual content for analysis.
- This tool can read Excel files (.xls, .xlsx). Excel results are returned as a bounded preview of non-empty cells, with original row and column coordinates. To inspect a smaller area, pass args as a JSON string such as '{"sheet":"Orders","range":"A1:H50"}' or '{"sheetIndex":9,"range":"A1:H50"}'.
- This tool can read audio files (.wav, .mp3 etc), and returns the audio transcription content (.srt format).
- This tool can read video files (.mp4, .mov, .webm), and returns the video transcription content (.srt format).
- This tool can read Jupyter notebooks (.ipynb files) and returns all cells with their outputs, combining code, text, and visualizations.
- You have the capability to call multiple tools in a single response. It is always better to speculatively read multiple files as a batch that are potentially useful.
- You will regularly be asked to read screenshots. If the user provides a path to a screenshot ALWAYS use this tool to view the file at the path. This tool will work with all temporary file paths like /var/folders/123/abc/T/TemporaryItems/NSIRD_screencaptureui_ZfB1tD/Screenshot.png
- If you read a file that exists but has empty contents you will receive a system reminder warning in place of file contents.`;
  inputSchema = z
    .object({
      file_path: z.string().describe('The absolute path to the file to read'),
      offset: z
        .number()
        .optional()
        .describe(
          'The line number to start reading from. Only provide if the file is too large to read at once, starting from 0',
        ),
      limit: z
        .number()
        .optional()
        .describe(
          'The number of lines to read. Only provide if the file is too large to read at once.',
        ),
      showLineNumbers: z
        .boolean()
        .optional()
        .describe(
          'Whether to include line numbers in text file results. Defaults to true.',
        ),
      args: z
        .string()
        .optional()
        .describe(
          'Optional extra arguments as a JSON string. For images, pass bounding boxes such as \'{"bbox": [[x1, y1, x2, y2], ...]}\'. For Excel, pass a worksheet name or 1-based index and optional A1 range, such as \'{"sheet":"Orders","range":"A1:H50"}\' or \'{"sheetIndex":9}\'.',
        ),
      useVision: z.boolean().optional().default(false).describe('Optional: only use this when the file is an image. If set to true, it will be presented visually by a multimodal LLM, default is false.'),
    });

  configSchema = ToolConfig.Read.configSchema;
  forcePDFOcr?: ReadParams['forcePDFOcr'];
  forceWordOcr?: ReadParams['forceWordOcr'];
  disableVision?: ReadParams['disableVision'];
  maxExcelSheets?: ReadParams['maxExcelSheets'];
  maxExcelOutputLength?: ReadParams['maxExcelOutputLength'];
  // outputSchema = z.string();


  constructor(config?: ReadParams) {
    super(config);
    this.forcePDFOcr = config?.forcePDFOcr ?? true;
    this.forceWordOcr = config?.forceWordOcr ?? false;
    this.disableVision = config?.disableVision ?? false;
    this.maxExcelSheets = config?.maxExcelSheets ?? DEFAULT_MAX_EXCEL_SHEETS;
    this.maxExcelOutputLength =
      config?.maxExcelOutputLength ?? DEFAULT_MAX_EXCEL_OUTPUT_LENGTH;
  }

  public async doRead(inputData: z.infer<typeof this.inputSchema>,
    context: ToolExecutionContext): Promise<{
      content?: string | any;
      isError: boolean;
      systemReminder?: string[];
    }> {
    const {
      file_path,
      offset,
      limit,
      showLineNumbers,
      useVision,
      args,
    } = inputData;
    const appInfo = await appManager.getInfo();
    const currentModel = context?.requestContext?.get('model' as never) as string;
    const visionModelId = appInfo.defaultModel.visionModel || currentModel;

    if (!fs.existsSync(file_path)) {
      return {
        isError: true,
        systemReminder: [`<system-reminder>Error: File does not exist. </system-reminder>`],
      }
    }
    const stats = await fs.promises.stat(file_path);

    if (stats.isDirectory()) {
      return {
        isError: true,
        systemReminder: [`<system-reminder>Error: File '${file_path}' is a directory. </system-reminder>`],
      }
    }

    if (stats.size === 0) {
      await updateFileModTime(file_path, context.requestContext);
      return {
        isError: false,
        systemReminder: [`<system-reminder>File '${file_path}' is empty.</system-reminder>`],
        content: '',
      }
    }

    if (offset !== undefined && offset < 0) {
      return {
        isError: true,
        systemReminder: [`<system-reminder>Error: Offset must be a non-negative number.</system-reminder>`],
      }
    }
    if (limit !== undefined && limit <= 0) {
      return {
        isError: true,
        systemReminder: [`<system-reminder>Error: Limit must be a positive number.</system-reminder>`],
      }
    }
    const ext = path.extname(file_path).toLowerCase();

    if (await isBinaryFile(file_path) && ext != '.ts') {
      let excelArgs: z.infer<typeof excelArgsSchema> | undefined;
      if (args && (ext === '.xls' || ext === '.xlsx')) {
        try {
          excelArgs = excelArgsSchema.parse(JSON.parse(args));
        } catch (err) {
          return {
            isError: true,
            systemReminder: [
              `<system-reminder>Error: Failed to parse Excel args: ${err instanceof Error ? err.message : String(err)}. Expected a JSON string such as '{"sheet":"Orders","range":"A1:H50"}' or '{"sheetIndex":9}'.</system-reminder>`,
            ],
          };
        }
      }

      // bbox only applies to image files; other file types ignore image args
      let bboxes: number[][] | undefined;
      if (args && mime.lookup(file_path).startsWith('image/')) {
        try {
          const parsed = JSON.parse(args);
          if (isObject(parsed) && isArray((parsed as any).bbox)) {
            const bbox = (parsed as any).bbox;
            // Accept both a single bbox [x1, y1, x2, y2] and a list of bboxes
            bboxes = isArray(bbox[0]) ? bbox : [bbox];
          } else if (isArray(parsed)) {
            bboxes = isArray(parsed[0]) ? parsed : [parsed as unknown as number[]];
          }
        } catch (err) {
          return {
            isError: true,
            systemReminder: [`<system-reminder>Error: Failed to parse args as JSON: ${err instanceof Error ? err.message : String(err)}. Expected format: '{"bbox": [[x1, y1, x2, y2], ...]}'.</system-reminder>`],
          }
        }
      }

      if (bboxes?.length) {
        // Crop the requested regions and zoom in, then analyze each region
        let croppedFiles: string[] = [];
        try {
          croppedFiles = await cropAndZoomImage(file_path, bboxes);
        } catch (err) {
          return {
            isError: true,
            systemReminder: [`<system-reminder>Error: Failed to crop image with the provided bbox: ${err instanceof Error ? err.message : String(err)}</system-reminder>`],
          }
        }
        try {
          const regions = croppedFiles.map((source, i) => ({
            source,
            label: `Zoomed region ${i + 1}/${croppedFiles.length} of '${file_path}', bbox: [${bboxes![i].join(', ')}]`,
          }));

          if (this.disableVision === true || useVision === false) {
            const defaultOcr = appInfo?.defaultModel?.ocrModel;
            const provider = await providersManager.getProvider(defaultOcr);
            const ocrModel = defaultOcr.split('/').slice(1).join('/')
            const ocrResults: string[] = [];
            for (const { source, label } of regions) {
              const ocr = await provider.ocrModel(ocrModel).doOCR({ image: source, abortSignal: context?.abortSignal });
              ocrResults.push(`<system-reminder>${label}</system-reminder>\n${ocr}`);
            }
            return {
              isError: false,
              content: ocrResults.join('\n\n'),
            }
          }

          const parts: any[] = [];
          for (const { source, label } of regions) {
            const result = await new Vision({
              modelId: visionModelId,
            }).execute({
              source,
              prompt: 'Please describe the image in detail.',
            }, context);
            parts.push({ type: 'text', text: `<system-reminder>${label}</system-reminder>` });
            if (isObject(result) && isArray((result as any).content)) {
              parts.push(...(result as any).content);
            } else {
              parts.push({ type: 'text', text: String(result) });
            }
          }
          return {
            isError: false,
            content: { content: parts },
          }
        } catch (err) {
          return {
            isError: true,
            systemReminder: [`<system-reminder>Error: Failed to analyze the zoomed image regions: ${err instanceof Error ? err.message : String(err)}</system-reminder>`],
          }
        } finally {
          for (const f of croppedFiles) {
            fs.promises.rm(f, { force: true }).catch(() => { });
          }
        }
      }
      try {
        if (mime.lookup(file_path).startsWith('image/')) {
          if (this.disableVision === true || useVision === false) {
            const defaultOcr = appInfo?.defaultModel?.ocrModel;
            const provider = await providersManager.getProvider(defaultOcr);
            const ocrModel = defaultOcr.split('/').slice(1).join('/')
            const ocr = await provider.ocrModel(ocrModel).doOCR({ image: file_path, abortSignal: context?.abortSignal });
            return {
              isError: false,
              content: ocr,
            }
          }
          const result = await new Vision({
            modelId: visionModelId,
          }).execute({
            source: file_path,
            prompt: 'Please describe the image in detail.',
          }, context);
          return {
            isError: false,
            content: result,
          }
        }
        else if (mime.lookup(file_path).startsWith('video/')) {
          const result = await new Vision({
            modelId: visionModelId,
          }).execute({
            source: file_path,
            prompt: 'Please describe the video in detail.',
          }, context);
          return {
            isError: false,
            content: result,
          };
        }
      } catch (err) {
        console.error(err)
      }

      const content = await new ReadBinaryFile({
        forcePDFOcr: this.forcePDFOcr,
        forceWordOcr: this.forceWordOcr,
        maxExcelSheets: this.maxExcelSheets,
        maxExcelOutputLength: this.maxExcelOutputLength,
      }).execute({
        file_source: file_path,
        args: ext === '.xls' || ext === '.xlsx' ? excelArgs : undefined,
      }, context);
      return {
        isError: false,
        content: content,
      };
    }



    const startLine = offset || 0;
    const effectiveLimit =
      limit === undefined
        ? DEFAULT_MAX_LINES_TEXT_FILE
        : Math.min(limit, DEFAULT_MAX_LINES_TEXT_FILE);
    const {
      lines: selectedLines,
      originalLineCount,
      linesWereTruncatedInLength,
    } = await readTextFileRange(
      file_path,
      startLine,
      effectiveLimit,
      MAX_LINE_LENGTH_TEXT_FILE,
    );
    // Ensure endLine does not exceed originalLineCount
    const endLine = Math.min(startLine + effectiveLimit, originalLineCount);
    // Ensure selectedLines doesn't try to slice beyond array bounds if startLine is too high
    const actualStartLine = Math.min(startLine, originalLineCount);

    if (startLine >= originalLineCount) {
      return {
        isError: true,
        systemReminder: [`<system-reminder>Error: offset is out of range, offset: ${startLine}, originalLineCount: ${originalLineCount}.</system-reminder>`],
      }
    }

    const contentRangeTruncated = endLine < originalLineCount;
    const isTruncated = contentRangeTruncated || linesWereTruncatedInLength;

    const systemReminder = [];
    if (contentRangeTruncated) {
      systemReminder.push(`<system-reminder>File content truncated: showing lines ${actualStartLine + 1}-${endLine} of ${originalLineCount} total lines. Use offset/limit parameters to view more.</system-reminder>`);
    } else if (linesWereTruncatedInLength) {
      systemReminder.push(`<system-reminder>File content partially truncated: some lines exceeded maximum length of ${MAX_LINE_LENGTH_TEXT_FILE} characters.</system-reminder>`);
    }

    const selectedContent = selectedLines.join('\n');
    const content =
      showLineNumbers === false
        ? selectedContent
        : formatCodeWithLineNumbers({
          content: selectedContent,
          startLine: actualStartLine + 1,
        });

    await updateFileModTime(file_path, context.requestContext);
    return {
      isError: false,
      systemReminder: systemReminder,
      content,
    };
  }

  // requireApproval: true,
  execute = async (
    inputData: z.infer<typeof this.inputSchema>,
    context: ToolExecutionContext,
  ) => {
    const output = await this.doRead(inputData, context);
    if (output.isError) {
      console.log('Read error');
      console.log(output.systemReminder);
      return output.systemReminder?.join('\n')
    } else {
      if (isString(output.content)) {
        let value = '';
        if (output.systemReminder) {
          value += output.systemReminder?.join('\n') + '\n';
        }
        if (output.content) {
          value += output.content;
        }
        console.log('Read');
        console.log(value);
        return value
      } else if (isObject(output.content)) {
        return output.content
      } else if (isArray(output.content)) {
        return output.content
      }
    }
  };

  toModelOutput = toReadModelOutput;
}

export interface ReadBinaryFileParams extends BaseToolParams {
  forcePDFOcr?: boolean;
  forceWordOcr?: boolean;
  reminder?: boolean;
  excludeInsideImage?: boolean;
  maxExcelSheets?: number;
  maxExcelOutputLength?: number;
}


export class ReadBinaryFile extends BaseTool {
  static readonly toolName = 'ReadBinaryFile';
  id: string = 'ReadBinaryFile';
  displayDescription = 'file_source';
  description: string = `Reads binary files from the local filesystem. Use this tool specifically for non-text files that cannot be read as plain text.

Supported file types:
- PDF files (.pdf): Extracts text content from PDF documents
- Word documents (.doc, .docx): Extracts text content from Word files
- Excel spreadsheets (.xls, .xlsx): Reads spreadsheet data
- PowerPoint presentations (.ppt, .pptx): Extracts content from presentations
- Image files (PNG, JPG, etc.): Uses OCR to extract text from images

Usage:
- The file_path parameter must be an absolute path, not a relative path
- For regular text files, use the Read tool instead
- This tool is automatically suggested when Read tool detects a binary file
- You can batch multiple file reads in a single response for efficiency
- If you read a file that exists but has empty contents you will receive a system reminder warning`;
  inputSchema = z
    .object({
      file_source: z.string().describe('The absolute path to the file to read'),
      args: excelArgsSchema
        .optional()
        .describe(
          'Optional Excel worksheet name or index and A1-style range selection.',
        ),
    })
    .strict();
  outputSchema = z
    .string()
    .describe(
      'The text extracted from the file: document text, OCR text for images and scans, sheet data for spreadsheets, or a transcript for audio. An empty-file reminder when nothing was extracted.',
    );

  configSchema = ToolConfig.ReadBinaryFile.configSchema;
  mode?: ReadBinaryFileParams['mode'];
  forcePDFOcr?: ReadBinaryFileParams['forcePDFOcr'];
  forceWordOcr?: ReadBinaryFileParams['forceWordOcr'];
  reminder?: ReadBinaryFileParams['reminder'];
  excludeInsideImage?: ReadBinaryFileParams['excludeInsideImage'];
  maxExcelSheets?: ReadBinaryFileParams['maxExcelSheets'];
  maxExcelOutputLength?: ReadBinaryFileParams['maxExcelOutputLength'];

  constructor(config?: ReadBinaryFileParams) {
    super(config);
    this.mode = config?.mode ?? 'auto';
    this.forcePDFOcr = config?.forcePDFOcr ?? true;
    this.forceWordOcr = config?.forceWordOcr ?? true;
    this.reminder = config?.reminder ?? true;
    this.excludeInsideImage = config?.excludeInsideImage ?? false;
    this.maxExcelSheets = config?.maxExcelSheets ?? 64;
    this.maxExcelOutputLength = config?.maxExcelOutputLength ?? 200_000;
  }

  execute = async (
    inputData: z.infer<typeof this.inputSchema>,
    context: ToolExecutionContext,
  ) => {
    const { file_source, args } = inputData;
    const { abortSignal } = context
    if (!fs.existsSync(file_source))
      throw new Error(`File '${file_source}' does not exist.`);
    const stats = await fs.promises.stat(file_source);
    if (!stats.isFile())
      throw new Error(`'${file_source}' is not a file.`);
    if (stats.size === 0)
      throw new Error(`File '${file_source}' is empty.`);



    const appInfo = await appManager.getInfo();
    let defaultOcr = appInfo?.defaultModel?.ocrModel;
    const systemOcrModel = `${ProviderType.LOCAL}/system`;

    if (
      !defaultOcr ||
      (defaultOcr === systemOcrModel && !isSystemOcrSupported())
    ) {
      defaultOcr = DEFAULT_PADDLEOCR_JS_MODEL_REF;
    }



    const ext = path.extname(file_source).toLowerCase();

    let content = '';
    const mimeType = mime.lookup(file_source);
    const provider = await providersManager.getProvider(defaultOcr);
    if (!provider) {
      throw new Error(`OCR provider not found`);
    }
    const ocrModel = defaultOcr.split('/').slice(1).join('/');
    let result = ''

    if (ext === '.pdf') {
      try {
        if (this.forcePDFOcr === true) {
          const result = await provider.ocrModel(ocrModel).doOCR({ image: file_source, excludeInsideImage: this.excludeInsideImage, abortSignal });
          return result;
        }
      } catch (err) {
        console.log(err)
      }
      const loader = new PDFLoader(file_source, {
        useSystemOcrFallback:
          defaultOcr === systemOcrModel && isSystemOcrSupported(),
      });
      const content = await loader.load();
      result = content;
      if (!String(result).trim()) {
        result = await provider.ocrModel(ocrModel).doOCR({
          image: file_source,
          excludeInsideImage: this.excludeInsideImage,
          abortSignal,
        });
      }
    } else if (ext === '.docx' || ext === '.doc') {
      try {
        if (this.forceWordOcr === true) {
          result = await provider.ocrModel(ocrModel).doOCR({ image: file_source, excludeInsideImage: this.excludeInsideImage, abortSignal });
          if (!result) throw new Error('OCR result is empty');
        }
      } catch {

      }
      const loader = new WordLoader(file_source, {
        type: ext === '.docx' ? 'docx' : 'doc',
      });
      // const info = await loader.info();
      const content = await loader.load();
      result = content;
    } else if (ext === '.xls' || ext === '.xlsx') {
      const loader = new ExcelLoader(file_source, {
        mode: 'markdown',
        maxRow: 15,
        maxColumn: 30,
        maxCellLength: 500,
        maxSheet: this.maxExcelSheets,
        sheet: args?.sheet,
        sheetIndex: args?.sheetIndex,
        range: args?.range,
      });
      const content = await loader.load();
      result = formatExcelWorkbookPreview(content, this.maxExcelOutputLength);

    } else if (ext === '.ppt' || ext === '.pptx') {
      const loader = new PowerPointLoader(file_source);
      const content = await loader.load();
      result = content;
    } else if (mimeType.startsWith('image/')) {


      result = await provider.ocrModel(ocrModel).doOCR({ image: file_source, excludeInsideImage: this.excludeInsideImage, abortSignal });


      // throw new Error(`Unsupported file type: ${mimeType}`);


      // 使用 paddle OCR 进行图像文字识别
      // const loader = new OcrLoader(file_source, { modelId: defaultOcr });
      // const content = await loader.load();
      // return content;
    } else if (mimeType.startsWith('audio/')) {
      let speechToText = await toolsManager.buildTool(
        `${ToolType.BUILD_IN}:${SpeechToText.toolName}` as `${ToolType.BUILD_IN}:${string}`,
        // toolEntity.value ?? {},
      );


      //const speechToText = new SpeechToText();
      const content = await (speechToText as SpeechToText).execute({
        source: file_source,
        output_type: 'srt',
      }, context);
      result = content
      // const loader = new AudioLoader(file_source, { outputType: 'asr' });
      // const content = await loader.load();
      // return content.text;
    }
    if (result.trim() === '' && this.reminder == true) return `<system-reminder>The file '${file_source}' is empty.</system-reminder>`;
    return result;
  };

}
