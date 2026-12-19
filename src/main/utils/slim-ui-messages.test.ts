import { registerToolDisplayDescription } from '@/main/tools/display-description-registry';
import {
  findToolCallDetailInMessages,
  getCachedToolCallDetail,
  slimUiMessageChunk,
  slimUiMessages,
} from './slim-ui-messages';

describe('slim-ui-messages', () => {
  beforeEach(() => {
    registerToolDisplayDescription('Read', 'file_path');
  });

  it('drops reasoning deltas and keeps only start/end signals', () => {
    expect(
      slimUiMessageChunk('thread-1', {
        type: 'reasoning-delta',
        id: 'r1',
        delta: 'secret chain of thought',
      }),
    ).toBeNull();

    expect(
      slimUiMessageChunk('thread-1', {
        type: 'reasoning-start',
        id: 'r1',
        providerMetadata: { openai: { itemId: 'x' } },
      }),
    ).toEqual({ type: 'reasoning-start', id: 'r1' });

    expect(
      slimUiMessageChunk('thread-1', {
        type: 'reasoning-end',
        id: 'r1',
      }),
    ).toEqual({ type: 'reasoning-end', id: 'r1' });
  });

  it('strips reasoning text from persisted UI messages', () => {
    const messages = slimUiMessages(
      [
        {
          id: 'm-reason',
          role: 'assistant',
          parts: [
            {
              type: 'reasoning',
              id: 'r2',
              text: 'hidden chain of thought',
              state: 'done',
            },
            { type: 'text', text: 'hello' },
          ],
        } as any,
      ],
      'thread-reason',
    );

    expect(messages[0].parts[0]).toEqual({
      type: 'reasoning',
      id: 'r2',
      text: '',
      state: 'done',
    });
    expect(messages[0].parts[1]).toEqual({ type: 'text', text: 'hello' });
  });

  it('strips tool input from stream chunks and keeps displayDescription', () => {
    const slim = slimUiMessageChunk('thread-1', {
      type: 'tool-input-available',
      toolCallId: 'call-1',
      toolName: 'Read',
      input: { file_path: '/tmp/a.ts', offset: 0 },
    });

    expect(slim.input).toBe('/tmp/a.ts');
    expect(slim.toolName).toBe('Read');
    expect(getCachedToolCallDetail('thread-1', 'call-1')?.input).toEqual({
      file_path: '/tmp/a.ts',
      offset: 0,
    });
  });

  it('strips tool output from stream chunks and caches the detail', () => {
    slimUiMessageChunk('thread-1', {
      type: 'tool-input-available',
      toolCallId: 'call-2',
      toolName: 'Read',
      input: { file_path: '/tmp/b.ts' },
    });
    const slim = slimUiMessageChunk('thread-1', {
      type: 'tool-output-available',
      toolCallId: 'call-2',
      output: { content: 'secret' },
    });

    expect(slim.output).toBeNull();
    expect(getCachedToolCallDetail('thread-1', 'call-2')?.output).toEqual({
      content: 'secret',
    });
    expect(getCachedToolCallDetail('thread-1', 'call-2')?.errorText).toBeUndefined();

    slimUiMessageChunk('thread-1', {
      type: 'tool-output-available',
      toolCallId: 'call-2',
      output: null,
    });
    expect(getCachedToolCallDetail('thread-1', 'call-2')?.output).toEqual({
      content: 'secret',
    });
  });

  it('does not treat successful string tool output as errorText', () => {
    slimUiMessageChunk('thread-1', {
      type: 'tool-output-available',
      toolCallId: 'call-ok',
      output: 'Command running in background with ID: abc',
    });

    expect(getCachedToolCallDetail('thread-1', 'call-ok')?.errorText).toBeUndefined();

    const messages = slimUiMessages(
      [
        {
          id: 'm-ok',
          role: 'assistant',
          parts: [
            {
              type: 'tool-Bash',
              toolCallId: 'call-ok-2',
              state: 'output-available',
              input: { command: 'ls' },
              output: 'file list',
            },
          ],
        } as any,
      ],
      'thread-ok',
    );

    expect((messages[0].parts[0] as any).errorText).toBeUndefined();
    expect(getCachedToolCallDetail('thread-ok', 'call-ok-2')?.errorText).toBeUndefined();
  });

  it('slims persisted UI messages without dropping text parts', () => {
    const messages = slimUiMessages(
      [
        {
          id: 'm1',
          role: 'assistant',
          parts: [
            { type: 'text', text: 'hello' },
            {
              type: 'tool-Read',
              toolCallId: 'call-3',
              state: 'output-available',
              input: { file_path: '/tmp/c.ts' },
              output: 'file content',
            },
          ],
        } as any,
      ],
      'thread-2',
    );

    expect(messages[0].parts[0]).toEqual({ type: 'text', text: 'hello' });
    expect(messages[0].parts[1]).toMatchObject({
      type: 'tool-Read',
      toolCallId: 'call-3',
      state: 'output-available',
      input: '/tmp/c.ts',
    });
    expect((messages[0].parts[1] as any).input).toBe('/tmp/c.ts');
    expect((messages[0].parts[1] as any).output).toBeUndefined();
  });

  it('marks tool results with isError as output-error after slimming', () => {
    const slim = slimUiMessageChunk('thread-3', {
      type: 'tool-output-available',
      toolCallId: 'call-err',
      output: {
        isError: true,
        content: [{ type: 'text', text: 'Permission denied' }],
      },
    });

    expect(slim.type).toBe('tool-output-error');
    expect(slim.errorText).toBe('Permission denied');

    const messages = slimUiMessages(
      [
        {
          id: 'm2',
          role: 'assistant',
          parts: [
            {
              type: 'tool-Read',
              toolCallId: 'call-err-2',
              state: 'output-available',
              input: { file_path: '/tmp/missing.ts' },
              output: { isError: true, message: 'File not found' },
            },
          ],
        } as any,
      ],
      'thread-3',
    );

    expect(messages[0].parts[0]).toMatchObject({
      state: 'output-error',
      errorText: 'File not found',
    });
    expect(
      findToolCallDetailInMessages(
        [
          {
            id: 'm1',
            role: 'assistant',
            parts: [
              {
                type: 'tool-Read',
                toolCallId: 'call-3',
                state: 'output-available',
                input: { file_path: '/tmp/c.ts' },
                output: 'file content',
              },
            ],
          } as any,
        ],
        'call-3',
        'thread-2',
      )?.output,
    ).toBe('file content');
  });
});
