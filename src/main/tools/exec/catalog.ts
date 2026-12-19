import {
  standardSchemaToJSONSchema,
  toStandardSchema,
} from '@mastra/core/schema';
import type { ExecCatalogTool } from './declaration';

/** The subset of a Mastra tool that Exec needs to describe and call it. */
export interface ExecCallableTool {
  id: string;
  description?: string;
  inputSchema?: unknown;
  outputSchema?: unknown;
  suspendSchema?: unknown;
  requireApproval?: unknown;
  mcpMetadata?: unknown;
  execute?: (input: any, context?: any) => Promise<unknown>;
  onOutput?: (options: any) => unknown;
  toModelOutput?: (output: any) => unknown;
}

export interface ExecToolEntry extends ExecCatalogTool {
  tool: ExecCallableTool;
}

/** Tool names become JavaScript identifiers, e.g. `mcp__my-server__run` → `mcp__my_server__run`. */
export const identifier = (value: string) =>
  value.replace(/[^a-zA-Z0-9_$]/g, '_').replace(/^(?=\d)/, '_');

const schemas = new WeakMap<
  object,
  { inputSchema?: unknown; outputSchema?: unknown }
>();

function jsonSchema(schema: unknown, io: 'input' | 'output') {
  if (!schema) return undefined;
  try {
    return standardSchemaToJSONSchema(toStandardSchema(schema as never), {
      io,
    });
  } catch {
    // Discovery must still work for schemas that cannot be represented in JSON Schema.
    return undefined;
  }
}

export function schemasOf(tool: ExecCallableTool) {
  let cached = schemas.get(tool);
  if (!cached) {
    cached = {
      inputSchema: jsonSchema(tool.inputSchema, 'input'),
      outputSchema: jsonSchema(tool.outputSchema, 'output'),
    };
    schemas.set(tool, cached);
  }
  return cached;
}

/** The agent's own tools as Exec catalog entries; Exec itself is excluded to prevent recursion. */
export function builtInToolEntries(
  tools: Record<string, ExecCallableTool> | undefined,
  execToolId: string,
): ExecToolEntry[] {
  return Object.values(tools ?? {})
    .filter(
      (tool) =>
        tool.id !== execToolId &&
        typeof tool.execute === 'function' &&
        !tool.mcpMetadata,
    )
    .map((tool) => ({
      name: identifier(tool.id),
      description: tool.description ?? '',
      ...schemasOf(tool),
      textOutput: !tool.outputSchema,
      tool,
    }));
}
