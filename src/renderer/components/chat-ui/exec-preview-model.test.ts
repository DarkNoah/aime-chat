import { parseExecInput, parseExecOutput } from './exec-preview-model';

describe('exec preview model', () => {
  it('reads code and limits from Exec input', () => {
    expect(
      parseExecInput({
        code: 'text(1)',
        timeout_ms: 1500,
        max_output_tokens: 200,
      }),
    ).toEqual({
      code: 'text(1)',
      timeoutMs: 1500,
      maxOutputTokens: 200,
    });
  });

  it('treats a slim display string as code', () => {
    expect(parseExecInput('await browser.goto("/")')).toEqual({
      code: 'await browser.goto("/")',
    });
  });

  it('parses text, image and status flags from Exec output', () => {
    expect(
      parseExecOutput({
        content: [
          { type: 'text', text: 'hello' },
          { type: 'image', data: 'abc', mimeType: 'image/png' },
        ],
        isError: true,
        truncated: true,
      }),
    ).toEqual({
      parts: [
        { type: 'text', text: 'hello' },
        { type: 'image', data: 'abc', mimeType: 'image/png' },
      ],
      isError: true,
      truncated: true,
    });
  });
});
