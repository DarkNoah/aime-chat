import React from 'react';
import '@testing-library/jest-dom';
import { render, screen } from '@testing-library/react';
import type { ToolUIPart } from 'ai';
import { ExecMessage } from './exec-message';

jest.mock('../chat-message-attachment', () => ({
  ChatMessageAttachment: ({ data }: { data: { filename?: string } }) => (
    <div data-testid="exec-inline-image">{data.filename}</div>
  ),
  ChatMessageAttachments: ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
  ),
}));

describe('ExecMessage', () => {
  it('renders emitted images inline', () => {
    const part = {
      type: 'tool-Exec',
      toolCallId: 'exec-inline',
      state: 'output-available',
      output: {
        content: [
          { type: 'text', text: 'snapshot' },
          { type: 'image', data: 'abc', mimeType: 'image/jpeg' },
        ],
      },
    } as unknown as ToolUIPart;

    render(<ExecMessage part={part} />);

    expect(screen.getByTestId('exec-inline-image')).toHaveTextContent('exec-1');
  });

  it('renders nothing when the script only emitted text', () => {
    const part = {
      type: 'tool-Exec',
      toolCallId: 'exec-text',
      state: 'output-available',
      output: {
        content: [{ type: 'text', text: 'hello' }],
      },
    } as unknown as ToolUIPart;

    const { container } = render(<ExecMessage part={part} />);
    expect(container).toBeEmptyDOMElement();
  });
});
