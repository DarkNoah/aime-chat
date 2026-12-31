import { act, render } from '@testing-library/react';
import { AppChannel } from '@/types/ipc-channel';
import type { FloatingAssistantSubmit } from '@/types/app';
import { useThreadStore } from '../store/use-thread-store';
import { FloatingAssistantBridge } from './floating-assistant-bridge';

const ensureThread = jest.fn();
const sendMessage = jest.fn();
const stop = jest.fn();
const publishFloatingAssistantState = jest.fn().mockResolvedValue(undefined);
const replyFloatingAssistantSubmit = jest.fn();
const enqueuePendingMessage = jest.fn();
const navigate = jest.fn();
let mode = 'floating';
let submit: (input: FloatingAssistantSubmit) => Promise<void>;
let stopTarget: (target: { threadId?: string; projectId?: string }) => void;
const file = {
  type: 'file' as const,
  path: '/tmp/test.pdf',
  filename: 'test.pdf',
  mediaType: 'application/pdf',
  url: 'file:///tmp/test.pdf',
};
const request: FloatingAssistantSubmit = {
  requestId: 'message',
  target: { threadId: 'current' },
  parts: [
    { type: 'text', text: 'Line 1\nLine 2' },
    file,
    { type: 'text', text: 'End' },
  ],
};

jest.mock('react-router-dom', () => ({
  useNavigate: () => navigate,
  useLocation: () => ({ search: '?tab=files' }),
}));
jest.mock('../hooks/use-chat', () => ({
  useChat: () => ({ ensureThread, sendMessage, stop }),
}));
jest.mock('../hooks/use-global', () => ({
  useGlobal: () => ({
    appInfo: {
      defaultModel: { model: 'test-model' },
      windowMode: { current: mode },
    },
  }),
}));
jest.mock('@/utils/nanoid', () => ({ nanoid: () => 'queued' }));

describe('FloatingAssistantBridge', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mode = 'floating';
    useThreadStore.setState({
      threadStates: {
        current: {
          id: 'current',
          resourceId: 'test',
          createdAt: new Date(),
          updatedAt: new Date(),
          status: 'ready',
          metadata: { workspace: '/tmp/project' },
          messages: [
            {
              id: 'old',
              role: 'assistant',
              parts: [{ type: 'text', text: '**Hi**' }],
            },
          ],
        },
      },
    });
    (window as any).electron = {
      app: { publishFloatingAssistantState, replyFloatingAssistantSubmit },
      mastra: {
        getThread: jest.fn().mockResolvedValue({ id: 'current' }),
        getThreads: jest.fn().mockResolvedValue({ items: [] }),
        getThreadMessages: jest.fn().mockResolvedValue({ messages: [] }),
        createThread: jest.fn().mockResolvedValue({ id: 'new' }),
        enqueuePendingMessage,
      },
      ipcRenderer: {
        on: (channel: string, handler: (...args: any[]) => any) => {
          if (channel === AppChannel.FloatingAssistantSubmit) submit = handler;
          if (channel === AppChannel.FloatingAssistantStop)
            stopTarget = handler;
          return jest.fn();
        },
      },
    };
  });

  it('forwards multiline prompts and files to the current chat', async () => {
    render(<FloatingAssistantBridge threadId="current" />);
    expect(publishFloatingAssistantState).toHaveBeenCalledWith({
      threadId: 'current',
      text: '**Hi**',
      status: 'idle',
      workspace: '/tmp/project',
      loading: false,
    });
    await act(async () => submit(request));
    expect(sendMessage).toHaveBeenCalledWith(
      'current',
      { parts: request.parts },
      expect.objectContaining({ model: 'test-model' }),
    );
    expect(replyFloatingAssistantSubmit).toHaveBeenCalledWith({
      requestId: request.requestId,
      ok: true,
    });
  });

  it('retains file parts when submitting attachments alone to a busy thread', async () => {
    useThreadStore.getState().updateStatus('current', 'streaming');
    render(<FloatingAssistantBridge threadId="current" />);
    await act(async () => submit({ ...request, parts: [file] }));
    expect(sendMessage).not.toHaveBeenCalled();
    expect(enqueuePendingMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        chatId: 'current',
        injectionMode: 'immediate',
        message: expect.objectContaining({
          parts: [file, { type: 'text', text: 'Sent with attachments' }],
        }),
      }),
    );
    act(() => useThreadStore.getState().updateStatus('current', 'error'));
    expect(publishFloatingAssistantState).toHaveBeenLastCalledWith(
      expect.objectContaining({ status: 'error' }),
    );
  });

  it('starts a blank chat instead of reusing the last open or most recent thread', async () => {
    const view = render(<FloatingAssistantBridge threadId="current" />);
    view.rerender(<FloatingAssistantBridge />);
    expect(publishFloatingAssistantState).toHaveBeenLastCalledWith(
      expect.objectContaining({
        threadId: undefined,
        text: '',
        status: 'idle',
      }),
    );
    expect(window.electron.mastra.getThreads).not.toHaveBeenCalled();
    expect(window.electron.mastra.createThread).not.toHaveBeenCalled();
    await act(async () => submit({ ...request, target: {} }));
    expect(ensureThread).toHaveBeenCalledWith('new');
    expect(navigate).toHaveBeenCalledWith('/chat/new');
    expect(sendMessage).toHaveBeenCalledTimes(1);
    expect(sendMessage).toHaveBeenCalledWith(
      'new',
      { parts: request.parts },
      expect.objectContaining({ threadId: 'new' }),
    );
    view.rerender(<FloatingAssistantBridge threadId="new" />);
    act(() =>
      useThreadStore.getState().registerThread('new', {
        ...useThreadStore.getState().threadStates.current,
        id: 'new',
        status: 'streaming',
      }),
    );
    expect(publishFloatingAssistantState).toHaveBeenLastCalledWith(
      expect.objectContaining({
        threadId: 'new',
        status: 'streaming',
        text: '**Hi**',
      }),
    );
  });

  it('uses the selected project thread, its running status and current execution settings', async () => {
    useThreadStore.getState().registerThread('other', {
      ...useThreadStore.getState().threadStates.current,
      id: 'other',
      status: 'streaming',
      metadata: { workspace: '/project/p' },
      messages: [
        {
          id: 'o',
          role: 'assistant',
          parts: [{ type: 'text', text: 'Project work' }],
        },
      ],
    });
    const view = render(<FloatingAssistantBridge threadId="current" />);
    const selected = {
      model: 'specific',
      agentId: 'worker',
      think: false,
      requireToolApproval: true,
      webSearch: true,
    };
    view.rerender(
      <FloatingAssistantBridge
        projectId="p"
        threadId="other"
        getSubmitOptions={() => selected}
      />,
    );
    act(() => useThreadStore.getState().updateStatus('current', 'error'));
    expect(publishFloatingAssistantState).toHaveBeenLastCalledWith(
      expect.objectContaining({
        threadId: 'other',
        projectId: 'p',
        workspace: '/project/p',
        status: 'streaming',
        text: 'Project work',
      }),
    );
    await act(async () =>
      submit({ ...request, target: { threadId: 'other', projectId: 'p' } }),
    );
    expect(enqueuePendingMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        chatId: 'other',
        options: expect.objectContaining({
          ...selected,
          projectId: 'p',
          threadId: 'other',
        }),
      }),
    );
    expect(sendMessage).not.toHaveBeenCalled();
    expect(window.electron.mastra.getThread).not.toHaveBeenCalled();
  });

  it('creates and selects a new project thread without a second send', async () => {
    render(
      <FloatingAssistantBridge
        projectId="p"
        getSubmitOptions={() => ({ model: 'pm', agentId: 'pa' })}
      />,
    );
    await act(async () => submit({ ...request, target: { projectId: 'p' } }));
    expect(window.electron.mastra.createThread).toHaveBeenCalledWith(
      expect.objectContaining({
        resourceId: 'project:p',
        projectId: 'p',
        model: 'pm',
        agentId: 'pa',
      }),
    );
    expect(navigate).toHaveBeenCalledWith(
      { search: '?tab=files&thread=new' },
      { replace: true },
    );
    expect(sendMessage).toHaveBeenCalledTimes(1);
    expect(sendMessage).toHaveBeenCalledWith(
      'new',
      { parts: request.parts },
      expect.objectContaining({
        projectId: 'p',
        threadId: 'new',
        model: 'pm',
        agentId: 'pa',
      }),
    );
  });

  it('rejects submissions left over from another displayed thread', async () => {
    const view = render(<FloatingAssistantBridge threadId="current" />);
    view.rerender(<FloatingAssistantBridge threadId="other" />);
    await act(async () => submit(request));
    expect(sendMessage).not.toHaveBeenCalled();
    expect(enqueuePendingMessage).not.toHaveBeenCalled();
    expect(replyFloatingAssistantSubmit).toHaveBeenCalledWith(
      expect.objectContaining({ ok: false }),
    );
  });

  it('does not redirect a different panel if new thread creation finishes late', async () => {
    let finish!: (thread: { id: string }) => void;
    (window.electron.mastra.createThread as jest.Mock).mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    const view = render(<FloatingAssistantBridge />);
    const pending = submit({ ...request, target: {} });
    view.rerender(<FloatingAssistantBridge threadId="current" />);
    await act(async () => {
      finish({ id: 'new' });
      await pending;
    });
    expect(navigate).not.toHaveBeenCalled();
    expect(sendMessage).toHaveBeenCalledWith(
      'new',
      { parts: request.parts },
      expect.objectContaining({ threadId: 'new' }),
    );
  });

  it('publishes active tool names with brief descriptions and clears them on completion', () => {
    render(<FloatingAssistantBridge threadId="current" />);
    act(() => useThreadStore.getState().updateStatus('current', 'submitted'));
    expect(publishFloatingAssistantState).toHaveBeenLastCalledWith(
      expect.objectContaining({ text: '', status: 'submitted' }),
    );
    act(() =>
      useThreadStore.getState().updateThreadState('current', {
        status: 'streaming',
        messages: [
          {
            id: 'answer',
            role: 'assistant',
            parts: [
              { type: 'text', text: 'Earlier narration' },
              {
                type: 'tool-Read',
                toolCallId: 'a',
                state: 'input-available',
                input: { file_path: 'src/app.ts' },
              },
              {
                type: 'dynamic-tool',
                toolName: 'Search',
                toolCallId: 'b',
                state: 'input-streaming',
                input: undefined,
              },
            ],
          },
        ],
      }),
    );
    expect(publishFloatingAssistantState).toHaveBeenLastCalledWith(
      expect.objectContaining({
        text: '',
        status: 'streaming',
        tools: [
          { name: 'Read', description: 'src/app.ts' },
          { name: 'Search' },
        ],
      }),
    );
    act(() => useThreadStore.getState().updateStatus('current', 'ready'));
    expect(
      publishFloatingAssistantState.mock.calls.at(-1)[0].tools,
    ).toBeUndefined();
  });

  it('streams only the selected thread', async () => {
    render(<FloatingAssistantBridge threadId="current" />);
    for (const text of ['Hel', 'Hello']) {
      act(() =>
        useThreadStore.getState().updateThreadState('current', {
          status: 'streaming',
          messages: [
            { id: 'reply', role: 'assistant', parts: [{ type: 'text', text }] },
          ],
        }),
      );
      expect(publishFloatingAssistantState).toHaveBeenLastCalledWith(
        expect.objectContaining({
          threadId: 'current',
          text,
          status: 'streaming',
        }),
      );
    }
    act(() => useThreadStore.getState().updateStatus('current', 'ready'));
    expect(publishFloatingAssistantState).toHaveBeenLastCalledWith(
      expect.objectContaining({ text: 'Hello', status: 'idle' }),
    );
  });

  it('replaces the previous text part as soon as the next one has content', () => {
    render(<FloatingAssistantBridge threadId="current" />);
    for (const [next, expected] of [
      ['', 'Checking'],
      ['Do', 'Do'],
      ['Done', 'Done'],
    ]) {
      act(() =>
        useThreadStore.getState().updateThreadState('current', {
          status: 'streaming',
          messages: [
            {
              id: 'reply',
              role: 'assistant',
              parts: [
                { type: 'text', text: 'Checking' },
                { type: 'text', text: next },
              ],
            },
          ],
        }),
      );
      expect(publishFloatingAssistantState).toHaveBeenLastCalledWith(
        expect.objectContaining({ text: expected, status: 'streaming' }),
      );
    }
    act(() => useThreadStore.getState().updateStatus('current', 'ready'));
    expect(publishFloatingAssistantState).toHaveBeenLastCalledWith(
      expect.objectContaining({ text: 'Done', status: 'idle' }),
    );
  });

  it('stops only the matching active thread when requested from floating mode', () => {
    render(<FloatingAssistantBridge threadId="current" projectId="p" />);
    act(() => stopTarget({ threadId: 'other', projectId: 'p' }));
    act(() => stopTarget({ threadId: 'current' }));
    expect(stop).not.toHaveBeenCalled();
    act(() => stopTarget({ threadId: 'current', projectId: 'p' }));
    expect(stop).toHaveBeenCalledWith('current');
  });

  it('does not send a second Markdown stream to the hidden window', () => {
    mode = 'normal';
    const view = render(<FloatingAssistantBridge />);
    expect(publishFloatingAssistantState).not.toHaveBeenCalled();
    mode = 'floating';
    view.rerender(<FloatingAssistantBridge />);
    expect(publishFloatingAssistantState).toHaveBeenCalledTimes(1);
  });
});
