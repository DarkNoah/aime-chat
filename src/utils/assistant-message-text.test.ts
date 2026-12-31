import {
  getLatestAssistantText,
  getStreamingAssistantActivity,
} from './assistant-message-text';

describe('getStreamingAssistantActivity', () => {
  it('drops prior steps, finished tools and duplicates, including dynamic calls', () => {
    expect(
      getStreamingAssistantActivity([
        {
          role: 'assistant',
          parts: [
            { type: 'tool-Old', state: 'input-available' },
            { type: 'step-start' },
            { type: 'text', text: 'Before tools' },
            { type: 'tool-Read', state: 'input-available' },
            { type: 'tool-Read', state: 'input-streaming' },
            {
              type: 'dynamic-tool',
              toolName: 'Search',
              state: 'output-available',
              preliminary: true,
            },
            { type: 'tool-Write', state: 'output-available' },
            { type: 'tool-Edit', state: 'output-error' },
            { type: 'tool-Exec', state: 'output-denied' },
          ],
        },
      ]),
    ).toEqual({
      text: '',
      tools: [{ name: 'Read' }, { name: 'Search' }],
    });
  });

  it('includes brief tool descriptions from metadata and tool inputs', () => {
    expect(
      getStreamingAssistantActivity([
        {
          role: 'assistant',
          parts: [
            {
              type: 'tool-Read',
              state: 'input-available',
              input: { file_path: 'src/app.ts' },
            },
            {
              type: 'dynamic-tool',
              toolName: 'WebSearch',
              state: 'input-available',
              input: { query: 'floating assistant' },
            },
            {
              type: 'tool-Custom',
              state: 'input-available',
              toolMetadata: { displayDescription: 'Check   status\nnow' },
            },
          ],
        },
      ]),
    ).toEqual({
      text: '',
      tools: [
        { name: 'Read', description: 'src/app.ts' },
        { name: 'WebSearch', description: 'floating assistant' },
        { name: 'Custom', description: 'Check status now' },
      ],
    });
  });

  it('shows no narration during reasoning and resumes with only the next text part', () => {
    const parts = [
      { type: 'text', text: 'Previous' },
      { type: 'tool-Read', state: 'output-available' },
      { type: 'reasoning', text: 'Private reasoning' },
    ];
    expect(
      getStreamingAssistantActivity([{ role: 'assistant', parts }]),
    ).toEqual({ text: '', tools: [] });
    expect(
      getStreamingAssistantActivity([
        {
          role: 'assistant',
          parts: [...parts, { type: 'text', text: '**Result**' }],
        },
      ]),
    ).toEqual({ text: '**Result**', tools: [] });
  });
});

describe('getLatestAssistantText', () => {
  it('returns the latest assistant text and ignores tool-only messages', () => {
    expect(
      getLatestAssistantText([
        { role: 'user', parts: [{ type: 'text', text: 'Hi' }] },
        {
          role: 'assistant',
          parts: [{ type: 'text', text: 'First reply' }],
        },
        { role: 'user', parts: [{ type: 'text', text: 'Next' }] },
        {
          role: 'assistant',
          parts: [{ type: 'tool-call' }, { type: 'text', text: '  Latest  ' }],
        },
      ]),
    ).toBe('Latest');
  });

  it('shows only the last text part and keeps its Markdown paragraphs together', () => {
    const latest = '**Result**\n\n- One\n- Two';
    expect(
      getLatestAssistantText([
        {
          role: 'assistant',
          parts: [
            { type: 'text', text: 'Checking' },
            { type: 'tool-call' },
            { type: 'text', text: 'Processing' },
            { type: 'text', text: latest },
            { type: 'reasoning', text: 'Hidden' },
            { type: 'text', text: '  \n' },
          ],
        },
      ]),
    ).toBe(latest);
  });

  it('returns an empty string when there is no assistant text', () => {
    expect(getLatestAssistantText(undefined)).toBe('');
    expect(
      getLatestAssistantText([
        { role: 'assistant', parts: [{ type: 'tool-call' }] },
      ]),
    ).toBe('');
  });

  it('does not show the previous reply while the next turn is thinking', () => {
    expect(
      getLatestAssistantText([
        { role: 'assistant', parts: [{ type: 'text', text: 'Old reply' }] },
        { role: 'user', parts: [{ type: 'text', text: 'Next' }] },
        { role: 'assistant', parts: [{ type: 'tool-call' }] },
      ]),
    ).toBe('');
  });
});
