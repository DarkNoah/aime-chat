import {
  formatDisplayDescriptionValue,
  getToolNameFromPart,
  getToolPartDisplayDescription,
  isToolPartDenied,
  isToolPartFailed,
  resolveDisplayDescriptionFromInput,
} from './tool-display';

describe('tool-display', () => {
  it('formats primitive and array values for the chat UI', () => {
    expect(formatDisplayDescriptionValue('  /tmp/a.ts  ')).toBe('/tmp/a.ts');
    expect(formatDisplayDescriptionValue(3)).toBe('3');
    expect(formatDisplayDescriptionValue(['a', 'b'])).toBe('a, b');
    expect(formatDisplayDescriptionValue([{ id: 1 }, { id: 2 }])).toBe('2');
    expect(formatDisplayDescriptionValue('')).toBeUndefined();
  });

  it('reads the configured input field', () => {
    expect(
      resolveDisplayDescriptionFromInput(
        { file_path: '/tmp/readme.md', offset: 1 },
        'file_path',
      ),
    ).toBe('/tmp/readme.md');
    expect(
      resolveDisplayDescriptionFromInput({ file_path: '/tmp/readme.md' }),
    ).toBeUndefined();
  });

  it('reads display metadata from slim tool parts', () => {
    expect(
      getToolPartDisplayDescription({
        type: 'tool-Read',
        input: 'src/index.ts',
      }),
    ).toBe('src/index.ts');
    expect(
      getToolPartDisplayDescription({
        type: 'tool-Read',
        toolMetadata: { displayDescription: 'src/index.ts' },
      }),
    ).toBe('src/index.ts');
    expect(getToolNameFromPart({ type: 'tool-Read' })).toBe('Read');
    expect(
      isToolPartFailed({
        state: 'output-available',
        toolMetadata: { failed: true },
      }),
    ).toBe(true);
    expect(
      isToolPartFailed({
        state: 'output-available',
        output: { isError: true },
      }),
    ).toBe(true);
    expect(
      isToolPartFailed({
        state: 'output-error',
      }),
    ).toBe(true);
    expect(
      isToolPartDenied({
        state: 'output-available',
        toolMetadata: { denied: true },
      }),
    ).toBe(true);
  });
});
