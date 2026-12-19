import React from 'react';
import '@testing-library/jest-dom';
import { render, screen } from '@testing-library/react';
import type { ToolUIPart } from 'ai';
import { ChatToolExecPreview } from './chat-tool-exec-preview';

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) => {
      if (key === 'chat.exec_timeout') return `Timeout ${options?.value}`;
      if (key === 'chat.exec_output_budget') {
        return `Output budget ${options?.count} tokens`;
      }
      const labels: Record<string, string> = {
        'chat.exec_running': 'Running script',
        'chat.exec_output': 'Output',
        'chat.exec_no_output': 'No output',
        'chat.exec_truncated': 'Output truncated',
        'chat.exec_failed': 'Failed',
      };
      return labels[key] ?? key;
    },
  }),
}));

jest.mock('../../ai-elements/streamdown', () => ({
  Streamdown: ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
  ),
}));

jest.mock('../chat-message-attachment', () => ({
  ChatMessageAttachment: ({ data }: { data: { filename?: string } }) => (
    <div data-testid="exec-image">{data.filename}</div>
  ),
  ChatMessageAttachments: ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
  ),
}));

describe('ChatToolExecPreview', () => {
  it('renders the script, limits and mixed output', () => {
    const part = {
      type: 'tool-Exec',
      toolCallId: 'exec-1',
      state: 'output-available',
      input: {
        code: 'text("hello")\nimage(shot)',
        timeout_ms: 5000,
        max_output_tokens: 100,
      },
      output: {
        content: [
          { type: 'text', text: 'hello' },
          { type: 'image', data: 'abc', mimeType: 'image/png' },
        ],
        truncated: true,
      },
    } as unknown as ToolUIPart;

    render(<ChatToolExecPreview part={part} />);

    expect(screen.getByText('JavaScript')).toBeInTheDocument();
    expect(screen.getByText('Timeout 5s')).toBeInTheDocument();
    expect(screen.getByText('Output budget 100 tokens')).toBeInTheDocument();
    expect(screen.getByText('Output truncated')).toBeInTheDocument();
    expect(screen.getByText(/text\("hello"\)/)).toBeInTheDocument();
    expect(screen.getByText('hello')).toBeInTheDocument();
    expect(screen.getByTestId('exec-image')).toHaveTextContent('exec-1');
  });

  it('shows a running state before output arrives', () => {
    const part = {
      type: 'tool-Exec',
      toolCallId: 'exec-2',
      state: 'input-available',
      input: { code: 'text(ALL_TOOLS.map((t) => t.name))' },
    } as unknown as ToolUIPart;

    render(<ChatToolExecPreview part={part} />);

    expect(screen.getByText('Running script')).toBeInTheDocument();
  });

  it('renders exec errors from the output content', () => {
    const part = {
      type: 'tool-Exec',
      toolCallId: 'exec-3',
      state: 'output-error',
      input: { code: 'throw new Error("boom")' },
      output: {
        content: [{ type: 'text', text: 'exec: boom' }],
        isError: true,
      },
      errorText: 'exec: boom',
    } as unknown as ToolUIPart;

    render(<ChatToolExecPreview part={part} />);

    expect(screen.getByText('Failed')).toBeInTheDocument();
    expect(screen.getByText('exec: boom')).toBeInTheDocument();
  });
});
