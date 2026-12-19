import z from 'zod';
import {
  isValidationError,
  type ToolExecutionContext,
} from '@mastra/core/tools';
import { nanoid } from '@/utils/nanoid';
import BaseTool, { BaseToolParams } from '../base-tool';
import { toReadModelOutput } from '../file-system/read-model-output';
import {
  builtInToolEntries,
  type ExecCallableTool,
  type ExecToolEntry,
} from './catalog';
import { execToolDescription } from './declaration';
import { loadMcpToolGroups } from './mcp';
import { createExecModules } from './modules';
import { ExecOutput, type ExecResult } from './output';
import { EXEC_LIMITS, runExec } from './runtime';
import { assertMcpSuccess, toolResultValue } from './text';

const DEFAULT_TIMEOUT_MS = 300_000;
const MAX_TIMEOUT_MS = 3_600_000;
const MAX_OUTPUT_TOKENS = 10_000;
const MAX_CODE_CHARS = 100_000;

export interface ExecParams extends BaseToolParams {
  /** The agent's MCP tool ids (`mcp:<server>_<tool>`), callable as `tools.mcp__<server>__<tool>`. */
  mcpToolIds?: string[];
  /** The agent's other tools, read when a script runs; callable as `tools.<id>`. */
  getTools?: () => Record<string, ExecCallableTool> | undefined;
}

function execModelOutput(output: ExecResult) {
  const content: unknown[] = output?.content?.length
    ? [...output.content]
    : [
        {
          type: 'text',
          text: '(no output; emit results with text() or image())',
        },
      ];
  if (output?.truncated)
    content.push({
      type: 'text',
      text: '[output truncated at max_output_tokens; emit less or filter inside the script]',
    });
  return toReadModelOutput({ content });
}

export class Exec extends BaseTool<ExecParams> {
  static readonly toolName = 'Exec';

  id = 'Exec';

  displayDescription = 'code';

  description = `Run JavaScript in a fresh, isolated QuickJS sandbox to orchestrate tools, call MCP tools and drive this chat thread's built-in browser.
Pass plain JavaScript in "code" (no Markdown fences). Top-level await, static import and await import() work.
Only text(value) and image(value) produce output: text() emits a string, the text parts of a multimodal tool result, or a JSON-serialized value; image() emits a PNG/JPEG/GIF/WebP from a base64 data URL, an { data, mimeType } image block, or every image inside a tool result (text parts are left out). Return values, bare expressions, nested tool results and console output are not emitted automatically. Await every call you start; unawaited work is cancelled when the script ends, but side effects that already started cannot be rolled back.

Tools: ALL_TOOLS is an array of { name, description } for all tools currently available to this agent: its own tools (e.g. Read, Grep, Glob, WebFetch) and its MCP tools. Each description includes an exec tool declaration with TypeScript input/output types and parameter comments. Tools without an input schema are declared without arguments; tools without an output schema return their result as text (string), except a multimodal result which keeps its content so image() can emit the images; unrepresentable schema types use unknown. Filter the catalog before emitting descriptions to stay within the output budget. MCP names start with mcp__; the available MCP namespaces are listed in the system prompt under <tools>, so discover a namespace's tools with text(ALL_TOOLS.filter((t) => t.name.startsWith('mcp__github__'))).
Call await tools.Glob({ pattern: 'src/**/*.ts' }) or await tools.mcp__server__tool({...}). Inspect tools[name].inputSchema for its JSON Schema. Names are normalized JavaScript identifiers; use the exact name from ALL_TOOLS. An MCP tool with an output schema returns the server's structured content; one without returns the text of its content (often JSON, parse it with JSON.parse when needed). An MCP error result throws. Run independent calls with Promise.all, then filter and combine the results before emitting only what is needed.
Approval tools and suspension tools (e.g. AskUserQuestion) must be called directly by the agent; exec cannot resume interactions. Exec itself is excluded from tools to prevent recursion.

Browser: import * as browser from 'browser' (or import { goto, snapshot, click } from 'browser'). The thread's tabs persist across Exec calls, are shown in the chat's browser preview and share login state with the user.
- goto(url) opens the URL in the automation tab (creating one if needed) and returns { tabId, url, title, status }. newTab(url?), tabs(), switchTab(idOrIndex), closeTab(idOrIndex?), close(), back(), forward(), reload().
- snapshot({ target?, depth? }) returns the title, URL, open dialogs, recent console errors and an accessibility snapshot whose elements carry refs like [ref=e12]. readText(target?) returns visible text.
- A target is a ref from the latest snapshot ("e12") or a Playwright selector ("text=Sign in", "#email", 'role=button[name="Save"]'). Refs change after navigation; take a new snapshot.
- click(target, { double?, button?, modifiers? }), fill(target, value, { submit? }), type(target | null, text, { submit?, delay? }), press(key, target?), select(target, value | values), check(target, checked?), hover(target), drag(source, target), scroll(direction?, pixels?), upload(target, paths).
- wait(ms) sleeps; wait(target, { state?, timeout? }) waits for an element; wait({ text | url | load, timeout? }) waits for text, a URL substring or a load state.
- evaluate(fn | expression, arg?) runs JavaScript in the page and returns its JSON result. screenshot({ target?, fullPage? }) returns a JPEG data URL: image(await browser.screenshot()).
- Actions return undefined, or { dialog: { type, message } } / { fileChooser } when the page opened one; answer with dialog({ accept?, promptText?, files? }).
- Network capture: await browser.start({ clear? }) records requests and responses of the thread's tabs (including the user's own clicks) until browser.stop(). list({ query?, url?, method?, status?, resourceType?, state?, tabId?, limit?, offset? }) returns { active, total, requests } newest first; query searches URLs, headers and bodies case-insensitively. read(id) returns headers and bodies. Records expire after 15 minutes; credentials are redacted and textual bodies, including scripts and stylesheets, are kept up to 64 KB.

Other imports: node:fs/promises (readFile, writeFile, appendFile, readdir, stat, mkdir) and node:path, with relative paths resolved against the workspace. Buffer, process, require, timers, fetch and other Node APIs are unavailable.
Limits: ${EXEC_LIMITS.memoryBytes / 1024 / 1024} MiB memory, ${EXEC_LIMITS.cpuMs} ms of synchronous CPU time, ${EXEC_LIMITS.calls} tool/module calls (${EXEC_LIMITS.concurrentCalls} concurrent), 8 MiB file reads. timeout_ms bounds the whole script (default ${DEFAULT_TIMEOUT_MS / 1000} s).

Examples:
import * as browser from 'browser';
await browser.start();
await browser.goto('https://example.com');
text(await browser.snapshot());
text(await browser.list({ resourceType: ['xhr', 'fetch'] }));

const [issues, prs] = await Promise.all([tools.mcp__github__list_issues({ repo: 'a/b' }), tools.mcp__github__list_prs({ repo: 'a/b' })]);
text([issues, prs].join('\\n---\\n'));

text(ALL_TOOLS.map((t) => t.name));
const files = await tools.Glob({ pattern: 'src/**/*.test.ts' });
text(files);
image(await tools.Read({ file_path: 'photo.jpg', useVision: true }));`;

  inputSchema = z.object({
    code: z
      .string()
      .describe('JavaScript to run; emit results with text() or image().'),
    timeout_ms: z
      .number()
      .int()
      .positive()
      .optional()
      .describe(
        `Deadline for the whole script in milliseconds. Defaults to ${DEFAULT_TIMEOUT_MS}, at most ${MAX_TIMEOUT_MS}.`,
      ),
    max_output_tokens: z
      .number()
      .int()
      .positive()
      .optional()
      .describe(
        `Approximate budget for text output. Defaults to and is capped at ${MAX_OUTPUT_TOKENS}.`,
      ),
  });

  execute = async (
    input: z.infer<typeof this.inputSchema>,
    context?: ToolExecutionContext,
  ): Promise<ExecResult> => {
    const timeoutMs = Math.min(
      input.timeout_ms ?? DEFAULT_TIMEOUT_MS,
      MAX_TIMEOUT_MS,
    );
    const output = new ExecOutput(
      Math.min(input.max_output_tokens ?? MAX_OUTPUT_TOKENS, MAX_OUTPUT_TOKENS),
    );
    const controller = new AbortController();
    const signal = context?.abortSignal
      ? AbortSignal.any([context.abortSignal, controller.signal])
      : controller.signal;
    const timer = setTimeout(
      () => controller.abort(new Error(`exec timed out after ${timeoutMs} ms`)),
      timeoutMs,
    );
    const requestContext = context?.requestContext;
    try {
      if (input.code.length > MAX_CODE_CHARS)
        throw new Error(
          `JavaScript source exceeds ${MAX_CODE_CHARS} characters. Split it into smaller calls.`,
        );
      const groups = await loadMcpToolGroups(this.config?.mcpToolIds ?? []);
      const catalog = new Map<string, ExecToolEntry>();
      for (const entry of [
        ...builtInToolEntries(this.config?.getTools?.(), this.id),
        ...groups.flatMap((group) => group.tools),
      ])
        if (!catalog.has(entry.name)) catalog.set(entry.name, entry);
      await runExec({
        code: input.code,
        signal,
        deadline: Date.now() + timeoutMs,
        catalog: [...catalog.values()].map((tool) => ({
          name: tool.name,
          description: execToolDescription(tool),
          inputSchema: tool.inputSchema,
        })),
        modules: createExecModules({
          threadId: requestContext?.get('threadId' as never) as
            | string
            | undefined,
          workspace: requestContext?.get('workspace' as never) as
            | string
            | undefined,
          signal,
        }),
        emit: (kind, value) =>
          kind === 'image' ? output.image(value) : output.text(value),
        dispatch: async (name, args) => {
          signal.throwIfAborted();
          const entry = catalog.get(name);
          if (!entry?.tool.execute)
            throw new Error(
              `Unknown tool: ${name}. Use a name from ALL_TOOLS.`,
            );
          if (entry.tool.requireApproval || entry.tool.suspendSchema)
            throw new Error(
              `${name} requires a direct Agent call for approval or suspension`,
            );
          const toolCallId = nanoid();
          const suspend = async () => {
            throw new Error(
              `${name} cannot suspend inside Exec; call it directly.`,
            );
          };
          // Each nested call runs inline with the script's context, as its own tool call.
          const result: unknown = await entry.tool.execute(args, {
            ...context,
            abortSignal: signal,
            suspend,
            resumeData: undefined,
            ...(context?.agent
              ? {
                  agent: {
                    ...context.agent,
                    toolCallId,
                    suspend,
                    resumeData: undefined,
                  },
                }
              : {}),
          });
          if (isValidationError(result)) throw new Error(result.message);
          await entry.tool.onOutput?.({
            output: result,
            toolName: name,
            toolCallId,
            abortSignal: signal,
          });
          if (entry.textOutput)
            return toolResultValue(result, entry.tool.toModelOutput);
          if (entry.tool.mcpMetadata) assertMcpSuccess(result);
          return result;
        },
      });
    } catch (error) {
      output.error(
        context?.abortSignal?.aborted ? 'Cancelled by the user.' : error,
      );
    } finally {
      clearTimeout(timer);
      controller.abort(new Error('exec execution finished'));
    }
    return output.result;
  };

  toModelOutput = execModelOutput;
}
