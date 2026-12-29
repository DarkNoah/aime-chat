import { Agent } from '@mastra/core/agent';
import { ToolExecutionContext } from '@mastra/core/tools';
import z from 'zod';
import BaseTool, { BaseToolParams } from '../base-tool';
import fs from 'fs';
import { ToolConfig, ToolType } from '@/types/tool';
import { providersManager } from '@/main/providers';
import { isString, isUrl } from '@/utils/is';
import { toolsManager } from '..';
import { Read } from '../file-system/read';
import { prepareModelImageContent } from '../file-system/read-image';
import { WebFetch } from '../web/web-fetch';
import { appManager } from '@/main/app';
import { ReturnDocument } from 'typeorm';

export interface ExtractParams extends BaseToolParams {
  modelId?: string;
  mode?: 'fast' | 'accurate';
}

export class Extract extends BaseTool<ExtractParams> {
  static readonly toolName = 'Extract';
  id: string = 'Extract';
  displayDescription = 'source';
  description = `Extracting key extractions from text.

Supported file formats:
- Plain text file (.txt, ...)
- Markdown file (.md)
- HTML file (.html)
- PDF file (.pdf)
- Word file (.docx, .doc)
- PowerPoint file (.pptx, .ppt)
- Image file (.jpg, .jpeg, .png, .bmp, .webp)
- Video file (.mp4, .mov, .avi, .mkv, .webm)
- Audio file (.mp3, .wav, .m4a, .ogg, .aac)

fields is a json schema string:
example:
\`\`\`json
{
  "type": "object",
  "properties": {
    "name": { "type": "string", "description": "The name of the person" },
    "phone_items": { "type": "array", "items": { "type": "string", "description": "The item of the list" } },
    ...
  },
  "required": ["name"]
}
\`\`\`

properties's key must use english


Returns:
 a json object from input fields
`;
  inputSchema = z.strictObject({
    fields: z.string().describe('Extract JsonSchema'),
    additionalPrompt: z.string().optional(),
    source: z
      .string()
      .describe('The absolute path to the file to extract or the url'),
  });

  configSchema = ToolConfig.Extract.configSchema;

  constructor(config?: ExtractParams) {
    super(config);
  }

  private async readSourceContent(
    source: string,
    options?: ToolExecutionContext,
    modeId?: string,
  ) {
    if (isUrl(source)) {
      const webFetch = await toolsManager.buildTool(
        `${ToolType.BUILD_IN}:${WebFetch.toolName}`,
      );
      return await (webFetch as WebFetch).execute(
        {
          url: source,
        },
        options,
      );
    }

    if (!fs.existsSync(source) || !fs.statSync(source).isFile()) {
      throw new Error('File not found');
    }

    const currentModel = options?.requestContext?.get('model' as never) as string;

    if (!currentModel) {
      options?.requestContext?.set('model' as never, modeId);

    }


    const read = new Read({
      forcePDFOcr: true,
      forceWordOcr: true,
      disableVision: false,
      maxExcelSheets: 64,
      maxExcelOutputLength: 200_000,
    });

    console.log('准备OCR文件:', source);
    const result = await read.doRead(
      {
        file_path: source,
      },
      options,
    );

    if (result.isError) {
      throw new Error(result.systemReminder?.join('\n') || 'Error reading file');
    }

    if (!result.content) {
      throw new Error('File content is empty');
    }

    console.log('文件内容:', result.content);
    return result.content;
  }

  private async generateTextExtraction(
    model: Awaited<ReturnType<typeof providersManager.getLanguageModel>>,
    content: string | { content: any[] },
    fieldsSchema: Record<string, unknown>,
    additionalPrompt?: string,
    options?: ToolExecutionContext,
  ) {
    const extractAgent = new Agent({
      id: 'extract-agent',
      name: 'ExtractAgent',
      instructions: `You are an information extraction expert. Based on the file provided by the user and the fields that need to be extracted, organize the information and infer answers when appropriate.

- The output language should match the user’s input language.
- Do not make up answers arbitrarily.
- You may include your own analysis in plain text.
${additionalPrompt ? `Additional prompt: \n${additionalPrompt}` : ''}`,
      model,
    });

    let inputs = [];
    if (isString(content)) {
      inputs.push({
        role: 'user',
        content: `<content>\n${content}\n</content>`,
      });
    } else if ("content" in content && Array.isArray(content.content)) {
      inputs.push({
        role: 'user',
        parts: content.content.map(x => {
          if (x.type == 'image') {
            return {
              type: 'file',
              url: `data:${x.mimeType};base64,${x.data}`,
              mediaType: x.mimeType,
            };
          }
          else if (x.type == 'text') {
            return {
              type: 'text',
              text: x.text
            };
          }
          return x
        }),
      });


    }


    const response = await extractAgent.generate(
      [
        ...inputs,
        {
          role: 'user',
          content: `Extract the following fields: \n${JSON.stringify(fieldsSchema, null, 2)}`,
        },
      ],
      {
        abortSignal: options?.abortSignal,
      },
    );


    if (options?.abortSignal?.aborted) {
      throw new Error('Task was aborted by the user.');
    }

    // for await (const chunk of response.fullStream) {

    //   console.log(chunk);
    // }

    if (response.error) {
      throw new Error(response.error.message);
    }

    const text = response.text;
    if (!text) {
      throw new Error('Extract content is empty');
    }

    console.log('提取内容:', text);
    return text;
  }

  private async generateStructuredExtraction(
    model: Awaited<ReturnType<typeof providersManager.getLanguageModel>>,
    content: string | { content: any[] },
    fieldsSchema: Record<string, unknown>,
    additionalPrompt?: string,
    options?: ToolExecutionContext,
  ) {
    const extractAgent = new Agent({
      id: 'extract-agent',
      name: 'ExtractAgent',
      instructions: `You are an information extraction expert. Fill missing values with null.
${additionalPrompt ? `Additional prompt: \n${additionalPrompt}` : ''}`,
      model,
    });

    let inputs = [];
    if (isString(content)) {
      inputs.push({
        role: 'user',
        content,
      });
    } else if ("content" in content && Array.isArray(content.content)) {
      inputs.push({
        role: 'user',
        parts: content.content.map(x => {
          if (x.type == 'image') {
            return {
              type: 'file',
              url: `data:${x.mimeType};base64,${x.data}`,
              mediaType: x.mimeType,
            };
          }
          else if (x.type == 'text') {
            return {
              type: 'text',
              text: x.text
            };
          }
          return x
        }),
      });


    }
    const response = await extractAgent.generate(inputs,
      {
        structuredOutput: {
          schema: fieldsSchema,
          jsonPromptInjection: true,
        },
        abortSignal: options?.abortSignal,
      },
    );

    if (options?.abortSignal?.aborted) {
      throw new Error('Task was aborted by the user.');
    }

    if (response.error) {
      throw new Error(response.error.message);
    }

    return response.object;
  }

  execute = async (
    inputData: z.infer<typeof this.inputSchema>,
    options?: ToolExecutionContext,
  ) => {
    let modeId = options.requestContext.get('model' as never) as string;
    const { fields, source, additionalPrompt } = inputData;
    const appInfo = await appManager.getInfo();
    let mode = this.config?.mode || 'accurate';
    modeId = this.config?.modelId || modeId || appInfo.defaultModel.model;
    if (!modeId) {
      throw new Error('Model is not set');
    }
    if (!isUrl(source) && fs.statSync(source).isDirectory()) {
      throw new Error(`'${source}' is not a file.`);
    }

    let fieldsSchema;
    try {
      fieldsSchema = JSON.parse(fields);
    } catch (error) {
      return {
        error: `Invalid fields schema, ${error.message}`,
      };
    }

    const model = await providersManager.getLanguageModel(
      modeId
    );
    const content = await prepareModelImageContent(
      await this.readSourceContent(source, options, modeId),
    );

    console.log('准备提取内容... ' + source);
    if (additionalPrompt) {
      mode = 'accurate'
    }

    const extractionInput =
      mode === 'accurate'
        ? await this.generateTextExtraction(model, content, fieldsSchema, additionalPrompt, options)
        : content;

    const o = await this.generateStructuredExtraction(
      model,
      extractionInput,
      fieldsSchema,
      additionalPrompt,
      options,
    );
    console.log('提取结果:', o);
    return `${JSON.stringify(o, null, 2)}`;
  };
}
