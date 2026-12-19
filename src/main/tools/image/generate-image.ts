import { createTool, ToolExecutionContext } from '@mastra/core/tools';
import { generateText } from 'ai';
import z from 'zod';
import BaseTool, { BaseToolParams } from '../base-tool';
import { app } from 'electron';
import fs from 'fs';
import path from 'path';
import { nanoid } from '@/utils/nanoid';
import { appManager } from '@/main/app';

import { isBase64String, isString, isUrl } from '@/utils/is';
import { PNG } from 'pngjs';
import { saveFile, downloadFile } from '@/main/utils/file';
import { ToolConfig, ToolType } from '@/types/tool';
import { localModelManager } from '@/main/local-model';
import { providersManager } from '@/main/providers';
import { ProviderType } from '@/types/provider';
import { toolsManager } from '..';
import { RemoveBackground } from './rmbg';
// import { Blob } from 'node:buffer';

export interface GenerateImageParams extends BaseToolParams {
  modelId: string;
}
export class GenerateImage extends BaseTool {
  static readonly toolName = 'GenerateImage';
  id: string = 'GenerateImage';
  displayDescription = 'prompt';
  description = `Generate a image from a text prompt.
- If you need to remove the image background, the prompt need to include a "clean background" keyword.

Prompt Templates (high hit-rate)
Use templates when the user is vague or when edits must be precise.

Generation template:
"<subject>. Style: <style>. Composition: <camera/shot>. Lighting: <lighting>. Background: <background>. Color palette: <palette>. Avoid: <list>."

Image Generation Skill:
Load skill:local:imagegen
`;
  inputSchema = z.object({
    prompt: z.string().describe('The prompt to generate the image'),
    save_path: z
      .string()
      .optional()
      .describe('The path to save the image file'),
    size: z
      .string()
      .optional()
      .describe(
        'Optional: Size of the images to generate, format: `{width}x{height}`.',
      ),
    aspect_ratio: z
      .string()
      .optional()
      .describe(
        'Optional: Aspect ratio of the images to generate, format: `{width}:{height}`.',
      ),
    remove_background: z.boolean().optional().default(false).describe('Whether to remove the background of the image'),
  });

  configSchema = ToolConfig.GenerateImage.configSchema;

  modelId: string;

  constructor(config?: GenerateImageParams) {
    super(config);
    this.modelId = config?.modelId;
  }

  execute = async (
    inputData: z.infer<typeof this.inputSchema>,
    options?: ToolExecutionContext,
  ) => {
    const { prompt, save_path, size, aspect_ratio, remove_background } = inputData;
    const { requestContext } = options;
    const workspace = requestContext.get('workspace' as never) as string;

    const abortSignal = options?.abortSignal as AbortSignal;
    const appInfo = await appManager.getInfo();
    const modelId = this.modelId || appInfo.defaultModel.generateImageModel;
    if (!modelId) {
      throw new Error('Model is not set');
    }

    const providerId = modelId.split('/').shift();
    const modelIdValue = modelId.split('/').slice(1).join('/');

    const provider = await providersManager.getProvider(providerId);
    if (!provider) {
      throw new Error('Provider not found');
    }
    const imageModel = provider.imageModel(modelIdValue);
    const image = await imageModel.doGenerate({
      prompt,
      abortSignal,
      n: 1,
      size: size as `${number}x${number}`,
      aspectRatio: aspect_ratio as `${number}:${number}`,
      seed: 0,
      providerOptions: {
        openai: {
          response_format: 'b64_json',
          // background: remove_background == true ? 'transparent' : 'auto', //transparent, opaque or auto
          output_format: 'png', // png, jpeg, or webp
        },
      },

    });

    const file_paths = [];
    if (image.images && image.images.length > 0) {
      for (let _image of image.images) {
        const isBase64 = isString(_image) && isBase64String(_image);
        let buffer: Buffer;
        let ext = '.jpg';
        if (isBase64) {
          buffer = Buffer.from(_image, 'base64');
        }
        if (buffer) {
          const { fileTypeFromBuffer } = await import('file-type');
          const type = await fileTypeFromBuffer(buffer);
          ext = '.' + type.ext;
        }
        let file_path;
        if (buffer) {
          file_path = await saveFile(
            buffer,
            save_path ?? nanoid() + ext,
            workspace,
          );
        } else {
          if (typeof _image === 'string') {
            file_path = await saveFile(
              _image,
              save_path ?? nanoid() + ext,
              workspace,
            );
          }
        }
        file_paths.push(file_path);
      }
    }
    try {
      if (remove_background === true) {
        const removeBackgroundTool = await toolsManager.buildTool(`${ToolType.BUILD_IN}:${RemoveBackground.toolName}`);
        const results = [];
        for (let file_path of file_paths) {
          const save_path = renameWithSuffix(file_path, '_rmbg', '.png');
          const result = await (removeBackgroundTool as RemoveBackground).execute({
            file_path_or_url: file_path,
            save_path: save_path
          }, options);
          await fs.promises.unlink(file_path);
          await fs.promises.rename(save_path, file_path);
          results.push(file_path);
        }
        return results.map((x) => `<file>${x}</file>`).join('\n');
      }
    } catch {

    }
    return file_paths.map((x) => `<file>${x}</file>`).join('\n');
  };
}

function renameWithSuffix(filePath: string, suffix: string, newExt: string) {
  if (!newExt.startsWith(".")) {
    newExt = "." + newExt;
  }

  const { dir, name } = path.parse(filePath);

  return path.join(dir, `${name}${suffix}${newExt}`);
}
