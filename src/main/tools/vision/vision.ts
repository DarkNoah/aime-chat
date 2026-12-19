import { FilePart, ImagePart, TextPart, tool, ToolCallOptions } from 'ai';
import { z } from 'zod';
import { isObject, isUrl } from '@/utils/is';
import { downloadFile, saveFile } from '@/main/utils/file';
import fs from 'fs';
import BaseTool, { BaseToolParams } from '../base-tool';
import { ToolConfig, ToolType } from '@/types/tool';
import { LanguageModelV2ToolResultPart } from '@ai-sdk/provider';
import { nanoid } from '@/utils/nanoid';
import {
  createTool,
  MastraToolInvocationOptions,
  ToolExecutionContext,
} from '@mastra/core/tools';
import mime from 'mime';
import path from 'path';
import { providersManager } from '@/main/providers';
import { Agent } from '@mastra/core/agent';
import { MessagePart } from '@mastra/core/processors';
import { appManager } from '@/main/app';
import { AudioLoader } from '@/main/utils/loaders/audio-loader';
import { SpeechToText } from '../audio';
import { convertToWav } from '@/main/utils/convertToWav';
import { randomUUID } from 'crypto';
import { app } from 'electron';
import { MessageInput } from '@mastra/core/agent/message-list';
import { ContentPart } from '@mastra/core/_types/@internal_ai-sdk-v5/dist';
import { toolsManager } from '..';
import { filesize } from 'filesize';
import sharp from 'sharp';

const inputSchema = z.strictObject({
  url_or_file_path: z.string(),
});

// export const Vision = tool<z.infer<typeof inputSchema>, any>({
//   id: 'vercel.weather',
//   description: 'Fetches weather for a location.',
//   inputSchema,
//   execute: async (input: z.infer<typeof inputSchema>, options) => {
//     const { url_or_file_path } = input;
//     let file_path = url_or_file_path;
//     if (isUrl(url_or_file_path)) {
//       file_path = await downloadFile(url_or_file_path);
//     }
//     if (!fs.existsSync(file_path) || !fs.statSync(file_path).isFile()) {
//       throw new Error(`File '${file_path}' does not exist or is not a file.`);
//     }

//     const response = await fetch(`https://wttr.in/${location}?format=3`);
//     const weather = await response.text();

//     return { weather };
//   },
//   toModelOutput(output) {
//     return output.weather;
//   },
// });

export interface VisionParams extends BaseToolParams {
  modelId?: string;
}

// export class Vision extends BaseTool<VisionParams> {
//   static readonly toolName = 'Vision';
//   id: string = 'Vision';
//   description = `
// `;
//   inputSchema = z.strictObject({
//     file_path: z.string().describe('The search query to use'),
//   });
//   outputSchema = z.object({
//     content: z.array(
//       z.object({
//         type: z.enum(['image', 'text']),
//         data: z.string().optional(),
//         image: z.string().optional(),
//         mimeType: z.string().optional(),
//       }),
//     ),
//   });

//   format: 'ai-sdk' = 'ai-sdk';
//   configSchema = ToolConfig.Vision.configSchema;

//   constructor(config?: VisionParams) {
//     super(config);
//   }

//   execute = async (
//     inputData: z.infer<typeof this.inputSchema>,
//     options?: ToolExecutionContext,
//   ) => {
//     const { file_path } = inputData;
//     const config = this.config;

//     // const model = await providersManager.getImageModel(
//     //   this.config?.modelId ?? mode,
//     // );
//     //const response = await model.generate(file_path);
//     // return {
//     //   content: response.images.map((image) => ({
//     //     type: 'image',
//     //     data: image,
//     //   })),
//     // };
//     const mimeType = mime.lookup(file_path);
//     return {
//       content: [
//         {
//           type: 'image',
//           data: fs.readFileSync(file_path).toString('base64'),
//           mimeType: mimeType,
//         },
//       ],
//     };
//   };
// }

export class Vision extends BaseTool<VisionParams> {
  static readonly toolName = 'Vision';
  id: string = 'Vision';
  displayDescription = 'source';
  description = `You MUST use this tool whenever you need to analyze, describe, or extract information from an image,
including when you get an image from user input or any task-related image.

An LLM-powered vision tool that can analyze and interpret image content from local files or URLs based on your instructions.
Only JPEG, PNG, and WebP formats are supported. Other formats (e.g. PDF, GIF, PSD, SVG) are not supported.

Args:
    prompt (str): A text prompt describing what you want to analyze or extract from the image.
    image_source (str): The location of the image to analyze.
        Accepts:
        - HTTP/HTTPS URL: "https://example.com/image.jpg"
        - Local file path:
            - Relative path: "images/photo.png"
            - Absolute path: "/Users/username/Documents/image.jpg"
        Supported formats: JPEG, PNG, WebP

Returns:
    A text description of the image analysis result.
`;
  inputSchema = z.strictObject({
    source: z.string().describe('The location of the image to analyze'),
    prompt: z.string().optional().describe('A text prompt describing what you want to analyze or extract from the image.'),
  });

  // outputSchema = z.array(
  //   z.object({
  //     type: z.enum(['image_url', 'text']),
  //     text: z.string().optional(),
  //     image_url: z.object({
  //       url: z.string(),
  //     }).optional(),
  //   }),
  // )

  format: 'ai-sdk' = 'ai-sdk';
  configSchema = ToolConfig.Vision.configSchema;
  modelId?: string;

  constructor(config?: VisionParams) {
    super(config);
    this.modelId = config?.modelId;
  }

  execute = async (
    inputData: z.infer<typeof this.inputSchema>,
    options?: ToolExecutionContext,
  ) => {
    const { source, prompt } = inputData;
    const { requestContext } = options;
    const workspace = requestContext.get('workspace' as never) as string;
    const config = this.config;
    const appInfo = await appManager.getInfo();

    const currentModel = requestContext.get('model' as never) as string;
    if (!this.modelId) {
      this.modelId = appInfo.defaultModel.visionModel || currentModel;
    }
    if (!this.modelId) {
      throw new Error('Model is not set');
    }

    let file_path: string;
    if (isUrl(source)) {
      const ext = path.extname(source)?.toLowerCase() || 'jpg';
      file_path = await saveFile(source, nanoid() + '.' + ext, workspace);
    } else if (fs.existsSync(source) && fs.statSync(source).isFile()) {
      file_path = source;
    } else {
      throw new Error(`File not found: ${source}`);
    }


    const mimeType = mime.lookup(file_path);
    // return [{
    //   type: 'image_url',
    //   image_url: {
    //     url: `data:${mimeType};base64,${fs.readFileSync(file_path).toString('base64')}`,
    //   },
    // }]
    const provider = await providersManager.getProvider(this.modelId?.split('/')[0]);

    const modelInfo = await providersManager.getModelInfo(currentModel);
    if (mimeType.startsWith('image/')) {
      let ocr
      try {
        const defaultOcr = appInfo?.defaultModel?.ocrModel;
        const provider = await providersManager.getProvider(defaultOcr);
        const ocrModel = defaultOcr.split('/').slice(1).join('/')

        ocr = await provider.ocrModel(ocrModel).doOCR({ image: file_path });
      } catch {

      }

      if (modelInfo?.modelInfo?.modalities?.input?.includes('image')) {
        const data = [
          {
            type: 'image',
            data: fs.readFileSync(file_path).toString('base64'),
            mimeType: mimeType,
          }] as any[];
        if (ocr) {
          data.unshift({
            type: 'text',
            text: `<system-reminder>OCR result is provided in the context.</system-reminder>
${ocr}`,
          });
        }

        const stats = fs.statSync(file_path);
        const size = stats.size;
        const imageMetadata = await sharp(file_path).metadata();
        const width = imageMetadata.width ?? 'unknown';
        const height = imageMetadata.height ?? 'unknown';

        data.unshift({
          type: 'text',
          text: `<system-reminder>Image file: ${path.basename(file_path)}. Path: ${file_path}. Size: ${filesize(size)}. Format: ${mimeType}. Width: ${width}px. Height: ${height}px.</system-reminder>`,
        })
        return {
          content: data
          // mimeType: mimeType,
        }
      }
      try {
        const model = provider.languageModel(this.modelId?.split('/').slice(1).join('/'));
        const understandImageAgent = new Agent({
          id: 'understand-image-agent',
          name: 'UnderstandImageAgent',
          instructions: `You are an expert image analysis assistant with exceptional visual perception and interpretation skills.

Your task is to carefully analyze the provided image and respond to the user's prompt accurately and thoroughly.

Guidelines:
- Provide detailed, precise, and well-structured responses based on what you observe in the image.
- If OCR result is already provided in the context, DO NOT repeat or transcribe the text content. Focus on analyzing other visual aspects instead.
- If the user asks you to extract text (OCR) and no OCR result is provided, reproduce the text exactly as it appears, preserving formatting where possible.
- If the user asks for a description, be comprehensive: cover subjects, objects, colors, layout, context, and any notable details.
- If the image contains a flowchart or process diagram, represent it using Mermaid syntax.
- If the image contains charts, tables, or any tabular data, represent the data using Markdown tables.
- If the image contains code, transcribe it accurately and explain it if requested.
- If something in the image is ambiguous or unclear, state your best interpretation and note the uncertainty.
- Always respond in the same language as the user's prompt.
- Do NOT hallucinate or fabricate details that are not visible in the image.
- Only output the analysis result directly. Do NOT include extra suggestions, recommendations, or explanations beyond what is asked.`,
          model: model,
        });

        const input: MessageInput[] = [
          {
            role: 'user',
            content: [
              {
                type: 'image',
                image: fs.readFileSync(file_path).toString('base64'),
                mimeType: mimeType,
              } as ImagePart,
            ],
          },
        ];
        if (prompt) {
          input.push({
            role: 'user',
            content: prompt,
          });
        }
        if (ocr) {
          input.push({
            role: 'user',
            content: `OCR Result:
${ocr}
`,
          });
        }
        const result = await understandImageAgent.generate(input, {
          abortSignal: options?.abortSignal,
        });
        return `File: <file>${file_path}</file>

<analysis-result>
${result.text}
</analysis-result>

${ocr ? `<ocr-result>
${ocr}
</ocr-result>` : ''}
`;
      } catch {


      }
      if (ocr) {
        return `File: <file>${file_path} </file>
<ocr-result>
${ocr}
</ocr-result>
`
      }
      throw new Error('Failed to analyze image');
    }
    else if (mimeType.startsWith('video/')) {
      let asr
      let tempAudioPath;
      let tempsrtOutputPath
      try {
        const outputPath = path.join(app.getPath('temp'), `stt-${randomUUID()}.wav`);
        tempsrtOutputPath = path.join(app.getPath('temp'), `stt-${randomUUID()}.srt`);
        tempAudioPath = await convertToWav(source, outputPath);


        const speechToTextTool = await toolsManager.buildTool(`${ToolType.BUILD_IN}:${SpeechToText.toolName}`);

        const speechToTextResult = await (speechToTextTool as SpeechToText).execute({
          source: tempAudioPath,
          output_type: 'srt',
          save_path: tempsrtOutputPath
        }, options);
        const content = await fs.promises.readFile(tempsrtOutputPath, 'utf-8');
        asr = content;
      } catch (err) {

      } finally {
        if (tempAudioPath && fs.existsSync(tempAudioPath)) {
          await fs.promises.rm(tempAudioPath, { recursive: true });
        }
        if (tempsrtOutputPath && fs.existsSync(tempsrtOutputPath)) {
          await fs.promises.rm(tempsrtOutputPath, { recursive: true });
        }
      }

      const visionModelInfo = await providersManager.getModelInfo(this.modelId);
      const data = [
        // {
        //   type: 'video',
        //   data: fs.readFileSync(file_path).toString('base64'),
        //   mimeType: mimeType,
        // },
      ] as any[];


      if (asr) {
        data.push({
          type: 'text',
          text: `<system-reminder>SRT result is provided in the context.</system-reminder>
${asr}`,
        });
      }

      if (modelInfo?.modelInfo?.modalities?.input?.includes('video')) {
        if (fs.statSync(file_path).size < 18 * 1024 * 1024) {
          data.push(
            {
              type: 'video',
              data: fs.readFileSync(file_path).toString('base64'),
              mimeType: mimeType,
            }
          )
        }
        return {
          content: data,
        };

      } else if (visionModelInfo?.modelInfo?.modalities?.input?.includes('video')) {
        const model = provider.languageModel(this.modelId?.split('/').slice(1).join('/'));
        const understandVideoAgent = new Agent({
          id: 'understand-video-agent',
          name: 'UnderstandVideoAgent',
          instructions: `You are an expert video analysis assistant with exceptional visual perception and interpretation skills.

Your task is to carefully analyze the provided video and respond to the user's prompt accurately and thoroughly.
`,
          model: model,
        });
        if (fs.statSync(file_path).size < 18 * 1024 * 1024) {
          data.push(
            {
              type: 'video',
              data: fs.readFileSync(file_path).toString('base64'),
              mimeType: mimeType,
            }
          )
        }

        const result = await understandVideoAgent.generate([{
          role: 'user',
          content: data
        }], {
          abortSignal: options?.abortSignal,
        });
        return result.text;
      }

      if (data.length > 0) {
        return {
          content: data,
        };
      }
      throw new Error('Failed to analyze video');
    } else {
      throw new Error('Unsupported file type');
    }
    return {
      content: [
        {
          type: 'image',
          data: fs.readFileSync(file_path).toString('base64'),
          mimeType: mimeType,
        },
      ],
    };
  };



  // toModelOutput = (output: any) => {
  //   if (isObject(output)) {
  //     return output
  //   }
  //   return {
  //     type: 'text',
  //     value: output,
  //   }
  // }
}
