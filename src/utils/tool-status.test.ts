import {
  getToolDisplayState,
  getToolErrorText,
  isFailedToolResult,
} from './tool-status';

describe('tool-status', () => {
  it('keeps non-complete states unchanged', () => {
    expect(getToolDisplayState('input-available', { isError: true })).toBe(
      'input-available',
    );
  });

  it('marks output-available results with isError or ok:false as failed', () => {
    expect(getToolDisplayState('output-available', { isError: true })).toBe(
      'output-error',
    );
    expect(getToolDisplayState('output-available', { ok: false })).toBe(
      'output-error',
    );
    expect(
      getToolDisplayState('output-available', {
        code: 'TOOL_EXECUTION_FAILED',
      }),
    ).toBe('output-error');
    expect(
      getToolDisplayState(
        'output-available',
        JSON.stringify({ isError: true, content: [{ text: 'denied' }] }),
      ),
    ).toBe('output-error');
  });

  it('treats successful output as available', () => {
    expect(getToolDisplayState('output-available', { isError: false })).toBe(
      'output-available',
    );
    expect(isFailedToolResult('output-available', { ok: true })).toBe(false);
    expect(isFailedToolResult('output-denied')).toBe(true);
  });

  it('reads error text from common failure payloads', () => {
    expect(
      getToolErrorText({
        isError: true,
        content: [{ type: 'text', text: 'Permission denied' }],
      }),
    ).toBe('Permission denied');
    expect(getToolErrorText({ message: 'boom' })).toBe('boom');
    expect(getToolErrorText('file content')).toBeUndefined();
    expect(getToolErrorText({ content: 'ok' })).toBeUndefined();
  });
});
