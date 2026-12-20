import '@testing-library/jest-dom';
import { fireEvent, render, screen } from '@testing-library/react';
import type { ToolUIPart } from 'ai';
import { ToolCallChain, type ToolCallChainItem } from './tool-call-chain';

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (
      key: string,
      args?: { count?: number; defaultValue?: string; failed?: number },
    ) => {
      if (args?.defaultValue) {
        return args.defaultValue
          .replace('{{count}}', String(args.count ?? ''))
          .replace('{{failed}}', String(args.failed ?? ''));
      }
      return key;
    },
  }),
}));

jest.mock('./index', () => ({
  ToolMessage: ({ part }: { part: ToolUIPart }) => (
    <div>tool-body-{part.toolCallId}</div>
  ),
  ToolMessageApproval: () => <div>approval-ui</div>,
}));

jest.mock('@/renderer/lib/tool-call-detail', () => ({
  hydrateToolPart: (part: ToolUIPart) => part,
  loadToolCallDetail: jest.fn(),
}));

const completedPart = {
  type: 'tool-Read',
  toolCallId: 'call-1',
  state: 'output-available',
  input: { path: '/tmp/a.ts' },
  output: { ok: true },
} as ToolUIPart;

const completedItem: ToolCallChainItem = {
  type: 'tool',
  part: completedPart,
};

describe('ToolCallChain', () => {
  it('keeps tool details collapsed by default', () => {
    const { container } = render(
      <ToolCallChain items={[completedItem]} onResumeChat={jest.fn()} />,
    );

    expect(screen.getByText('1 tools')).toBeInTheDocument();
    expect(screen.queryByText('tool-body-call-1')).not.toBeInTheDocument();
    expect(container.firstChild).toHaveClass('w-fit');
    expect(container.firstChild).toHaveClass('max-w-full');
  });

  it('expands tool details after the header is clicked', () => {
    render(
      <ToolCallChain items={[completedItem]} onResumeChat={jest.fn()} />,
    );

    fireEvent.click(screen.getByText('1 tools'));

    expect(screen.getByText('tool-body-call-1')).toBeInTheDocument();
  });

  it('opens automatically when a tool is waiting for approval', () => {
    render(
      <ToolCallChain
        items={[
          {
            ...completedItem,
            approvalData: {
              toolName: 'Read',
              args: {},
              type: 'approval',
              runId: 'run-1',
            },
          },
        ]}
        onResumeChat={jest.fn()}
      />,
    );

    expect(screen.getByText('approval-ui')).toBeInTheDocument();
  });
});
